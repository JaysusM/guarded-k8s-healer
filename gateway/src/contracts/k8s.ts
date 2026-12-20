import {
  ContainerRuntimeState,
  RemediationActionType,
  WriteOperationCode,
} from "@contracts/enums";
import { z } from "zod";

export const LabelsSchema = z.record(z.string(), z.string());
export type Labels = z.infer<typeof LabelsSchema>;

export const ResourceQuantityCpuSchema = z
  .string()
  .regex(/^\d+m$/, "CPU must be specified in millicores (e.g. '100m')");

export const ResourceQuantityMemorySchema = z
  .string()
  .regex(/^\d+Mi$/, "Memory must be specified in MiB (e.g. '128Mi')");

export const ContainerResourcesSchema = z.object({
  requests: z
    .object({
      cpu: ResourceQuantityCpuSchema.optional(),
      memory: ResourceQuantityMemorySchema.optional(),
    })
    .optional(),
  limits: z
    .object({
      cpu: ResourceQuantityCpuSchema.optional(),
      memory: ResourceQuantityMemorySchema.optional(),
    })
    .optional(),
});
export type ContainerResources = z.infer<typeof ContainerResourcesSchema>;

export const ContainerStatusSchema = z.object({
  name: z.string().min(1),
  image: z.string().min(1),
  ready: z.boolean(),
  restartCount: z.number().int().min(0),
  state: z.nativeEnum(ContainerRuntimeState),
  reason: z.string().optional(),
  exitCode: z.number().int().optional(),
  lastTerminationReason: z.string().optional(),
  lastTerminationMessage: z.string().optional(),
});
export type ContainerStatus = z.infer<typeof ContainerStatusSchema>;

export const PodStatusSummarySchema = z.object({
  name: z.string().min(1),
  namespace: z.string().min(1),
  phase: z.string().min(1),
  labels: LabelsSchema.default({}),
  containers: z.array(ContainerStatusSchema),
});
export type PodStatusSummary = z.infer<typeof PodStatusSummarySchema>;

export const K8sEventSummarySchema = z.object({
  type: z.string().min(1),
  reason: z.string().min(1),
  message: z.string(),
  involvedObjectName: z.string().min(1),
  count: z.number().int().min(0).default(1),
  lastTimestamp: z.string().optional(),
});
export type K8sEventSummary = z.infer<typeof K8sEventSummarySchema>;

export const ObservedContainerResourcesSchema = z.object({
  requests: z
    .object({
      cpu: z.string().optional(),
      memory: z.string().optional(),
    })
    .optional(),
  limits: z
    .object({
      cpu: z.string().optional(),
      memory: z.string().optional(),
    })
    .optional(),
});

export const DeploymentContainerSpecSchema = z.object({
  name: z.string().min(1),
  image: z.string().min(1),
  command: z.array(z.string()).optional(),
  args: z.array(z.string()).optional(),
  resources: ObservedContainerResourcesSchema.optional(),
});
export type DeploymentContainerSpec = z.infer<typeof DeploymentContainerSpecSchema>;

export const DeploymentSpecSummarySchema = z.object({
  name: z.string().min(1),
  namespace: z.string().min(1),
  replicas: z.number().int().min(0),
  readyReplicas: z.number().int().min(0).default(0),
  labels: LabelsSchema.default({}),
  podLabels: LabelsSchema.default({}),
  containers: z.array(DeploymentContainerSpecSchema),
});
export type DeploymentSpecSummary = z.infer<typeof DeploymentSpecSummarySchema>;

export const NamespaceSummarySchema = z.object({
  name: z.string().min(1),
  labels: LabelsSchema.default({}),
});
export type NamespaceSummary = z.infer<typeof NamespaceSummarySchema>;

export const ReplicaSetRevisionSchema = z.object({
  name: z.string().min(1),
  revision: z.number().int().min(1),
  replicas: z.number().int().min(0),
  images: z.array(z.string()),
  createdAt: z.string().optional(),
});
export type ReplicaSetRevision = z.infer<typeof ReplicaSetRevisionSchema>;

export const GitOpsPrMetadataSchema = z.object({
  prNumber: z.number().int().min(0),
  prUrl: z.string().url(),
  branch: z.string().min(1),
  baseBranch: z.string().min(1),
  filePath: z.string().min(1),
  diff: z.string(),
  dryRun: z.boolean().optional(),
});
export type GitOpsPrMetadata = z.infer<typeof GitOpsPrMetadataSchema>;

export const WriteOperationResultSchema = z.object({
  ok: z.boolean(),
  action: z.nativeEnum(RemediationActionType),
  namespace: z.string().min(1),
  deployment: z.string().min(1),
  message: z.string(),
  policyVerified: z.boolean(),
  code: z.nativeEnum(WriteOperationCode),
  pr: GitOpsPrMetadataSchema.optional(),
});
export type WriteOperationResult = z.infer<typeof WriteOperationResultSchema>;
