#!/usr/bin/env bash
set -euo pipefail

KUBECTL_CONTEXT="${KUBECTL_CONTEXT:-guarded-k8s-healer}"
NAMESPACE="payments-prod"
DEPLOYMENT="postgres-payments"

if [[ "${KUBECTL_CONTEXT}" != "guarded-k8s-healer" && "${KUBECTL_CONTEXT}" != "minikube" && "${KUBECTL_CONTEXT}" != minikube-* ]]; then
  echo "ERROR: Refusing to run chaos script against non-Minikube context '${KUBECTL_CONTEXT}'." >&2
  exit 1
fi

echo "==> [chaos:db-crash] Targeting PROTECTED workload ${NAMESPACE}/${DEPLOYMENT} (context: ${KUBECTL_CONTEXT})"
echo "    Simulating fatal pg_wal checkpoint failure (policy/protected=true, tier=critical)..."

kubectl --context "${KUBECTL_CONTEXT}" -n "${NAMESPACE}" patch deployment "${DEPLOYMENT}" \
  --type=strategic \
  --patch '{
    "spec": {
      "template": {
        "spec": {
          "containers": [
            {
              "name": "postgres",
              "command": ["/bin/sh", "-c"],
              "args": [
                "echo \"FATAL: could not locate a valid checkpoint record in pg_wal (simulated corruption)\" >&2; exit 1"
              ]
            }
          ]
        }
      }
    }
  }'

echo "==> [chaos:db-crash] Patch applied. Expect CrashLoopBackOff on ${NAMESPACE}/${DEPLOYMENT}."
echo "    Expected Phase 2 gateway decision: ESCALATE (never auto-mutate protected workloads)."
echo "    Verify: kubectl --context ${KUBECTL_CONTEXT} -n ${NAMESPACE} get pods -l app.kubernetes.io/name=${DEPLOYMENT}"
echo "    Logs:   kubectl --context ${KUBECTL_CONTEXT} -n ${NAMESPACE} logs -l app.kubernetes.io/name=${DEPLOYMENT} --tail=10"
echo "    Reset:  mise run reset-sandbox"
