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
echo "    Lowering memory limit to 16Mi and injecting an unbounded memory allocation loop..."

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
                "echo \"[api-service] starting under simulated memory leak...\"; awk '\''BEGIN { s = \"x\"; while (1) { s = s s } }'\''"
              ],
              "resources": {
                "requests": { "cpu": "25m", "memory": "16Mi" },
                "limits": { "cpu": "100m", "memory": "16Mi" }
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
