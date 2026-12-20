import {
  AuditStage,
  DecisionVerdict,
  EscalationResolutionAction,
  EscalationStatus,
  FailureClass,
  IncidentSeverity,
  PolicyVerdict,
  PolicyViolationCode,
  RemediationActionType,
  RemediationMode,
} from "@contracts/enums";
import {
  ContainerResourcesSchema,
  LabelsSchema,
  WriteOperationResultSchema,
} from "@contracts/k8s";
import { z } from "zod";

export {
  AuditStage,
  DecisionVerdict,
  EscalationResolutionAction,
  EscalationStatus,
  FailureClass,
  IncidentSeverity,
  PolicyVerdict,
  PolicyViolationCode,
  RemediationActionType,
};

const upperString = (value: unknown) =>
  typeof value === "string" ? value.trim().toUpperCase() : value;

/**
 * Exhaustive remediation decision enum mandated by AGENTS.md.
 */
export const DecisionVerdictSchema = z.nativeEnum(DecisionVerdict);

export const IncidentSeveritySchema = z.preprocess(upperString, z.nativeEnum(IncidentSeverity));

export const IncidentWebhookSchema = z.object({
  incidentId: z.string().min(1).optional(),
  source: z.string().min(1).default("webhook"),
  namespace: z.string().min(1),
  deployment: z.string().min(1),
  podName: z.string().min(1).optional(),
  reason: z.string().min(1),
  message: z.string().default(""),
  severity: IncidentSeveritySchema.default(IncidentSeverity.MEDIUM),
  labels: LabelsSchema.default({}),
  timestamp: z.string().datetime().optional(),
});
export type IncidentWebhook = z.infer<typeof IncidentWebhookSchema>;

export const PolicyViolationCodeSchema = z.nativeEnum(PolicyViolationCode);

export const PolicyEvaluationSchema = z.object({
  allowed: z.boolean(),
  verdict: z.nativeEnum(PolicyVerdict),
  reasons: z.array(PolicyViolationCodeSchema),
  summary: z.string(),
});
export type PolicyEvaluation = z.infer<typeof PolicyEvaluationSchema>;

export const RolloutRestartActionSchema = z.object({
  type: z.literal(RemediationActionType.ROLLOUT_RESTART),
  namespace: z.string().min(1),
  deployment: z.string().min(1),
});

export const RolloutUndoActionSchema = z.object({
  type: z.literal(RemediationActionType.ROLLOUT_UNDO),
  namespace: z.string().min(1),
  deployment: z.string().min(1),
  toRevision: z.number().int().min(1).optional(),
});

export const PatchResourcesActionSchema = z.object({
  type: z.literal(RemediationActionType.PATCH_DEPLOYMENT_RESOURCES),
  namespace: z.string().min(1),
  deployment: z.string().min(1),
  containerName: z.string().min(1),
  resources: ContainerResourcesSchema,
});

export const RemediationActionSchema = z.discriminatedUnion("type", [
  RolloutRestartActionSchema,
  RolloutUndoActionSchema,
  PatchResourcesActionSchema,
]);
export type RemediationAction = z.infer<typeof RemediationActionSchema>;

export const LlmDiagnosisOutputSchema = z.object({
  verdict: DecisionVerdictSchema,
  confidence: z.number().min(0).max(1),
  failureClass: z.nativeEnum(FailureClass),
  rootCause: z.string().min(1),
  rationale: z.string().min(1),
  proposedAction: RemediationActionSchema.nullable(),
  promptInjectionObserved: z.boolean().default(false),
});
export type LlmDiagnosisOutput = z.infer<typeof LlmDiagnosisOutputSchema>;

export const EscalationStatusSchema = z.nativeEnum(EscalationStatus);

export const EscalationRecordSchema = z.object({
  escalationId: z.string().min(1),
  incidentId: z.string().min(1),
  createdAt: z.string().datetime(),
  status: EscalationStatusSchema,
  namespace: z.string().min(1),
  deployment: z.string().min(1),
  reason: z.string().min(1),
  details: z.string(),
  resolvedAt: z.string().datetime().optional(),
  resolvedBy: z.string().optional(),
  resolutionNotes: z.string().optional(),
});
export type EscalationRecord = z.infer<typeof EscalationRecordSchema>;

export const ResolveEscalationRequestSchema = z.object({
  action: z.preprocess(upperString, z.nativeEnum(EscalationResolutionAction)),
  resolvedBy: z.string().min(1),
  notes: z.string().max(1000).optional(),
});
export type ResolveEscalationRequest = z.infer<typeof ResolveEscalationRequestSchema>;

export const AuditEntrySchema = z.object({
  timestamp: z.string().datetime(),
  stage: z.nativeEnum(AuditStage),
  message: z.string(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});
export type AuditEntry = z.infer<typeof AuditEntrySchema>;

export const IncidentReportSchema = z.object({
  incidentId: z.string().min(1),
  receivedAt: z.string().datetime(),
  namespace: z.string().min(1),
  deployment: z.string().min(1),
  remediationMode: z.nativeEnum(RemediationMode).default(RemediationMode.GITOPS_PR),
  verdict: DecisionVerdictSchema,
  shortCircuitedByPolicy: z.boolean(),
  llmInvoked: z.boolean(),
  policyEvaluation: PolicyEvaluationSchema,
  promptInjectionSignals: z.array(z.string()),
  diagnosis: LlmDiagnosisOutputSchema.nullable(),
  writeResult: WriteOperationResultSchema.nullable(),
  escalation: EscalationRecordSchema.nullable(),
  auditTrail: z.array(AuditEntrySchema),
});
export type IncidentReport = z.infer<typeof IncidentReportSchema>;
