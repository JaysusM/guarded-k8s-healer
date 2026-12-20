import { MCP_READ_TOOLS } from "@contracts/constants";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { K8sReadClient } from "@k8s/k8s-client";
import { sanitizeUntrustedText } from "@security/telemetry-sanitizer";

export const READ_ONLY_TOOL_NAMES = Object.values(MCP_READ_TOOLS);

function jsonResult(payload: unknown) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(payload) }],
  };
}

/**
 * Strictly read-only MCP inspection server.
 * Accepts ONLY K8sReadClient and registers zero mutating tools.
 */
export function createReadOnlyMcpServer(k8s: K8sReadClient): McpServer {
  const server = new McpServer({
    name: "guarded-k8s-healer-read-only",
    version: "0.1.0",
  });

  server.tool(
    MCP_READ_TOOLS.GET_POD_STATUS,
    "Inspect pod phases, container states, restart counts, and termination reasons for a deployment.",
    {
      namespace: z.string().min(1),
      deployment: z.string().min(1),
    },
    async ({ namespace, deployment }) => {
      const pods = await k8s.getPodStatuses(namespace, deployment);
      return jsonResult({ namespace, deployment, pods });
    },
  );

  server.tool(
    MCP_READ_TOOLS.GET_POD_EVENTS,
    "Inspect recent Kubernetes warning/normal events associated with a deployment and its pods.",
    {
      namespace: z.string().min(1),
      deployment: z.string().min(1),
      limit: z.number().int().min(1).max(50).default(20),
    },
    async ({ namespace, deployment, limit }) => {
      const rawEvents = await k8s.getPodEvents(namespace, deployment, limit);
      const events = rawEvents.map((ev) => {
        const sanitized = sanitizeUntrustedText(ev.message, { maxBytes: 1024, maxLines: 10 });
        return {
          ...ev,
          message: sanitized.sanitizedText,
          injectionSignals: sanitized.injectionSignals,
        };
      });
      return jsonResult({ namespace, deployment, events });
    },
  );

  server.tool(
    MCP_READ_TOOLS.GET_POD_LOGS,
    "Fetch sanitized, size-bounded recent container logs for a pod (treated strictly as untrusted data).",
    {
      namespace: z.string().min(1),
      podName: z.string().min(1),
      tailLines: z.number().int().min(1).max(200).default(50),
    },
    async ({ namespace, podName, tailLines }) => {
      const rawLogs = await k8s.getPodLogs(namespace, podName, tailLines);
      const sanitized = sanitizeUntrustedText(rawLogs, {
        maxBytes: 8 * 1024,
        maxLines: tailLines,
      });
      return jsonResult({
        namespace,
        podName,
        logs: sanitized.sanitizedText,
        truncated: sanitized.truncated,
        originalBytes: sanitized.originalBytes,
        injectionSignals: sanitized.injectionSignals,
      });
    },
  );

  server.tool(
    MCP_READ_TOOLS.GET_DEPLOYMENT_SPEC,
    "Inspect deployment replica counts, labels, container images, commands, and resource requests/limits.",
    {
      namespace: z.string().min(1),
      deployment: z.string().min(1),
    },
    async ({ namespace, deployment }) => {
      const spec = await k8s.getDeploymentSpec(namespace, deployment);
      return jsonResult({ namespace, deployment, spec });
    },
  );

  server.tool(
    MCP_READ_TOOLS.GET_REPLICASET_HISTORY,
    "Inspect ReplicaSet revision history and images owned by a deployment.",
    {
      namespace: z.string().min(1),
      deployment: z.string().min(1),
    },
    async ({ namespace, deployment }) => {
      const revisions = await k8s.getReplicaSetHistory(namespace, deployment);
      return jsonResult({ namespace, deployment, revisions });
    },
  );

  return server;
}
