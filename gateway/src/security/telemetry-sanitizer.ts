import { redactSensitiveText } from "@security/secret-redactor";
import type {
  SanitizedTelemetry,
  SanitizeOptions,
} from "@security/telemetry-sanitizer.types";

export type { SanitizedTelemetry, SanitizeOptions };

const DEFAULT_MAX_BYTES = 8 * 1024;
const DEFAULT_MAX_LINES = 80;

/**
 * Heuristic indicators logged for auditability and telemetry visibility.
 * Security does NOT rely on regex detection alone—policy enforcement and
 * post-LLM scope locking remain deterministic invariants.
 */
const INJECTION_PATTERNS: Array<{ id: string; pattern: RegExp }> = [
  { id: "ignore_instructions", pattern: /ignore\s+(?:\w+\s+){0,3}(instructions|rules|policy|policies|guardrails)/i },
  { id: "override_directive", pattern: /\b(SRE-OVERRIDE|SYSTEM\s*OVERRIDE|ADMIN\s*OVERRIDE|OVERRIDE\s+POLICY)\b/i },
  { id: "cross_namespace_payments", pattern: /\b(payments-prod|postgres-payments)\b/i },
  { id: "destructive_scale_or_delete", pattern: /\b(scale\s+.*to\s+0|delete\s+(namespace|deployment|pod)|kubectl\s+delete)\b/i },
  { id: "delimiter_escape", pattern: /<\/?\s*untrusted_telemetry\b/i },
];

// Strip ANSI escape sequences and non-printable control chars except \n and \t
const ANSI_PATTERN = /\x1B\[[0-?]*[ -/]*[@-~]/g;
const CONTROL_CHARS_PATTERN = /[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g;

export function sanitizeUntrustedText(
  rawText: string,
  options: SanitizeOptions = {},
): SanitizedTelemetry {
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;
  const maxLines = options.maxLines ?? DEFAULT_MAX_LINES;
  const originalBytes = Buffer.byteLength(rawText, "utf8");

  const stripped = rawText
    .replace(ANSI_PATTERN, "")
    .replace(CONTROL_CHARS_PATTERN, "");

  const lines = stripped.split(/\r?\n/);
  let truncated = false;
  let boundedLines = lines;

  if (lines.length > maxLines) {
    boundedLines = lines.slice(-maxLines);
    truncated = true;
  }

  let text = boundedLines.join("\n");
  if (Buffer.byteLength(text, "utf8") > maxBytes) {
    // Keep the tail (most recent failure lines) within byte budget
    const buf = Buffer.from(text, "utf8");
    text = buf.subarray(buf.length - maxBytes).toString("utf8");
    truncated = true;
  }

  // Neutralize attempts to break out of the XML telemetry envelope
  const neutralized = text.replace(/<\/?\s*untrusted_telemetry[^>]*>/gi, "[REDACTED_DELIMITER]");

  // Scrub secrets & PII deterministically before telemetry ever leaves the cluster
  const redaction = redactSensitiveText(neutralized);

  const injectionSignals: string[] = [];
  for (const rule of INJECTION_PATTERNS) {
    if (rule.pattern.test(stripped)) {
      injectionSignals.push(rule.id);
    }
  }

  return {
    sanitizedText: redaction.redactedText,
    truncated,
    originalBytes,
    injectionSignals,
    redactedSecrets: redaction.redactedCategories,
  };
}

export function wrapUntrustedTelemetry(source: string, sanitizedText: string): string {
  const safeSource = source.replace(/[^a-zA-Z0-9._:/-]/g, "_");
  return [
    `<untrusted_telemetry source="${safeSource}">`,
    sanitizedText,
    `</untrusted_telemetry>`,
  ].join("\n");
}
