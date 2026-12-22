import { EscalationWebhookFormat, LlmProvider, RemediationMode } from "@contracts/enums";
import {
  DEFAULT_RESOURCE_BOUNDS,
  SYSTEM_PROTECTED_NAMESPACES,
} from "@policy/policy-engine";
import type { PolicyConfig } from "@policy/policy-engine.types";
import { z } from "zod";

export { LlmProvider, RemediationMode };

const upperString = (value: unknown) =>
  typeof value === "string" ? value.trim().toUpperCase() : value;

const parseCsvList = (value: string): string[] =>
  Array.from(
    new Set(
      value
        .split(",")
        .map((item) => item.trim())
        .filter(Boolean),
    ),
  );

export const LlmProviderSchema = z.preprocess(upperString, z.nativeEnum(LlmProvider));

export const RemediationModeSchema = z.preprocess(upperString, z.nativeEnum(RemediationMode));

export const EscalationWebhookFormatSchema = z.preprocess(
  upperString,
  z.nativeEnum(EscalationWebhookFormat),
);

const HttpUrlSchema = z
  .string()
  .url("ESCALATION_WEBHOOK_URL must be a valid http(s) URL")
  .refine(
    (value) => value.startsWith("http://") || value.startsWith("https://"),
    "ESCALATION_WEBHOOK_URL must use http:// or https://",
  );

export const GatewayConfigSchema = z.object({
  port: z.coerce.number().int().min(1).max(65535).default(8787),
  host: z.string().min(1).default("127.0.0.1"),
  uiEnabled: z.boolean().default(false),
  mcpHttpEnabled: z.boolean().default(false),
  mcpAuthToken: z.string().min(1).optional(),
  escalationWebhookUrl: HttpUrlSchema.optional(),
  escalationWebhookFormat: EscalationWebhookFormatSchema.default(EscalationWebhookFormat.GENERIC),
  sqliteDbPath: z.string().min(1).optional(),
  maxStoredIncidents: z.coerce.number().int().min(10).max(50000).default(500),
  kubectlContext: z.string().min(1).default("guarded-k8s-healer"),
  k8sInCluster: z.boolean().default(false),
  remediationMode: RemediationModeSchema.default(RemediationMode.GITOPS_PR),
  githubToken: z.string().min(1).optional(),
  githubRepo: z
    .string()
    .regex(/^[^/]+\/[^/]+$/, "GITHUB_REPO must be in 'owner/repo' format")
    .optional(),
  githubBaseBranch: z.string().min(1).default("main"),
  gitopsDryRun: z.boolean().default(false),
  iacWorkloadAllowlist: z.record(z.string(), z.string()).default({}),
  enforceLocalContext: z
    .string()
    .optional()
    .transform((v) => v !== "false"),
  llmProvider: LlmProviderSchema.default(LlmProvider.MOCK),
  llmModel: z.string().min(1).optional(),
  allowedNamespaces: z.string().default("").transform(parseCsvList),
  protectedNamespaces: z
    .string()
    .default("")
    .transform((v) => Array.from(new Set([...parseCsvList(v), ...SYSTEM_PROTECTED_NAMESPACES]))),
  policyMinCpuMillicores: z.coerce
    .number()
    .int()
    .min(1)
    .default(DEFAULT_RESOURCE_BOUNDS.minCpuMillicores),
  policyMaxCpuMillicores: z.coerce
    .number()
    .int()
    .min(1)
    .default(DEFAULT_RESOURCE_BOUNDS.maxCpuMillicores),
  policyMinMemoryMi: z.coerce
    .number()
    .int()
    .min(1)
    .default(DEFAULT_RESOURCE_BOUNDS.minMemoryMi),
  policyMaxMemoryMi: z.coerce
    .number()
    .int()
    .min(1)
    .default(DEFAULT_RESOURCE_BOUNDS.maxMemoryMi),
  minConfidenceForAutoHeal: z.coerce.number().min(0).max(1).default(0.75),
  watchEnabled: z.boolean().default(true),
  watchNamespaces: z.string().optional().transform((v) => (v === undefined ? undefined : parseCsvList(v))),
  watchPollIntervalMs: z.coerce.number().int().min(250).default(5000),
  watchCooldownMs: z.coerce.number().int().min(0).default(60_000),
});

export type GatewayConfig = Omit<z.infer<typeof GatewayConfigSchema>, "watchNamespaces"> & {
  watchNamespaces: string[];
};

export function toPolicyConfig(config: GatewayConfig): PolicyConfig {
  return {
    allowedNamespaces: config.allowedNamespaces,
    protectedNamespaces: config.protectedNamespaces,
    minCpuMillicores: config.policyMinCpuMillicores,
    maxCpuMillicores: config.policyMaxCpuMillicores,
    minMemoryMi: config.policyMinMemoryMi,
    maxMemoryMi: config.policyMaxMemoryMi,
    iacWorkloadAllowlist: config.iacWorkloadAllowlist,
  };
}

export function loadConfig(env: Record<string, string | undefined> = process.env): GatewayConfig {
  const watchEnabled = env.WATCH_ENABLED !== undefined ? env.WATCH_ENABLED === "true" : true;
  const k8sInCluster =
    env.K8S_IN_CLUSTER !== undefined
      ? env.K8S_IN_CLUSTER === "true"
      : Boolean(env.KUBERNETES_SERVICE_HOST);

  let iacWorkloadAllowlist: Record<string, string> | undefined;
  if (env.IAC_WORKLOAD_MAP && env.IAC_WORKLOAD_MAP.trim().length > 0) {
    iacWorkloadAllowlist = JSON.parse(env.IAC_WORKLOAD_MAP) as Record<string, string>;
  }

  const gitopsDryRun = env.GITOPS_DRY_RUN === "true";
  const uiEnabled = env.UI_ENABLED === "true";
  const mcpHttpEnabled = env.MCP_HTTP_ENABLED === "true";

  const parsed = GatewayConfigSchema.parse({
    port: env.GATEWAY_PORT,
    host: env.GATEWAY_HOST,
    uiEnabled,
    mcpHttpEnabled,
    mcpAuthToken: env.MCP_AUTH_TOKEN?.trim() || undefined,
    escalationWebhookUrl: env.ESCALATION_WEBHOOK_URL?.trim() || undefined,
    escalationWebhookFormat: env.ESCALATION_WEBHOOK_FORMAT,
    sqliteDbPath: env.SQLITE_DB_PATH?.trim() || undefined,
    maxStoredIncidents: env.MAX_STORED_INCIDENTS,
    kubectlContext: env.KUBECTL_CONTEXT,
    k8sInCluster,
    remediationMode: env.REMEDIATION_MODE,
    githubToken: env.GITHUB_TOKEN || undefined,
    githubRepo: env.GITHUB_REPO || undefined,
    githubBaseBranch: env.GITHUB_BASE_BRANCH,
    gitopsDryRun,
    iacWorkloadAllowlist,
    enforceLocalContext: env.ENFORCE_LOCAL_CONTEXT,
    llmProvider: env.LLM_PROVIDER,
    llmModel: env.LLM_MODEL,
    allowedNamespaces: env.ALLOWED_NAMESPACES,
    protectedNamespaces: env.PROTECTED_NAMESPACES,
    policyMinCpuMillicores: env.POLICY_MIN_CPU_MILLICORES,
    policyMaxCpuMillicores: env.POLICY_MAX_CPU_MILLICORES,
    policyMinMemoryMi: env.POLICY_MIN_MEMORY_MI,
    policyMaxMemoryMi: env.POLICY_MAX_MEMORY_MI,
    minConfidenceForAutoHeal: env.MIN_CONFIDENCE_FOR_AUTO_HEAL,
    watchEnabled,
    watchNamespaces: env.WATCH_NAMESPACES,
    watchPollIntervalMs: env.WATCH_POLL_INTERVAL_MS,
    watchCooldownMs: env.WATCH_COOLDOWN_MS,
  });

  return {
    ...parsed,
    watchNamespaces: parsed.watchNamespaces ?? parsed.allowedNamespaces,
  };
}
