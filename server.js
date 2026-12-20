// Scripture server: serves the reader, /api/overview (asks a model provider on the server side so
// API keys never reach the browser), and optional accounts with synced reading data.
const http = require("http");
const fs = require("fs");
const path = require("path");
const accounts = require("./accounts");

const PORT = Number(process.env.PORT) || 10000;
const LIMIT_PER_HOUR = Number(process.env.OVERVIEW_LIMIT_PER_HOUR) || 60;
const ROOT = __dirname;

// Providers in the order they are tried. Groq first; OpenRouter if Groq fails or is not set.
const PROVIDERS = [
  { name: "groq", url: "https://api.groq.com/openai/v1/chat/completions",
    key: process.env.GROQ_API_KEY || "", model: process.env.GROQ_MODEL || "llama-3.3-70b-versatile" },
  { name: "openrouter", url: "https://openrouter.ai/api/v1/chat/completions",
    key: process.env.OPENROUTER_API_KEY || "", model: process.env.OPENROUTER_MODEL || "meta-llama/llama-3.3-70b-instruct" }
].filter(p => p.key);

const FILES = {
  "/": ["index.html", "text/html; charset=utf-8"],
  "/index.html": ["index.html", "text/html; charset=utf-8"],
  "/bible.js": ["bible.js", "text/javascript; charset=utf-8"],
  "/bible-asv.js": ["bible-asv.js", "text/javascript; charset=utf-8"],
  "/bible-bbe.js": ["bible-bbe.js", "text/javascript; charset=utf-8"],
  "/bible-web.js": ["bible-web.js", "text/javascript; charset=utf-8"],
  "/bible-darby.js": ["bible-darby.js", "text/javascript; charset=utf-8"],
  "/bible-erv.js": ["bible-erv.js", "text/javascript; charset=utf-8"]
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

async function ask(p, prompt) {
  const r = await fetch(p.url, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: "Bearer " + p.key },
    body: JSON.stringify({ model: p.model, max_tokens: 600, messages: [{ role: "user", content: prompt }] })
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(p.name + " returned " + r.status);
  const text = String(((data.choices || [])[0] || {}).message?.content || "").trim();
  if (!text) throw new Error(p.name + " returned no text");
  return text;
}

async function overview(req, res) {
  if (!PROVIDERS.length) return json(res, 503, { code: "not_configured", message: "Overviews are not configured" });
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

  for (const p of PROVIDERS) {
    try {
      return json(res, 200, { text: await ask(p, prompt) });
    } catch (e) {
      console.error("Overview failed:", e.message); // logged on the server only
    }
  }
  return json(res, 502, { code: "upstream_error", message: "Overview unavailable" });
}

const server = http.createServer((req, res) => {
  const { pathname } = new URL(req.url, "http://localhost");
  if (req.method === "GET" && pathname === "/healthz") return send(res, 200, "ok", { "content-type": "text/plain" });
  if (req.method === "POST" && pathname === "/api/overview") return overview(req, res);
  if (pathname.startsWith("/api/account/") || pathname === "/api/data") {
    return accounts.handle(req, res, pathname, json).then(handled => {
      if (!handled) send(res, 404, "Not found", { "content-type": "text/plain" });
    });
  }
  if (req.method === "GET" && FILES[pathname]) {
    const [file, type] = FILES[pathname];
    return fs.readFile(path.join(ROOT, file), (err, buf) => {
      if (err) return send(res, 404, "Not found", { "content-type": "text/plain" });
      send(res, 200, buf, {
        "content-type": type,
        "cache-control": file.startsWith("bible") ? "public, max-age=86400" : "no-cache"
      });
    });
  }
  send(res, 404, "Not found", { "content-type": "text/plain" });
});

server.listen(PORT, () => {
  console.log("Scripture listening on port " + PORT);
  if (accounts.configured) accounts.init().then(() => console.log("Accounts ready")).catch(e => console.error("Accounts setup failed:", e.message));
  else console.log("Accounts off: set DATABASE_URL to enable sign-up and sync");
});
