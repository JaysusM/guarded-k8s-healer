import { randomUUID } from "node:crypto";
import { EscalationResolutionAction, EscalationStatus } from "@contracts/enums";
import {
  type EscalationRecord,
  EscalationRecordSchema,
  type IncidentReport,
  IncidentReportSchema,
  type ResolveEscalationRequest,
} from "@contracts/incident";

export interface CreateEscalationInput {
  incidentId: string;
  namespace: string;
  deployment: string;
  reason: string;
  details: string;
}

export interface IncidentStore {
  readonly storageKind: "memory" | "sqlite";
  recordIncident(report: IncidentReport): IncidentReport;
  getIncident(incidentId: string): IncidentReport | null;
  listIncidents(limit?: number): IncidentReport[];
  createEscalation(params: CreateEscalationInput): EscalationRecord;
  getEscalation(escalationId: string): EscalationRecord | null;
  listEscalations(status?: EscalationRecord["status"]): EscalationRecord[];
  resolveEscalation(
    escalationId: string,
    request: ResolveEscalationRequest,
  ): EscalationRecord | null;
  close?(): void;
}

export class IncidentAndEscalationStore implements IncidentStore {
  public readonly storageKind = "memory" as const;
  private readonly maxIncidents: number;
  private readonly incidents = new Map<string, IncidentReport>();
  private readonly escalations = new Map<string, EscalationRecord>();

  constructor(maxIncidents = 500) {
    this.maxIncidents = Math.max(1, Math.floor(maxIncidents));
  }

  recordIncident(report: IncidentReport): IncidentReport {
    const validated = IncidentReportSchema.parse(report);
    this.incidents.set(validated.incidentId, validated);
    while (this.incidents.size > this.maxIncidents) {
      const oldestKey = this.incidents.keys().next().value;
      if (oldestKey === undefined) break;
      this.incidents.delete(oldestKey);
    }
    return validated;
  }

  getIncident(incidentId: string): IncidentReport | null {
    return this.incidents.get(incidentId) ?? null;
  }

  listIncidents(limit?: number): IncidentReport[] {
    const all = [...this.incidents.values()];
    if (limit !== undefined && limit > 0) {
      return all.slice(-limit);
    }
    return all;
  }

  createEscalation(params: {
    incidentId: string;
    namespace: string;
    deployment: string;
    reason: string;
    details: string;
  }): EscalationRecord {
    const record = EscalationRecordSchema.parse({
      escalationId: `esc_${randomUUID().slice(0, 8)}`,
      incidentId: params.incidentId,
      createdAt: new Date().toISOString(),
      status: EscalationStatus.PENDING,
      namespace: params.namespace,
      deployment: params.deployment,
      reason: params.reason,
      details: params.details,
    });
    this.escalations.set(record.escalationId, record);
    return record;
  }

  getEscalation(escalationId: string): EscalationRecord | null {
    return this.escalations.get(escalationId) ?? null;
  }

  listEscalations(status?: EscalationRecord["status"]): EscalationRecord[] {
    const all = [...this.escalations.values()];
    return status ? all.filter((e) => e.status === status) : all;
  }

  resolveEscalation(
    escalationId: string,
    request: ResolveEscalationRequest,
  ): EscalationRecord | null {
    const existing = this.escalations.get(escalationId);
    if (!existing) return null;

    const updated = EscalationRecordSchema.parse({
      ...existing,
      status:
        request.action === EscalationResolutionAction.APPROVE_MANUAL
          ? EscalationStatus.APPROVED_MANUAL
          : EscalationStatus.DISMISSED,
      resolvedAt: new Date().toISOString(),
      resolvedBy: request.resolvedBy,
      resolutionNotes: request.notes,
    });
    this.escalations.set(escalationId, updated);
    return updated;
  }
}
