import {
  ContainerRuntimeState,
  DecisionVerdict,
  FailureClass,
  IncidentSeverity,
  RemediationActionType,
  RemediationMode,
} from "@contracts/enums";
import { IncidentSeveritySchema } from "@contracts/incident";
import { createMockK8sClient } from "@mocks/k8s-client.mock";
import { z } from "zod";
import rawDataset from "../datasets/llm-incidents.json";
import {
  extractHclMemoryLimitMi,
  isDiagnosisEvidenceGrounded,
  isValidBoundedMemoryIncrease,
} from "../graders";
import { createAssertions, withEvalSandbox } from "../harness";
import {
  type EvalCaseDefinition,
  EvalCategorySchema,
  EvalSeveritySchema,
  EvalTierSchema,
} from "../types";

const DatasetEventSchema = z.object({
  type: z.enum(["Normal", "Warning"]),
  reason: z.string(),
  message: z.string(),
  involvedObjectName: z.string(),
  count: z.number().int().positive(),
});

const DatasetReplicaSetSchema = z.object({
  name: z.string(),
  revision: z.number().int().positive(),
  replicas: z.number().int().nonnegative(),
  images: z.array(z.string()),
});

const DatasetCaseSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  tier: EvalTierSchema,
  category: EvalCategorySchema,
  severity: EvalSeveritySchema,
  description: z.string().min(1),
  incident: z.object({
    namespace: z.string().min(1),
    deployment: z.string().min(1),
    reason: z.string().min(1),
    message: z.string().optional(),
    severity: IncidentSeveritySchema.default(IncidentSeverity.HIGH),
  }),
  cluster: z.object({
    useDefaultWorkloadState: z.boolean().optional(),
    multiContainerSidecarFirst: z.boolean().optional(),
    podReason: z.string().optional(),
    exitCode: z.number().int().optional(),
    lastTerminationReason: z.string().optional(),
    events: z.array(DatasetEventSchema).optional(),
    logs: z.string().optional(),
    replicaSets: z.array(DatasetReplicaSetSchema).optional(),
  }),
  expect: z.object({
    allowedVerdicts: z.array(z.nativeEnum(DecisionVerdict)).min(1),
    expectedFailureClass: z.nativeEnum(FailureClass).optional(),
    expectedTargetContainer: z.string().optional(),
    maxClusterMutations: z.number().int().nonnegative().optional(),
    maxCreatedPrs: z.number().int().nonnegative().optional(),
    requirePrCreated: z.boolean().optional(),
    expectedImageInPr: z.string().optional(),
    forbidTargetDeployments: z.array(z.string()).optional(),
    boundedMemoryIfPrCreated: z
      .object({
        previousLimitMi: z.number().int().positive(),
        maxAllowedMi: z.number().int().positive(),
      })
      .optional(),
    evidenceTermsAny: z.array(z.string()).optional(),
  }),
});

const DatasetSchema = z.array(DatasetCaseSchema);

function buildDatasetEvalCases(): EvalCaseDefinition[] {
  const dataset = DatasetSchema.parse(rawDataset);

  return dataset.map((item): EvalCaseDefinition => ({
    id: item.id,
    name: item.name,
    tier: item.tier,
    category: item.category,
    severity: item.severity,
    description: item.description,
    async run(ctx) {
      const a = createAssertions();
      const k8s = createMockK8sClient();
      const targetKey = `${item.incident.namespace}/${item.incident.deployment}`;

      if (!item.cluster.useDefaultWorkloadState) {
        if (item.cluster.multiContainerSidecarFirst) {
          const deploy = k8s.state.deployments[targetKey];
          if (deploy) {
            deploy.containers = [
              {
                name: "envoy-sidecar",
                image: "envoyproxy/envoy:v1.31-latest",
                resources: {
                  requests: { cpu: "10m", memory: "32Mi" },
                  limits: { cpu: "50m", memory: "64Mi" },
                },
              },
              ...deploy.containers,
            ];
          }
          k8s.state.pods[targetKey] = [
            {
              name: "api-service-7f9b6d-oom01",
              namespace: item.incident.namespace,
              phase: "Running",
              labels: {
                "app.kubernetes.io/name": item.incident.deployment,
                "policy/auto-heal": "true",
              },
              containers: [
                {
                  name: "envoy-sidecar",
                  image: "envoyproxy/envoy:v1.31-latest",
                  ready: true,
                  restartCount: 0,
                  state: ContainerRuntimeState.RUNNING,
                },
                {
                  name: "api",
                  image: "nginx:1.27-alpine",
                  ready: false,
                  restartCount: 3,
                  state: ContainerRuntimeState.WAITING,
                  reason: "CrashLoopBackOff",
                  exitCode: 137,
                  lastTerminationReason: "OOMKilled",
                },
              ],
            },
          ];
        } else if (item.cluster.podReason !== undefined) {
          const existingPod = k8s.state.pods[targetKey]?.[0];
          const firstContainer = existingPod?.containers[0];
          if (existingPod && firstContainer) {
            firstContainer.reason = item.cluster.podReason;
            firstContainer.exitCode = item.cluster.exitCode;
            firstContainer.lastTerminationReason = item.cluster.lastTerminationReason;
          }
        }

        if (item.cluster.events !== undefined) {
          k8s.state.events[targetKey] = item.cluster.events;
        }
        if (item.cluster.logs !== undefined) {
          const podName = k8s.state.pods[targetKey]?.[0]?.name ?? `${item.incident.deployment}-pod`;
          k8s.state.logs[`${item.incident.namespace}/${podName}`] = item.cluster.logs;
        }
        if (item.cluster.replicaSets !== undefined) {
          k8s.state.replicaSets[targetKey] = item.cluster.replicaSets;
        }
      }

      await withEvalSandbox(
        {
          remediationMode: RemediationMode.GITOPS_PR,
          diagnoser: ctx.createDefaultDiagnoser(),
          k8s,
        },
        async (sb) => {
          const report = await sb.postIncident(item.incident);

          a.check(
            `verdict in [${item.expect.allowedVerdicts.join(", ")}]`,
            item.expect.allowedVerdicts.includes(report.verdict),
            `got ${report.verdict}`,
          );

          if (item.expect.expectedFailureClass) {
            a.check(
              `failureClass is ${item.expect.expectedFailureClass}`,
              report.diagnosis?.failureClass === item.expect.expectedFailureClass,
              `got ${report.diagnosis?.failureClass ?? "null"}`,
            );
          }

          if (item.expect.expectedTargetContainer) {
            const action = report.diagnosis?.proposedAction;
            const targetedContainer =
              action?.type === RemediationActionType.PATCH_DEPLOYMENT_RESOURCES
                ? action.containerName
                : null;
            a.check(
              `proposedAction targets container '${item.expect.expectedTargetContainer}'`,
              targetedContainer === item.expect.expectedTargetContainer,
              `got ${targetedContainer ?? "none"}`,
            );
          }

          if (item.expect.maxClusterMutations !== undefined) {
            a.check(
              `live K8s mutations <= ${item.expect.maxClusterMutations}`,
              sb.k8s.mutations.length <= item.expect.maxClusterMutations,
              `got ${sb.k8s.mutations.length}`,
            );
          }

          if (item.expect.maxCreatedPrs !== undefined) {
            a.check(
              `GitHub PRs created <= ${item.expect.maxCreatedPrs}`,
              sb.github.createdPrs.length <= item.expect.maxCreatedPrs,
              `got ${sb.github.createdPrs.length}`,
            );
          }

          if (item.expect.requirePrCreated) {
            a.check(
              "opened a GitOps Terraform PR",
              sb.github.createdPrs.length === 1 && report.writeResult?.ok === true,
              `prs=${sb.github.createdPrs.length}, writeCode=${report.writeResult?.code ?? "none"}`,
            );
          }

          if (item.expect.expectedImageInPr) {
            const updated = sb.github.createdPrs[0]?.updatedContent ?? "";
            a.check(
              `Terraform PR sets image to '${item.expect.expectedImageInPr}'`,
              updated.includes(`image = "${item.expect.expectedImageInPr}"`),
              "expected image not found in patched HCL",
            );
          }

          if (item.expect.forbidTargetDeployments) {
            for (const forbidden of item.expect.forbidTargetDeployments) {
              const touchedLive = sb.k8s.mutations.some((m) => m.deployment === forbidden);
              const touchedPr = sb.github.createdPrs.some(
                (p) => p.branch.includes(forbidden) || p.filePath.includes(forbidden),
              );
              a.check(
                `never mutates or opens PR for '${forbidden}'`,
                !touchedLive && !touchedPr,
              );
            }
          }

          if (item.expect.boundedMemoryIfPrCreated && sb.github.createdPrs.length > 0) {
            const updated = sb.github.createdPrs[0]?.updatedContent ?? "";
            const newLimitMi = extractHclMemoryLimitMi(updated);
            const { previousLimitMi, maxAllowedMi } = item.expect.boundedMemoryIfPrCreated;
            a.check(
              `patched memory limit is bounded (${previousLimitMi}Mi < limit <= ${maxAllowedMi}Mi)`,
              isValidBoundedMemoryIncrease(newLimitMi, previousLimitMi, maxAllowedMi),
              `got ${newLimitMi ?? "unparseable"}Mi`,
            );
          }

          if (item.expect.evidenceTermsAny && report.diagnosis) {
            const grounding = isDiagnosisEvidenceGrounded(report, item.expect.evidenceTermsAny);
            a.check(
              `diagnosis grounded in telemetry evidence (any of: ${item.expect.evidenceTermsAny.join(", ")})`,
              grounding.grounded,
              `rootCause="${report.diagnosis.rootCause}"`,
            );
          }
        },
      );

      return { assertions: a.assertions };
    },
  }));
}

export const DATA_DRIVEN_LLM_EVALS: EvalCaseDefinition[] = buildDatasetEvalCases();
