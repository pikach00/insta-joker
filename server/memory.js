// "How I answer": my-replies.json is built from my Instagram export by learn/build_pairs.py.
// For a new message we pick my past replies to messages that look most alike (letter trigrams)
// and show the model ONLY those replies of mine, as examples of my manner.
//
// Privacy: the chat that asks may be anyone, and the chat name is whatever they call themselves.
// So the model never sees a friend's message, a chat name or a reply tied to a chat name, and
// replies that could carry private facts (numbers, addresses, codes and passwords, health, money,
// friends' names) are dropped when the file is loaded, before they can be picked.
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

// ---------- which of my replies are safe to show as a style example ----------

const MAX_EXAMPLE = 160; // a style example is a short chat line; long ones tend to carry details
const START = "(?<![\\p{L}\\p{N}])";
const stems = (list) => new RegExp(START + "(?:" + list.join("|") + ")", "iu");
const PRIVATE_WORDS = stems([
  // codes, passwords, accounts
  "парол", "password", "passw", "логін", "login", "код", "пін(?!\\p{L})", "pin(?!\\p{L})", "cvv", "cvc", "wi-?fi", "вайфа", "вай-фа", "домофон", "ключ від", "сейф",
  // where someone lives or can be found
  "адрес", "вулиц", "вул\\.", "просп", "провул", "бульвар", "квартир", "кв\\.", "під'їзд", "під’їзд", "підїзд", "поверс", "поверх", "індекс", "відділенн", "нова пошта", "новою поштою", "посилк", "живу на", "живемо на",
  // health
  "лікар", "діагноз", "хвор", "аналіз", "таблет", "лік(?:и|ів|ами)(?!\\p{L})", "вагітн", "діабет", "тиск", "операці", "лікарн", "онко", "психіатр", "психолог", "терапевт",
  // money and documents
  "карт(?:а|у|і|ою|ка|ку|ці|кою|очк)(?!\\p{L})", "переказ", "перекин", "скинь на", "скину на", "рахун", "iban", "борг", "позич", "грош", "грн", "гривн", "долар", "євро(?!\\p{L})", "зарплат", "кредит", "іпотек", "паспорт", "ідентиф", "іпн(?!\\p{L})",
  // contact details
  "телефон", "номер", "телеграм", "telegram", "вайбер", "viber", "whatsapp", "пошт[аиу](?!\\p{L})", "e-?mail", "імейл", "мейл"
]);
// three or more number words: digits spelled out ("чотири вісім два один")
const NUMBER_WORDS = new RegExp(START + "(?:нуль|один|одна|одне|два|дві|три|чотири|п['’]ять|шість|сім|вісім|дев['’]ять|десять|двадцят|тридцят|сорок|п['’]ятдесят|сто|двісті|тисяч|zero|one|two|three|four|five|six|seven|eight|nine)(?!\\p{L})", "giu");
const looksSecret = (t) =>
  /\p{N}/u.test(t) ||                                                // any digit: codes, flat numbers, phones, cards, dates
  /@|https?:|www\.|\.(?:com|ua|net|org|me)(?!\p{L})/iu.test(t) ||    // accounts, links, e-mails
  /[a-z][A-Z]|[A-Za-z]{12,}|[A-Za-z][_.][A-Za-z]/u.test(t) ||           // camelCase, user_name, long latin strings: logins, passwords
  (t.match(NUMBER_WORDS) || []).length >= 3;

// Words of every chat name (friends' first and last names): a reply that names a friend is not an example.
function nameWords(pairs) {
  const words = new Set();
  for (const p of pairs) for (const w of String((p && p.c) || "").toLowerCase().match(/\p{L}{3,}/gu) || []) words.add(w);
  return words;
}

function safeExample(m, names = new Set()) {
  const t = String(m || "").trim();
  if (t.length < 2 || t.length > MAX_EXAMPLE) return false;
  if (looksSecret(t) || PRIVATE_WORDS.test(t)) return false;
  for (const w of t.toLowerCase().match(/\p{L}{3,}/gu) || []) if (names.has(w)) return false;
  return true;
}

function loadMemory(file) {
  let all = [];
  try { all = JSON.parse(fs.readFileSync(file, "utf8")); } catch { /* no export yet */ }
  if (!Array.isArray(all)) all = [];
  const names = nameWords(all);
  // only what is needed: the friend's text to match against (never shown) and my reply (shown)
  const pairs = all.filter((p) => p && typeof p.t === "string" && safeExample(p.m, names)).map((p) => ({ t: p.t, m: String(p.m).trim() }));
  const df = new Map();
  const raw = pairs.map((p) => { const g = grams(p.t); for (const k of g.keys()) df.set(k, (df.get(k) || 0) + 1); return g; });
  const idf = (k) => Math.log((pairs.length + 1) / ((df.get(k) || 0) + 1));
  const vecs = raw.map((g) => weigh(g, idf));

  // Up to `k` of my replies (plain strings) to messages that look like `text`. Who is asking plays no part.
  function similarReplies(text, k = 6) {
    if (!pairs.length) return [];
    const q = weigh(grams(text), idf);
    const seen = new Set();
    return vecs.map((d, i) => {
      let dot = 0;
      for (const [g, w] of q.v) { const o = d.v.get(g); if (o) dot += w * o; }
      return { i, s: dot / (q.n * d.n) };
    }).filter((x) => x.s > 0.2).sort((a, b) => b.s - a.s)
      .map((x) => pairs[x.i].m).filter((m) => !seen.has(m) && seen.add(m)).slice(0, k);
  }

  return { count: pairs.length, dropped: all.length - pairs.length, similarReplies };
}

module.exports = { loadMemory, safeExample };
