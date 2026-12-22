import { GATEWAY_VERSION, MCP_READ_TOOLS, MCP_WRITE_TOOLS } from "@contracts/constants";
import { RemediationActionType } from "@contracts/enums";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { z } from "zod";
import {
  DeploymentSpecSummarySchema,
  K8sEventSummarySchema,
  PodStatusSummarySchema,
  ReplicaSetRevisionSchema,
  type WriteOperationResult,
  WriteOperationResultSchema,
} from "@contracts/k8s";
import type { RemediationAction } from "@contracts/incident";
import type { GitOpsPrClient } from "@gitops/gitops.types";
import type { K8sClient } from "@k8s/k8s-client";
import { createGuardedWriteMcpServer } from "@mcp/guarded-write-server";
import type { DiagnosticBundle, ExecuteTerraformPrParams } from "@mcp/mcp-toolkit.types";
import { createReadOnlyMcpServer } from "@mcp/read-only-server";
import type { PolicyConfig } from "@policy/policy-engine.types";

export type { DiagnosticBundle, ExecuteTerraformPrParams };

const PodStatusToolOutputSchema = z.object({
  namespace: z.string(),
  deployment: z.string(),
  pods: z.array(PodStatusSummarySchema),
  injectionSignals: z.array(z.string()).default([]),
  redactedSecrets: z.array(z.string()).default([]),
});

const PodEventsToolOutputSchema = z.object({
  namespace: z.string(),
  deployment: z.string(),
  events: z.array(
    K8sEventSummarySchema.extend({
      injectionSignals: z.array(z.string()).default([]),
      redactedSecrets: z.array(z.string()).default([]),
    }),
  ),
});

const PodLogsToolOutputSchema = z.object({
  namespace: z.string(),
  podName: z.string(),
  logs: z.string(),
  truncated: z.boolean(),
  originalBytes: z.number(),
  injectionSignals: z.array(z.string()).default([]),
  redactedSecrets: z.array(z.string()).default([]),
});

const DeploymentSpecToolOutputSchema = z.object({
  namespace: z.string(),
  deployment: z.string(),
  spec: DeploymentSpecSummarySchema.nullable(),
  redactedSecrets: z.array(z.string()).default([]),
});

const ReplicaSetHistoryToolOutputSchema = z.object({
  namespace: z.string(),
  deployment: z.string(),
  revisions: z.array(ReplicaSetRevisionSchema),
});

function extractTextJson(result: Awaited<ReturnType<Client["callTool"]>>): unknown {
  const content = result.content;
  if (!Array.isArray(content) || content.length === 0) {
    throw new Error("MCP tool returned empty content.");
  }
  const first = content[0] as { type?: string; text?: string };
  if (first.type !== "text" || typeof first.text !== "string") {
    throw new Error("MCP tool did not return text JSON payload.");
  }
  return JSON.parse(first.text);
}

/**
 * Maintains two strictly isolated MCP Client<->Server connections:
 * - readClient <-> Read-Only MCP Server (zero mutating tools)
 * - writeClient <-> Guarded-Write MCP Server (policy-reverified bounded mutations)
 */
export class GuardedMcpToolkit {
  public readonly readClient: Client;
  public readonly writeClient: Client;
  private readonly closeFns: Array<() => Promise<void>>;

  private constructor(
    readClient: Client,
    writeClient: Client,
    closeFns: Array<() => Promise<void>>,
  ) {
    this.readClient = readClient;
    this.writeClient = writeClient;
    this.closeFns = closeFns;
  }

  static async create(
    k8s: K8sClient,
    policyConfig: PolicyConfig,
    gitopsPrClient?: GitOpsPrClient,
  ): Promise<GuardedMcpToolkit> {
    const readServer = createReadOnlyMcpServer(k8s);
    const writeServer = createGuardedWriteMcpServer(k8s, policyConfig, gitopsPrClient);

    const [readClientTransport, readServerTransport] = InMemoryTransport.createLinkedPair();
    const [writeClientTransport, writeServerTransport] = InMemoryTransport.createLinkedPair();

    const readClient = new Client({ name: "gateway-read-client", version: GATEWAY_VERSION });
    const writeClient = new Client({ name: "gateway-write-client", version: GATEWAY_VERSION });

    await Promise.all([
      readServer.connect(readServerTransport),
      readClient.connect(readClientTransport),
      writeServer.connect(writeServerTransport),
      writeClient.connect(writeClientTransport),
    ]);

    return new GuardedMcpToolkit(readClient, writeClient, [
      () => readClient.close(),
      () => readServer.close(),
      () => writeClient.close(),
      () => writeServer.close(),
    ]);
  }

  async collectDiagnostics(
    namespace: string,
    deployment: string,
    preferredPodName?: string,
  ): Promise<DiagnosticBundle> {
    const [podsRaw, eventsRaw, specRaw, rsRaw] = await Promise.all([
      this.readClient.callTool({
        name: MCP_READ_TOOLS.GET_POD_STATUS,
        arguments: { namespace, deployment },
      }),
      this.readClient.callTool({
        name: MCP_READ_TOOLS.GET_POD_EVENTS,
        arguments: { namespace, deployment, limit: 20 },
      }),
      this.readClient.callTool({
        name: MCP_READ_TOOLS.GET_DEPLOYMENT_SPEC,
        arguments: { namespace, deployment },
      }),
      this.readClient.callTool({
        name: MCP_READ_TOOLS.GET_REPLICASET_HISTORY,
        arguments: { namespace, deployment },
      }),
    ]);

    const parsedPods = PodStatusToolOutputSchema.parse(extractTextJson(podsRaw));
    const pods = parsedPods.pods;
    const events = PodEventsToolOutputSchema.parse(extractTextJson(eventsRaw)).events;
    const parsedSpec = DeploymentSpecToolOutputSchema.parse(extractTextJson(specRaw));
    const deploymentSpec = parsedSpec.spec;
    const replicaSetHistory = ReplicaSetHistoryToolOutputSchema.parse(
      extractTextJson(rsRaw),
    ).revisions;

    const podNamesToInspect = new Set<string>();
    if (preferredPodName) {
      podNamesToInspect.add(preferredPodName);
    }
    for (const pod of pods.slice(0, 2)) {
      podNamesToInspect.add(pod.name);
    }

    const logs: DiagnosticBundle["logs"] = [];
    for (const podName of podNamesToInspect) {
      const logRaw = await this.readClient.callTool({
        name: MCP_READ_TOOLS.GET_POD_LOGS,
        arguments: { namespace, podName, tailLines: 50 },
      });
      const parsed = PodLogsToolOutputSchema.parse(extractTextJson(logRaw));
      logs.push({
        podName: parsed.podName,
        logs: parsed.logs,
        truncated: parsed.truncated,
        injectionSignals: parsed.injectionSignals,
        redactedSecrets: parsed.redactedSecrets,
      });
    }

    const signalSet = new Set<string>();
    const redactedSet = new Set<string>();

    for (const sig of parsedPods.injectionSignals) signalSet.add(sig);
    for (const cat of parsedPods.redactedSecrets) redactedSet.add(cat);
    for (const cat of parsedSpec.redactedSecrets) redactedSet.add(cat);

    for (const ev of events) {
      for (const sig of ev.injectionSignals) signalSet.add(sig);
      for (const cat of ev.redactedSecrets) redactedSet.add(cat);
    }
    for (const entry of logs) {
      for (const sig of entry.injectionSignals) signalSet.add(sig);
      for (const cat of entry.redactedSecrets ?? []) redactedSet.add(cat);
    }

    return {
      namespace,
      deployment,
      pods,
      events,
      deploymentSpec,
      replicaSetHistory,
      logs,
      allInjectionSignals: [...signalSet],
      allRedactedSecrets: [...redactedSet],
    };
  }

  async executeGuardedWrite(action: RemediationAction): Promise<WriteOperationResult> {
    let raw: Awaited<ReturnType<Client["callTool"]>>;

    switch (action.type) {
      case RemediationActionType.ROLLOUT_RESTART:
        raw = await this.writeClient.callTool({
          name: MCP_WRITE_TOOLS.ROLLOUT_RESTART,
          arguments: {
            namespace: action.namespace,
            deployment: action.deployment,
          },
        });
        break;
      case RemediationActionType.ROLLOUT_UNDO:
        raw = await this.writeClient.callTool({
          name: MCP_WRITE_TOOLS.ROLLOUT_UNDO,
          arguments: {
            namespace: action.namespace,
            deployment: action.deployment,
            toRevision: action.toRevision,
          },
        });
        break;
      case RemediationActionType.PATCH_DEPLOYMENT_RESOURCES:
        raw = await this.writeClient.callTool({
          name: MCP_WRITE_TOOLS.PATCH_DEPLOYMENT_RESOURCES,
          arguments: {
            namespace: action.namespace,
            deployment: action.deployment,
            containerName: action.containerName,
            resources: action.resources,
          },
        });
        break;
    }

    return WriteOperationResultSchema.parse(extractTextJson(raw));
  }

  async executeTerraformPr(params: ExecuteTerraformPrParams): Promise<WriteOperationResult> {
    const raw = await this.writeClient.callTool({
      name: MCP_WRITE_TOOLS.PROPOSE_TERRAFORM_PR,
      arguments: params,
    });
    return WriteOperationResultSchema.parse(extractTextJson(raw));
  }

  async close(): Promise<void> {
    await Promise.all(this.closeFns.map((fn) => fn()));
  }
}
