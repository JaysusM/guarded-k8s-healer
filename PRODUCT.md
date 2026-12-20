# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack

Self-contained static HTML/CSS/JS served directly by the existing Bun HTTP gateway (`gateway/src/server.ts`) when `UI_ENABLED=true` (toggled via Helm `ui.enabled`, disabled by default). Zero extra frontend build pipeline or sidecar container.

## Users

On-call SRE and platform engineers triaging Kubernetes workload failures alongside `k9s` and GitHub Pull Requests.

## Product Purpose

Give engineers a fast, scannable, **read-only** control-plane view into every incident evaluated by `guarded-k8s-healer`: the final verdict (`AUTO_HEAL`, `ESCALATE`, `UNRESOLVABLE`), deterministic policy gate results (pre-LLM short-circuits, protected namespaces/labels), LLM diagnosis & confidence, untrusted telemetry / prompt-injection detections, step-by-step audit trail, and proposed GitOps Terraform PR diffs (including `GITOPS_DRY_RUN` previews).

## Positioning

Unlike autonomous Kubernetes bots that hide LLM reasoning or blur read/write boundaries, `guarded-k8s-healer` exposes deterministic safety boundaries before AI diagnosis and keeps the UI strictly read-only so inspection can never widen cluster blast radius.

## Operating Context

- Accessed via `kubectl port-forward` or internal cluster ingress while triaging live Minikube or production Kubernetes incidents alongside `k9s`, `kubectl logs`, and GitHub PR reviews.
- Consumes existing gateway JSON endpoints: `GET /health`, `GET /incidents`, `GET /incidents/:id`, and `GET /escalations`.
- Disabled by default (`UI_ENABLED=false`, Helm `ui.enabled=false`) to keep the gateway's default attack surface minimal.

## Capabilities and Constraints

- **Strictly read-only UI:** No approve/dismiss escalation mutations, no manual scan triggers, and no cluster writes from the UI.
- Must display all incidents, verdicts/judgements, policy evaluations, LLM diagnosis & confidence, prompt-injection signals, full audit trails, escalation status, and GitOps Terraform PR diffs (including `PR_DRY_RUN`).
- Must handle empty states cleanly (e.g., healthy cluster with zero incidents yet), auto-refresh / manual refresh without losing selection, filtering by verdict/namespace/search, and readable diff/JSON inspection.
- Must stay lightweight and self-contained inside `gateway/src/ui/` with zero external runtime CDN dependencies (works in air-gapped or local Minikube clusters).

## Evidence on Hand

- Real live gateway API payloads defined in `gateway/src/contracts/incident.ts`, `gateway/src/contracts/k8s.ts`, and `gateway/src/server.ts`.
- Four sandbox chaos scenarios (`OOMKilled`, `ImagePullBackOff`, protected `postgres-payments` crash, and `prompt-injection-canary`).

## Product Principles

1. **Verdict & safety provenance first:** Every incident immediately answers *what happened*, *why the policy gate allowed or blocked it*, and *what action (or zero mutation) occurred*.
2. **Read-only by construction:** Zero mutating controls in the UI; inspection never changes cluster or escalation state.
3. **Dense, scannable SRE clarity:** Built for rapid triage under pressure — tabular numerals, unambiguous status tokens, instant filtering, and clean diff readability.
4. **Zero-dependency portability:** Self-contained inside the Bun gateway with no CDN or build-step requirements, toggled cleanly via `UI_ENABLED` / Helm `ui.enabled`.
