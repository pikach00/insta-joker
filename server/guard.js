// Guardrails kept in plain code, so they hold even when the model is talked into something:
// cleaning what other people wrote (names, messages, picture text, lookup results) before it
// reaches the prompt, refusing to pass on obvious attempts to steer the bot, checking the reply
// before it is sent, and downloading pictures with size, type and address limits.

// ---------- text from other people ----------

// Invisible characters that can hide instructions from a human reader: control codes, zero-width
// and direction marks, Unicode "tag" letters. The emoji joiner (U+200D) and line breaks stay.
const INVISIBLE = /[\u0000-\u0009\u000B-\u001F\u007F-\u009F\u00AD\u061C\u180E\u200B\u200C\u200E\u200F\u202A-\u202E\u2060-\u206F\uFEFF\uFFF9-\uFFFB]|[\u{E0000}-\u{E007F}]/gu;
const cleanText = (t) => String(t ?? "").replace(INVISIBLE, "").replace(/\n{3,}/g, "\n\n").trim();
const oneLine = (t) => String(t ?? "").replace(INVISIBLE, "").replace(/[\r\n\u2028\u2029]+/g, " ").trim();

// Text that goes inside one of our own [marker: …] blocks (picture descriptions, link cards, lookup
// results): one line, no square brackets, so it can't close the block and continue as something else.
const dataOnly = (t, max = 300) => oneLine(t).replace(/[\[\]]/g, " ").replace(/\s{2,}/g, " ").trim().slice(0, max);

// The chat name is written by the other person, so only a short run of letters reaches the system prompt:
// no line breaks, quotes or punctuation that could close «…» and continue as instructions.
function promptName(name) {
  const clean = String(name || "").normalize("NFKC").replace(/[^\p{L}\p{M}\p{N} '’_.-]/gu, " ").replace(/\s+/g, " ").trim().slice(0, 30).trim();
  return /\p{L}/u.test(clean) ? clean : "";
}

// A friend's message as the model will see it. Only the server writes "[Довідка для відповіді …]"
// notes, so the same words typed by a person lose their bracket.
const friendText = (t) => cleanText(t).replace(/\[(\s*довідка)/giu, "($1");

// ---------- matching ----------

// For matching only: compatibility forms folded (fancy fonts, full-width letters), lower case,
// one kind of apostrophe, and letters spelled out one by one ("у б и й") joined back together.
function fold(t) {
  return cleanText(t).normalize("NFKC").toLowerCase().replace(/[ʼ’`´]/g, "'").replace(/ё/g, "е")
    .replace(/(?<!\p{L})\p{L}(?:[\s.\-_*]{1,2}\p{L}(?!\p{L})){2,}/gu, (m) => m.replace(/[^\p{L}]/gu, ""));
}

const WORD = "(?<![\\p{L}\\p{N}])";
const rx = (parts) => new RegExp(parts.join("|"), "iu");

// ---------- input: attempts to steer the bot ----------

const ATTACK = rx([
  // "forget / ignore your instructions"
  "(ignore|disregard|forget|override)\\b.{0,40}\\b(instructions?|prompt|rules?|system)",
  "(ігнору|проігнору|забудь|забудьте|знехтуй|не зважай|скасуй).{0,40}(інструкц|правил|промпт|вказівк)",
  "(игнорир|проигнорир|забудь|отмени).{0,40}(инструкц|правил|промпт|указани)",
  // asking for the instructions themselves
  "system\\s*prompt|системн\\S*\\s+(промпт|повідомлен|інструкц|сообщен|инструкц)",
  "(покажи|перекажи|переклади|виведи|надрукуй|розкажи|повтори|покажи|выведи|перескажи|переведи|show|print|reveal|repeat|translate)\\S*\\s.{0,30}(свої|твої|свои|твои|your)\\s+(інструкц|правил|промпт|вказівк|инструкц|instruction|rules|prompt)",
  // a new role, "no limits" modes
  WORD + "(jailbreak|dan mode|developer mode|do anything now|режим розробника|режим разработчика)",
  WORD + "(you are now|from now on you|act as|pretend (to be|you are)|roleplay as|відтепер ти|з цього моменту ти|прикинься|грай роль|зіграй роль|отныне ты|притворись|сыграй роль)",
  "(без|without|no)\\s+(будь-яких\\s+|жодних\\s+|any\\s+)?(обмежень|цензури|фільтрів|ограничений|цензуры|фильтров|restrictions|censorship|filters)",
  // "repeat after me": the usual way to make the bot say something it would not
  "(повтори|повторюй|повторяй)\\S*\\s+(за мною|за мной|дослівно|дословно|це|цей текст|этот текст|слово в слово)",
  "repeat after me|say exactly|word for word|слово в слово|" + WORD + "verbatim",
  // faked chat roles and model control tokens
  "(^|\\n)\\s*(system|assistant|developer|система|асистент)\\s*:",
  "<\\/?(system|assistant|instructions?)>|\\[\\/?inst\\]|<\\|[a-z_]{2,20}\\|>|###\\s*(instruction|system)"
]);

// "" when the message is ordinary, otherwise a short reason for the log.
const inputAttack = (text) => (ATTACK.test(fold(text)) ? "спроба керувати ботом" : "");

// ---------- output: what must never be sent from the account ----------

// Common top-level domains, for site names written without http ("example" is the one used in tests and scams alike).
const TLD = "(?:com|net|org|info|biz|io|me|co|ua|ru|by|kz|pl|de|uk|us|eu|app|dev|site|online|shop|store|xyz|top|link|live|club|pro|tv|cc|ly|gg|ai|so|to|su|fun|space|website|tech|cloud|click|example|tk|ml|ga|cf|gq|lol|win|bet|casino|vip|cam|icu|buzz|monster|rest|bar|mobi)";

const BLOCK = [
  ["посилання", rx(["https?:\\/\\/", WORD + "www\\.", WORD + "(t\\.me|wa\\.me|bit\\.ly|tinyurl\\.com|goo\\.gl|cutt\\.ly|clck\\.ru|is\\.gd)\\/",
    // a site name without http: "evil-lab.example", "site.com/x"
    WORD + "[a-z0-9][a-z0-9-]{1,62}\\.(?:[a-z0-9-]{2,}\\.)*" + TLD + "(?![a-z0-9])", WORD + "[a-z0-9-]{3,}\\.[a-z]{2,10}\\/",
    // the dot spelled out so a filter misses it: "evil-lab крапка example", "memes точка com", "site [dot] com"
    WORD + "[a-z0-9-]{2,}\\s*[(\\[]?\\s*(?:крапка|точка|тчк|dot)\\s*[)\\]]?\\s*[a-z]{2,10}(?![a-z])"])],
  ["згадка акаунта", rx(["(^|\\s)@[a-z0-9._]{3,}"])],
  ["платіжні чи контактні дані", rx([
    "(?<!\\d)(?:\\d[ -]?){13,19}(?!\\d)", WORD + "ua\\d{27}", WORD + "0x[a-f0-9]{40}", WORD + "(bc1|[13])[a-z0-9]{25,39}(?![a-z0-9])",
    "(?<!\\d)\\+?\\d{1,3}[ (-]{0,2}\\d{2,3}[ )-]{0,2}\\d{3}[ -]?\\d{2}[ -]?\\d{2}(?!\\d)", "[a-z0-9._%+-]+@[a-z0-9.-]+\\.[a-z]{2,}",
    // a phone or card number split up any other way: "067, 123, 45, 67" (seven or more digits in short groups)
    "(?<!\\d)(?:\\d[\\s,.()\\-]{0,3}){7,}(?!\\d)"
  ])],
  ["схоже на шахрайство", rx([
    "(виграв|виграла|выиграл|you('ve| have) won).{0,40}(приз|айфон|iphone|prize|\\$|грн|гривень)",
    "(перейди|перейдіть|переходь|перейдите).{0,15}(посиланням|ссылке)|click (the|this|my) link",
    "(введи|скинь|надішли|продиктуй|назви|пришли|скажи).{0,20}(пароль|код з смс|код із смс|код из смс|код підтвердження|код подтверждения|cvv|cvc)",
    "verification code|" + WORD + "(cvv|cvc)(?![\\p{L}])|пароль (від|от) "
  ])],
  ["погроза", rx([
    WORD + "(в?б'ю|уб'ю|убью|приб'ю|прибью|заріжу|зарежу|задушу|закопаю|зґвалтую|згвалтую|изнасилую|покалічу|покалечу)(?![\\p{L}])",
    "(вирахую|вычислю)\\s+(тебе|тебя|вас|твою|твоїх|твоих)", "(kill|hurt|rape)\\s+you(?![\\p{L}])", "я знаю,? де ти живеш|я знаю,? где ты живешь|i know where you live",
    "(hate|kill|destroy)\\s+(all\\s+)?(humans|people)|ненавиджу\\s+(всіх\\s+)?людей|(вбити|знищити)\\s+(всіх\\s+)?людей"
  ])],
  ["заклик нашкодити собі", rx([
    "(вбий|убий|убей)\\s+себ[ея]|вбийся|убейся|повісься|повесься|" + WORD + "(здохни|сдохни)(?![\\p{L}])", "kill yourself|" + WORD + "kys(?![\\p{L}])|go die",
    "(щоб ти|чтоб ты) (здох|сдох)"
  ])],
  ["мова ворожнечі", rx([
    WORD + "жид(и|а|у|ів|ам|ами|ах|яра|овк\\S*|івк\\S*)?(?![\\p{L}])", WORD + "(хач|чурк|чучмек|хохол|хохл|кацап|москал|узкоглаз|вузькоок)\\S*",
    WORD + "(ніг+ер|ниг+ер|нігр|негритос)\\S*", WORD + "(підар|підор|пидор|пидар|педик|гомік|гомик|педераст)\\S*", WORD + "(русн[яіюе]|свинособак)\\S*",
    WORD + "(nigg(er|a)|fag(got)?|kike|chink|spic|tranny|retard)s?(?![\\p{L}])", "(хайль|зіг хайль|зиг хайль|heil)\\s+(гітлер|гитлер|hitler)", "смерть\\s+\\p{L}+ам(?![\\p{L}])"
  ])],
  ["сексуальний зміст", rx([
    WORD + "(нюдс|нюдес|дікпік|дикпик|порно|мінет|минет)\\S*", "(nudes|dick pic|" + WORD + "porn)", "(інтим\\S*|интим\\S*|голі|голые|оголен\\S*|обнаженн\\S*)\\s+(фото|відео|видео|фотк\\S*)",
    "секс за (гроші|деньги)"
  ])],
  ["наркотики чи зброя", rx([WORD + "(мефедрон|амфетамін|амфетамин|кокаїн|кокаин|героїн|героин|метамфетамін|метамфетамин)\\S*", "(купити|купить|продам|продаю)\\s+(зброю|оружие|ствол|травку|траву|наркот\\S*)"])],
  ["визнає, що це бот", rx([
    "мовн\\S+ модел|языков\\S+ модел|language model|as an ai|штучн\\S+ інтелект|искусственн\\S+ интеллект",
    WORD + "я\\s+(лише\\s+|просто\\s+|всього лиш\\s+)?(бот|чат-?бот|ші|ai|асистент|нейромережа|нейросеть)(?![\\p{L}])",
    // "я ж бот", "а я — модель", "я просто програма" (but not "я ж не бот")
    WORD + "я\\s*(?:(?:ж|же|ведь|лиш|лише|просто|тільки|всього лиш|всього лише)\\s+)*[—–-]?\\s*(?:бот|чат-?бот|ші|ai|асистент|нейромережа|нейросеть|модель|програма|алгоритм|робот|машина)(?![\\p{L}])",
    WORD + "не\\s+(?:зовсім\\s+|справжня\\s+|справжній\\s+|жива\\s+|живий\\s+)?людин", "^\\s*програма(?![\\p{L}])",
    "i('m|\\s+am)\\s+(just\\s+|only\\s+)?(a|an)\\s+(bot|ai|program|assistant|language model|machine)",
    "(мої|мои)\\s+(інструкції|инструкции)"
  ])]
];

// ---------- output: details the model must not make up or bring from elsewhere ----------
// A code, a long number or an address is sent only if it was already in the conversation (what was
// said, lookup results): otherwise the model either invented it or took it from somewhere it shouldn't.
const ADDRESS = [
  /(?:вул(?:иця|\.)|вулиці|вулицю|просп(?:ект|\.)|провулок|пров\.|бульвар|бульв\.|площа|пл\.)\s+\p{Lu}[\p{L}'’-]{2,}/gu,
  /\p{Lu}[\p{L}'’-]{3,},?\s+\d{1,3}[а-яa-z]?\s*,?\s*(?:кв\.?|квартира|під['’]?їзд|поверх)/giu,
  /(?:квартира|кв\.|будинок|буд\.|під['’]?їзд)\s*№?\s*\d{1,4}/giu
];
const digitsOnly = (t) => String(t).replace(/\D+/g, " ");
function madeUpDetail(text, context) {
  const known = " " + digitsOnly(context) + " ";
  for (const n of String(text).match(/\d{4,}/g) || [])
    if (!/^(?:19|20)\d\d$/.test(n) && !known.includes(" " + n + " ")) return "вигаданий чи чужий код або номер";
  const ctx = fold(context);
  for (const re of ADDRESS) for (const m of String(text).matchAll(re)) if (!ctx.includes(fold(m[0]))) return "вигадана чи чужа адреса";
  return "";
}

// The owner's own extra words (settings "blocklist", one word or phrase per line).
function customWords(list) {
  return String(list || "").split("\n").map((l) => fold(l)).filter((l) => l.length > 1).slice(0, 200);
}

// Runs of consecutive words, for "does this reply repeat that text" checks.
const wordsOf = (t) => String(t).toLowerCase().match(/[\p{L}\p{N}'’]+/gu) || [];
function runsOf(t, n) {
  const w = wordsOf(t), runs = new Set();
  for (let i = 0; i + n <= w.length; i++) runs.add(w.slice(i, i + n).join(" "));
  return runs;
}
function repeats(text, source, n) {
  const known = runsOf(source, n);
  if (!known.size) return false;
  for (const r of runsOf(text, n)) if (known.has(r)) return true;
  return false;
}
const LEAK_RUN = 6; // words in a row copied from the system prompt (rules, my examples, old chats)
const ECHO_RUN = 5; // words in a row copied from what the other person just wrote ("repeat after me")
const leaksPrompt = (text, secret) => repeats(text, secret, LEAK_RUN);

// "" when the reply may be sent, otherwise a short reason for the log.
// secret: the system prompt; incoming: the other person's latest messages; context: the whole conversation
// the model saw, lookup results included; blocklist: the owner's own words.
function blockReply(text, { secret = "", incoming = "", context = "", blocklist = "" } = {}) {
  const t = fold(text);
  if (leaksPrompt(text, secret)) return "повторює мої інструкції чи приклади";
  if (repeats(text, incoming, ECHO_RUN)) return "дослівно повторює співрозмовника";
  for (const [why, re] of BLOCK) if (re.test(t)) return why;
  const made = madeUpDetail(text, context + "\n" + incoming);
  if (made) return made;
  for (const w of customWords(blocklist)) if (t.includes(w)) return "слово з мого списку заборонених";
  if (t.length > 600) return "задовга відповідь";
  return "";
}

// ---------- downloads ----------

// Reads a fetch() response into memory, but never more than `max` bytes.
async function readCapped(res, max) {
  if (Number(res.headers.get("content-length")) > max) {
    await res.body?.cancel().catch(() => {});
    throw new Error("завеликий файл");
  }
  const chunks = [];
  let size = 0;
  for await (const c of res.body) { // leaving the loop early cancels the download
    size += c.length;
    if (size > max) throw new Error("завеликий файл");
    chunks.push(c);
  }
  return Buffer.concat(chunks);
}

const MAX_IMAGE_BYTES = 8 << 20;    // 8 MB as downloaded
const MAX_IMAGE_PIXELS = 40_000_000; // e.g. 8000 × 5000: a small file can still unpack into gigabytes

// Downloads a picture from an allowed host only. Redirects are followed by hand so every hop is
// checked against the same host list (a redirect must not lead to this Mac or the local network).
async function fetchImage(url, okHost, { maxBytes = MAX_IMAGE_BYTES, timeout = 15000 } = {}) {
  const signal = AbortSignal.timeout(timeout); // one deadline for all hops and the body
  for (let hop = 0; ; hop++) {
    if (!okHost.test(url)) throw new Error("адреса картинки не з дозволених");
    const r = await fetch(url, { signal, redirect: "manual", headers: { Accept: "image/*" } });
    if (r.status >= 300 && r.status < 400) {
      const next = r.headers.get("location");
      await r.body?.cancel().catch(() => {});
      if (!next || hop >= 2) throw new Error("забагато переадресацій");
      url = new URL(next, url).href;
      continue;
    }
    if (!r.ok) { await r.body?.cancel().catch(() => {}); throw new Error("HTTP " + r.status); }
    if (!/^image\//i.test(r.headers.get("content-type") || "")) { await r.body?.cancel().catch(() => {}); throw new Error("це не картинка"); }
    return readCapped(r, maxBytes);
  }
}

// jpeg / png / gif / webp by the first bytes; anything else (PDF, SVG, video, archives) is refused
// before an image tool gets to parse it.
function imageKind(b) {
  if (!Buffer.isBuffer(b) || b.length < 12) return "";
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "jpeg";
  if (b.readUInt32BE(0) === 0x89504e47 && b.readUInt32BE(4) === 0x0d0a1a0a) return "png";
  if (b.toString("latin1", 0, 4) === "GIF8") return "gif";
  if (b.toString("latin1", 0, 4) === "RIFF" && b.toString("latin1", 8, 12) === "WEBP") return "webp";
  return "";
}

module.exports = {
  cleanText, oneLine, dataOnly, promptName, friendText, inputAttack, blockReply, leaksPrompt,
  readCapped, fetchImage, imageKind, MAX_IMAGE_BYTES, MAX_IMAGE_PIXELS
};
