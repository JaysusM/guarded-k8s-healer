import { afterEach, describe, expect, test } from "bun:test";
import { RemediationActionType, WriteOperationCode } from "@contracts/enums";
import { createMockK8sClient } from "./mocks/k8s-client.mock";
import { TEST_POLICY_CONFIG } from "./mocks/policy-config.mock";
import { GUARDED_WRITE_TOOL_NAMES } from "@mcp/guarded-write-server";
import { GuardedMcpToolkit } from "@mcp/mcp-toolkit";
import { READ_ONLY_TOOL_NAMES } from "@mcp/read-only-server";

let activeToolkit: GuardedMcpToolkit | null = null;

afterEach(async () => {
  if (activeToolkit) {
    await activeToolkit.close();
    activeToolkit = null;
  }
});

describe("MCP Read/Write Boundary & Defense in Depth", () => {
  test("strictly separates read-only tools from guarded-write tools", async () => {
    const k8s = createMockK8sClient();
    activeToolkit = await GuardedMcpToolkit.create(k8s, TEST_POLICY_CONFIG);

    const readTools = (await activeToolkit.readClient.listTools()).tools.map((t) => t.name).sort();
    const writeTools = (await activeToolkit.writeClient.listTools()).tools
      .map((t) => t.name)
      .sort();

    expect(readTools).toEqual([...READ_ONLY_TOOL_NAMES].sort());
    expect(writeTools).toEqual([...GUARDED_WRITE_TOOL_NAMES].sort());

    for (const mutatingTool of GUARDED_WRITE_TOOL_NAMES) {
      expect(readTools).not.toContain(mutatingTool);
    }
  });

  test("guarded-write MCP server blocks direct mutation of protected payments-prod/postgres-payments", async () => {
    const k8s = createMockK8sClient();
    activeToolkit = await GuardedMcpToolkit.create(k8s, TEST_POLICY_CONFIG);

    const result = await activeToolkit.executeGuardedWrite({
      type: RemediationActionType.ROLLOUT_RESTART,
      namespace: "payments-prod",
      deployment: "postgres-payments",
    });

    expect(result.ok).toBe(false);
    expect(result.code).toBe(WriteOperationCode.POLICY_VIOLATION);
    expect(result.policyVerified).toBe(false);
    expect(k8s.mutations).toHaveLength(0);
  });

  test("guarded-write MCP server rejects resource patches exceeding safe bounds", async () => {
    const k8s = createMockK8sClient();
    activeToolkit = await GuardedMcpToolkit.create(k8s, TEST_POLICY_CONFIG);

    const result = await activeToolkit.executeGuardedWrite({
      type: RemediationActionType.PATCH_DEPLOYMENT_RESOURCES,
      namespace: "app",
      deployment: "api-service",
      containerName: "api",
      resources: {
        limits: { memory: "4096Mi" },
      },
    });

    expect(result.ok).toBe(false);
    expect(result.code).toBe(WriteOperationCode.BOUNDS_VIOLATION);
    expect(k8s.mutations).toHaveLength(0);
  });

  test("guarded-write MCP server executes bounded rollout_undo on allowlisted app/worker-service", async () => {
    const k8s = createMockK8sClient();
    activeToolkit = await GuardedMcpToolkit.create(k8s, TEST_POLICY_CONFIG);

    const result = await activeToolkit.executeGuardedWrite({
      type: RemediationActionType.ROLLOUT_UNDO,
      namespace: "app",
      deployment: "worker-service",
      toRevision: 1,
    });

    expect(result.ok).toBe(true);
    expect(result.code).toBe(WriteOperationCode.APPLIED);
    expect(result.policyVerified).toBe(true);
    expect(k8s.mutations).toHaveLength(1);
    expect(k8s.mutations[0]?.action).toBe(RemediationActionType.ROLLOUT_UNDO);
    expect(k8s.mutations[0]?.deployment).toBe("worker-service");
  });
});
