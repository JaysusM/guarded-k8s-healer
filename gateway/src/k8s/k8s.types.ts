import type * as k8s from "@kubernetes/client-node";

export interface K8sApiClientOptions {
  context?: string;
  inCluster?: boolean;
  enforceLocalContext?: boolean;
  kubeConfig?: k8s.KubeConfig;
  coreApi?: Pick<
    k8s.CoreV1Api,
    "readNamespace" | "listNamespacedPod" | "listNamespacedEvent" | "readNamespacedPodLog"
  >;
  appsApi?: Pick<
    k8s.AppsV1Api,
    "readNamespacedDeployment" | "listNamespacedReplicaSet" | "patchNamespacedDeployment"
  >;
}

export interface PodPermissionCheckResult {
  namespace: string;
  allowed: boolean;
  permissionDenied: boolean;
  error?: string;
}
