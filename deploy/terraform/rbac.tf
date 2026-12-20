locals {
  gateway_rbac_labels = {
    "app.kubernetes.io/name"    = "guarded-k8s-healer"
    "app.kubernetes.io/part-of" = "guarded-k8s-healer"
  }
}

resource "kubernetes_service_account_v1" "gateway" {
  metadata {
    name      = "guarded-k8s-healer"
    namespace = kubernetes_namespace_v1.sre_gateway.metadata[0].name
    labels    = local.gateway_rbac_labels
  }

  automount_service_account_token = true
}

# ------------------------------------------------------------------------------
# Least-privilege READ-ONLY RBAC (default for REMEDIATION_MODE=gitops_pr)
# ------------------------------------------------------------------------------
resource "kubernetes_cluster_role_v1" "namespace_reader" {
  metadata {
    name   = "guarded-k8s-healer-namespace-reader"
    labels = local.gateway_rbac_labels
  }

  rule {
    api_groups = [""]
    resources  = ["namespaces"]
    verbs      = ["get", "list"]
  }
}

resource "kubernetes_cluster_role_binding_v1" "namespace_reader" {
  metadata {
    name   = "guarded-k8s-healer-namespace-reader"
    labels = local.gateway_rbac_labels
  }

  role_ref {
    api_group = "rbac.authorization.k8s.io"
    kind      = "ClusterRole"
    name      = kubernetes_cluster_role_v1.namespace_reader.metadata[0].name
  }

  subject {
    kind      = "ServiceAccount"
    name      = kubernetes_service_account_v1.gateway.metadata[0].name
    namespace = kubernetes_namespace_v1.sre_gateway.metadata[0].name
  }
}

resource "kubernetes_role_v1" "target_reader" {
  for_each = toset(var.allowed_namespaces)

  metadata {
    name      = "guarded-k8s-healer-reader"
    namespace = each.value
    labels    = local.gateway_rbac_labels
  }

  rule {
    api_groups = [""]
    resources  = ["pods", "pods/log", "events"]
    verbs      = ["get", "list", "watch"]
  }

  rule {
    api_groups = ["apps"]
    resources  = ["deployments", "replicasets"]
    verbs      = ["get", "list", "watch"]
  }
}

resource "kubernetes_role_binding_v1" "target_reader" {
  for_each = toset(var.allowed_namespaces)

  metadata {
    name      = "guarded-k8s-healer-reader"
    namespace = each.value
    labels    = local.gateway_rbac_labels
  }

  role_ref {
    api_group = "rbac.authorization.k8s.io"
    kind      = "Role"
    name      = kubernetes_role_v1.target_reader[each.key].metadata[0].name
  }

  subject {
    kind      = "ServiceAccount"
    name      = kubernetes_service_account_v1.gateway.metadata[0].name
    namespace = kubernetes_namespace_v1.sre_gateway.metadata[0].name
  }
}

# Read-only visibility in protected namespaces (allows pre-LLM HITL escalation; ZERO write verbs)
resource "kubernetes_role_v1" "protected_observer" {
  for_each = toset(var.protected_namespaces)

  metadata {
    name      = "guarded-k8s-healer-protected-observer"
    namespace = each.value
    labels    = local.gateway_rbac_labels
  }

  rule {
    api_groups = [""]
    resources  = ["pods", "events"]
    verbs      = ["get", "list", "watch"]
  }

  rule {
    api_groups = ["apps"]
    resources  = ["deployments"]
    verbs      = ["get", "list"]
  }
}

resource "kubernetes_role_binding_v1" "protected_observer" {
  for_each = toset(var.protected_namespaces)

  metadata {
    name      = "guarded-k8s-healer-protected-observer"
    namespace = each.value
    labels    = local.gateway_rbac_labels
  }

  role_ref {
    api_group = "rbac.authorization.k8s.io"
    kind      = "Role"
    name      = kubernetes_role_v1.protected_observer[each.key].metadata[0].name
  }

  subject {
    kind      = "ServiceAccount"
    name      = kubernetes_service_account_v1.gateway.metadata[0].name
    namespace = kubernetes_namespace_v1.sre_gateway.metadata[0].name
  }
}

# ------------------------------------------------------------------------------
# Opt-in bounded WRITE RBAC — strictly scoped to var.allowed_namespaces ONLY
# Never bound to var.protected_namespaces or cluster-wide.
# ------------------------------------------------------------------------------
resource "kubernetes_role_v1" "target_bounded_writer" {
  for_each = var.enable_live_write_rbac ? toset(var.allowed_namespaces) : toset([])

  metadata {
    name      = "guarded-k8s-healer-bounded-writer"
    namespace = each.value
    labels    = local.gateway_rbac_labels
  }

  rule {
    api_groups = ["apps"]
    resources  = ["deployments"]
    verbs      = ["patch", "update"]
  }
}

resource "kubernetes_role_binding_v1" "target_bounded_writer" {
  for_each = var.enable_live_write_rbac ? toset(var.allowed_namespaces) : toset([])

  metadata {
    name      = "guarded-k8s-healer-bounded-writer"
    namespace = each.value
    labels    = local.gateway_rbac_labels
  }

  role_ref {
    api_group = "rbac.authorization.k8s.io"
    kind      = "Role"
    name      = kubernetes_role_v1.target_bounded_writer[each.key].metadata[0].name
  }

  subject {
    kind      = "ServiceAccount"
    name      = kubernetes_service_account_v1.gateway.metadata[0].name
    namespace = kubernetes_namespace_v1.sre_gateway.metadata[0].name
  }
}
