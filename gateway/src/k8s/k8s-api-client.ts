import * as k8s from "@kubernetes/client-node";
import { K8S_LABELS } from "@contracts/constants";
import { ContainerRuntimeState } from "@contracts/enums";
import {
  type ContainerResources,
  type ContainerStatus,
  DeploymentSpecSummarySchema,
  type DeploymentSpecSummary,
  K8sEventSummarySchema,
  type K8sEventSummary,
  NamespaceSummarySchema,
  type NamespaceSummary,
  PodStatusSummarySchema,
  type PodStatusSummary,
  ReplicaSetRevisionSchema,
  type ReplicaSetRevision,
} from "@contracts/k8s";
import type { K8sClient } from "@k8s/k8s-client";
import type { K8sApiClientOptions } from "@k8s/k8s.types";

export type { K8sApiClientOptions };

export function isAllowedLocalMinikubeContext(context: string): boolean {
  return (
    context === "guarded-k8s-healer" ||
    context === "minikube" ||
    context.startsWith("minikube-")
  );
}

function isNotFoundError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const candidate = err as { code?: number; statusCode?: number; message?: string };
  if (candidate.code === 404 || candidate.statusCode === 404) return true;
  if (typeof candidate.message === "string" && /404|NotFound|not found/i.test(candidate.message)) {
    return true;
  }
  return false;
}

function toIsoString(value?: Date | string): string | undefined {
  if (!value) return undefined;
  if (value instanceof Date) return value.toISOString();
  return value;
}

function normalizeContainerStatus(raw: k8s.V1ContainerStatus): ContainerStatus {
  let state: ContainerStatus["state"] = ContainerRuntimeState.UNKNOWN;
  let reason: string | undefined;
  let exitCode: number | undefined;

  if (raw.state?.running) {
    state = ContainerRuntimeState.RUNNING;
  } else if (raw.state?.waiting) {
    state = ContainerRuntimeState.WAITING;
    reason = raw.state.waiting.reason;
  } else if (raw.state?.terminated) {
    state = ContainerRuntimeState.TERMINATED;
    reason = raw.state.terminated.reason;
    exitCode = raw.state.terminated.exitCode;
  }

  return {
    name: raw.name,
    image: raw.image || "unknown",
    ready: raw.ready ?? false,
    restartCount: raw.restartCount ?? 0,
    state,
    reason,
    exitCode,
    lastTerminationReason: raw.lastState?.terminated?.reason,
    lastTerminationMessage: raw.lastState?.terminated?.message,
  };
}

function normalizePod(pod: k8s.V1Pod, fallbackNamespace: string): PodStatusSummary {
  return PodStatusSummarySchema.parse({
    name: pod.metadata?.name ?? "unknown",
    namespace: pod.metadata?.namespace ?? fallbackNamespace,
    phase: pod.status?.phase ?? "Unknown",
    labels: pod.metadata?.labels ?? {},
    containers: (pod.status?.containerStatuses ?? []).map(normalizeContainerStatus),
  });
}

/**
 * Native Kubernetes API client built on @kubernetes/client-node.
 * Zero kubectl binary or subprocess spawning required.
 * Supports both in-cluster ServiceAccount auth and local Minikube kubeconfig contexts.
 */
export class K8sApiClient implements K8sClient {
  public readonly inCluster: boolean;
  public readonly context?: string;

  private kubeConfig?: k8s.KubeConfig;
  private coreApiInstance?: NonNullable<K8sApiClientOptions["coreApi"]>;
  private appsApiInstance?: NonNullable<K8sApiClientOptions["appsApi"]>;

  constructor(options: K8sApiClientOptions = {}) {
    this.inCluster = options.inCluster ?? false;
    this.kubeConfig = options.kubeConfig;
    this.coreApiInstance = options.coreApi;
    this.appsApiInstance = options.appsApi;

    if (!this.inCluster) {
      const ctx = options.context ?? "guarded-k8s-healer";
      const enforceLocal = options.enforceLocalContext ?? true;
      if (enforceLocal && !isAllowedLocalMinikubeContext(ctx)) {
        throw new Error(
          `Refusing to initialize K8sApiClient against non-Minikube context '${ctx}'.`,
        );
      }
      this.context = ctx;
    }
  }

  private ensureKubeConfig(): k8s.KubeConfig {
    if (this.kubeConfig) return this.kubeConfig;

    const kc = new k8s.KubeConfig();
    if (this.inCluster) {
      kc.loadFromCluster();
    } else {
      kc.loadFromDefault();
      if (this.context) {
        const exists = kc.getContexts().some((c) => c.name === this.context);
        if (!exists) {
          throw new Error(
            `Kubeconfig context '${this.context}' was not found. Ensure Minikube is running (mise run deploy-sandbox).`,
          );
        }
        kc.setCurrentContext(this.context);
      }
    }

    this.kubeConfig = kc;
    return kc;
  }

  private get coreApi(): NonNullable<K8sApiClientOptions["coreApi"]> {
    if (!this.coreApiInstance) {
      this.coreApiInstance = this.ensureKubeConfig().makeApiClient(k8s.CoreV1Api);
    }
    return this.coreApiInstance;
  }

  private get appsApi(): NonNullable<K8sApiClientOptions["appsApi"]> {
    if (!this.appsApiInstance) {
      this.appsApiInstance = this.ensureKubeConfig().makeApiClient(k8s.AppsV1Api);
    }
    return this.appsApiInstance;
  }

  async getNamespace(namespace: string): Promise<NamespaceSummary | null> {
    try {
      const raw = await this.coreApi.readNamespace({ name: namespace });
      return NamespaceSummarySchema.parse({
        name: raw.metadata?.name ?? namespace,
        labels: raw.metadata?.labels ?? {},
      });
    } catch (err) {
      if (isNotFoundError(err)) return null;
      throw err;
    }
  }

  async getDeploymentSpec(
    namespace: string,
    deployment: string,
  ): Promise<DeploymentSpecSummary | null> {
    try {
      const raw = await this.appsApi.readNamespacedDeployment({
        namespace,
        name: deployment,
      });

      return DeploymentSpecSummarySchema.parse({
        name: raw.metadata?.name ?? deployment,
        namespace: raw.metadata?.namespace ?? namespace,
        replicas: raw.spec?.replicas ?? 0,
        readyReplicas: raw.status?.readyReplicas ?? 0,
        labels: raw.metadata?.labels ?? {},
        podLabels: raw.spec?.template?.metadata?.labels ?? {},
        containers: (raw.spec?.template?.spec?.containers ?? []).map((c) => ({
          name: c.name,
          image: c.image ?? "unknown",
          command: c.command,
          args: c.args,
          resources: c.resources
            ? {
                requests: c.resources.requests
                  ? {
                      cpu: c.resources.requests.cpu,
                      memory: c.resources.requests.memory,
                    }
                  : undefined,
                limits: c.resources.limits
                  ? {
                      cpu: c.resources.limits.cpu,
                      memory: c.resources.limits.memory,
                    }
                  : undefined,
              }
            : undefined,
        })),
      });
    } catch (err) {
      if (isNotFoundError(err)) return null;
      throw err;
    }
  }

  async listNamespacePods(namespace: string): Promise<PodStatusSummary[]> {
    try {
      const list = await this.coreApi.listNamespacedPod({ namespace });
      return (list.items ?? []).map((pod) => normalizePod(pod, namespace));
    } catch (err) {
      if (isNotFoundError(err)) return [];
      throw err;
    }
  }

  async getPodStatuses(namespace: string, deployment: string): Promise<PodStatusSummary[]> {
    try {
      const list = await this.coreApi.listNamespacedPod({
        namespace,
        labelSelector: `${K8S_LABELS.APP_NAME}=${deployment}`,
      });
      return (list.items ?? []).map((pod) => normalizePod(pod, namespace));
    } catch (err) {
      if (isNotFoundError(err)) return [];
      throw err;
    }
  }

  async getPodEvents(
    namespace: string,
    deployment: string,
    limit = 20,
  ): Promise<K8sEventSummary[]> {
    try {
      const list = await this.coreApi.listNamespacedEvent({ namespace });
      const filtered = (list.items ?? [])
        .filter((ev) => {
          const targetName = ev.involvedObject?.name ?? "";
          return targetName === deployment || targetName.startsWith(`${deployment}-`);
        })
        .sort((a, b) => {
          const tA = new Date(toIsoString(a.lastTimestamp ?? a.eventTime) ?? 0).getTime();
          const tB = new Date(toIsoString(b.lastTimestamp ?? b.eventTime) ?? 0).getTime();
          return tA - tB;
        });

      return filtered.slice(-limit).map((ev) =>
        K8sEventSummarySchema.parse({
          type: ev.type ?? "Normal",
          reason: ev.reason ?? "Unknown",
          message: ev.message ?? "",
          involvedObjectName: ev.involvedObject?.name ?? deployment,
          count: ev.count ?? 1,
          lastTimestamp: toIsoString(ev.lastTimestamp ?? ev.eventTime),
        }),
      );
    } catch (err) {
      if (isNotFoundError(err)) return [];
      throw err;
    }
  }

  async getPodLogs(namespace: string, podName: string, tailLines = 50): Promise<string> {
    try {
      const current = await this.coreApi.readNamespacedPodLog({
        namespace,
        name: podName,
        tailLines,
      });
      if (typeof current === "string" && current.trim().length > 0) {
        return current;
      }
    } catch {
      // Container may be waiting to start (e.g. ImagePullBackOff, ContainerCreating).
    }

    try {
      const previous = await this.coreApi.readNamespacedPodLog({
        namespace,
        name: podName,
        previous: true,
        tailLines,
      });
      return typeof previous === "string" ? previous : "";
    } catch {
      return "";
    }
  }

  async getReplicaSetHistory(
    namespace: string,
    deployment: string,
  ): Promise<ReplicaSetRevision[]> {
    try {
      const list = await this.appsApi.listNamespacedReplicaSet({ namespace });
      const owned = (list.items ?? []).filter((rs) =>
        (rs.metadata?.ownerReferences ?? []).some(
          (ref) => ref.kind === "Deployment" && ref.name === deployment,
        ),
      );

      return owned
        .map((rs) => {
          const rev = Number.parseInt(
            rs.metadata?.annotations?.["deployment.kubernetes.io/revision"] ?? "1",
            10,
          );
          return ReplicaSetRevisionSchema.parse({
            name: rs.metadata?.name ?? "unknown",
            revision: Number.isNaN(rev) ? 1 : rev,
            replicas: rs.spec?.replicas ?? 0,
            images: (rs.spec?.template?.spec?.containers ?? [])
              .map((c) => c.image)
              .filter((img): img is string => Boolean(img)),
            createdAt: toIsoString(rs.metadata?.creationTimestamp),
          });
        })
        .sort((a, b) => a.revision - b.revision);
    } catch (err) {
      if (isNotFoundError(err)) return [];
      throw err;
    }
  }

  async rolloutRestart(namespace: string, deployment: string): Promise<string> {
    const patch = {
      spec: {
        template: {
          metadata: {
            annotations: {
              "kubectl.kubernetes.io/restartedAt": new Date().toISOString(),
            },
          },
        },
      },
    };

    await this.appsApi.patchNamespacedDeployment(
      { namespace, name: deployment, body: patch },
      k8s.setHeaderOptions("Content-Type", k8s.PatchStrategy.StrategicMergePatch),
    );
    return `deployment.apps/${deployment} restarted via Kubernetes API`;
  }

  async rolloutUndo(
    namespace: string,
    deployment: string,
    toRevision?: number,
  ): Promise<string> {
    const list = await this.appsApi.listNamespacedReplicaSet({ namespace });
    const owned = (list.items ?? [])
      .filter((rs) =>
        (rs.metadata?.ownerReferences ?? []).some(
          (ref) => ref.kind === "Deployment" && ref.name === deployment,
        ),
      )
      .map((rs) => ({
        rs,
        revision: Number.parseInt(
          rs.metadata?.annotations?.["deployment.kubernetes.io/revision"] ?? "0",
          10,
        ),
      }))
      .sort((a, b) => a.revision - b.revision);

    const target =
      toRevision !== undefined
        ? owned.find((entry) => entry.revision === toRevision)
        : owned.length >= 2
          ? owned[owned.length - 2]
          : undefined;

    if (!target?.rs.spec?.template) {
      throw new Error(
        `No target ReplicaSet revision (${toRevision ?? "previous"}) found for ${namespace}/${deployment}.`,
      );
    }

    const templateClone = structuredClone(target.rs.spec.template);
    if (templateClone.metadata?.labels) {
      delete templateClone.metadata.labels["pod-template-hash"];
    }

    await this.appsApi.patchNamespacedDeployment(
      {
        namespace,
        name: deployment,
        body: {
          spec: {
            template: templateClone,
          },
        },
      },
      k8s.setHeaderOptions("Content-Type", k8s.PatchStrategy.StrategicMergePatch),
    );

    return `deployment.apps/${deployment} rolled back to revision ${target.revision} via Kubernetes API`;
  }

  async patchDeploymentResources(
    namespace: string,
    deployment: string,
    containerName: string,
    resources: ContainerResources,
  ): Promise<string> {
    const patch = {
      spec: {
        template: {
          spec: {
            containers: [
              {
                name: containerName,
                resources,
              },
            ],
          },
        },
      },
    };

    await this.appsApi.patchNamespacedDeployment(
      { namespace, name: deployment, body: patch },
      k8s.setHeaderOptions("Content-Type", k8s.PatchStrategy.StrategicMergePatch),
    );
    return `deployment.apps/${deployment} resources patched via Kubernetes API`;
  }
}
