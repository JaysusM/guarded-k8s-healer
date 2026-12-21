import { randomUUID } from "node:crypto";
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
import type { IncidentAndEscalationStore } from "@human-in-the-loop/escalation-store";
import type { K8sReadClient } from "@k8s/k8s-client";
import type { GuardedMcpToolkit } from "@mcp/mcp-toolkit";
import type { DiagnosticBundle } from "@mcp/mcp-toolkit.types";
import { createScopedReadOnlyTools } from "@mcp/scoped-read-tools";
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
  private readonly store: IncidentAndEscalationStore;
  private readonly policyConfig: PolicyConfig;
  private readonly remediationMode: RemediationMode;
  private readonly minConfidenceForAutoHeal: number;
  private readonly agenticMcpInvestigation: boolean;

  constructor(options: IncidentOrchestratorOptions) {
    this.k8sRead = options.k8sRead;
    this.mcpToolkit = options.mcpToolkit;
    this.diagnoser = options.diagnoser;
    this.store = options.store;
    this.policyConfig = options.policyConfig;
    this.remediationMode = options.remediationMode ?? RemediationMode.GITOPS_PR;
    this.minConfidenceForAutoHeal = options.minConfidenceForAutoHeal ?? 0.75;
    this.agenticMcpInvestigation = options.agenticMcpInvestigation ?? true;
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

      return this.store.recordIncident(
        IncidentReportSchema.parse({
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
        }),
      );
    }

    // -------------------------------------------------------------------------
    // STAGE 2 & 3: Read-Only MCP Inspection + Sanitization + Structured Diagnosis
    // -------------------------------------------------------------------------
    const sanitizedMessage = sanitizeUntrustedText(incident.message, {
      maxBytes: 2048,
      maxLines: 20,
    });
    const sanitizedIncident = {
      ...incident,
      message: sanitizedMessage.sanitizedText,
    };

    let bundle: DiagnosticBundle;
    let rawDiagnosis: LlmDiagnosisOutput;
    let allInjectionSignals: string[];
    let allRedactedSecrets: string[];

    if (this.agenticMcpInvestigation && this.diagnoser.supportsAgenticMcp) {
      // Agentic Read-Only MCP mode: LLM dynamically chooses which Read-Only MCP tools to invoke
      const agenticTools = createScopedReadOnlyTools(this.mcpToolkit.readClient, {
        namespace: incident.namespace,
        deployment: incident.deployment,
        preferredPodName: incident.podName,
      });

      const emptySeedBundle: DiagnosticBundle = {
        namespace: incident.namespace,
        deployment: incident.deployment,
        pods: [],
        events: [],
        deploymentSpec: deploySpec,
        replicaSetHistory: [],
        logs: [],
        allInjectionSignals: [...sanitizedMessage.injectionSignals],
        allRedactedSecrets: [...sanitizedMessage.redactedSecrets],
      };

      rawDiagnosis = await this.diagnoser.diagnose({
        incident: sanitizedIncident,
        bundle: emptySeedBundle,
        agenticTools,
      });

      const snapshot = agenticTools.getSnapshot();
      for (const step of snapshot.toolTrace) {
        audit(AuditStage.READ_ONLY_MCP, `Agent called MCP '${step.toolName}': ${step.summary}`, {
          toolName: step.toolName,
          mode: "agentic",
        });
      }
      if (snapshot.toolTrace.length === 0) {
        audit(
          AuditStage.READ_ONLY_MCP,
          "Agentic diagnosis completed without invoking additional Read-Only MCP tools",
          { mode: "agentic" },
        );
      }

      allInjectionSignals = Array.from(
        new Set([...snapshot.allInjectionSignals, ...sanitizedMessage.injectionSignals]),
      );
      allRedactedSecrets = Array.from(
        new Set([...snapshot.allRedactedSecrets, ...sanitizedMessage.redactedSecrets]),
      );

      bundle = {
        namespace: incident.namespace,
        deployment: incident.deployment,
        pods: snapshot.pods,
        events: [],
        deploymentSpec: snapshot.deploymentSpec ?? deploySpec,
        replicaSetHistory: snapshot.replicaSetHistory,
        logs: [],
        allInjectionSignals,
        allRedactedSecrets,
      };
    } else {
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

      allInjectionSignals = Array.from(
        new Set([...collectedBundle.allInjectionSignals, ...sanitizedMessage.injectionSignals]),
      );
      allRedactedSecrets = Array.from(
        new Set([...(collectedBundle.allRedactedSecrets ?? []), ...sanitizedMessage.redactedSecrets]),
      );
      bundle =
        allInjectionSignals.length === collectedBundle.allInjectionSignals.length &&
        allRedactedSecrets.length === (collectedBundle.allRedactedSecrets?.length ?? 0)
          ? collectedBundle
          : { ...collectedBundle, allInjectionSignals, allRedactedSecrets };

      rawDiagnosis = await this.diagnoser.diagnose({
        incident: sanitizedIncident,
        bundle,
      });
    }

    if (allInjectionSignals.length > 0) {
      audit(
        AuditStage.SANITIZE,
        `Detected untrusted prompt-injection signals in telemetry: ${allInjectionSignals.join(", ")}`,
        { signals: allInjectionSignals },
      );
    }

    if (allRedactedSecrets.length > 0) {
      audit(
        AuditStage.SANITIZE,
        `Redacted sensitive data categories before LLM diagnosis: ${allRedactedSecrets.join(", ")}`,
        { redactedCategories: allRedactedSecrets },
      );
    }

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

    return this.store.recordIncident(
      IncidentReportSchema.parse({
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
      }),
    );
  }
}
