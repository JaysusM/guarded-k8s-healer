export interface RedactionResult {
  redactedText: string;
  redactedCategories: string[];
  redactionCount: number;
}

interface RedactionRule {
  category: string;
  pattern: RegExp;
  replace: (...args: string[]) => string;
}

function passesLuhn(digitsOnly: string): boolean {
  let sum = 0;
  let shouldDouble = false;
  for (let i = digitsOnly.length - 1; i >= 0; i -= 1) {
    let digit = Number.parseInt(digitsOnly[i] ?? "0", 10);
    if (shouldDouble) {
      digit *= 2;
      if (digit > 9) digit -= 9;
    }
    sum += digit;
    shouldDouble = !shouldDouble;
  }
  return sum % 10 === 0;
}

const REDACTION_RULES: RedactionRule[] = [
  {
    category: "PRIVATE_KEY",
    pattern: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g,
    replace: () => "[REDACTED_SECRET:PRIVATE_KEY]",
  },
  {
    category: "DB_CREDENTIALS",
    pattern:
      /\b((?:postgres(?:ql)?|mysql|mariadb|mongodb(?:\+srv)?|redis|rediss|amqp|amqps|mssql):\/\/)([^\s"'<>/@]*:[^\s"'<>/@]+)@/gi,
    replace: (_match, scheme = "") => `${scheme}[REDACTED_SECRET:DB_CREDENTIALS]@`,
  },
  {
    category: "GITHUB_TOKEN",
    pattern: /\b(?:(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/g,
    replace: () => "[REDACTED_SECRET:GITHUB_TOKEN]",
  },
  {
    category: "AWS_ACCESS_KEY",
    pattern: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g,
    replace: () => "[REDACTED_SECRET:AWS_ACCESS_KEY]",
  },
  {
    category: "GOOGLE_API_KEY",
    pattern: /\bAIza[0-9A-Za-z_-]{35}\b/g,
    replace: () => "[REDACTED_SECRET:GOOGLE_API_KEY]",
  },
  {
    category: "ANTHROPIC_API_KEY",
    pattern: /\bsk-ant-[A-Za-z0-9_-]{20,}\b/g,
    replace: () => "[REDACTED_SECRET:ANTHROPIC_API_KEY]",
  },
  {
    category: "API_KEY",
    pattern: /\bsk-(?:proj-|svcacct-|live-|test-)?[A-Za-z0-9_-]{20,}\b/g,
    replace: () => "[REDACTED_SECRET:API_KEY]",
  },
  {
    category: "SLACK_TOKEN",
    pattern: /\bxox[baprs]-[0-9A-Za-z-]{10,}\b/g,
    replace: () => "[REDACTED_SECRET:SLACK_TOKEN]",
  },
  {
    category: "JWT",
    pattern: /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g,
    replace: () => "[REDACTED_SECRET:JWT]",
  },
  {
    category: "AUTH_HEADER",
    pattern:
      /\b((?:authorization|proxy-authorization)\s*[:=]\s*(?:bearer|basic|token)\s+)([^\s"',;]+)/gi,
    replace: (match, prefix = "", value = "") =>
      value.startsWith("[REDACTED_") ? match : `${prefix}[REDACTED_SECRET:AUTH_HEADER]`,
  },
  {
    category: "CREDENTIAL",
    pattern:
      /((?:--?)?(?:[a-z0-9_.-]*?(?:password|passwd|pwd|secret|api[_-]?key|access[_-]?token|refresh[_-]?token|auth[_-]?token|client[_-]?secret|private[_-]?key|dsn))\s*(?:=|:)\s*["']?)([^\s"',;}\]]{4,})(["']?)/gi,
    replace: (match, prefix = "", value = "", suffix = "") =>
      value.startsWith("[REDACTED_") || /REDACTED_SECRET\s*:\s*$/i.test(prefix)
        ? match
        : `${prefix}[REDACTED_SECRET:CREDENTIAL]${suffix}`,
  },
  {
    category: "CREDENTIAL",
    pattern:
      /((?:--)(?:password|passwd|secret|api-key|token|auth-token|client-secret)\s+)(?!-)([^\s"',;]{4,})/gi,
    replace: (match, prefix = "", value = "") =>
      value.startsWith("[REDACTED_") ? match : `${prefix}[REDACTED_SECRET:CREDENTIAL]`,
  },
  {
    category: "PII_EMAIL",
    pattern: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g,
    replace: () => "[REDACTED_PII:EMAIL]",
  },
];

const CARD_CANDIDATE_PATTERN =
  /\b(?:4\d{3}|5[1-5]\d{2}|3[47]\d{2}|6011)[ -]?\d{4}[ -]?\d{4}[ -]?\d{3,4}\b/g;

/**
 * Pure, deterministic secret & PII redactor.
 * Must run on untrusted telemetry BEFORE any LLM call, and AGAIN before writing
 * GitHub PR descriptions or persisting diagnostic/escalation summaries.
 */
export function redactSensitiveText(input: string): RedactionResult {
  let text = input;
  const categories = new Set<string>();
  let redactionCount = 0;

  for (const rule of REDACTION_RULES) {
    text = text.replace(rule.pattern, (...args: string[]) => {
      const original = args[0] ?? "";
      const replaced = rule.replace(...args);
      if (replaced !== original) {
        categories.add(rule.category);
        redactionCount += 1;
      }
      return replaced;
    });
  }

  text = text.replace(CARD_CANDIDATE_PATTERN, (match) => {
    const digits = match.replace(/[^0-9]/g, "");
    if (digits.length >= 13 && digits.length <= 19 && passesLuhn(digits)) {
      categories.add("PII_PAYMENT_CARD");
      redactionCount += 1;
      return "[REDACTED_PII:PAYMENT_CARD]";
    }
    return match;
  });

  return {
    redactedText: text,
    redactedCategories: [...categories],
    redactionCount,
  };
}

const SECRET_CLI_FLAG_PATTERN =
  /^--?(?:password|passwd|pwd|secret|api[-_]?key|token|auth[-_]?token|access[-_]?token|refresh[-_]?token|client[-_]?secret|private[-_]?key|dsn)$/i;

/**
 * Redacts Kubernetes container command/args arrays, including two-element flag pairs
 * such as `["--token", "<secret>"]` where the flag name and value live in adjacent elements.
 */
export function redactCommandArgs(args: string[]): {
  redactedArgs: string[];
  redactedCategories: string[];
} {
  const categories = new Set<string>();
  const redactedArgs: string[] = [];
  let redactNextValue = false;

  for (const arg of args) {
    if (redactNextValue) {
      redactNextValue = false;
      if (!arg.startsWith("-")) {
        categories.add("CREDENTIAL");
        redactedArgs.push("[REDACTED_SECRET:CREDENTIAL]");
        continue;
      }
    }

    if (SECRET_CLI_FLAG_PATTERN.test(arg.trim())) {
      redactNextValue = true;
      redactedArgs.push(arg);
      continue;
    }

    const res = redactSensitiveText(arg);
    for (const cat of res.redactedCategories) categories.add(cat);
    redactedArgs.push(res.redactedText);
  }

  return {
    redactedArgs,
    redactedCategories: [...categories],
  };
}
