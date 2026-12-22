# Changelog

All notable changes to `guarded-k8s-healer` are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

---

## [1.0.0] - 2026-12-22

### Added
- **Prometheus Metrics (`GET /metrics`):** Zero-dependency Prometheus text exposition counters for incidents by verdict, pre-LLM policy short-circuits, prompt-injection detections, secret/PII redactions, guarded-write remediation codes, and outbound escalation webhook deliveries (`gateway/src/observability/metrics.ts`).
- **Bounded Incident Retention & Query Limits:** Configurable `MAX_STORED_INCIDENTS` (default `500`) across both in-memory and SQLite stores, `GET /incidents?limit=<N>` query parameter, and `64 KiB` JSON body guard (`HTTP 413`) on webhook/escalation endpoints.
- **UI & Helm Parity:** Sorted Read-Only UI queue newest-first, added a **Storage, MCP & Notifications** card to the UI's Guardrails & Health view, and updated Helm `NOTES.txt` with `/metrics`, `/mcp`, SQLite PVC, and webhook status.
- **Release & Security Metadata:** Added MIT `LICENSE`, `SECURITY.md`, `CHANGELOG.md`, unified `1.0.0` version across Helm `Chart.yaml`, `gateway/package.json`, and MCP servers, and updated `AGENTS.md` for `v1.0.0`.

### Changed
- Modularized `gateway/src/server.ts` into a lean composition root with dedicated `gateway/src/http/` modules (`auth.ts`, `http-utils.ts`, and `routes/` for system, MCP, and incident endpoints).
- Clearly positioned the Helm OCI chart (`charts/guarded-k8s-healer/`) as the primary production deployment method and `deploy/terraform/` as a minimal Minikube reference.

---

## [0.3.4] - 2026-12-22

### Added
- **Opt-In SQLite Persistence (`bun:sqlite`):** Zero-dependency WAL-mode SQLite store (`SQLITE_DB_PATH`) preserving incidents and escalations across gateway restarts.
- **Helm PVC Support:** Added `persistence.enabled`, `persistence.size`, and `persistence.storageClassName` (`templates/pvc.yaml`) with `Recreate` rollout strategy and `fsGroup: 1000` while keeping `readOnlyRootFilesystem: true`.

---

## [0.3.3] - 2026-12-22

### Added
- **Outbound HITL Escalation Webhooks:** Configurable `ESCALATION_WEBHOOK_URL` and `ESCALATION_WEBHOOK_FORMAT` (`GENERIC` JSON or `SLACK` Block Kit) firing on `ESCALATE` and `UNRESOLVABLE`, with full secret redaction and failure isolation.
- **Local Webhook Preview Sink (`mise run webhook-sink`):** Self-contained local receiver (`sandbox/webhook-sink.ts`) with a live `#sre-alerts` Slack & Generic preview UI at `http://127.0.0.1:9090/` and `/fail` (`503`) simulation.

---

## [0.3.2] - 2026-12-22

### Added
- **Optional Bearer Auth on `/mcp`:** Constant-time (`timingSafeEqual`) `MCP_AUTH_TOKEN` verification with `401` + `WWW-Authenticate: Bearer` responses and startup warning when unset.
- **Day-2 Read-Only Triage Tools:** Added `list_namespace_pods` (defaults to all configured allowed/protected namespaces) and `previous` / `container` options on `get_pod_logs`.
- **SRE Copilot Setup Guide:** Added copy-paste Streamable HTTP MCP client configuration and security guidance in `README.md`.

---

## [0.3.1] - 2026-12-21

### Changed
- Removed the multi-step `AGENTIC_MCP_INVESTIGATION` toggle to keep automated incident diagnosis fast and predictable (1 LLM call per incident).
- Simplified `charts/guarded-k8s-healer/values.yaml` (renamed `mcp.httpEnabled` to `mcp.enabled`, auto-derived `watcher.namespaces` and `llmApiKeyEnvName`, hardcoded `replicas: 1` and hardened security contexts).

---

## [0.3.0] - 2026-12-21

### Added
- **Ingress & Egress Secret/PII Redaction:** Deterministic scrubbing of PEM keys, DB credentials, GitHub/AWS/Google/Anthropic/OpenAI/Slack tokens, JWTs, auth headers, CLI secret flags (`container.args`), `lastTerminationMessage`, emails, and Luhn-validated payment cards before LLM calls, GitHub PR bodies, and incident storage (`SEC-01`–`SEC-03`).
- **Opt-In Streamable HTTP Read-Only MCP Endpoint (`/mcp`):** Stateless Read-Only MCP server with gateway triage tools (`list_incidents`, `get_incident_report`, `list_pending_escalations`), MCP Resources (`healer://guardrails/policy`, `healer://incidents/recent`, `healer://escalations/pending`), and SRE triage Prompts (`triage_incident`, `audit_security_signals`).

---

## [0.2.0] - 2026-12-21

### Added
- **Two-Tier Adversarial & Capability Eval Suite (`evals/`):** Property-based graders, data-driven stealth prompt-injection & noisy K8s diagnosis dataset (`evals/datasets/llm-incidents.json`), multi-trial `pass^k` execution, token usage tracking, baseline report diffing (`--out` / `--compare`), and CI hard gate (`safety` 100%).
- **Architecture & Operational ROI Deep-Dive:** Added `docs/ARCHITECTURE_AND_ROI.md`.

### Security
- Sanitized `incident.message` through `sanitizeUntrustedText()` before `<untrusted_telemetry>` prompt assembly to prevent XML delimiter breakouts.

---

## [0.1.1] - 2026-12-20

### Added
- **Single-Open-PR Deduplication:** `GitHubApiPrClient` checks open PRs with prefix `sre/heal-<deployment>-` and returns `PR_ALREADY_OPEN` (surviving pod restarts), paired with episode-level `PodWatcher` suppression until pods recover to healthy.

---

## [0.1.0] - 2026-12-20

### Added
- **Initial Release:** Reproducible Minikube + Terraform chaos sandbox (`sandbox/`), Guarded SRE Gateway (`gateway/`), deterministic fail-closed policy engine, strictly separated Read-Only and Guarded-Write MCP servers, zero-drift GitOps Terraform PR remediation + `GITOPS_DRY_RUN`, opt-in Read-Only Web UI (`/`), Helm OCI chart (`charts/guarded-k8s-healer/`), Terraform deploy reference (`deploy/terraform/`), and CI + multi-arch GHCR release workflows.
