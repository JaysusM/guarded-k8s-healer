locals {
  gateway_labels = {
    "app.kubernetes.io/part-of"   = "guarded-k8s-healer"
    "app.kubernetes.io/name"      = "guarded-k8s-healer"
    "app.kubernetes.io/component" = "gateway"
    "policy/protected"            = "true"
  }

  gateway_secret_data = merge(
    var.github_token != "" ? { GITHUB_TOKEN = var.github_token } : {},
    var.llm_api_key != "" && var.llm_api_key_env_name != "" ? {
      (var.llm_api_key_env_name) = var.llm_api_key
    } : {},
  )
}

resource "kubernetes_config_map_v1" "gateway_config" {
  metadata {
    name      = "guarded-k8s-healer-config"
    namespace = kubernetes_namespace_v1.sre_gateway.metadata[0].name
    labels    = local.gateway_labels
  }

  data = {
    GATEWAY_HOST              = "0.0.0.0"
    GATEWAY_PORT              = "8787"
    UI_ENABLED                = tostring(var.ui_enabled)
    K8S_IN_CLUSTER            = "true"
    REMEDIATION_MODE          = var.remediation_mode
    ALLOWED_NAMESPACES        = join(",", var.allowed_namespaces)
    PROTECTED_NAMESPACES      = join(",", distinct(concat(var.protected_namespaces, [var.gateway_namespace, "kube-system", "kube-public", "kube-node-lease"])))
    POLICY_MIN_CPU_MILLICORES = tostring(var.policy_min_cpu_millicores)
    POLICY_MAX_CPU_MILLICORES = tostring(var.policy_max_cpu_millicores)
    POLICY_MIN_MEMORY_MI      = tostring(var.policy_min_memory_mi)
    POLICY_MAX_MEMORY_MI      = tostring(var.policy_max_memory_mi)
    WATCH_ENABLED             = "true"
    WATCH_NAMESPACES          = join(",", distinct(concat(var.allowed_namespaces, var.protected_namespaces)))
    WATCH_POLL_INTERVAL_MS    = "5000"
    WATCH_COOLDOWN_MS         = "60000"
    LLM_PROVIDER              = var.llm_provider
    GITHUB_REPO               = var.github_repo
    GITHUB_BASE_BRANCH        = var.github_base_branch
    GITOPS_DRY_RUN            = tostring(var.gitops_dry_run)
    IAC_WORKLOAD_MAP          = jsonencode(var.iac_workload_map)
  }
}

resource "kubernetes_secret_v1" "gateway_secrets" {
  count = length(local.gateway_secret_data) > 0 ? 1 : 0

  metadata {
    name      = "guarded-k8s-healer-secrets"
    namespace = kubernetes_namespace_v1.sre_gateway.metadata[0].name
    labels    = local.gateway_labels
  }

  type = "Opaque"
  data = local.gateway_secret_data
}

resource "kubernetes_deployment_v1" "gateway" {
  metadata {
    name      = "guarded-k8s-healer"
    namespace = kubernetes_namespace_v1.sre_gateway.metadata[0].name
    labels    = local.gateway_labels
  }

  spec {
    replicas = 1

    selector {
      match_labels = {
        "app.kubernetes.io/name" = "guarded-k8s-healer"
      }
    }

    template {
      metadata {
        labels = local.gateway_labels
      }

      spec {
        service_account_name            = kubernetes_service_account_v1.gateway.metadata[0].name
        automount_service_account_token = true

        security_context {
          run_as_non_root = true
          run_as_user     = 1000
          run_as_group    = 1000

          seccomp_profile {
            type = "RuntimeDefault"
          }
        }

        container {
          name              = "gateway"
          image             = var.gateway_image
          image_pull_policy = var.image_pull_policy
          command           = ["bun"]
          args              = ["src/index.ts"]

          port {
            name           = "http"
            container_port = 8787
          }

          env_from {
            config_map_ref {
              name = kubernetes_config_map_v1.gateway_config.metadata[0].name
            }
          }

          env_from {
            secret_ref {
              name     = "guarded-k8s-healer-secrets"
              optional = true
            }
          }

          security_context {
            allow_privilege_escalation = false
            read_only_root_filesystem  = true

            capabilities {
              drop = ["ALL"]
            }
          }

          resources {
            requests = {
              cpu    = "50m"
              memory = "64Mi"
            }
            limits = {
              cpu    = "250m"
              memory = "256Mi"
            }
          }

          readiness_probe {
            http_get {
              path = "/health"
              port = "http"
            }
            initial_delay_seconds = 3
            period_seconds        = 10
          }

          liveness_probe {
            http_get {
              path = "/health"
              port = "http"
            }
            initial_delay_seconds = 5
            period_seconds        = 15
          }
        }
      }
    }
  }
}

resource "kubernetes_service_v1" "gateway" {
  metadata {
    name      = "guarded-k8s-healer"
    namespace = kubernetes_namespace_v1.sre_gateway.metadata[0].name
    labels    = local.gateway_labels
  }

  spec {
    type = "ClusterIP"

    selector = {
      "app.kubernetes.io/name" = "guarded-k8s-healer"
    }

    port {
      name        = "http"
      port        = 8787
      target_port = "http"
    }
  }
}
