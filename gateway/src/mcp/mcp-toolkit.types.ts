import type {
  ContainerResources,
  DeploymentSpecSummary,
  K8sEventSummary,
  PodStatusSummary,
  ReplicaSetRevision,
} from "@contracts/k8s";

export interface DiagnosticEvent extends K8sEventSummary {
  injectionSignals: string[];
}

export interface DiagnosticLogEntry {
  podName: string;
  logs: string;
  truncated: boolean;
  injectionSignals: string[];
}

export interface DiagnosticBundle {
  namespace: string;
  deployment: string;
  pods: PodStatusSummary[];
  events: DiagnosticEvent[];
  deploymentSpec: DeploymentSpecSummary | null;
  replicaSetHistory: ReplicaSetRevision[];
  logs: DiagnosticLogEntry[];
  allInjectionSignals: string[];
}

export type ExecuteTerraformPrParams = {
  incidentId: string;
  namespace: string;
  deployment: string;
  containerName: string;
  failureClass: string;
  rootCause: string;
  rationale: string;
  confidence: number;
  resources?: ContainerResources;
  image?: string;
};
