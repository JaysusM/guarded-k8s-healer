import { toPolicyConfig } from "@/config";
import { type RouteHandler, jsonResponse, mapHttpError } from "@/http/http-utils";
import { createIncidentRoutes } from "@/http/routes/incidents.routes";
import { createMcpRoutes } from "@/http/routes/mcp.routes";
import { createSystemRoutes } from "@/http/routes/system.routes";
import { GatewayMetrics } from "@/observability/metrics";
import type { CreateGatewayAppOptions, GatewayApp } from "@/server.types";
import { createDiagnoser } from "@diagnosis/llm-diagnoser";
import { GitHubApiPrClient, inferGitHubRepoFromLocalGit } from "@gitops/github-pr-client";
import type { GitOpsPrClient } from "@gitops/gitops.types";
import {
  type EscalationNotifier,
  WebhookEscalationNotifier,
} from "@human-in-the-loop/escalation-notifier";
import {
  IncidentAndEscalationStore,
  type IncidentStore,
} from "@human-in-the-loop/escalation-store";
import { SqliteIncidentAndEscalationStore } from "@human-in-the-loop/sqlite-store";
import { K8sApiClient } from "@k8s/k8s-api-client";
import type { K8sClient } from "@k8s/k8s-client";
import { verifyPodReadPermissions } from "@k8s/k8s-permissions";
import { GuardedMcpToolkit } from "@mcp/mcp-toolkit";
import { IncidentOrchestrator } from "@orchestrator/incident-orchestrator";
import { PodWatcher } from "@watcher/pod-watcher";

export type { CreateGatewayAppOptions, GatewayApp };

export async function createGatewayApp(options: CreateGatewayAppOptions): Promise<GatewayApp> {
  const { config } = options;

  const k8s: K8sClient =
    options.k8s ??
    new K8sApiClient({
      context: config.kubectlContext,
      inCluster: config.k8sInCluster,
      enforceLocalContext: config.enforceLocalContext,
    });

  const policyConfig = toPolicyConfig(config);

  const resolvedRepo = config.githubRepo ?? inferGitHubRepoFromLocalGit() ?? undefined;
  const gitopsPrClient: GitOpsPrClient | undefined =
    options.gitopsPrClient ??
    (resolvedRepo
      ? new GitHubApiPrClient({
          token: config.githubToken,
          repo: resolvedRepo,
          baseBranch: config.githubBaseBranch,
          dryRun: config.gitopsDryRun,
        })
      : undefined);

  const mcpToolkit = await GuardedMcpToolkit.create(k8s, policyConfig, gitopsPrClient);
  const diagnoser = options.diagnoser ?? createDiagnoser(config.llmProvider, config.llmModel);
  const metrics = new GatewayMetrics();
  const store: IncidentStore =
    options.store ??
    (config.sqliteDbPath
      ? new SqliteIncidentAndEscalationStore(config.sqliteDbPath, config.maxStoredIncidents)
      : new IncidentAndEscalationStore(config.maxStoredIncidents));

  const escalationNotifier: EscalationNotifier | undefined =
    options.escalationNotifier ??
    (config.escalationWebhookUrl
      ? new WebhookEscalationNotifier({
          url: config.escalationWebhookUrl,
          format: config.escalationWebhookFormat,
        })
      : undefined);

  const orchestrator = new IncidentOrchestrator({
    k8sRead: k8s,
    mcpToolkit,
    diagnoser,
    store,
    policyConfig,
    remediationMode: config.remediationMode,
    minConfidenceForAutoHeal: config.minConfidenceForAutoHeal,
    escalationNotifier,
    metrics,
  });

  const watcher = new PodWatcher({
    k8sRead: k8s,
    orchestrator,
    watchNamespaces: config.watchNamespaces,
    protectedNamespaces: config.protectedNamespaces,
    pollIntervalMs: config.watchPollIntervalMs,
    cooldownMs: config.watchCooldownMs,
  });

  const routes: RouteHandler[] = [
    createSystemRoutes({
      config,
      metrics,
      store,
      diagnoser,
      gitopsPrClient,
      escalationNotifier,
      watcher,
    }),
    createMcpRoutes({ config, k8s, store, policyConfig }),
    createIncidentRoutes({ config, orchestrator, store, watcher }),
  ];

  async function fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    try {
      for (const route of routes) {
        const response = await route(request, url);
        if (response) return response;
      }
      return jsonResponse({ error: "Not found" }, 404);
    } catch (err) {
      return mapHttpError(err);
    }
  }

  const namespacesToVerify =
    config.watchNamespaces.length > 0 ? config.watchNamespaces : config.allowedNamespaces;

  return {
    fetch,
    orchestrator,
    store,
    mcpToolkit,
    gitopsPrClient,
    watcher,
    verifyPodPermissions: (logger = console) =>
      verifyPodReadPermissions(k8s, namespacesToVerify, logger),
    close: async () => {
      watcher.stop();
      await mcpToolkit.close();
      store.close?.();
    },
  };
}
