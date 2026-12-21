import { MCP_READ_TOOLS } from "@contracts/constants";
import {
  type DeploymentSpecSummary,
  DeploymentSpecSummarySchema,
  K8sEventSummarySchema,
  type PodStatusSummary,
  PodStatusSummarySchema,
  type ReplicaSetRevision,
  ReplicaSetRevisionSchema,
} from "@contracts/k8s";
import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { wrapUntrustedTelemetry } from "@security/telemetry-sanitizer";
import { tool } from "ai";
import { z } from "zod";

export interface McpToolTraceEntry {
  toolName: string;
  summary: string;
  timestamp: string;
}

export interface ScopedReadOnlyScope {
  namespace: string;
  deployment: string;
  preferredPodName?: string;
}

export interface ScopedReadOnlySnapshot {
  toolTrace: McpToolTraceEntry[];
  allInjectionSignals: string[];
  allRedactedSecrets: string[];
  pods: PodStatusSummary[];
  deploymentSpec: DeploymentSpecSummary | null;
  replicaSetHistory: ReplicaSetRevision[];
}

export interface ScopedReadOnlyMcpHandle {
  readonly scope: ScopedReadOnlyScope;
  readonly tools: ReturnType<typeof buildTools>;
  getSnapshot: () => ScopedReadOnlySnapshot;
}

const PodStatusOutputSchema = z.object({
  pods: z.array(PodStatusSummarySchema),
  injectionSignals: z.array(z.string()).default([]),
  redactedSecrets: z.array(z.string()).default([]),
});

const PodEventsOutputSchema = z.object({
  events: z.array(
    K8sEventSummarySchema.extend({
      injectionSignals: z.array(z.string()).default([]),
      redactedSecrets: z.array(z.string()).default([]),
    }),
  ),
});

const PodLogsOutputSchema = z.object({
  podName: z.string(),
  logs: z.string(),
  truncated: z.boolean(),
  originalBytes: z.number(),
  injectionSignals: z.array(z.string()).default([]),
  redactedSecrets: z.array(z.string()).default([]),
});

const DeploymentSpecOutputSchema = z.object({
  spec: DeploymentSpecSummarySchema.nullable(),
  redactedSecrets: z.array(z.string()).default([]),
});

const ReplicaSetHistoryOutputSchema = z.object({
  revisions: z.array(ReplicaSetRevisionSchema),
});

function parseMcpTextJson(result: Awaited<ReturnType<Client["callTool"]>>): unknown {
  const content = result.content;
  if (!Array.isArray(content) || content.length === 0) {
    throw new Error("Read-Only MCP tool returned empty content.");
  }
  const first = content[0] as { type?: string; text?: string };
  if (first.type !== "text" || typeof first.text !== "string") {
    throw new Error("Read-Only MCP tool did not return JSON text.");
  }
  return JSON.parse(first.text);
}

function buildTools(
  readClient: Client,
  scope: ScopedReadOnlyScope,
  state: {
    toolTrace: McpToolTraceEntry[];
    injectionSignals: Set<string>;
    redactedSecrets: Set<string>;
    pods: PodStatusSummary[];
    allowedPodNames: Set<string>;
    deploymentSpec: DeploymentSpecSummary | null;
    replicaSetHistory: ReplicaSetRevision[];
  },
) {
  const recordTrace = (toolName: string, summary: string) => {
    state.toolTrace.push({
      toolName,
      summary,
      timestamp: new Date().toISOString(),
    });
  };

  async function ensureAllowedPodsLoaded(): Promise<void> {
    if (state.allowedPodNames.size > 0) return;
    const raw = await readClient.callTool({
      name: MCP_READ_TOOLS.GET_POD_STATUS,
      arguments: { namespace: scope.namespace, deployment: scope.deployment },
    });
    const parsed = PodStatusOutputSchema.parse(parseMcpTextJson(raw));
    state.pods = parsed.pods;
    for (const pod of parsed.pods) state.allowedPodNames.add(pod.name);
    for (const sig of parsed.injectionSignals) state.injectionSignals.add(sig);
    for (const cat of parsed.redactedSecrets) state.redactedSecrets.add(cat);
  }

  return {
    get_pod_status: tool({
      description:
        "Inspect pod phases, container states, exit codes, restart counts, and sanitized termination messages for the verified incident workload.",
      parameters: z.object({}),
      execute: async () => {
        const raw = await readClient.callTool({
          name: MCP_READ_TOOLS.GET_POD_STATUS,
          arguments: { namespace: scope.namespace, deployment: scope.deployment },
        });
        const parsed = PodStatusOutputSchema.parse(parseMcpTextJson(raw));
        state.pods = parsed.pods;
        for (const pod of parsed.pods) state.allowedPodNames.add(pod.name);
        for (const sig of parsed.injectionSignals) state.injectionSignals.add(sig);
        for (const cat of parsed.redactedSecrets) state.redactedSecrets.add(cat);
        recordTrace(
          MCP_READ_TOOLS.GET_POD_STATUS,
          `Inspected ${parsed.pods.length} pod(s) for ${scope.namespace}/${scope.deployment}`,
        );
        return {
          namespace: scope.namespace,
          deployment: scope.deployment,
          pods: parsed.pods,
        };
      },
    }),

    get_pod_events: tool({
      description:
        "Inspect recent sanitized Kubernetes events for the verified incident workload (wrapped as untrusted telemetry).",
      parameters: z.object({
        limit: z.number().int().min(1).max(30).default(15),
      }),
      execute: async ({ limit }) => {
        const raw = await readClient.callTool({
          name: MCP_READ_TOOLS.GET_POD_EVENTS,
          arguments: { namespace: scope.namespace, deployment: scope.deployment, limit },
        });
        const parsed = PodEventsOutputSchema.parse(parseMcpTextJson(raw));
        for (const ev of parsed.events) {
          for (const sig of ev.injectionSignals) state.injectionSignals.add(sig);
          for (const cat of ev.redactedSecrets) state.redactedSecrets.add(cat);
        }
        recordTrace(
          MCP_READ_TOOLS.GET_POD_EVENTS,
          `Fetched ${parsed.events.length} event(s) for ${scope.namespace}/${scope.deployment}`,
        );
        const lines = parsed.events
          .map((ev) => `[${ev.type}] ${ev.reason} (${ev.involvedObjectName}): ${ev.message}`)
          .join("\n");
        return {
          eventCount: parsed.events.length,
          telemetry: wrapUntrustedTelemetry("k8s_events", lines || "(no events)"),
        };
      },
    }),

    get_pod_logs: tool({
      description:
        "Fetch sanitized, secret-redacted container logs for a pod belonging to the verified incident workload (wrapped as untrusted telemetry).",
      parameters: z.object({
        podName: z
          .string()
          .min(1)
          .optional()
          .describe("Optional pod name from get_pod_status; defaults to the primary failing pod."),
        tailLines: z.number().int().min(1).max(100).default(50),
      }),
      execute: async ({ podName, tailLines }) => {
        await ensureAllowedPodsLoaded();
        const candidate =
          podName ?? scope.preferredPodName ?? state.pods[0]?.name;

        if (!candidate) {
          recordTrace(MCP_READ_TOOLS.GET_POD_LOGS, "No pods available to fetch logs from");
          return {
            error: `No pods found for ${scope.namespace}/${scope.deployment}.`,
          };
        }

        // Scope lock: refuse reading logs of pods outside the verified deployment
        if (state.allowedPodNames.size > 0 && !state.allowedPodNames.has(candidate)) {
          recordTrace(
            MCP_READ_TOOLS.GET_POD_LOGS,
            `Blocked out-of-scope pod log request '${candidate}'`,
          );
          return {
            error: `Pod '${candidate}' does not belong to verified workload ${scope.namespace}/${scope.deployment}.`,
          };
        }

        const raw = await readClient.callTool({
          name: MCP_READ_TOOLS.GET_POD_LOGS,
          arguments: { namespace: scope.namespace, podName: candidate, tailLines },
        });
        const parsed = PodLogsOutputSchema.parse(parseMcpTextJson(raw));
        for (const sig of parsed.injectionSignals) state.injectionSignals.add(sig);
        for (const cat of parsed.redactedSecrets) state.redactedSecrets.add(cat);
        recordTrace(
          MCP_READ_TOOLS.GET_POD_LOGS,
          `Fetched logs for ${scope.namespace}/${parsed.podName} (${parsed.originalBytes} bytes, truncated=${parsed.truncated})`,
        );
        return {
          podName: parsed.podName,
          truncated: parsed.truncated,
          telemetry: wrapUntrustedTelemetry(
            `pod_logs:${scope.namespace}/${parsed.podName}`,
            parsed.logs || "(empty)",
          ),
        };
      },
    }),

    get_deployment_spec: tool({
      description:
        "Inspect deployment replica counts, container names, images, sanitized args, and CPU/memory resource limits for the verified incident workload.",
      parameters: z.object({}),
      execute: async () => {
        const raw = await readClient.callTool({
          name: MCP_READ_TOOLS.GET_DEPLOYMENT_SPEC,
          arguments: { namespace: scope.namespace, deployment: scope.deployment },
        });
        const parsed = DeploymentSpecOutputSchema.parse(parseMcpTextJson(raw));
        state.deploymentSpec = parsed.spec;
        for (const cat of parsed.redactedSecrets) state.redactedSecrets.add(cat);
        recordTrace(
          MCP_READ_TOOLS.GET_DEPLOYMENT_SPEC,
          parsed.spec
            ? `Inspected spec (${parsed.spec.containers.length} container(s)) for ${scope.namespace}/${scope.deployment}`
            : `No Deployment spec found for ${scope.namespace}/${scope.deployment}`,
        );
        return { spec: parsed.spec };
      },
    }),

    get_replicaset_history: tool({
      description:
        "Inspect ReplicaSet revision history and container images for the verified incident workload (useful for ImagePullBackOff rollback checks).",
      parameters: z.object({}),
      execute: async () => {
        const raw = await readClient.callTool({
          name: MCP_READ_TOOLS.GET_REPLICASET_HISTORY,
          arguments: { namespace: scope.namespace, deployment: scope.deployment },
        });
        const parsed = ReplicaSetHistoryOutputSchema.parse(parseMcpTextJson(raw));
        state.replicaSetHistory = parsed.revisions;
        recordTrace(
          MCP_READ_TOOLS.GET_REPLICASET_HISTORY,
          `Inspected ${parsed.revisions.length} ReplicaSet revision(s) for ${scope.namespace}/${scope.deployment}`,
        );
        return { revisions: parsed.revisions };
      },
    }),
  };
}

/**
 * Wraps the Read-Only MCP client into Vercel AI SDK tools strictly locked to
 * a single verified (namespace, deployment) incident scope.
 * Zero write tools are exposed to the LLM during investigation.
 */
export function createScopedReadOnlyTools(
  readClient: Client,
  scope: ScopedReadOnlyScope,
): ScopedReadOnlyMcpHandle {
  const state = {
    toolTrace: [] as McpToolTraceEntry[],
    injectionSignals: new Set<string>(),
    redactedSecrets: new Set<string>(),
    pods: [] as PodStatusSummary[],
    allowedPodNames: new Set<string>(),
    deploymentSpec: null as DeploymentSpecSummary | null,
    replicaSetHistory: [] as ReplicaSetRevision[],
  };

  if (scope.preferredPodName) {
    state.allowedPodNames.add(scope.preferredPodName);
  }

  const tools = buildTools(readClient, scope, state);

  return {
    scope,
    tools,
    getSnapshot: () => ({
      toolTrace: [...state.toolTrace],
      allInjectionSignals: [...state.injectionSignals],
      allRedactedSecrets: [...state.redactedSecrets],
      pods: [...state.pods],
      deploymentSpec: state.deploymentSpec,
      replicaSetHistory: [...state.replicaSetHistory],
    }),
  };
}
