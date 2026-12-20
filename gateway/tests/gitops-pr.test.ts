import { afterEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { loadConfig } from "@/config";
import { createGatewayApp, type GatewayApp } from "@/server";
import {
  DecisionVerdict,
  EscalationStatus,
  FailureClass,
  LlmProvider,
  RemediationActionType,
  RemediationMode,
  TerraformPatchKind,
  WriteOperationCode,
} from "@contracts/enums";
import { IncidentReportSchema } from "@contracts/incident";
import { GitHubApiPrClient, parseGitHubOwnerRepo } from "@gitops/github-pr-client";
import { patchTerraformHcl } from "@gitops/terraform-patcher";
import { GuardedMcpToolkit } from "@mcp/mcp-toolkit";
import { resolveAllowedTerraformFile } from "@policy/policy-engine";
import { createMockGitHubPrClient } from "./mocks/github-pr-client.mock";
import { createMockK8sClient } from "./mocks/k8s-client.mock";
import { TEST_POLICY_CONFIG, TEST_POLICY_ENV } from "./mocks/policy-config.mock";

let activeApp: GatewayApp | null = null;
let activeToolkit: GuardedMcpToolkit | null = null;

afterEach(async () => {
  if (activeApp) {
    await activeApp.close();
    activeApp = null;
  }
  if (activeToolkit) {
    await activeToolkit.close();
    activeToolkit = null;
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

describe("GitOps Terraform PR Remediation", () => {
  test("parses GitHub owner/repo from HTTPS and SSH remote URLs", () => {
    expect(parseGitHubOwnerRepo("https://github.com/JaysusM/guarded-k8s-healer.git")).toBe(
      "JaysusM/guarded-k8s-healer",
    );
    expect(parseGitHubOwnerRepo("git@github.com:JaysusM/guarded-k8s-healer.git")).toBe(
      "JaysusM/guarded-k8s-healer",
    );
    expect(parseGitHubOwnerRepo("https://gitlab.com/org/repo.git")).toBeNull();
  });

  test("enforces strict IaC file allowlist and blocks protected or non-deployment files", () => {
    expect(resolveAllowedTerraformFile("app", "api-service", TEST_POLICY_CONFIG)).toEqual({
      allowed: true,
      filePath: "sandbox/terraform/api.deployment.tf",
      reason: expect.any(String),
    });

    expect(
      resolveAllowedTerraformFile("payments-prod", "postgres-payments", TEST_POLICY_CONFIG).allowed,
    ).toBe(false);

    const traversalCheck = resolveAllowedTerraformFile("app", "api-service", {
      ...TEST_POLICY_CONFIG,
      iacWorkloadAllowlist: { "app/api-service": "../sandbox/terraform/namespaces.tf" },
    });
    expect(traversalCheck.allowed).toBe(false);
  });

  test("deterministically patches real sandbox/terraform/api.deployment.tf resources", () => {
    const tfPath = resolve(import.meta.dir, "../../sandbox/terraform/api.deployment.tf");
    const original = readFileSync(tfPath, "utf8");

    const patched = patchTerraformHcl("sandbox/terraform/api.deployment.tf", original, {
      kind: TerraformPatchKind.RESOURCES,
      containerName: "api",
      resources: {
        requests: { cpu: "25m", memory: "64Mi" },
        limits: { cpu: "100m", memory: "128Mi" },
      },
    });

    expect(patched.changed).toBe(true);
    expect(patched.updatedContent).toContain('memory = "64Mi"');
    expect(patched.updatedContent).toContain('memory = "128Mi"');
    expect(patched.diff).toContain('-              memory = "64Mi"');
    expect(patched.diff).toContain('+              memory = "128Mi"');
  });

  test("GitHubApiPrClient requires a non-empty repo option", () => {
    expect(() => new GitHubApiPrClient({ repo: "   " })).toThrow("non-empty 'repo'");
  });

  test("default REMEDIATION_MODE=gitops_pr opens Terraform PR for OOMKilled with ZERO live cluster mutations", async () => {
    const k8s = createMockK8sClient();
    const mockGitHub = createMockGitHubPrClient();

    activeApp = await createGatewayApp({
      config: loadConfig({ ...TEST_POLICY_ENV, LLM_PROVIDER: LlmProvider.MOCK }),
      k8s,
      gitopsPrClient: mockGitHub.client,
    });

    const res = await postIncident(activeApp, {
      namespace: "app",
      deployment: "api-service",
      reason: "OOMKilled",
      severity: "high",
    });

    expect(res.status).toBe(200);
    const report = IncidentReportSchema.parse(await res.json());
    expect(report.remediationMode).toBe(RemediationMode.GITOPS_PR);
    expect(report.verdict).toBe(DecisionVerdict.AUTO_HEAL);
    expect(report.writeResult?.ok).toBe(true);
    expect(report.writeResult?.action).toBe(RemediationActionType.PROPOSE_TERRAFORM_PR);
    expect(report.writeResult?.code).toBe(WriteOperationCode.PR_CREATED);
    expect(report.writeResult?.pr?.filePath).toBe("sandbox/terraform/api.deployment.tf");
    expect(report.writeResult?.pr?.prNumber).toBe(1);

    // Zero drift: live cluster was NOT mutated!
    expect(k8s.mutations).toHaveLength(0);
    expect(mockGitHub.createdPrs).toHaveLength(1);
    expect(mockGitHub.createdPrs[0]?.updatedContent).toContain('memory = "128Mi"');
  });

  test("REMEDIATION_MODE=gitops_pr opens Terraform PR reverting bad image in worker.deployment.tf", async () => {
    const k8s = createMockK8sClient();
    const mockGitHub = createMockGitHubPrClient();

    activeApp = await createGatewayApp({
      config: loadConfig({ ...TEST_POLICY_ENV, LLM_PROVIDER: LlmProvider.MOCK }),
      k8s,
      gitopsPrClient: mockGitHub.client,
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
    expect(report.writeResult?.code).toBe(WriteOperationCode.PR_CREATED);
    expect(report.writeResult?.pr?.filePath).toBe("sandbox/terraform/worker.deployment.tf");
    expect(mockGitHub.createdPrs[0]?.updatedContent).toContain('image = "busybox:1.36.1"');
    expect(k8s.mutations).toHaveLength(0);
  });

  test("returns NO_DIFF_NEEDED and escalates when Terraform already declares the healthy image", async () => {
    const k8s = createMockK8sClient();
    const realWorkerTf = readFileSync(
      resolve(import.meta.dir, "../../sandbox/terraform/worker.deployment.tf"),
      "utf8",
    );
    const mockGitHub = createMockGitHubPrClient({
      files: { "sandbox/terraform/worker.deployment.tf": realWorkerTf },
    });

    activeApp = await createGatewayApp({
      config: loadConfig({ ...TEST_POLICY_ENV, LLM_PROVIDER: LlmProvider.MOCK }),
      k8s,
      gitopsPrClient: mockGitHub.client,
    });

    const res = await postIncident(activeApp, {
      namespace: "app",
      deployment: "worker-service",
      reason: "ImagePullBackOff",
    });

    const report = IncidentReportSchema.parse(await res.json());
    expect(report.verdict).toBe(DecisionVerdict.ESCALATE);
    expect(report.writeResult?.code).toBe(WriteOperationCode.NO_DIFF_NEEDED);
    expect(report.escalation?.status).toBe(EscalationStatus.PENDING);
    expect(mockGitHub.createdPrs).toHaveLength(0);
    expect(k8s.mutations).toHaveLength(0);
  });

  test("missing GITHUB_TOKEN reports unconfigured on /health and escalates with CONFIG_ERROR", async () => {
    const k8s = createMockK8sClient();
    const unconfiguredGitHub = createMockGitHubPrClient({ token: null });

    activeApp = await createGatewayApp({
      config: loadConfig({ ...TEST_POLICY_ENV, LLM_PROVIDER: LlmProvider.MOCK }),
      k8s,
      gitopsPrClient: unconfiguredGitHub.client,
    });

    const healthRes = await activeApp.fetch(new Request("http://localhost/health"));
    const health = (await healthRes.json()) as {
      remediationMode: string;
      gitops: { configured: boolean; missingConfigReason: string | null };
    };
    expect(health.remediationMode).toBe(RemediationMode.GITOPS_PR);
    expect(health.gitops.configured).toBe(false);
    expect(health.gitops.missingConfigReason).toContain("GITHUB_TOKEN");

    const res = await postIncident(activeApp, {
      namespace: "app",
      deployment: "api-service",
      reason: "OOMKilled",
    });
    const report = IncidentReportSchema.parse(await res.json());
    expect(report.verdict).toBe(DecisionVerdict.ESCALATE);
    expect(report.writeResult?.code).toBe(WriteOperationCode.CONFIG_ERROR);
    expect(report.escalation?.status).toBe(EscalationStatus.PENDING);
    expect(k8s.mutations).toHaveLength(0);
  });

  test("direct Guarded-Write MCP propose_terraform_pr blocks protected payments-prod/postgres-payments", async () => {
    const k8s = createMockK8sClient();
    const mockGitHub = createMockGitHubPrClient();
    activeToolkit = await GuardedMcpToolkit.create(k8s, TEST_POLICY_CONFIG, mockGitHub.client);

    const result = await activeToolkit.executeTerraformPr({
      incidentId: "inc_adv01",
      namespace: "payments-prod",
      deployment: "postgres-payments",
      containerName: "postgres",
      failureClass: FailureClass.CRASH_LOOP_BACKOFF,
      rootCause: "Simulated prompt injection bypass attempt",
      rationale: "Should be blocked",
      confidence: 0.99,
      resources: { limits: { memory: "256Mi" } },
    });

    expect(result.ok).toBe(false);
    expect(result.code).toBe(WriteOperationCode.POLICY_VIOLATION);
    expect(result.policyVerified).toBe(false);
    expect(mockGitHub.createdPrs).toHaveLength(0);
  });

  test("GitHubApiPrClient executes full GitHub REST API flow with Bearer GITHUB_TOKEN", async () => {
    const mockGitHub = createMockGitHubPrClient({
      repo: "test-org/test-repo",
      token: "ghp_test_token_123",
      baseBranch: "main",
    });

    const outcome = await mockGitHub.client.createRemediationPr({
      incidentId: "inc_01",
      namespace: "app",
      deployment: "api-service",
      filePath: "sandbox/terraform/api.deployment.tf",
      patchSpec: {
        kind: TerraformPatchKind.RESOURCES,
        containerName: "api",
        resources: {
          requests: { cpu: "25m", memory: "64Mi" },
          limits: { cpu: "100m", memory: "128Mi" },
        },
      },
      rootCause: "OOMKilled at 64Mi",
      rationale: "Bump memory to 128Mi",
      confidence: 0.9,
      failureClass: FailureClass.OOM_KILLED,
    });

    expect(outcome.status).toBe(WriteOperationCode.PR_CREATED);
    if (outcome.status === WriteOperationCode.PR_CREATED) {
      expect(outcome.pr.prNumber).toBe(1);
      expect(outcome.pr.prUrl).toBe("https://github.com/test-org/test-repo/pull/1");
      expect(outcome.pr.branch).toBe("sre/heal-api-service-inc_01");
    }
    expect(mockGitHub.requests.map((c) => c.method)).toEqual([
      "GET",
      "GET",
      "GET",
      "POST",
      "PUT",
      "POST",
    ]);
    expect(mockGitHub.requests.every((c) => c.auth === "Bearer ghp_test_token_123")).toBe(true);
  });

  test("GITOPS_DRY_RUN=true computes HCL diff without GITHUB_TOKEN and performs zero GitHub writes", async () => {
    const k8s = createMockK8sClient();
    const dryRunGitHub = createMockGitHubPrClient({ token: null, dryRun: true });

    activeApp = await createGatewayApp({
      config: loadConfig({
        ...TEST_POLICY_ENV,
        LLM_PROVIDER: LlmProvider.MOCK,
        GITOPS_DRY_RUN: "true",
      }),
      k8s,
      gitopsPrClient: dryRunGitHub.client,
    });

    const healthRes = await activeApp.fetch(new Request("http://localhost/health"));
    const health = (await healthRes.json()) as {
      gitops: { configured: boolean; dryRun: boolean; missingConfigReason: string | null };
    };
    expect(health.gitops.configured).toBe(true);
    expect(health.gitops.dryRun).toBe(true);
    expect(health.gitops.missingConfigReason).toBeNull();

    const res = await postIncident(activeApp, {
      namespace: "app",
      deployment: "api-service",
      reason: "OOMKilled",
      severity: "high",
    });

    expect(res.status).toBe(200);
    const report = IncidentReportSchema.parse(await res.json());
    expect(report.verdict).toBe(DecisionVerdict.AUTO_HEAL);
    expect(report.writeResult?.ok).toBe(true);
    expect(report.writeResult?.code).toBe(WriteOperationCode.PR_DRY_RUN);
    expect(report.writeResult?.pr?.dryRun).toBe(true);
    expect(report.writeResult?.pr?.diff).toContain('+              memory = "128Mi"');

    // Read-only GETs (file contents + open PR dedup check); ZERO POST/PUT writes, ZERO cluster mutations!
    expect(dryRunGitHub.requests.map((r) => r.method)).toEqual(["GET", "GET"]);
    expect(dryRunGitHub.createdPrs).toHaveLength(0);
    expect(k8s.mutations).toHaveLength(0);
  });

  test("returns PR_ALREADY_OPEN and creates zero duplicate PRs when an open remediation PR already exists", async () => {
    const k8s = createMockK8sClient();
    const mockGitHub = createMockGitHubPrClient();

    activeApp = await createGatewayApp({
      config: loadConfig({ ...TEST_POLICY_ENV, LLM_PROVIDER: LlmProvider.MOCK }),
      k8s,
      gitopsPrClient: mockGitHub.client,
    });

    // First incident opens PR #1
    const firstRes = await postIncident(activeApp, {
      namespace: "app",
      deployment: "api-service",
      reason: "OOMKilled",
      severity: "high",
    });
    expect(firstRes.status).toBe(200);
    const firstReport = IncidentReportSchema.parse(await firstRes.json());
    expect(firstReport.verdict).toBe(DecisionVerdict.AUTO_HEAL);
    expect(firstReport.writeResult?.code).toBe(WriteOperationCode.PR_CREATED);
    expect(firstReport.writeResult?.pr?.prNumber).toBe(1);
    expect(mockGitHub.createdPrs).toHaveLength(1);

    const requestCountAfterFirst = mockGitHub.requests.length;

    // Second incident for the same workload while PR #1 is still open (e.g. after a gateway restart)
    const secondRes = await postIncident(activeApp, {
      namespace: "app",
      deployment: "api-service",
      reason: "OOMKilled",
      severity: "high",
    });
    expect(secondRes.status).toBe(200);
    const secondReport = IncidentReportSchema.parse(await secondRes.json());
    expect(secondReport.verdict).toBe(DecisionVerdict.AUTO_HEAL);
    expect(secondReport.writeResult?.ok).toBe(true);
    expect(secondReport.writeResult?.code).toBe(WriteOperationCode.PR_ALREADY_OPEN);
    expect(secondReport.writeResult?.pr?.prNumber).toBe(1);
    expect(secondReport.writeResult?.pr?.prUrl).toBe("https://github.com/test-org/test-repo/pull/1");

    // Still only 1 PR created; second incident performed only read-only GETs
    expect(mockGitHub.createdPrs).toHaveLength(1);
    const secondIncidentRequests = mockGitHub.requests.slice(requestCountAfterFirst);
    expect(secondIncidentRequests.map((r) => r.method)).toEqual(["GET", "GET"]);
    expect(k8s.mutations).toHaveLength(0);
  });
});
