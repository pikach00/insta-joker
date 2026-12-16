// Tools the model can call while answering: weather, Wikipedia, NBU exchange rates,
// and web search via the Tavily API (needs your key from tavily.com).
// ctx = { searchKey, cacheHits } — one per reply.
// Every address here is fixed in the code: nothing a chat says can make the server open another one.
const { readCapped } = require("./guard");
const MAX_JSON = 2 << 20; // no lookup answer needs more than 2 MB

const WEATHER_CODES = {
  0: "ясно", 1: "переважно ясно", 2: "мінлива хмарність", 3: "хмарно", 45: "туман", 48: "туман з інеєм",
  51: "мряка", 53: "мряка", 55: "сильна мряка", 61: "невеликий дощ", 63: "дощ", 65: "злива",
  66: "крижаний дощ", 67: "крижаний дощ", 71: "невеликий сніг", 73: "сніг", 75: "сильний сніг", 77: "снігова крупа",
  80: "короткочасний дощ", 81: "зливи", 82: "сильні зливи", 85: "снігопад", 86: "сильний снігопад",
  95: "гроза", 96: "гроза з градом", 99: "гроза з градом"
};

const TOOLS = [
  {
    type: "function",
    function: {
      name: "get_weather",
      description: "Поточна погода і прогноз на 3 дні для міста.",
      parameters: { type: "object", properties: { city: { type: "string", description: "Назва міста, напр. Львів" } }, required: ["city"] }
    }
  },
  {
    type: "function",
    function: {
      name: "search_wikipedia",
      description: "Короткі факти з Вікіпедії: люди, фільми, місця, події, терміни. Запит — 1–3 ключові слова українською, напр. «Дюна фільм 2021».",
      parameters: { type: "object", properties: { query: { type: "string" } }, required: ["query"] }
    }
  },
  {
    type: "function",
    function: {
      name: "web_search",
      description: "Пошук в інтернеті: новини, події, ціни, розклади, результати матчів, адреси, " +
        "усе свіже або чого немає у Вікіпедії. Запит — короткий, як у Google.",
      parameters: { type: "object", properties: { query: { type: "string" } }, required: ["query"] }
    }
  },
  {
    type: "function",
    function: {
      name: "exchange_rate",
      description: "Офіційний курс НБУ валюти до гривні на сьогодні.",
      parameters: { type: "object", properties: { currency: { type: "string", description: "Код валюти: USD, EUR, PLN…" } }, required: ["currency"] }
    }
  }
];

async function getJSON(url, headers = {}) {
  const r = await fetch(url, { headers: { "Api-User-Agent": "InstaJokerUA/0.2 (personal bot)", ...headers }, signal: AbortSignal.timeout(15000) });
  if (!r.ok) { await r.body?.cancel().catch(() => {}); throw new Error("HTTP " + r.status); }
  return JSON.parse((await readCapped(r, MAX_JSON)).toString("utf8"));
}

const TOOL_IMPL = {
  async get_weather({ city }) {
    const g = await getJSON("https://geocoding-api.open-meteo.com/v1/search?count=1&language=uk&name=" + encodeURIComponent(city));
    const p = g.results?.[0];
    if (!p) return "Місто «" + city + "» не знайдено.";
    const w = await getJSON(
      "https://api.open-meteo.com/v1/forecast?latitude=" + p.latitude + "&longitude=" + p.longitude +
      "&current=temperature_2m,weather_code,wind_speed_10m" +
      "&daily=temperature_2m_max,temperature_2m_min,weather_code,precipitation_probability_max&forecast_days=3&timezone=auto"
    );
    const c = w.current, d = w.daily;
    const days = d.time.map((t, i) =>
      t + ": " + Math.round(d.temperature_2m_min[i]) + "…" + Math.round(d.temperature_2m_max[i]) + "°C, " +
      (WEATHER_CODES[d.weather_code[i]] || "?") + ", опади " + d.precipitation_probability_max[i] + "%"
    );
    return p.name + " (" + p.country + "), зараз " + Math.round(c.temperature_2m) + "°C, " +
      (WEATHER_CODES[c.weather_code] || "?") + ", вітер " + Math.round(c.wind_speed_10m) + " км/год.\n" + days.join("\n");
  },

  async search_wikipedia({ query }) {
    for (const lang of ["uk", "en"]) {
      const d = await getJSON(
        "https://" + lang + ".wikipedia.org/w/api.php?action=query&generator=search&gsrlimit=2&prop=extracts" +
        "&exintro=1&explaintext=1&exchars=500&format=json&formatversion=2&origin=*&gsrsearch=" + encodeURIComponent(query)
      );
      const pages = d.query?.pages;
      if (pages?.length) return pages.sort((a, b) => a.index - b.index).map((p) => p.title + ": " + p.extract).join("\n\n");
    }
    return "Нічого не знайдено у Вікіпедії.";
  },

  async web_search({ query }, ctx) {
    if (!ctx.searchKey) return "Пошук не налаштований (немає ключа Tavily).";
    const r = await fetch("https://api.tavily.com/search", {
      method: "POST", signal: AbortSignal.timeout(20000),
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + ctx.searchKey },
      body: JSON.stringify({ query, max_results: 5, search_depth: "basic", include_answer: true })
    });
    if (!r.ok) { await r.body?.cancel().catch(() => {}); throw new Error("Tavily HTTP " + r.status); }
    const d = JSON.parse((await readCapped(r, MAX_JSON)).toString("utf8"));
    const results = d.results || [];
    if (!results.length && !d.answer) return "Нічого не знайдено.";
    return (d.answer ? "Коротко: " + d.answer + "\n" : "") +
      results.map((x) => "• " + x.title + ": " + String(x.content || "").slice(0, 400)).join("\n");
  },

  async exchange_rate({ currency }) {
    const code = String(currency).trim().toUpperCase().slice(0, 3);
    const d = await getJSON("https://bank.gov.ua/NBUStatService/v1/statdirectory/exchange?json&valcode=" + code);
    if (!d.length) return "Валюту " + code + " не знайдено.";
    return "Курс НБУ на " + d[0].exchangedate + ": 1 " + d[0].cc + " (" + d[0].txt + ") = " + d[0].rate + " грн.";
  }
};

// Cache of lookups in the server store, so the same question doesn't hit an API twice.
const CACHE_TTL = { get_weather: 30 * 60e3, exchange_rate: 6 * 3600e3, web_search: 12 * 3600e3, search_wikipedia: 30 * 86400e3 };
const CACHE_MAX = 500;

function cacheKey(name, args) {
  const norm = (v) => String(v).toLowerCase().replace(/[?!.,«»"']/g, "").replace(/\s+/g, " ").trim();
  return name + ":" + Object.keys(args).sort().map((k) => norm(args[k])).join("|");
}

function createTools(store) {
  function cacheGet(key) {
    const cache = store.get("toolCache", {});
    const hit = Object.hasOwn(cache, key) ? cache[key] : null;
    return hit && hit.until > Date.now() ? hit.value : null;
  }

  function cachePut(key, value, ttl) {
    const toolCache = store.get("toolCache", {});
    const now = Date.now();
    for (const k in toolCache) if (toolCache[k].until <= now) delete toolCache[k];
    toolCache[key] = { value, until: now + ttl, at: now };
    const keys = Object.keys(toolCache);
    if (keys.length > CACHE_MAX)
      keys.sort((a, b) => toolCache[a].at - toolCache[b].at).slice(0, keys.length - CACHE_MAX).forEach((k) => delete toolCache[k]);
    store.set("toolCache", toolCache);
  }

  async function runTool(name, args, ctx) {
    if (typeof args === "string") try { args = JSON.parse(args); } catch { args = {}; }
    // the model writes these from what the chat said: short plain strings only, known tools only
    args = Object.fromEntries(Object.entries(args && typeof args === "object" ? args : {}).slice(0, 4)
      .map(([k, v]) => [k, String(v ?? "").replace(/\s+/g, " ").trim().slice(0, 200)]));
    const impl = Object.hasOwn(TOOL_IMPL, name) ? TOOL_IMPL[name] : null;
    if (!impl) return "Немає такого інструмента.";
    const key = cacheKey(name, args);
    const cached = cacheGet(key);
    if (cached) { ctx.cacheHits++; return cached; }
    try {
      const value = await impl(args, ctx);
      if (!/^Пошук не налаштований/.test(value)) cachePut(key, value, CACHE_TTL[name] || 3600e3);
      return value;
    } catch (e) {
      return "Помилка: " + e.message; // errors are not cached
    }
  }

  // Small models often skip tool calls, so weather and exchange rates are fetched up front
  // when the message clearly asks about them, and given to the model as facts.
  // "євро" only as a whole word, so "Євробачення" doesn't fetch the euro rate
  const CURRENCY_WORDS = { USD: /долар|бакс|\$|usd/i, EUR: /(^|[^\p{L}])[єе]вро(?=$|[^\p{L}])|€|\beur\b/iu, PLN: /злот|pln/i, GBP: /фунт|gbp/i };

  async function prefetchFacts(text, homeCity, ctx) {
    const facts = [];
    if (/погод|дощ|сніг|холодн|тепл|спекот|градус|парасол|мороз|вітер|прогноз/i.test(text)) {
      // "погода у Києві" → try the word after у/в, else the home city
      const m = text.match(/(?:^|\s)(?:у|в|во)\s+([А-ЯІЇЄҐA-Z][\p{L}'’-]+)/u);
      let res = m && (await runTool("get_weather", { city: m[1] }, ctx));
      if (m && res.startsWith("Місто")) res = await runTool("get_weather", { city: m[1].replace(/(і|у|ю|ах|ові)$/u, "") }, ctx);
      if (!res || res.startsWith("Місто")) res = homeCity ? await runTool("get_weather", { city: homeCity }, ctx) : null;
      if (res) facts.push("Погода: " + res);
    }
    if (/курс|валют|долар|бакс|злот|фунт|\$|€/i.test(text) || CURRENCY_WORDS.EUR.test(text)) {
      const codes = Object.keys(CURRENCY_WORDS).filter((c) => CURRENCY_WORDS[c].test(text));
      for (const c of codes.length ? codes : ["USD", "EUR"]) facts.push(await runTool("exchange_rate", { currency: c }, ctx));
    }
    if (!ctx.searchKey && /по ?чому|скільки кошту|ціна|ціни|дорог/i.test(text))
      facts.push("Цін у магазинах (продукти, товари) я не знаю — тільки офіційні курси валют.");
    return facts;
  }

  return { TOOLS, runTool, prefetchFacts };
}

module.exports = { createTools };
