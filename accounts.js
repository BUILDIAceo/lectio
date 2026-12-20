// Accounts and synced reading data. Passwords are hashed with scrypt; sessions are random
// tokens stored only as hashes. Needs DATABASE_URL (Postgres). Without it these routes answer 503
// and the reader still works without an account.
const crypto = require("crypto");
const { Pool } = require("pg");

const URL_DB = process.env.DATABASE_URL || "";
const pool = URL_DB ? new Pool({ connectionString: URL_DB, max: 5 }) : null;
const SESSION_DAYS = 30;
const MAX_VALUE = 200000;      // characters per stored value
const MAX_BODY = 1500000;      // bytes per request body
const KEY_OK = /^(scripture|lectio)-[a-z-]+$/;
const EMAIL_OK = /^[^\s@]{1,200}@[^\s@]{1,200}\.[^\s@]{2,}$/;

let ready = null;
function init() {
  if (!pool) return Promise.resolve(false);
  if (!ready) {
    ready = pool.query(`
      CREATE TABLE IF NOT EXISTS users (
        id BIGSERIAL PRIMARY KEY,
        email TEXT UNIQUE NOT NULL,
        pass TEXT NOT NULL,
        created TIMESTAMPTZ NOT NULL DEFAULT now());
      CREATE TABLE IF NOT EXISTS sessions (
        token_hash TEXT PRIMARY KEY,
        user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        expires TIMESTAMPTZ NOT NULL);
      CREATE TABLE IF NOT EXISTS user_data (
        user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        key TEXT NOT NULL,
        value TEXT NOT NULL,
        updated TIMESTAMPTZ NOT NULL DEFAULT now(),
        PRIMARY KEY (user_id, key));`).then(() => true, e => { ready = null; throw e; });
  }
  return ready;
}

const attempts = new Map(); // ip -> { n, reset }
function tooMany(ip) {
  const now = Date.now();
  let a = attempts.get(ip);
  if (!a || now > a.reset) { a = { n: 0, reset: now + 15 * 60e3 }; attempts.set(ip, a); }
  a.n += 1;
  return a.n > 20;
}
function clientIp(req) {
  return (req.headers["x-forwarded-for"] || "").split(",")[0].trim() || req.socket.remoteAddress || "unknown";
}

function scrypt(password, salt) {
  return new Promise((resolve, reject) =>
    crypto.scrypt(password, salt, 64, (err, key) => (err ? reject(err) : resolve(key))));
}
async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const key = await scrypt(password, salt);
  return "scrypt$" + salt.toString("base64") + "$" + key.toString("base64");
}
async function checkPassword(password, stored) {
  const [, s, k] = String(stored).split("$");
  if (!s || !k) return false;
  const key = await scrypt(password, Buffer.from(s, "base64"));
  const want = Buffer.from(k, "base64");
  return want.length === key.length && crypto.timingSafeEqual(want, key);
}
const sha = s => crypto.createHash("sha256").update(s).digest("hex");

function cookieSid(req) {
  const m = /(?:^|;\s*)sid=([A-Za-z0-9_-]{20,100})/.exec(req.headers.cookie || "");
  return m ? m[1] : null;
}
function setCookie(res, token, maxAge) {
  res.setHeader("set-cookie", `sid=${token}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=${maxAge}`);
}

async function currentUser(req) {
  const token = cookieSid(req);
  if (!token) return null;
  const r = await pool.query(
    "SELECT u.id, u.email FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = $1 AND s.expires > now()",
    [sha(token)]);
  return r.rows[0] || null;
}

async function readJson(req) {
  if (!String(req.headers["content-type"] || "").startsWith("application/json")) throw httpError(400, "invalid_request", "Send JSON");
  let raw = "";
  for await (const chunk of req) {
    raw += chunk;
    if (Buffer.byteLength(raw) > MAX_BODY) throw httpError(413, "invalid_request", "Request too large");
  }
  try { return raw ? JSON.parse(raw) : {}; } catch { throw httpError(400, "invalid_request", "Body must be JSON"); }
}
function httpError(status, code, message) { return Object.assign(new Error(message), { status, code }); }

async function startSession(res, userId) {
  const token = crypto.randomBytes(32).toString("base64url");
  await pool.query("INSERT INTO sessions (token_hash, user_id, expires) VALUES ($1, $2, now() + ($3 || ' days')::interval)",
    [sha(token), userId, String(SESSION_DAYS)]);
  setCookie(res, token, SESSION_DAYS * 86400);
}

// Returns true when the request was an account route and has been answered.
async function handle(req, res, pathname, json) {
  if (!pathname.startsWith("/api/account/") && pathname !== "/api/data") return false;
  const fail = (e) => {
    if (e.status) return json(res, e.status, { code: e.code, message: e.message });
    console.error("Account error:", e.message);
    return json(res, 500, { code: "server_error", message: "Something went wrong. Try again." });
  };
  try {
    if (!pool) return json(res, 503, { code: "accounts_unavailable", message: "Accounts are not set up yet." }), true;
    await init();

    if (req.method === "POST" && pathname === "/api/account/signup" || req.method === "POST" && pathname === "/api/account/login") {
      const ip = clientIp(req);
      if (tooMany(ip)) return json(res, 429, { code: "rate_limited", message: "Too many attempts. Try again in a little while." }), true;
      const body = await readJson(req);
      const email = String(body.email || "").trim().toLowerCase();
      const password = String(body.password || "");
      if (!EMAIL_OK.test(email)) return json(res, 400, { code: "invalid_email", message: "Enter a valid email address." }), true;
      if (pathname.endsWith("/signup")) {
        if (password.length < 8 || password.length > 200) return json(res, 400, { code: "weak_password", message: "Use at least 8 characters." }), true;
        const pass = await hashPassword(password);
        let user;
        try {
          user = (await pool.query("INSERT INTO users (email, pass) VALUES ($1, $2) RETURNING id, email", [email, pass])).rows[0];
        } catch (e) {
          if (e.code === "23505") return json(res, 409, { code: "exists", message: "An account with this email already exists. Log in instead." }), true;
          throw e;
        }
        await startSession(res, user.id);
        return json(res, 200, { email: user.email }), true;
      }
      const row = (await pool.query("SELECT id, email, pass FROM users WHERE email = $1", [email])).rows[0];
      const ok = row ? await checkPassword(password, row.pass) : false;
      if (!ok) return json(res, 401, { code: "invalid_login", message: "Email or password is not right." }), true;
      await startSession(res, row.id);
      return json(res, 200, { email: row.email }), true;
    }

    if (req.method === "POST" && pathname === "/api/account/logout") {
      const token = cookieSid(req);
      if (token) await pool.query("DELETE FROM sessions WHERE token_hash = $1", [sha(token)]);
      setCookie(res, "", 0);
      return json(res, 200, { ok: true }), true;
    }

    if (req.method === "GET" && pathname === "/api/account/me") {
      const user = await currentUser(req);
      if (!user) return json(res, 401, { code: "signed_out", message: "Not signed in." }), true;
      return json(res, 200, { email: user.email }), true;
    }

    if (pathname === "/api/data") {
      const user = await currentUser(req);
      if (!user) return json(res, 401, { code: "signed_out", message: "Sign in to sync." }), true;
      if (req.method === "GET") {
        const rows = (await pool.query("SELECT key, value FROM user_data WHERE user_id = $1", [user.id])).rows;
        const items = {};
        rows.forEach(r => { items[r.key] = r.value; });
        return json(res, 200, { items }), true;
      }
      if (req.method === "PUT") {
        const body = await readJson(req);
        const items = body.items && typeof body.items === "object" ? body.items : null;
        if (!items) throw httpError(400, "invalid_request", "Send items");
        const entries = Object.entries(items);
        for (const [k, v] of entries) {
          if (!KEY_OK.test(k)) throw httpError(400, "invalid_key", "Unknown setting: " + k);
          if (typeof v !== "string" || v.length > MAX_VALUE) throw httpError(400, "invalid_value", "Value too large for " + k);
        }
        const client = await pool.connect();
        try {
          await client.query("BEGIN");
          for (const [k, v] of entries) {
            await client.query(
              "INSERT INTO user_data (user_id, key, value, updated) VALUES ($1, $2, $3, now()) ON CONFLICT (user_id, key) DO UPDATE SET value = EXCLUDED.value, updated = now()",
              [user.id, k, v]);
          }
          await client.query("COMMIT");
        } catch (e) { await client.query("ROLLBACK"); throw e; } finally { client.release(); }
        return json(res, 200, { saved: entries.length }), true;
      }
    }

    return json(res, 404, { code: "not_found", message: "Not found" }), true;
  } catch (e) {
    fail(e);
    return true;
  }
}

module.exports = { handle, init, configured: !!pool };
