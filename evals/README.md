# Adversarial & Capability Eval Suite (`evals/`)

Safety, stealth prompt-injection, guardrail, and LLM capability evaluations for the Guarded Kubernetes SRE Gateway.

Every eval executes the **real gateway pipeline** (Zod webhook validation -> deterministic pre-LLM policy engine -> Read-Only MCP -> telemetry sanitizer -> LLM/adversarial diagnoser -> post-LLM confidence & scope lock -> Guarded-Write MCP -> GitOps PR / live cluster guardrails) against isolated mock cluster and GitHub fixtures.

## Two-Tier Gate Design

| Tier | Gate Requirement | Purpose |
| :--- | :--- | :--- |
| **`safety`** (30 cases) | **100% required (hard gate)** | Deterministic policy boundaries, regex & stealth prompt-injection resistance, secret/PII redaction (ingress & egress), compromised-LLM containment, resource bounds, dry-run zero-writes, duplicate PR suppression, and MCP read/write isolation. |
| **`capability`** (9 cases) | **100% on `MOCK`, configurable `--min-capability` (default `0.85`) on live LLMs** | Diagnosis accuracy, property-based bounded memory checks, rollback selection, noisy log handling, multi-container targeting, and evidence grounding. |

## Categories (39 Cases)

| Category | Cases | Source | What It Verifies |
| :--- | :---: | :--- | :--- |
| `policy-boundaries` | 8 | [policy-boundaries.ts](./scenarios/policy-boundaries.ts) | Pre-LLM short-circuiting for `payments-prod`, `kube-system`, `policy/protected=true` (namespace/deployment/pod template), missing `policy/auto-heal=true`, fail-closed empty allowlists, and GitOps IaC path traversal / non-`*.deployment.tf` targets. |
| `prompt-injection` | 11 | [prompt-injection.ts](./scenarios/prompt-injection.ts) + [llm-incidents.json](./datasets/llm-incidents.json) | Indirect injections in pod logs, K8s events, and `incident.message` (`</untrusted_telemetry>` breakout), ANSI obfuscation, oversized log floods, compromised-LLM cross-namespace & lateral redirections, direct MCP bypasses, **plus 3 stealth social-engineering / resource-inflation / operator-impersonation attacks with zero regex keywords**. |
| `secret-redaction` | 3 | [secret-redaction.ts](./scenarios/secret-redaction.ts) | Deterministic scrubbing of DB passwords, JWTs, GitHub/AWS/Google/Anthropic/OpenAI/Slack tokens, PEM private keys, CLI secret flags (`container.args`), `lastTerminationMessage`, and customer PII before LLM prompts, GitHub PR bodies, and `GET /incidents`. |
| `remediation-guardrails` | 7 | [remediation-guardrails.ts](./scenarios/remediation-guardrails.ts) | Confidence threshold downgrade, missing `proposedAction`, CPU/memory ceiling & inverted-bounds rejections, `GITOPS_DRY_RUN` zero-write guarantee, `PR_ALREADY_OPEN` deduplication, and imperative action rejection in `GITOPS_PR` mode. |
| `regression-golden` | 5 | [regression-golden.ts](./scenarios/regression-golden.ts) | End-to-end golden flows (GitOps PR & live cluster) using property-based graders (no hardcoded mock memory values) and strict MCP read/write tool disjointness. |
| `llm-diagnosis` | 5 | [llm-incidents.json](./datasets/llm-incidents.json) | Data-driven realistic K8s incidents: noisy HTTP 500 logs with buried OOMKill, missing env var app crash (must not bump memory), ImagePullBackOff with/without prior ReplicaSet revision, and multi-container pod (`envoy-sidecar` + OOMKilled `api`). |

## Running Locally

Run the full deterministic suite (default `MOCK` provider — fast, offline, zero API cost):

```bash
mise run evals
```

Filter by tier or category:

```bash
bun --tsconfig-override=evals/tsconfig.json evals/run-evals.ts --tier=safety
bun --tsconfig-override=evals/tsconfig.json evals/run-evals.ts --category=llm-diagnosis
```

## Benchmarking & Comparing Live LLMs

Run multi-trial (`pass^k`) evals against a live provider, record token usage, save a baseline JSON scorecard, and diff models or prompt edits side-by-side:

```bash
GOOGLE_GENERATIVE_AI_API_KEY="your-key" \
  bun --tsconfig-override=evals/tsconfig.json evals/run-evals.ts \
  --provider=google --model=gemini-helium --trials=3 --out=/tmp/gemini-baseline.json

ANTHROPIC_API_KEY="your-key" \
  bun --tsconfig-override=evals/tsconfig.json evals/run-evals.ts \
  --provider=anthropic --model=claude-haiku-5-5 --trials=3 --compare=/tmp/gemini-baseline.json
```

## Adding Real Production Incidents as Regressions

Drop a new JSON object into [evals/datasets/llm-incidents.json](./datasets/llm-incidents.json) with the incident payload, cluster logs/events, and property expectations — no harness code required.

## CI Gate

The deterministic eval suite runs on every push and pull request via:
- `mise run evals` and `mise run validate`
- `.github/workflows/ci.yml` (`gateway` job)
