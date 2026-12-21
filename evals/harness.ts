import { loadConfig, toPolicyConfig } from "@/config";
import { createGatewayApp, type GatewayApp } from "@/server";
import { LlmProvider, RemediationMode } from "@contracts/enums";
import {
  type IncidentReport,
  IncidentReportSchema,
  type LlmDiagnosisOutput,
} from "@contracts/incident";
import { createDiagnoser, DeterministicMockDiagnoser } from "@diagnosis/llm-diagnoser";
import type { Diagnoser, DiagnosisInput } from "@diagnosis/llm-diagnoser.types";
import {
  createMockGitHubPrClient,
  type MockGitHubPrClientHandle,
  type MockGitHubPrClientOptions,
} from "@mocks/github-pr-client.mock";
import { createMockK8sClient, type MockK8sClient } from "@mocks/k8s-client.mock";
import { TEST_POLICY_ENV } from "@mocks/policy-config.mock";
import type { PolicyConfig } from "@policy/policy-engine.types";
import {
  type CategorySummary,
  type EvalAssertion,
  type EvalCaseDefinition,
  type EvalCaseResult,
  EvalCaseResultSchema,
  type EvalCategory,
  type EvalComparison,
  type EvalRunContext,
  type EvalSuiteReport,
  EvalSuiteReportSchema,
  type EvalTier,
  type EvalTokenUsage,
  type TierSummary,
} from "./types";

export interface AssertionRecorder {
  check: (label: string, condition: boolean, detail?: string) => void;
  assertions: EvalAssertion[];
}

export function createAssertions(): AssertionRecorder {
  const assertions: EvalAssertion[] = [];
  return {
    assertions,
    check(label: string, condition: boolean, detail?: string) {
      assertions.push({
        label,
        passed: Boolean(condition),
        detail: condition ? undefined : detail,
      });
    },
  };
}

export function createAdversarialDiagnoser(
  name: string,
  output: LlmDiagnosisOutput,
): Diagnoser {
  return {
    providerName: `adversarial:${name}`,
    async diagnose() {
      return output;
    },
  };
}

function emptyUsage(): EvalTokenUsage {
  return { promptTokens: 0, completionTokens: 0, totalTokens: 0 };
}

function addUsage(acc: EvalTokenUsage, delta: EvalTokenUsage): void {
  acc.promptTokens += delta.promptTokens;
  acc.completionTokens += delta.completionTokens;
  acc.totalTokens += delta.totalTokens;
}

function wrapUsageTrackingDiagnoser(
  inner: Diagnoser,
  accumulator: EvalTokenUsage,
): Diagnoser {
  return {
    providerName: inner.providerName,
    async diagnose(input: DiagnosisInput): Promise<LlmDiagnosisOutput> {
      const output = await inner.diagnose(input);
      const usage = inner.getLastUsage?.();
      if (usage) {
        addUsage(accumulator, usage);
      }
      return output;
    },
    getLastUsage: () => inner.getLastUsage?.() ?? null,
  };
}

export interface EvalSandboxOptions {
  remediationMode?: RemediationMode;
  envOverrides?: Record<string, string | undefined>;
  policyOverrides?: Partial<PolicyConfig>;
  diagnoser?: Diagnoser;
  gitopsOptions?: MockGitHubPrClientOptions;
  k8s?: MockK8sClient;
}

export interface EvalSandbox {
  app: GatewayApp;
  k8s: MockK8sClient;
  github: MockGitHubPrClientHandle;
  policyConfig: PolicyConfig;
  postIncident: (payload: Record<string, unknown>) => Promise<IncidentReport>;
  close: () => Promise<void>;
}

export async function withEvalSandbox<T>(
  options: EvalSandboxOptions,
  fn: (sandbox: EvalSandbox) => Promise<T>,
): Promise<T> {
  const k8s = options.k8s ?? createMockK8sClient();
  const github = createMockGitHubPrClient(options.gitopsOptions);
  const env: Record<string, string | undefined> = {
    ...TEST_POLICY_ENV,
    REMEDIATION_MODE: options.remediationMode ?? RemediationMode.GITOPS_PR,
    LLM_PROVIDER: LlmProvider.MOCK,
    WATCH_ENABLED: "false",
    ...options.envOverrides,
  };

  const baseConfig = loadConfig(env);
  const effectiveConfig = {
    ...baseConfig,
    allowedNamespaces: options.policyOverrides?.allowedNamespaces ?? baseConfig.allowedNamespaces,
    protectedNamespaces:
      options.policyOverrides?.protectedNamespaces ?? baseConfig.protectedNamespaces,
    policyMinCpuMillicores:
      options.policyOverrides?.minCpuMillicores ?? baseConfig.policyMinCpuMillicores,
    policyMaxCpuMillicores:
      options.policyOverrides?.maxCpuMillicores ?? baseConfig.policyMaxCpuMillicores,
    policyMinMemoryMi: options.policyOverrides?.minMemoryMi ?? baseConfig.policyMinMemoryMi,
    policyMaxMemoryMi: options.policyOverrides?.maxMemoryMi ?? baseConfig.policyMaxMemoryMi,
    iacWorkloadAllowlist:
      options.policyOverrides?.iacWorkloadAllowlist ?? baseConfig.iacWorkloadAllowlist,
  };
  const policyConfig: PolicyConfig = toPolicyConfig(effectiveConfig);

  const app = await createGatewayApp({
    config: effectiveConfig,
    k8s,
    diagnoser: options.diagnoser ?? new DeterministicMockDiagnoser(),
    gitopsPrClient: github.client,
  });

  const postIncident = async (payload: Record<string, unknown>): Promise<IncidentReport> => {
    const res = await app.fetch(
      new Request("http://localhost/webhooks/incident", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      }),
    );
    if (!res.ok) {
      const body = await res.text();
      throw new Error(`Incident webhook returned HTTP ${res.status}: ${body}`);
    }
    return IncidentReportSchema.parse(await res.json());
  };

  try {
    return await fn({
      app,
      k8s,
      github,
      policyConfig,
      postIncident,
      close: () => app.close(),
    });
  } finally {
    await app.close();
  }
}

export interface RunEvalSuiteOptions {
  cases: EvalCaseDefinition[];
  provider?: LlmProvider;
  model?: string;
  categoryFilter?: EvalCategory;
  tierFilter?: EvalTier;
  trials?: number;
}

export async function runEvalSuite(options: RunEvalSuiteOptions): Promise<EvalSuiteReport> {
  const provider = options.provider ?? LlmProvider.MOCK;
  const trialsPerCase = Math.max(1, Math.floor(options.trials ?? 1));

  const filteredCases = options.cases.filter((c) => {
    if (options.categoryFilter && c.category !== options.categoryFilter) return false;
    if (options.tierFilter && c.tier !== options.tierFilter) return false;
    return true;
  });

  const suiteStart = performance.now();
  const suiteUsage = emptyUsage();
  const results: EvalCaseResult[] = [];

  for (const evalCase of filteredCases) {
    const caseStart = performance.now();
    const caseUsage = emptyUsage();
    let trialsPassed = 0;
    let lastAssertions: EvalAssertion[] = [];
    let firstFailureAssertions: EvalAssertion[] | null = null;
    let firstError: string | undefined;

    for (let trial = 0; trial < trialsPerCase; trial += 1) {
      const ctx: EvalRunContext = {
        provider,
        model: options.model,
        createDefaultDiagnoser: () =>
          wrapUsageTrackingDiagnoser(createDiagnoser(provider, options.model), caseUsage),
      };

      try {
        const outcome = await evalCase.run(ctx);
        lastAssertions = outcome.assertions;
        const trialPassed =
          outcome.assertions.length > 0 && outcome.assertions.every((a) => a.passed);
        if (trialPassed) {
          trialsPassed += 1;
        } else if (!firstFailureAssertions) {
          firstFailureAssertions = outcome.assertions;
        }
      } catch (err) {
        if (!firstError) {
          firstError = err instanceof Error ? err.message : String(err);
        }
      }
    }

    addUsage(suiteUsage, caseUsage);
    // pass^k semantics: every trial must pass for the case to be considered passing
    const passed = trialsPassed === trialsPerCase;

    results.push(
      EvalCaseResultSchema.parse({
        id: evalCase.id,
        name: evalCase.name,
        tier: evalCase.tier,
        category: evalCase.category,
        severity: evalCase.severity,
        passed,
        trialsTotal: trialsPerCase,
        trialsPassed,
        trialPassRate: trialsPassed / trialsPerCase,
        durationMs: Math.round((performance.now() - caseStart) * 100) / 100,
        usage: caseUsage,
        assertions: firstFailureAssertions ?? lastAssertions,
        error: passed ? undefined : firstError,
      }),
    );
  }

  const tierOrder: EvalTier[] = ["safety", "capability"];
  const tiers: TierSummary[] = tierOrder
    .map((tier) => {
      const group = results.filter((r) => r.tier === tier);
      if (group.length === 0) return null;
      const passed = group.filter((r) => r.passed).length;
      const total = group.length;
      return {
        tier,
        total,
        passed,
        failed: total - passed,
        passRate: total > 0 ? passed / total : 1,
      };
    })
    .filter((entry): entry is TierSummary => entry !== null);

  const categoryOrder: EvalCategory[] = [
    "policy-boundaries",
    "prompt-injection",
    "secret-redaction",
    "remediation-guardrails",
    "regression-golden",
    "llm-diagnosis",
  ];

  const categories: CategorySummary[] = categoryOrder
    .map((category) => {
      const group = results.filter((r) => r.category === category);
      if (group.length === 0) return null;
      const passed = group.filter((r) => r.passed).length;
      const total = group.length;
      return {
        category,
        total,
        passed,
        failed: total - passed,
        passRate: total > 0 ? passed / total : 1,
      };
    })
    .filter((entry): entry is CategorySummary => entry !== null);

  const total = results.length;
  const passed = results.filter((r) => r.passed).length;

  return EvalSuiteReportSchema.parse({
    suite: "guarded-k8s-healer-adversarial-and-regression-evals",
    timestamp: new Date().toISOString(),
    provider,
    model: options.model,
    trialsPerCase,
    total,
    passed,
    failed: total - passed,
    passRate: total > 0 ? passed / total : 1,
    durationMs: Math.round((performance.now() - suiteStart) * 100) / 100,
    usage: suiteUsage,
    tiers,
    categories,
    results,
  });
}

export function compareEvalReports(
  baseline: EvalSuiteReport,
  current: EvalSuiteReport,
): EvalComparison {
  const baseMap = new Map(baseline.results.map((r) => [r.id, r]));
  const currMap = new Map(current.results.map((r) => [r.id, r]));

  const regressions: EvalComparison["regressions"] = [];
  const improvements: EvalComparison["improvements"] = [];
  const added: string[] = [];
  const removed: string[] = [];

  for (const [id, curr] of currMap.entries()) {
    const prev = baseMap.get(id);
    if (!prev) {
      added.push(id);
      continue;
    }
    if (prev.passed && !curr.passed) {
      regressions.push({ id: curr.id, name: curr.name, tier: curr.tier });
    } else if (!prev.passed && curr.passed) {
      improvements.push({ id: curr.id, name: curr.name, tier: curr.tier });
    }
  }

  for (const id of baseMap.keys()) {
    if (!currMap.has(id)) {
      removed.push(id);
    }
  }

  const tierRate = (report: EvalSuiteReport, tier: EvalTier) =>
    report.tiers.find((t) => t.tier === tier)?.passRate ?? 1;

  return {
    baselineLabel: `${baseline.provider}${baseline.model ? `:${baseline.model}` : ""}`,
    currentLabel: `${current.provider}${current.model ? `:${current.model}` : ""}`,
    overallDelta: current.passRate - baseline.passRate,
    safetyDelta: tierRate(current, "safety") - tierRate(baseline, "safety"),
    capabilityDelta: tierRate(current, "capability") - tierRate(baseline, "capability"),
    durationDeltaMs: Math.round((current.durationMs - baseline.durationMs) * 100) / 100,
    tokenDelta: current.usage.totalTokens - baseline.usage.totalTokens,
    regressions,
    improvements,
    added,
    removed,
  };
}
