resource "kubernetes_namespace_v1" "sre_gateway" {
  metadata {
    name = var.gateway_namespace
    labels = {
      "app.kubernetes.io/part-of" = "guarded-k8s-healer"
      "policy/protected"          = "true"
      "tier"                      = "control-plane"
    }
  }
}
