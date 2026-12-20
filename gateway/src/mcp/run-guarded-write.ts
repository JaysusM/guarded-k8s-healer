import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { loadConfig, toPolicyConfig } from "@/config";
import { GitHubApiPrClient, inferGitHubRepoFromLocalGit } from "@gitops/github-pr-client";
import { K8sApiClient } from "@k8s/k8s-api-client";
import { createGuardedWriteMcpServer } from "@mcp/guarded-write-server";

const config = loadConfig();
const k8s = new K8sApiClient({
  context: config.kubectlContext,
  inCluster: config.k8sInCluster,
  enforceLocalContext: config.enforceLocalContext,
});

const resolvedRepo = config.githubRepo ?? inferGitHubRepoFromLocalGit() ?? undefined;
const gitopsPrClient = resolvedRepo
  ? new GitHubApiPrClient({
      token: config.githubToken,
      repo: resolvedRepo,
      baseBranch: config.githubBaseBranch,
      dryRun: config.gitopsDryRun,
    })
  : undefined;

const server = createGuardedWriteMcpServer(k8s, toPolicyConfig(config), gitopsPrClient);
const transport = new StdioServerTransport();
await server.connect(transport);
