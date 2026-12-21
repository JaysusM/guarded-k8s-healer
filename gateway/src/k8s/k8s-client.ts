import type {
  ContainerResources,
  DeploymentSpecSummary,
  K8sEventSummary,
  NamespaceSummary,
  PodStatusSummary,
  ReplicaSetRevision,
} from "@contracts/k8s";

export interface PodLogReadOptions {
  previous?: boolean;
  container?: string;
}

/**
 * Strictly read-only Kubernetes surface.
 * Passed to the Read-Only MCP server so mutating methods are unreachable at compile time.
 */
export interface K8sReadClient {
  getNamespace(namespace: string): Promise<NamespaceSummary | null>;
  getDeploymentSpec(namespace: string, deployment: string): Promise<DeploymentSpecSummary | null>;
  listNamespacePods(namespace: string): Promise<PodStatusSummary[]>;
  getPodStatuses(namespace: string, deployment: string): Promise<PodStatusSummary[]>;
  getPodEvents(namespace: string, deployment: string, limit?: number): Promise<K8sEventSummary[]>;
  getPodLogs(
    namespace: string,
    podName: string,
    tailLines?: number,
    options?: PodLogReadOptions,
  ): Promise<string>;
  getReplicaSetHistory(namespace: string, deployment: string): Promise<ReplicaSetRevision[]>;
}

/**
 * Bounded write surface used exclusively by the Guarded-Write MCP server
 * after deterministic policy re-verification.
 */
export interface K8sWriteClient {
  rolloutRestart(namespace: string, deployment: string): Promise<string>;
  rolloutUndo(namespace: string, deployment: string, toRevision?: number): Promise<string>;
  patchDeploymentResources(
    namespace: string,
    deployment: string,
    containerName: string,
    resources: ContainerResources,
  ): Promise<string>;
}

export type K8sClient = K8sReadClient & K8sWriteClient;
