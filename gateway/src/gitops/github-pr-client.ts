import { RemediationMode, WriteOperationCode } from "@contracts/enums";
import type { GitOpsPrMetadata } from "@contracts/k8s";
import type {
  CreateRemediationPrOutcome,
  CreateRemediationPrParams,
  GitHubApiPrClientOptions,
  GitOpsPrClient,
} from "@gitops/gitops.types";
import { patchTerraformHcl } from "@gitops/terraform-patcher";
import { redactSensitiveText } from "@security/secret-redactor";

export type {
  CreateRemediationPrOutcome,
  CreateRemediationPrParams,
  GitHubApiPrClientOptions,
  GitOpsPrClient,
};

export function parseGitHubOwnerRepo(remoteUrl: string): string | null {
  const trimmed = remoteUrl.trim();
  const httpsMatch = /github\.com\/([^/\s]+)\/([^/\s]+?)(?:\.git)?$/i.exec(trimmed);
  if (httpsMatch?.[1] && httpsMatch[2]) {
    return `${httpsMatch[1]}/${httpsMatch[2]}`;
  }
  const sshMatch = /github\.com:([^/\s]+)\/([^/\s]+?)(?:\.git)?$/i.exec(trimmed);
  if (sshMatch?.[1] && sshMatch[2]) {
    return `${sshMatch[1]}/${sshMatch[2]}`;
  }
  return null;
}

export function inferGitHubRepoFromLocalGit(): string | null {
  try {
    const result = Bun.spawnSync(["git", "remote", "get-url", "origin"], {
      stdout: "pipe",
      stderr: "pipe",
    });
    if (result.exitCode !== 0) return null;
    return parseGitHubOwnerRepo(new TextDecoder().decode(result.stdout));
  } catch {
    return null;
  }
}

export function buildPrDescription(
  params: CreateRemediationPrParams,
  diff: string,
  summary: string,
): string {
  const safeRootCause = redactSensitiveText(params.rootCause).redactedText;
  const safeRationale = redactSensitiveText(params.rationale).redactedText;
  const safeSummary = redactSensitiveText(summary).redactedText;

  return [
    `## Guarded SRE Automated Remediation Proposal`,
    ``,
    `> This Pull Request was generated in **\`REMEDIATION_MODE=${RemediationMode.GITOPS_PR}\`** (zero live cluster mutation).`,
    `> Merging and running Terraform keeps Git as the single source of truth with zero configuration drift.`,
    ``,
    `| Field | Value |`,
    `| :--- | :--- |`,
    `| **Incident ID** | \`${params.incidentId}\` |`,
    `| **Target Workload** | \`${params.namespace}/${params.deployment}\` |`,
    `| **Failure Class** | \`${params.failureClass}\` |`,
    `| **Confidence** | \`${Math.round(params.confidence * 100)}%\` |`,
    `| **Terraform File** | \`${params.filePath}\` |`,
    `| **Deterministic Guardrails** | Passed namespace allowlist, \`policy/protected\` check, IaC file allowlist, and resource bounds |`,
    ``,
    `### Root Cause`,
    safeRootCause,
    ``,
    `### Proposed Change`,
    safeSummary,
    ``,
    safeRationale,
    ``,
    `### Deterministic HCL Diff`,
    "```diff",
    diff,
    "```",
  ].join("\n");
}

export class GitHubApiPrClient implements GitOpsPrClient {
  private readonly token?: string;
  private readonly repo: string;
  private readonly baseBranch: string;
  private readonly dryRun: boolean;
  private readonly apiBaseUrl: string;
  private readonly fetchImpl: typeof fetch;

  constructor(options: GitHubApiPrClientOptions) {
    const repo = options.repo.trim();
    if (!repo) {
      throw new Error("GitHubApiPrClient requires a non-empty 'repo' in 'owner/repo' format.");
    }
    this.token = options.token;
    this.repo = repo;
    this.baseBranch = options.baseBranch ?? "main";
    this.dryRun = options.dryRun ?? false;
    this.apiBaseUrl = (options.apiBaseUrl ?? "https://api.github.com").replace(/\/$/, "");
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  isConfigured(): boolean {
    return this.dryRun ? Boolean(this.repo) : Boolean(this.token && this.repo);
  }

  missingConfigReason(): string | null {
    if (!this.dryRun && !this.token) {
      return `GITHUB_TOKEN is not set (required when REMEDIATION_MODE=${RemediationMode.GITOPS_PR}).`;
    }
    return null;
  }

  private async githubRequest<T>(
    method: string,
    path: string,
    body?: Record<string, unknown>,
  ): Promise<T> {
    const headers: Record<string, string> = {
      accept: "application/vnd.github+json",
      "x-github-api-version": "2022-11-28",
      "user-agent": "guarded-k8s-healer-gateway",
    };
    if (this.token) {
      headers.authorization = `Bearer ${this.token}`;
    }
    if (body) {
      headers["content-type"] = "application/json";
    }

    const res = await this.fetchImpl(`${this.apiBaseUrl}${path}`, {
      method,
      headers,
      body: body ? JSON.stringify(body) : undefined,
    });

    if (!res.ok) {
      const errorBody = await res.text();
      throw new Error(`GitHub API ${method} ${path} failed (${res.status}): ${errorBody}`);
    }

    return (await res.json()) as T;
  }

  async createRemediationPr(
    params: CreateRemediationPrParams,
  ): Promise<CreateRemediationPrOutcome> {
    const missing = this.missingConfigReason();
    if (missing) {
      return {
        status: WriteOperationCode.CONFIG_ERROR,
        message: missing,
      };
    }

    // 1. Read current file content from base branch via GitHub Contents API
    const encodedPath = params.filePath
      .split("/")
      .map((seg) => encodeURIComponent(seg))
      .join("/");

    const contentResp = await this.githubRequest<{
      sha: string;
      content: string;
      encoding: string;
    }>("GET", `/repos/${this.repo}/contents/${encodedPath}?ref=${encodeURIComponent(this.baseBranch)}`);

    const originalContent = Buffer.from(contentResp.content, "base64").toString("utf8");
    const patched = patchTerraformHcl(params.filePath, originalContent, params.patchSpec);

    if (!patched.changed) {
      return {
        status: WriteOperationCode.NO_DIFF_NEEDED,
        message: `Terraform file '${params.filePath}' already declares the desired state; run 'terraform apply' to reconcile live drift.`,
      };
    }

    const safeDeployment = params.deployment.replace(/[^a-zA-Z0-9-]/g, "-");
    const safeIncident = params.incidentId.replace(/[^a-zA-Z0-9_-]/g, "-");
    const branchPrefix = `sre/heal-${safeDeployment}-`;
    const branch = `${branchPrefix}${safeIncident}`;

    // 2. Check if an open remediation PR already exists for this deployment (prevents duplicate PRs)
    const openPrs = await this.githubRequest<
      Array<{ number: number; html_url: string; head?: { ref?: string } }>
    >(
      "GET",
      `/repos/${this.repo}/pulls?state=open&base=${encodeURIComponent(this.baseBranch)}&per_page=100`,
    );
    const existingPr = openPrs.find((item) => item.head?.ref?.startsWith(branchPrefix));
    if (existingPr) {
      const existingBranch = existingPr.head?.ref ?? branchPrefix;
      const pr: GitOpsPrMetadata = {
        prNumber: existingPr.number,
        prUrl: existingPr.html_url,
        branch: existingBranch,
        baseBranch: this.baseBranch,
        filePath: params.filePath,
        diff: patched.diff,
      };
      return {
        status: WriteOperationCode.PR_ALREADY_OPEN,
        pr,
        message: `Remediation PR #${pr.prNumber} (${pr.prUrl}) is already open on branch '${existingBranch}' for '${params.namespace}/${params.deployment}'; skipped creating a duplicate PR.`,
      };
    }

    if (this.dryRun) {
      const pr: GitOpsPrMetadata = {
        prNumber: 0,
        prUrl: `https://github.com/${this.repo}/compare/${this.baseBranch}...${branch}`,
        branch,
        baseBranch: this.baseBranch,
        filePath: params.filePath,
        diff: patched.diff,
        dryRun: true,
      };
      console.log(
        `[gitops:dry-run] Would open PR on ${this.repo} (${this.baseBranch} <- ${branch}) patching '${params.filePath}':\n${patched.diff}`,
      );
      return {
        status: WriteOperationCode.PR_DRY_RUN,
        pr,
        message: `[DRY RUN] Simulated GitHub PR patching '${params.filePath}' on branch '${branch}' (no branch pushed, no PR opened).`,
      };
    }

    // 3. Fetch base branch HEAD SHA
    const baseRef = await this.githubRequest<{ object: { sha: string } }>(
      "GET",
      `/repos/${this.repo}/git/ref/heads/${encodeURIComponent(this.baseBranch)}`,
    );

    // 3. Create remediation branch
    await this.githubRequest("POST", `/repos/${this.repo}/git/refs`, {
      ref: `refs/heads/${branch}`,
      sha: baseRef.object.sha,
    });

    // 4. Commit updated Terraform file onto remediation branch
    const commitMessage = `fix(sre): ${patched.summary} (${params.incidentId})`;
    await this.githubRequest("PUT", `/repos/${this.repo}/contents/${encodedPath}`, {
      message: commitMessage,
      content: Buffer.from(patched.updatedContent, "utf8").toString("base64"),
      sha: contentResp.sha,
      branch,
    });

    // 5. Open Pull Request
    const title = `fix(sre): ${params.namespace}/${params.deployment} — ${params.failureClass} (${params.incidentId})`;
    const body = buildPrDescription(params, patched.diff, patched.summary);

    const prResp = await this.githubRequest<{ number: number; html_url: string }>(
      "POST",
      `/repos/${this.repo}/pulls`,
      {
        title,
        head: branch,
        base: this.baseBranch,
        body,
      },
    );

    const pr: GitOpsPrMetadata = {
      prNumber: prResp.number,
      prUrl: prResp.html_url,
      branch,
      baseBranch: this.baseBranch,
      filePath: params.filePath,
      diff: patched.diff,
    };

    return {
      status: WriteOperationCode.PR_CREATED,
      pr,
      message: `Opened GitHub PR #${pr.prNumber} (${pr.prUrl}) patching '${params.filePath}' on branch '${branch}'.`,
    };
  }
}
