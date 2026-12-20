import { TerraformPatchKind } from "@contracts/enums";
import type { TerraformPatchResult, TerraformPatchSpec } from "@gitops/gitops.types";

export type { TerraformPatchResult, TerraformPatchSpec };

function updateKeyInBlock(blockText: string, key: string, newValue: string): string {
  const regex = new RegExp(`(^\\s*${key}\\s*=\\s*)"[^"]*"`, "m");
  if (!regex.test(blockText)) {
    throw new Error(`Could not locate '${key}' attribute inside Terraform resources block.`);
  }
  return blockText.replace(regex, `$1"${newValue}"`);
}

function updateNestedResourcesSection(
  hcl: string,
  sectionName: "requests" | "limits",
  updates: { cpu?: string; memory?: string },
): string {
  const sectionRegex = new RegExp(`(${sectionName}\\s*=\\s*\\{[\\s\\S]*?\\n\\s*\\})`, "m");
  const match = sectionRegex.exec(hcl);
  if (!match?.[1]) {
    throw new Error(`Could not locate '${sectionName} = { ... }' block in Terraform file.`);
  }

  let updatedBlock = match[1];
  if (updates.cpu) {
    updatedBlock = updateKeyInBlock(updatedBlock, "cpu", updates.cpu);
  }
  if (updates.memory) {
    updatedBlock = updateKeyInBlock(updatedBlock, "memory", updates.memory);
  }

  return hcl.replace(match[1], updatedBlock);
}

export function buildLineDiff(filePath: string, before: string, after: string): string {
  const beforeLines = before.split("\n");
  const afterLines = after.split("\n");
  const diffLines: string[] = [`--- a/${filePath}`, `+++ b/${filePath}`];

  const maxLen = Math.max(beforeLines.length, afterLines.length);
  for (let i = 0; i < maxLen; i++) {
    const oldLine = beforeLines[i];
    const newLine = afterLines[i];
    if (oldLine === newLine) continue;
    diffLines.push(`@@ line ${i + 1} @@`);
    if (oldLine !== undefined) diffLines.push(`-${oldLine}`);
    if (newLine !== undefined) diffLines.push(`+${newLine}`);
  }

  return diffLines.join("\n");
}

/**
 * Pure deterministic Terraform HCL patcher.
 * Applies strictly bounded resource or image updates to an allowlisted *.deployment.tf file
 * without ever letting an LLM author raw HCL.
 */
export function patchTerraformHcl(
  filePath: string,
  originalContent: string,
  spec: TerraformPatchSpec,
): TerraformPatchResult {
  const containerAnchor = new RegExp(`name\\s*=\\s*"${spec.containerName}"`);
  if (!containerAnchor.test(originalContent)) {
    throw new Error(
      `Container '${spec.containerName}' was not found in Terraform file '${filePath}'.`,
    );
  }

  let updatedContent = originalContent;
  let summary = "";

  if (spec.kind === TerraformPatchKind.RESOURCES) {
    if (spec.resources.requests) {
      updatedContent = updateNestedResourcesSection(
        updatedContent,
        "requests",
        spec.resources.requests,
      );
    }
    if (spec.resources.limits) {
      updatedContent = updateNestedResourcesSection(
        updatedContent,
        "limits",
        spec.resources.limits,
      );
    }

    const parts: string[] = [];
    if (spec.resources.requests?.cpu) parts.push(`requests.cpu=${spec.resources.requests.cpu}`);
    if (spec.resources.requests?.memory) {
      parts.push(`requests.memory=${spec.resources.requests.memory}`);
    }
    if (spec.resources.limits?.cpu) parts.push(`limits.cpu=${spec.resources.limits.cpu}`);
    if (spec.resources.limits?.memory) parts.push(`limits.memory=${spec.resources.limits.memory}`);
    summary = `Update container '${spec.containerName}' resources (${parts.join(", ")}) in ${filePath}`;
  } else {
    const imageRegex = new RegExp(
      `(name\\s*=\\s*"${spec.containerName}"[\\s\\S]*?\\n\\s*image\\s*=\\s*)"[^"]*"`,
      "m",
    );
    if (!imageRegex.test(originalContent)) {
      throw new Error(
        `Could not locate 'image' attribute for container '${spec.containerName}' in '${filePath}'.`,
      );
    }
    updatedContent = originalContent.replace(imageRegex, `$1"${spec.image}"`);
    summary = `Set container '${spec.containerName}' image to '${spec.image}' in ${filePath}`;
  }

  const changed = updatedContent !== originalContent;
  const diff = changed ? buildLineDiff(filePath, originalContent, updatedContent) : "";

  return {
    changed,
    updatedContent,
    diff,
    summary,
  };
}
