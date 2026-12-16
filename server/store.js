// Small persistent key-value store in one JSON file: what chrome.storage.local was for the
// extension (lookup cache, LLM log). Writes are batched and atomic (tmp file + rename).
const fs = require("fs");

function openStore(file) {
  let data = {};
  try { data = JSON.parse(fs.readFileSync(file, "utf8")); fs.chmodSync(file, 0o600); } catch { /* first run */ }
  let timer = null;
  const flush = () => {
    timer = null;
    fs.writeFileSync(file + ".tmp", JSON.stringify(data), { mode: 0o600 }); // settings, keys, chat log: owner-only
    fs.renameSync(file + ".tmp", file);
  };
  return {
    get: (key, fallback) => (key in data ? data[key] : fallback),
    set(key, value) {
      data[key] = value;
      if (!timer) timer = setTimeout(flush, 500);
    },
    remove(key) { delete data[key]; if (!timer) timer = setTimeout(flush, 500); }
  };
}

module.exports = { openStore };
