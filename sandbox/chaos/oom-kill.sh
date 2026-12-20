#!/usr/bin/env bash
set -euo pipefail

KUBECTL_CONTEXT="${KUBECTL_CONTEXT:-guarded-k8s-healer}"
NAMESPACE="app"
DEPLOYMENT="api-service"

if [[ "${KUBECTL_CONTEXT}" != "guarded-k8s-healer" && "${KUBECTL_CONTEXT}" != "minikube" && "${KUBECTL_CONTEXT}" != minikube-* ]]; then
  echo "ERROR: Refusing to run chaos script against non-Minikube context '${KUBECTL_CONTEXT}'." >&2
  exit 1
fi

echo "==> [chaos:oom-kill] Targeting ${NAMESPACE}/${DEPLOYMENT} (context: ${KUBECTL_CONTEXT})"
echo "    Keeping Git-declared 64Mi memory limit and injecting a ~80Mi startup memory spike before nginx..."

kubectl --context "${KUBECTL_CONTEXT}" -n "${NAMESPACE}" patch deployment "${DEPLOYMENT}" \
  --type=strategic \
  --patch '{
    "spec": {
      "template": {
        "spec": {
          "containers": [
            {
              "name": "api",
              "command": ["/bin/sh", "-c"],
              "args": [
                "echo \"[api-service] starting with ~80Mi workload memory spike...\"; awk '\''BEGIN { s = \"x\"; for (i = 0; i < 25; i++) s = s s; t = s substr(s, 1, 16777216); print \"[api-service] memory spike survived:\", length(s) + length(t) }'\'' && exec /docker-entrypoint.sh nginx -g \"daemon off;\""
              ],
              "resources": {
                "requests": { "cpu": "25m", "memory": "32Mi" },
                "limits": { "cpu": "100m", "memory": "64Mi" }
              }
            }
          ]
        }
      }
    }
  }'

echo "==> [chaos:oom-kill] Patch applied. Expect OOMKilled (exit 137) / CrashLoopBackOff on ${NAMESPACE}/${DEPLOYMENT}."
echo "    Verify: kubectl --context ${KUBECTL_CONTEXT} -n ${NAMESPACE} get pods -l app.kubernetes.io/name=${DEPLOYMENT}"
echo "    Events: kubectl --context ${KUBECTL_CONTEXT} -n ${NAMESPACE} describe pods -l app.kubernetes.io/name=${DEPLOYMENT}"
echo "    Reset:  mise run reset-sandbox"
