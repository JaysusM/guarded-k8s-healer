import type { Labels } from "@contracts/k8s";

export interface PolicyConfig {
  allowedNamespaces: string[];
  protectedNamespaces: string[];
  maxCpuMillicores: number;
  maxMemoryMi: number;
  minCpuMillicores: number;
  minMemoryMi: number;
  /**
   * Explicit allowlist mapping "<namespace>/<deployment>" -> repo-relative Terraform file path.
   * Protected workloads and infrastructure files (namespaces.tf, providers.tf, etc.) are excluded.
   */
  iacWorkloadAllowlist: Record<string, string>;
}

export interface PolicySubject {
  namespace: string;
  deployment: string;
  namespaceLabels?: Labels;
  workloadLabels?: Labels;
  podLabels?: Labels;
  incidentLabels?: Labels;
}

export interface BoundsCheckResult {
  valid: boolean;
  reason?: string;
}
