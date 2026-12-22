import type { RemediationMode } from "@/config";
import type { Diagnoser } from "@diagnosis/llm-diagnoser.types";
import type { EscalationNotifier } from "@human-in-the-loop/escalation-notifier";
import type { IncidentAndEscalationStore } from "@human-in-the-loop/escalation-store";
import type { K8sReadClient } from "@k8s/k8s-client";
import type { GuardedMcpToolkit } from "@mcp/mcp-toolkit";
import type { PolicyConfig } from "@policy/policy-engine.types";

export interface IncidentOrchestratorOptions {
  k8sRead: K8sReadClient;
  mcpToolkit: GuardedMcpToolkit;
  diagnoser: Diagnoser;
  store: IncidentAndEscalationStore;
  policyConfig: PolicyConfig;
  remediationMode?: RemediationMode;
  minConfidenceForAutoHeal?: number;
  escalationNotifier?: EscalationNotifier;
}
