import type { GatewayConfig } from "@/config";
import { isAuthorizedBearer, unauthorizedBearerResponse } from "@/http/auth";
import { type RouteHandler, jsonResponse } from "@/http/http-utils";
import type { IncidentStore } from "@human-in-the-loop/escalation-store";
import type { K8sClient } from "@k8s/k8s-client";
import { createReadOnlyMcpServer } from "@mcp/read-only-server";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import type { PolicyConfig } from "@policy/policy-engine.types";

export interface McpRoutesDeps {
  config: GatewayConfig;
  k8s: K8sClient;
  store: IncidentStore;
  policyConfig: PolicyConfig;
}

export function createMcpRoutes(deps: McpRoutesDeps): RouteHandler {
  const { config, k8s, store, policyConfig } = deps;

  return async (request, url) => {
    if (url.pathname !== "/mcp") return null;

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
      return unauthorizedBearerResponse(
        "guarded-k8s-healer-mcp",
        "Unauthorized: valid Authorization: Bearer <MCP_AUTH_TOKEN> header required.",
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
  };
}
