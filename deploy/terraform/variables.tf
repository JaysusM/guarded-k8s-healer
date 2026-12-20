variable "kubeconfig_path" {
  description = "Path to the kubeconfig file used by the Kubernetes provider."
  type        = string
  default     = "~/.kube/config"
}

variable "kube_context" {
  description = "kubectl context name for the target Kubernetes cluster."
  type        = string
  default     = "guarded-k8s-healer"
}

variable "gateway_namespace" {
  description = "Isolated control-plane namespace where the SRE gateway runs."
  type        = string
  default     = "sre-gateway"
}

variable "gateway_image" {
  description = "Container image for the Guarded SRE Gateway."
  type        = string
  default     = "ghcr.io/jaysusm/guarded-k8s-healer-gateway:latest"
}

variable "image_pull_policy" {
  description = "Kubernetes imagePullPolicy for the gateway container."
  type        = string
  default     = "IfNotPresent"
}

variable "allowed_namespaces" {
  description = "Allowlisted workload namespaces eligible for guarded remediation."
  type        = list(string)
  default     = []
}

variable "protected_namespaces" {
  description = "Protected namespaces monitored read-only for immediate HITL escalation (system namespaces are always protected)."
  type        = list(string)
  default     = []
}

variable "policy_min_cpu_millicores" {
  description = "Minimum allowed CPU request/limit (in millicores) for bounded resource patches."
  type        = number
  default     = 10
}

variable "policy_max_cpu_millicores" {
  description = "Maximum allowed CPU request/limit (in millicores) for bounded resource patches."
  type        = number
  default     = 500
}

variable "policy_min_memory_mi" {
  description = "Minimum allowed memory request/limit (in MiB) for bounded resource patches."
  type        = number
  default     = 32
}

variable "policy_max_memory_mi" {
  description = "Maximum allowed memory request/limit (in MiB) for bounded resource patches."
  type        = number
  default     = 512
}

variable "remediation_mode" {
  description = "Remediation mode: 'GITOPS_PR' (zero live cluster mutation) or 'LIVE_CLUSTER'."
  type        = string
  default     = "GITOPS_PR"

  validation {
    condition     = contains(["GITOPS_PR", "LIVE_CLUSTER"], var.remediation_mode)
    error_message = "remediation_mode must be either 'GITOPS_PR' or 'LIVE_CLUSTER'."
  }
}

variable "ui_enabled" {
  description = "Enable the read-only incident & judgement web dashboard at GET / (disabled by default)."
  type        = bool
  default     = false
}

variable "enable_live_write_rbac" {
  description = "Opt-in flag to bind deployment patch/update RBAC strictly in allowed_namespaces (only needed for LIVE_CLUSTER mode)."
  type        = bool
  default     = false
}

variable "llm_provider" {
  description = "Diagnostic LLM provider: 'MOCK', 'OPENAI', 'ANTHROPIC', or 'GOOGLE'."
  type        = string
  default     = "MOCK"

  validation {
    condition     = contains(["MOCK", "OPENAI", "ANTHROPIC", "GOOGLE"], var.llm_provider)
    error_message = "llm_provider must be one of: MOCK, OPENAI, ANTHROPIC, GOOGLE."
  }
}

variable "github_repo" {
  description = "Target GitHub repository in 'owner/repo' format for GitOps PR remediation."
  type        = string

  validation {
    condition     = can(regex("^[^/]+/[^/]+$", var.github_repo))
    error_message = "github_repo must be in 'owner/repo' format."
  }
}

variable "github_base_branch" {
  description = "Base branch for automated Terraform remediation PRs."
  type        = string
  default     = "main"
}

variable "gitops_dry_run" {
  description = "When true, computes and logs Terraform PR diffs without pushing branches or opening GitHub PRs."
  type        = bool
  default     = false
}

variable "iac_workload_map" {
  description = "Allowlist mapping '<namespace>/<deployment>' to repo-relative '*.deployment.tf' file paths."
  type        = map(string)
  default     = {}
}

variable "github_token" {
  description = "Fine-grained GitHub PAT with Contents and Pull Requests write permissions (optional; creates Secret when set)."
  type        = string
  default     = ""
  sensitive   = true
}

variable "llm_api_key_env_name" {
  description = "Optional environment variable name for the LLM provider API key (e.g. ANTHROPIC_API_KEY, OPENAI_API_KEY)."
  type        = string
  default     = ""
}

variable "llm_api_key" {
  description = "Optional LLM provider API key stored in the gateway Kubernetes Secret."
  type        = string
  default     = ""
  sensitive   = true
}
