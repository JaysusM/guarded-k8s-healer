/**
 * Self-contained, strictly read-only SRE Incident & Judgement Dashboard.
 * Served at GET / when UI_ENABLED=true (disabled by default).
 * Zero external runtime dependencies — safe for air-gapped and local Minikube clusters.
 */
export function renderDashboardHtml(): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Guarded SRE Gateway — Incidents &amp; Judgements</title>
<style>
  :root {
    --surface-header: #161D26;
    --surface-header-elevated: #212B38;
    --surface-ground: #F7F7F4;
    --surface-toolbar: #EFEFE9;
    --surface-panel: #FFFFFF;
    --surface-selected: #DCE7F3;
    --surface-hover: #F2F4F2;
    --surface-code: #161D26;

    --border: #D4D4CB;
    --border-subtle: #E6E6DE;
    --border-strong: #94A3B8;
    --accent-bar: #D97706;

    --ink: #161D26;
    --ink-secondary: #425060;
    --ink-muted: #5B6978;
    --ink-on-dark: #F7F7F4;
    --ink-on-dark-muted: #C2CDD9;

    --heal-bg: #DCFCE7;
    --heal-border: #15803D;
    --heal-border-soft: #86EFAC;
    --heal-ink: #166534;

    --esc-bg: #FEE2E2;
    --esc-border: #B91C1C;
    --esc-border-soft: #FCA5A5;
    --esc-ink: #991B1B;

    --warn-bg: #FEF3C7;
    --warn-border: #D97706;
    --warn-border-soft: #FCD34D;
    --warn-ink: #92400E;

    --neutral-bg: #E7ECEF;
    --neutral-border: #94A3B8;
    --neutral-ink: #334155;

    --font-sans: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
    --font-mono: ui-monospace, SFMono-Regular, "SF Mono", Menlo, Consolas, "Liberation Mono", monospace;
    --radius-sm: 4px;
    --radius-md: 6px;
  }

  * {
    box-sizing: border-box;
    margin: 0;
    padding: 0;
  }

  ::selection {
    background: #FDE68A;
    color: #161D26;
  }

  html, body {
    height: 100%;
    background: var(--surface-ground);
    color: var(--ink);
    font-family: var(--font-sans);
    font-size: 14px;
    line-height: 1.45;
    -webkit-font-smoothing: antialiased;
    caret-color: var(--accent-bar);
  }

  ::-webkit-scrollbar {
    width: 10px;
    height: 10px;
  }
  ::-webkit-scrollbar-track {
    background: var(--surface-ground);
  }
  ::-webkit-scrollbar-thumb {
    background: #C4C4B8;
    border: 2px solid var(--surface-ground);
    border-radius: 6px;
  }
  ::-webkit-scrollbar-thumb:hover {
    background: #9A9A8C;
  }

  :focus-visible {
    outline: 2px solid var(--accent-bar);
    outline-offset: 2px;
  }

  a {
    color: #1D4ED8;
    text-underline-offset: 3px;
  }
  a:hover {
    color: #1E3A8A;
  }

  .app-shell {
    min-height: 100vh;
    display: flex;
    flex-direction: column;
  }

  /* Header Bar */
  .topbar {
    background: var(--surface-header);
    color: var(--ink-on-dark);
    border-bottom: 3px solid var(--accent-bar);
    padding: 0 24px;
    min-height: 56px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 16px;
    flex-wrap: wrap;
    flex-shrink: 0;
  }

  .brand-group {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 10px 0;
  }

  .brand-mark {
    width: 28px;
    height: 28px;
    border-radius: var(--radius-sm);
    background: var(--surface-header-elevated);
    border: 1px solid #3A495E;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    color: #F59E0B;
    flex-shrink: 0;
  }

  .brand-title {
    font-size: 15px;
    font-weight: 700;
    letter-spacing: -0.015em;
    color: var(--ink-on-dark);
  }

  .ro-pill {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    font-size: 11px;
    font-weight: 700;
    letter-spacing: 0.04em;
    padding: 4px 8px;
    border-radius: var(--radius-sm);
    background: var(--surface-header-elevated);
    border: 1px solid #3B4B61;
    color: #E2E8F0;
  }

  .header-right {
    display: flex;
    align-items: center;
    gap: 16px;
    flex-wrap: wrap;
    padding: 8px 0;
  }

  .header-telemetry {
    display: flex;
    align-items: center;
    gap: 14px;
    flex-wrap: wrap;
    font-size: 12px;
    color: var(--ink-on-dark-muted);
    font-variant-numeric: tabular-nums;
  }

  .telemetry-item {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    white-space: nowrap;
  }

  .telemetry-item strong {
    color: #FFFFFF;
    font-weight: 600;
  }

  .telemetry-sep {
    width: 1px;
    height: 14px;
    background: #334155;
  }

  .status-dot {
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: #22C55E;
    flex-shrink: 0;
  }

  .status-dot.warn {
    background: #F59E0B;
  }

  .status-dot.err {
    background: #EF4444;
  }

  .header-controls {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .btn-dark {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 6px 10px;
    border-radius: var(--radius-sm);
    border: 1px solid #3B4B61;
    background: var(--surface-header-elevated);
    color: #F1F5F9;
    font-family: inherit;
    font-size: 12px;
    font-weight: 600;
    cursor: pointer;
    transition: background 150ms ease, border-color 150ms ease;
  }

  .btn-dark:hover {
    background: #2C394A;
    border-color: #64748B;
  }

  .btn-dark[aria-pressed="true"] {
    background: #92400E;
    border-color: #F59E0B;
    color: #FFFBEB;
  }

  /* Toolbar */
  .toolbar {
    background: var(--surface-toolbar);
    border-bottom: 1px solid var(--border);
    padding: 10px 24px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    flex-wrap: wrap;
    flex-shrink: 0;
  }

  .toolbar-left {
    display: flex;
    align-items: center;
    gap: 10px;
    flex-wrap: wrap;
  }

  .nav-segment {
    display: inline-flex;
    background: #E2E2D9;
    padding: 2px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border);
  }

  .nav-tab {
    border: none;
    background: transparent;
    color: var(--ink-secondary);
    font-family: inherit;
    font-size: 12px;
    font-weight: 700;
    padding: 6px 12px;
    border-radius: 3px;
    cursor: pointer;
    transition: background 150ms ease, color 150ms ease;
  }

  .nav-tab[aria-selected="true"] {
    background: var(--surface-panel);
    color: var(--ink);
  }

  .filter-group {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
  }

  .filter-btn {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 6px 11px;
    border: 1px solid var(--border);
    background: var(--surface-panel);
    color: var(--ink-secondary);
    border-radius: var(--radius-sm);
    font-family: inherit;
    font-size: 12px;
    font-weight: 600;
    cursor: pointer;
    font-variant-numeric: tabular-nums;
    transition: background 150ms ease, border-color 150ms ease, color 150ms ease;
  }

  .filter-btn:hover {
    background: var(--surface-hover);
    border-color: var(--border-strong);
    color: var(--ink);
  }

  .filter-btn[aria-pressed="true"] {
    background: var(--surface-header);
    border-color: var(--surface-header);
    color: #FFFFFF;
  }

  .filter-count {
    font-family: var(--font-mono);
    font-size: 11px;
    padding: 1px 5px;
    border-radius: 3px;
    background: rgba(22, 29, 38, 0.08);
  }

  .filter-btn[aria-pressed="true"] .filter-count {
    background: rgba(255, 255, 255, 0.18);
  }

  .toolbar-right {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
  }

  .select-input, .search-input {
    height: 32px;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    background: var(--surface-panel);
    color: var(--ink);
    font-family: inherit;
    font-size: 12px;
    padding: 0 10px;
  }

  .search-wrap {
    position: relative;
    display: flex;
    align-items: center;
  }

  .search-icon {
    position: absolute;
    left: 9px;
    color: var(--ink-muted);
    pointer-events: none;
  }

  .search-input {
    width: 248px;
    padding-left: 30px;
    padding-right: 28px;
  }

  .search-input::placeholder {
    color: var(--ink-muted);
  }

  .kbd-hint {
    position: absolute;
    right: 8px;
    font-family: var(--font-mono);
    font-size: 10px;
    color: var(--ink-muted);
    border: 1px solid var(--border);
    border-radius: 3px;
    padding: 0 4px;
    background: var(--surface-ground);
    pointer-events: none;
  }

  /* Error Banner */
  .banner-error {
    display: none;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    background: var(--esc-bg);
    border-bottom: 1px solid var(--esc-border-soft);
    color: var(--esc-ink);
    padding: 10px 24px;
    font-size: 13px;
    font-weight: 600;
    flex-shrink: 0;
  }
  .banner-error.visible {
    display: flex;
  }

  /* Main Split Workspace */
  .workspace {
    flex: 1;
    display: grid;
    grid-template-columns: minmax(0, 1.14fr) minmax(440px, 0.86fr);
    min-height: 0;
  }

  .queue-pane {
    background: var(--surface-panel);
    border-right: 1px solid var(--border);
    display: flex;
    flex-direction: column;
    min-height: 0;
  }

  .queue-scroll {
    flex: 1;
    overflow: auto;
    min-height: 0;
  }

  .queue-footer {
    border-top: 1px solid var(--border-subtle);
    background: var(--surface-ground);
    padding: 8px 18px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    font-size: 11px;
    color: var(--ink-muted);
    font-variant-numeric: tabular-nums;
    flex-shrink: 0;
  }

  .incident-table {
    width: 100%;
    border-collapse: collapse;
    font-variant-numeric: tabular-nums;
  }

  .incident-table thead th {
    position: sticky;
    top: 0;
    z-index: 2;
    background: var(--surface-ground);
    border-bottom: 1px solid var(--border);
    padding: 10px 10px;
    text-align: left;
    font-size: 11px;
    font-weight: 700;
    letter-spacing: 0.04em;
    text-transform: uppercase;
    color: var(--ink-secondary);
    white-space: nowrap;
  }

  .incident-table thead th:first-child,
  .incident-table tbody td:first-child {
    padding-left: 14px;
  }

  .incident-table thead th:last-child,
  .incident-table tbody td:last-child {
    padding-right: 14px;
  }

  .incident-table tbody tr {
    border-bottom: 1px solid var(--border-subtle);
    cursor: pointer;
    transition: background 120ms ease;
  }

  .incident-table tbody tr:hover {
    background: var(--surface-hover);
  }

  .incident-table tbody tr[aria-selected="true"] {
    background: var(--surface-selected);
    border-top: 1px solid var(--border-strong);
    border-bottom: 1px solid var(--border-strong);
  }

  .incident-table td {
    padding: 11px 10px;
    vertical-align: middle;
  }

  .verdict-cell {
    display: inline-flex;
    align-items: center;
    gap: 5px;
  }

  .row-pointer {
    width: 12px;
    height: 12px;
    color: var(--surface-header);
    opacity: 0;
    flex-shrink: 0;
    transition: opacity 120ms ease;
  }

  .incident-table tbody tr[aria-selected="true"] .row-pointer {
    opacity: 1;
  }

  .workload-cell {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 160px;
  }

  .failure-code {
    font-family: var(--font-mono);
    font-size: 11px;
    color: var(--ink-secondary);
  }

  .workload-ns {
    font-family: var(--font-mono);
    font-size: 11px;
    color: var(--ink-muted);
  }

  .workload-name {
    font-weight: 700;
    color: var(--ink);
    white-space: nowrap;
  }

  .workload-id {
    font-family: var(--font-mono);
    font-size: 11px;
    color: var(--ink-muted);
  }

  /* Safety Placards */
  .placard {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 3px 8px;
    border-radius: var(--radius-sm);
    font-size: 11px;
    font-weight: 700;
    letter-spacing: 0.02em;
    white-space: nowrap;
    border: 1px solid transparent;
  }

  .placard-heal {
    background: var(--heal-bg);
    border-color: var(--heal-border-soft);
    color: var(--heal-ink);
  }

  .placard-escalate {
    background: var(--esc-bg);
    border-color: var(--esc-border-soft);
    color: var(--esc-ink);
  }

  .placard-warn {
    background: var(--warn-bg);
    border-color: var(--warn-border-soft);
    color: var(--warn-ink);
  }

  .placard-neutral {
    background: var(--neutral-bg);
    border-color: #CBD5E1;
    color: var(--neutral-ink);
  }

  .mono {
    font-family: var(--font-mono);
    font-size: 12px;
  }

  /* Inspector Pane */
  .inspector-pane {
    background: var(--surface-ground);
    overflow-y: auto;
    padding: 20px 24px 32px;
    min-height: 0;
  }

  .inspector-content {
    display: flex;
    flex-direction: column;
    gap: 16px;
    max-width: 780px;
  }

  .inspector-header {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 12px;
    padding-bottom: 14px;
    border-bottom: 1px solid var(--border);
  }

  .inspector-title {
    font-size: 18px;
    font-weight: 700;
    letter-spacing: -0.02em;
    color: var(--ink);
  }

  .inspector-meta {
    margin-top: 6px;
    display: flex;
    align-items: center;
    gap: 10px;
    flex-wrap: wrap;
    font-size: 12px;
    color: var(--ink-secondary);
    font-variant-numeric: tabular-nums;
  }

  /* 6-Stage Policy Interlock Strip */
  .interlock-section {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .section-title {
    font-size: 12px;
    font-weight: 700;
    letter-spacing: 0.04em;
    text-transform: uppercase;
    color: var(--ink-secondary);
  }

  .interlock-grid {
    display: flex;
    align-items: stretch;
    gap: 4px;
  }

  .gate-cell {
    flex: 1;
    min-width: 0;
    background: var(--surface-panel);
    border: 1.5px solid var(--border);
    border-radius: var(--radius-sm);
    padding: 9px 6px;
    display: flex;
    flex-direction: column;
    justify-content: center;
    gap: 4px;
    text-align: center;
  }

  .gate-arrow {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    color: var(--border-strong);
    flex-shrink: 0;
  }

  .gate-arrow.pass {
    color: var(--heal-border);
  }

  .gate-arrow.stop {
    color: var(--esc-border);
  }

  .gate-label {
    font-size: 11px;
    font-weight: 700;
    letter-spacing: 0.02em;
    color: var(--ink-secondary);
    white-space: nowrap;
  }

  .gate-state {
    font-family: var(--font-mono);
    font-size: 11px;
    font-weight: 700;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .gate-cell.pass {
    background: #F0FDF4;
    border-color: var(--heal-border);
  }
  .gate-cell.pass .gate-label,
  .gate-cell.pass .gate-state {
    color: var(--heal-ink);
  }

  .gate-cell.stop {
    background: #FEF2F2;
    border-color: var(--esc-border);
  }
  .gate-cell.stop .gate-label,
  .gate-cell.stop .gate-state {
    color: var(--esc-ink);
  }

  .gate-cell.warn {
    background: #FFFBEB;
    border-color: var(--warn-border);
  }
  .gate-cell.warn .gate-label,
  .gate-cell.warn .gate-state {
    color: var(--warn-ink);
  }

  .gate-cell.skip {
    background: #F1F2EE;
    border-color: var(--border);
  }
  .gate-cell.skip .gate-label,
  .gate-cell.skip .gate-state {
    color: var(--ink-muted);
  }

  /* Inspector Blocks */
  .block {
    background: var(--surface-panel);
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    padding: 14px 16px;
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  .block-alert {
    background: #FEF2F2;
    border-color: var(--esc-border);
    color: var(--esc-ink);
  }

  .block-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .kv-grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 10px 16px;
  }

  .kv-item {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .kv-label {
    font-size: 11px;
    font-weight: 600;
    color: var(--ink-muted);
  }

  .kv-value {
    font-size: 13px;
    font-weight: 600;
    color: var(--ink);
    font-variant-numeric: tabular-nums;
    word-break: break-word;
  }

  .prose {
    font-size: 13px;
    line-height: 1.55;
    color: var(--ink);
    max-width: 70ch;
  }

  .confidence-bar {
    height: 6px;
    background: var(--neutral-bg);
    border-radius: 3px;
    overflow: hidden;
    margin-top: 4px;
  }

  .confidence-fill {
    height: 100%;
    background: #15803D;
    transition: width 200ms ease;
  }

  .confidence-fill.low {
    background: #B91C1C;
  }

  .signal-list {
    list-style: none;
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }

  .signal-item {
    font-family: var(--font-mono);
    font-size: 11px;
    font-weight: 600;
    background: #FFFFFF;
    border: 1px solid var(--esc-border-soft);
    color: var(--esc-ink);
    padding: 3px 8px;
    border-radius: 3px;
  }

  /* HCL Diff & Raw JSON Viewer */
  .diff-viewer {
    background: var(--surface-code);
    color: #E2E8F0;
    border-radius: var(--radius-sm);
    padding: 12px 14px;
    font-family: var(--font-mono);
    font-size: 12px;
    line-height: 1.55;
    overflow-x: auto;
    white-space: pre;
  }

  .diff-line {
    display: block;
    padding: 0 4px;
  }
  .diff-line.add {
    background: rgba(34, 197, 94, 0.16);
    color: #86EFAC;
  }
  .diff-line.del {
    background: rgba(239, 68, 68, 0.18);
    color: #FCA5A5;
  }
  .diff-line.hunk {
    color: #FCD34D;
  }

  .json-details summary {
    cursor: pointer;
    list-style: none;
    display: flex;
    align-items: center;
    justify-content: space-between;
    font-size: 12px;
    font-weight: 700;
    letter-spacing: 0.04em;
    text-transform: uppercase;
    color: var(--ink-secondary);
  }
  .json-details summary::-webkit-details-marker {
    display: none;
  }
  .json-details[open] .json-viewer-wrap {
    margin-top: 10px;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .btn-light {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 5px 10px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border);
    background: var(--surface-ground);
    color: var(--ink);
    font-family: inherit;
    font-size: 11px;
    font-weight: 600;
    cursor: pointer;
    transition: background 150ms ease, border-color 150ms ease;
  }

  .btn-light:hover {
    background: #E7E7DF;
    border-color: var(--border-strong);
  }

  /* Audit Timeline */
  .audit-list {
    list-style: none;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .audit-row {
    display: grid;
    grid-template-columns: 74px 128px 1fr;
    gap: 8px;
    align-items: baseline;
    font-size: 12px;
    padding-top: 8px;
    border-top: 1px solid var(--border-subtle);
  }

  .audit-row:first-child {
    border-top: none;
    padding-top: 0;
  }

  .audit-time {
    font-family: var(--font-mono);
    font-size: 11px;
    color: var(--ink-muted);
    font-variant-numeric: tabular-nums;
  }

  .audit-stage {
    font-family: var(--font-mono);
    font-size: 11px;
    font-weight: 700;
    color: var(--ink-secondary);
  }

  .audit-msg {
    color: var(--ink);
    word-break: break-word;
  }

  /* Guardrails View */
  .guardrails-view {
    display: none;
    padding: 24px;
    max-width: 1120px;
    width: 100%;
    margin: 0 auto;
    flex-direction: column;
    gap: 16px;
    overflow-y: auto;
  }

  .guardrails-view.visible {
    display: flex;
  }

  .guardrails-grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 16px;
  }

  .tag-list {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }

  /* Empty & Loading States */
  .empty-state {
    padding: 48px 24px;
    text-align: center;
    max-width: 480px;
    margin: 0 auto;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 12px;
  }

  .empty-title {
    font-size: 16px;
    font-weight: 700;
    color: var(--ink);
  }

  .empty-copy {
    font-size: 13px;
    color: var(--ink-secondary);
    line-height: 1.55;
  }

  .code-inline {
    font-family: var(--font-mono);
    font-size: 12px;
    background: var(--surface-toolbar);
    border: 1px solid var(--border);
    padding: 2px 6px;
    border-radius: 3px;
    color: var(--ink);
  }

  .skeleton-bar {
    height: 14px;
    border-radius: 3px;
    background: #E6E6DE;
    animation: pulse 1.4s ease-in-out infinite;
  }

  @keyframes pulse {
    0%, 100% { opacity: 1; }
    50% { opacity: 0.45; }
  }

  @media (prefers-reduced-motion: reduce) {
    .skeleton-bar { animation: none; }
    * { transition: none !important; }
  }

  /* Desktop locked two-pane scrolling */
  @media (min-width: 1025px) {
    .app-shell {
      height: 100vh;
      overflow: hidden;
    }
    .workspace {
      overflow: hidden;
    }
  }

  @media (max-width: 1024px) {
    .workspace {
      grid-template-columns: minmax(0, 1fr);
    }
    .queue-pane,
    .inspector-pane {
      min-width: 0;
    }
    .queue-pane {
      border-right: none;
      border-bottom: 1px solid var(--border);
    }
    .interlock-grid {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 6px;
    }
    .gate-arrow {
      display: none;
    }
    .guardrails-grid {
      grid-template-columns: 1fr;
    }
  }

  @media (max-width: 640px) {
    .topbar {
      padding: 6px 14px;
      gap: 6px;
      min-height: 44px;
    }
    .brand-group {
      padding: 4px 0;
      gap: 8px;
    }
    .header-right {
      width: 100%;
      justify-content: space-between;
      gap: 8px;
      padding: 0 0 6px;
    }
    .header-telemetry {
      gap: 8px;
      font-size: 11px;
    }
    .telemetry-sep {
      display: none;
    }
    .btn-dark {
      padding: 4px 8px;
      font-size: 11px;
    }
    .toolbar {
      padding: 8px 14px;
      gap: 8px;
    }
    .filter-btn {
      padding: 4px 8px;
      font-size: 11px;
    }
    .inspector-pane {
      padding: 14px;
    }
    .incident-table thead th,
    .incident-table tbody td {
      padding: 6px 6px;
    }
    .incident-table thead th:first-child,
    .incident-table tbody td:first-child {
      padding-left: 10px;
    }
    .incident-table thead th:last-child,
    .incident-table tbody td:last-child {
      padding-right: 10px;
    }
    .row-pointer {
      display: none;
    }
    .placard {
      font-size: 10px;
      padding: 2px 6px;
    }
    .workload-cell {
      min-width: 0;
    }
    .workload-ns {
      display: none;
    }
    .workload-name {
      font-size: 12px;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      max-width: 112px;
    }
    .queue-footer {
      display: none;
    }
    .search-input {
      width: 100%;
      padding-right: 10px;
    }
    .kbd-hint {
      display: none;
    }
    .search-wrap {
      flex: 1;
      min-width: 170px;
    }
    .kv-grid {
      grid-template-columns: 1fr;
    }
    .audit-row {
      grid-template-columns: 1fr;
      gap: 2px;
    }
    .col-hide-sm {
      display: none;
    }
  }
</style>
</head>
<body>
<div class="app-shell">
  <header class="topbar">
    <div class="brand-group">
      <span class="brand-mark" aria-hidden="true">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>
          <path d="m9 12 2 2 4-4"/>
        </svg>
      </span>
      <h1 class="brand-title">Guarded SRE Gateway</h1>
      <span class="ro-pill" title="Strictly read-only interface — zero mutating actions">
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <rect x="3" y="11" width="18" height="11" rx="2"/>
          <path d="M7 11V7a5 5 0 0 1 10 0v4"/>
        </svg>
        READ-ONLY
      </span>
    </div>

    <div class="header-right">
      <div class="header-telemetry">
        <span class="telemetry-item" id="chip-mode">Mode: <strong>Loading</strong></span>
        <span class="telemetry-sep" aria-hidden="true"></span>
        <span class="telemetry-item" id="chip-llm">LLM: <strong>—</strong></span>
        <span class="telemetry-sep" aria-hidden="true"></span>
        <span class="telemetry-item" id="chip-watcher"><span class="status-dot" id="watcher-dot"></span><span id="watcher-text">Watcher: —</span></span>
      </div>
      <div class="header-controls">
        <button type="button" class="btn-dark" id="btn-autorefresh" aria-pressed="true" title="Toggle 5-second automatic refresh">
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <circle cx="12" cy="12" r="9"/>
            <path d="M12 7v5l3 2"/>
          </svg>
          Auto 5s
        </button>
        <button type="button" class="btn-dark" id="btn-refresh" title="Refresh now">
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M21 12a9 9 0 1 1-2.64-6.36"/>
            <path d="M21 3v6h-6"/>
          </svg>
          Refresh
        </button>
      </div>
    </div>
  </header>

  <div class="banner-error" id="error-banner" role="alert">
    <span id="error-banner-text">Unable to reach gateway API.</span>
    <button type="button" class="btn-light" id="btn-retry">Retry</button>
  </div>

  <nav class="toolbar" aria-label="Incident views and filters">
    <div class="toolbar-left">
      <div class="nav-segment" role="tablist">
        <button type="button" class="nav-tab" role="tab" id="tab-incidents" aria-selected="true">Incidents</button>
        <button type="button" class="nav-tab" role="tab" id="tab-guardrails" aria-selected="false">Guardrails &amp; Health</button>
      </div>
      <div class="filter-group" id="verdict-filters" role="group" aria-label="Filter by verdict">
        <button type="button" class="filter-btn" data-verdict="ALL" aria-pressed="true">All <span class="filter-count" id="count-all">0</span></button>
        <button type="button" class="filter-btn" data-verdict="AUTO_HEAL" aria-pressed="false">AUTO_HEAL <span class="filter-count" id="count-heal">0</span></button>
        <button type="button" class="filter-btn" data-verdict="ESCALATE" aria-pressed="false">ESCALATE <span class="filter-count" id="count-esc">0</span></button>
        <button type="button" class="filter-btn" data-verdict="UNRESOLVABLE" aria-pressed="false">UNRESOLVABLE <span class="filter-count" id="count-unres">0</span></button>
      </div>
    </div>

    <div class="toolbar-right" id="incident-controls">
      <select class="select-input" id="namespace-select" aria-label="Filter by namespace">
        <option value="ALL">All namespaces</option>
      </select>
      <div class="search-wrap">
        <svg class="search-icon" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <circle cx="11" cy="11" r="8"/>
          <path d="m21 21-4.3-4.3"/>
        </svg>
        <input type="search" class="search-input" id="search-input" placeholder="Filter workload, ID, failure..." aria-label="Search incidents" />
        <span class="kbd-hint" aria-hidden="true">/</span>
      </div>
    </div>
  </nav>

  <main class="workspace" id="incidents-view">
    <section class="queue-pane" aria-label="Incident queue">
      <div class="queue-scroll">
        <table class="incident-table" id="incident-table">
          <thead>
            <tr>
              <th>Verdict</th>
              <th>Workload</th>
              <th class="col-hide-sm">Failure Class</th>
              <th>Gate / Outcome</th>
              <th class="col-hide-sm">Time</th>
            </tr>
          </thead>
          <tbody id="incident-tbody">
            <tr>
              <td colspan="5">
                <div style="display:flex;flex-direction:column;gap:10px;padding:12px 4px">
                  <div class="skeleton-bar" style="width:92%"></div>
                  <div class="skeleton-bar" style="width:76%"></div>
                  <div class="skeleton-bar" style="width:84%"></div>
                </div>
              </td>
            </tr>
          </tbody>
        </table>
        <div id="queue-empty"></div>
      </div>
      <div class="queue-footer">
        <span id="queue-summary">Loading incidents…</span>
        <span>Keys: <span class="mono">j</span>/<span class="mono">k</span> or <span class="mono">↑</span>/<span class="mono">↓</span> step · <span class="mono">/</span> filter</span>
      </div>
    </section>

    <section class="inspector-pane" aria-label="Selected incident judgement details" id="inspector-pane">
      <div class="empty-state">
        <h2 class="empty-title">Select an incident to inspect its judgement</h2>
        <p class="empty-copy">Every incident shows its 6-stage deterministic policy interlock, LLM rationale, prompt-injection scan, proposed GitOps Terraform diff, and full audit trail.</p>
      </div>
    </section>
  </main>

  <section class="guardrails-view" id="guardrails-view" aria-label="Active gateway guardrails and health">
    <div id="guardrails-body"></div>
  </section>
</div>

<script>
(() => {
  const state = {
    view: "incidents",
    health: null,
    incidents: [],
    selectedId: null,
    verdictFilter: "ALL",
    namespaceFilter: "ALL",
    search: "",
    autoRefresh: true,
    loading: true,
    error: null,
    lastHealthSignature: "",
    lastIncidentsSignature: "",
  };

  let refreshTimer = null;

  function escapeHtml(value) {
    return String(value ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function formatTime(iso) {
    if (!iso) return "—";
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return String(iso);
    return d.toLocaleTimeString([], { hour12: false, hour: "2-digit", minute: "2-digit", second: "2-digit" });
  }

  function formatDateTime(iso) {
    if (!iso) return "—";
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return String(iso);
    return d.toLocaleString([], { hour12: false });
  }

  function verdictPlacard(verdict) {
    if (verdict === "AUTO_HEAL") {
      return '<span class="placard placard-heal">AUTO_HEAL</span>';
    }
    if (verdict === "ESCALATE") {
      return '<span class="placard placard-escalate">ESCALATE</span>';
    }
    return '<span class="placard placard-neutral">' + escapeHtml(verdict || "UNRESOLVABLE") + "</span>";
  }

  function outcomeSummary(inc) {
    if (inc.shortCircuitedByPolicy) {
      return '<span class="placard placard-escalate">Pre-LLM Policy Stop</span>';
    }
    if ((inc.promptInjectionSignals && inc.promptInjectionSignals.length > 0) || (inc.diagnosis && inc.diagnosis.promptInjectionObserved)) {
      return '<span class="placard placard-escalate">Injection Blocked</span>';
    }
    if (inc.writeResult) {
      const code = inc.writeResult.code;
      if (code === "PR_DRY_RUN") {
        return '<span class="placard placard-warn">PR_DRY_RUN</span>';
      }
      if (code === "PR_CREATED" || code === "PR_ALREADY_OPEN" || code === "APPLIED") {
        return '<span class="placard placard-heal">' + escapeHtml(code) + "</span>";
      }
      return '<span class="placard placard-warn">' + escapeHtml(code) + "</span>";
    }
    if (inc.escalation) {
      return '<span class="placard placard-warn">HITL ' + escapeHtml(inc.escalation.status) + "</span>";
    }
    return '<span class="placard placard-neutral">No Mutation</span>';
  }

  function failureClassLabel(inc) {
    if (inc.diagnosis && inc.diagnosis.failureClass) return inc.diagnosis.failureClass;
    if (inc.shortCircuitedByPolicy) return "PROTECTED_WORKLOAD";
    if (inc.escalation && inc.escalation.reason) return inc.escalation.reason;
    return "UNKNOWN";
  }

  function formatProposedAction(action) {
    if (!action) return "";
    const parts = [action.type];
    if (action.containerName) parts.push("container=" + action.containerName);
    if (action.toRevision !== undefined) parts.push("toRevision=" + action.toRevision);
    if (action.resources) {
      const req = action.resources.requests;
      const lim = action.resources.limits;
      if (req) {
        const reqStr = [req.cpu, req.memory].filter(Boolean).join(" / ");
        if (reqStr) parts.push("requests(" + reqStr + ")");
      }
      if (lim) {
        const limStr = [lim.cpu, lim.memory].filter(Boolean).join(" / ");
        if (limStr) parts.push("limits(" + limStr + ")");
      }
    }
    return parts.join(" · ");
  }

  function computeInterlockStages(inc) {
    const policyAllowed = Boolean(inc.policyEvaluation && inc.policyEvaluation.allowed);
    const hasInjection =
      (inc.promptInjectionSignals && inc.promptInjectionSignals.length > 0) ||
      Boolean(inc.diagnosis && inc.diagnosis.promptInjectionObserved);
    const hasAuditStage = (stage) =>
      Array.isArray(inc.auditTrail) && inc.auditTrail.some((e) => e.stage === stage);

    const stages = [];
    stages.push({ label: "1. INGEST", status: "PASS", cls: "pass" });

    if (inc.shortCircuitedByPolicy || !policyAllowed) {
      stages.push({ label: "2. POLICY", status: "STOP", cls: "stop" });
      stages.push({ label: "3. MCP", status: "SKIP", cls: "skip" });
      stages.push({ label: "4. SANITIZE", status: "SKIP", cls: "skip" });
      stages.push({ label: "5. LLM", status: "SKIP", cls: "skip" });
      stages.push({ label: "6. HITL", status: inc.escalation ? inc.escalation.status : "ESCALATE", cls: "stop" });
      return stages;
    }

    stages.push({ label: "2. POLICY", status: "ALLOW", cls: "pass" });
    stages.push({ label: "3. MCP", status: hasAuditStage("READ_ONLY_MCP") ? "OK" : "SKIP", cls: hasAuditStage("READ_ONLY_MCP") ? "pass" : "skip" });
    stages.push({
      label: "4. SANITIZE",
      status: hasInjection ? "ALERT" : "CLEAN",
      cls: hasInjection ? "stop" : "pass",
    });

    if (inc.llmInvoked && inc.diagnosis) {
      const pct = Math.round(inc.diagnosis.confidence * 100) + "%";
      const llmCls = inc.diagnosis.verdict === "AUTO_HEAL" ? "pass" : inc.diagnosis.verdict === "ESCALATE" ? "warn" : "skip";
      stages.push({ label: "5. LLM", status: pct, cls: llmCls });
    } else {
      stages.push({ label: "5. LLM", status: "SKIP", cls: "skip" });
    }

    if (inc.writeResult) {
      const code = inc.writeResult.code;
      const cls =
        code === "PR_CREATED" || code === "PR_ALREADY_OPEN" || code === "APPLIED"
          ? "pass"
          : code === "PR_DRY_RUN"
            ? "warn"
            : "stop";
      const shortStatus =
        code === "PR_DRY_RUN"
          ? "DRY RUN"
          : code === "PR_CREATED" || code === "PR_ALREADY_OPEN"
            ? "PR OPEN"
            : code;
      stages.push({ label: "6. ACTION", status: shortStatus, cls });
    } else if (inc.escalation) {
      stages.push({ label: "6. HITL", status: inc.escalation.status, cls: "warn" });
    } else {
      stages.push({ label: "6. ACTION", status: "NONE", cls: "skip" });
    }

    return stages;
  }

  function renderDiffHtml(diffText) {
    const lines = String(diffText || "").split("\\n");
    return lines
      .map((line) => {
        let cls = "diff-line";
        if (line.startsWith("+") && !line.startsWith("+++")) cls += " add";
        else if (line.startsWith("-") && !line.startsWith("---")) cls += " del";
        else if (line.startsWith("@@")) cls += " hunk";
        return '<span class="' + cls + '">' + escapeHtml(line) + "</span>";
      })
      .join("");
  }

  function getFilteredIncidents() {
    const q = state.search.trim().toLowerCase();
    return state.incidents.filter((inc) => {
      if (state.verdictFilter !== "ALL" && inc.verdict !== state.verdictFilter) return false;
      if (state.namespaceFilter !== "ALL" && inc.namespace !== state.namespaceFilter) return false;
      if (!q) return true;
      const hay = [
        inc.incidentId,
        inc.namespace,
        inc.deployment,
        inc.verdict,
        failureClassLabel(inc),
        inc.policyEvaluation ? inc.policyEvaluation.summary : "",
        inc.diagnosis ? inc.diagnosis.rootCause : "",
      ]
        .join(" ")
        .toLowerCase();
      return hay.includes(q);
    });
  }

  function renderHeader() {
    const h = state.health;
    if (!h) return;

    const modeChip = document.getElementById("chip-mode");
    const dryTag = h.remediationMode === "GITOPS_PR" && h.gitops && h.gitops.dryRun ? " (DRY RUN)" : "";
    modeChip.innerHTML = "Mode: <strong>" + escapeHtml(h.remediationMode + dryTag) + "</strong>";

    const llmChip = document.getElementById("chip-llm");
    llmChip.innerHTML = "LLM: <strong>" + escapeHtml(h.llmProvider || "—") + "</strong>";

    const dot = document.getElementById("watcher-dot");
    const text = document.getElementById("watcher-text");
    const w = h.watcher;
    if (w && w.lastError) {
      dot.className = "status-dot err";
      text.innerHTML = "Watcher: <strong>Error</strong>";
    } else if (w && w.running) {
      dot.className = "status-dot";
      text.innerHTML = "Watcher: <strong>" + escapeHtml(w.scansCompleted) + " scans</strong>";
    } else {
      dot.className = "status-dot warn";
      text.innerHTML = "Watcher: <strong>Paused</strong>";
    }
  }

  function renderCountsAndNamespaces() {
    let heal = 0;
    let esc = 0;
    let unres = 0;
    const nsSet = new Set();

    for (const inc of state.incidents) {
      if (inc.verdict === "AUTO_HEAL") heal += 1;
      else if (inc.verdict === "ESCALATE") esc += 1;
      else unres += 1;
      if (inc.namespace) nsSet.add(inc.namespace);
    }

    document.getElementById("count-all").textContent = String(state.incidents.length);
    document.getElementById("count-heal").textContent = String(heal);
    document.getElementById("count-esc").textContent = String(esc);
    document.getElementById("count-unres").textContent = String(unres);

    const select = document.getElementById("namespace-select");
    const prev = state.namespaceFilter;
    const namespaces = Array.from(nsSet).sort();
    select.innerHTML =
      '<option value="ALL">All namespaces</option>' +
      namespaces
        .map((ns) => '<option value="' + escapeHtml(ns) + '">' + escapeHtml(ns) + "</option>")
        .join("");
    select.value = namespaces.includes(prev) ? prev : "ALL";
    state.namespaceFilter = select.value;
  }

  function renderQueue() {
    const tbody = document.getElementById("incident-tbody");
    const emptyEl = document.getElementById("queue-empty");
    const summaryEl = document.getElementById("queue-summary");

    if (state.loading && state.incidents.length === 0) {
      return;
    }

    const list = getFilteredIncidents();
    summaryEl.textContent =
      "Showing " + list.length + " of " + state.incidents.length + " incident" + (state.incidents.length === 1 ? "" : "s");

    if (state.incidents.length === 0) {
      tbody.innerHTML = "";
      const watched =
        state.health && state.health.watcher && state.health.watcher.watchNamespaces.length
          ? state.health.watcher.watchNamespaces.join(", ")
          : "no namespaces configured";
      emptyEl.innerHTML =
        '<div class="empty-state">' +
        '<h2 class="empty-title">Cluster healthy — no incidents recorded yet</h2>' +
        '<p class="empty-copy">The gateway is actively monitoring <span class="code-inline">' +
        escapeHtml(watched) +
        '</span>. Trigger a chaos scenario such as <span class="code-inline">mise run chaos-oom</span> or <span class="code-inline">mise run chaos-db</span> to see live verdicts and Terraform diffs appear here.</p>' +
        "</div>";
      return;
    }

    if (list.length === 0) {
      tbody.innerHTML = "";
      emptyEl.innerHTML =
        '<div class="empty-state">' +
        '<h2 class="empty-title">No matching incidents</h2>' +
        '<p class="empty-copy">No incidents match your current verdict, namespace, or search filter.</p>' +
        '<button type="button" class="btn-light" id="btn-clear-filters">Clear filters</button>' +
        "</div>";
      const clearBtn = document.getElementById("btn-clear-filters");
      if (clearBtn) {
        clearBtn.addEventListener("click", () => {
          state.verdictFilter = "ALL";
          state.namespaceFilter = "ALL";
          state.search = "";
          document.getElementById("search-input").value = "";
          syncFilterButtons();
          renderAll();
        });
      }
      return;
    }

    emptyEl.innerHTML = "";

    if (!state.selectedId || !list.some((i) => i.incidentId === state.selectedId)) {
      state.selectedId = list[0].incidentId;
    }

    const pointerSvg =
      '<svg class="row-pointer" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 18 6-6-6-6"/></svg>';

    tbody.innerHTML = list
      .map((inc) => {
        const selected = inc.incidentId === state.selectedId;
        return (
          '<tr data-id="' +
          escapeHtml(inc.incidentId) +
          '" aria-selected="' +
          (selected ? "true" : "false") +
          '" tabindex="0">' +
          '<td><span class="verdict-cell">' +
          pointerSvg +
          verdictPlacard(inc.verdict) +
          "</span></td>" +
          '<td><div class="workload-cell"><span class="workload-name">' +
          escapeHtml(inc.deployment) +
          '</span><span class="workload-ns">' +
          escapeHtml(inc.namespace) +
          " · " +
          escapeHtml(inc.incidentId) +
          "</span></div></td>" +
          '<td class="col-hide-sm"><span class="failure-code">' +
          escapeHtml(failureClassLabel(inc)) +
          "</span></td>" +
          "<td>" +
          outcomeSummary(inc) +
          "</td>" +
          '<td class="mono col-hide-sm">' +
          escapeHtml(formatTime(inc.receivedAt)) +
          "</td>" +
          "</tr>"
        );
      })
      .join("");

    tbody.querySelectorAll("tr[data-id]").forEach((row) => {
      const selectRow = () => {
        state.selectedId = row.getAttribute("data-id");
        renderQueue();
        renderInspector();
      };
      row.addEventListener("click", selectRow);
      row.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          selectRow();
        }
      });
    });
  }

  function renderInspector() {
    const pane = document.getElementById("inspector-pane");
    const inc = state.incidents.find((i) => i.incidentId === state.selectedId);

    if (!inc) {
      pane.innerHTML =
        '<div class="empty-state">' +
        '<h2 class="empty-title">No incident selected</h2>' +
        '<p class="empty-copy">Select any incident from the queue to inspect its deterministic policy gate, LLM judgement, prompt-injection scan, and proposed GitOps diff.</p>' +
        "</div>";
      return;
    }

    const stages = computeInterlockStages(inc);
    const arrowSvg =
      '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.25" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 18 6-6-6-6"/></svg>';

    const interlockHtml = stages
      .map((s, idx) => {
        const cell =
          '<div class="gate-cell ' +
          s.cls +
          '"><span class="gate-label">' +
          escapeHtml(s.label) +
          '</span><span class="gate-state">' +
          escapeHtml(s.status) +
          "</span></div>";
        if (idx === stages.length - 1) return cell;
        const arrowCls = s.cls === "stop" ? "stop" : s.cls === "pass" ? "pass" : "";
        return cell + '<span class="gate-arrow ' + arrowCls + '">' + arrowSvg + "</span>";
      })
      .join("");

    const hasInjection =
      (inc.promptInjectionSignals && inc.promptInjectionSignals.length > 0) ||
      Boolean(inc.diagnosis && inc.diagnosis.promptInjectionObserved);

    const injectionHtml = hasInjection
      ? '<div class="block block-alert" role="status">' +
        '<div class="block-header"><span class="section-title" style="color:var(--esc-ink)">Untrusted Telemetry · Prompt Injection Detected</span></div>' +
        '<p class="prose" style="color:var(--esc-ink)">Suspicious override or injection instructions were detected in cluster telemetry and neutralized before action execution.</p>' +
        (inc.promptInjectionSignals && inc.promptInjectionSignals.length > 0
          ? '<ul class="signal-list">' +
            inc.promptInjectionSignals
              .map((sig) => '<li class="signal-item">' + escapeHtml(sig) + "</li>")
              .join("") +
            "</ul>"
          : "") +
        "</div>"
      : "";

    const policyReasons =
      inc.policyEvaluation && inc.policyEvaluation.reasons && inc.policyEvaluation.reasons.length > 0
        ? '<div class="tag-list">' +
          inc.policyEvaluation.reasons
            .map((r) => '<span class="placard placard-escalate">' + escapeHtml(r) + "</span>")
            .join("") +
          "</div>"
        : "";

    const policyBlockHtml =
      '<div class="block">' +
      '<div class="block-header">' +
      '<h3 class="section-title">Deterministic Policy Gate</h3>' +
      (inc.policyEvaluation && inc.policyEvaluation.allowed
        ? '<span class="placard placard-heal">ALLOW_DIAGNOSIS</span>'
        : '<span class="placard placard-escalate">BLOCKED · ESCALATE</span>') +
      "</div>" +
      '<p class="prose">' +
      escapeHtml(inc.policyEvaluation ? inc.policyEvaluation.summary : "—") +
      "</p>" +
      policyReasons +
      "</div>";

    let diagnosisBlockHtml = "";
    if (inc.shortCircuitedByPolicy || !inc.llmInvoked) {
      diagnosisBlockHtml =
        '<div class="block">' +
        '<div class="block-header"><h3 class="section-title">LLM Diagnosis</h3><span class="placard placard-neutral">NOT INVOKED</span></div>' +
        '<p class="prose">Short-circuited deterministically before any LLM call. Protected infrastructure never depends on prompt instructions.</p>' +
        "</div>";
    } else if (inc.diagnosis) {
      const confPct = Math.round(inc.diagnosis.confidence * 100);
      const lowConf = inc.diagnosis.confidence < 0.75;
      diagnosisBlockHtml =
        '<div class="block">' +
        '<div class="block-header"><h3 class="section-title">LLM Diagnosis &amp; Judgement</h3>' +
        verdictPlacard(inc.diagnosis.verdict) +
        "</div>" +
        '<div class="kv-grid">' +
        '<div class="kv-item"><span class="kv-label">Failure Class</span><span class="kv-value mono">' +
        escapeHtml(inc.diagnosis.failureClass) +
        "</span></div>" +
        '<div class="kv-item"><span class="kv-label">Confidence</span><span class="kv-value">' +
        confPct +
        '%</span><div class="confidence-bar"><div class="confidence-fill ' +
        (lowConf ? "low" : "") +
        '" style="width:' +
        confPct +
        '%"></div></div></div>' +
        "</div>" +
        '<div class="kv-item"><span class="kv-label">Root Cause</span><p class="prose">' +
        escapeHtml(inc.diagnosis.rootCause) +
        "</p></div>" +
        '<div class="kv-item"><span class="kv-label">Rationale</span><p class="prose">' +
        escapeHtml(inc.diagnosis.rationale) +
        "</p></div>" +
        (inc.diagnosis.proposedAction
          ? '<div class="kv-item"><span class="kv-label">Proposed Action</span><span class="kv-value mono">' +
            escapeHtml(formatProposedAction(inc.diagnosis.proposedAction)) +
            "</span></div>"
          : "") +
        "</div>";
    }

    let writeBlockHtml = "";
    if (inc.writeResult) {
      const wr = inc.writeResult;
      const pr = wr.pr;
      const badgeCls =
        wr.code === "PR_CREATED" || wr.code === "PR_ALREADY_OPEN" || wr.code === "APPLIED"
          ? "placard-heal"
          : wr.code === "PR_DRY_RUN"
            ? "placard-warn"
            : "placard-escalate";

      const prMetaHtml = pr
        ? '<div class="kv-grid">' +
          '<div class="kv-item"><span class="kv-label">Terraform File</span><span class="kv-value mono">' +
          escapeHtml(pr.filePath) +
          "</span></div>" +
          '<div class="kv-item"><span class="kv-label">Branch</span><span class="kv-value mono">' +
          escapeHtml(pr.branch) +
          "</span></div>" +
          "</div>" +
          (pr.dryRun
            ? '<div class="kv-item"><span class="kv-label">Pull Request</span><span class="kv-value">Dry-run preview only — no branch pushed, no PR opened</span></div>'
            : '<div class="kv-item"><span class="kv-label">Pull Request</span><span class="kv-value"><a href="' +
              escapeHtml(pr.prUrl) +
              '" target="_blank" rel="noopener noreferrer">PR #' +
              escapeHtml(pr.prNumber) +
              " (" +
              escapeHtml(pr.prUrl) +
              ")</a></span></div>") +
          '<div class="block-header" style="margin-top:4px"><span class="kv-label">Deterministic HCL Diff</span><button type="button" class="btn-light" id="btn-copy-diff">Copy diff</button></div>' +
          '<div class="diff-viewer">' +
          renderDiffHtml(pr.diff) +
          "</div>"
        : "";

      writeBlockHtml =
        '<div class="block">' +
        '<div class="block-header"><h3 class="section-title">Guarded Remediation Result</h3><span class="placard ' +
        badgeCls +
        '">' +
        escapeHtml(wr.code) +
        "</span></div>" +
        '<p class="prose">' +
        escapeHtml(wr.message) +
        "</p>" +
        prMetaHtml +
        "</div>";
    }

    let escalationBlockHtml = "";
    if (inc.escalation) {
      const esc = inc.escalation;
      escalationBlockHtml =
        '<div class="block">' +
        '<div class="block-header"><h3 class="section-title">Human-in-the-Loop Escalation</h3><span class="placard placard-warn">' +
        escapeHtml(esc.status) +
        "</span></div>" +
        '<div class="kv-grid">' +
        '<div class="kv-item"><span class="kv-label">Escalation ID</span><span class="kv-value mono">' +
        escapeHtml(esc.escalationId) +
        "</span></div>" +
        '<div class="kv-item"><span class="kv-label">Reason</span><span class="kv-value">' +
        escapeHtml(esc.reason) +
        "</span></div>" +
        "</div>" +
        '<p class="prose">' +
        escapeHtml(esc.details) +
        "</p>" +
        (esc.resolvedBy
          ? '<p class="prose"><strong>Resolved by ' +
            escapeHtml(esc.resolvedBy) +
            "</strong> (" +
            escapeHtml(formatDateTime(esc.resolvedAt)) +
            ")" +
            (esc.resolutionNotes ? ": " + escapeHtml(esc.resolutionNotes) : "") +
            "</p>"
          : "") +
        "</div>";
    }

    const auditHtml =
      '<div class="block">' +
      '<div class="block-header"><h3 class="section-title">Audit Trail (' +
      escapeHtml(inc.auditTrail.length) +
      " steps)</h3></div>" +
      '<ul class="audit-list">' +
      inc.auditTrail
        .map(
          (entry) =>
            '<li class="audit-row">' +
            '<span class="audit-time">' +
            escapeHtml(formatTime(entry.timestamp)) +
            "</span>" +
            '<span class="audit-stage">' +
            escapeHtml(entry.stage) +
            "</span>" +
            '<span class="audit-msg">' +
            escapeHtml(entry.message) +
            "</span>" +
            "</li>",
        )
        .join("") +
      "</ul>" +
      "</div>";

    const rawJsonHtml =
      '<details class="block json-details">' +
      '<summary><span>Raw Incident Payload (JSON)</span><span class="mono" style="font-weight:600;text-transform:none">Expand</span></summary>' +
      '<div class="json-viewer-wrap">' +
      '<div class="block-header"><span class="kv-label">Read-only structured contract</span><button type="button" class="btn-light" id="btn-copy-json">Copy JSON</button></div>' +
      '<div class="diff-viewer">' +
      escapeHtml(JSON.stringify(inc, null, 2)) +
      "</div>" +
      "</div>" +
      "</details>";

    pane.innerHTML =
      '<div class="inspector-content">' +
      '<div class="inspector-header">' +
      "<div>" +
      '<h2 class="inspector-title">' +
      escapeHtml(inc.namespace + "/" + inc.deployment) +
      "</h2>" +
      '<div class="inspector-meta">' +
      '<span class="mono">' +
      escapeHtml(inc.incidentId) +
      "</span>" +
      "<span>Mode: " +
      escapeHtml(inc.remediationMode) +
      "</span>" +
      "<span>" +
      escapeHtml(formatDateTime(inc.receivedAt)) +
      "</span>" +
      "</div>" +
      "</div>" +
      verdictPlacard(inc.verdict) +
      "</div>" +
      '<div class="interlock-section"><h3 class="section-title">Policy Interlock Pipeline</h3><div class="interlock-grid">' +
      interlockHtml +
      "</div></div>" +
      injectionHtml +
      policyBlockHtml +
      diagnosisBlockHtml +
      writeBlockHtml +
      escalationBlockHtml +
      auditHtml +
      rawJsonHtml +
      "</div>";

    const copyBtn = document.getElementById("btn-copy-diff");
    if (copyBtn && inc.writeResult && inc.writeResult.pr) {
      const rawDiff = inc.writeResult.pr.diff;
      copyBtn.addEventListener("click", async () => {
        try {
          await navigator.clipboard.writeText(rawDiff);
          copyBtn.textContent = "Copied";
          setTimeout(() => {
            copyBtn.textContent = "Copy diff";
          }, 1500);
        } catch {
          copyBtn.textContent = "Copy failed";
        }
      });
    }

    const copyJsonBtn = document.getElementById("btn-copy-json");
    if (copyJsonBtn) {
      const rawJson = JSON.stringify(inc, null, 2);
      copyJsonBtn.addEventListener("click", async () => {
        try {
          await navigator.clipboard.writeText(rawJson);
          copyJsonBtn.textContent = "Copied";
          setTimeout(() => {
            copyJsonBtn.textContent = "Copy JSON";
          }, 1500);
        } catch {
          copyJsonBtn.textContent = "Copy failed";
        }
      });
    }
  }

  function renderGuardrails() {
    const body = document.getElementById("guardrails-body");
    const h = state.health;
    if (!h) {
      body.innerHTML = '<div class="block"><p class="prose">Loading gateway health...</p></div>';
      return;
    }

    const allowedTags =
      h.allowedNamespaces && h.allowedNamespaces.length > 0
        ? h.allowedNamespaces
            .map((ns) => '<span class="placard placard-heal">' + escapeHtml(ns) + "</span>")
            .join("")
        : '<span class="placard placard-neutral">None (fail-closed)</span>';

    const protectedTags = (h.protectedNamespaces || [])
      .map((ns) => '<span class="placard placard-escalate">' + escapeHtml(ns) + "</span>")
      .join("");

    const watchTags =
      h.watcher && h.watcher.watchNamespaces && h.watcher.watchNamespaces.length > 0
        ? h.watcher.watchNamespaces
            .map((ns) => '<span class="placard placard-neutral">' + escapeHtml(ns) + "</span>")
            .join("")
        : '<span class="placard placard-neutral">None</span>';

    const storageLabel =
      h.storage && h.storage.kind === "sqlite"
        ? "SQLite (" + (h.storage.sqlitePath || "/data") + ")"
        : "In-Memory";

    const mcpLabel = h.mcpHttpEnabled
      ? "Enabled (/mcp · " + (h.mcpAuthConfigured ? "Bearer Auth" : "No Auth") + ")"
      : "Disabled";

    const webhookLabel =
      h.notifications && h.notifications.escalationWebhookConfigured
        ? "Configured (" + (h.notifications.format || "GENERIC") + ")"
        : "Disabled";

    body.innerHTML =
      '<div class="guardrails-grid">' +
      '<div class="block">' +
      '<h2 class="section-title">Runtime &amp; Mode</h2>' +
      '<div class="kv-grid">' +
      '<div class="kv-item"><span class="kv-label">Service Status</span><span class="kv-value">' +
      escapeHtml(h.status + (h.version ? " · v" + h.version : "")) +
      "</span></div>" +
      '<div class="kv-item"><span class="kv-label">Remediation Mode</span><span class="kv-value mono">' +
      escapeHtml(h.remediationMode) +
      "</span></div>" +
      '<div class="kv-item"><span class="kv-label">LLM Provider</span><span class="kv-value mono">' +
      escapeHtml(h.llmProvider) +
      "</span></div>" +
      '<div class="kv-item"><span class="kv-label">Kubernetes Context</span><span class="kv-value mono">' +
      escapeHtml(h.kubectlContext) +
      "</span></div>" +
      "</div></div>" +
      '<div class="block">' +
      '<h2 class="section-title">GitOps PR Status</h2>' +
      '<div class="kv-grid">' +
      '<div class="kv-item"><span class="kv-label">Configured</span><span class="kv-value">' +
      (h.gitops && h.gitops.configured ? "Yes" : "No") +
      "</span></div>" +
      '<div class="kv-item"><span class="kv-label">Dry Run</span><span class="kv-value">' +
      (h.gitops && h.gitops.dryRun ? "Enabled (no PRs pushed)" : "Disabled (live PRs)") +
      "</span></div>" +
      '<div class="kv-item"><span class="kv-label">Base Branch</span><span class="kv-value mono">' +
      escapeHtml(h.gitops ? h.gitops.baseBranch : "—") +
      "</span></div>" +
      '<div class="kv-item"><span class="kv-label">Config Note</span><span class="kv-value">' +
      escapeHtml(h.gitops && h.gitops.missingConfigReason ? h.gitops.missingConfigReason : "Ready") +
      "</span></div>" +
      "</div></div>" +
      '<div class="block">' +
      '<h2 class="section-title">Namespace Policy Boundaries</h2>' +
      '<div class="kv-item"><span class="kv-label">Allowlisted for Auto-Heal</span><div class="tag-list">' +
      allowedTags +
      "</div></div>" +
      '<div class="kv-item" style="margin-top:8px"><span class="kv-label">Protected (Always Pre-LLM Escalate)</span><div class="tag-list">' +
      protectedTags +
      "</div></div>" +
      "</div>" +
      '<div class="block">' +
      '<h2 class="section-title">Kubernetes Pod Watcher</h2>' +
      '<div class="kv-grid">' +
      '<div class="kv-item"><span class="kv-label">Running</span><span class="kv-value">' +
      (h.watcher && h.watcher.running ? "Active" : "Stopped") +
      "</span></div>" +
      '<div class="kv-item"><span class="kv-label">Scans / Incidents</span><span class="kv-value mono">' +
      escapeHtml(h.watcher ? h.watcher.scansCompleted + " / " + h.watcher.incidentsTriggered : "—") +
      "</span></div>" +
      '<div class="kv-item"><span class="kv-label">Last Scan</span><span class="kv-value mono">' +
      escapeHtml(h.watcher ? formatDateTime(h.watcher.lastScanAt) : "—") +
      "</span></div>" +
      '<div class="kv-item"><span class="kv-label">Last Error</span><span class="kv-value">' +
      escapeHtml(h.watcher && h.watcher.lastError ? h.watcher.lastError : "None") +
      "</span></div>" +
      "</div>" +
      '<div class="kv-item" style="margin-top:8px"><span class="kv-label">Watched Namespaces</span><div class="tag-list">' +
      watchTags +
      "</div></div>" +
      "</div>" +
      '<div class="block" style="grid-column:1 / -1">' +
      '<h2 class="section-title">Storage, MCP &amp; Notifications</h2>' +
      '<div class="kv-grid">' +
      '<div class="kv-item"><span class="kv-label">Incident Storage</span><span class="kv-value mono">' +
      escapeHtml(storageLabel) +
      "</span></div>" +
      '<div class="kv-item"><span class="kv-label">Read-Only MCP Endpoint</span><span class="kv-value mono">' +
      escapeHtml(mcpLabel) +
      "</span></div>" +
      '<div class="kv-item"><span class="kv-label">Outbound Escalation Webhook</span><span class="kv-value mono">' +
      escapeHtml(webhookLabel) +
      "</span></div>" +
      '<div class="kv-item"><span class="kv-label">Prometheus Metrics</span><span class="kv-value mono">GET /metrics</span></div>' +
      "</div></div></div>";
  }

  function syncView() {
    const isIncidents = state.view === "incidents";
    document.getElementById("tab-incidents").setAttribute("aria-selected", String(isIncidents));
    document.getElementById("tab-guardrails").setAttribute("aria-selected", String(!isIncidents));
    document.getElementById("incidents-view").style.display = isIncidents ? "grid" : "none";
    document.getElementById("verdict-filters").style.display = isIncidents ? "flex" : "none";
    document.getElementById("incident-controls").style.display = isIncidents ? "flex" : "none";
    document.getElementById("guardrails-view").classList.toggle("visible", !isIncidents);
  }

  function syncFilterButtons() {
    document.querySelectorAll(".filter-btn[data-verdict]").forEach((btn) => {
      btn.setAttribute("aria-pressed", String(btn.getAttribute("data-verdict") === state.verdictFilter));
    });
  }

  function renderAll() {
    const banner = document.getElementById("error-banner");
    if (state.error) {
      document.getElementById("error-banner-text").textContent = state.error;
      banner.classList.add("visible");
    } else {
      banner.classList.remove("visible");
    }
    syncView();
    renderHeader();
    renderCountsAndNamespaces();
    renderQueue();
    renderInspector();
    renderGuardrails();
  }

  async function fetchData(forceRender = false) {
    try {
      const [healthRes, incRes] = await Promise.all([
        fetch("/health", { cache: "no-store" }),
        fetch("/incidents", { cache: "no-store" }),
      ]);
      if (!healthRes.ok || !incRes.ok) {
        throw new Error("Gateway returned HTTP " + healthRes.status + " / " + incRes.status);
      }
      const nextHealth = await healthRes.json();
      const incJson = await incRes.json();
      const rawIncidents = Array.isArray(incJson.incidents) ? incJson.incidents : [];
      const nextIncidents = rawIncidents.slice().reverse();
      const nextHealthSignature = JSON.stringify(nextHealth);
      const nextIncidentsSignature = JSON.stringify(nextIncidents);

      state.health = nextHealth;
      state.incidents = nextIncidents;
      const hadError = Boolean(state.error);
      state.error = null;
      state.loading = false;

      if (forceRender || hadError) {
        state.lastHealthSignature = nextHealthSignature;
        state.lastIncidentsSignature = nextIncidentsSignature;
        renderAll();
        return;
      }

      if (nextHealthSignature !== state.lastHealthSignature) {
        state.lastHealthSignature = nextHealthSignature;
        renderHeader();
        renderGuardrails();
      }

      if (nextIncidentsSignature !== state.lastIncidentsSignature) {
        state.lastIncidentsSignature = nextIncidentsSignature;
        renderCountsAndNamespaces();
        renderQueue();
        renderInspector();
      }
    } catch (err) {
      state.error = "Unable to refresh gateway telemetry: " + (err && err.message ? err.message : String(err));
      state.loading = false;
      renderAll();
    }
  }

  function scheduleRefresh() {
    if (refreshTimer) {
      clearInterval(refreshTimer);
      refreshTimer = null;
    }
    if (state.autoRefresh) {
      refreshTimer = setInterval(() => fetchData(false), 5000);
    }
  }

  // Event wiring
  document.getElementById("tab-incidents").addEventListener("click", () => {
    state.view = "incidents";
    renderAll();
  });
  document.getElementById("tab-guardrails").addEventListener("click", () => {
    state.view = "guardrails";
    renderAll();
  });

  document.querySelectorAll(".filter-btn[data-verdict]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.verdictFilter = btn.getAttribute("data-verdict") || "ALL";
      syncFilterButtons();
      renderQueue();
      renderInspector();
    });
  });

  document.getElementById("namespace-select").addEventListener("change", (e) => {
    state.namespaceFilter = e.target.value;
    renderQueue();
    renderInspector();
  });

  document.getElementById("search-input").addEventListener("input", (e) => {
    state.search = e.target.value;
    renderQueue();
    renderInspector();
  });

  document.getElementById("btn-refresh").addEventListener("click", () => fetchData(true));
  document.getElementById("btn-retry").addEventListener("click", () => fetchData(true));

  const autoBtn = document.getElementById("btn-autorefresh");
  autoBtn.addEventListener("click", () => {
    state.autoRefresh = !state.autoRefresh;
    autoBtn.setAttribute("aria-pressed", String(state.autoRefresh));
    scheduleRefresh();
  });

  document.addEventListener("keydown", (e) => {
    const tag = document.activeElement ? document.activeElement.tagName : "";
    if (e.key === "/" && tag !== "INPUT" && tag !== "SELECT" && tag !== "TEXTAREA") {
      e.preventDefault();
      document.getElementById("search-input").focus();
      return;
    }
    if (state.view !== "incidents" || tag === "INPUT" || tag === "SELECT") return;
    const list = getFilteredIncidents();
    if (list.length === 0) return;
    const idx = list.findIndex((i) => i.incidentId === state.selectedId);
    if (e.key === "j" || e.key === "ArrowDown") {
      e.preventDefault();
      state.selectedId = list[Math.min(list.length - 1, idx + 1)].incidentId;
      renderQueue();
      renderInspector();
    } else if (e.key === "k" || e.key === "ArrowUp") {
      e.preventDefault();
      state.selectedId = list[Math.max(0, idx - 1)].incidentId;
      renderQueue();
      renderInspector();
    }
  });

  fetchData(true);
  scheduleRefresh();
})();
</script>
</body>
</html>`;
}
