const $ = (id) => document.getElementById(id);
const LOCAL_KEYS = Object.keys(DEFAULTS); // browser-side settings, in chrome.storage
let serverKeys = [];                       // reply settings, edited on the server
let loadedServerUrl = null;
const serverAddress = () => $("serverUrl").value.trim().replace(/\/$/, "");

const read = (k, d) => (typeof d === "boolean" ? $(k).checked : typeof d === "number" ? Number($(k).value) : $(k).value);
const show = (k, v) => { if (typeof v === "boolean") $(k).checked = v; else $(k).value = v; };

function local() {
  const s = {};
  for (const k of LOCAL_KEYS) s[k] = read(k, DEFAULTS[k]);
  return s;
}

async function loadServer() {
  const status = $("serverStatus");
  try {
    const s = local();
    const [health, remote, cache] = await Promise.all([
      callServer(s, "GET", "/health"), callServer(s, "GET", "/settings"), callServer(s, "GET", "/cache")
    ]);
    serverKeys = Object.keys(remote).filter((k) => $(k));
    for (const k of serverKeys) show(k, remote[k]);
    $("cacheCount").textContent = cache.count;
    $("serverFields").disabled = false;
    loadedServerUrl = serverAddress();
    status.className = "";
    status.textContent = "Сервер ✓ · " + health.pairs + " моїх старих відповідей";
    return remote;
  } catch (e) {
    loadedServerUrl = null;
    $("serverFields").disabled = true;
    status.className = "bad";
    status.textContent = "Сервер недоступний: " + e.message;
    return null;
  }
}

// The background moves old reply settings to the server on its first run, so ask it first.
chrome.runtime.sendMessage({ type: "settings" }, async () => {
  const stored = await chrome.storage.local.get([...LOCAL_KEYS, "logLines"]);
  for (const k of LOCAL_KEYS) show(k, stored[k] ?? DEFAULTS[k]);
  $("log").textContent = (stored.logLines || []).join("\n");
  loadServer();
});

// A server on another machine needs a host permission for its address (asked once, on Save).
function askPermission() {
  try {
    const u = new URL($("serverUrl").value.trim());
    if (/^(localhost|127\.0\.0\.1)$/.test(u.hostname)) return Promise.resolve(true);
    return chrome.permissions.request({ origins: [u.origin + "/*"] });
  } catch { return Promise.resolve(false); }
}

$("save").onclick = async () => {
  try {
    const permission = askPermission(); // while the click still counts as a user gesture
    // Capture edits before loadServer() replaces the form with saved values.
    // A different server must load its own settings first.
    const patch = {};
    if (!$("serverFields").disabled && loadedServerUrl === serverAddress()) {
      for (const k of serverKeys) {
        const field = $(k);
        patch[k] = field.type === "checkbox" ? field.checked : field.type === "number" ? Number(field.value) : field.value;
      }
    }
    const granted = await permission;
    await chrome.storage.local.set(local());
    // plain http to another machine shows the token and the chats to everyone on the way
    let plain = false;
    try { const u = new URL($("serverUrl").value.trim()); plain = u.protocol === "http:" && !/^(localhost|127\.0\.0\.1|\[::1\])$/.test(u.hostname); } catch { /* bad address: the server check below reports it */ }
    const warn = plain ? " ⚠️ Адреса без https: токен і переписка йдуть мережею відкрито" : "";
    if (!granted) return ($("out").textContent = "Без дозволу на адресу сервера розширення не зможе до нього звернутися");
    const remote = await loadServer();
    if (!remote) return ($("out").textContent = "Збережено в браузері, але сервер недоступний");
    if (Object.keys(patch).length) {
      await callServer(local(), "PUT", "/settings", patch);
      await loadServer();
    }
    $("out").textContent = "Збережено ✓" + warn;
  } catch (e) {
    $("out").textContent = "Не вдалося зберегти: " + e.message;
  }
};

for (const k of ["enabled", "autoSend", "patrol"]) $(k).onchange = () => chrome.storage.local.set({ [k]: $(k).checked });
for (const k of ["useTools", "learnFromChats", "seeImages"])
  $(k).onchange = () => callServer(local(), "PUT", "/settings", { [k]: $(k).checked }).catch((e) => ($("out").textContent = e.message));

$("test").onclick = async () => {
  $("out").textContent = "Думаю…";
  try { $("out").textContent = (await callServer(local(), "POST", "/test", { text: $("testText").value })).text; }
  catch (e) { $("out").textContent = "Сервер недоступний: " + e.message; }
};

$("clearCache").onclick = () => callServer(local(), "DELETE", "/cache").then(() => ($("cacheCount").textContent = "0"));
$("llmLog").onclick = () => chrome.tabs.create({ url: chrome.runtime.getURL("llm-log.html") });

chrome.storage.onChanged.addListener((c) => {
  if (c.logLines) $("log").textContent = c.logLines.newValue.join("\n");
});
