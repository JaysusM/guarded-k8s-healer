import { LlmProvider } from "@contracts/enums";

/**
 * Default diagnostic model IDs per LLM provider.
 * Override at runtime via the LLM_MODEL environment variable.
 */
export const DEFAULT_LLM_MODELS: Record<Exclude<LlmProvider, LlmProvider.MOCK>, string> = {
  [LlmProvider.OPENAI]: "gpt-4o-mini",
  [LlmProvider.ANTHROPIC]: "claude-3-5-haiku-latest",
  [LlmProvider.GOOGLE]: "gemini-2.0-flash",
};

/**
 * External Kubernetes label keys (kebab-case per Kubernetes metadata conventions).
 */
export const K8S_LABELS = {
  PROTECTED: "policy/protected",
  AUTO_HEAL: "policy/auto-heal",
  APP_NAME: "app.kubernetes.io/name",
  PART_OF: "app.kubernetes.io/part-of",
} as const;

/**
 * External MCP tool identifiers (snake_case per MCP tool naming conventions).
 */
export const MCP_READ_TOOLS = {
  GET_POD_STATUS: "get_pod_status",
  GET_POD_EVENTS: "get_pod_events",
  GET_POD_LOGS: "get_pod_logs",
  GET_DEPLOYMENT_SPEC: "get_deployment_spec",
  GET_REPLICASET_HISTORY: "get_replicaset_history",
} as const;

export const MCP_WRITE_TOOLS = {
  ROLLOUT_RESTART: "rollout_restart",
  ROLLOUT_UNDO: "rollout_undo",
  PATCH_DEPLOYMENT_RESOURCES: "patch_deployment_resources",
  PROPOSE_TERRAFORM_PR: "propose_terraform_pr",
} as const;
