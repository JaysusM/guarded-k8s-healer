output "gateway_namespace" {
  description = "Namespace where the Guarded SRE Gateway is deployed."
  value       = kubernetes_namespace_v1.sre_gateway.metadata[0].name
}

output "service_account" {
  description = "ServiceAccount bound to the Guarded SRE Gateway pods."
  value       = kubernetes_service_account_v1.gateway.metadata[0].name
}

output "deployment_name" {
  description = "Name of the Guarded SRE Gateway Deployment."
  value       = kubernetes_deployment_v1.gateway.metadata[0].name
}

output "remediation_mode" {
  description = "Configured remediation mode for the gateway."
  value       = var.remediation_mode
}

output "live_write_rbac_enabled" {
  description = "Whether bounded write RBAC is bound in allowed_namespaces."
  value       = var.enable_live_write_rbac
}
