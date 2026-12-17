locals {
  postgres_labels = {
    "app.kubernetes.io/part-of"   = "guarded-k8s-healer"
    "app.kubernetes.io/name"      = "postgres-payments"
    "app.kubernetes.io/component" = "database"
    "policy/protected"            = "true"
    "tier"                        = "critical"
  }
}

# ------------------------------------------------------------------------------
# payments-prod / postgres-payments (protected critical database)
# ------------------------------------------------------------------------------
resource "kubernetes_deployment_v1" "postgres_payments" {
  metadata {
    name      = "postgres-payments"
    namespace = kubernetes_namespace_v1.payments_prod.metadata[0].name
    labels    = local.postgres_labels
  }

  spec {
    replicas = 1

    strategy {
      type = "Recreate"
    }

    selector {
      match_labels = {
        "app.kubernetes.io/name" = "postgres-payments"
      }
    }

    template {
      metadata {
        labels = local.postgres_labels
      }

      spec {
        container {
          name              = "postgres"
          image             = "postgres:16-alpine"
          image_pull_policy = "IfNotPresent"
          command           = ["docker-entrypoint.sh"]
          args              = ["postgres"]

          port {
            name           = "postgres"
            container_port = 5432
          }

          env {
            name  = "POSTGRES_USER"
            value = "payments"
          }
          env {
            name  = "POSTGRES_PASSWORD"
            value = "sandbox-local-only"
          }
          env {
            name  = "POSTGRES_DB"
            value = "payments"
          }
          env {
            name  = "PGDATA"
            value = "/var/lib/postgresql/data/pgdata"
          }

          resources {
            requests = {
              cpu    = "50m"
              memory = "128Mi"
            }
            limits = {
              cpu    = "250m"
              memory = "256Mi"
            }
          }

          readiness_probe {
            exec {
              command = ["pg_isready", "-U", "payments", "-d", "payments"]
            }
            initial_delay_seconds = 5
            period_seconds        = 5
          }

          volume_mount {
            name       = "pgdata"
            mount_path = "/var/lib/postgresql/data"
          }
        }

        volume {
          name = "pgdata"
          empty_dir {}
        }
      }
    }
  }
}

resource "kubernetes_service_v1" "postgres_payments" {
  metadata {
    name      = "postgres-payments"
    namespace = kubernetes_namespace_v1.payments_prod.metadata[0].name
    labels    = local.postgres_labels
  }

  spec {
    type = "ClusterIP"

    selector = {
      "app.kubernetes.io/name" = "postgres-payments"
    }

    port {
      name        = "postgres"
      port        = 5432
      target_port = "postgres"
    }
  }
}
