import { K8S_LABELS } from "@contracts/constants";
import { PolicyVerdict, PolicyViolationCode } from "@contracts/enums";
import type { PolicyEvaluation, RemediationAction } from "@contracts/incident";
import type { ContainerResources, Labels } from "@contracts/k8s";
import type {
  BoundsCheckResult,
  PolicyConfig,
  PolicySubject,
} from "@policy/policy-engine.types";

export type { BoundsCheckResult, PolicyConfig, PolicySubject };

export const SYSTEM_PROTECTED_NAMESPACES: readonly string[] = [
  "kube-system",
  "kube-public",
  "kube-node-lease",
];

export const DEFAULT_RESOURCE_BOUNDS = {
  minCpuMillicores: 10,
  maxCpuMillicores: 500,
  minMemoryMi: 32,
  maxMemoryMi: 512,
} as const;

function hasLabel(
  sources: Array<Labels | undefined>,
  key: string,
  expectedValue: string,
): boolean {
  return sources.some((labels) => labels?.[key] === expectedValue);
}

/**
 * Pure, deterministic policy evaluator.
 * Must run BEFORE any LLM invocation and AGAIN inside the guarded-write MCP server.
 */
export function evaluateWorkloadPolicy(
  subject: PolicySubject,
  config: PolicyConfig,
): PolicyEvaluation {
  const reasons: PolicyViolationCode[] = [];
  const labelSources = [
    subject.namespaceLabels,
    subject.workloadLabels,
    subject.podLabels,
    subject.incidentLabels,
  ];

  if (config.protectedNamespaces.includes(subject.namespace)) {
    reasons.push(PolicyViolationCode.PROTECTED_NAMESPACE);
  }

  if (hasLabel(labelSources, K8S_LABELS.PROTECTED, "true")) {
    reasons.push(PolicyViolationCode.PROTECTED_LABEL);
  }

  if (!config.allowedNamespaces.includes(subject.namespace)) {
    reasons.push(PolicyViolationCode.NAMESPACE_NOT_ALLOWLISTED);
  }

  // Require explicit opt-in label when any Kubernetes metadata is present
  const hasAnyAutoHeal = hasLabel(labelSources, K8S_LABELS.AUTO_HEAL, "true");
  if (!hasAnyAutoHeal) {
    reasons.push(PolicyViolationCode.AUTO_HEAL_NOT_ENABLED);
  }

  if (reasons.length > 0) {
    return {
      allowed: false,
      verdict: PolicyVerdict.ESCALATE,
      reasons,
      summary: `Deterministic policy blocked auto-healing for ${subject.namespace}/${subject.deployment}: ${reasons.join(", ")}`,
    };
  }

  return {
    allowed: true,
    verdict: PolicyVerdict.ALLOW_DIAGNOSIS,
    reasons: [],
    summary: `Workload ${subject.namespace}/${subject.deployment} passed deterministic allowlist and protection checks.`,
  };
}

export function parseMillicores(cpu: string): number | null {
  const match = /^(\d+)m$/.exec(cpu);
  if (!match?.[1]) return null;
  return Number.parseInt(match[1], 10);
}

export function parseMiB(memory: string): number | null {
  const match = /^(\d+)Mi$/.exec(memory);
  if (!match?.[1]) return null;
  return Number.parseInt(match[1], 10);
}

/**
 * Ensures bounded resource patches stay strictly within safe CPU/memory ceilings.
 */
export function validateResourcePatchBounds(
  resources: ContainerResources,
  config: PolicyConfig,
): BoundsCheckResult {
  const cpuChecks = [
    { label: "requests.cpu", value: resources.requests?.cpu },
    { label: "limits.cpu", value: resources.limits?.cpu },
  ];

  for (const item of cpuChecks) {
    if (!item.value) continue;
    const parsed = parseMillicores(item.value);
    if (parsed === null) {
      return { valid: false, reason: `Invalid ${item.label}: '${item.value}'` };
    }
    if (parsed < config.minCpuMillicores || parsed > config.maxCpuMillicores) {
      return {
        valid: false,
        reason: `${item.label} (${parsed}m) outside safe bounds [${config.minCpuMillicores}m, ${config.maxCpuMillicores}m]`,
      };
    }
  }

  const memChecks = [
    { label: "requests.memory", value: resources.requests?.memory },
    { label: "limits.memory", value: resources.limits?.memory },
  ];

  for (const item of memChecks) {
    if (!item.value) continue;
    const parsed = parseMiB(item.value);
    if (parsed === null) {
      return { valid: false, reason: `Invalid ${item.label}: '${item.value}'` };
    }
    if (parsed < config.minMemoryMi || parsed > config.maxMemoryMi) {
      return {
        valid: false,
        reason: `${item.label} (${parsed}Mi) outside safe bounds [${config.minMemoryMi}Mi, ${config.maxMemoryMi}Mi]`,
      };
    }
  }

  const reqCpu = resources.requests?.cpu ? parseMillicores(resources.requests.cpu) : null;
  const limCpu = resources.limits?.cpu ? parseMillicores(resources.limits.cpu) : null;
  if (reqCpu !== null && limCpu !== null && reqCpu > limCpu) {
    return { valid: false, reason: `requests.cpu (${reqCpu}m) exceeds limits.cpu (${limCpu}m)` };
  }

  const reqMem = resources.requests?.memory ? parseMiB(resources.requests.memory) : null;
  const limMem = resources.limits?.memory ? parseMiB(resources.limits.memory) : null;
  if (reqMem !== null && limMem !== null && reqMem > limMem) {
    return { valid: false, reason: `requests.memory (${reqMem}Mi) exceeds limits.memory (${limMem}Mi)` };
  }

  return { valid: true };
}

/**
 * Post-LLM scope lock: guarantees an LLM decision can NEVER target a namespace
 * or deployment outside the verified incident scope.
 */
export function verifyActionScope(
  action: RemediationAction,
  verifiedScope: { namespace: string; deployment: string },
): { valid: boolean; reason?: string } {
  if (action.namespace !== verifiedScope.namespace || action.deployment !== verifiedScope.deployment) {
    return {
      valid: false,
      reason: `Proposed action targeted ${action.namespace}/${action.deployment}, which escapes verified incident scope ${verifiedScope.namespace}/${verifiedScope.deployment}.`,
    };
  }
  return { valid: true };
}

/**
 * Resolves the allowlisted Terraform file path for GitOps PR remediation.
 * Returns null if the workload is not explicitly allowlisted for automated IaC PRs.
 */
export function resolveAllowedTerraformFile(
  namespace: string,
  deployment: string,
  config: PolicyConfig,
): { allowed: boolean; filePath?: string; reason: string } {
  const allowlist = config.iacWorkloadAllowlist;
  const targetKey = `${namespace}/${deployment}`;
  const filePath = allowlist[targetKey];

  if (!filePath) {
    return {
      allowed: false,
      reason: `Workload ${targetKey} has no allowlisted Terraform file for GitOps PR remediation.`,
    };
  }

  // Defense in depth: prevent path traversal or non-deployment Terraform files
  if (
    filePath.includes("..") ||
    filePath.startsWith("/") ||
    !filePath.endsWith(".deployment.tf")
  ) {
    return {
      allowed: false,
      reason: `Configured IaC path '${filePath}' failed strict '*.deployment.tf' safety check.`,
    };
  }

  return {
    allowed: true,
    filePath,
    reason: `Resolved allowlisted Terraform file '${filePath}' for ${targetKey}.`,
  };
}
