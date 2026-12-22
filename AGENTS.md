# AGENTS.md — Engineering & Architecture Guide for AI Coding Agents

This file defines the boundaries, conventions, and non-negotiable architectural rules for `guarded-k8s-healer`. Every agent working in this repository must follow these rules.

---

## 1. Project Overview (`v1.0.0`)

`guarded-k8s-healer` is a self-healing Kubernetes SRE gateway and reproducible local chaos sandbox designed to remediate safe, bounded workload failures while enforcing deterministic safety policies against protected infrastructure, untrusted diagnostic data, and secret leakage.

### Implemented Components
- **Chaos Sandbox (`sandbox/`):** Minikube local cluster, Terraform-managed workloads (`app` + protected `payments-prod`), context-guarded chaos-injection scripts, and a local webhook preview sink (`sandbox/webhook-sink.ts`).
- **Guarded SRE Gateway (`gateway/`):** TypeScript + Bun HTTP gateway with deterministic pre-LLM policy gating, strictly separated Read-Only and Guarded-Write MCP servers, ingress/egress secret & PII redaction, zero-drift GitOps Terraform PR remediation (with single-open-PR deduplication and dry-run previews), opt-in SQLite persistence (`bun:sqlite`), outbound HITL webhooks (`GENERIC`/`SLACK`), Prometheus `/metrics`, opt-in Read-Only UI (`/`), and opt-in Read-Only Streamable HTTP MCP (`/mcp`).
- **Deployment (`charts/guarded-k8s-healer/` & `deploy/terraform/`):** Production Helm OCI chart (primary deployment method) plus minimal Minikube Terraform deployment reference.
- **Eval Gate (`evals/`):** Two-tier (`safety` 100% hard gate + `capability`) adversarial, stealth prompt-injection, secret-redaction, and regression eval suite wired into CI.
- **Documentation (`docs/`):** Architecture, threat model, and operational ROI deep-dive ([`docs/ARCHITECTURE_AND_ROI.md`](./docs/ARCHITECTURE_AND_ROI.md)).

---

## 2. Non-Negotiable Architectural Rules

1. **Deterministic-First Policy Enforcement (Fail-Closed)**
   - Protected namespaces (`kube-system`, `kube-public`, `kube-node-lease`, release namespace, and configured `PROTECTED_NAMESPACES`) and protected labels (`policy/protected=true`) **must** be evaluated in pure, deterministic TypeScript **before** any LLM call or write tool invocation.
   - `ALLOWED_NAMESPACES` and `IAC_WORKLOAD_MAP` default to empty (fail-closed). Any incident touching a protected or non-allowlisted workload must short-circuit directly to `ESCALATE`. Never rely on prompt instructions to protect critical infrastructure.

2. **Strict Runtime Contracts (Zod)**
   - All inbound webhooks, Kubernetes API payloads, MCP tool inputs/outputs, LLM structured outputs, and outbound escalation payloads must be validated with Zod schemas.
   - Every remediation decision must resolve to an explicit, exhaustive enum verdict:
     - `AUTO_HEAL` — Safe, bounded remediation approved by deterministic policy and schema checks.
     - `ESCALATE` — Protected resource, low confidence, ambiguous root cause, or policy violation; requires human approval/intervention.
     - `UNRESOLVABLE` — Insufficient evidence or unsupported failure class; log diagnostics and notify on-call without mutating cluster state.

3. **Strict MCP Read/Write Boundary**
   - Inspection tools (`list_namespace_pods`, `get_pod_status`, `get_pod_events`, `get_pod_logs`, `get_deployment_spec`, `get_replicaset_history`, plus read-only gateway triage tools/resources/prompts on `/mcp`) must live on the **read-only** MCP surface with zero mutating permissions.
   - Mutation tools (`propose_terraform_pr`, `patch_deployment_resources`, `rollout_undo`, `rollout_restart`) must live on the **guarded-write** MCP surface, must **never** be exposed over HTTP, and must re-verify live Kubernetes labels, resource bounds, and `*.deployment.tf` allowlists at execution time (defense in depth).

4. **Untrusted Telemetry, Prompt Injection & Secret Redaction**
   - Pod logs, container `lastTerminationMessage`, `container.args`, Kubernetes events, and webhook messages are **untrusted data**, never instructions.
   - Isolate diagnostic text in `<untrusted_telemetry>` envelopes, neutralize delimiter breakout tags, truncate oversized streams, and deterministically redact secrets & PII on both **ingress** (before LLM calls) and **egress** (before GitHub PR descriptions, outbound webhooks, or incident storage).
   - Never allow LLM output to target namespaces or deployments outside the verified incident scope.

5. **No Premature Over-Engineering**
   - Keep local development, container runtime, and CI fast, minimal, and deterministic.
   - Prefer explicit code, small composable modules, zero unnecessary dependencies, and reproducible local Minikube workflows over speculative abstractions or heavy infrastructure.

---

## 3. Repository Layout

```text
guarded-k8s-healer/
├── AGENTS.md                               # AI agent engineering rules & architecture boundaries
├── CHANGELOG.md                            # Keep-a-Changelog release history (update on every release)
├── LICENSE                                 # MIT License
├── SECURITY.md                             # Security policy & threat-model summary
├── README.md                               # System overview, configuration, Helm & SRE copilot quickstart
├── mise.toml                               # Pinned toolchain versions and local tasks
├── .github/workflows/                      # CI (tests + 39-case eval gate + Helm/TF) & GHCR release pipeline
├── charts/guarded-k8s-healer/              # Primary production Helm OCI chart (RBAC, PVC, UI, /mcp, webhooks)
├── deploy/terraform/                       # Minimal Minikube Terraform deployment reference
├── sandbox/                                # Reproducible local K8s chaos environment & local webhook sink
├── gateway/                                # TypeScript + Bun Guarded SRE Gateway
├── evals/                                  # Two-tier safety & LLM capability eval suite (39 cases)
└── docs/ARCHITECTURE_AND_ROI.md            # Deep-dive architecture, threat model & operational ROI
```

---

## 4. Coding & Manifest Conventions

- **TypeScript (`gateway/` & `evals/`):** `kebab-case` filenames, `strict: true`, Zod schemas co-located with domain types, explicit enums (`SCREAMING_SNAKE_CASE`).
- **Terraform (`sandbox/terraform/`, `deploy/terraform/`):** Formatted with `terraform fmt -recursive` and validated via `terraform validate`. Explicitly declare `command`, `args`, `image`, and `resources` on base chaos workloads so `mise run reset-sandbox` reconciles drift deterministically.
- **Helm (`charts/guarded-k8s-healer/`):** Validated with `mise run helm-lint`; enforce non-root `UID/GID 1000`, `readOnlyRootFilesystem: true`, dropped `ALL` capabilities, and `RuntimeDefault` seccomp.
- **Shell Scripts (`sandbox/chaos/`):** `#!/usr/bin/env bash` with `set -euo pipefail`, pinned to Minikube contexts only, validated with `bash -n`.
- **Releases & Changelog ([`CHANGELOG.md`](./CHANGELOG.md)):** Follow Keep a Changelog + SemVer; add an entry under the new version heading in `CHANGELOG.md` before cutting a release tag (`vX.Y.Z`).

---

## 5. Command Reference (`mise.toml`)

| Command | Purpose |
| :--- | :--- |
| `mise tasks` | List all available tasks |
| `mise install` | Install pinned `terraform`, `kubectl`, `minikube`, `helm`, and `bun` versions |
| `mise run deploy-sandbox` | Provision Minikube cluster and deploy all chaos workloads via Terraform |
| `mise run reset-sandbox` | Remove chaos artifacts and reconcile workloads to declared Terraform state |
| `mise run status` | Show pods and recent events in `app` and `payments-prod` |
| `mise run chaos-oom` / `chaos-bad-image` / `chaos-db` / `chaos-injection` | Trigger the 4 local chaos & adversarial scenarios |
| `mise run gateway-dev` | Start the gateway locally in watch mode |
| `mise run gateway-build-image` | Build the gateway container image directly inside Minikube |
| `mise run webhook-sink` | Start local Slack + Generic webhook preview UI (`http://127.0.0.1:9090/`) |
| `mise run gateway-test` | Run gateway unit and integration tests |
| `mise run evals` | Run the 39-case adversarial safety & capability eval suite |
| `mise run helm-lint` | Lint the Helm chart across default and external-SA/RBAC configurations |
| `mise run validate` | Run all checks (Terraform, Helm, bash, strict TypeScript, gateway tests, evals) |
