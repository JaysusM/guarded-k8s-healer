import type { GatewayConfig } from "@/config";
import type { Diagnoser } from "@diagnosis/llm-diagnoser.types";
import type { GitOpsPrClient } from "@gitops/gitops.types";
import type { EscalationNotifier } from "@human-in-the-loop/escalation-notifier";
import type { IncidentAndEscalationStore } from "@human-in-the-loop/escalation-store";
import type { K8sClient } from "@k8s/k8s-client";
import type { PodPermissionCheckResult } from "@k8s/k8s.types";
import type { GuardedMcpToolkit } from "@mcp/mcp-toolkit";
import type { IncidentOrchestrator } from "@orchestrator/incident-orchestrator";
import type { PodWatcher } from "@watcher/pod-watcher";

export interface GatewayApp {
  fetch(request: Request): Promise<Response>;
  orchestrator: IncidentOrchestrator;
  store: IncidentAndEscalationStore;
  mcpToolkit: GuardedMcpToolkit;
  gitopsPrClient?: GitOpsPrClient;
  watcher: PodWatcher;
  verifyPodPermissions(logger?: { error: (msg: string) => void }): Promise<PodPermissionCheckResult[]>;
  close(): Promise<void>;
}

export interface CreateGatewayAppOptions {
  config: GatewayConfig;
  k8s?: K8sClient;
  diagnoser?: Diagnoser;
  gitopsPrClient?: GitOpsPrClient;
  escalationNotifier?: EscalationNotifier;
}
