import type { GatewayConfig } from "@/config";
import { type RouteHandler, jsonResponse, readBoundedJson } from "@/http/http-utils";
import { EscalationStatus } from "@contracts/enums";
import { ResolveEscalationRequestSchema } from "@contracts/incident";
import type { IncidentStore } from "@human-in-the-loop/escalation-store";
import type { IncidentOrchestrator } from "@orchestrator/incident-orchestrator";
import type { PodWatcher } from "@watcher/pod-watcher";

const MAX_LIST_LIMIT = 500;

export interface IncidentRoutesDeps {
  config: GatewayConfig;
  orchestrator: IncidentOrchestrator;
  store: IncidentStore;
  watcher: PodWatcher;
}

export function createIncidentRoutes(deps: IncidentRoutesDeps): RouteHandler {
  const { config, orchestrator, store, watcher } = deps;

  return async (request, url) => {
    const { pathname } = url;

    if (request.method === "POST" && pathname === "/watcher/scan") {
      const reports = await watcher.scanOnce();
      return jsonResponse({
        triggered: reports.length,
        reports,
        watcher: watcher.getStatus(config.watchEnabled),
      });
    }

    if (request.method === "POST" && pathname === "/webhooks/incident") {
      const body = await readBoundedJson(request);
      const report = await orchestrator.handleIncident(body);
      return jsonResponse(report, 200);
    }

    if (request.method === "GET" && pathname === "/incidents") {
      const limitParam = url.searchParams.get("limit");
      const parsedLimit = limitParam ? Number.parseInt(limitParam, 10) : undefined;
      const limit =
        parsedLimit !== undefined && Number.isInteger(parsedLimit) && parsedLimit > 0
          ? Math.min(parsedLimit, MAX_LIST_LIMIT)
          : undefined;
      return jsonResponse({ incidents: store.listIncidents(limit) });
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
      const body = await readBoundedJson(request);
      const parsed = ResolveEscalationRequestSchema.parse(body);
      const updated = store.resolveEscalation(resolveMatch[1], parsed);
      if (!updated) {
        return jsonResponse({ error: "Escalation not found" }, 404);
      }
      return jsonResponse(updated);
    }

    return null;
  };
}
