import type { IncidentWebhook, LlmDiagnosisOutput } from "@contracts/incident";
import type { DiagnosticBundle } from "@mcp/mcp-toolkit.types";

export interface DiagnosisInput {
  incident: IncidentWebhook;
  bundle: DiagnosticBundle;
}

export interface TokenUsage {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
}

export interface Diagnoser {
  readonly providerName: string;
  diagnose(input: DiagnosisInput): Promise<LlmDiagnosisOutput>;
  getLastUsage?(): TokenUsage | null;
}
