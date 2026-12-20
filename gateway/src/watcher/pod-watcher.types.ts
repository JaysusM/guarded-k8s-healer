import type { IncidentSeverity } from "@contracts/incident";
import type { K8sReadClient } from "@k8s/k8s-client";
import type { IncidentOrchestrator } from "@orchestrator/incident-orchestrator";

export interface DetectedPodFailure {
  namespace: string;
  deployment: string;
  podName: string;
  reason: string;
  message: string;
  severity: IncidentSeverity;
  labels: Record<string, string>;
}

export interface PodWatcherStatus {
  enabled: boolean;
  running: boolean;
  watchNamespaces: string[];
  pollIntervalMs: number;
  cooldownMs: number;
  scansCompleted: number;
  incidentsTriggered: number;
  lastScanAt: string | null;
  lastError: string | null;
}

export interface PodWatcherOptions {
  k8sRead: K8sReadClient;
  orchestrator: IncidentOrchestrator;
  watchNamespaces: string[];
  protectedNamespaces?: string[];
  pollIntervalMs?: number;
  cooldownMs?: number;
  now?: () => number;
  logger?: {
    info: (message: string) => void;
    error: (message: string) => void;
  };
}
