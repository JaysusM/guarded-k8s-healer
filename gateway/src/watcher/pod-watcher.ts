import { K8S_LABELS } from "@contracts/constants";
import { ContainerRuntimeState, IncidentSeverity, WriteOperationCode } from "@contracts/enums";
import type { IncidentReport, IncidentWebhook } from "@contracts/incident";
import type { ContainerStatus, PodStatusSummary } from "@contracts/k8s";
import type { K8sReadClient } from "@k8s/k8s-client";
import { isPermissionDeniedError } from "@k8s/k8s-permissions";
import type { IncidentOrchestrator } from "@orchestrator/incident-orchestrator";
import type {
  DetectedPodFailure,
  PodWatcherOptions,
  PodWatcherStatus,
} from "@watcher/pod-watcher.types";

export type { DetectedPodFailure, PodWatcherOptions, PodWatcherStatus };

export function resolveDeploymentName(pod: PodStatusSummary): string {
  const labeledName = pod.labels[K8S_LABELS.APP_NAME] ?? pod.labels.app;
  if (labeledName && labeledName.trim().length > 0) {
    return labeledName.trim();
  }
  // Fallback for standard Deployment pod naming: <deployment>-<rs-hash>-<pod-suffix>
  const parts = pod.name.split("-");
  if (parts.length >= 3) {
    return parts.slice(0, -2).join("-");
  }
  return pod.name;
}

function detectContainerFailure(container: ContainerStatus): {
  reason: string;
  message: string;
} | null {
  if (
    container.exitCode === 137 ||
    container.reason === "OOMKilled" ||
    container.lastTerminationReason === "OOMKilled"
  ) {
    return {
      reason: "OOMKilled",
      message: `Container '${container.name}' terminated due to OOMKilled (exit 137, restarts=${container.restartCount}).`,
    };
  }

  if (container.reason === "ImagePullBackOff" || container.reason === "ErrImagePull") {
    return {
      reason: "ImagePullBackOff",
      message: `Container '${container.name}' failed to pull image '${container.image}' (${container.reason}).`,
    };
  }

  if (
    container.reason === "CrashLoopBackOff" ||
    container.reason === "CreateContainerConfigError" ||
    container.reason === "RunContainerError"
  ) {
    return {
      reason: container.reason,
      message: `Container '${container.name}' is in ${container.reason} (restarts=${container.restartCount}).`,
    };
  }

  if (
    container.state === ContainerRuntimeState.TERMINATED &&
    container.reason !== "Completed" &&
    (container.exitCode ?? 0) !== 0
  ) {
    return {
      reason: "CrashLoopBackOff",
      message: `Container '${container.name}' terminated abnormally with exit code ${container.exitCode ?? "unknown"}.`,
    };
  }

  return null;
}

export function isPodHealthy(pod: PodStatusSummary): boolean {
  if (pod.phase !== "Running" || pod.containers.length === 0) {
    return false;
  }
  return pod.containers.every((c) => c.ready && c.state === ContainerRuntimeState.RUNNING);
}

export function detectPodFailure(
  pod: PodStatusSummary,
  protectedNamespaces: string[] = [],
): DetectedPodFailure | null {
  for (const container of pod.containers) {
    const failure = detectContainerFailure(container);
    if (!failure) continue;

    const deployment = resolveDeploymentName(pod);
    const isProtected =
      protectedNamespaces.includes(pod.namespace) ||
      pod.labels[K8S_LABELS.PROTECTED] === "true";

    return {
      namespace: pod.namespace,
      deployment,
      podName: pod.name,
      reason: failure.reason,
      message: failure.message,
      severity: isProtected ? IncidentSeverity.CRITICAL : IncidentSeverity.HIGH,
      labels: pod.labels,
    };
  }

  return null;
}

export class PodWatcher {
  private readonly k8sRead: K8sReadClient;
  private readonly orchestrator: IncidentOrchestrator;
  private readonly watchNamespaces: string[];
  private readonly protectedNamespaces: string[];
  private readonly pollIntervalMs: number;
  private readonly cooldownMs: number;
  private readonly now: () => number;
  private readonly logger: { info: (msg: string) => void; error: (msg: string) => void };

  private timer: ReturnType<typeof setInterval> | null = null;
  private scanning = false;
  private readonly inFlight = new Set<string>();
  private readonly cooldownUntil = new Map<string, number>();
  private readonly activePrEpisodes = new Set<string>();

  private scansCompleted = 0;
  private incidentsTriggered = 0;
  private lastScanAt: string | null = null;
  private lastError: string | null = null;

  constructor(options: PodWatcherOptions) {
    this.k8sRead = options.k8sRead;
    this.orchestrator = options.orchestrator;
    this.watchNamespaces = options.watchNamespaces;
    this.protectedNamespaces = options.protectedNamespaces ?? [];
    this.pollIntervalMs = options.pollIntervalMs ?? 5000;
    this.cooldownMs = options.cooldownMs ?? 60_000;
    this.now = options.now ?? (() => Date.now());
    this.logger = options.logger ?? {
      info: (msg) => console.log(msg),
      error: (msg) => console.error(msg),
    };
  }

  start(): void {
    if (this.timer) return;

    this.logger.info(
      `[watcher] Watching namespaces [${this.watchNamespaces.join(", ")}] every ${this.pollIntervalMs}ms (cooldown=${this.cooldownMs}ms)`,
    );

    void this.scanOnce();
    this.timer = setInterval(() => {
      void this.scanOnce();
    }, this.pollIntervalMs);
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  getStatus(enabled = true): PodWatcherStatus {
    return {
      enabled,
      running: this.timer !== null,
      watchNamespaces: [...this.watchNamespaces],
      pollIntervalMs: this.pollIntervalMs,
      cooldownMs: this.cooldownMs,
      scansCompleted: this.scansCompleted,
      incidentsTriggered: this.incidentsTriggered,
      lastScanAt: this.lastScanAt,
      lastError: this.lastError,
    };
  }

  private clearCooldownsForDeployment(deploymentKey: string): void {
    const prefix = `${deploymentKey}:`;
    for (const key of this.cooldownUntil.keys()) {
      if (key.startsWith(prefix)) {
        this.cooldownUntil.delete(key);
      }
    }
    for (const key of this.activePrEpisodes) {
      if (key.startsWith(prefix)) {
        this.activePrEpisodes.delete(key);
      }
    }
  }

  async scanOnce(): Promise<IncidentReport[]> {
    if (this.scanning) return [];
    this.scanning = true;
    const reports: IncidentReport[] = [];

    try {
      const currentTime = this.now();

      for (const namespace of this.watchNamespaces) {
        let pods: PodStatusSummary[];
        try {
          pods = await this.k8sRead.listNamespacePods(namespace);
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          this.lastError = isPermissionDeniedError(err)
            ? `Missing permissions to list/check pods in '${namespace}': ${message}`
            : `Failed to list pods in '${namespace}': ${message}`;
          this.logger.error(`[watcher] ${this.lastError}`);
          continue;
        }

        // Group pods by deployment to track recovery vs failure
        const podsByDeployment = new Map<string, PodStatusSummary[]>();
        for (const pod of pods) {
          const deployment = resolveDeploymentName(pod);
          const list = podsByDeployment.get(deployment) ?? [];
          list.push(pod);
          podsByDeployment.set(deployment, list);
        }

        for (const [deployment, deploymentPods] of podsByDeployment.entries()) {
          const deploymentKey = `${namespace}/${deployment}`;

          // If all pods are healthy, clear cooldown so future incidents trigger immediately
          if (deploymentPods.every(isPodHealthy)) {
            this.clearCooldownsForDeployment(deploymentKey);
            continue;
          }

          // Find first failing pod for this deployment
          let detected: DetectedPodFailure | null = null;
          for (const pod of deploymentPods) {
            detected = detectPodFailure(pod, this.protectedNamespaces);
            if (detected) break;
          }
          if (!detected) continue;

          if (this.inFlight.has(deploymentKey)) {
            continue;
          }

          const dedupKey = `${deploymentKey}:${detected.reason}`;
          if (this.activePrEpisodes.has(dedupKey)) {
            continue;
          }
          const expiresAt = this.cooldownUntil.get(dedupKey);
          if (expiresAt !== undefined && currentTime < expiresAt) {
            continue;
          }

          this.inFlight.add(deploymentKey);
          this.cooldownUntil.set(dedupKey, currentTime + this.cooldownMs);

          try {
            const payload: IncidentWebhook = {
              source: "k8s-pod-watcher",
              namespace: detected.namespace,
              deployment: detected.deployment,
              podName: detected.podName,
              reason: detected.reason,
              message: detected.message,
              severity: detected.severity,
              labels: detected.labels,
              timestamp: new Date(currentTime).toISOString(),
            };

            this.logger.info(
              `[watcher] Detected ${detected.reason} on ${deploymentKey} (pod=${detected.podName}) -> dispatching to gateway`,
            );

            const report = await this.orchestrator.handleIncident(payload);
            this.incidentsTriggered += 1;
            reports.push(report);

            const writeCode = report.writeResult?.code;
            if (
              writeCode === WriteOperationCode.PR_CREATED ||
              writeCode === WriteOperationCode.PR_ALREADY_OPEN ||
              writeCode === WriteOperationCode.PR_DRY_RUN
            ) {
              this.activePrEpisodes.add(dedupKey);
            }

            this.logger.info(
              `[watcher] ${deploymentKey} resolved as ${report.verdict}` +
                (report.shortCircuitedByPolicy ? " (short-circuited pre-LLM)" : "") +
                (report.writeResult ? ` [write=${report.writeResult.action}:${report.writeResult.code}]` : "") +
                (report.escalation ? ` [escalation=${report.escalation.escalationId}]` : ""),
            );
          } catch (err) {
            const message = err instanceof Error ? err.message : String(err);
            this.lastError = `Failed to process incident for ${deploymentKey}: ${message}`;
            this.logger.error(`[watcher] ${this.lastError}`);
          } finally {
            this.inFlight.delete(deploymentKey);
          }
        }
      }

      this.scansCompleted += 1;
      this.lastScanAt = new Date(currentTime).toISOString();
      if (reports.length > 0) {
        this.lastError = null;
      }
    } finally {
      this.scanning = false;
    }

    return reports;
  }
}
