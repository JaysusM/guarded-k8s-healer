import type { DecisionVerdict, WriteOperationCode } from "@contracts/enums";

function escapeLabelValue(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "\\n");
}

/**
 * Zero-dependency Prometheus text-format metrics registry for the Guarded SRE Gateway.
 */
export class GatewayMetrics {
  private readonly incidentsByVerdict = new Map<string, number>();
  private readonly remediationResultsByCode = new Map<string, number>();
  private readonly webhooksByStatus = new Map<"delivered" | "failed", number>();
  private policyShortCircuits = 0;
  private promptInjections = 0;
  private secretsRedacted = 0;

  recordIncident(verdict: DecisionVerdict): void {
    this.incidentsByVerdict.set(verdict, (this.incidentsByVerdict.get(verdict) ?? 0) + 1);
  }

  recordPolicyShortCircuit(): void {
    this.policyShortCircuits += 1;
  }

  recordPromptInjection(): void {
    this.promptInjections += 1;
  }

  recordSecretsRedacted(categoryCount = 1): void {
    this.secretsRedacted += categoryCount;
  }

  recordRemediationResult(code: WriteOperationCode): void {
    this.remediationResultsByCode.set(code, (this.remediationResultsByCode.get(code) ?? 0) + 1);
  }

  recordWebhookDelivery(delivered: boolean): void {
    const status = delivered ? "delivered" : "failed";
    this.webhooksByStatus.set(status, (this.webhooksByStatus.get(status) ?? 0) + 1);
  }

  renderPrometheus(): string {
    const lines: string[] = [
      "# HELP guarded_healer_incidents_total Total incidents processed by decision verdict.",
      "# TYPE guarded_healer_incidents_total counter",
    ];
    for (const verdict of ["AUTO_HEAL", "ESCALATE", "UNRESOLVABLE"]) {
      const count = this.incidentsByVerdict.get(verdict) ?? 0;
      lines.push(`guarded_healer_incidents_total{verdict="${escapeLabelValue(verdict)}"} ${count}`);
    }

    lines.push(
      "# HELP guarded_healer_policy_short_circuits_total Total incidents short-circuited pre-LLM by deterministic policy.",
      "# TYPE guarded_healer_policy_short_circuits_total counter",
      `guarded_healer_policy_short_circuits_total ${this.policyShortCircuits}`,
      "# HELP guarded_healer_prompt_injections_total Total incidents where untrusted prompt-injection signals were detected.",
      "# TYPE guarded_healer_prompt_injections_total counter",
      `guarded_healer_prompt_injections_total ${this.promptInjections}`,
      "# HELP guarded_healer_secrets_redacted_total Total secret/PII category redactions applied across ingress and egress.",
      "# TYPE guarded_healer_secrets_redacted_total counter",
      `guarded_healer_secrets_redacted_total ${this.secretsRedacted}`,
      "# HELP guarded_healer_remediation_results_total Total Guarded-Write MCP results by operation code.",
      "# TYPE guarded_healer_remediation_results_total counter",
    );
    for (const [code, count] of [...this.remediationResultsByCode.entries()].sort()) {
      lines.push(
        `guarded_healer_remediation_results_total{code="${escapeLabelValue(code)}"} ${count}`,
      );
    }

    lines.push(
      "# HELP guarded_healer_escalation_webhooks_total Total outbound HITL escalation webhook deliveries by status.",
      "# TYPE guarded_healer_escalation_webhooks_total counter",
      `guarded_healer_escalation_webhooks_total{status="delivered"} ${this.webhooksByStatus.get("delivered") ?? 0}`,
      `guarded_healer_escalation_webhooks_total{status="failed"} ${this.webhooksByStatus.get("failed") ?? 0}`,
    );

    return `${lines.join("\n")}\n`;
  }
}
