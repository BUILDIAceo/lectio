// Scripture server: serves the reader and /api/overview, which asks a model provider on the
// server side so API keys never reach the browser. No dependencies.
const http = require("http");
const fs = require("fs");
const path = require("path");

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
  "/bible-erv.js": ["bible-erv.js", "text/javascript; charset=utf-8"],
  "/bible-akjv.js": ["bible-akjv.js", "text/javascript; charset=utf-8"],
  "/bible-geneva1599.js": ["bible-geneva1599.js", "text/javascript; charset=utf-8"],
  "/bible-webster.js": ["bible-webster.js", "text/javascript; charset=utf-8"],
  "/bible-ylt.js": ["bible-ylt.js", "text/javascript; charset=utf-8"],
  "/bible-rotherham.js": ["bible-rotherham.js", "text/javascript; charset=utf-8"],
  "/bible-mkjv.js": ["bible-mkjv.js", "text/javascript; charset=utf-8"],
  "/bible-litv.js": ["bible-litv.js", "text/javascript; charset=utf-8"],
  "/bible-bsb.js": ["bible-bsb.js", "text/javascript; charset=utf-8"],
  "/bible-nheb.js": ["bible-nheb.js", "text/javascript; charset=utf-8"],
  "/bible-kjvpce.js": ["bible-kjvpce.js", "text/javascript; charset=utf-8"],
  "/admin": ["admin.html", "text/html; charset=utf-8"],
  "/admin.html": ["admin.html", "text/html; charset=utf-8"],
  "/owner": ["owner.html", "text/html; charset=utf-8"],
  "/owner.html": ["owner.html", "text/html; charset=utf-8"],
  "/bible-sparv.js": ["bible-sparv.js", "text/javascript; charset=utf-8"],
  "/bible-frebdm1744.js": ["bible-frebdm1744.js", "text/javascript; charset=utf-8"],
  "/bible-gerelb1905.js": ["bible-gerelb1905.js", "text/javascript; charset=utf-8"],
  "/bible-gertafel.js": ["bible-gertafel.js", "text/javascript; charset=utf-8"],
  "/icon.svg": ["icon.svg", "image/svg+xml"],
  "/icon-512.png": ["icon-512.png", "image/png"],
  "/apple-touch-icon.png": ["apple-touch-icon.png", "image/png"],
  "/icon-192.png": ["icon-192.png", "image/png"],
  "/icon-512-square.png": ["icon-512-square.png", "image/png"],
  "/icon-dark-512.png": ["icon-dark-512.png", "image/png"],
  "/icon-dark.svg": ["icon-dark.svg", "image/svg+xml"],
  "/sw.js": ["sw.js", "text/javascript; charset=utf-8"],
  "/manifest.webmanifest": ["manifest.webmanifest", "application/manifest+json"]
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

async function ask(p, messages, maxTokens = 600) {
  const r = await fetch(p.url, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: "Bearer " + p.key },
    body: JSON.stringify({ model: p.model, max_tokens: maxTokens, messages })
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(p.name + " returned " + r.status);
  const text = String(((data.choices || [])[0] || {}).message?.content || "").trim();
  if (!text) throw new Error(p.name + " returned no text");
  return text;
}

const CHAT_SYSTEM = "You are a thoughtful, friendly Bible study companion. Answer the reader's questions about the Bible passage they are discussing. Be accurate, clear and humble about what the text does not say. Use short paragraphs and no bullet lists unless asked. You may use Markdown: ## for a heading, ### for a subheading, **bold** and *italic*. Keep replies under 250 words.";

async function overview(req, res) {
  if (!PROVIDERS.length) return json(res, 503, { code: "not_configured", message: "Overviews are not configured" });
  if (!allow(clientIp(req))) return json(res, 429, { code: "rate_limited", message: "Too many overviews this hour" });

  let raw = "";
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > 60000) return json(res, 413, { code: "invalid_request", message: "Request too large" });
  }
  let body = null;
  try { body = JSON.parse(raw); } catch {
    return json(res, 400, { code: "invalid_request", message: "Body must be JSON" });
  }

  // Either a single prompt (the overview), or a conversation: a list of user/assistant turns.
  let messages = [];
  let maxTokens = 600;
  if (Array.isArray(body.messages)) {
    const turns = body.messages.slice(-30);
    if (!turns.length || turns[turns.length - 1].role !== "user") {
      return json(res, 400, { code: "invalid_request", message: "Conversation must end with a question" });
    }
    for (const m of turns) {
      const role = m && m.role;
      const content = m && typeof m.content === "string" ? m.content.trim() : "";
      if ((role !== "user" && role !== "assistant") || !content || content.length > 4000) {
        return json(res, 400, { code: "invalid_request", message: "Message missing or too long" });
      }
      messages.push({ role, content });
    }
    messages.unshift({ role: "system", content: CHAT_SYSTEM });
    maxTokens = 900;
  } else {
    const prompt = String(body.prompt || "");
    if (!prompt.trim() || prompt.length > 4000) {
      return json(res, 400, { code: "invalid_request", message: "Prompt missing or too long" });
    }
    messages = [{ role: "user", content: prompt }];
  }

  for (const p of PROVIDERS) {
    try {
      return json(res, 200, { text: await ask(p, messages, maxTokens) });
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
  if (req.method === "GET" && FILES[pathname]) {
    const [file, type] = FILES[pathname];
    return fs.readFile(path.join(ROOT, file), (err, buf) => {
      if (err) return send(res, 404, "Not found", { "content-type": "text/plain" });
      send(res, 200, buf, {
        "content-type": type,
        "cache-control": file.startsWith("bible") || file.startsWith("icon") || file.startsWith("apple") || file.startsWith("icon-") || file.startsWith("manifest") ? "public, max-age=86400" : "no-cache"
      });
    });
  }
  send(res, 404, "Not found", { "content-type": "text/plain" });
});

server.listen(PORT, () => console.log("Scripture listening on port " + PORT));
