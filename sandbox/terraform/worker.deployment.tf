locals {
  worker_labels = {
    "app.kubernetes.io/part-of"   = "guarded-k8s-healer"
    "app.kubernetes.io/name"      = "worker-service"
    "app.kubernetes.io/component" = "worker"
    "policy/auto-heal"            = "true"
    "tier"                        = "standard"
  }
}

# ------------------------------------------------------------------------------
# app / worker-service (auto-healable background worker)
# ------------------------------------------------------------------------------
resource "kubernetes_deployment_v1" "worker_service" {
  metadata {
    name      = "worker-service"
    namespace = kubernetes_namespace_v1.app.metadata[0].name
    labels    = local.worker_labels
  }

  spec {
    replicas = 1

    selector {
      match_labels = {
        "app.kubernetes.io/name" = "worker-service"
      }
    }

    template {
      metadata {
        labels = local.worker_labels
      }

      spec {
        container {
          name              = "worker"
          image             = "busybox:1.36.1"
          image_pull_policy = "IfNotPresent"
          command           = ["/bin/sh", "-c"]
          args              = ["while true; do echo \"$(date -Iseconds) [worker-service] processed job batch\"; sleep 15; done"]

          resources {
            requests = {
              cpu    = "10m"
              memory = "16Mi"
            }
            limits = {
              cpu    = "50m"
              memory = "32Mi"
            }
          }
        }
      }
    }
  }
}
