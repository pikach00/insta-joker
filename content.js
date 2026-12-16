// Runs on instagram.com. Watches the open DM thread and answers new incoming
// messages with a joke from background.js. Instagram's class names are
// obfuscated, so everything here relies on roles, dir="auto" and geometry.

const SEND_LABELS = ["send", "надіслати", "отправить"];
const UNREAD_HINTS = ["unread", "непрочитан"];
// Instagram's own status/date lines inside a thread — not messages.
const NOT_A_MESSAGE = new RegExp(
  "^(seen|delivered|sent|active|typing|переглянуто|доставлено|надіслано|в мережі|активн\\S*|друкує|просмотрено|отправлено|в сети)" +
  "( (just now|now|щойно|зараз|by .+|\\S+ ago|\\d+\\s?\\S* (ago|тому|назад)|тому .+|.{0,12}тому))?\\.{0,3}$" +
  "|^(today|yesterday|сьогодні|вчора|сегодня|вчера)( at)?( \\d{1,2}[:.]\\d{2}.*)?$" +
  "|^\\d{1,2}[:.]\\d{2}([\\s\\u202f]?[ap]m)?$|^\\d{1,2} [a-zа-яіїє]{3,}\\.?( \\d{4})?(,? \\d{1,2}[:.]\\d{2}.*)?$" +
  "|^(you sent an attachment|you replied.*|.* replied to you|ви надіслали вкладення|ви відповіли.*)$" +
  "|^(new messages?|unread messages?|нові повідомлення|непрочитані повідомлення|новые сообщения)$", "i");

let s = null;            // settings
let busy = false;
const repliedTo = {};    // threadId -> "how many of their messages at the end | last text" we replied to
const pausedKey = {};    // threadId -> key we already logged a cooldown wait for
const answered = {};     // threadId -> key of the last message we handled
const lastReplyAt = {};  // threadId -> timestamp
let patrolOpened = null; // threadId the patrol just opened (reply to its last message)
let patrolPending = 0;   // time of a patrol click whose thread id we couldn't read beforehand

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// Square brackets are kept for this script's own markers ("[фото: …]", "[посилання: …]"): what a
// person typed gets round ones, so a message can't pass itself off as a marker or a server note.
const typed = (t) => t.replace(/\[/g, "(").replace(/\]/g, ")");
// Alt text and link cards are written by other people too: one line, no brackets, limited length.
const inMarker = (t, max) => t.replace(/[\[\]\r\n]+/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
// After the extension is reloaded, this old copy in the tab can't reach it any more:
// stop quietly instead of throwing "Extension context invalidated".
let dead = false;
const send = (msg) => new Promise((r) => {
  try {
    if (!chrome.runtime?.id) throw new Error("gone");
    chrome.runtime.sendMessage(msg, (res) => r(chrome.runtime.lastError ? null : res));
  } catch {
    dead = true;
    r(null);
  }
});
const log = (line) => send({ type: "log", line });

function threadId() {
  const m = location.pathname.match(/^\/direct\/t\/([^/]+)/);
  return m ? m[1] : null;
}

function composer() {
  return document.querySelector('div[role="textbox"][contenteditable="true"]');
}

function chatName(main, box) {
  const h = main.querySelector("h1, h2");
  if (h && h.innerText.trim()) return h.innerText.trim();
  // fallback: first visible text in the header strip above the messages
  const top = main.getBoundingClientRect().top;
  for (const el of main.querySelectorAll('span[dir="auto"]')) {
    const r = el.getBoundingClientRect();
    if (r.height && r.top < top + 90 && el.innerText.trim() && !box.contains(el)) return el.innerText.trim();
  }
  return threadId();
}

// Visible message texts between the header and the composer, oldest first.
function readMessages(main, box) {
  const area = main.getBoundingClientRect();
  const boxTop = box.getBoundingClientRect().top;
  const scope = main.querySelector('[role="grid"]') || main;
  const mid = (scope === main ? area : scope.getBoundingClientRect());
  const centre = mid.left + mid.width / 2;
  const out = [];
  const place = (el, text, img) => {
    const r = el.getBoundingClientRect();
    if (!r.width || r.bottom > boxTop || r.top < area.top + 70) return;
    const x = r.left + r.width / 2;
    // Centred lines are Instagram's dividers ("New messages", dates), real bubbles sit left or right.
    if (Math.abs(x - centre) < 40 && r.width < mid.width * 0.5) return;
    out.push({ text, mine: x > centre, top: r.top, img });
  };
  for (const el of scope.querySelectorAll('div[dir="auto"], span[dir="auto"]')) {
    if (box.contains(el) || el.closest('a[role="link"], [role="button"], h1, h2')) continue;
    if (el.parentElement && el.parentElement.closest('[dir="auto"]')) continue; // nested
    const text = el.innerText.trim();
    if (text && !NOT_A_MESSAGE.test(text)) place(el, typed(text).slice(0, 2000));
  }
  // Messages without text: shared posts/reels, photos, stickers, videos, voice.
  const SHARED = 'a[href*="/p/"], a[href*="/reel/"], a[href*="/reels/"]';
  for (const el of scope.querySelectorAll(SHARED))
    place(el, /\/reels?\//.test(el.getAttribute("href")) ? "[поділився рілсом]" : "[поділився постом]");
  for (const el of scope.querySelectorAll("img")) {
    if (el.closest(SHARED) || el.closest('a[href^="http"]') || box.contains(el)) continue; // link cards are read as text below
    if (el.getBoundingClientRect().width < 60) continue; // smaller ones are avatars
    // Instagram often describes images in alt text ("May be an image of text that says …")
    const alt = (el.getAttribute("alt") || "").trim();
    // no useful alt: background.js can look at the picture itself (img) and describe it
    if (alt.length > 15 && !/profile picture|фото профілю/i.test(alt)) place(el, "[фото: " + inMarker(alt, 250) + "]");
    else place(el, "[фото або стікер]", /^https:\/\//.test(el.currentSrc || el.src) ? el.currentSrc || el.src : undefined);
  }
  for (const el of scope.querySelectorAll("video")) if (!el.closest(SHARED)) place(el, "[відео]");
  // Link preview cards (tweets, articles, YouTube): their title/snippet tells what was shared.
  // The bare URL in the message text is already read above, so skip links whose text is just a URL.
  for (const el of scope.querySelectorAll('a[href^="http"]')) {
    if (el.closest(SHARED) || box.contains(el)) continue;
    const card = el.innerText.replace(/\s+/g, " ").trim();
    if (card.length < 15 || /^https?:\/\/\S+$/.test(card)) continue;
    place(el, "[посилання: " + inMarker(card, 300) + "]");
  }
  for (const el of scope.querySelectorAll('audio, [aria-label*="audio" i], [aria-label*="voice" i], [aria-label*="голос" i]'))
    place(el, "[голосове повідомлення]");
  out.sort((a, b) => a.top - b.top);
  // one bubble can be hit twice (e.g. a voice player with an <audio> inside)
  const uniq = out.filter((m, i) => !out.slice(0, i).some((o) => o.text === m.text && Math.abs(o.top - m.top) < 30));
  return uniq.map(({ text, mine, img }) => ({ text, mine, img }));
}

function allowed(name, id) {
  const list = s.whitelist.split(",").map((x) => x.trim().toLowerCase()).filter(Boolean);
  return !list.length || list.includes((name || "").toLowerCase()) || list.includes(id);
}

async function type(box, text) {
  box.focus();
  document.execCommand("insertText", false, text);
  // Instagram's editor updates the DOM a moment later — wait before deciding typing failed,
  // otherwise the debugger fallback types the reply a second time
  for (let i = 0; i < 10 && !box.innerText.trim(); i++) await sleep(100);
  log("… execCommand: " + (box.innerText.trim() ? "текст у полі" : "поле порожнє"));
  if (!box.innerText.trim()) {
    // Hidden tab or locked screen: the page can't take focus, so type through Chrome's debugger instead.
    const r = await send({ type: "typeViaDebugger", text, autoSend: s.autoSend });
    if (r?.ok) { log("⌨️ Надруковано через debugger" + (s.autoSend ? " і надіслано" : "")); return true; }
    log("⚠️ Не вдалося вставити текст" + (document.hidden ? " — вкладка неактивна" : "") + (r?.error ? " (" + r.error + ")" : "") + ": " + text);
    return false;
  }
  if (!s.autoSend) return true;
  await sleep(400 + Math.random() * 600);
  const btn = [...document.querySelectorAll('[role="button"], button')].find((b) =>
    SEND_LABELS.includes(b.innerText.trim().toLowerCase())
  );
  if (btn) btn.click();
  else box.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", code: "Enter", keyCode: 13, bubbles: true }));
  await sleep(800);
  if (box.innerText.trim()) log("⚠️ Текст вставлено, але не надіслано" + (document.hidden ? " (вкладка неактивна)" : ""));
  else log("✅ Надіслано" + (btn ? " (кнопка)" : " (Enter)"));
  return true;
}

// Debug line in the popup log, only when what we see changes.
let lastDebug = "";
function debug(line) {
  if (line !== lastDebug) log("[бачу] " + (lastDebug = line));
}

async function checkThread() {
  const id = threadId();
  const box = composer();
  if (!id || !box) return debug("чат=" + (id || "—") + " поле вводу=" + (box ? "так" : "ні"));
  const main = box.closest('[role="main"]') || document.body;
  const msgs = readMessages(main, box);
  debug("чат=" + id + " повідомлень=" + msgs.length + " " +
    msgs.slice(-3).map((m) => (m.mine ? "моє" : "їхнє") + "«" + m.text.slice(0, 15) + "»").join(" "));
  if (!msgs.length) return;
  if (patrolPending && Date.now() - patrolPending < 15000 && !(id in answered)) { patrolOpened = id; patrolPending = 0; }
  const last = msgs.at(-1);
  // every picture reads as "[фото або стікер]": its file name tells two photos in a row apart
  const said = (m) => m.text + (m.img ? " " + m.img.split("?")[0].split("/").pop() : "");
  const key = msgs.slice(-3).map((m) => (m.mine ? ">" : "<") + said(m)).join("|");

  // First look at a thread we opened by hand: remember where it is, don't answer old stuff.
  if (!(id in answered) && patrolOpened !== id) { answered[id] = key; return; }
  if (answered[id] === key) return;
  const before = answered[id];
  answered[id] = key;
  if (patrolOpened === id) patrolOpened = null;

  if (last.mine || box.innerText.trim()) return; // our own message, or you are typing
  // Our reply may not be readable (an emoji-only bubble), so the friend's message still looks last:
  // the same trailing messages we already answered must not get a second reply after the pause.
  const tail = msgs.length - 1 - msgs.map((m) => m.mine).lastIndexOf(true);
  const sig = tail + "|" + said(last);
  if (repliedTo[id] === sig) return;
  const name = chatName(main, box);
  if (!allowed(name, id)) return log("«" + name + "» не в списку чатів, пропускаю");
  if (Date.now() - (lastReplyAt[id] || 0) < s.cooldownSec * 1000) {
    // a second message soon after our reply used to be dropped for good; now it waits for the pause to end
    if (pausedKey[id] !== key) log("Пауза для «" + name + "», відповім, коли мине " + s.cooldownSec + " с");
    pausedKey[id] = key;
    answered[id] = before; // the 5 s check comes back here and answers once the pause is over
    return;
  }

  busy = true;
  const unstick = setTimeout(() => { busy = false; log("⚠️ Відповідь зависла понад 2 хв, продовжую"); }, 120000);
  try {
    const { text } = (await send({ type: "joke", chat: name, history: msgs.slice(-14) })) || {};
    if (!text) return log("⚠️ Порожня відповідь від фону, пропускаю");
    log("… отримав відповідь, чекаю " + (document.hidden ? "(вкладка прихована)" : "(вкладка видима)"));
    await sleep(1500 + Math.random() * 2500); // look a bit human
    if (threadId() !== id) return log("Чат змінився, поки думав — не вставляю");
    const fresh = composer(); // Instagram re-renders the input, so look it up again
    if (!fresh) return log("⚠️ Поле вводу зникло, не вставляю");
    log("… друкую");
    await type(fresh, text);
    lastReplyAt[id] = Date.now();
    answered[id] = key;
    repliedTo[id] = sig;
  } finally {
    clearTimeout(unstick);
    busy = false;
  }
}

// Experimental: open the first unread conversation in the inbox list.
let lastPatrol = 0;
const patrolTried = new Map(); // row text → when we clicked it; a row that stays "unread" must not block the rest
function patrol() {
  if (Date.now() - lastPatrol < 20000) return; // give the opened chat time to get answered
  const items = document.querySelectorAll('a[href^="/direct/t/"], [role="listitem"], div[role="button"]');
  for (const it of items) {
    if (it.innerText.length > 300) continue; // a whole list, not one chat row
    const label = ((it.getAttribute("aria-label") || "") + " " + it.innerText).toLowerCase();
    const unreadDot = it.querySelector('[aria-label*="nread" i], [aria-label*="непрочитан" i]');
    if (!unreadDot && !UNREAD_HINTS.some((h) => label.includes(h))) continue;
    const href = it.getAttribute("href") || it.querySelector('a[href^="/direct/t/"]')?.getAttribute("href");
    const m = href && href.match(/\/direct\/t\/([^/]+)/);
    if (m && m[1] === threadId()) continue;
    const row = it.innerText.replace(/\s+/g, " ").trim().slice(0, 60);
    if (Date.now() - (patrolTried.get(row) || 0) < 180000) continue;
    patrolTried.set(row, Date.now());
    if (m) patrolOpened = m[1];
    else patrolPending = Date.now();
    lastPatrol = Date.now();
    it.click();
    log("Патруль: відкриваю непрочитаний чат «" + row.slice(0, 30) + "»");
    return;
  }
}

async function tick() {
  if (dead) { observer.disconnect(); clearInterval(timer); return; }
  if (busy || !location.pathname.startsWith("/direct/")) return;
  s = await send({ type: "settings" });
  if (!s || !s.enabled) return;
  await checkThread();
  if (s.patrol && !busy) patrol();
}

let debounce;
const observer = new MutationObserver(() => {
  clearTimeout(debounce);
  debounce = setTimeout(tick, 1200);
});
observer.observe(document.body, { childList: true, subtree: true, characterData: true });
const timer = setInterval(tick, 5000);
send({ type: "keepAlive" });
// keep in sync with BUILD in defaults.js (content scripts can't load it)
const CONTENT_BUILD = 24;
send({ type: "build", build: CONTENT_BUILD });
