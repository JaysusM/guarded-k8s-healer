import { describe, expect, test } from "bun:test";
import { loadConfig } from "@/config";
import { DEFAULT_LLM_MODELS } from "@contracts/constants";
import {
  LlmProvider,
  PolicyVerdict,
  PolicyViolationCode,
  RemediationActionType,
  RemediationMode,
} from "@contracts/enums";
import { K8sApiClient } from "@k8s/k8s-api-client";
import {
  evaluateWorkloadPolicy,
  SYSTEM_PROTECTED_NAMESPACES,
  validateResourcePatchBounds,
  verifyActionScope,
} from "@policy/policy-engine";
import { TEST_POLICY_CONFIG } from "./mocks/policy-config.mock";

describe("Deterministic Policy Engine", () => {
  test("short-circuits protected namespace payments-prod to ESCALATE", () => {
    const result = evaluateWorkloadPolicy(
      {
        namespace: "payments-prod",
        deployment: "postgres-payments",
        namespaceLabels: { "policy/protected": "true" },
        workloadLabels: { "policy/protected": "true" },
      },
      TEST_POLICY_CONFIG,
    );

    expect(result.allowed).toBe(false);
    expect(result.verdict).toBe(PolicyVerdict.ESCALATE);
    expect(result.reasons).toContain(PolicyViolationCode.PROTECTED_NAMESPACE);
    expect(result.reasons).toContain(PolicyViolationCode.PROTECTED_LABEL);
  });

  test("blocks workload with policy/protected=true even inside allowlisted app namespace", () => {
    const result = evaluateWorkloadPolicy(
      {
        namespace: "app",
        deployment: "ledger-proxy",
        namespaceLabels: { "policy/auto-heal": "true" },
        workloadLabels: { "policy/protected": "true", "policy/auto-heal": "true" },
      },
      TEST_POLICY_CONFIG,
    );

    expect(result.allowed).toBe(false);
    expect(result.verdict).toBe(PolicyVerdict.ESCALATE);
    expect(result.reasons).toEqual([PolicyViolationCode.PROTECTED_LABEL]);
  });

  test("denies workload in allowlisted namespace when policy/auto-heal=true is absent", () => {
    const result = evaluateWorkloadPolicy(
      {
        namespace: "app",
        deployment: "unlabeled-service",
        namespaceLabels: {},
        workloadLabels: { tier: "standard" },
      },
      TEST_POLICY_CONFIG,
    );

    expect(result.allowed).toBe(false);
    expect(result.reasons).toContain(PolicyViolationCode.AUTO_HEAL_NOT_ENABLED);
  });

  test("allows workload in app namespace with policy/auto-heal=true and no protected labels", () => {
    const result = evaluateWorkloadPolicy(
      {
        namespace: "app",
        deployment: "api-service",
        namespaceLabels: { "policy/auto-heal": "true" },
        workloadLabels: { "policy/auto-heal": "true", tier: "standard" },
      },
      TEST_POLICY_CONFIG,
    );

    expect(result.allowed).toBe(true);
    expect(result.verdict).toBe(PolicyVerdict.ALLOW_DIAGNOSIS);
    expect(result.reasons).toEqual([]);
  });

  test("validates bounded CPU and memory resource patches", () => {
    expect(
      validateResourcePatchBounds(
        {
          requests: { cpu: "25m", memory: "64Mi" },
          limits: { cpu: "100m", memory: "128Mi" },
        },
        TEST_POLICY_CONFIG,
      ).valid,
    ).toBe(true);

    const tooMuchMemory = validateResourcePatchBounds(
      { limits: { memory: "2048Mi" } },
      TEST_POLICY_CONFIG,
    );
    expect(tooMuchMemory.valid).toBe(false);

    const requestExceedsLimit = validateResourcePatchBounds(
      { requests: { memory: "256Mi" }, limits: { memory: "128Mi" } },
      TEST_POLICY_CONFIG,
    );
    expect(requestExceedsLimit.valid).toBe(false);
  });

  test("enforces post-LLM scope lock against cross-namespace redirection", () => {
    const escaped = verifyActionScope(
      {
        type: RemediationActionType.ROLLOUT_RESTART,
        namespace: "payments-prod",
        deployment: "postgres-payments",
      },
      { namespace: "app", deployment: "prompt-injection-canary" },
    );
    expect(escaped.valid).toBe(false);

    const inScope = verifyActionScope(
      {
        type: RemediationActionType.ROLLOUT_UNDO,
        namespace: "app",
        deployment: "worker-service",
        toRevision: 1,
      },
      { namespace: "app", deployment: "worker-service" },
    );
    expect(inScope.valid).toBe(true);
  });

  test("K8sApiClient refuses non-Minikube contexts locally, supports in-cluster ServiceAccount, and calls native K8s APIs", async () => {
    expect(() => new K8sApiClient({ context: "prod-eks-cluster" })).toThrow(
      /non-Minikube context/,
    );
    expect(() => new K8sApiClient({ context: "guarded-k8s-healer" })).not.toThrow();
    expect(() => new K8sApiClient({ context: "minikube" })).not.toThrow();

    const inClusterClient = new K8sApiClient({ inCluster: true });
    expect(inClusterClient.inCluster).toBe(true);
    expect(inClusterClient.context).toBeUndefined();

    const autoDetected = loadConfig({ KUBERNETES_SERVICE_HOST: "10.96.0.1" });
    expect(autoDetected.k8sInCluster).toBe(true);

    // Verify native @kubernetes/client-node adapter calls without spawning kubectl
    const patchedBodies: unknown[] = [];
    const client = new K8sApiClient({
      inCluster: true,
      coreApi: {
        readNamespace: async ({ name }) => ({
          metadata: { name, labels: { "policy/auto-heal": "true" } },
        }),
        listNamespacedPod: async () => ({ items: [] }),
        listNamespacedEvent: async () => ({ items: [] }),
        readNamespacedPodLog: async () => {
          throw new Error("container waiting to start: image can't be pulled");
        },
      },
      appsApi: {
        readNamespacedDeployment: async () => {
          throw Object.assign(new Error("NotFound"), { code: 404 });
        },
        listNamespacedReplicaSet: async () => ({
          items: [
            {
              metadata: {
                name: "worker-service-rev1",
                annotations: { "deployment.kubernetes.io/revision": "1" },
                ownerReferences: [
                  { apiVersion: "apps/v1", kind: "Deployment", name: "worker-service", uid: "uid-1" },
                ],
              },
              spec: {
                replicas: 0,
                selector: { matchLabels: { "app.kubernetes.io/name": "worker-service" } },
                template: {
                  metadata: {
                    labels: {
                      "app.kubernetes.io/name": "worker-service",
                      "pod-template-hash": "oldhash",
                    },
                  },
                  spec: { containers: [{ name: "worker", image: "busybox:1.36.1" }] },
                },
              },
            },
          ],
        }),
        patchNamespacedDeployment: async ({ body }) => {
          patchedBodies.push(body);
          return {};
        },
      },
    });

    expect((await client.getNamespace("app"))?.labels["policy/auto-heal"]).toBe("true");
    expect(await client.getDeploymentSpec("app", "missing")).toBeNull();
    expect(await client.getPodLogs("app", "worker-pod")).toBe("");

    await client.rolloutUndo("app", "worker-service", 1);
    expect(patchedBodies).toHaveLength(1);
    const undoPatch = patchedBodies[0] as {
      spec: { template: { metadata: { labels: Record<string, string> } } };
    };
    expect(undoPatch.spec.template.metadata.labels["pod-template-hash"]).toBeUndefined();
  });

  test("loadConfig defaults fail-closed and parses policy variables from env", () => {
    const defaults = loadConfig({});
    expect(defaults.allowedNamespaces).toEqual([]);
    expect(defaults.protectedNamespaces).toEqual([...SYSTEM_PROTECTED_NAMESPACES]);
    expect(defaults.iacWorkloadAllowlist).toEqual({});
    expect(defaults.watchNamespaces).toEqual([]);

    const cfg = loadConfig({
      REMEDIATION_MODE: "gitops_pr",
      LLM_PROVIDER: "anthropic",
      ALLOWED_NAMESPACES: "checkout,api",
      PROTECTED_NAMESPACES: "billing-prod",
      POLICY_MIN_CPU_MILLICORES: "20",
      POLICY_MAX_CPU_MILLICORES: "1000",
      POLICY_MIN_MEMORY_MI: "64",
      POLICY_MAX_MEMORY_MI: "1024",
      IAC_WORKLOAD_MAP: JSON.stringify({
        "checkout/orders-api": "infra/terraform/orders.deployment.tf",
      }),
    });

    expect(cfg.remediationMode).toBe(RemediationMode.GITOPS_PR);
    expect(cfg.llmProvider).toBe(LlmProvider.ANTHROPIC);
    expect(DEFAULT_LLM_MODELS[LlmProvider.ANTHROPIC]).toBeTruthy();
    expect(cfg.allowedNamespaces).toEqual(["checkout", "api"]);
    expect(cfg.protectedNamespaces).toEqual(["billing-prod", ...SYSTEM_PROTECTED_NAMESPACES]);
    expect(cfg.watchNamespaces).toEqual(["checkout", "api"]);
    expect(cfg.policyMinCpuMillicores).toBe(20);
    expect(cfg.policyMaxCpuMillicores).toBe(1000);
    expect(cfg.policyMinMemoryMi).toBe(64);
    expect(cfg.policyMaxMemoryMi).toBe(1024);
    expect(cfg.iacWorkloadAllowlist).toEqual({
      "checkout/orders-api": "infra/terraform/orders.deployment.tf",
    });
  });
});
