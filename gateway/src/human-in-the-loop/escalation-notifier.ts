import {
  DecisionVerdict,
  EscalationWebhookFormat,
  RemediationMode,
} from "@contracts/enums";
import type { EscalationRecord, IncidentReport } from "@contracts/incident";
import { redactSensitiveText } from "@security/secret-redactor";
import { z } from "zod";

export const EscalationNotificationPayloadSchema = z.object({
  event: z.literal("guarded_k8s_healer.incident_attention_required"),
  timestamp: z.string().datetime(),
  incidentId: z.string().min(1),
  escalationId: z.string().min(1).nullable(),
  verdict: z.enum([DecisionVerdict.ESCALATE, DecisionVerdict.UNRESOLVABLE]),
  remediationMode: z.nativeEnum(RemediationMode),
  namespace: z.string().min(1),
  deployment: z.string().min(1),
  shortCircuitedByPolicy: z.boolean(),
  reason: z.string().min(1),
  summary: z.string().min(1),
  promptInjectionSignals: z.array(z.string()),
});
export type EscalationNotificationPayload = z.infer<typeof EscalationNotificationPayloadSchema>;

export interface EscalationNotificationResult {
  delivered: boolean;
  statusCode?: number;
  error?: string;
}

export interface EscalationNotifier {
  readonly format: EscalationWebhookFormat;
  isConfigured(): boolean;
  notify(report: IncidentReport, escalation: EscalationRecord | null): Promise<EscalationNotificationResult>;
}

export interface WebhookEscalationNotifierOptions {
  url: string;
  format?: EscalationWebhookFormat;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

export function buildEscalationNotificationPayload(
  report: IncidentReport,
  escalation: EscalationRecord | null,
): EscalationNotificationPayload {
  const verdict =
    report.verdict === DecisionVerdict.UNRESOLVABLE
      ? DecisionVerdict.UNRESOLVABLE
      : DecisionVerdict.ESCALATE;

  const rawReason =
    escalation?.reason ??
    report.diagnosis?.failureClass ??
    (report.shortCircuitedByPolicy ? "POLICY_BLOCKED" : "ATTENTION_REQUIRED");

  const rawSummary =
    escalation?.details ??
    (report.diagnosis
      ? `${report.diagnosis.rootCause} — ${report.diagnosis.rationale}`
      : report.policyEvaluation.summary);

  return EscalationNotificationPayloadSchema.parse({
    event: "guarded_k8s_healer.incident_attention_required",
    timestamp: new Date().toISOString(),
    incidentId: report.incidentId,
    escalationId: escalation?.escalationId ?? null,
    verdict,
    remediationMode: report.remediationMode,
    namespace: report.namespace,
    deployment: report.deployment,
    shortCircuitedByPolicy: report.shortCircuitedByPolicy,
    reason: redactSensitiveText(rawReason).redactedText,
    summary: redactSensitiveText(rawSummary).redactedText,
    promptInjectionSignals: report.promptInjectionSignals,
  });
}

export function buildSlackWebhookBody(payload: EscalationNotificationPayload): Record<string, unknown> {
  const headline = `[${payload.verdict}] ${payload.namespace}/${payload.deployment} (${payload.incidentId})`;
  const fields = [
    `*Workload:* \`${payload.namespace}/${payload.deployment}\``,
    `*Verdict:* \`${payload.verdict}\``,
    `*Reason:* \`${payload.reason}\``,
    `*Policy Gate:* ${payload.shortCircuitedByPolicy ? "Pre-LLM short-circuit" : "Post-diagnosis"}`,
  ];
  if (payload.escalationId) {
    fields.push(`*Escalation ID:* \`${payload.escalationId}\``);
  }
  if (payload.promptInjectionSignals.length > 0) {
    fields.push(`*Injection Signals:* \`${payload.promptInjectionSignals.join(", ")}\``);
  }

  return {
    text: `${headline} — ${payload.reason}`,
    blocks: [
      {
        type: "header",
        text: {
          type: "plain_text",
          text: headline.slice(0, 150),
        },
      },
      {
        type: "section",
        text: {
          type: "mrkdwn",
          text: fields.join("\n"),
        },
      },
      {
        type: "section",
        text: {
          type: "mrkdwn",
          text: `*Summary:*\n${payload.summary.slice(0, 2800)}`,
        },
      },
    ],
  };
}

/**
 * Outbound HTTP webhook notifier for ESCALATE and UNRESOLVABLE incidents.
 * Secret-redacts every text field and isolates network errors so webhook
 * failures never disrupt incident processing.
 */
export class WebhookEscalationNotifier implements EscalationNotifier {
  public readonly format: EscalationWebhookFormat;
  private readonly url: string;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;

  constructor(options: WebhookEscalationNotifierOptions) {
    const parsed = new URL(options.url);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      throw new Error(
        `ESCALATION_WEBHOOK_URL must use http:// or https:// (got '${parsed.protocol}').`,
      );
    }
    this.url = parsed.toString();
    this.format = options.format ?? EscalationWebhookFormat.GENERIC;
    this.timeoutMs = options.timeoutMs ?? 5000;
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  isConfigured(): boolean {
    return this.url.length > 0;
  }

  async notify(
    report: IncidentReport,
    escalation: EscalationRecord | null,
  ): Promise<EscalationNotificationResult> {
    const payload = buildEscalationNotificationPayload(report, escalation);
    const body =
      this.format === EscalationWebhookFormat.SLACK
        ? buildSlackWebhookBody(payload)
        : payload;

    try {
      const response = await this.fetchImpl(this.url, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "user-agent": "guarded-k8s-healer-gateway",
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(this.timeoutMs),
      });

      if (!response.ok) {
        const text = await response.text().catch(() => "");
        return {
          delivered: false,
          statusCode: response.status,
          error: `Webhook returned HTTP ${response.status}${text ? `: ${text.slice(0, 200)}` : ""}`,
        };
      }

      return { delivered: true, statusCode: response.status };
    } catch (err) {
      return {
        delivered: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }
}
