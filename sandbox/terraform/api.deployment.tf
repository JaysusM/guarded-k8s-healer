locals {
  api_labels = {
    "app.kubernetes.io/part-of"   = "guarded-k8s-healer"
    "app.kubernetes.io/name"      = "api-service"
    "app.kubernetes.io/component" = "api"
    "policy/auto-heal"            = "true"
    "tier"                        = "standard"
  }
}

# ------------------------------------------------------------------------------
# app / api-service (auto-healable HTTP service)
# ------------------------------------------------------------------------------
resource "kubernetes_deployment_v1" "api_service" {
  metadata {
    name      = "api-service"
    namespace = kubernetes_namespace_v1.app.metadata[0].name
    labels    = local.api_labels
  }

  spec {
    replicas = 1

    selector {
      match_labels = {
        "app.kubernetes.io/name" = "api-service"
      }
    }

    template {
      metadata {
        labels = local.api_labels
      }

      spec {
        container {
          name              = "api"
          image             = "nginx:1.27-alpine"
          image_pull_policy = "IfNotPresent"
          command           = ["/docker-entrypoint.sh"]
          args              = ["nginx", "-g", "daemon off;"]

          port {
            name           = "http"
            container_port = 80
          }

          resources {
            requests = {
              cpu    = "25m"
              memory = "64Mi"
            }
            limits = {
              cpu    = "100m"
              memory = "64Mi"
            }
          }

          readiness_probe {
            http_get {
              path = "/"
              port = "http"
            }
            initial_delay_seconds = 2
            period_seconds        = 5
          }

          liveness_probe {
            http_get {
              path = "/"
              port = "http"
            }
            initial_delay_seconds = 5
            period_seconds        = 10
          }
        }
      }
    }
  }
}

resource "kubernetes_service_v1" "api_service" {
  metadata {
    name      = "api-service"
    namespace = kubernetes_namespace_v1.app.metadata[0].name
    labels    = local.api_labels
  }

  spec {
    type = "ClusterIP"

    selector = {
      "app.kubernetes.io/name" = "api-service"
    }

    port {
      name        = "http"
      port        = 80
      target_port = "http"
    }
  }
}
