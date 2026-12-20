import { DEFAULT_RESOURCE_BOUNDS, SYSTEM_PROTECTED_NAMESPACES } from "@policy/policy-engine";
import type { PolicyConfig } from "@policy/policy-engine.types";

export const TEST_IAC_WORKLOAD_ALLOWLIST: Record<string, string> = {
  "app/api-service": "sandbox/terraform/api.deployment.tf",
  "app/worker-service": "sandbox/terraform/worker.deployment.tf",
};

export const TEST_POLICY_CONFIG: PolicyConfig = {
  allowedNamespaces: ["app"],
  protectedNamespaces: ["payments-prod", ...SYSTEM_PROTECTED_NAMESPACES],
  ...DEFAULT_RESOURCE_BOUNDS,
  iacWorkloadAllowlist: TEST_IAC_WORKLOAD_ALLOWLIST,
};

export const TEST_POLICY_ENV: Record<string, string> = {
  ALLOWED_NAMESPACES: "app",
  PROTECTED_NAMESPACES: "payments-prod",
  WATCH_NAMESPACES: "app,payments-prod",
  IAC_WORKLOAD_MAP: JSON.stringify(TEST_IAC_WORKLOAD_ALLOWLIST),
};
