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

async function postMcpRpc(app: GatewayApp, payload: Record<string, unknown>): Promise<Response> {
  return app.fetch(
    new Request("http://localhost/mcp", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
      },
      body: JSON.stringify(payload),
    }),
  );
}

describe("Streamable HTTP Read-Only MCP Endpoint (/mcp)", () => {
  test("is disabled by default (404) and serves Read-Only tools, resources & prompts when MCP_HTTP_ENABLED=true", async () => {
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
    const health = (await healthRes.json()) as { mcpHttpEnabled: boolean };
    expect(health.mcpHttpEnabled).toBe(true);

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

    // List tools -> 5 K8s read tools + 3 gateway read tools, ZERO write tools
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

    // Read MCP resource: healer://guardrails/policy
    const policyRes = await postMcpRpc(activeApp, {
      jsonrpc: "2.0",
      id: 3,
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

    // Get MCP prompt: triage_incident
    const promptRes = await postMcpRpc(activeApp, {
      jsonrpc: "2.0",
      id: 4,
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
    expect(promptBody.result.messages[0]?.content.text).toContain("UNTRUSTED DATA");
  });

  test("redacts secrets in pod logs returned over /mcp", async () => {
    const k8s = createMockK8sClient();
    k8s.state.logs["app/api-service-7f9b6d-oom01"] =
      "ERROR connecting to postgres://svc:TopSecret99@db:5432/app";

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
          tailLines: 20,
        },
      },
    });
    expect(logCallRes.status).toBe(200);
    const body = await logCallRes.text();
    expect(body).not.toContain("TopSecret99");
    expect(body).toContain("[REDACTED_SECRET:DB_CREDENTIALS]");
  });
});
