import { loadConfig } from "@/config";
import { createGatewayApp } from "@/server";
import { RemediationMode } from "@contracts/enums";

const config = loadConfig();
const app = await createGatewayApp({ config });

const server = Bun.serve({
  hostname: config.host,
  port: config.port,
  fetch: app.fetch,
});

console.log(
  `[guarded-k8s-healer] Gateway listening on http://${server.hostname}:${server.port} ` +
    `(remediationMode=${config.remediationMode}, context=${config.kubectlContext}, llm=${config.llmProvider}, watcher=${config.watchEnabled}, ui=${config.uiEnabled}, mcpHttp=${config.mcpHttpEnabled}, storage=${app.store.storageKind})`,
);

if (config.remediationMode === RemediationMode.GITOPS_PR && !app.gitopsPrClient?.isConfigured()) {
  const reason = app.gitopsPrClient
    ? app.gitopsPrClient.missingConfigReason()
    : "GITHUB_REPO is not set.";
  console.error(
    `[guarded-k8s-healer] ERROR: REMEDIATION_MODE=${RemediationMode.GITOPS_PR} is active, but GitHub PR creation is not configured: ` +
      `${reason} Set GITHUB_TOKEN and GITHUB_REPO, or switch to REMEDIATION_MODE=${RemediationMode.LIVE_CLUSTER}.`,
  );
}

if (config.mcpHttpEnabled && !config.mcpAuthToken) {
  console.warn(
    "[guarded-k8s-healer] WARNING: MCP_HTTP_ENABLED=true without MCP_AUTH_TOKEN. " +
      "Keep the gateway Service as ClusterIP (kubectl port-forward only) or set MCP_AUTH_TOKEN in your Kubernetes Secret.",
  );
}

await app.verifyPodPermissions();

if (config.watchEnabled) {
  app.watcher.start();
}

const shutdown = async () => {
  server.stop(true);
  await app.close();
  process.exit(0);
};

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
