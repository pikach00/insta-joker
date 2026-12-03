importScripts("defaults.js");

// Reply settings that used to live in the extension; moved once to the server (see settings()).
const MOVED_TO_SERVER = ["model", "maxPerHour", "signature", "useTools", "searchKey", "seeImages", "learnFromChats",
  "homeCity", "myGender", "myName", "vocab", "styleExamples", "prompt"];

async function settings() {
  const s = { ...DEFAULTS, ...(await chrome.storage.local.get([...Object.keys(DEFAULTS), "remoteStop1", "brainMoved"])) };
  if (!s.remoteStop1) { // one-time (2026-11-04): owner asked to stop the bot while away from the popup
    s.enabled = false;
    await chrome.storage.local.set({ remoteStop1: true, enabled: false });
  }
  if (!s.brainMoved) { // one-time (2026-11-04): hand my saved reply settings (incl. the Tavily key) to the server
    const old = await chrome.storage.local.get(MOVED_TO_SERVER);
    try {
      await callServer(s, "PUT", "/settings", old);
      await chrome.storage.local.remove([...MOVED_TO_SERVER, "toolCache", "llmLog", "sentTimes", "qwenSwitched", "genderSet",
        "mamaySwitched", "normSet", "learnSet", "mamayChosen", "ollamaUrl"]);
      await chrome.storage.local.set({ brainMoved: true });
      await log("📦 Налаштування відповідей перенесено на сервер");
    } catch { /* server not up yet — try again next time */ }
  }
  return s;
}

// Writes are chained so two log lines at the same moment don't overwrite each other.
let logChain = Promise.resolve();
function log(line) {
  const stamp = new Date().toLocaleTimeString() + "  " + line;
  logChain = logChain.then(async () => {
    const { logLines = [] } = await chrome.storage.local.get("logLines");
    logLines.unshift(stamp);
    await chrome.storage.local.set({ logLines: logLines.slice(0, 80) });
  }).catch(() => {});
  return logChain;
}

// While the bot is on, keep the Mac from sleeping (the screen may still turn off and lock).
async function syncKeepAwake() {
  const { enabled } = await chrome.storage.local.get("enabled");
  if (enabled) chrome.power.requestKeepAwake("system");
  else chrome.power.releaseKeepAwake();
}
chrome.storage.onChanged.addListener((c) => { if (c.enabled) syncKeepAwake(); });
chrome.runtime.onStartup.addListener(syncKeepAwake);
chrome.runtime.onInstalled.addListener(async () => {
  syncKeepAwake();
  // after an update/reload the old content scripts are cut off — reload Instagram tabs so new ones run
  for (const t of await chrome.tabs.query({ url: "https://www.instagram.com/*" })) chrome.tabs.reload(t.id);
});
syncKeepAwake();

// Typing through the DevTools protocol works even when the tab is hidden or the screen is locked.
// Chrome shows a "started debugging this browser" bar while attached; we detach right after.
async function typeViaDebugger(tabId, text, autoSend) {
  const target = { tabId };
  const cmd = (method, params = {}) => chrome.debugger.sendCommand(target, method, params);
  const boxEmpty = async () => (await cmd("Runtime.evaluate", {
    expression: `!(document.querySelector('div[role="textbox"][contenteditable="true"]')?.innerText.trim())`, returnByValue: true
  })).result.value;
  await log("⌨️ Підключаюсь через debugger…");
  await chrome.debugger.attach(target, "1.3");
  try {
    await cmd("Emulation.setFocusEmulationEnabled", { enabled: true }); // page behaves as if focused
    const found = (await cmd("Runtime.evaluate", {
      expression: `(() => { const b = document.querySelector('div[role="textbox"][contenteditable="true"]'); if (!b) return false; b.focus(); return true; })()`,
      returnByValue: true
    })).result.value;
    if (!found) throw new Error("поле вводу не знайдено");
    // clear anything already in the box (e.g. a late-arriving first attempt), so the reply isn't doubled
    await cmd("Runtime.evaluate", { expression: `document.execCommand("selectAll"); document.execCommand("delete")` });
    await new Promise((r) => setTimeout(r, 200));
    await cmd("Input.insertText", { text });
    if (await boxEmpty()) throw new Error("текст не вставився");
    if (autoSend) {
      await new Promise((r) => setTimeout(r, 400 + Math.random() * 600));
      const key = { key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 };
      await cmd("Input.dispatchKeyEvent", { type: "keyDown", text: "\r", ...key });
      await cmd("Input.dispatchKeyEvent", { type: "keyUp", ...key });
      await new Promise((r) => setTimeout(r, 800));
      if (!(await boxEmpty())) throw new Error("вставлено, але Enter не надіслав");
    }
  } finally {
    await chrome.debugger.detach(target).catch(() => {});
  }
}

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  (async () => {
    if (msg.type === "build") {
      if (msg.build !== BUILD) {
        await log("🔄 Оновлюю фон: " + BUILD + " → " + msg.build);
        reply(false);
        return chrome.runtime.reload();
      }
      return reply(true);
    }
    if (msg.type === "typeViaDebugger" && sender.tab) {
      try { await typeViaDebugger(sender.tab.id, msg.text, msg.autoSend); return reply({ ok: true }); }
      catch (e) { return reply({ ok: false, error: e.message }); }
    }
    if (msg.type === "keepAlive" && sender.tab) {
      // Memory Saver must not unload the Instagram tab while we watch it.
      try {
        await chrome.tabs.update(sender.tab.id, { autoDiscardable: false });
        await log("🛡️ Вкладку Instagram захищено від вивантаження");
      } catch (e) {
        await log("⚠️ Не вдалося захистити вкладку: " + e.message);
      }
      return reply(true);
    }
    const s = await settings();
    if (msg.type === "settings") return reply(s);
    if (msg.type === "log") { await log(msg.line); return reply(true); }
    if (msg.type === "joke") {
      // the server builds the reply; its log lines (photos, lookups, errors) are shown here too
      try {
        const r = await callServer(s, "POST", "/reply", { chat: msg.chat, history: msg.history });
        for (const line of r.notes || []) await log(line);
        return reply({ text: r.text });
      } catch (e) {
        await log("⚠️ Сервер недоступний (" + s.serverUrl + "): " + e.message);
        return reply({ text: null });
      }
    }
  })();
  return true; // async reply
});
