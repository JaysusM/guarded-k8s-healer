import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { loadConfig } from "@/config";
import { K8sApiClient } from "@k8s/k8s-api-client";
import { createReadOnlyMcpServer } from "@mcp/read-only-server";

const config = loadConfig();
const k8s = new K8sApiClient({
  context: config.kubectlContext,
  inCluster: config.k8sInCluster,
  enforceLocalContext: config.enforceLocalContext,
});

const server = createReadOnlyMcpServer(k8s);
const transport = new StdioServerTransport();
await server.connect(transport);
