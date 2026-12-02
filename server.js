// Lectio server: serves the reader and a small /api/overview route that asks Claude
// on the server side, so the API key never reaches the browser. No dependencies.
const http = require("http");
const fs = require("fs");
const path = require("path");

const PORT = Number(process.env.PORT) || 10000;
const KEY = process.env.ANTHROPIC_API_KEY || "";
const MODEL = process.env.OVERVIEW_MODEL || "claude-haiku-5-5";
const LIMIT_PER_HOUR = Number(process.env.OVERVIEW_LIMIT_PER_HOUR) || 60;
const ROOT = __dirname;

const FILES = {
  "/": ["index.html", "text/html; charset=utf-8"],
  "/index.html": ["index.html", "text/html; charset=utf-8"],
  "/bible.js": ["bible.js", "text/javascript; charset=utf-8"]
};

const hits = new Map(); // ip -> { n, reset }

function send(res, status, body, headers = {}) {
  res.writeHead(status, { "cache-control": "no-store", "x-content-type-options": "nosniff", ...headers });
  res.end(body);
}
function json(res, status, obj) {
  send(res, status, JSON.stringify(obj), { "content-type": "application/json; charset=utf-8" });
}
function clientIp(req) {
  return (req.headers["x-forwarded-for"] || "").split(",")[0].trim() || req.socket.remoteAddress || "unknown";
}
function allow(ip) {
  const now = Date.now();
  let h = hits.get(ip);
  if (!h || now > h.reset) { h = { n: 0, reset: now + 3600e3 }; hits.set(ip, h); }
  h.n += 1;
  return h.n <= LIMIT_PER_HOUR;
}

async function overview(req, res) {
  if (!KEY) return json(res, 503, { code: "not_configured", message: "ANTHROPIC_API_KEY is not set" });
  if (!allow(clientIp(req))) return json(res, 429, { code: "rate_limited", message: "Too many overviews this hour" });

  let raw = "";
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > 20000) return json(res, 413, { code: "invalid_request", message: "Request too large" });
  }
  let prompt = "";
  try { prompt = String(JSON.parse(raw).prompt || ""); } catch {
    return json(res, 400, { code: "invalid_request", message: "Body must be JSON" });
  }
  if (!prompt.trim() || prompt.length > 4000) {
    return json(res, 400, { code: "invalid_request", message: "Prompt missing or too long" });
  }

  try {
    const r = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-api-key": KEY,
        "anthropic-version": "2023-06-01"
      },
      body: JSON.stringify({ model: MODEL, max_tokens: 600, messages: [{ role: "user", content: prompt }] })
    });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) {
      const limited = r.status === 429;
      return json(res, limited ? 429 : 502, {
        code: limited ? "rate_limited" : "upstream_error",
        message: (data.error && data.error.message) || "Upstream error"
      });
    }
    const text = (data.content || []).filter(c => c.type === "text").map(c => c.text).join("").trim();
    if (!text) return json(res, 502, { code: "empty_completion", message: "No text returned" });
    return json(res, 200, { text });
  } catch (e) {
    return json(res, 502, { code: "upstream_error", message: String((e && e.message) || e) });
  }
}

const server = http.createServer((req, res) => {
  const { pathname } = new URL(req.url, "http://localhost");
  if (req.method === "GET" && pathname === "/healthz") return send(res, 200, "ok", { "content-type": "text/plain" });
  if (req.method === "POST" && pathname === "/api/overview") return overview(req, res);
  if (req.method === "GET" && FILES[pathname]) {
    const [file, type] = FILES[pathname];
    return fs.readFile(path.join(ROOT, file), (err, buf) => {
      if (err) return send(res, 404, "Not found", { "content-type": "text/plain" });
      send(res, 200, buf, {
        "content-type": type,
        "cache-control": file === "bible.js" ? "public, max-age=86400" : "no-cache"
      });
    });
  }
  send(res, 404, "Not found", { "content-type": "text/plain" });
});

server.listen(PORT, () => console.log("Lectio listening on port " + PORT));
