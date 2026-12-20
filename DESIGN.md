---
name: Guarded SRE Gateway UI
description: Strictly read-only Kubernetes incident & judgement console styled after JIS industrial safety placards and transit interlock boards.
colors:
  header-navy: "#161D26"
  header-navy-elevated: "#212B38"
  safety-amber: "#D97706"
  warm-paper: "#F7F7F4"
  stone-toolbar: "#EFEFE9"
  surface-white: "#FFFFFF"
  selected-slate: "#DCE7F3"
  border-hairline: "#D4D4CB"
  border-subtle: "#E6E6DE"
  border-strong: "#94A3B8"
  ink-primary: "#161D26"
  ink-secondary: "#425060"
  ink-muted: "#5B6978"
  heal-bg: "#DCFCE7"
  heal-border: "#15803D"
  heal-ink: "#166534"
  escalate-bg: "#FEE2E2"
  escalate-border: "#B91C1C"
  escalate-ink: "#991B1B"
  warn-bg: "#FEF3C7"
  warn-border: "#D97706"
  warn-ink: "#92400E"
  neutral-bg: "#E7ECEF"
  neutral-border: "#94A3B8"
  neutral-ink: "#334155"
typography:
  title:
    fontFamily: "-apple-system, BlinkMacSystemFont, Segoe UI, Roboto, Helvetica Neue, Arial, sans-serif"
    fontSize: "1.125rem"
    fontWeight: 700
    lineHeight: 1.3
    letterSpacing: "-0.02em"
  body:
    fontFamily: "-apple-system, BlinkMacSystemFont, Segoe UI, Roboto, Helvetica Neue, Arial, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 400
    lineHeight: 1.45
    letterSpacing: "0em"
  label:
    fontFamily: "-apple-system, BlinkMacSystemFont, Segoe UI, Roboto, Helvetica Neue, Arial, sans-serif"
    fontSize: "0.6875rem"
    fontWeight: 700
    lineHeight: 1.2
    letterSpacing: "0.04em"
  mono:
    fontFamily: "ui-monospace, SFMono-Regular, SF Mono, Menlo, Consolas, Liberation Mono, monospace"
    fontSize: "0.75rem"
    fontWeight: 500
    lineHeight: 1.55
    letterSpacing: "0em"
rounded:
  sm: "4px"
  md: "6px"
spacing:
  xs: "4px"
  sm: "8px"
  md: "16px"
  lg: "24px"
components:
  placard-heal:
    backgroundColor: "{colors.heal-bg}"
    textColor: "{colors.heal-ink}"
    rounded: "{rounded.sm}"
    padding: "3px 8px"
  placard-escalate:
    backgroundColor: "{colors.escalate-bg}"
    textColor: "{colors.escalate-ink}"
    rounded: "{rounded.sm}"
    padding: "3px 8px"
  placard-warn:
    backgroundColor: "{colors.warn-bg}"
    textColor: "{colors.warn-ink}"
    rounded: "{rounded.sm}"
    padding: "3px 8px"
  filter-button:
    backgroundColor: "{colors.surface-white}"
    textColor: "{colors.ink-secondary}"
    rounded: "{rounded.sm}"
    padding: "6px 11px"
  filter-button-active:
    backgroundColor: "{colors.header-navy}"
    textColor: "{colors.warm-paper}"
    rounded: "{rounded.sm}"
    padding: "6px 11px"
---

## Overview

The Guarded SRE Gateway UI is a strictly **read-only** Operate-mode web surface (`gateway/src/ui/dashboard.ts`) designed for on-call SRE and platform engineers triaging Kubernetes workload failures alongside `k9s` and GitHub Pull Requests. Its visual system draws from JIS industrial safety placards and transit interlock boards: matte warm-white grounds, an authoritative deep navy top bar anchored by a 3px safety-amber rule, strict tabular density, and a 6-stage Policy Interlock strip that makes deterministic guardrails legible at a glance.

## Colors

### Primary & Signal Roles
- **Header Navy** (`#161D26`): Top control-plane bar, active filter state, and dark HCL/JSON diff surface.
- **Safety Amber** (`#D97706`): 3px header accent bar, focus-visible ring, active auto-refresh state, and dry-run/warning interlock borders.
- **Signal Heal Green** (`#15803D` border / `#166534` ink on `#DCFCE7`): Strictly reserved for `AUTO_HEAL`, `ALLOW_DIAGNOSIS`, `APPLIED`, and `PR_CREATED`.
- **Stop Crimson** (`#B91C1C` border / `#991B1B` ink on `#FEE2E2`): Strictly reserved for `ESCALATE`, `PROTECTED_NAMESPACE`, pre-LLM stops, and prompt-injection alerts.

### Neutral
- **Warm Paper** (`#F7F7F4`): Inspector ground and page backdrop.
- **Stone Toolbar** (`#EFEFE9`): Filter and navigation strip separating header from workspace.
- **Surface White** (`#FFFFFF`): Incident queue table and inspector detail blocks.
- **Selected Slate** (`#DCE7F3`): Active incident row highlight paired with `#94A3B8` borders.
- **Hairline Border** (`#D4D4CB`) & **Subtle Rule** (`#E6E6DE`): Flat structural separation across panes, tables, and audit entries.

**The Semantic-Only Color Rule.** Green, amber, and crimson never appear as decoration; every colored token encodes a live policy, diagnosis, or remediation state.

## Typography

- **UI Font:** System sans stack (`-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif`) — zero external CDN dependency for air-gapped clusters.
- **Code & Telemetry Font:** System monospace (`ui-monospace, SFMono-Regular, "SF Mono", Menlo, Consolas, monospace`) — reserved strictly for incident IDs, namespaces, failure codes, timestamps, HCL diffs, and raw JSON.
- **Tabular Numerals:** All counts, timestamps, confidence percentages, and scan tallies enforce `font-variant-numeric: tabular-nums`.

## Layout

- **Desktop (`>=1025px`):** Viewport-locked (`height: 100vh; overflow: hidden`) shell with a 56px header, compact stone toolbar, and a `1.14fr / 0.86fr` split workspace where the left incident queue and right judgement inspector scroll independently.
- **Tablet & Mobile (`<=1024px`, `<=640px`):** Single-column flow stacking the compact unclipped incident queue directly above the judgement inspector; the 6-stage Policy Interlock strip reflows into a 3x2 grid and secondary table columns (`Failure Class`, `Time`) drop cleanly.

## Elevation & Depth

**The Flat-By-Default Rule.** The UI uses zero drop shadows and zero glass/blur decoration. Depth and hierarchy come strictly from tonal surface layering (`#161D26` header → `#EFEFE9` toolbar → `#FFFFFF` / `#F7F7F4` panes) and crisp `1px`–`1.5px` borders.

## Shapes

Sharp industrial `4px` corners (`--radius-sm`) on placards, interlock gates, buttons, inputs, and inspector blocks; `3px` on nested filter counts and segmented tabs. Full borders only — never one-sided accent stripes on rounded boxes.

## Components

- **6-Stage Policy Interlock Pipeline (Signature Component):** Six bordered stage gates (`1. INGEST` → `2. POLICY` → `3. MCP` → `4. SANITIZE` → `5. LLM` → `6. ACTION / HITL`) linked by directional chevrons, visually distinguishing pass-through (`#15803D`), hard-stop (`#B91C1C`), dry-run (`#D97706`), and skipped (`#D4D4CB`) stages.
- **Safety Verdict Placards:** Compact uppercase tokens (`AUTO_HEAL`, `ESCALATE`, `UNRESOLVABLE`, `PR_DRY_RUN`) with >=4.5:1 text contrast on semantic tinted fills.
- **Deterministic HCL Diff & Raw JSON Viewers:** Dark `#161D26` monospace containers with line-level green/red diff tinting and read-only clipboard copy buttons.
- **Read-Only Guardrails Tab:** Secondary view exposing `/health` namespace allowlists, protected namespaces, GitOps dry-run state, and pod watcher metrics.

## Do's and Don'ts

### Do
- **Do** keep the UI strictly read-only with zero cluster-mutating or escalation-mutating controls.
- **Do** escape every string sourced from untrusted Kubernetes telemetry before rendering in the DOM.
- **Do** preserve zero-CDN, single-file portability inside `gateway/src/ui/dashboard.ts`.

### Don't
- **Don't** add KPI metric hero tiles, decorative gradients, glass blur, emojis, or eyebrows/kickers above headings.
- **Don't** clobber DOM selection or scroll state on background polling when `/health` and `/incidents` payloads have not changed.
