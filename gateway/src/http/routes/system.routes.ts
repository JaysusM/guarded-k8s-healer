import type { GatewayConfig } from "@/config";
import { type RouteHandler, jsonResponse } from "@/http/http-utils";
import type { GatewayMetrics } from "@/observability/metrics";
import { GATEWAY_VERSION } from "@contracts/constants";
import type { Diagnoser } from "@diagnosis/llm-diagnoser.types";
import type { GitOpsPrClient } from "@gitops/gitops.types";
import type { EscalationNotifier } from "@human-in-the-loop/escalation-notifier";
import type { IncidentStore } from "@human-in-the-loop/escalation-store";
import { renderDashboardHtml } from "@ui/dashboard";
import type { PodWatcher } from "@watcher/pod-watcher";

const UI_SECURITY_HEADERS: Record<string, string> = {
  "content-type": "text/html; charset=utf-8",
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "cache-control": "no-store",
  "content-security-policy":
    "default-src 'self'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'",
};

export interface SystemRoutesDeps {
  config: GatewayConfig;
  metrics: GatewayMetrics;
  store: IncidentStore;
  diagnoser: Diagnoser;
  gitopsPrClient?: GitOpsPrClient;
  escalationNotifier?: EscalationNotifier;
  watcher: PodWatcher;
}

export function createSystemRoutes(deps: SystemRoutesDeps): RouteHandler {
  const { config, metrics, store, diagnoser, gitopsPrClient, escalationNotifier, watcher } = deps;

  return (request, url) => {
    if (request.method !== "GET") return null;
    const { pathname } = url;

    if (pathname === "/" || pathname === "/ui") {
      if (!config.uiEnabled) {
        return jsonResponse(
          {
            error:
              "UI is disabled. Set UI_ENABLED=true (or Helm ui.enabled=true) to enable the read-only incident dashboard.",
          },
          404,
        );
      }
      return new Response(renderDashboardHtml(), {
        status: 200,
        headers: UI_SECURITY_HEADERS,
      });
    }

    if (pathname === "/metrics") {
      return new Response(metrics.renderPrometheus(), {
        status: 200,
        headers: {
          "content-type": "text/plain; version=0.0.4; charset=utf-8",
          "cache-control": "no-store",
        },
      });
    }

    if (pathname === "/health") {
      return jsonResponse({
        status: "ok",
        service: "guarded-k8s-healer-gateway",
        version: GATEWAY_VERSION,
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

    return null;
  };
}
