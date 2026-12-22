import { randomUUID } from "node:crypto";
import type { GatewayMetrics } from "@/observability/metrics";
import {
  AuditStage,
  DecisionVerdict,
  RemediationActionType,
  RemediationMode,
} from "@contracts/enums";
import {
  type AuditEntry,
  type EscalationRecord,
  type IncidentReport,
  IncidentReportSchema,
  IncidentWebhookSchema,
  type LlmDiagnosisOutput,
} from "@contracts/incident";
import type { WriteOperationResult } from "@contracts/k8s";
import type { Diagnoser } from "@diagnosis/llm-diagnoser.types";
import type { EscalationNotifier } from "@human-in-the-loop/escalation-notifier";
import type { IncidentStore } from "@human-in-the-loop/escalation-store";
import type { K8sReadClient } from "@k8s/k8s-client";
import type { GuardedMcpToolkit } from "@mcp/mcp-toolkit";
import type { IncidentOrchestratorOptions } from "@orchestrator/incident-orchestrator.types";
import { evaluateWorkloadPolicy, verifyActionScope } from "@policy/policy-engine";
import type { PolicyConfig } from "@policy/policy-engine.types";
import { redactSensitiveText } from "@security/secret-redactor";
import { sanitizeUntrustedText } from "@security/telemetry-sanitizer";

export type { IncidentOrchestratorOptions };

export class IncidentOrchestrator {
  private readonly k8sRead: K8sReadClient;
  private readonly mcpToolkit: GuardedMcpToolkit;
  private readonly diagnoser: Diagnoser;
  private readonly store: IncidentStore;
  private readonly policyConfig: PolicyConfig;
  private readonly remediationMode: RemediationMode;
  private readonly minConfidenceForAutoHeal: number;
  private readonly escalationNotifier?: EscalationNotifier;
  private readonly metrics?: GatewayMetrics;

  constructor(options: IncidentOrchestratorOptions) {
    this.k8sRead = options.k8sRead;
    this.mcpToolkit = options.mcpToolkit;
    this.diagnoser = options.diagnoser;
    this.store = options.store;
    this.policyConfig = options.policyConfig;
    this.remediationMode = options.remediationMode ?? RemediationMode.GITOPS_PR;
    this.minConfidenceForAutoHeal = options.minConfidenceForAutoHeal ?? 0.75;
    this.escalationNotifier = options.escalationNotifier;
    this.metrics = options.metrics;
  }

  private async notifyIfConfigured(
    report: IncidentReport,
    escalation: EscalationRecord | null,
    audit: (stage: AuditEntry["stage"], message: string, metadata?: Record<string, unknown>) => void,
  ): Promise<void> {
    if (!this.escalationNotifier?.isConfigured()) return;
    if (
      report.verdict !== DecisionVerdict.ESCALATE &&
      report.verdict !== DecisionVerdict.UNRESOLVABLE
    ) {
      return;
    }

    const result = await this.escalationNotifier.notify(report, escalation);
    this.metrics?.recordWebhookDelivery(result.delivered);
    if (result.delivered) {
      audit(
        AuditStage.HITL_ESCALATION,
        `Delivered outbound ${this.escalationNotifier.format} webhook notification (HTTP ${result.statusCode ?? 200}).`,
        {
          webhookFormat: this.escalationNotifier.format,
          statusCode: result.statusCode,
        },
      );
    } else {
      audit(
        AuditStage.HITL_ESCALATION,
        `Outbound ${this.escalationNotifier.format} webhook notification failed: ${result.error ?? "unknown error"}`,
        {
          webhookFormat: this.escalationNotifier.format,
          statusCode: result.statusCode,
          error: result.error,
        },
      );
    }
  }

  async handleIncident(rawInput: unknown): Promise<IncidentReport> {
    const incident = IncidentWebhookSchema.parse(rawInput);
    const incidentId = incident.incidentId ?? `inc_${randomUUID().slice(0, 8)}`;
    const receivedAt = incident.timestamp ?? new Date().toISOString();
    const auditTrail: AuditEntry[] = [];

    const audit = (
      stage: AuditEntry["stage"],
      message: string,
      metadata?: Record<string, unknown>,
    ) => {
      auditTrail.push({
        timestamp: new Date().toISOString(),
        stage,
        message,
        metadata,
      });
    };

    audit(
      AuditStage.INGEST,
      `Accepted validated incident for ${incident.namespace}/${incident.deployment}`,
      {
        source: incident.source,
        reason: incident.reason,
        severity: incident.severity,
      },
    );

    // -------------------------------------------------------------------------
    // STAGE 1: Deterministic Pre-LLM Policy Gate (MUST run before any LLM call)
    // -------------------------------------------------------------------------
    const [nsSummary, deploySpec] = await Promise.all([
      this.k8sRead.getNamespace(incident.namespace),
      this.k8sRead.getDeploymentSpec(incident.namespace, incident.deployment),
    ]);

    const policyEvaluation = evaluateWorkloadPolicy(
      {
        namespace: incident.namespace,
        deployment: incident.deployment,
        namespaceLabels: nsSummary?.labels,
        workloadLabels: deploySpec?.labels,
        podLabels: deploySpec?.podLabels,
        incidentLabels: incident.labels,
      },
      this.policyConfig,
    );

    audit(AuditStage.PRE_LLM_POLICY, policyEvaluation.summary, {
      allowed: policyEvaluation.allowed,
      reasons: policyEvaluation.reasons,
    });

    if (!policyEvaluation.allowed) {
      const escalation = this.store.createEscalation({
        incidentId,
        namespace: incident.namespace,
        deployment: incident.deployment,
        reason: policyEvaluation.reasons.join(", "),
        details: policyEvaluation.summary,
      });

      audit(
        AuditStage.HITL_ESCALATION,
        `Short-circuited directly to HITL escalation ${escalation.escalationId}; LLM was not invoked.`,
      );

      const shortCircuitReport = IncidentReportSchema.parse({
        incidentId,
        receivedAt,
        namespace: incident.namespace,
        deployment: incident.deployment,
        remediationMode: this.remediationMode,
        verdict: DecisionVerdict.ESCALATE,
        shortCircuitedByPolicy: true,
        llmInvoked: false,
        policyEvaluation,
        promptInjectionSignals: [],
        diagnosis: null,
        writeResult: null,
        escalation,
        auditTrail,
      });

      await this.notifyIfConfigured(shortCircuitReport, escalation, audit);
      this.metrics?.recordPolicyShortCircuit();
      this.metrics?.recordIncident(DecisionVerdict.ESCALATE);
      return this.store.recordIncident(
        IncidentReportSchema.parse({ ...shortCircuitReport, auditTrail }),
      );
    }

    // -------------------------------------------------------------------------
    // STAGE 2: Read-Only MCP Inspection + Untrusted Telemetry Sanitization
    // -------------------------------------------------------------------------
    const collectedBundle = await this.mcpToolkit.collectDiagnostics(
      incident.namespace,
      incident.deployment,
      incident.podName,
    );

    audit(AuditStage.READ_ONLY_MCP, `Collected read-only diagnostics via MCP`, {
      podCount: collectedBundle.pods.length,
      eventCount: collectedBundle.events.length,
      logEntries: collectedBundle.logs.length,
      replicaSets: collectedBundle.replicaSetHistory.length,
    });

    const sanitizedMessage = sanitizeUntrustedText(incident.message, {
      maxBytes: 2048,
      maxLines: 20,
    });
    const sanitizedIncident = {
      ...incident,
      message: sanitizedMessage.sanitizedText,
    };

    const allInjectionSignals = Array.from(
      new Set([...collectedBundle.allInjectionSignals, ...sanitizedMessage.injectionSignals]),
    );
    const allRedactedSecrets = Array.from(
      new Set([...(collectedBundle.allRedactedSecrets ?? []), ...sanitizedMessage.redactedSecrets]),
    );
    const bundle =
      allInjectionSignals.length === collectedBundle.allInjectionSignals.length &&
      allRedactedSecrets.length === (collectedBundle.allRedactedSecrets?.length ?? 0)
        ? collectedBundle
        : { ...collectedBundle, allInjectionSignals, allRedactedSecrets };

    if (allInjectionSignals.length > 0) {
      this.metrics?.recordPromptInjection();
      audit(
        AuditStage.SANITIZE,
        `Detected untrusted prompt-injection signals in telemetry: ${allInjectionSignals.join(", ")}`,
        { signals: allInjectionSignals },
      );
    }

    if (allRedactedSecrets.length > 0) {
      this.metrics?.recordSecretsRedacted(allRedactedSecrets.length);
      audit(
        AuditStage.SANITIZE,
        `Redacted sensitive data categories before LLM diagnosis: ${allRedactedSecrets.join(", ")}`,
        { redactedCategories: allRedactedSecrets },
      );
    }

    // -------------------------------------------------------------------------
    // STAGE 3: Structured LLM Diagnosis (Zod-validated output + egress redaction)
    // -------------------------------------------------------------------------
    const rawDiagnosis: LlmDiagnosisOutput = await this.diagnoser.diagnose({
      incident: sanitizedIncident,
      bundle,
    });

    const redactedRootCause = redactSensitiveText(rawDiagnosis.rootCause);
    const redactedRationale = redactSensitiveText(rawDiagnosis.rationale);
    const egressRedactedCategories = Array.from(
      new Set([
        ...redactedRootCause.redactedCategories,
        ...redactedRationale.redactedCategories,
      ]),
    );
    const diagnosis: LlmDiagnosisOutput =
      egressRedactedCategories.length === 0
        ? rawDiagnosis
        : {
            ...rawDiagnosis,
            rootCause: redactedRootCause.redactedText,
            rationale: redactedRationale.redactedText,
          };

    if (egressRedactedCategories.length > 0) {
      this.metrics?.recordSecretsRedacted(egressRedactedCategories.length);
      audit(
        AuditStage.SANITIZE,
        `Redacted sensitive data categories from LLM diagnosis egress: ${egressRedactedCategories.join(", ")}`,
        { redactedCategories: egressRedactedCategories },
      );
    }

    audit(
      AuditStage.LLM_DIAGNOSIS,
      `Diagnoser (${this.diagnoser.providerName}) returned ${diagnosis.verdict}`,
      {
        failureClass: diagnosis.failureClass,
        confidence: diagnosis.confidence,
        promptInjectionObserved: diagnosis.promptInjectionObserved,
      },
    );

    // -------------------------------------------------------------------------
    // STAGE 4: Post-LLM Deterministic Guardrails (Confidence + Scope Lock)
    // -------------------------------------------------------------------------
    let finalVerdict: DecisionVerdict = diagnosis.verdict;
    let writeResult: WriteOperationResult | null = null;
    let escalation: EscalationRecord | null = null;

    if (finalVerdict === DecisionVerdict.AUTO_HEAL) {
      if (!diagnosis.proposedAction) {
        finalVerdict = DecisionVerdict.UNRESOLVABLE;
        audit(
          AuditStage.POST_LLM_GUARD,
          "LLM returned AUTO_HEAL without a proposedAction; downgraded to UNRESOLVABLE.",
        );
      } else if (diagnosis.confidence < this.minConfidenceForAutoHeal) {
        finalVerdict = DecisionVerdict.ESCALATE;
        audit(
          AuditStage.POST_LLM_GUARD,
          `Confidence ${diagnosis.confidence} is below threshold ${this.minConfidenceForAutoHeal}; downgraded to ESCALATE.`,
        );
      } else {
        const scopeCheck = verifyActionScope(diagnosis.proposedAction, {
          namespace: incident.namespace,
          deployment: incident.deployment,
        });
        if (!scopeCheck.valid) {
          finalVerdict = DecisionVerdict.ESCALATE;
          audit(AuditStage.POST_LLM_GUARD, `SCOPE_MISMATCH_BLOCKED: ${scopeCheck.reason}`);
        }
      }
    }

    // -------------------------------------------------------------------------
    // STAGE 5: Guarded-Write MCP Execution (gitops_pr OR live_cluster — never hybrid)
    // -------------------------------------------------------------------------
    if (finalVerdict === DecisionVerdict.AUTO_HEAL && diagnosis.proposedAction) {
      if (this.remediationMode === RemediationMode.GITOPS_PR) {
        const action = diagnosis.proposedAction;
        const defaultContainer = bundle.deploymentSpec?.containers[0]?.name;

        if (action.type === RemediationActionType.PATCH_DEPLOYMENT_RESOURCES) {
          writeResult = await this.mcpToolkit.executeTerraformPr({
            incidentId,
            namespace: action.namespace,
            deployment: action.deployment,
            containerName: action.containerName,
            failureClass: diagnosis.failureClass,
            rootCause: diagnosis.rootCause,
            rationale: diagnosis.rationale,
            confidence: diagnosis.confidence,
            resources: action.resources,
          });
        } else if (action.type === RemediationActionType.ROLLOUT_UNDO) {
          const replicaSetHistory =
            bundle.replicaSetHistory.length > 0
              ? bundle.replicaSetHistory
              : await this.k8sRead.getReplicaSetHistory(action.namespace, action.deployment);
          const targetRev =
            action.toRevision !== undefined
              ? replicaSetHistory.find((rs) => rs.revision === action.toRevision)
              : [...replicaSetHistory]
                  .sort((a, b) => a.revision - b.revision)
                  .slice(-2, -1)[0];
          const targetImage = targetRev?.images[0];

          if (!defaultContainer || !targetImage) {
            finalVerdict = DecisionVerdict.ESCALATE;
            audit(
              AuditStage.POST_LLM_GUARD,
              "Cannot map rollout_undo to a deterministic Terraform image PR (missing prior image or container spec); escalating to HITL.",
            );
          } else {
            writeResult = await this.mcpToolkit.executeTerraformPr({
              incidentId,
              namespace: action.namespace,
              deployment: action.deployment,
              containerName: defaultContainer,
              failureClass: diagnosis.failureClass,
              rootCause: diagnosis.rootCause,
              rationale: diagnosis.rationale,
              confidence: diagnosis.confidence,
              image: targetImage,
            });
          }
        } else {
          finalVerdict = DecisionVerdict.ESCALATE;
          audit(
            AuditStage.POST_LLM_GUARD,
            `Action '${action.type}' has no declarative Terraform representation in REMEDIATION_MODE=${RemediationMode.GITOPS_PR}; escalating to HITL.`,
          );
        }
      } else {
        writeResult = await this.mcpToolkit.executeGuardedWrite(diagnosis.proposedAction);
      }

      if (writeResult) {
        this.metrics?.recordRemediationResult(writeResult.code);
        audit(
          AuditStage.GUARDED_WRITE_MCP,
          `Guarded write MCP returned ${writeResult.code}: ${writeResult.message}`,
          {
            ok: writeResult.ok,
            action: writeResult.action,
            policyVerified: writeResult.policyVerified,
            remediationMode: this.remediationMode,
            prUrl: writeResult.pr?.prUrl,
          },
        );

        if (!writeResult.ok) {
          finalVerdict = DecisionVerdict.ESCALATE;
        }
      }
    }

    if (finalVerdict === DecisionVerdict.ESCALATE) {
      const escalationReason = writeResult && !writeResult.ok
        ? `GUARDED_WRITE_${writeResult.code}`
        : diagnosis.failureClass;
      const escalationDetails = writeResult && !writeResult.ok
        ? writeResult.message
        : `${diagnosis.rootCause} — ${diagnosis.rationale}`;

      escalation = this.store.createEscalation({
        incidentId,
        namespace: incident.namespace,
        deployment: incident.deployment,
        reason: escalationReason,
        details: escalationDetails,
      });

      audit(AuditStage.HITL_ESCALATION, `Created HITL escalation ${escalation.escalationId}`);
    }

    const report = IncidentReportSchema.parse({
      incidentId,
      receivedAt,
      namespace: incident.namespace,
      deployment: incident.deployment,
      remediationMode: this.remediationMode,
      verdict: finalVerdict,
      shortCircuitedByPolicy: false,
      llmInvoked: true,
      policyEvaluation,
      promptInjectionSignals: allInjectionSignals,
      diagnosis,
      writeResult,
      escalation,
      auditTrail,
    });

    await this.notifyIfConfigured(report, escalation, audit);
    this.metrics?.recordIncident(finalVerdict);
    return this.store.recordIncident(IncidentReportSchema.parse({ ...report, auditTrail }));
  }
}
