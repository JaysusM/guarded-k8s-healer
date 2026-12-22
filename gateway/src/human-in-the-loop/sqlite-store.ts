import { Database } from "bun:sqlite";
import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { EscalationResolutionAction, EscalationStatus } from "@contracts/enums";
import {
  type EscalationRecord,
  EscalationRecordSchema,
  type IncidentReport,
  IncidentReportSchema,
  type ResolveEscalationRequest,
} from "@contracts/incident";
import type { CreateEscalationInput, IncidentStore } from "@human-in-the-loop/escalation-store";

interface IncidentRow {
  report_json: string;
}

interface EscalationRow {
  record_json: string;
}

/**
 * Opt-in SQLite-backed incident and escalation store using Bun's built-in `bun:sqlite`.
 * Preserves history across gateway pod restarts while keeping the container root filesystem
 * read-only (only the mounted SQLite directory needs write access).
 */
export class SqliteIncidentAndEscalationStore implements IncidentStore {
  public readonly storageKind = "sqlite" as const;
  public readonly dbPath: string;
  private readonly maxIncidents: number;
  private readonly db: Database;

  constructor(dbPath: string, maxIncidents = 500) {
    const trimmed = dbPath.trim();
    if (!trimmed) {
      throw new Error("SQLITE_DB_PATH must be a non-empty file path or ':memory:'.");
    }
    this.dbPath = trimmed;
    this.maxIncidents = Math.max(1, Math.floor(maxIncidents));

    if (trimmed !== ":memory:") {
      mkdirSync(dirname(trimmed), { recursive: true });
    }

    this.db = new Database(trimmed, { create: true });
    this.db.exec("PRAGMA journal_mode = WAL;");
    this.db.exec("PRAGMA synchronous = NORMAL;");
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS incidents (
        seq INTEGER PRIMARY KEY AUTOINCREMENT,
        incident_id TEXT NOT NULL UNIQUE,
        received_at TEXT NOT NULL,
        namespace TEXT NOT NULL,
        deployment TEXT NOT NULL,
        verdict TEXT NOT NULL,
        report_json TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_incidents_received_at ON incidents (received_at);
      CREATE INDEX IF NOT EXISTS idx_incidents_target ON incidents (namespace, deployment);

      CREATE TABLE IF NOT EXISTS escalations (
        seq INTEGER PRIMARY KEY AUTOINCREMENT,
        escalation_id TEXT NOT NULL UNIQUE,
        incident_id TEXT NOT NULL,
        created_at TEXT NOT NULL,
        status TEXT NOT NULL,
        record_json TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_escalations_status ON escalations (status);
      CREATE INDEX IF NOT EXISTS idx_escalations_incident ON escalations (incident_id);
    `);
  }

  recordIncident(report: IncidentReport): IncidentReport {
    const validated = IncidentReportSchema.parse(report);
    const stmt = this.db.prepare(`
      INSERT INTO incidents (incident_id, received_at, namespace, deployment, verdict, report_json)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(incident_id) DO UPDATE SET
        received_at = excluded.received_at,
        namespace = excluded.namespace,
        deployment = excluded.deployment,
        verdict = excluded.verdict,
        report_json = excluded.report_json
    `);
    stmt.run(
      validated.incidentId,
      validated.receivedAt,
      validated.namespace,
      validated.deployment,
      validated.verdict,
      JSON.stringify(validated),
    );
    this.db
      .prepare(
        `DELETE FROM incidents
         WHERE seq NOT IN (
           SELECT seq FROM incidents ORDER BY seq DESC LIMIT ?
         )`,
      )
      .run(this.maxIncidents);
    return validated;
  }

  getIncident(incidentId: string): IncidentReport | null {
    const row = this.db
      .query<IncidentRow, [string]>("SELECT report_json FROM incidents WHERE incident_id = ?")
      .get(incidentId);
    if (!row) return null;
    return IncidentReportSchema.parse(JSON.parse(row.report_json));
  }

  listIncidents(limit?: number): IncidentReport[] {
    const rows =
      limit !== undefined && limit > 0
        ? this.db
            .query<IncidentRow, [number]>(
              `SELECT report_json FROM (
                 SELECT seq, report_json FROM incidents ORDER BY seq DESC LIMIT ?
               ) ORDER BY seq ASC`,
            )
            .all(limit)
        : this.db
            .query<IncidentRow, []>("SELECT report_json FROM incidents ORDER BY seq ASC")
            .all();
    return rows.map((row) => IncidentReportSchema.parse(JSON.parse(row.report_json)));
  }

  createEscalation(params: CreateEscalationInput): EscalationRecord {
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

    const stmt = this.db.prepare(`
      INSERT INTO escalations (escalation_id, incident_id, created_at, status, record_json)
      VALUES (?, ?, ?, ?, ?)
    `);
    stmt.run(
      record.escalationId,
      record.incidentId,
      record.createdAt,
      record.status,
      JSON.stringify(record),
    );
    return record;
  }

  getEscalation(escalationId: string): EscalationRecord | null {
    const row = this.db
      .query<EscalationRow, [string]>(
        "SELECT record_json FROM escalations WHERE escalation_id = ?",
      )
      .get(escalationId);
    if (!row) return null;
    return EscalationRecordSchema.parse(JSON.parse(row.record_json));
  }

  listEscalations(status?: EscalationRecord["status"]): EscalationRecord[] {
    const rows = status
      ? this.db
          .query<EscalationRow, [string]>(
            "SELECT record_json FROM escalations WHERE status = ? ORDER BY seq ASC",
          )
          .all(status)
      : this.db
          .query<EscalationRow, []>("SELECT record_json FROM escalations ORDER BY seq ASC")
          .all();
    return rows.map((row) => EscalationRecordSchema.parse(JSON.parse(row.record_json)));
  }

  resolveEscalation(
    escalationId: string,
    request: ResolveEscalationRequest,
  ): EscalationRecord | null {
    const existing = this.getEscalation(escalationId);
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

    const stmt = this.db.prepare(`
      UPDATE escalations
      SET status = ?, record_json = ?
      WHERE escalation_id = ?
    `);
    stmt.run(updated.status, JSON.stringify(updated), escalationId);
    return updated;
  }

  close(): void {
    this.db.close();
  }
}
