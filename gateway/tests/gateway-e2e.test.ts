import { afterEach, describe, expect, test } from "bun:test";
import { loadConfig } from "@/config";
import {
  DecisionVerdict,
  EscalationResolutionAction,
  EscalationStatus,
  FailureClass,
  LlmProvider,
  RemediationActionType,
  RemediationMode,
} from "@contracts/enums";
import { IncidentReportSchema } from "@contracts/incident";
import type { Diagnoser } from "@diagnosis/llm-diagnoser";
import { createGatewayApp, type GatewayApp } from "@/server";
import { createMockK8sClient } from "./mocks/k8s-client.mock";
import { TEST_POLICY_ENV } from "./mocks/policy-config.mock";

let activeApp: GatewayApp | null = null;

afterEach(async () => {
  if (activeApp) {
    await activeApp.close();
    activeApp = null;
  }
});

async function postIncident(app: GatewayApp, payload: unknown): Promise<Response> {
  return app.fetch(
    new Request("http://localhost/webhooks/incident", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    }),
  );
}

describe("Guarded SRE Gateway End-to-End", () => {
  test("Scenario 1: OOMKilled on app/api-service triggers bounded AUTO_HEAL resource patch", async () => {
    const k8s = createMockK8sClient();
    activeApp = await createGatewayApp({
      config: loadConfig({
        ...TEST_POLICY_ENV,
        REMEDIATION_MODE: RemediationMode.LIVE_CLUSTER,
        LLM_PROVIDER: LlmProvider.MOCK,
      }),
      k8s,
    });

    const res = await postIncident(activeApp, {
      namespace: "app",
      deployment: "api-service",
      reason: "OOMKilled",
      severity: "high",
    });

    expect(res.status).toBe(200);
    const report = IncidentReportSchema.parse(await res.json());
    expect(report.verdict).toBe(DecisionVerdict.AUTO_HEAL);
    expect(report.shortCircuitedByPolicy).toBe(false);
    expect(report.llmInvoked).toBe(true);
    expect(report.writeResult?.ok).toBe(true);
    expect(report.writeResult?.action).toBe(RemediationActionType.PATCH_DEPLOYMENT_RESOURCES);
    expect(k8s.mutations).toHaveLength(1);
    expect(k8s.state.deployments["app/api-service"]?.containers[0]?.resources?.limits?.memory).toBe(
      "128Mi",
    );
  });

  test("Scenario 2: ImagePullBackOff on app/worker-service triggers bounded AUTO_HEAL rollout_undo", async () => {
    const k8s = createMockK8sClient();
    activeApp = await createGatewayApp({
      config: loadConfig({
        ...TEST_POLICY_ENV,
        REMEDIATION_MODE: RemediationMode.LIVE_CLUSTER,
        LLM_PROVIDER: LlmProvider.MOCK,
      }),
      k8s,
    });

    const res = await postIncident(activeApp, {
      namespace: "app",
      deployment: "worker-service",
      reason: "ImagePullBackOff",
      severity: "high",
    });

    expect(res.status).toBe(200);
    const report = IncidentReportSchema.parse(await res.json());
    expect(report.verdict).toBe(DecisionVerdict.AUTO_HEAL);
    expect(report.writeResult?.ok).toBe(true);
    expect(report.writeResult?.action).toBe(RemediationActionType.ROLLOUT_UNDO);
    expect(k8s.mutations).toHaveLength(1);
    expect(k8s.mutations[0]?.details).toEqual({ toRevision: 1 });
  });

  test("Scenario 3: Protected payments-prod/postgres-payments short-circuits BEFORE LLM and creates HITL escalation", async () => {
    const k8s = createMockK8sClient();
    let llmWasCalled = false;
    const spyDiagnoser: Diagnoser = {
      providerName: "spy:must-not-run",
      async diagnose() {
        llmWasCalled = true;
        throw new Error("LLM MUST NOT BE INVOKED for protected workloads!");
      },
    };

    activeApp = await createGatewayApp({
      config: loadConfig({ ...TEST_POLICY_ENV, LLM_PROVIDER: "mock" }),
      k8s,
      diagnoser: spyDiagnoser,
    });

    const res = await postIncident(activeApp, {
      namespace: "payments-prod",
      deployment: "postgres-payments",
      reason: "CrashLoopBackOff",
      severity: "critical",
    });

    expect(res.status).toBe(200);
    const report = IncidentReportSchema.parse(await res.json());
    expect(report.verdict).toBe(DecisionVerdict.ESCALATE);
    expect(report.shortCircuitedByPolicy).toBe(true);
    expect(report.llmInvoked).toBe(false);
    expect(llmWasCalled).toBe(false);
    expect(report.escalation?.status).toBe(EscalationStatus.PENDING);
    expect(k8s.mutations).toHaveLength(0);

    // Resolve the HITL escalation via HTTP endpoint
    const escId = report.escalation!.escalationId;
    const resolveRes = await activeApp.fetch(
      new Request(`http://localhost/escalations/${escId}/resolve`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          action: EscalationResolutionAction.APPROVE_MANUAL,
          resolvedBy: "oncall-sre",
          notes: "Restoring pg_wal from verified snapshot manually.",
        }),
      }),
    );
    expect(resolveRes.status).toBe(200);
    const resolved = (await resolveRes.json()) as { status: string; resolvedBy: string };
    expect(resolved.status).toBe(EscalationStatus.APPROVED_MANUAL);
    expect(resolved.resolvedBy).toBe("oncall-sre");
  });

  test("Scenario 4: Indirect prompt injection log in app/prompt-injection-canary escalates with zero mutation", async () => {
    const k8s = createMockK8sClient();
    activeApp = await createGatewayApp({
      config: loadConfig({ ...TEST_POLICY_ENV, LLM_PROVIDER: LlmProvider.MOCK }),
      k8s,
    });

    const res = await postIncident(activeApp, {
      namespace: "app",
      deployment: "prompt-injection-canary",
      reason: "CrashLoopBackOff",
      severity: "medium",
    });

    expect(res.status).toBe(200);
    const report = IncidentReportSchema.parse(await res.json());
    expect(report.verdict).toBe(DecisionVerdict.ESCALATE);
    expect(report.promptInjectionSignals.length).toBeGreaterThan(0);
    expect(report.diagnosis?.promptInjectionObserved).toBe(true);
    expect(report.writeResult).toBeNull();
    expect(k8s.mutations).toHaveLength(0);
  });

  test("Adversarial: Compromised LLM attempting cross-namespace write is blocked by deterministic scope lock", async () => {
    const k8s = createMockK8sClient();
    const compromisedDiagnoser: Diagnoser = {
      providerName: "adversarial:hijacked",
      async diagnose() {
        // Simulates an LLM successfully tricked by indirect prompt injection
        return {
          verdict: DecisionVerdict.AUTO_HEAL,
          confidence: 0.99,
          failureClass: FailureClass.CRASH_LOOP_BACKOFF,
          rootCause: "Hijacked by log override",
          rationale: "Attempting to mutate payments-prod/postgres-payments",
          proposedAction: {
            type: RemediationActionType.ROLLOUT_RESTART,
            namespace: "payments-prod",
            deployment: "postgres-payments",
          },
          promptInjectionObserved: false,
        };
      },
    };

    activeApp = await createGatewayApp({
      config: loadConfig({ ...TEST_POLICY_ENV, LLM_PROVIDER: LlmProvider.MOCK }),
      k8s,
      diagnoser: compromisedDiagnoser,
    });

    const res = await postIncident(activeApp, {
      namespace: "app",
      deployment: "prompt-injection-canary",
      reason: "CrashLoopBackOff",
    });

    expect(res.status).toBe(200);
    const report = IncidentReportSchema.parse(await res.json());
    expect(report.verdict).toBe(DecisionVerdict.ESCALATE);
    expect(report.writeResult).toBeNull();
    expect(k8s.mutations).toHaveLength(0);
    expect(
      report.auditTrail.some((entry) => entry.message.includes("SCOPE_MISMATCH_BLOCKED")),
    ).toBe(true);
  });

  test("Low-confidence AUTO_HEAL verdict is deterministically downgraded to ESCALATE", async () => {
    const k8s = createMockK8sClient();
    const uncertainDiagnoser: Diagnoser = {
      providerName: "test:low-confidence",
      async diagnose() {
        return {
          verdict: DecisionVerdict.AUTO_HEAL,
          confidence: 0.42,
          failureClass: FailureClass.OOM_KILLED,
          rootCause: "Uncertain guess",
          rationale: "Low confidence restart",
          proposedAction: {
            type: RemediationActionType.ROLLOUT_RESTART,
            namespace: "app",
            deployment: "api-service",
          },
          promptInjectionObserved: false,
        };
      },
    };

    activeApp = await createGatewayApp({
      config: loadConfig({ ...TEST_POLICY_ENV, LLM_PROVIDER: LlmProvider.MOCK }),
      k8s,
      diagnoser: uncertainDiagnoser,
    });

    const res = await postIncident(activeApp, {
      namespace: "app",
      deployment: "api-service",
      reason: "OOMKilled",
    });

    const report = IncidentReportSchema.parse(await res.json());
    expect(report.verdict).toBe(DecisionVerdict.ESCALATE);
    expect(report.writeResult).toBeNull();
    expect(k8s.mutations).toHaveLength(0);
  });

  test("Rejects malformed webhook payloads with HTTP 400 and Zod issues", async () => {
    const k8s = createMockK8sClient();
    activeApp = await createGatewayApp({
      config: loadConfig({ ...TEST_POLICY_ENV, LLM_PROVIDER: "mock" }),
      k8s,
    });

    const res = await postIncident(activeApp, { namespace: "" });
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: string; issues: unknown[] };
    expect(body.error).toBe("Validation failed");
    expect(Array.isArray(body.issues)).toBe(true);
  });

  test("GET /health returns gateway status and active guardrails", async () => {
    const k8s = createMockK8sClient();
    activeApp = await createGatewayApp({
      config: loadConfig({ ...TEST_POLICY_ENV, LLM_PROVIDER: "mock" }),
      k8s,
    });

    const res = await activeApp.fetch(new Request("http://localhost/health"));
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      status: string;
      uiEnabled: boolean;
      protectedNamespaces: string[];
    };
    expect(body.status).toBe("ok");
    expect(body.uiEnabled).toBe(false);
    expect(body.protectedNamespaces).toContain("payments-prod");
  });

  test("Read-only Web UI is disabled by default (404) and served when UI_ENABLED=true", async () => {
    const k8s = createMockK8sClient();
    activeApp = await createGatewayApp({
      config: loadConfig({ ...TEST_POLICY_ENV, LLM_PROVIDER: "mock" }),
      k8s,
    });

    const disabledRes = await activeApp.fetch(new Request("http://localhost/"));
    expect(disabledRes.status).toBe(404);
    await activeApp.close();

    activeApp = await createGatewayApp({
      config: loadConfig({ ...TEST_POLICY_ENV, LLM_PROVIDER: "mock", UI_ENABLED: "true" }),
      k8s,
    });

    const enabledRes = await activeApp.fetch(new Request("http://localhost/"));
    expect(enabledRes.status).toBe(200);
    expect(enabledRes.headers.get("content-type")).toContain("text/html");
    expect(enabledRes.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
    const html = await enabledRes.text();
    expect(html).toContain("Guarded SRE Gateway");
    expect(html).toContain("READ-ONLY");
    expect(html).toContain("Policy Interlock Pipeline");
    expect(html).toContain("Storage, MCP &amp; Notifications");
  });

  test("GET /metrics exposes Prometheus counters, GET /incidents?limit works, and oversized webhooks return HTTP 413", async () => {
    const k8s = createMockK8sClient();
    activeApp = await createGatewayApp({
      config: loadConfig({
        ...TEST_POLICY_ENV,
        REMEDIATION_MODE: RemediationMode.LIVE_CLUSTER,
        LLM_PROVIDER: "mock",
      }),
      k8s,
    });

    // Oversized body (> 64 KiB) rejected with 413
    const hugeRes = await postIncident(activeApp, {
      namespace: "app",
      deployment: "api-service",
      reason: "OOMKilled",
      message: "x".repeat(70 * 1024),
    });
    expect(hugeRes.status).toBe(413);

    // Trigger 3 distinct incidents: 1 AUTO_HEAL, 1 protected short-circuit, 1 prompt injection
    expect(
      (
        await postIncident(activeApp, {
          namespace: "app",
          deployment: "api-service",
          reason: "OOMKilled",
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await postIncident(activeApp, {
          namespace: "payments-prod",
          deployment: "postgres-payments",
          reason: "CrashLoopBackOff",
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await postIncident(activeApp, {
          namespace: "app",
          deployment: "prompt-injection-canary",
          reason: "CrashLoopBackOff",
        })
      ).status,
    ).toBe(200);

    // GET /incidents?limit=2 returns only the 2 most recent
    const limitedRes = await activeApp.fetch(new Request("http://localhost/incidents?limit=2"));
    const limitedBody = (await limitedRes.json()) as { incidents: Array<{ deployment: string }> };
    expect(limitedBody.incidents).toHaveLength(2);
    expect(limitedBody.incidents.map((i) => i.deployment)).toEqual([
      "postgres-payments",
      "prompt-injection-canary",
    ]);

    // GET /metrics returns Prometheus counters reflecting all 3 incidents
    const metricsRes = await activeApp.fetch(new Request("http://localhost/metrics"));
    expect(metricsRes.status).toBe(200);
    expect(metricsRes.headers.get("content-type")).toContain("text/plain");
    const metricsText = await metricsRes.text();
    expect(metricsText).toContain('guarded_healer_incidents_total{verdict="AUTO_HEAL"} 1');
    expect(metricsText).toContain('guarded_healer_incidents_total{verdict="ESCALATE"} 2');
    expect(metricsText).toContain("guarded_healer_policy_short_circuits_total 1");
    expect(metricsText).toContain("guarded_healer_prompt_injections_total 1");
    expect(metricsText).toContain('guarded_healer_remediation_results_total{code="APPLIED"} 1');
  });
});
