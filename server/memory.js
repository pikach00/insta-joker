// "How I answered in similar situations": my-replies.json is built from my Instagram export
// by learn/build_pairs.py. For a new message we pick the past exchanges whose text looks most
// alike (letter trigrams) and show them to the model as examples of my manner.
const fs = require("fs");

const grams = (text) => {
  const t = " " + String(text).toLowerCase().replace(/[^\p{L}\p{N}\p{Extended_Pictographic}]+/gu, " ").trim() + " ";
  const g = new Map();
  for (let i = 0; i < t.length - 2; i++) { const k = t.slice(i, i + 3); g.set(k, (g.get(k) || 0) + 1); }
  return g;
};

function weigh(g, idf) {
  const v = new Map(); let n = 0;
  for (const [k, c] of g) { const w = c * idf(k); v.set(k, w); n += w * w; }
  return { v, n: Math.sqrt(n) || 1 };
}

const norm = (s) => String(s || "").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
const sameChat = (a, b) => norm(a) && norm(a) === norm(b);

function loadMemory(file) {
  let pairs = [];
  try { pairs = JSON.parse(fs.readFileSync(file, "utf8")); } catch { /* no export yet */ }
  const df = new Map();
  const raw = pairs.map((p) => { const g = grams(p.t); for (const k of g.keys()) df.set(k, (df.get(k) || 0) + 1); return g; });
  const idf = (k) => Math.log((pairs.length + 1) / ((df.get(k) || 0) + 1));
  const vecs = raw.map((g) => weigh(g, idf));

  // Returns up to `k` similar exchanges plus a few recent ones with this same friend (their tone with me).
  function similarReplies(text, chat, k = 6) {
    if (!pairs.length) return [];
    const q = weigh(grams(text), idf);
    const scored = vecs.map((d, i) => {
      let dot = 0;
      for (const [g, w] of q.v) { const o = d.v.get(g); if (o) dot += w * o; }
      return { i, s: dot / (q.n * d.n) + (sameChat(pairs[i].c, chat) ? 0.1 : 0) };
    }).filter((x) => x.s > 0.2).sort((a, b) => b.s - a.s).slice(0, k).map((x) => x.i);
    const friend = [];
    for (let i = pairs.length - 1; i >= 0 && friend.length < 3; i--) if (sameChat(pairs[i].c, chat) && !scored.includes(i)) friend.push(i);
    return [...scored, ...friend].map((i) => pairs[i]);
  }

  return { count: pairs.length, similarReplies };
}

module.exports = { loadMemory };
