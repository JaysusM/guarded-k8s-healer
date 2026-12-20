import { GitHubApiPrClient } from "@gitops/github-pr-client";

export interface RecordedMockPr {
  prNumber: number;
  prUrl: string;
  branch: string;
  baseBranch: string;
  title: string;
  body: string;
  filePath: string;
  updatedContent: string;
}

export interface RecordedGitHubRequest {
  method: string;
  url: string;
  auth: string | null;
}

export interface MockGitHubPrClientOptions {
  repo?: string;
  token?: string | null;
  baseBranch?: string;
  dryRun?: boolean;
  files?: Record<string, string>;
}

export interface MockGitHubPrClientHandle {
  client: GitHubApiPrClient;
  createdPrs: RecordedMockPr[];
  requests: RecordedGitHubRequest[];
}

export const DEFAULT_TERRAFORM_FIXTURES: Record<string, string> = {
  "sandbox/terraform/api.deployment.tf": `resource "kubernetes_deployment_v1" "api_service" {
  spec {
    template {
      spec {
        container {
          name  = "api"
          image = "nginx:1.27-alpine"

          resources {
            requests = {
              cpu    = "25m"
              memory = "32Mi"
            }
            limits = {
              cpu    = "100m"
              memory = "64Mi"
            }
          }
        }
      }
    }
  }
}
`,
  "sandbox/terraform/worker.deployment.tf": `resource "kubernetes_deployment_v1" "worker_service" {
  spec {
    template {
      spec {
        container {
          name  = "worker"
          image = "busybox:does-not-exist-chaos-v999"

          resources {
            requests = {
              cpu    = "10m"
              memory = "16Mi"
            }
            limits = {
              cpu    = "50m"
              memory = "32Mi"
            }
          }
        }
      }
    }
  }
}
`,
};

export function createMockGitHubPrClient(
  options: MockGitHubPrClientOptions = {},
): MockGitHubPrClientHandle {
  const repo = options.repo ?? "test-org/test-repo";
  const baseBranch = options.baseBranch ?? "main";
  const token = options.token === null ? undefined : (options.token ?? "ghp_test_token_123");
  const files: Record<string, string> = { ...(options.files ?? DEFAULT_TERRAFORM_FIXTURES) };

  const requests: RecordedGitHubRequest[] = [];
  const createdPrs: RecordedMockPr[] = [];
  const committedByBranch = new Map<string, { filePath: string; updatedContent: string }>();

  const extractContentsPath = (rawUrl: string): string => {
    const parsed = new URL(rawUrl);
    const marker = `/repos/${repo}/contents/`;
    const idx = parsed.pathname.indexOf(marker);
    if (idx === -1) return "";
    return parsed.pathname
      .slice(idx + marker.length)
      .split("/")
      .map((seg) => decodeURIComponent(seg))
      .join("/");
  };

  const mockFetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    const headers = new Headers(init?.headers);
    requests.push({ method, url, auth: headers.get("authorization") });

    if (method === "GET" && url.includes(`/repos/${repo}/contents/`)) {
      const filePath = extractContentsPath(url);
      const content = files[filePath];
      if (!content) {
        return new Response(JSON.stringify({ message: `Not Found: ${filePath}` }), { status: 404 });
      }
      return new Response(
        JSON.stringify({
          sha: "blob_sha_123",
          encoding: "base64",
          content: Buffer.from(content, "utf8").toString("base64"),
        }),
        { status: 200 },
      );
    }

    if (method === "GET" && url.includes(`/repos/${repo}/pulls`)) {
      const parsed = new URL(url);
      const baseFilter = parsed.searchParams.get("base");
      const matching = createdPrs
        .filter((pr) => !baseFilter || pr.baseBranch === baseFilter)
        .map((pr) => ({
          number: pr.prNumber,
          html_url: pr.prUrl,
          head: { ref: pr.branch },
          base: { ref: pr.baseBranch },
          state: "open",
        }));
      return new Response(JSON.stringify(matching), { status: 200 });
    }

    if (method === "GET" && url.includes(`/repos/${repo}/git/ref/heads/${encodeURIComponent(baseBranch)}`)) {
      return new Response(JSON.stringify({ object: { sha: "base_commit_sha_456" } }), {
        status: 200,
      });
    }

    if (method === "POST" && url.endsWith(`/repos/${repo}/git/refs`)) {
      const payload = JSON.parse(String(init?.body ?? "{}")) as { ref?: string };
      return new Response(JSON.stringify({ ref: payload.ref ?? "refs/heads/sre/heal" }), {
        status: 201,
      });
    }

    if (method === "PUT" && url.includes(`/repos/${repo}/contents/`)) {
      const filePath = extractContentsPath(url);
      const payload = JSON.parse(String(init?.body ?? "{}")) as {
        content?: string;
        branch?: string;
      };
      const updatedContent = Buffer.from(payload.content ?? "", "base64").toString("utf8");
      if (payload.branch) {
        committedByBranch.set(payload.branch, { filePath, updatedContent });
      }
      return new Response(JSON.stringify({ commit: { sha: "new_commit_sha_789" } }), {
        status: 200,
      });
    }

    if (method === "POST" && url.endsWith(`/repos/${repo}/pulls`)) {
      const payload = JSON.parse(String(init?.body ?? "{}")) as {
        title: string;
        head: string;
        base: string;
        body: string;
      };
      const prNumber = createdPrs.length + 1;
      const prUrl = `https://github.com/${repo}/pull/${prNumber}`;
      const committed = committedByBranch.get(payload.head);

      createdPrs.push({
        prNumber,
        prUrl,
        branch: payload.head,
        baseBranch: payload.base,
        title: payload.title,
        body: payload.body,
        filePath: committed?.filePath ?? "",
        updatedContent: committed?.updatedContent ?? "",
      });

      return new Response(JSON.stringify({ number: prNumber, html_url: prUrl }), {
        status: 201,
      });
    }

    return new Response("Not found", { status: 404 });
  }) as typeof fetch;

  const client = new GitHubApiPrClient({
    token,
    repo,
    baseBranch,
    dryRun: options.dryRun,
    fetchImpl: mockFetch,
  });

  return { client, createdPrs, requests };
}
