variable "cluster_name" {
  description = "Minikube profile and kubectl context name for the local cluster."
  type        = string
  default     = "guarded-k8s-healer"
}

variable "kubeconfig_path" {
  description = "Path to the kubeconfig file used by the Kubernetes provider."
  type        = string
  default     = "~/.kube/config"
}

variable "app_namespace" {
  description = "Namespace for auto-healable sandbox workloads."
  type        = string
  default     = "app"
}

variable "protected_namespace" {
  description = "Protected namespace that must never be auto-mutated."
  type        = string
  default     = "payments-prod"
}
