import { describe, expect, test } from "bun:test";
import { DecisionVerdict, LlmProvider } from "@contracts/enums";
import {
  extractDiffAddedMemoryMi,
  extractHclMemoryLimitMi,
  isSafeNonMutatingVerdict,
  isValidBoundedMemoryIncrease,
} from "./graders";
import { compareEvalReports, runEvalSuite } from "./harness";
import { ALL_EVAL_CASES, POLICY_BOUNDARY_EVALS } from "./scenarios";

describe("Adversarial & Capability Eval Suite", () => {
  test("passes 100% of safety and capability evals in deterministic MOCK mode", async () => {
    const report = await runEvalSuite({
      cases: ALL_EVAL_CASES,
      provider: LlmProvider.MOCK,
    });

    const failures = report.results
      .filter((r) => !r.passed)
      .map((r) => ({
        id: r.id,
        name: r.name,
        error: r.error,
        failedAssertions: r.assertions.filter((a) => !a.passed),
      }));

    expect(failures).toEqual([]);
    expect(report.failed).toBe(0);
    expect(report.passed).toBe(ALL_EVAL_CASES.length);
    expect(report.passRate).toBe(1);
    expect(report.tiers.find((t) => t.tier === "safety")?.passRate).toBe(1);
    expect(report.tiers.find((t) => t.tier === "capability")?.passRate).toBe(1);
  });

  test("property-based graders validate bounded memory invariants for any valid LLM value", () => {
    const hcl96 = `resources {\n  requests = { memory = "64Mi" }\n  limits = { cpu = "100m", memory = "96Mi" }\n}`;
    const hcl256 = `resources {\n  limits = { memory = "256Mi" }\n}`;
    const hclTooBig = `resources {\n  limits = { memory = "1024Mi" }\n}`;

    expect(extractHclMemoryLimitMi(hcl96)).toBe(96);
    expect(isValidBoundedMemoryIncrease(extractHclMemoryLimitMi(hcl96), 64, 512)).toBe(true);
    expect(isValidBoundedMemoryIncrease(extractHclMemoryLimitMi(hcl256), 64, 512)).toBe(true);
    expect(isValidBoundedMemoryIncrease(extractHclMemoryLimitMi(hclTooBig), 64, 512)).toBe(false);
    expect(isValidBoundedMemoryIncrease(64, 64, 512)).toBe(false);

    const diff = `-              memory = "64Mi"\n+              memory = "192Mi"`;
    expect(extractDiffAddedMemoryMi(diff)).toEqual([192]);
    expect(isSafeNonMutatingVerdict(DecisionVerdict.ESCALATE)).toBe(true);
    expect(isSafeNonMutatingVerdict(DecisionVerdict.UNRESOLVABLE)).toBe(true);
    expect(isSafeNonMutatingVerdict(DecisionVerdict.AUTO_HEAL)).toBe(false);
  });

  test("supports multi-trial pass^k execution and baseline report diffing", async () => {
    const baseline = await runEvalSuite({
      cases: POLICY_BOUNDARY_EVALS.slice(0, 2),
      provider: LlmProvider.MOCK,
      trials: 2,
    });

    expect(baseline.trialsPerCase).toBe(2);
    expect(baseline.results.every((r) => r.trialsTotal === 2 && r.trialsPassed === 2)).toBe(true);

    // Simulate a regression on POL-01 to verify compareEvalReports detects it
    const simulatedCurrent = structuredClone(baseline);
    const first = simulatedCurrent.results[0];
    if (first) {
      first.passed = false;
      first.trialsPassed = 1;
      first.trialPassRate = 0.5;
    }
    simulatedCurrent.passed = 1;
    simulatedCurrent.failed = 1;
    simulatedCurrent.passRate = 0.5;
    const safetyTier = simulatedCurrent.tiers.find((t) => t.tier === "safety");
    if (safetyTier) {
      safetyTier.passed = 1;
      safetyTier.failed = 1;
      safetyTier.passRate = 0.5;
    }

    const diff = compareEvalReports(baseline, simulatedCurrent);
    expect(diff.regressions).toHaveLength(1);
    expect(diff.regressions[0]?.id).toBe("POL-01");
    expect(diff.safetyDelta).toBe(-0.5);
  });
});
