# Security Policy

## Supported Versions

| Version | Supported |
| :--- | :---: |
| `1.x` | Yes |
| `< 1.0` | No (upgrade to `1.x`) |

## Reporting a Vulnerability

Please **do not** open a public GitHub issue for security vulnerabilities (such as policy-bypass vectors, secret/PII redaction gaps, or prompt-injection containment breaks).

Instead, report vulnerabilities privately via GitHub Security Advisories (**Security -> Advisories -> Report a vulnerability**) on this repository, including:
- Affected component and version
- Minimal reproduction steps or incident payload
- Observed vs. expected security invariant

## Security Model Summary

`guarded-k8s-healer` is designed with deterministic defense-in-depth:

1. **Fail-Closed Policy Defaults:** `ALLOWED_NAMESPACES` and `IAC_WORKLOAD_MAP` default to empty. Protected namespaces (`kube-system`, `kube-public`, `kube-node-lease`, the release namespace, and configured `PROTECTED_NAMESPACES`) and any resource with `policy/protected=true` short-circuit deterministically before any LLM invocation.
2. **Strict MCP Read/Write Separation:** Read-only inspection tools and guarded-write remediation tools live on separate MCP servers. Guarded-Write MCP is never exposed over HTTP and re-verifies live Kubernetes labels, resource ceilings, and `*.deployment.tf` allowlists on every call.
3. **Ingress & Egress Secret Redaction:** Pod logs, Kubernetes events, container `lastTerminationMessage`, `container.args`, and webhook messages are sanitized and secret/PII-redacted before LLM prompt assembly, and diagnosis outputs are re-redacted before GitHub PR creation, outbound webhooks, or incident storage.
4. **Network Exposure Assumptions:** The gateway Service defaults to `ClusterIP` with both the Read-Only UI (`ui.enabled=false`) and Read-Only `/mcp` endpoint (`mcp.enabled=false`) disabled by default. Do not expose port `8787` directly on a public `LoadBalancer`. For shared or remote `/mcp` access, set `MCP_AUTH_TOKEN` and place an identity-aware proxy / Ingress enforcing TLS and OIDC/MFA in front of `/mcp`.
5. **Container Hardening:** The container runs as non-root (`UID/GID 1000`), drops `ALL` Linux capabilities, enables `RuntimeDefault` seccomp, and keeps `readOnlyRootFilesystem: true` (even when optional SQLite persistence mounts a PVC at `/data`).
