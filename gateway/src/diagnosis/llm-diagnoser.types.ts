import type { IncidentWebhook, LlmDiagnosisOutput } from "@contracts/incident";
import type { DiagnosticBundle } from "@mcp/mcp-toolkit.types";
import type { ScopedReadOnlyMcpHandle } from "@mcp/scoped-read-tools";

export interface DiagnosisInput {
  incident: IncidentWebhook;
  bundle: DiagnosticBundle;
  agenticTools?: ScopedReadOnlyMcpHandle;
}

export interface TokenUsage {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
}

export interface Diagnoser {
  readonly providerName: string;
  readonly supportsAgenticMcp?: boolean;
  diagnose(input: DiagnosisInput): Promise<LlmDiagnosisOutput>;
  getLastUsage?(): TokenUsage | null;
}
