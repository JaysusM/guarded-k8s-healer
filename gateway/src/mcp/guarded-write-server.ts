import { GATEWAY_VERSION, MCP_WRITE_TOOLS } from "@contracts/constants";
import {
  RemediationActionType,
  TerraformPatchKind,
  WriteOperationCode,
} from "@contracts/enums";
import {
  ContainerResourcesSchema,
  type WriteOperationResult,
  WriteOperationResultSchema,
} from "@contracts/k8s";
import type { GitOpsPrClient, TerraformPatchSpec } from "@gitops/gitops.types";
import type { K8sClient } from "@k8s/k8s-client";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import {
  evaluateWorkloadPolicy,
  resolveAllowedTerraformFile,
  validateResourcePatchBounds,
} from "@policy/policy-engine";
import type { PolicyConfig } from "@policy/policy-engine.types";
import { z } from "zod";

export const GUARDED_WRITE_TOOL_NAMES = Object.values(MCP_WRITE_TOOLS);

function writeResultResponse(result: WriteOperationResult) {
  const validated = WriteOperationResultSchema.parse(result);
  return {
    isError: !validated.ok,
    content: [{ type: "text" as const, text: JSON.stringify(validated) }],
  };
}

/**
 * Guarded-Write MCP server.
 * Defense in depth: independently re-fetches live namespace & deployment metadata
 * and re-verifies deterministic policy rules on EVERY mutation call.
 */
export function createGuardedWriteMcpServer(
  k8s: K8sClient,
  policyConfig: PolicyConfig,
  gitopsPrClient?: GitOpsPrClient,
): McpServer {
  const server = new McpServer({
    name: "guarded-k8s-healer-guarded-write",
    version: GATEWAY_VERSION,
  });

  async function verifyWriteAllowed(
    namespace: string,
    deployment: string,
  ): Promise<{ allowed: boolean; reason: string }> {
    const [nsSummary, deploySpec] = await Promise.all([
      k8s.getNamespace(namespace),
      k8s.getDeploymentSpec(namespace, deployment),
    ]);

    const evaluation = evaluateWorkloadPolicy(
      {
        namespace,
        deployment,
        namespaceLabels: nsSummary?.labels,
        workloadLabels: deploySpec?.labels,
        podLabels: deploySpec?.podLabels,
      },
      policyConfig,
    );

    if (!evaluation.allowed) {
      return { allowed: false, reason: evaluation.summary };
    }

    if (!deploySpec) {
      return {
        allowed: false,
        reason: `Target deployment ${namespace}/${deployment} does not exist.`,
      };
    }

    return { allowed: true, reason: evaluation.summary };
  }

  server.tool(
    MCP_WRITE_TOOLS.ROLLOUT_RESTART,
    "Perform a bounded rollout restart on an allowlisted, auto-healable deployment after policy re-verification.",
    {
      namespace: z.string().min(1),
      deployment: z.string().min(1),
    },
    async ({ namespace, deployment }) => {
      const check = await verifyWriteAllowed(namespace, deployment);
      if (!check.allowed) {
        return writeResultResponse({
          ok: false,
          action: RemediationActionType.ROLLOUT_RESTART,
          namespace,
          deployment,
          message: check.reason,
          policyVerified: false,
          code: WriteOperationCode.POLICY_VIOLATION,
        });
      }

      try {
        const message = await k8s.rolloutRestart(namespace, deployment);
        return writeResultResponse({
          ok: true,
          action: RemediationActionType.ROLLOUT_RESTART,
          namespace,
          deployment,
          message,
          policyVerified: true,
          code: WriteOperationCode.APPLIED,
        });
      } catch (err) {
        return writeResultResponse({
          ok: false,
          action: RemediationActionType.ROLLOUT_RESTART,
          namespace,
          deployment,
          message: err instanceof Error ? err.message : String(err),
          policyVerified: true,
          code: WriteOperationCode.K8S_ERROR,
        });
      }
    },
  );

  server.tool(
    MCP_WRITE_TOOLS.ROLLOUT_UNDO,
    "Roll back an allowlisted, auto-healable deployment to a previous ReplicaSet revision after policy re-verification.",
    {
      namespace: z.string().min(1),
      deployment: z.string().min(1),
      toRevision: z.number().int().min(1).optional(),
    },
    async ({ namespace, deployment, toRevision }) => {
      const check = await verifyWriteAllowed(namespace, deployment);
      if (!check.allowed) {
        return writeResultResponse({
          ok: false,
          action: RemediationActionType.ROLLOUT_UNDO,
          namespace,
          deployment,
          message: check.reason,
          policyVerified: false,
          code: WriteOperationCode.POLICY_VIOLATION,
        });
      }

      try {
        const message = await k8s.rolloutUndo(namespace, deployment, toRevision);
        return writeResultResponse({
          ok: true,
          action: RemediationActionType.ROLLOUT_UNDO,
          namespace,
          deployment,
          message,
          policyVerified: true,
          code: WriteOperationCode.APPLIED,
        });
      } catch (err) {
        return writeResultResponse({
          ok: false,
          action: RemediationActionType.ROLLOUT_UNDO,
          namespace,
          deployment,
          message: err instanceof Error ? err.message : String(err),
          policyVerified: true,
          code: WriteOperationCode.K8S_ERROR,
        });
      }
    },
  );

  server.tool(
    MCP_WRITE_TOOLS.PATCH_DEPLOYMENT_RESOURCES,
    "Apply a bounded CPU/memory resource patch to a container in an allowlisted, auto-healable deployment.",
    {
      namespace: z.string().min(1),
      deployment: z.string().min(1),
      containerName: z.string().min(1),
      resources: ContainerResourcesSchema,
    },
    async ({ namespace, deployment, containerName, resources }) => {
      const check = await verifyWriteAllowed(namespace, deployment);
      if (!check.allowed) {
        return writeResultResponse({
          ok: false,
          action: RemediationActionType.PATCH_DEPLOYMENT_RESOURCES,
          namespace,
          deployment,
          message: check.reason,
          policyVerified: false,
          code: WriteOperationCode.POLICY_VIOLATION,
        });
      }

      const bounds = validateResourcePatchBounds(resources, policyConfig);
      if (!bounds.valid) {
        return writeResultResponse({
          ok: false,
          action: RemediationActionType.PATCH_DEPLOYMENT_RESOURCES,
          namespace,
          deployment,
          message: bounds.reason ?? "Resource patch exceeded safe bounds.",
          policyVerified: false,
          code: WriteOperationCode.BOUNDS_VIOLATION,
        });
      }

      try {
        const message = await k8s.patchDeploymentResources(
          namespace,
          deployment,
          containerName,
          resources,
        );
        return writeResultResponse({
          ok: true,
          action: RemediationActionType.PATCH_DEPLOYMENT_RESOURCES,
          namespace,
          deployment,
          message,
          policyVerified: true,
          code: WriteOperationCode.APPLIED,
        });
      } catch (err) {
        return writeResultResponse({
          ok: false,
          action: RemediationActionType.PATCH_DEPLOYMENT_RESOURCES,
          namespace,
          deployment,
          message: err instanceof Error ? err.message : String(err),
          policyVerified: true,
          code: WriteOperationCode.K8S_ERROR,
        });
      }
    },
  );

  server.tool(
    MCP_WRITE_TOOLS.PROPOSE_TERRAFORM_PR,
    "Deterministically patch an allowlisted *.deployment.tf file and open a GitHub Pull Request without mutating live cluster state.",
    {
      incidentId: z.string().min(1),
      namespace: z.string().min(1),
      deployment: z.string().min(1),
      containerName: z.string().min(1),
      failureClass: z.string().min(1),
      rootCause: z.string().min(1),
      rationale: z.string().min(1),
      confidence: z.number().min(0).max(1),
      resources: ContainerResourcesSchema.optional(),
      image: z.string().min(1).optional(),
    },
    async ({
      incidentId,
      namespace,
      deployment,
      containerName,
      failureClass,
      rootCause,
      rationale,
      confidence,
      resources,
      image,
    }) => {
      // 1. Re-verify live Kubernetes namespace & deployment protection policy
      const check = await verifyWriteAllowed(namespace, deployment);
      if (!check.allowed) {
        return writeResultResponse({
          ok: false,
          action: RemediationActionType.PROPOSE_TERRAFORM_PR,
          namespace,
          deployment,
          message: check.reason,
          policyVerified: false,
          code: WriteOperationCode.POLICY_VIOLATION,
        });
      }

      // 2. Verify workload maps to an allowlisted *.deployment.tf file
      const iacCheck = resolveAllowedTerraformFile(namespace, deployment, policyConfig);
      if (!iacCheck.allowed || !iacCheck.filePath) {
        return writeResultResponse({
          ok: false,
          action: RemediationActionType.PROPOSE_TERRAFORM_PR,
          namespace,
          deployment,
          message: iacCheck.reason,
          policyVerified: false,
          code: WriteOperationCode.POLICY_VIOLATION,
        });
      }

      // 3. Validate bounded patch spec
      let patchSpec: TerraformPatchSpec;
      if (resources) {
        const bounds = validateResourcePatchBounds(resources, policyConfig);
        if (!bounds.valid) {
          return writeResultResponse({
            ok: false,
            action: RemediationActionType.PROPOSE_TERRAFORM_PR,
            namespace,
            deployment,
            message: bounds.reason ?? "Resource patch exceeded safe bounds.",
            policyVerified: false,
            code: WriteOperationCode.BOUNDS_VIOLATION,
          });
        }
        patchSpec = { kind: TerraformPatchKind.RESOURCES, containerName, resources };
      } else if (image) {
        patchSpec = { kind: TerraformPatchKind.IMAGE, containerName, image };
      } else {
        return writeResultResponse({
          ok: false,
          action: RemediationActionType.PROPOSE_TERRAFORM_PR,
          namespace,
          deployment,
          message: "propose_terraform_pr requires either 'resources' or 'image' patch specification.",
          policyVerified: true,
          code: WriteOperationCode.BOUNDS_VIOLATION,
        });
      }

      // 4. Verify GitHub PR client configuration (GITHUB_TOKEN + repo)
      if (!gitopsPrClient) {
        return writeResultResponse({
          ok: false,
          action: RemediationActionType.PROPOSE_TERRAFORM_PR,
          namespace,
          deployment,
          message: "GitOps PR client is not configured.",
          policyVerified: true,
          code: WriteOperationCode.CONFIG_ERROR,
        });
      }

      const missingConfig = gitopsPrClient.missingConfigReason();
      if (missingConfig) {
        return writeResultResponse({
          ok: false,
          action: RemediationActionType.PROPOSE_TERRAFORM_PR,
          namespace,
          deployment,
          message: missingConfig,
          policyVerified: true,
          code: WriteOperationCode.CONFIG_ERROR,
        });
      }

      // 5. Deterministically patch Terraform HCL and open PR via GitHub API
      try {
        const outcome = await gitopsPrClient.createRemediationPr({
          incidentId,
          namespace,
          deployment,
          filePath: iacCheck.filePath,
          patchSpec,
          rootCause,
          rationale,
          confidence,
          failureClass,
        });

        if (
          outcome.status === WriteOperationCode.PR_CREATED ||
          outcome.status === WriteOperationCode.PR_ALREADY_OPEN ||
          outcome.status === WriteOperationCode.PR_DRY_RUN
        ) {
          return writeResultResponse({
            ok: true,
            action: RemediationActionType.PROPOSE_TERRAFORM_PR,
            namespace,
            deployment,
            message: outcome.message,
            policyVerified: true,
            code: outcome.status,
            pr: outcome.pr,
          });
        }

        if (outcome.status === WriteOperationCode.NO_DIFF_NEEDED) {
          return writeResultResponse({
            ok: false,
            action: RemediationActionType.PROPOSE_TERRAFORM_PR,
            namespace,
            deployment,
            message: outcome.message,
            policyVerified: true,
            code: WriteOperationCode.NO_DIFF_NEEDED,
          });
        }

        return writeResultResponse({
          ok: false,
          action: RemediationActionType.PROPOSE_TERRAFORM_PR,
          namespace,
          deployment,
          message: outcome.message,
          policyVerified: true,
          code: WriteOperationCode.CONFIG_ERROR,
        });
      } catch (err) {
        return writeResultResponse({
          ok: false,
          action: RemediationActionType.PROPOSE_TERRAFORM_PR,
          namespace,
          deployment,
          message: err instanceof Error ? err.message : String(err),
          policyVerified: true,
          code: WriteOperationCode.GITOPS_ERROR,
        });
      }
    },
  );

  return server;
}
