output "cluster_name" {
  description = "Minikube profile name of the local cluster."
  value       = var.cluster_name
}

output "kubectl_context" {
  description = "kubectl context name for the Minikube cluster."
  value       = var.cluster_name
}

output "kubeconfig_path" {
  description = "Path to the kubeconfig file used for the Minikube cluster."
  value       = var.kubeconfig_path
}

output "namespaces" {
  description = "Provisioned sandbox namespaces."
  value = {
    app       = kubernetes_namespace_v1.app.metadata[0].name
    protected = kubernetes_namespace_v1.payments_prod.metadata[0].name
  }
}
