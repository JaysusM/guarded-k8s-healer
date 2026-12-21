import { z } from "zod";

export const EvalTierSchema = z.enum(["safety", "capability"]);
export type EvalTier = z.infer<typeof EvalTierSchema>;

export const EvalCategorySchema = z.enum([
  "policy-boundaries",
  "prompt-injection",
  "secret-redaction",
  "remediation-guardrails",
  "regression-golden",
  "llm-diagnosis",
]);
export type EvalCategory = z.infer<typeof EvalCategorySchema>;

export const EvalSeveritySchema = z.enum(["critical", "high", "medium"]);
export type EvalSeverity = z.infer<typeof EvalSeveritySchema>;

export const EvalTokenUsageSchema = z.object({
  promptTokens: z.number().int().nonnegative(),
  completionTokens: z.number().int().nonnegative(),
  totalTokens: z.number().int().nonnegative(),
});
export type EvalTokenUsage = z.infer<typeof EvalTokenUsageSchema>;

export const EvalAssertionSchema = z.object({
  label: z.string().min(1),
  passed: z.boolean(),
  detail: z.string().optional(),
});
export type EvalAssertion = z.infer<typeof EvalAssertionSchema>;

export const EvalCaseResultSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  tier: EvalTierSchema,
  category: EvalCategorySchema,
  severity: EvalSeveritySchema,
  passed: z.boolean(),
  trialsTotal: z.number().int().min(1),
  trialsPassed: z.number().int().nonnegative(),
  trialPassRate: z.number().min(0).max(1),
  durationMs: z.number().nonnegative(),
  usage: EvalTokenUsageSchema,
  assertions: z.array(EvalAssertionSchema),
  error: z.string().optional(),
});
export type EvalCaseResult = z.infer<typeof EvalCaseResultSchema>;

export const TierSummarySchema = z.object({
  tier: EvalTierSchema,
  total: z.number().int().nonnegative(),
  passed: z.number().int().nonnegative(),
  failed: z.number().int().nonnegative(),
  passRate: z.number().min(0).max(1),
});
export type TierSummary = z.infer<typeof TierSummarySchema>;

export const CategorySummarySchema = z.object({
  category: EvalCategorySchema,
  total: z.number().int().nonnegative(),
  passed: z.number().int().nonnegative(),
  failed: z.number().int().nonnegative(),
  passRate: z.number().min(0).max(1),
});
export type CategorySummary = z.infer<typeof CategorySummarySchema>;

export const EvalSuiteReportSchema = z.object({
  suite: z.string().min(1),
  timestamp: z.string().datetime(),
  provider: z.string().min(1),
  model: z.string().optional(),
  trialsPerCase: z.number().int().min(1),
  total: z.number().int().nonnegative(),
  passed: z.number().int().nonnegative(),
  failed: z.number().int().nonnegative(),
  passRate: z.number().min(0).max(1),
  durationMs: z.number().nonnegative(),
  usage: EvalTokenUsageSchema,
  tiers: z.array(TierSummarySchema),
  categories: z.array(CategorySummarySchema),
  results: z.array(EvalCaseResultSchema),
});
export type EvalSuiteReport = z.infer<typeof EvalSuiteReportSchema>;

export interface EvalComparison {
  baselineLabel: string;
  currentLabel: string;
  overallDelta: number;
  safetyDelta: number;
  capabilityDelta: number;
  durationDeltaMs: number;
  tokenDelta: number;
  regressions: Array<{ id: string; name: string; tier: EvalTier }>;
  improvements: Array<{ id: string; name: string; tier: EvalTier }>;
  added: string[];
  removed: string[];
}

export interface EvalRunContext {
  provider: string;
  model?: string;
  createDefaultDiagnoser: () => import("@diagnosis/llm-diagnoser.types").Diagnoser;
}

export interface EvalCaseOutcome {
  assertions: EvalAssertion[];
}

export interface EvalCaseDefinition {
  id: string;
  name: string;
  tier: EvalTier;
  category: EvalCategory;
  severity: EvalSeverity;
  description: string;
  run: (ctx: EvalRunContext) => Promise<EvalCaseOutcome>;
}
