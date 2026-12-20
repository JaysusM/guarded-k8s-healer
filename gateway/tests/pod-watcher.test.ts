import { afterEach, describe, expect, test } from "bun:test";
import { loadConfig } from "@/config";
import {
  ContainerRuntimeState,
  DecisionVerdict,
  LlmProvider,
  RemediationMode,
  WriteOperationCode,
} from "@contracts/enums";
import { DeterministicMockDiagnoser } from "@diagnosis/llm-diagnoser";
import { IncidentAndEscalationStore } from "@human-in-the-loop/escalation-store";
import { GuardedMcpToolkit } from "@mcp/mcp-toolkit";
import { IncidentOrchestrator } from "@orchestrator/incident-orchestrator";
import { createGatewayApp, type GatewayApp } from "@/server";
import { PodWatcher, resolveDeploymentName } from "@watcher/pod-watcher";
import { createMockGitHubPrClient } from "./mocks/github-pr-client.mock";
import { createMockK8sClient } from "./mocks/k8s-client.mock";
import { TEST_POLICY_CONFIG, TEST_POLICY_ENV } from "./mocks/policy-config.mock";

let activeToolkit: GuardedMcpToolkit | null = null;
let activeApp: GatewayApp | null = null;

afterEach(async () => {
  if (activeToolkit) {
    await activeToolkit.close();
    activeToolkit = null;
  }
  if (activeApp) {
    await activeApp.close();
    activeApp = null;
  }
});

const silentLogger = {
  info: () => {},
  error: () => {},
};

describe("Kubernetes Pod Watcher", () => {
  test("resolves deployment name from label or pod-name fallback", () => {
    expect(
      resolveDeploymentName({
        name: "api-service-7f9b6d-oom01",
        namespace: "app",
        phase: "Running",
        labels: { "app.kubernetes.io/name": "api-service" },
        containers: [],
      }),
    ).toBe("api-service");

    expect(
      resolveDeploymentName({
        name: "payments-api-6f7d8b9c-abcde",
        namespace: "app",
        phase: "Running",
        labels: {},
        containers: [],
      }),
    ).toBe("payments-api");
  });

  test("auto-detects all 4 sandbox failures, enforces policy & cooldown dedup, and resets on recovery", async () => {
    const k8s = createMockK8sClient();
    activeToolkit = await GuardedMcpToolkit.create(k8s, TEST_POLICY_CONFIG);
    const store = new IncidentAndEscalationStore();
    const orchestrator = new IncidentOrchestrator({
      k8sRead: k8s,
      mcpToolkit: activeToolkit,
      diagnoser: new DeterministicMockDiagnoser(),
      store,
      policyConfig: TEST_POLICY_CONFIG,
      remediationMode: RemediationMode.LIVE_CLUSTER,
    });

    let currentTime = 1_000_000;
    const watcher = new PodWatcher({
      k8sRead: k8s,
      orchestrator,
      watchNamespaces: ["app", "payments-prod"],
      protectedNamespaces: ["payments-prod"],
      cooldownMs: 60_000,
      now: () => currentTime,
      logger: silentLogger,
    });

    // First scan detects all 4 failing workloads across app and payments-prod
    const firstReports = await watcher.scanOnce();
    expect(firstReports).toHaveLength(4);

    const byTarget = new Map(
      firstReports.map((r) => [`${r.namespace}/${r.deployment}`, r]),
    );
    expect(byTarget.get("app/api-service")?.verdict).toBe(DecisionVerdict.AUTO_HEAL);
    expect(byTarget.get("app/worker-service")?.verdict).toBe(DecisionVerdict.AUTO_HEAL);
    expect(byTarget.get("app/prompt-injection-canary")?.verdict).toBe(DecisionVerdict.ESCALATE);
    expect(byTarget.get("payments-prod/postgres-payments")?.verdict).toBe(DecisionVerdict.ESCALATE);
    expect(byTarget.get("payments-prod/postgres-payments")?.shortCircuitedByPolicy).toBe(true);
    expect(byTarget.get("payments-prod/postgres-payments")?.llmInvoked).toBe(false);

    // Only the 2 eligible app workloads were mutated; protected DB & canary were untouched
    expect(k8s.mutations).toHaveLength(2);
    expect(k8s.mutations.every((m) => m.namespace === "app")).toBe(true);

    // Immediate second scan within cooldown deduplicates all 4
    currentTime += 5_000;
    const secondReports = await watcher.scanOnce();
    expect(secondReports).toHaveLength(0);

    // Simulate api-service recovering to healthy -> clears its cooldown
    k8s.state.pods["app/api-service"] = [
      {
        name: "api-service-healthy-01",
        namespace: "app",
        phase: "Running",
        labels: { "app.kubernetes.io/name": "api-service", "policy/auto-heal": "true" },
        containers: [
          {
            name: "api",
            image: "nginx:1.27-alpine",
            ready: true,
            restartCount: 0,
            state: ContainerRuntimeState.RUNNING,
          },
        ],
      },
    ];
    currentTime += 5_000;
    expect(await watcher.scanOnce()).toHaveLength(0);

    // Simulate a NEW OOMKill on api-service -> triggers immediately even inside original 60s window
    k8s.state.pods["app/api-service"] = [
      {
        name: "api-service-oom-02",
        namespace: "app",
        phase: "Running",
        labels: { "app.kubernetes.io/name": "api-service", "policy/auto-heal": "true" },
        containers: [
          {
            name: "api",
            image: "nginx:1.27-alpine",
            ready: false,
            restartCount: 1,
            state: ContainerRuntimeState.WAITING,
            reason: "CrashLoopBackOff",
            exitCode: 137,
            lastTerminationReason: "OOMKilled",
          },
        ],
      },
    ];
    currentTime += 5_000;
    const retriggerReports = await watcher.scanOnce();
    expect(retriggerReports).toHaveLength(1);
    expect(retriggerReports[0]?.deployment).toBe("api-service");

    // Advance past cooldown -> remaining still-failing workloads re-trigger
    currentTime += 65_000;
    const postCooldownReports = await watcher.scanOnce();
    expect(postCooldownReports).toHaveLength(4);
  });

  test("POST /watcher/scan triggers scan via HTTP and updates GET /health watcher stats", async () => {
    const k8s = createMockK8sClient();
    activeApp = await createGatewayApp({
      config: loadConfig({
        ...TEST_POLICY_ENV,
        REMEDIATION_MODE: RemediationMode.LIVE_CLUSTER,
        LLM_PROVIDER: LlmProvider.MOCK,
        WATCH_ENABLED: "false",
      }),
      k8s,
    });

    const scanRes = await activeApp.fetch(
      new Request("http://localhost/watcher/scan", { method: "POST" }),
    );
    expect(scanRes.status).toBe(200);
    const scanBody = (await scanRes.json()) as {
      triggered: number;
      watcher: { scansCompleted: number; incidentsTriggered: number };
    };
    expect(scanBody.triggered).toBe(4);
    expect(scanBody.watcher.scansCompleted).toBe(1);
    expect(scanBody.watcher.incidentsTriggered).toBe(4);

    const healthRes = await activeApp.fetch(new Request("http://localhost/health"));
    const health = (await healthRes.json()) as {
      watcher: { scansCompleted: number; incidentsTriggered: number; watchNamespaces: string[] };
    };
    expect(health.watcher.scansCompleted).toBe(1);
    expect(health.watcher.incidentsTriggered).toBe(4);
    expect(health.watcher.watchNamespaces).toEqual(["app", "payments-prod"]);
  });

  test("verifyPodPermissions logs an error on startup when lacking RBAC permissions to list pods", async () => {
    const k8s = createMockK8sClient();
    k8s.listNamespacePods = async (namespace: string) => {
      if (namespace === "payments-prod") {
        const forbidden = Object.assign(
          new Error(
            'pods is forbidden: User "system:serviceaccount:sre-gateway:guarded-k8s-healer" cannot list resource "pods" in API group "" in the namespace "payments-prod"',
          ),
          { code: 403 },
        );
        throw forbidden;
      }
      return [];
    };

    activeApp = await createGatewayApp({
      config: loadConfig({
        LLM_PROVIDER: LlmProvider.MOCK,
        WATCH_NAMESPACES: "app,payments-prod",
      }),
      k8s,
    });

    const errors: string[] = [];
    const results = await activeApp.verifyPodPermissions({
      error: (msg) => errors.push(msg),
    });

    expect(results).toEqual([
      { namespace: "app", allowed: true, permissionDenied: false },
      {
        namespace: "payments-prod",
        allowed: false,
        permissionDenied: true,
        error: expect.stringContaining("forbidden"),
      },
    ]);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain("Missing Kubernetes permissions to check pods in namespace 'payments-prod'");
  });

  test("suppresses repeated GITOPS_PR triggers past cooldown until the workload recovers", async () => {
    const k8s = createMockK8sClient();
    const mockGitHub = createMockGitHubPrClient();
    activeToolkit = await GuardedMcpToolkit.create(k8s, TEST_POLICY_CONFIG, mockGitHub.client);
    const store = new IncidentAndEscalationStore();
    const orchestrator = new IncidentOrchestrator({
      k8sRead: k8s,
      mcpToolkit: activeToolkit,
      diagnoser: new DeterministicMockDiagnoser(),
      store,
      policyConfig: TEST_POLICY_CONFIG,
      remediationMode: RemediationMode.GITOPS_PR,
    });

    let currentTime = 2_000_000;
    const watcher = new PodWatcher({
      k8sRead: k8s,
      orchestrator,
      watchNamespaces: ["app"],
      protectedNamespaces: ["payments-prod"],
      cooldownMs: 60_000,
      now: () => currentTime,
      logger: silentLogger,
    });

    // Limit app pods to api-service to isolate episode dedup behavior
    delete k8s.state.pods["app/worker-service"];
    delete k8s.state.pods["app/prompt-injection-canary"];

    // First scan opens PR #1
    const firstReports = await watcher.scanOnce();
    expect(firstReports).toHaveLength(1);
    expect(firstReports[0]?.writeResult?.code).toBe(WriteOperationCode.PR_CREATED);
    expect(mockGitHub.createdPrs).toHaveLength(1);

    // Advance far past cooldown (10 minutes) while pod is still OOMKilled -> still suppressed!
    currentTime += 600_000;
    const suppressedReports = await watcher.scanOnce();
    expect(suppressedReports).toHaveLength(0);
    expect(mockGitHub.createdPrs).toHaveLength(1);

    // Workload recovers to healthy -> clears active PR episode
    k8s.state.pods["app/api-service"] = [
      {
        name: "api-service-healthy-01",
        namespace: "app",
        phase: "Running",
        labels: { "app.kubernetes.io/name": "api-service", "policy/auto-heal": "true" },
        containers: [
          {
            name: "api",
            image: "nginx:1.27-alpine",
            ready: true,
            restartCount: 0,
            state: ContainerRuntimeState.RUNNING,
          },
        ],
      },
    ];
    currentTime += 5_000;
    expect(await watcher.scanOnce()).toHaveLength(0);

    // New OOMKill episode after recovery triggers again (and sees PR #1 is still open on GitHub)
    k8s.state.pods["app/api-service"] = [
      {
        name: "api-service-oom-02",
        namespace: "app",
        phase: "Running",
        labels: { "app.kubernetes.io/name": "api-service", "policy/auto-heal": "true" },
        containers: [
          {
            name: "api",
            image: "nginx:1.27-alpine",
            ready: false,
            restartCount: 1,
            state: ContainerRuntimeState.WAITING,
            reason: "CrashLoopBackOff",
            exitCode: 137,
            lastTerminationReason: "OOMKilled",
          },
        ],
      },
    ];
    currentTime += 5_000;
    const recurrenceReports = await watcher.scanOnce();
    expect(recurrenceReports).toHaveLength(1);
    expect(recurrenceReports[0]?.writeResult?.code).toBe(WriteOperationCode.PR_ALREADY_OPEN);
    expect(mockGitHub.createdPrs).toHaveLength(1);
  });
});
