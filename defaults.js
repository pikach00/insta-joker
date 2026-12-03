// Bumped on every change: content.js asks background.js for its BUILD and makes it reload
// itself when they differ (Chrome can keep running an old background script after a restart).
const BUILD = 23;

// Browser-side settings only. Everything about the reply itself (prompt, model, word list,
// Tavily key, hourly limit…) lives on the Insta Joker server; the popup edits it there.
const DEFAULTS = {
  enabled: false,
  autoSend: false,          // false = only put the joke into the input box, you press Enter
  patrol: false,            // open unread chats from the inbox list by itself
  cooldownSec: 60,          // per chat: no more than one reply per this many seconds
  whitelist: "",            // comma-separated chat names; empty = all chats
  serverUrl: "http://localhost:8787",
  serverToken: ""           // needed only when the server is on another machine
};

// Shared by background.js, popup.js and llm-log.js.
async function callServer(s, method, path, body) {
  const headers = { "Content-Type": "application/json" };
  if (s.serverToken.trim()) headers.Authorization = "Bearer " + s.serverToken.trim();
  const r = await fetch(s.serverUrl.trim().replace(/\/$/, "") + path, {
    method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(180000)
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || "HTTP " + r.status);
  return d;
}
