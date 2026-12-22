import { createHash, timingSafeEqual } from "node:crypto";
import { toPolicyConfig } from "@/config";
import { EscalationStatus } from "@contracts/enums";
import { ZodError } from "zod";
import type { CreateGatewayAppOptions, GatewayApp } from "@/server.types";
import { ResolveEscalationRequestSchema } from "@contracts/incident";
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
import { createReadOnlyMcpServer } from "@mcp/read-only-server";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { IncidentOrchestrator } from "@orchestrator/incident-orchestrator";
import { renderDashboardHtml } from "@ui/dashboard";
import { PodWatcher } from "@watcher/pod-watcher";

export type { CreateGatewayAppOptions, GatewayApp };

function jsonResponse(body: unknown, status = 200, extraHeaders?: Record<string, string>): Response {
  return new Response(JSON.stringify(body, null, 2), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", ...extraHeaders },
  });
}

function isAuthorizedBearer(request: Request, expectedToken?: string): boolean {
  if (!expectedToken) return true;
  const authHeader = request.headers.get("authorization") ?? "";
  const match = /^Bearer\s+(.+)$/i.exec(authHeader.trim());
  if (!match?.[1]) return false;
  const providedDigest = createHash("sha256").update(match[1]).digest();
  const expectedDigest = createHash("sha256").update(expectedToken).digest();
  return timingSafeEqual(providedDigest, expectedDigest);
}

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
  const store: IncidentStore =
    options.store ??
    (config.sqliteDbPath
      ? new SqliteIncidentAndEscalationStore(config.sqliteDbPath)
      : new IncidentAndEscalationStore());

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
  });

  const watcher = new PodWatcher({
    k8sRead: k8s,
    orchestrator,
    watchNamespaces: config.watchNamespaces,
    protectedNamespaces: config.protectedNamespaces,
    pollIntervalMs: config.watchPollIntervalMs,
    cooldownMs: config.watchCooldownMs,
  });

  async function fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const { pathname } = url;

    try {
      if (request.method === "GET" && (pathname === "/" || pathname === "/ui")) {
        if (!config.uiEnabled) {
          return jsonResponse(
            {
              error: "UI is disabled. Set UI_ENABLED=true (or Helm ui.enabled=true) to enable the read-only incident dashboard.",
            },
            404,
          );
        }
        return new Response(renderDashboardHtml(), {
          status: 200,
          headers: {
            "content-type": "text/html; charset=utf-8",
            "x-content-type-options": "nosniff",
            "referrer-policy": "no-referrer",
            "cache-control": "no-store",
            "content-security-policy":
              "default-src 'self'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'",
          },
        });
      }

      if (pathname === "/mcp") {
        if (!config.mcpHttpEnabled) {
          return jsonResponse(
            {
              error:
                "Read-Only MCP HTTP endpoint is disabled. Set MCP_HTTP_ENABLED=true (or Helm mcp.enabled=true) to enable it.",
            },
            404,
          );
        }

        if (!isAuthorizedBearer(request, config.mcpAuthToken)) {
          return jsonResponse(
            {
              error: "Unauthorized: valid Authorization: Bearer <MCP_AUTH_TOKEN> header required.",
            },
            401,
            { "www-authenticate": 'Bearer realm="guarded-k8s-healer-mcp"' },
          );
        }

        const transport = new WebStandardStreamableHTTPServerTransport({
          sessionIdGenerator: undefined,
          enableJsonResponse: true,
        });
        const mcpServer = createReadOnlyMcpServer(k8s, { store, policyConfig });
        await mcpServer.connect(transport);
        try {
          return await transport.handleRequest(request);
        } finally {
          await Promise.allSettled([mcpServer.close(), transport.close()]);
        }
      }

      if (request.method === "GET" && pathname === "/health") {
        return jsonResponse({
          status: "ok",
          service: "guarded-k8s-healer-gateway",
          uiEnabled: config.uiEnabled,
          mcpHttpEnabled: config.mcpHttpEnabled,
          mcpAuthConfigured: Boolean(config.mcpAuthToken),
          notifications: {
            escalationWebhookConfigured: escalationNotifier?.isConfigured() ?? false,
            format: escalationNotifier?.format ?? config.escalationWebhookFormat,
          },
          storage: {
            kind: store.storageKind,
            sqlitePath: config.sqliteDbPath ?? null,
          },
          k8sInCluster: config.k8sInCluster,
          remediationMode: config.remediationMode,
          kubectlContext: config.k8sInCluster ? "in-cluster-serviceaccount" : config.kubectlContext,
          llmProvider: diagnoser.providerName,
          allowedNamespaces: config.allowedNamespaces,
          protectedNamespaces: config.protectedNamespaces,
          gitops: {
            configured: gitopsPrClient?.isConfigured() ?? false,
            dryRun: config.gitopsDryRun,
            missingConfigReason: gitopsPrClient
              ? gitopsPrClient.missingConfigReason()
              : "GITHUB_REPO is not set and could not be inferred from git remote 'origin'.",
            baseBranch: config.githubBaseBranch,
          },
          watcher: watcher.getStatus(config.watchEnabled),
        });
      }

      if (request.method === "POST" && pathname === "/watcher/scan") {
        const reports = await watcher.scanOnce();
        return jsonResponse({
          triggered: reports.length,
          reports,
          watcher: watcher.getStatus(config.watchEnabled),
        });
      }

      if (request.method === "POST" && pathname === "/webhooks/incident") {
        const body = await request.json();
        const report = await orchestrator.handleIncident(body);
        return jsonResponse(report, 200);
      }

      if (request.method === "GET" && pathname === "/incidents") {
        return jsonResponse({ incidents: store.listIncidents() });
      }

      const incidentMatch = /^\/incidents\/([^/]+)$/.exec(pathname);
      if (request.method === "GET" && incidentMatch?.[1]) {
        const report = store.getIncident(incidentMatch[1]);
        if (!report) {
          return jsonResponse({ error: "Incident not found" }, 404);
        }
        return jsonResponse(report);
      }

      if (request.method === "GET" && pathname === "/escalations") {
        const statusParam = url.searchParams.get("status");
        const validStatus =
          statusParam === EscalationStatus.PENDING ||
          statusParam === EscalationStatus.APPROVED_MANUAL ||
          statusParam === EscalationStatus.DISMISSED
            ? statusParam
            : undefined;
        return jsonResponse({ escalations: store.listEscalations(validStatus) });
      }

      const resolveMatch = /^\/escalations\/([^/]+)\/resolve$/.exec(pathname);
      if (request.method === "POST" && resolveMatch?.[1]) {
        const body = await request.json();
        const parsed = ResolveEscalationRequestSchema.parse(body);
        const updated = store.resolveEscalation(resolveMatch[1], parsed);
        if (!updated) {
          return jsonResponse({ error: "Escalation not found" }, 404);
        }
        return jsonResponse(updated);
      }

      return jsonResponse({ error: "Not found" }, 404);
    } catch (err) {
      if (err instanceof ZodError) {
        return jsonResponse(
          {
            error: "Validation failed",
            issues: err.issues,
          },
          400,
        );
      }
      if (err instanceof SyntaxError) {
        return jsonResponse({ error: "Invalid JSON payload" }, 400);
      }
      return jsonResponse(
        {
          error: "Internal gateway error",
          message: err instanceof Error ? err.message : String(err),
        },
        500,
      );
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
