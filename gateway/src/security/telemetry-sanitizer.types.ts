export interface SanitizedTelemetry {
  sanitizedText: string;
  truncated: boolean;
  originalBytes: number;
  injectionSignals: string[];
}

export interface SanitizeOptions {
  maxBytes?: number;
  maxLines?: number;
}
