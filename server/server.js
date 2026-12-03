// Insta Joker server: the extension sends the chat here, the server builds the prompt,
// talks to Ollama and sends back the reply. Requests from this Mac need no token;
// from any other machine they need "Authorization: Bearer <token>" (token in config.json).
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
// your own chat export if you made one (learn/build_pairs.py), else the fictional examples
const repliesFile = path.resolve(DIR, config.repliesFile);
const memory = loadMemory(fs.existsSync(repliesFile) ? repliesFile : EXAMPLE_REPLIES);
const brain = createBrain({ store, tools: createTools(store), memory, ollamaUrl: config.ollamaUrl, searchKey: config.tavilyKey });

const log = (line) => console.log(new Date().toLocaleString("uk-UA") + "  " + line);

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
// The /docs page may call the server it came from, but only under localhost or a bare IP:
// a site that points its own domain at this Mac (DNS rebinding) is still refused.
function ownDocsPage(req) {
  const host = String(req.headers.host || "");
  return req.headers.origin === "http://" + host && /^(localhost|\d{1,3}(\.\d{1,3}){3}|\[[0-9a-f:]+\])(:\d+)?$/i.test(host);
}

function allowed(req) {
  // web pages must not reach the server through the browser; the extension's origin is chrome-extension://
  if (/^https?:/i.test(req.headers.origin || "") && !ownDocsPage(req)) return false;
  if (LOCAL.has(req.socket.remoteAddress)) return true;
  const got = Buffer.from(String(req.headers.authorization || "").replace(/^Bearer\s+/i, ""));
  const want = Buffer.from(config.token);
  return got.length === want.length && crypto.timingSafeEqual(got, want);
}

function readBody(req, limit = 1 << 20) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on("data", (c) => { size += c.length; if (size > limit) { reject(new Error("too large")); req.destroy(); } else chunks.push(c); });
    req.on("end", () => { try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : {}); } catch { reject(new Error("bad json")); } });
    req.on("error", reject);
  });
}

const send = (res, code, body) => {
  res.writeHead(code, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  res.end(JSON.stringify(body));
};

const ROUTES = {
  "GET /health": async () => ({ ok: true, pairs: memory.count, model: settings().model }),
  "GET /openapi.json": async () => spec,
  "GET /settings": async () => settings(),
  "PUT /settings": async (body) => saveSettings(body),
  "POST /reply": async (body) => {
    const r = await brain.reply(body, settings());
    r.notes.forEach(log);
    return r;
  },
  "POST /test": async (body) => {
    const r = await brain.reply({ history: [{ mine: false, text: String(body.text || "") }] }, settings(), { test: true });
    r.notes.forEach(log);
    return r;
  },
  "GET /llm-log": async () => store.get("llmLog", []),
  "DELETE /llm-log": async () => { store.remove("llmLog"); return { ok: true }; },
  "GET /cache": async () => ({ count: Object.keys(store.get("toolCache", {})).length }),
  "DELETE /cache": async () => { store.remove("toolCache"); return { ok: true }; }
};

const PUBLIC = new Set(["/health", "/openapi.json", "/docs"]); // no secrets there, no token needed

http.createServer(async (req, res) => {
  const url = req.url.split("?")[0];
  if (req.method === "GET" && url === "/docs") {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    return res.end(DOCS_HTML);
  }
  const route = ROUTES[req.method + " " + url];
  if (!route) return send(res, 404, { error: "not found" });
  if (!PUBLIC.has(url) && !allowed(req)) {
    log("⛔ Відхилено запит " + req.method + " " + req.url + " від " + req.socket.remoteAddress);
    return send(res, 401, { error: "token required" });
  }
  try {
    send(res, 200, await route(await readBody(req)));
  } catch (e) {
    log("⚠️ " + req.method + " " + req.url + ": " + e.message);
    send(res, e.message === "too large" || e.message === "bad json" ? 400 : 500, { error: e.message });
  }
}).listen(config.port, config.host, () => {
  log("Сервер на " + config.host + ":" + config.port + " · пар з чатів: " + memory.count +
    (fs.existsSync(repliesFile) ? "" : " (приклад з examples/)") + " · модель: " + settings().model);
});
