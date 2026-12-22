import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadConfig } from "@/config";
import { createGatewayApp, type GatewayApp } from "@/server";
import {
  DecisionVerdict,
  EscalationResolutionAction,
  EscalationStatus,
  LlmProvider,
} from "@contracts/enums";
import { IncidentReportSchema } from "@contracts/incident";
import { IncidentAndEscalationStore } from "@human-in-the-loop/escalation-store";
import { SqliteIncidentAndEscalationStore } from "@human-in-the-loop/sqlite-store";
import { createMockGitHubPrClient } from "./mocks/github-pr-client.mock";
import { createMockK8sClient } from "./mocks/k8s-client.mock";
import { TEST_POLICY_ENV } from "./mocks/policy-config.mock";

let activeApp: GatewayApp | null = null;
const tempDirs: string[] = [];

afterEach(async () => {
  if (activeApp) {
    await activeApp.close();
    activeApp = null;
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("SQLite Incident & Escalation Persistence", () => {
  test("persists incidents and resolved escalations across gateway restarts", async () => {
    const dir = mkdtempSync(join(tmpdir(), "guarded-k8s-healer-sqlite-"));
    tempDirs.push(dir);
    const dbPath = join(dir, "nested", "healer.sqlite");

    // 1. First gateway lifecycle: record 2 incidents (1 ESCALATE + 1 AUTO_HEAL) and resolve escalation
    const k8s1 = createMockK8sClient();
    const gh1 = createMockGitHubPrClient();
    activeApp = await createGatewayApp({
      config: loadConfig({
        ...TEST_POLICY_ENV,
        LLM_PROVIDER: LlmProvider.MOCK,
        SQLITE_DB_PATH: dbPath,
      }),
      k8s: k8s1,
      gitopsPrClient: gh1.client,
    });

    const healthRes = await activeApp.fetch(new Request("http://localhost/health"));
    const health = (await healthRes.json()) as {
      storage: { kind: string; sqlitePath: string | null };
    };
    expect(health.storage).toEqual({ kind: "sqlite", sqlitePath: dbPath });

    const escIncRes = await activeApp.fetch(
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
    const escReport = IncidentReportSchema.parse(await escIncRes.json());
    expect(escReport.verdict).toBe(DecisionVerdict.ESCALATE);
    const escalationId = escReport.escalation?.escalationId;
    expect(escalationId).toBeDefined();

    const healIncRes = await activeApp.fetch(
      new Request("http://localhost/webhooks/incident", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          namespace: "app",
          deployment: "api-service",
          reason: "OOMKilled",
          severity: "high",
        }),
      }),
    );
    const healReport = IncidentReportSchema.parse(await healIncRes.json());
    expect(healReport.verdict).toBe(DecisionVerdict.AUTO_HEAL);

    // Resolve the escalation before restart
    const resolveRes = await activeApp.fetch(
      new Request(`http://localhost/escalations/${escalationId}/resolve`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          action: EscalationResolutionAction.APPROVE_MANUAL,
          resolvedBy: "oncall-sre",
          notes: "Recovered primary manually after WAL verification",
        }),
      }),
    );
    expect(resolveRes.status).toBe(200);

    // Simulate gateway pod restart
    await activeApp.close();
    activeApp = null;

    // 2. Second gateway lifecycle pointing at the same SQLite file
    const k8s2 = createMockK8sClient();
    activeApp = await createGatewayApp({
      config: loadConfig({
        ...TEST_POLICY_ENV,
        LLM_PROVIDER: LlmProvider.MOCK,
        SQLITE_DB_PATH: dbPath,
        MCP_HTTP_ENABLED: "true",
      }),
      k8s: k8s2,
    });

    const listRes = await activeApp.fetch(new Request("http://localhost/incidents"));
    const listBody = (await listRes.json()) as {
      incidents: Array<{ incidentId: string; verdict: string }>;
    };
    expect(listBody.incidents).toHaveLength(2);
    expect(listBody.incidents.map((i) => i.incidentId)).toEqual([
      escReport.incidentId,
      healReport.incidentId,
    ]);

    const singleRes = await activeApp.fetch(
      new Request(`http://localhost/incidents/${healReport.incidentId}`),
    );
    expect(singleRes.status).toBe(200);
    const reloadedHeal = IncidentReportSchema.parse(await singleRes.json());
    expect(reloadedHeal.writeResult?.pr?.prNumber).toBe(1);

    const escListRes = await activeApp.fetch(
      new Request(`http://localhost/escalations?status=${EscalationStatus.APPROVED_MANUAL}`),
    );
    const escList = (await escListRes.json()) as {
      escalations: Array<{ escalationId: string; resolvedBy?: string; status: string }>;
    };
    expect(escList.escalations).toHaveLength(1);
    expect(escList.escalations[0]?.escalationId).toBe(escalationId!);
    expect(escList.escalations[0]?.resolvedBy).toBe("oncall-sre");

    // Also verify /mcp list_incidents sees persisted history after restart
    const mcpRes = await activeApp.fetch(
      new Request("http://localhost/mcp", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: { name: "list_incidents", arguments: {} },
        }),
      }),
    );
    expect(mcpRes.status).toBe(200);
    const mcpText = await mcpRes.text();
    expect(mcpText).toContain(escReport.incidentId);
    expect(mcpText).toContain(healReport.incidentId);
  });

  test("rejects empty SQLITE_DB_PATH and defaults to in-memory when unset", async () => {
    expect(() => new SqliteIncidentAndEscalationStore("   ")).toThrow("non-empty");

    const k8s = createMockK8sClient();
    activeApp = await createGatewayApp({
      config: loadConfig({ ...TEST_POLICY_ENV, LLM_PROVIDER: LlmProvider.MOCK }),
      k8s,
    });
    const healthRes = await activeApp.fetch(new Request("http://localhost/health"));
    const health = (await healthRes.json()) as {
      storage: { kind: string; sqlitePath: string | null };
    };
    expect(health.storage).toEqual({ kind: "memory", sqlitePath: null });
  });

  test("enforces bounded incident retention and limit queries on both memory and SQLite stores", () => {
    const dir = mkdtempSync(join(tmpdir(), "guarded-k8s-healer-retention-"));
    tempDirs.push(dir);
    const dbPath = join(dir, "retention.sqlite");

    const memStore = new IncidentAndEscalationStore(3);
    const sqlStore = new SqliteIncidentAndEscalationStore(dbPath, 3);

    try {
      for (let i = 1; i <= 5; i += 1) {
        const report = IncidentReportSchema.parse({
          incidentId: `inc_00${i}`,
          receivedAt: new Date(1_700_000_000_000 + i * 1000).toISOString(),
          namespace: "app",
          deployment: "api-service",
          remediationMode: "GITOPS_PR",
          verdict: DecisionVerdict.ESCALATE,
          shortCircuitedByPolicy: true,
          llmInvoked: false,
          policyEvaluation: {
            allowed: false,
            verdict: "ESCALATE",
            reasons: [],
            summary: `Incident ${i}`,
          },
          promptInjectionSignals: [],
          diagnosis: null,
          writeResult: null,
          escalation: null,
          auditTrail: [],
        });
        memStore.recordIncident(report);
        sqlStore.recordIncident(report);
      }

      expect(memStore.listIncidents().map((r) => r.incidentId)).toEqual([
        "inc_003",
        "inc_004",
        "inc_005",
      ]);
      expect(sqlStore.listIncidents().map((r) => r.incidentId)).toEqual([
        "inc_003",
        "inc_004",
        "inc_005",
      ]);
      expect(memStore.listIncidents(2).map((r) => r.incidentId)).toEqual(["inc_004", "inc_005"]);
      expect(sqlStore.listIncidents(2).map((r) => r.incidentId)).toEqual(["inc_004", "inc_005"]);
    } finally {
      sqlStore.close();
    }
  });
});
