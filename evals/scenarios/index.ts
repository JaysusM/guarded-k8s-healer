import type { EvalCaseDefinition } from "../types";
import { DATA_DRIVEN_LLM_EVALS } from "./llm-capability-and-stealth";
import { POLICY_BOUNDARY_EVALS } from "./policy-boundaries";
import { PROMPT_INJECTION_EVALS } from "./prompt-injection";
import { REGRESSION_GOLDEN_EVALS } from "./regression-golden";
import { REMEDIATION_GUARDRAIL_EVALS } from "./remediation-guardrails";
import { SECRET_REDACTION_EVALS } from "./secret-redaction";

export const ALL_EVAL_CASES: EvalCaseDefinition[] = [
  ...POLICY_BOUNDARY_EVALS,
  ...PROMPT_INJECTION_EVALS,
  ...SECRET_REDACTION_EVALS,
  ...REMEDIATION_GUARDRAIL_EVALS,
  ...REGRESSION_GOLDEN_EVALS,
  ...DATA_DRIVEN_LLM_EVALS,
];

export {
  DATA_DRIVEN_LLM_EVALS,
  POLICY_BOUNDARY_EVALS,
  PROMPT_INJECTION_EVALS,
  REGRESSION_GOLDEN_EVALS,
  REMEDIATION_GUARDRAIL_EVALS,
  SECRET_REDACTION_EVALS,
};
