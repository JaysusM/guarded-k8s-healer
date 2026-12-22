const port = Number.parseInt(process.env.WEBHOOK_SINK_PORT ?? "9090", 10);
const host = process.env.WEBHOOK_SINK_HOST ?? "127.0.0.1";

interface SlackBlock {
  type?: string;
  text?: { type?: string; text?: string };
}

interface RecordedWebhook {
  id: number;
  receivedAt: string;
  method: string;
  path: string;
  kind: "slack" | "generic" | "text";
  statusCode: number;
  body: unknown;
}

const history: RecordedWebhook[] = [];
let nextId = 1;

function isSlackPayload(body: unknown): body is { text: string; blocks: SlackBlock[] } {
  return (
    typeof body === "object" &&
    body !== null &&
    typeof (body as Record<string, unknown>).text === "string" &&
    Array.isArray((body as Record<string, unknown>).blocks)
  );
}

function renderSlackPreview(payload: { text: string; blocks: SlackBlock[] }): string {
  const lines: string[] = [
    "┌──────────────────── SLACK MESSAGE PREVIEW ────────────────────",
    `│ Fallback: ${payload.text}`,
    "├───────────────────────────────────────────────────────────────",
  ];
  for (const block of payload.blocks) {
    const text = block.text?.text ?? "";
    for (const line of text.split("\n")) {
      lines.push(`│ ${line}`);
    }
    lines.push("│");
  }
  lines.push("└───────────────────────────────────────────────────────────────");
  return lines.join("\n");
}

function renderInspectorHtml(): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Local Webhook Sink — Slack & Generic Preview</title>
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body {
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    background: #1a1d21;
    color: #d1d2d3;
    min-height: 100vh;
  }
  header {
    background: #121016;
    border-bottom: 1px solid #2c2d30;
    padding: 14px 24px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 16px;
  }
  .title { font-size: 16px; font-weight: 700; color: #fff; }
  .sub { font-size: 12px; color: #9a9b9e; margin-top: 2px; }
  .endpoints {
    display: flex;
    gap: 8px;
    flex-wrap: wrap;
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 11px;
  }
  .pill {
    background: #222529;
    border: 1px solid #35373b;
    padding: 4px 8px;
    border-radius: 4px;
    color: #e8e8e8;
  }
  .btn {
    background: #2c2d30;
    color: #fff;
    border: 1px solid #424448;
    border-radius: 5px;
    padding: 6px 12px;
    font-size: 12px;
    font-weight: 600;
    cursor: pointer;
  }
  .btn:hover { background: #383a3e; }
  main {
    max-width: 960px;
    margin: 24px auto;
    padding: 0 20px 48px;
    display: flex;
    flex-direction: column;
    gap: 16px;
  }
  .empty {
    background: #222529;
    border: 1px dashed #3a3d42;
    border-radius: 8px;
    padding: 36px 24px;
    text-align: center;
    color: #9a9b9e;
    line-height: 1.6;
  }
  .empty code {
    background: #121016;
    padding: 2px 6px;
    border-radius: 4px;
    color: #e0a96d;
  }
  .card {
    background: #222529;
    border: 1px solid #35373b;
    border-radius: 8px;
    overflow: hidden;
  }
  .card-head {
    background: #1d2024;
    border-bottom: 1px solid #2e3136;
    padding: 8px 14px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    font-size: 12px;
    color: #ababad;
  }
  .badge {
    display: inline-block;
    padding: 2px 7px;
    border-radius: 4px;
    font-weight: 700;
    font-size: 11px;
    text-transform: uppercase;
    margin-right: 8px;
  }
  .badge-slack { background: #4a154b; color: #f8d7fa; }
  .badge-generic { background: #1d4ed8; color: #dbeafe; }
  .badge-fail { background: #991b1b; color: #fee2e2; }
  .slack-msg {
    padding: 14px 16px;
    display: flex;
    gap: 12px;
    background: #1a1d21;
  }
  .slack-avatar {
    width: 36px;
    height: 36px;
    border-radius: 6px;
    background: #0f766e;
    color: #fff;
    display: flex;
    align-items: center;
    justify-content: center;
    font-weight: 800;
    font-size: 14px;
    flex-shrink: 0;
  }
  .slack-body { flex: 1; min-width: 0; }
  .slack-author { font-weight: 700; color: #fff; font-size: 14px; }
  .slack-app {
    background: #2c2d30;
    color: #ababad;
    font-size: 10px;
    padding: 1px 5px;
    border-radius: 3px;
    margin-left: 6px;
    font-weight: 700;
  }
  .slack-time { color: #868686; font-size: 11px; margin-left: 6px; }
  .slack-blocks {
    margin-top: 8px;
    border-left: 3px solid #e11d48;
    padding-left: 12px;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .slack-header { font-size: 15px; font-weight: 700; color: #fff; }
  .slack-section { font-size: 13px; line-height: 1.55; color: #d1d2d3; white-space: pre-wrap; }
  .slack-section code {
    background: #2c2d30;
    color: #e8912d;
    padding: 1px 5px;
    border-radius: 3px;
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 12px;
  }
  details summary {
    cursor: pointer;
    padding: 8px 14px;
    font-size: 11px;
    color: #9a9b9e;
    border-top: 1px solid #2e3136;
  }
  pre {
    background: #121016;
    color: #d1d2d3;
    padding: 12px 14px;
    font-size: 12px;
    overflow-x: auto;
    line-height: 1.5;
  }
</style>
</head>
<body>
  <header>
    <div>
      <div class="title">#sre-alerts — Local Webhook Sink</div>
      <div class="sub">Auto-refreshes every 1.5s · Previews both Slack Block Kit and Generic JSON webhooks</div>
    </div>
    <div style="display:flex;align-items:center;gap:10px">
      <div class="endpoints">
        <span class="pill">POST /slack</span>
        <span class="pill">POST /generic</span>
        <span class="pill">POST /fail (503)</span>
      </div>
      <button class="btn" id="clear-btn">Clear</button>
    </div>
  </header>
  <main id="feed"></main>
<script>
  const esc = (s) => String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

  function renderMrkdwn(text) {
    return esc(text)
      .replace(/\\*([^*]+)\\*/g, "<strong>$1</strong>")
      .replace(/\`([^\`]+)\`/g, "<code>$1</code>");
  }

  function renderItem(item) {
    const time = new Date(item.receivedAt).toLocaleTimeString([], { hour12: false });
    const badgeClass =
      item.statusCode >= 500
        ? "badge-fail"
        : item.kind === "slack"
          ? "badge-slack"
          : "badge-generic";
    const badgeLabel =
      item.statusCode >= 500
        ? "HTTP " + item.statusCode
        : item.kind === "slack"
          ? "SLACK BLOCK KIT"
          : "GENERIC JSON";

    let bodyHtml = "";
    if (item.kind === "slack" && item.body && Array.isArray(item.body.blocks)) {
      const blocksHtml = item.body.blocks
        .map((b) => {
          const text = b.text && b.text.text ? b.text.text : "";
          if (b.type === "header") {
            return '<div class="slack-header">' + esc(text) + "</div>";
          }
          return '<div class="slack-section">' + renderMrkdwn(text) + "</div>";
        })
        .join("");

      bodyHtml =
        '<div class="slack-msg">' +
        '<div class="slack-avatar">KH</div>' +
        '<div class="slack-body">' +
        '<div><span class="slack-author">guarded-k8s-healer</span><span class="slack-app">APP</span><span class="slack-time">' +
        esc(time) +
        "</span></div>" +
        '<div class="slack-blocks">' +
        blocksHtml +
        "</div>" +
        "</div>" +
        "</div>" +
        "<details><summary>Raw Slack JSON payload</summary><pre>" +
        esc(JSON.stringify(item.body, null, 2)) +
        "</pre></details>";
    } else {
      bodyHtml =
        "<pre>" +
        esc(typeof item.body === "string" ? item.body : JSON.stringify(item.body, null, 2)) +
        "</pre>";
    }

    return (
      '<article class="card">' +
      '<div class="card-head">' +
      '<div><span class="badge ' +
      badgeClass +
      '">' +
      badgeLabel +
      "</span><span>" +
      esc(item.method + " " + item.path) +
      "</span></div>" +
      "<span>#" +
      item.id +
      " · " +
      esc(time) +
      "</span>" +
      "</div>" +
      bodyHtml +
      "</article>"
    );
  }

  let lastSig = "";
  async function refresh() {
    try {
      const res = await fetch("/api/events", { cache: "no-store" });
      const data = await res.json();
      const sig = JSON.stringify(data.events);
      if (sig === lastSig) return;
      lastSig = sig;
      const feed = document.getElementById("feed");
      if (!data.events.length) {
        feed.innerHTML =
          '<div class="empty">Waiting for webhooks...<br/>Point <code>ESCALATION_WEBHOOK_URL</code> to <code>http://127.0.0.1:9090/slack</code> (with <code>ESCALATION_WEBHOOK_FORMAT=SLACK</code>) or <code>http://127.0.0.1:9090/generic</code>.</div>';
        return;
      }
      feed.innerHTML = data.events.map(renderItem).join("");
    } catch {}
  }

  document.getElementById("clear-btn").addEventListener("click", async () => {
    await fetch("/api/events", { method: "DELETE" });
    lastSig = "";
    refresh();
  });

  refresh();
  setInterval(refresh, 1500);
</script>
</body>
</html>`;
}

const server = Bun.serve({
  hostname: host,
  port,
  async fetch(req) {
    const url = new URL(req.url);
    const timestamp = new Date().toISOString();

    if (req.method === "GET" && url.pathname === "/") {
      return new Response(renderInspectorHtml(), {
        status: 200,
        headers: { "content-type": "text/html; charset=utf-8" },
      });
    }

    if (req.method === "GET" && url.pathname === "/health") {
      return Response.json({ status: "ok", listening: `http://${host}:${port}` });
    }

    if (req.method === "GET" && url.pathname === "/api/events") {
      return Response.json({ events: history });
    }

    if (req.method === "DELETE" && url.pathname === "/api/events") {
      history.length = 0;
      return Response.json({ cleared: true });
    }

    if (url.pathname === "/fail") {
      const raw = await req.text();
      history.unshift({
        id: nextId++,
        receivedAt: timestamp,
        method: req.method,
        path: url.pathname,
        kind: "text",
        statusCode: 503,
        body: raw || "Simulated HTTP 503 failure",
      });
      console.log(`\n[${timestamp}] ${req.method} ${url.pathname} -> simulating HTTP 503 failure`);
      return new Response("Simulated webhook outage", { status: 503 });
    }

    const raw = await req.text();
    let parsed: unknown = raw;
    try {
      parsed = JSON.parse(raw);
    } catch {
      // Keep raw text if non-JSON
    }

    const kind = isSlackPayload(parsed)
      ? "slack"
      : typeof parsed === "object" && parsed !== null
        ? "generic"
        : "text";

    history.unshift({
      id: nextId++,
      receivedAt: timestamp,
      method: req.method,
      path: url.pathname,
      kind,
      statusCode: 200,
      body: parsed,
    });

    console.log(`\n================================================================`);
    console.log(`[${timestamp}] ${req.method} ${url.pathname} (${kind.toUpperCase()})`);
    console.log(`================================================================`);

    if (isSlackPayload(parsed)) {
      console.log(renderSlackPreview(parsed));
    } else {
      console.log(typeof parsed === "string" ? parsed : JSON.stringify(parsed, null, 2));
    }

    return new Response("ok", { status: 200 });
  },
});

console.log(`[webhook-sink] Web preview UI : http://${server.hostname}:${server.port}/`);
console.log(`  - Slack endpoint   : http://${server.hostname}:${server.port}/slack`);
console.log(`  - Generic endpoint : http://${server.hostname}:${server.port}/generic`);
console.log(`  - Simulate 503     : http://${server.hostname}:${server.port}/fail`);
