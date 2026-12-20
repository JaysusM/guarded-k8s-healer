import type { TerraformPatchKind, WriteOperationCode } from "@contracts/enums";
import type { ContainerResources, GitOpsPrMetadata } from "@contracts/k8s";

export type TerraformPatchSpec =
  | {
      kind: TerraformPatchKind.RESOURCES;
      containerName: string;
      resources: ContainerResources;
    }
  | {
      kind: TerraformPatchKind.IMAGE;
      containerName: string;
      image: string;
    };

export interface TerraformPatchResult {
  changed: boolean;
  updatedContent: string;
  diff: string;
  summary: string;
}

export interface CreateRemediationPrParams {
  incidentId: string;
  namespace: string;
  deployment: string;
  filePath: string;
  patchSpec: TerraformPatchSpec;
  rootCause: string;
  rationale: string;
  confidence: number;
  failureClass: string;
}

export type CreateRemediationPrOutcome =
  | {
      status: WriteOperationCode.PR_CREATED;
      pr: GitOpsPrMetadata;
      message: string;
    }
  | {
      status: WriteOperationCode.PR_ALREADY_OPEN;
      pr: GitOpsPrMetadata;
      message: string;
    }
  | {
      status: WriteOperationCode.PR_DRY_RUN;
      pr: GitOpsPrMetadata;
      message: string;
    }
  | {
      status: WriteOperationCode.NO_DIFF_NEEDED;
      message: string;
    }
  | {
      status: WriteOperationCode.CONFIG_ERROR;
      message: string;
    };

export interface GitOpsPrClient {
  isConfigured(): boolean;
  missingConfigReason(): string | null;
  createRemediationPr(params: CreateRemediationPrParams): Promise<CreateRemediationPrOutcome>;
}

export interface GitHubApiPrClientOptions {
  token?: string;
  repo: string;
  baseBranch?: string;
  dryRun?: boolean;
  apiBaseUrl?: string;
  fetchImpl?: typeof fetch;
}
