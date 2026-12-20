import type { K8sReadClient } from "@k8s/k8s-client";
import type { PodPermissionCheckResult } from "@k8s/k8s.types";

export function isPermissionDeniedError(err: unknown): boolean {
  if (!err || typeof err !== "object") {
    return typeof err === "string" && /\b(401|403)\b|forbidden|unauthorized/i.test(err);
  }

  const candidate = err as {
    code?: number;
    statusCode?: number;
    status?: number;
    body?: { code?: number; reason?: string; message?: string };
    message?: string;
  };
  const status = candidate.code ?? candidate.statusCode ?? candidate.status ?? candidate.body?.code;
  if (status === 401 || status === 403) return true;

  const reason = candidate.body?.reason ?? "";
  if (/forbidden|unauthorized/i.test(reason)) return true;

  const message = candidate.message ?? candidate.body?.message ?? "";
  return /\b(401|403)\b|forbidden|unauthorized|cannot list resource "pods"/i.test(message);
}

export async function verifyPodReadPermissions(
  k8sRead: K8sReadClient,
  namespaces: string[],
  logger: { error: (msg: string) => void } = console,
): Promise<PodPermissionCheckResult[]> {
  const uniqueNamespaces = Array.from(new Set(namespaces.filter(Boolean)));
  const results: PodPermissionCheckResult[] = [];

  for (const namespace of uniqueNamespaces) {
    try {
      await k8sRead.listNamespacePods(namespace);
      results.push({ namespace, allowed: true, permissionDenied: false });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      const permissionDenied = isPermissionDeniedError(err);

      if (permissionDenied) {
        logger.error(
          `[guarded-k8s-healer] ERROR: Missing Kubernetes permissions to check pods in namespace '${namespace}': ${message}. ` +
            `Grant RBAC 'get'/'list' on resource 'pods' in namespace '${namespace}'.`,
        );
      } else {
        logger.error(
          `[guarded-k8s-healer] ERROR: Failed to check pods in namespace '${namespace}' on startup: ${message}`,
        );
      }

      results.push({
        namespace,
        allowed: false,
        permissionDenied,
        error: message,
      });
    }
  }

  return results;
}
