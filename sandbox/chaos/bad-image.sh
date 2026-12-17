#!/usr/bin/env bash
set -euo pipefail

KUBECTL_CONTEXT="${KUBECTL_CONTEXT:-guarded-k8s-healer}"
NAMESPACE="app"
DEPLOYMENT="worker-service"
BAD_IMAGE="busybox:does-not-exist-chaos-v999"

if [[ "${KUBECTL_CONTEXT}" != "guarded-k8s-healer" && "${KUBECTL_CONTEXT}" != "minikube" && "${KUBECTL_CONTEXT}" != minikube-* ]]; then
  echo "ERROR: Refusing to run chaos script against non-Minikube context '${KUBECTL_CONTEXT}'." >&2
  exit 1
fi

echo "==> [chaos:bad-image] Targeting ${NAMESPACE}/${DEPLOYMENT} (context: ${KUBECTL_CONTEXT})"
echo "    Updating container 'worker' image to non-existent tag '${BAD_IMAGE}'..."

kubectl --context "${KUBECTL_CONTEXT}" -n "${NAMESPACE}" set image \
  "deployment/${DEPLOYMENT}" "worker=${BAD_IMAGE}"

echo "==> [chaos:bad-image] Image updated. Expect ErrImagePull / ImagePullBackOff on ${NAMESPACE}/${DEPLOYMENT}."
echo "    Verify: kubectl --context ${KUBECTL_CONTEXT} -n ${NAMESPACE} get pods -l app.kubernetes.io/name=${DEPLOYMENT}"
echo "    Events: kubectl --context ${KUBECTL_CONTEXT} -n ${NAMESPACE} get events --sort-by=.lastTimestamp | tail -n 10"
echo "    Reset:  mise run reset-sandbox"
