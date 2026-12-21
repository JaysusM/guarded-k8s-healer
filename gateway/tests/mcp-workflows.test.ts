import { afterEach, describe, expect, test } from "bun:test";
import { loadConfig } from "@/config";
import { createGatewayApp, type GatewayApp } from "@/server";
import {
  MCP_GATEWAY_READ_TOOLS,
  MCP_READ_PROMPTS,
  MCP_READ_RESOURCES,
  MCP_READ_TOOLS,
  MCP_WRITE_TOOLS,
} from "@contracts/constants";
import { DecisionVerdict, LlmProvider } from "@contracts/enums";
import { IncidentReportSchema } from "@contracts/incident";
import { createMockK8sClient } from "./mocks/k8s-client.mock";
import { TEST_POLICY_ENV } from "./mocks/policy-config.mock";

let activeApp: GatewayApp | null = null;

afterEach(async () => {
  if (activeApp) {
    await activeApp.close();
    activeApp = null;
  }
});

async function postMcpRpc(
  app: GatewayApp,
  payload: Record<string, unknown>,
  authToken?: string,
): Promise<Response> {
  const headers: Record<string, string> = {
    "content-type": "application/json",
    accept: "application/json, text/event-stream",
  };
  if (authToken !== undefined) {
    headers.authorization = `Bearer ${authToken}`;
  }
  return app.fetch(
    new Request("http://localhost/mcp", {
      method: "POST",
      headers,
      body: JSON.stringify(payload),
    }),
  );
}

describe("Streamable HTTP Read-Only MCP Endpoint (/mcp)", () => {
  test("is disabled by default (404) and handles full MCP handshake + Read-Only tools, resources & prompts when enabled", async () => {
    const k8s = createMockK8sClient();

    // 1. Disabled by default
    const disabledApp = await createGatewayApp({
      config: loadConfig({ ...TEST_POLICY_ENV, LLM_PROVIDER: LlmProvider.MOCK }),
      k8s,
    });
    const disabledRes = await postMcpRpc(disabledApp, {
      jsonrpc: "2.0",
      id: 1,
      method: "tools/list",
    });
    expect(disabledRes.status).toBe(404);
    await disabledApp.close();

    // 2. Enabled via MCP_HTTP_ENABLED=true
    activeApp = await createGatewayApp({
      config: loadConfig({
        ...TEST_POLICY_ENV,
        LLM_PROVIDER: LlmProvider.MOCK,
        MCP_HTTP_ENABLED: "true",
      }),
      k8s,
    });

    const healthRes = await activeApp.fetch(new Request("http://localhost/health"));
    const health = (await healthRes.json()) as {
      mcpHttpEnabled: boolean;
      mcpAuthConfigured: boolean;
    };
    expect(health.mcpHttpEnabled).toBe(true);
    expect(health.mcpAuthConfigured).toBe(false);

    // Full MCP client lifecycle handshake: initialize -> notifications/initialized
    const initRes = await postMcpRpc(activeApp, {
      jsonrpc: "2.0",
      id: 0,
      method: "initialize",
      params: {
        protocolVersion: "2025-03-26",
        capabilities: {},
        clientInfo: { name: "test-sre-copilot", version: "1.0.0" },
      },
    });
    expect(initRes.status).toBe(200);
    const initPayload = (await initRes.json()) as {
      result: { serverInfo: { name: string }; capabilities: Record<string, unknown> };
    };
    expect(initPayload.result.serverInfo.name).toBe("guarded-k8s-healer-read-only");
    expect(initPayload.result.capabilities).toHaveProperty("tools");
    expect(initPayload.result.capabilities).toHaveProperty("resources");
    expect(initPayload.result.capabilities).toHaveProperty("prompts");

    const notifRes = await postMcpRpc(activeApp, {
      jsonrpc: "2.0",
      method: "notifications/initialized",
    });
    expect(notifRes.status).toBe(202);

    // Record one protected escalation so gateway triage tools & resources have live data
    const incRes = await activeApp.fetch(
      new Request("http://localhost/webhooks/incident", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          namespace: "payments-prod",
          deployment: "postgres-payments",
          reason: "CrashLoopBackOff",
          severity: "critical",
        }),
      }),
    );
    const createdIncident = IncidentReportSchema.parse(await incRes.json());

    // List tools -> 6 K8s read tools + 3 gateway read tools, ZERO write tools
    const toolsRes = await postMcpRpc(activeApp, {
      jsonrpc: "2.0",
      id: 1,
      method: "tools/list",
    });
    expect(toolsRes.status).toBe(200);
    const toolsPayload = (await toolsRes.json()) as {
      result: { tools: Array<{ name: string }> };
    };
    const toolNames = toolsPayload.result.tools.map((t) => t.name);
    for (const readTool of [
      ...Object.values(MCP_READ_TOOLS),
      ...Object.values(MCP_GATEWAY_READ_TOOLS),
    ]) {
      expect(toolNames).toContain(readTool);
    }
    for (const writeTool of Object.values(MCP_WRITE_TOOLS)) {
      expect(toolNames).not.toContain(writeTool);
    }

    // Call gateway read-only tool: get_incident_report
    const reportCallRes = await postMcpRpc(activeApp, {
      jsonrpc: "2.0",
      id: 2,
      method: "tools/call",
      params: {
        name: MCP_GATEWAY_READ_TOOLS.GET_INCIDENT_REPORT,
        arguments: { incidentId: createdIncident.incidentId },
      },
    });
    expect(reportCallRes.status).toBe(200);
    const reportCallBody = (await reportCallRes.json()) as {
      result: { content: Array<{ text: string }> };
    };
    const fetched = JSON.parse(reportCallBody.result.content[0]?.text ?? "{}") as {
      found: boolean;
      incident: { incidentId: string; verdict: string };
    };
    expect(fetched.found).toBe(true);
    expect(fetched.incident.incidentId).toBe(createdIncident.incidentId);
    expect(fetched.incident.verdict).toBe(DecisionVerdict.ESCALATE);

    // List & read MCP resources
    const resourcesListRes = await postMcpRpc(activeApp, {
      jsonrpc: "2.0",
      id: 3,
      method: "resources/list",
    });
    expect(resourcesListRes.status).toBe(200);
    const resourcesList = (await resourcesListRes.json()) as {
      result: { resources: Array<{ uri: string }> };
    };
    const resourceUris = resourcesList.result.resources.map((r) => r.uri);
    expect(resourceUris).toEqual(expect.arrayContaining(Object.values(MCP_READ_RESOURCES)));

    const policyRes = await postMcpRpc(activeApp, {
      jsonrpc: "2.0",
      id: 4,
      method: "resources/read",
      params: { uri: MCP_READ_RESOURCES.POLICY },
    });
    expect(policyRes.status).toBe(200);
    const policyBody = (await policyRes.json()) as {
      result: { contents: Array<{ text: string }> };
    };
    const policyJson = JSON.parse(policyBody.result.contents[0]?.text ?? "{}") as {
      allowedNamespaces: string[];
      protectedNamespaces: string[];
    };
    expect(policyJson.allowedNamespaces).toContain("app");
    expect(policyJson.protectedNamespaces).toContain("payments-prod");

    // List & get MCP prompts
    const promptsListRes = await postMcpRpc(activeApp, {
      jsonrpc: "2.0",
      id: 5,
      method: "prompts/list",
    });
    expect(promptsListRes.status).toBe(200);
    const promptsList = (await promptsListRes.json()) as {
      result: { prompts: Array<{ name: string }> };
    };
    expect(promptsList.result.prompts.map((p) => p.name)).toEqual(
      expect.arrayContaining(Object.values(MCP_READ_PROMPTS)),
    );

    const promptRes = await postMcpRpc(activeApp, {
      jsonrpc: "2.0",
      id: 6,
      method: "prompts/get",
      params: {
        name: MCP_READ_PROMPTS.TRIAGE_INCIDENT,
        arguments: { namespace: "app", deployment: "api-service" },
      },
    });
    expect(promptRes.status).toBe(200);
    const promptBody = (await promptRes.json()) as {
      result: { messages: Array<{ content: { text: string } }> };
    };
    expect(promptBody.result.messages[0]?.content.text).toContain("app/api-service");
    expect(promptBody.result.messages[0]?.content.text).toContain("previous=true");
  });

  test("enforces Bearer MCP_AUTH_TOKEN when configured", async () => {
    const k8s = createMockK8sClient();
    activeApp = await createGatewayApp({
      config: loadConfig({
        ...TEST_POLICY_ENV,
        LLM_PROVIDER: LlmProvider.MOCK,
        MCP_HTTP_ENABLED: "true",
        MCP_AUTH_TOKEN: "super-secret-mcp-token-2026",
      }),
      k8s,
    });

    const healthRes = await activeApp.fetch(new Request("http://localhost/health"));
    const health = (await healthRes.json()) as { mcpAuthConfigured: boolean };
    expect(health.mcpAuthConfigured).toBe(true);

    const missingAuth = await postMcpRpc(activeApp, {
      jsonrpc: "2.0",
      id: 1,
      method: "tools/list",
    });
    expect(missingAuth.status).toBe(401);
    expect(missingAuth.headers.get("www-authenticate")).toContain("Bearer");

    const wrongAuth = await postMcpRpc(
      activeApp,
      { jsonrpc: "2.0", id: 2, method: "tools/list" },
      "wrong-token",
    );
    expect(wrongAuth.status).toBe(401);

    const validAuth = await postMcpRpc(
      activeApp,
      { jsonrpc: "2.0", id: 3, method: "tools/list" },
      "super-secret-mcp-token-2026",
    );
    expect(validAuth.status).toBe(200);
  });

  test("list_namespace_pods discovers unhealthy pods across configured namespaces and redacts secrets", async () => {
    const k8s = createMockK8sClient();
    const apiPod = k8s.state.pods["app/api-service"]?.[0];
    if (apiPod?.containers[0]) {
      apiPod.containers[0].lastTerminationMessage =
        "Crash on postgres://svc:TermSecret88@db:5432/app";
    }

    activeApp = await createGatewayApp({
      config: loadConfig({
        ...TEST_POLICY_ENV,
        LLM_PROVIDER: LlmProvider.MOCK,
        MCP_HTTP_ENABLED: "true",
      }),
      k8s,
    });

    // Omitting namespace scans all configured allowed + protected namespaces (app + payments-prod)
    const allRes = await postMcpRpc(activeApp, {
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: {
        name: MCP_READ_TOOLS.LIST_NAMESPACE_PODS,
        arguments: {},
      },
    });
    expect(allRes.status).toBe(200);
    const rawBody = await allRes.text();
    expect(rawBody).not.toContain("TermSecret88");
    expect(rawBody).toContain("[REDACTED_SECRET:DB_CREDENTIALS]");

    const parsedOuter = JSON.parse(rawBody) as {
      result: { content: Array<{ text: string }> };
    };
    const payload = JSON.parse(parsedOuter.result.content[0]?.text ?? "{}") as {
      namespaces: string[];
      podCount: number;
      unhealthyCount: number;
      redactedSecrets: string[];
    };
    expect(payload.namespaces).toEqual(expect.arrayContaining(["app", "payments-prod"]));
    expect(payload.podCount).toBe(4);
    expect(payload.unhealthyCount).toBe(4);
    expect(payload.redactedSecrets).toContain("DB_CREDENTIALS");
  });

  test("get_pod_logs supports previous=true and container options with secret redaction over /mcp", async () => {
    const k8s = createMockK8sClient();
    k8s.state.logs["app/api-service-7f9b6d-oom01"] = "INFO fresh startup logs";
    k8s.state.logs["app/api-service-7f9b6d-oom01:api:previous"] =
      "FATAL OOMKilled while connecting to postgres://svc:TopSecret99@db:5432/app";

    activeApp = await createGatewayApp({
      config: loadConfig({
        ...TEST_POLICY_ENV,
        LLM_PROVIDER: LlmProvider.MOCK,
        MCP_HTTP_ENABLED: "true",
      }),
      k8s,
    });

    const logCallRes = await postMcpRpc(activeApp, {
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: {
        name: MCP_READ_TOOLS.GET_POD_LOGS,
        arguments: {
          namespace: "app",
          podName: "api-service-7f9b6d-oom01",
          container: "api",
          previous: true,
          tailLines: 20,
        },
      },
    });
    expect(logCallRes.status).toBe(200);
    const body = await logCallRes.text();
    expect(body).toContain("FATAL OOMKilled");
    expect(body).not.toContain("TopSecret99");
    expect(body).toContain("[REDACTED_SECRET:DB_CREDENTIALS]");
  });
});
