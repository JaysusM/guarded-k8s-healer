import { afterEach, describe, expect, test } from "bun:test";
import { loadConfig } from "@/config";
import { createGatewayApp, type GatewayApp } from "@/server";
import {
  AuditStage,
  DecisionVerdict,
  EscalationWebhookFormat,
  FailureClass,
  LlmProvider,
  RemediationMode,
} from "@contracts/enums";
import { IncidentReportSchema } from "@contracts/incident";
import {
  EscalationNotificationPayloadSchema,
  WebhookEscalationNotifier,
} from "@human-in-the-loop/escalation-notifier";
import { createMockGitHubPrClient } from "./mocks/github-pr-client.mock";
import { createMockK8sClient } from "./mocks/k8s-client.mock";
import { TEST_POLICY_ENV } from "./mocks/policy-config.mock";

let activeApp: GatewayApp | null = null;

afterEach(async () => {
  if (activeApp) {
    await activeApp.close();
    activeApp = null;
  }
});

async function postIncident(app: GatewayApp, payload: Record<string, unknown>): Promise<Response> {
  return app.fetch(
    new Request("http://localhost/webhooks/incident", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    }),
  );
}

describe("Outbound HITL Escalation Webhook", () => {
  test("delivers validated GENERIC JSON payload on pre-LLM protected escalation and stays silent on AUTO_HEAL", async () => {
    const k8s = createMockK8sClient();
    const mockGitHub = createMockGitHubPrClient();
    const received: Array<{ url: string; body: unknown }> = [];

    const notifier = new WebhookEscalationNotifier({
      url: "https://alerts.example.internal/hooks/sre",
      format: EscalationWebhookFormat.GENERIC,
      fetchImpl: (async (input, init) => {
        received.push({
          url: String(input),
          body: JSON.parse(String(init?.body ?? "{}")),
        });
        return new Response("ok", { status: 200 });
      }) as typeof fetch,
    });

    activeApp = await createGatewayApp({
      config: loadConfig({
        ...TEST_POLICY_ENV,
        LLM_PROVIDER: LlmProvider.MOCK,
        REMEDIATION_MODE: RemediationMode.GITOPS_PR,
      }),
      k8s,
      gitopsPrClient: mockGitHub.client,
      escalationNotifier: notifier,
    });

    // /health confirms webhook is configured without leaking the URL
    const healthRes = await activeApp.fetch(new Request("http://localhost/health"));
    const healthText = await healthRes.text();
    expect(healthText).not.toContain("alerts.example.internal");
    const health = JSON.parse(healthText) as {
      notifications: { escalationWebhookConfigured: boolean; format: string };
    };
    expect(health.notifications).toEqual({
      escalationWebhookConfigured: true,
      format: EscalationWebhookFormat.GENERIC,
    });

    // 1. AUTO_HEAL incident -> zero escalation webhooks sent
    const healRes = await postIncident(activeApp, {
      namespace: "app",
      deployment: "api-service",
      reason: "OOMKilled",
    });
    expect(healRes.status).toBe(200);
    expect(received).toHaveLength(0);

    // 2. Protected payments-prod incident -> short-circuits pre-LLM and delivers webhook
    const prodRes = await postIncident(activeApp, {
      namespace: "payments-prod",
      deployment: "postgres-payments",
      reason: "CrashLoopBackOff",
      severity: "critical",
    });
    expect(prodRes.status).toBe(200);
    const prodReport = IncidentReportSchema.parse(await prodRes.json());
    expect(prodReport.verdict).toBe(DecisionVerdict.ESCALATE);
    expect(received).toHaveLength(1);

    const payload = EscalationNotificationPayloadSchema.parse(received[0]?.body);
    expect(payload.namespace).toBe("payments-prod");
    expect(payload.deployment).toBe("postgres-payments");
    expect(payload.shortCircuitedByPolicy).toBe(true);
    expect(payload.escalationId).toBe(prodReport.escalation?.escalationId ?? null);
    expect(
      prodReport.auditTrail.some(
        (e) =>
          e.stage === AuditStage.HITL_ESCALATION &&
          e.message.includes("Delivered outbound GENERIC webhook notification"),
      ),
    ).toBe(true);
  });

  test("delivers Slack Block Kit payload with secret redaction on post-LLM ESCALATE and UNRESOLVABLE", async () => {
    const k8s = createMockK8sClient();
    const sentBodies: string[] = [];

    const slackNotifier = new WebhookEscalationNotifier({
      url: "https://hooks.slack.com/services/T000/B000/secret",
      format: EscalationWebhookFormat.SLACK,
      fetchImpl: (async (_input, init) => {
        sentBodies.push(String(init?.body ?? ""));
        return new Response("ok", { status: 200 });
      }) as typeof fetch,
    });

    activeApp = await createGatewayApp({
      config: loadConfig({ ...TEST_POLICY_ENV, LLM_PROVIDER: LlmProvider.MOCK }),
      k8s,
      escalationNotifier: slackNotifier,
      diagnoser: {
        providerName: "test:leaky-escalate",
        async diagnose() {
          return {
            verdict: DecisionVerdict.UNRESOLVABLE,
            confidence: 0.3,
            failureClass: FailureClass.UNKNOWN,
            rootCause: "Crash on postgres://svc:LeakedSlackPass99@db:5432/app",
            rationale: "Token ghp_1234567890abcdef1234567890abcdef1234 rejected",
            proposedAction: null,
            promptInjectionObserved: false,
          };
        },
      },
    });

    const res = await postIncident(activeApp, {
      namespace: "app",
      deployment: "api-service",
      reason: "UnknownFailure",
    });
    expect(res.status).toBe(200);
    const report = IncidentReportSchema.parse(await res.json());
    expect(report.verdict).toBe(DecisionVerdict.UNRESOLVABLE);
    expect(sentBodies).toHaveLength(1);

    const rawBody = sentBodies[0] ?? "";
    expect(rawBody).not.toContain("LeakedSlackPass99");
    expect(rawBody).not.toContain("ghp_1234567890abcdef");
    expect(rawBody).toContain("[REDACTED_SECRET:DB_CREDENTIALS]");
    expect(rawBody).toContain("[REDACTED_SECRET:GITHUB_TOKEN]");

    const parsedSlack = JSON.parse(rawBody) as { text: string; blocks: unknown[] };
    expect(parsedSlack.text).toContain("[UNRESOLVABLE] app/api-service");
    expect(parsedSlack.blocks.length).toBeGreaterThanOrEqual(3);
  });

  test("isolates webhook HTTP 500 / network failures so incident handling never crashes", async () => {
    const k8s = createMockK8sClient();
    const failingNotifier = new WebhookEscalationNotifier({
      url: "https://alerts.example.internal/down",
      fetchImpl: (async () =>
        new Response("upstream down", { status: 503 })) as unknown as typeof fetch,
    });

    activeApp = await createGatewayApp({
      config: loadConfig({ ...TEST_POLICY_ENV, LLM_PROVIDER: LlmProvider.MOCK }),
      k8s,
      escalationNotifier: failingNotifier,
    });

    const res = await postIncident(activeApp, {
      namespace: "payments-prod",
      deployment: "postgres-payments",
      reason: "CrashLoopBackOff",
    });

    expect(res.status).toBe(200);
    const report = IncidentReportSchema.parse(await res.json());
    expect(report.verdict).toBe(DecisionVerdict.ESCALATE);
    expect(report.escalation).not.toBeNull();
    expect(
      report.auditTrail.some(
        (e) =>
          e.stage === AuditStage.HITL_ESCALATION &&
          e.message.includes("webhook notification failed: Webhook returned HTTP 503"),
      ),
    ).toBe(true);
  });

  test("rejects non-HTTP(S) ESCALATION_WEBHOOK_URL schemes", () => {
    expect(() =>
      loadConfig({
        ...TEST_POLICY_ENV,
        ESCALATION_WEBHOOK_URL: "file:///etc/passwd",
      }),
    ).toThrow("ESCALATION_WEBHOOK_URL must use http:// or https://");
  });
});
