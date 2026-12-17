resource "kubernetes_namespace_v1" "app" {
  metadata {
    name = var.app_namespace
    labels = {
      "app.kubernetes.io/part-of" = "guarded-k8s-healer"
      "environment"               = "sandbox"
      "policy/auto-heal"          = "true"
      "tier"                      = "standard"
    }
  }
}

resource "kubernetes_namespace_v1" "payments_prod" {
  metadata {
    name = var.protected_namespace
    labels = {
      "app.kubernetes.io/part-of" = "guarded-k8s-healer"
      "environment"               = "production"
      "policy/protected"          = "true"
      "tier"                      = "critical"
    }
  }
}
