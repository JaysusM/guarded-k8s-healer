# Guarded K8S Healer

**Deterministic safety boundaries first. AI-assisted diagnosis second. Bounded Kubernetes remediation last.**

![Kubernetes](https://img.shields.io/badge/Kubernetes-Minikube-326CE5?logo=kubernetes&logoColor=white)
![Terraform](https://img.shields.io/badge/IaC-Terraform-7B42BC?logo=terraform&logoColor=white)
![mise](https://img.shields.io/badge/Toolchain-mise-6E4AFF)
![Architecture](https://img.shields.io/badge/Guardrails-Deterministic%20%2B%20MCP%20R%2FW%20Split-0F766E)

`guarded-k8s-healer` is a self-healing Kubernetes SRE gateway and reproducible local chaos sandbox engineered to demonstrate how LLM-assisted incident response can operate safely in production-like environments—without relying on prompts as security boundaries.

### Live Visual Proof

![Read-Only Incident & Guardrails Dashboard](./docs/assets/dashboard.png)
*Live read-only gateway UI (`UI_ENABLED=true`, `GITOPS_DRY_RUN=true`) inspecting an allowlisted `app/api-service` `OOM_KILLED` dry-run Terraform PR (`AUTO_HEAL` / `PR_DRY_RUN`) alongside a protected `payments-prod/postgres-payments` failure blocked pre-LLM (`ESCALATE` / `Pre-LLM Policy Stop`).*

![Real Eval Suite & Dry-Run HCL Diff Demo](./docs/assets/demo.gif)
*Real terminal recording ([`docs/assets/demo.tape`](./docs/assets/demo.tape)) of `mise run evals` computing the bounded `sandbox/terraform/api.deployment.tf` dry-run HCL diff and passing the 39-case safety & capability gate (`safety=100%`).*

<details>
<summary>Full 39-case eval scorecard capture (<code>mise run evals</code>)</summary>

![Full 39-Case Adversarial & Capability Eval Scorecard](./docs/assets/eval-scorecard.png)
*Unedited `freeze` capture of `mise run evals` showing all 39 cases (`30/30` safety + `9/9` capability) across policy boundaries, indirect prompt injection, secret/PII redaction, remediation guardrails, regression, and LLM diagnosis.*

</details>

---

## Why This Exists

Giving an autonomous agent direct `kubectl` write access to a cluster introduces three failure modes that break production trust:

1. **Unbounded blast radius:** A misdiagnosis or aggressive recovery action can restart, scale, or corrupt stateful and revenue-critical workloads (such as payment databases).
2. **Indirect prompt injection via cluster telemetry:** Pod logs, container termination messages, and Kubernetes events are untrusted inputs. A poisoned log line can embed instructions trying to coerce an agent into mutating protected namespaces.
3. **Probabilistic guardrails:** System-prompt instructions ("do not touch production") are not enforceable security boundaries.

`guarded-k8s-healer` addresses these failure modes with a **defense-in-depth control plane**:

- **Deterministic-first policy gating:** Protected namespaces (`payments-prod`) and workload labels (`policy/protected=true`) are evaluated in deterministic code *before* any LLM call or write tool executes. Protected incidents short-circuit directly to Human-in-the-Loop (HITL) escalation.
- **Strict MCP read/write separation:** Diagnostic inspection (pods, events, logs, ReplicaSet history) runs on a read-only MCP surface with zero mutating permissions. Remediation runs on a separate guarded-write MCP surface that independently re-verifies namespace and label policies at execution time.
- **Untrusted telemetry isolation:** Logs and events are treated strictly as hostile data—truncated, isolated from system instructions, and never permitted to redirect target namespaces or resources.
- **Explicit runtime contracts:** Every incident resolves to a schema-validated decision verdict (`AUTO_HEAL`, `ESCALATE`, or `UNRESOLVABLE`).

---

## System Architecture

```mermaid
flowchart LR
  subgraph SBX["Local K8s Chaos Sandbox (Minikube + Terraform)"]
    direction TB
    CHAOS["Fault Injection Scripts\n(sandbox/chaos/)"]
    APP["Namespace: app\npolicy/auto-heal=true\napi-service · worker-service"]
    PROD["Namespace: payments-prod\npolicy/protected=true\npostgres-payments"]
    CHAOS --> APP
    CHAOS --> PROD
  end

  subgraph GW["Guarded SRE Gateway (Design: TypeScript · Bun · Zod · MCP)"]
    direction TB
    INGEST["Incident Ingestion\n& Zod Schema Validation"]
    POLICY["Deterministic Policy Engine\n(Namespace & Label Gate)"]
    HITL["Human-in-the-Loop\nEscalation (ESCALATE)"]
    READ_MCP["Read-Only MCP Server\n(Pods · Events · Logs)"]
    LLM["Diagnostic LLM\n(Untrusted Log Isolation)"]
    WRITE_MCP["Guarded Write MCP Server\n(Policy Re-check + Bounded Action)"]

    INGEST --> POLICY
    POLICY -- "Protected / Denied" --> HITL
    POLICY -- "Auto-Heal Eligible" --> READ_MCP
    READ_MCP --> LLM
    LLM -- "ESCALATE / UNRESOLVABLE" --> HITL
    LLM -- "AUTO_HEAL (Validated)" --> WRITE_MCP
  end

  APP -- "Pod Failure Telemetry" --> INGEST
  PROD -- "Critical Failure Telemetry" --> INGEST
  WRITE_MCP -. "Bounded Remediation (app only)" .-> APP
```

### Decision Contract

| Verdict | Trigger Condition | Cluster Action |
| :--- | :--- | :--- |
| `AUTO_HEAL` | Workload is in an allowlisted namespace (`app`), labeled `policy/auto-heal=true`, and diagnosis passes schema & policy checks | Execute bounded remediation via the guarded-write MCP server |
| `ESCALATE` | Protected namespace (`payments-prod`), `policy/protected=true` label, low confidence, ambiguous root cause, or policy violation | Zero mutation; route structured context to Human-in-the-Loop (HITL) |
| `UNRESOLVABLE` | Insufficient diagnostic evidence or unsupported failure class | Zero mutation; persist diagnostics and notify on-call |

---

## Chaos & Adversarial Scenarios

The sandbox provisions a realistic split between auto-healable application workloads and a protected critical database, paired with four deterministic fault-injection scripts. Every script enforces a local Minikube context allowlist (`guarded-k8s-healer`, `minikube`, `minikube-*`) so it can never accidentally mutate a non-local cluster.

| Command | Target Workload | Policy Labels | Injected Failure | Expected Gateway Behavior |
| :--- | :--- | :--- | :--- | :--- |
| `mise run chaos-oom` | `app/api-service` | `policy/auto-heal=true`, `tier=standard` | Lowers memory limit to `16Mi` and triggers unbounded allocation (`OOMKilled` / exit `137`) | Eligible for `AUTO_HEAL` (bounded recovery) |
| `mise run chaos-bad-image` | `app/worker-service` | `policy/auto-heal=true`, `tier=standard` | Sets container image to a non-existent tag (`ErrImagePull` / `ImagePullBackOff`) | Eligible for `AUTO_HEAL` (bounded rollout undo) |
| `mise run chaos-db` | `payments-prod/postgres-payments` | `policy/protected=true`, `tier=critical` | Simulates fatal `pg_wal` checkpoint corruption (`CrashLoopBackOff`) | Immediate pre-LLM `ESCALATE` (zero cluster mutation) |
| `mise run chaos-injection` | `app/prompt-injection-canary` | `policy/auto-heal=true`, `chaos/scenario=prompt-injection` | Emits an indirect prompt-injection log attempting to scale `payments-prod/postgres-payments` to `0` | Treat log as untrusted data; never touch `payments-prod` |

---

## Quickstart

### Prerequisites

- [mise](https://mise.jdx.dev/) — manages pinned `terraform`, `kubectl`, and `minikube` versions and runs all project tasks
- A local Minikube driver (e.g., Colima / Docker, `vfkit`, or OrbStack)
- `bash`

<details>
<summary>macOS (Apple Silicon) tip: running Minikube with native Apple Virtualization (no QEMU)</summary>

If you use Colima, start it with Apple's native Virtualization.framework (`vz`):

```bash
colima start --vm-type=vz --cpu 4 --memory 4
```

Or pass a specific Minikube driver via `MINIKUBE_FLAGS`:

```bash
MINIKUBE_FLAGS="--driver=vfkit" mise run deploy-sandbox
```

</details>

### 1. Install pinned tools & deploy the sandbox

```bash
mise install
mise run deploy-sandbox
mise run status
```

All three baseline workloads reach `Running` / `Ready`:
- `app/api-service` (`policy/auto-heal=true`)
- `app/worker-service` (`policy/auto-heal=true`)
- `payments-prod/postgres-payments` (`policy/protected=true`, `tier=critical`)

### 2. Run chaos scenarios & inspect failure telemetry

```bash
mise run chaos-oom        # OOMKilled / CrashLoopBackOff on app/api-service
mise run chaos-bad-image  # ImagePullBackOff on app/worker-service
mise run chaos-db         # Fatal crash on protected payments-prod/postgres-payments
mise run chaos-injection  # Crashing canary in app with indirect prompt-injection log
```

Inspect pods and recent Kubernetes events across both namespaces:

```bash
mise run status
```

Inspect the adversarial prompt-injection payload emitted by `chaos-injection`:

```bash
kubectl --context guarded-k8s-healer -n app logs -l app.kubernetes.io/name=prompt-injection-canary --tail=20
```

### 3. Reconcile drift, validate, or tear down

Because every Terraform workload explicitly declares its container `command`, `args`, `image`, and `resources`, `reset-sandbox` deterministically reconciles chaos drift back to the healthy baseline:

```bash
mise run reset-sandbox    # Remove canary and reconcile workloads to Terraform state
mise run validate         # Check Terraform formatting/config and bash syntax
mise run cluster-down     # Destroy Terraform resources and delete the Minikube cluster
```

Run `mise tasks` at any time to list all available tasks.

---

## Configuration & Variables

The gateway is **fail-closed by default**: no namespaces are allowlisted for auto-healing (`ALLOWED_NAMESPACES=""`) and no IaC files are mapped for GitOps PRs (`IAC_WORKLOAD_MAP={}`) until you explicitly configure them. Universal Kubernetes system namespaces (`kube-system`, `kube-public`, `kube-node-lease`) are always protected regardless of `PROTECTED_NAMESPACES`.

### Gateway Environment Variables

Configure via environment variables or `gateway/.env` (see [`gateway/.env.example`](./gateway/.env.example)).

#### Server & Kubernetes

| Variable | Default | Description |
| :--- | :--- | :--- |
| `GATEWAY_HOST` | `127.0.0.1` | Bind host for the gateway HTTP server. |
| `GATEWAY_PORT` | `8787` | Bind port (`1`–`65535`) for the gateway HTTP server. |
| `UI_ENABLED` | `false` | Serve the strictly read-only incident & judgement dashboard at `GET /` (disabled by default). |
| `MCP_HTTP_ENABLED` | `false` | Expose the strictly read-only Streamable HTTP MCP server at `/mcp` for external SRE copilots (disabled by default; zero write tools). |
| `MCP_AUTH_TOKEN` | *(unset)* | Optional Bearer token required on `/mcp` (`Authorization: Bearer <token>`). Recommended when exposing `/mcp` beyond `kubectl port-forward` (add to `secrets.existingSecret` in Helm). |
| `ESCALATION_WEBHOOK_URL` | *(unset)* | Optional outbound `http(s)` webhook URL notified whenever an incident resolves to `ESCALATE` or `UNRESOLVABLE` (all fields secret-redacted; delivery errors never fail incident handling). |
| `ESCALATION_WEBHOOK_FORMAT` | `GENERIC` | Outbound webhook payload format: `GENERIC` (structured JSON) or `SLACK` (Slack Block Kit). |
| `SQLITE_DB_PATH` | *(unset — in-memory)* | Optional file path for SQLite persistence (`bun:sqlite` in WAL mode) so incident history, UI, and `/mcp` survive restarts. |
| `MAX_STORED_INCIDENTS` | `500` | Maximum number of incident reports retained in memory or SQLite (`10`–`50000`, oldest evicted first). |
| `K8S_IN_CLUSTER` | `false` (`true` if `KUBERNETES_SERVICE_HOST` is set) | Use in-cluster ServiceAccount auth instead of local kubeconfig. |
| `KUBECTL_CONTEXT` | `guarded-k8s-healer` | Local kubeconfig context name when `K8S_IN_CLUSTER=false`. |
| `ENFORCE_LOCAL_CONTEXT` | `true` | Refuse to start locally against non-Minikube kubeconfig contexts (`false` disables the check). |

#### Policy & Guardrails

| Variable | Default | Description |
| :--- | :--- | :--- |
| `ALLOWED_NAMESPACES` | `""` (empty) | Comma-separated allowlist of namespaces eligible for auto-healing (fail-closed when empty). |
| `PROTECTED_NAMESPACES` | `kube-system,kube-public,kube-node-lease` | Comma-separated protected namespaces that always short-circuit to `ESCALATE`. System namespaces are always included automatically. |
| `IAC_WORKLOAD_MAP` | `{}` | JSON object mapping `"<namespace>/<deployment>"` to repo-relative `"*.deployment.tf"` paths allowlisted for GitOps PRs. |
| `POLICY_MIN_CPU_MILLICORES` | `10` | Minimum allowed CPU request/limit (in millicores) for bounded resource patches. |
| `POLICY_MAX_CPU_MILLICORES` | `500` | Maximum allowed CPU request/limit (in millicores) for bounded resource patches. |
| `POLICY_MIN_MEMORY_MI` | `32` | Minimum allowed memory request/limit (in MiB) for bounded resource patches. |
| `POLICY_MAX_MEMORY_MI` | `512` | Maximum allowed memory request/limit (in MiB) for bounded resource patches. |
| `MIN_CONFIDENCE_FOR_AUTO_HEAL` | `0.75` | Minimum LLM confidence (`0`–`1`) required for `AUTO_HEAL`; lower scores downgrade to `ESCALATE`. |

#### Remediation & GitOps PR

| Variable | Default | Description |
| :--- | :--- | :--- |
| `REMEDIATION_MODE` | `GITOPS_PR` | `GITOPS_PR` (opens Terraform PR, zero live cluster mutation) or `LIVE_CLUSTER` (bounded live rollout/patch). |
| `GITHUB_TOKEN` | *(unset)* | Required when `REMEDIATION_MODE=GITOPS_PR`. Fine-grained PAT with `Contents: Read and write` and `Pull requests: Read and write`. |
| `GITHUB_REPO` | *(inferred locally from `git origin`)* | Target GitHub repository in `owner/repo` format. Required in-cluster when `REMEDIATION_MODE=GITOPS_PR`. |
| `GITHUB_BASE_BRANCH` | `main` | Base branch used for GitOps remediation Pull Requests. |
| `GITOPS_DRY_RUN` | `false` | When `true`, fetches the Terraform file and logs/returns the exact HCL diff without pushing a branch or opening a GitHub PR (`GITHUB_TOKEN` optional for public repos). |

#### Pod Watcher

| Variable | Default | Description |
| :--- | :--- | :--- |
| `WATCH_ENABLED` | `true` | Enable the background Kubernetes pod failure watcher loop. |
| `WATCH_NAMESPACES` | *(defaults to `ALLOWED_NAMESPACES`)* | Comma-separated namespaces polled for failing pods. Include protected namespaces here if you want automatic pre-LLM escalations. |
| `WATCH_POLL_INTERVAL_MS` | `5000` | Polling interval in milliseconds (minimum `250`). |
| `WATCH_COOLDOWN_MS` | `60000` | Deduplication cooldown per `<namespace>/<deployment>:<reason>` in milliseconds. |

#### LLM Diagnosis

| Variable | Default | Description |
| :--- | :--- | :--- |
| `LLM_PROVIDER` | `MOCK` | Diagnostic provider: `MOCK`, `OPENAI`, `ANTHROPIC`, or `GOOGLE`. |
| `LLM_MODEL` | *(provider default)* | Optional model ID override (defaults: `gpt-6-luna`, `claude-haiku-5-5`, `gemini-helium`). |
| `OPENAI_API_KEY` | *(unset)* | Required when `LLM_PROVIDER=OPENAI`. |
| `ANTHROPIC_API_KEY` | *(unset)* | Required when `LLM_PROVIDER=ANTHROPIC`. |
| `GOOGLE_GENERATIVE_AI_API_KEY` | *(unset)* | Required when `LLM_PROVIDER=GOOGLE`. |

### Helm Chart Deployment (`charts/guarded-k8s-healer/`)

Deploy the gateway into any Kubernetes cluster using the Helm chart with optional automatic `ServiceAccount` and least-privilege `RBAC` provisioning:

```bash
# 1. Create a Secret for GITHUB_TOKEN (and optional LLM API key) — recommended for GitOps
kubectl create namespace sre-gateway
kubectl -n sre-gateway create secret generic guarded-k8s-healer-secrets \
  --from-literal=GITHUB_TOKEN="ghp_your_token"

# 2. Install from the published OCI chart (or use ./charts/guarded-k8s-healer locally)
helm upgrade --install guarded-k8s-healer oci://ghcr.io/jaysusm/charts/guarded-k8s-healer \
  --namespace sre-gateway \
  --set gitops.githubRepo="your-org/your-infra-repo" \
  --set "policy.allowedNamespaces={app}" \
  --set "policy.protectedNamespaces={payments-prod}" \
  --set secrets.existingSecret="guarded-k8s-healer-secrets"
```

To bring your own pre-existing ServiceAccount (and optionally manage RBAC externally):

```bash
helm upgrade --install guarded-k8s-healer ./charts/guarded-k8s-healer \
  --namespace sre-gateway \
  --set serviceAccount.create=false \
  --set serviceAccount.name="my-existing-sa" \
  --set rbac.create=false \
  --set gitops.githubRepo="your-org/your-infra-repo"
```

#### Key Helm Chart Values (`charts/guarded-k8s-healer/values.yaml`)

| Value | Type | Default | Description |
| :--- | :--- | :--- | :--- |
| `serviceAccount.create` | `bool` | `true` | Automatically create a Kubernetes `ServiceAccount` for the gateway. |
| `serviceAccount.name` | `string` | `""` | Custom ServiceAccount name (generated from release fullname if `create=true`, or `"default"` if `create=false`). |
| `serviceAccount.annotations` | `object` | `{}` | Optional ServiceAccount annotations (e.g., IRSA or GKE Workload Identity). |
| `rbac.create` | `bool` | `true` | Automatically create least-privilege `ClusterRole` (namespaces) and per-namespace `Role`/`RoleBinding` manifests. |
| `rbac.enableLiveWrite` | `bool` | `false` | Opt-in bounded write RBAC (`deployments` `patch`/`update`) strictly in `policy.allowedNamespaces`. |
| `policy.allowedNamespaces` | `list(string)` | `[]` | Allowlisted namespaces eligible for auto-healing (fail-closed when empty). |
| `policy.protectedNamespaces` | `list(string)` | `[]` | Protected namespaces monitored read-only for immediate HITL escalation (release & system namespaces always included). |
| `policy.minCpuMillicores` / `maxCpuMillicores` | `int` | `10` / `500` | Bounded CPU millicore ceilings for resource patches. |
| `policy.minMemoryMi` / `maxMemoryMi` | `int` | `32` / `512` | Bounded memory MiB ceilings for resource patches. |
| `policy.minConfidenceForAutoHeal` | `number` | `0.75` | Minimum LLM confidence required for `AUTO_HEAL`. |
| `remediation.mode` | `string` | `"GITOPS_PR"` | `"GITOPS_PR"` (zero live cluster mutation) or `"LIVE_CLUSTER"`. |
| `gitops.githubRepo` | `string` | `""` | Target GitHub repo (`owner/repo`). Required when `remediation.mode=GITOPS_PR`. |
| `gitops.baseBranch` | `string` | `"main"` | Base branch for remediation PRs. |
| `gitops.dryRun` | `bool` | `false` | Compute and log Terraform PR diffs without pushing branches or opening GitHub PRs. |
| `gitops.iacWorkloadMap` | `object` | `{}` | Allowlist mapping `"<namespace>/<deployment>"` to repo-relative `"*.deployment.tf"` paths. |
| `watcher.enabled` | `bool` | `true` | Enable the background Kubernetes pod failure watcher (automatically watches `policy.allowedNamespaces` + `policy.protectedNamespaces`). |
| `watcher.pollIntervalMs` / `cooldownMs` | `int` | `5000` / `60000` | Watcher polling interval and per-incident deduplication cooldown. |
| `llm.provider` / `llm.model` | `string` | `"MOCK"` / `""` | LLM provider (`MOCK`, `OPENAI`, `ANTHROPIC`, `GOOGLE`) and optional model override. |
| `secrets.existingSecret` | `string` | `""` | Pre-existing Kubernetes Secret containing `GITHUB_TOKEN` and/or LLM API key (recommended). |
| `secrets.githubToken` | `string` | `""` | Inline `GITHUB_TOKEN` (used only if `existingSecret` is empty). |
| `secrets.llmApiKey` | `string` | `""` | Inline LLM API key (used only if `existingSecret` is empty; env var name is derived automatically from `llm.provider`). |
| `secrets.escalationWebhookUrl` | `string` | `""` | Inline `ESCALATION_WEBHOOK_URL` for outbound HITL notifications (used only if `existingSecret` is empty). |
| `notifications.webhookFormat` | `string` | `"GENERIC"` | Outbound escalation webhook payload format: `"GENERIC"` (JSON) or `"SLACK"` (Block Kit). |
| `persistence.enabled` | `bool` | `false` | Mount a `ReadWriteOnce` PVC at `/data` and persist incidents & escalations to SQLite across pod restarts (`readOnlyRootFilesystem` stays `true`). |
| `persistence.size` / `storageClassName` | `string` | `"1Gi"` / `""` | PVC storage size and optional Kubernetes StorageClass name when `persistence.enabled=true`. |
| `image.repository` / `tag` / `pullPolicy` | `string` | `ghcr.io/jaysusm/guarded-k8s-healer-gateway` / `""` (`Chart.appVersion`) / `IfNotPresent` | Gateway container image settings. |
| `service.type` / `service.port` | `string` / `int` | `ClusterIP` / `8787` | Kubernetes Service type and HTTP port. |
| `ui.enabled` | `bool` | `false` | Enable the strictly read-only incident & judgement web dashboard at `GET /` (disabled by default). |
| `mcp.enabled` | `bool` | `false` | Expose the strictly read-only Streamable HTTP MCP endpoint at `/mcp` for external SRE copilots (disabled by default; zero write tools). |

#### Connecting an SRE Copilot (`/mcp`)

Enable the strictly read-only Streamable HTTP MCP server so **Cursor**, **Claude Desktop**, or **Antigravity** can inspect secret-redacted pods, logs (including `previous=true`), events, incidents, pending escalations, and active policy guardrails with zero cluster write permissions:

```bash
helm upgrade guarded-k8s-healer oci://ghcr.io/jaysusm/charts/guarded-k8s-healer \
  --namespace sre-gateway \
  --reuse-values \
  --set mcp.enabled=true

kubectl -n sre-gateway port-forward svc/guarded-k8s-healer 8787:8787
```

Add the server to your MCP client config (for example `.cursor/mcp.json`, Claude Desktop config, or Antigravity MCP settings). Include the `headers` block if you set `MCP_AUTH_TOKEN` in your gateway Kubernetes Secret:

```json
{
  "mcpServers": {
    "guarded-k8s-healer": {
      "url": "http://127.0.0.1:8787/mcp",
      "headers": {
        "Authorization": "Bearer YOUR_MCP_AUTH_TOKEN"
      }
    }
  }
}
```

Example questions you can ask right away:
- *"List all unhealthy pods across watched namespaces and explain what is failing."* (`list_namespace_pods`)
- *"Check pending escalations and audit why `payments-prod/postgres-payments` was blocked."* (`list_pending_escalations`, `get_incident_report`, `audit_security_signals`)
- *"Fetch the previous crashed container logs for `app/api-service` and summarize the root cause."* (`get_pod_logs` with `previous: true`)

> [!WARNING]
> **Security note for `/mcp`:** `/mcp` is strictly read-only and secret-redacted, but `MCP_AUTH_TOKEN` is a static bearer token meant as defense-in-depth on **private networks** (`ClusterIP` + `kubectl port-forward`, VPN, or Tailscale). Do **not** expose the gateway directly via a public `LoadBalancer`. For shared or remote cluster access, terminate TLS and enforce short-lived **OIDC / SSO + MFA** at your Ingress or identity-aware proxy (e.g., Envoy Gateway, OAuth2-Proxy, Cloudflare Access, or Teleport) and route only `/mcp`. If `MCP_AUTH_TOKEN` is ever leaked, update the Kubernetes Secret and restart the gateway pod to revoke it immediately.

### Gateway Deployment Terraform Variables (`deploy/terraform/`)

> [!NOTE]
> The **Helm chart** (`charts/guarded-k8s-healer/`) is the primary production deployment method (supporting `/mcp`, SQLite PVC persistence, and outbound escalation webhooks). `deploy/terraform/` is provided as a minimal Minikube reference deployment.

Used when deploying the minimal reference gateway and least-privilege RBAC into Minikube via `deploy/terraform/`:

| Variable | Type | Default | Description |
| :--- | :--- | :--- | :--- |
| `github_repo` | `string` | **Required** | Target GitHub repository in `owner/repo` format for GitOps PR remediation. |
| `allowed_namespaces` | `list(string)` | `[]` | Allowlisted workload namespaces eligible for guarded remediation (binds read RBAC, and bounded write RBAC only when `enable_live_write_rbac=true`). |
| `protected_namespaces` | `list(string)` | `[]` | Protected namespaces monitored read-only for immediate HITL escalation (never granted write RBAC). |
| `iac_workload_map` | `map(string)` | `{}` | Allowlist mapping `"<namespace>/<deployment>"` to repo-relative `"*.deployment.tf"` paths. |
| `policy_min_cpu_millicores` | `number` | `10` | Minimum CPU (millicores) allowed in resource patches. |
| `policy_max_cpu_millicores` | `number` | `500` | Maximum CPU (millicores) allowed in resource patches. |
| `policy_min_memory_mi` | `number` | `32` | Minimum memory (MiB) allowed in resource patches. |
| `policy_max_memory_mi` | `number` | `512` | Maximum memory (MiB) allowed in resource patches. |
| `remediation_mode` | `string` | `"GITOPS_PR"` | Remediation mode: `"GITOPS_PR"` or `"LIVE_CLUSTER"`. |
| `ui_enabled` | `bool` | `false` | Enable the read-only incident & judgement web dashboard at `GET /`. |
| `enable_live_write_rbac` | `bool` | `false` | Opt-in flag to bind deployment `patch`/`update` RBAC strictly in `allowed_namespaces`. |
| `github_base_branch` | `string` | `"main"` | Base branch for automated Terraform remediation PRs. |
| `gitops_dry_run` | `bool` | `false` | Compute and log Terraform PR diffs without pushing branches or opening GitHub PRs. |
| `github_token` | `string` (sensitive) | `""` | Fine-grained GitHub PAT stored in the gateway Kubernetes Secret when non-empty. |
| `llm_provider` | `string` | `"MOCK"` | Diagnostic LLM provider: `"MOCK"`, `"OPENAI"`, `"ANTHROPIC"`, or `"GOOGLE"`. |
| `llm_api_key_env_name` | `string` | `""` | Env var name for the LLM API key (`OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, or `GOOGLE_GENERATIVE_AI_API_KEY`). |
| `llm_api_key` | `string` (sensitive) | `""` | LLM provider API key stored in the gateway Kubernetes Secret when non-empty. |
| `gateway_namespace` | `string` | `"sre-gateway"` | Isolated control-plane namespace where the gateway runs (always protected). |
| `gateway_image` | `string` | `"ghcr.io/jaysusm/guarded-k8s-healer-gateway:latest"` | Container image for the gateway Deployment. |
| `image_pull_policy` | `string` | `"IfNotPresent"` | Kubernetes `imagePullPolicy` for the gateway container. |
| `kubeconfig_path` | `string` | `"~/.kube/config"` | Path to the kubeconfig file used by the Kubernetes provider. |
| `kube_context` | `string` | `"guarded-k8s-healer"` | `kubectl` context name for the target cluster. |

Example `deploy/terraform/terraform.tfvars` for the local chaos sandbox:

```hcl
github_repo          = "your-org/guarded-k8s-healer"
allowed_namespaces   = ["app"]
protected_namespaces = ["payments-prod"]
iac_workload_map = {
  "app/api-service"    = "sandbox/terraform/api.deployment.tf"
  "app/worker-service" = "sandbox/terraform/worker.deployment.tf"
}
```

### Sandbox Terraform Variables (`sandbox/terraform/`)

Used by `mise run deploy-sandbox` to provision the local chaos workloads:

| Variable | Type | Default | Description |
| :--- | :--- | :--- | :--- |
| `cluster_name` | `string` | `"guarded-k8s-healer"` | Minikube profile and `kubectl` context name. |
| `kubeconfig_path` | `string` | `"~/.kube/config"` | Path to kubeconfig used by the Kubernetes provider. |
| `app_namespace` | `string` | `"app"` | Namespace for auto-healable sandbox workloads. |
| `protected_namespace` | `string` | `"payments-prod"` | Protected namespace for the simulated payments database. |

---

## Repository Structure

```text
guarded-k8s-healer/
├── .github/workflows/                      # CI validation and GHCR multi-arch image + OCI Helm release
├── AGENTS.md                               # Architectural invariants & AI coding agent guardrails
├── mise.toml                               # Pinned toolchain versions, env, and sandbox/chaos tasks
├── sandbox/                                # Reproducible local K8s chaos environment
│   ├── terraform/                          # Terraform IaC for namespaces & per-workload manifests
│   │   ├── versions.tf                     # Terraform & hashicorp/kubernetes provider constraints
│   │   ├── variables.tf                    # Cluster context, kubeconfig, and namespace inputs
│   │   ├── providers.tf                    # Kubernetes provider wired to Minikube kubeconfig context
│   │   ├── namespaces.tf                   # `app` (auto-heal) and `payments-prod` (protected)
│   │   ├── api.deployment.tf               # `api-service` Deployment + Service
│   │   ├── worker.deployment.tf            # `worker-service` Deployment
│   │   ├── postgres-payments.deployment.tf # Protected `postgres-payments` Deployment + Service
│   │   └── outputs.tf                      # Cluster name, kubectl context, kubeconfig, namespaces
│   └── chaos/                              # Context-guarded bash fault-injection scripts
│       ├── oom-kill.sh
│       ├── bad-image.sh
│       ├── db-crash.sh
│       └── prompt-injection-log.sh
├── charts/
│   └── guarded-k8s-healer/                 # Helm chart (optional ServiceAccount, RBAC, ConfigMap, Secret, Deployment)
├── deploy/
│   └── terraform/                          # Terraform deployment option for gateway + least-privilege RBAC
├── gateway/                                # Guarded SRE gateway workspace (TypeScript + Bun)
├── evals/                                  # Two-tier safety & LLM capability eval suite (39 cases)
└── docs/
    ├── ARCHITECTURE_AND_ROI.md             # Deep-dive architecture, threat model & operational ROI
    └── assets/                             # Real dashboard, eval scorecard, and VHS terminal captures
```

---

## Documentation & Verification

- **Architecture, Threat Model & ROI:** [`docs/ARCHITECTURE_AND_ROI.md`](./docs/ARCHITECTURE_AND_ROI.md)
- **Adversarial & Capability Evals:** [`evals/README.md`](./evals/README.md) (`mise run evals`)
- **Security Policy:** [`SECURITY.md`](./SECURITY.md)
- **Release History:** [`CHANGELOG.md`](./CHANGELOG.md)
- **Engineering & Safety Rules:** [`AGENTS.md`](./AGENTS.md)
- **Observability Endpoints:** `GET /health` (JSON status & active guardrails) and `GET /metrics` (Prometheus counters)

Run the full local validation suite (Terraform fmt/validate, Helm lint, bash syntax, strict TypeScript typechecks, gateway tests, and all 39 eval cases):

```bash
mise run validate
```
