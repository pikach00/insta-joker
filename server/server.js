// Insta Joker server: the extension sends the chat here, the server builds the prompt,
// talks to Ollama and sends back the reply. Requests from this Mac's own programs (the extension,
// curl) need no token; web pages, tunnels and any other machine need "Authorization: Bearer <token>"
// (token in config.json).
//
//   node server/server.js            (or: npm start; on macOS it can run at login via launchd)
const fs = require("fs");
const http = require("http");
const path = require("path");
const crypto = require("crypto");
const { openStore } = require("./store");
const { createTools } = require("./tools");
const { loadMemory } = require("./memory");
const { createBrain } = require("./brain");
const { DEFAULTS } = require("./defaults");
const { spec, DOCS_HTML } = require("./openapi");
const { oneLine } = require("./guard");

const DIR = __dirname;
const CONFIG_FILE = path.join(DIR, "config.json");               // your secrets, git-ignored
const EXAMPLE_FILE = path.join(DIR, "config.example.json");      // committed template
const EXAMPLE_REPLIES = path.join(DIR, "..", "examples", "my-replies.example.json");

// config.json is created from config.example.json on the first run (with a random token).
// Environment variables win over the file: HOST, PORT, OLLAMA_URL, INSTA_JOKER_TOKEN, TAVILY_API_KEY.
function loadConfig() {
  const read = (f) => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch { return {}; } };
  const file = { ...read(EXAMPLE_FILE), ...read(CONFIG_FILE) };
  if (!file.token) file.token = crypto.randomBytes(24).toString("base64url");
  fs.writeFileSync(CONFIG_FILE, JSON.stringify(file, null, 2) + "\n", { mode: 0o600 });
  fs.chmodSync(CONFIG_FILE, 0o600); // the mode above only applies to a new file
  const env = process.env;
  return {
    host: "127.0.0.1", port: 8787, ollamaUrl: "http://127.0.0.1:11434", tavilyKey: "", repliesFile: "../my-replies.json",
    ...file,
    ...(env.HOST && { host: env.HOST }),
    ...(env.PORT && { port: Number(env.PORT) }),
    ...(env.OLLAMA_URL && { ollamaUrl: env.OLLAMA_URL }),
    ...(env.INSTA_JOKER_TOKEN && { token: env.INSTA_JOKER_TOKEN }),
    ...(env.TAVILY_API_KEY && { tavilyKey: env.TAVILY_API_KEY })
  };
}

const config = loadConfig();
const store = openStore(path.join(DIR, "data.json"));
fs.chmodSync(DIR, 0o700); // config.json and data.json hold the token and the Tavily key
// server.log (written by launchd) holds chat names and message snippets: owner-only, and not without end
const LOG_FILE = path.join(DIR, "server.log");
try {
  fs.chmodSync(LOG_FILE, 0o600);
  if (fs.statSync(LOG_FILE).size > 5 << 20) fs.truncateSync(LOG_FILE, 0);
} catch { /* no log file: started by hand */ }
// "logChats": false in config.json keeps other people's names and words out of server.log and the LLM log
const logChats = config.logChats !== false;
// your own chat export if you made one (learn/build_pairs.py), else the fictional examples
const repliesFile = path.resolve(DIR, config.repliesFile);
const memory = loadMemory(fs.existsSync(repliesFile) ? repliesFile : EXAMPLE_REPLIES);
const brain = createBrain({ store, tools: createTools(store), memory, ollamaUrl: config.ollamaUrl, searchKey: config.tavilyKey, keepLog: logChats });

// one line per entry, whatever a name, header or message contained
const log = (line) => console.log(new Date().toLocaleString("uk-UA") + "  " + oneLine(line).slice(0, 600));
// what the reply code noted about a chat (names, message snippets, what a photo showed)
const logNotes = (notes) => (logChats ? notes.forEach(log) : log("відповідь готова (" + notes.length + " приміток, тексти не записую)"));

const settings = () => ({ ...DEFAULTS, ...store.get("settings", {}) });
function saveSettings(patch) {
  const next = settings();
  for (const [k, v] of Object.entries(patch || {})) {
    if (!(k in DEFAULTS) || typeof v !== typeof DEFAULTS[k]) continue; // unknown keys and wrong types are ignored
    next[k] = typeof v === "string" ? v.slice(0, 20000) : v;
  }
  store.set("settings", next);
  return next;
}

const LOCAL = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);
// The address the browser or program was asked to open. Only this Mac's own names count for the
// no-token pass: a site that points its own domain at 127.0.0.1 (DNS rebinding) arrives with that
// domain in Host and is treated like any stranger.
const ownHost = (req) => /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(String(req.headers.host || ""));
// The /docs page may call the server it came from (same origin, this Mac's own name).
const ownDocsPage = (req) => ownHost(req) && req.headers.origin === "http://" + req.headers.host;
// Who may use the no-token pass, by the Origin header browsers add: none (curl, the extension's
// plain GETs), the extension itself, or the /docs page. Everything else is a web page and needs a
// token: http(s) sites, and also "null", which sandboxed iframes, data: pages and local files send.
function trustedOrigin(req) {
  const origin = req.headers.origin;
  return origin === undefined || /^chrome-extension:\/\/[a-p]{32}$/.test(origin) || ownDocsPage(req);
}
// A tunnel (cloudflared, ngrok, a reverse proxy) connects from 127.0.0.1 too, so a request that
// carries a proxy header came from the internet and must show the token like any other.
const PROXY_HEADERS = ["cf-connecting-ip", "cf-ray", "x-forwarded-for", "x-forwarded-host", "x-real-ip", "forwarded", "via"];
const fromInternet = (req) => PROXY_HEADERS.some((h) => h in req.headers);
// The visitor's address for limits: the header a tunnel on this Mac adds, but only when the connection
// really comes from this Mac. Anyone connecting directly could write whatever they like in that header.
const clientIp = (req) => (LOCAL.has(req.socket.remoteAddress)
  ? String(req.headers["cf-connecting-ip"] || req.headers["x-forwarded-for"] || req.socket.remoteAddress).split(",")[0].trim().slice(0, 64)
  : String(req.socket.remoteAddress));

function allowed(req) {
  if (LOCAL.has(req.socket.remoteAddress) && !fromInternet(req) && ownHost(req) && trustedOrigin(req)) return true;
  const got = Buffer.from(String(req.headers.authorization || "").replace(/^Bearer\s+/i, "").trim());
  const want = Buffer.from(String(config.token));
  return got.length > 0 && got.length === want.length && crypto.timingSafeEqual(got, want);
}

// An address that keeps sending wrong tokens is ignored for a while (and logged once),
// so guessing the token or flooding the log goes nowhere.
const FAIL_MAX = 10, FAIL_WINDOW = 15 * 60e3;
const failures = new Map(); // ip -> times of recent failed requests
function blockedIp(ip) {
  const now = Date.now();
  const times = (failures.get(ip) || []).filter((t) => now - t < FAIL_WINDOW);
  if (times.length) failures.set(ip, times); else failures.delete(ip);
  return times.length >= FAIL_MAX;
}
function failed(ip, what) {
  const times = [...(failures.get(ip) || []), Date.now()];
  failures.set(ip, times);
  if (times.length === FAIL_MAX) log("🚫 " + ip + ": " + FAIL_MAX + " запитів з неправильним токеном, ігнорую 15 хв");
  else if (times.length < FAIL_MAX) log("⛔ Відхилено запит " + what + " від " + ip);
  if (failures.size > 10000) failures.clear(); // a very wide flood must not eat memory
}

// Everyone but this Mac's own programs: at most this many requests a minute per address, whatever
// they ask for (the public pages too), so one visitor can't keep the server busy.
const RATE_MAX = 120, RATE_WINDOW = 60e3;
let rateSince = Date.now();
const rate = new Map(); // ip -> requests in the current minute
function tooFast(ip) {
  const now = Date.now();
  if (now - rateSince > RATE_WINDOW || rate.size > 20000) { rate.clear(); rateSince = now; }
  const n = (rate.get(ip) || 0) + 1;
  rate.set(ip, n);
  return n > RATE_MAX;
}

// Replies run a few at a time (the hourly limit caps how many, this caps how many at once).
const MAX_JOBS = 4;
let jobs = 0;
async function reply(body, opts) {
  if (jobs >= MAX_JOBS) throw Object.assign(new Error("Сервер зайнятий, спробуй за хвилину"), { status: 429 });
  jobs++;
  try {
    const r = await brain.reply(body, settings(), opts);
    logNotes(r.notes);
    return r;
  } finally {
    jobs--;
  }
}

// JSON only, declared as JSON: a form on some web page can't post that without asking the server first.
function readBody(req, limit = 1 << 20) {
  if (req.method !== "GET" && req.method !== "DELETE" && !/^application\/json\b/i.test(req.headers["content-type"] || ""))
    return Promise.reject(Object.assign(new Error("Content-Type must be application/json"), { status: 415 }));
  if (Number(req.headers["content-length"]) > limit) return Promise.reject(Object.assign(new Error("too large"), { status: 413 }));
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on("data", (c) => { size += c.length; if (size > limit) { reject(new Error("too large")); req.destroy(); } else chunks.push(c); });
    req.on("end", () => {
      try {
        const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : {};
        if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error("not an object");
        resolve(body);
      } catch { reject(new Error("bad json")); }
    });
    req.on("error", reject);
  });
}

// The API docs page: Swagger UI from one pinned CDN address, its one inline script by hash, nothing else.
const docsScript = DOCS_HTML.match(/<script>([\s\S]*?)<\/script>/)[1];
const DOCS_HEADERS = {
  "Content-Type": "text/html; charset=utf-8",
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "Content-Security-Policy": "default-src 'none'; script-src https://cdn.jsdelivr.net/npm/swagger-ui-dist@5.17.14/ 'sha256-" +
    crypto.createHash("sha256").update(docsScript).digest("base64") + "'; style-src https://cdn.jsdelivr.net/npm/swagger-ui-dist@5.17.14/ 'unsafe-inline'; " +
    "img-src 'self' data:; font-src data:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
};

const send = (res, code, body) => {
  res.writeHead(code, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
  res.end(JSON.stringify(body));
};

const ROUTES = {
  // strangers only learn that the server is up
  "GET /health": async (body, owner) => (owner ? { ok: true, pairs: memory.count, model: settings().model } : { ok: true }),
  "GET /openapi.json": async () => spec,
  "GET /settings": async () => settings(),
  "PUT /settings": async (body) => saveSettings(body),
  "POST /reply": async (body) => reply(body),
  "POST /test": async (body) => reply({ history: [{ mine: false, text: String(body.text || "").slice(0, 2000) }] }, { test: true }),
  "GET /llm-log": async () => store.get("llmLog", []),
  "DELETE /llm-log": async () => { store.remove("llmLog"); return { ok: true }; },
  "GET /cache": async () => ({ count: Object.keys(store.get("toolCache", {})).length }),
  "DELETE /cache": async () => { store.remove("toolCache"); return { ok: true }; }
};

const PUBLIC = new Set(["/health", "/openapi.json", "/docs"]); // no secrets there, no token needed

const server = http.createServer(async (req, res) => {
  const url = String(req.url || "").split("?")[0];
  const ip = clientIp(req);
  const outside = fromInternet(req) || !LOCAL.has(req.socket.remoteAddress);
  if (outside && tooFast(ip)) return send(res, 429, { error: "too many requests, slow down" });
  if (req.method === "GET" && url === "/docs") {
    res.writeHead(200, DOCS_HEADERS);
    return res.end(DOCS_HTML);
  }
  const route = Object.hasOwn(ROUTES, req.method + " " + url) ? ROUTES[req.method + " " + url] : null;
  if (!route) return send(res, 404, { error: "not found" });
  const owner = allowed(req);
  if (PUBLIC.has(url)) {
    try { return send(res, 200, await route({}, owner)); } catch { return send(res, 500, { error: "server error" }); }
  }
  if (!owner) {
    // wrong or missing token: counted per address wherever it comes from (tunnel, local network, a web page)
    if (blockedIp(ip)) return send(res, 429, { error: "too many wrong tokens, try later" });
    failed(ip, req.method + " " + url);
    return send(res, 401, { error: "token required" });
  }
  try {
    send(res, 200, await route(await readBody(req)));
  } catch (e) {
    if (e.status !== 429) log("⚠️ " + req.method + " " + url + ": " + e.message);
    send(res, e.status || (e.message === "too large" || e.message === "bad json" ? 400 : 500), { error: e.message });
  }
});
// a client that sends its request a byte at a time, or never finishes it, is dropped
server.headersTimeout = 15000;
server.requestTimeout = 30000;
server.keepAliveTimeout = 5000;
server.maxConnections = 200;
server.listen(config.port, config.host, () => {
  log("Сервер на " + config.host + ":" + config.port + " · пар з чатів: " + memory.count +
    (fs.existsSync(repliesFile) ? "" : " (приклад з examples/)") + " · модель: " + settings().model);
  if (!LOCAL.has(config.host) && config.host !== "localhost") log("⚠️ Сервер слухає " + config.host + ": трафік HTTP не шифрується, токен видно в мережі. Для доступу ззовні краще тунель з HTTPS.");
});
