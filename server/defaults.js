// Reply settings, owned by the server (the extension popup edits them through /settings).
const DEFAULTS = {
  model: "hf.co/INSAIT-Institute/MamayLM-Gemma-3-12B-IT-v1.0-GGUF:Q4_K_M", // Ukrainian-tuned Gemma 3
  visionModel: "qwen2.5vl:7b", // describes photos and stickers; MamayLM is text-only
  maxPerHour: 20,           // global cap on replies
  signature: "",            // e.g. " 🤖" appended to every reply
  useTools: true,           // let the model check weather, Wikipedia, NBU exchange rates
  searchKey: "",            // Tavily API key (tvly-…); empty = tavilyKey from config.json / TAVILY_API_KEY
  seeImages: true,          // describe friends' photos/stickers with visionModel
  learnFromChats: true,     // show the model how I answered in similar past chats (my-replies.json)
  homeCity: "",             // e.g. "Київ" — used when someone asks "what's the weather" without a city
  myGender: "",             // "m" / "f" — grammatical gender the replies use for "me"; "" = avoid it
  myName: "",               // e.g. "Олександр (Саша)" — so the bot knows that name means "me"
  // one pair per line: wrong → right. Goes into the prompt and is replaced in replies afterwards.
  vocab: [
    "доллар → долар", "щас → зараз", "сколько → скільки", "тоже → теж", "вообще → взагалі",
    "ладно → норм", "гаразд → норм", "конєчно → звісно", "канєшно → звісно", "спасибі → дякую", "кушать → їсти",
    "получається → виходить", "являється → є", "слідуючий → наступний", "на протязі → протягом",
    "приймати участь → брати участь", "міроприємство → захід", "по-любому → у будь-якому разі",
    "всі добре → все добре", "допомагаю тебе → допомагаю тобі", "дякую тебе → дякую тобі"
  ].join("\n"),
  styleExamples: "",        // a few of my real messages, one per line — the model copies the style
  blocklist: "",            // my own extra words or phrases a reply must never contain, one per line
  prompt:
    "Ти переписуєшся в Instagram від мого імені з другом. Пиши як звичайна людина в месенджері: " +
    "коротко (зазвичай одне речення, до 20 слів), невимушено, тепло, з легким гумором. " +
    "Не кожне повідомлення має бути жартом: на звичайні фрази відповідай природно, як друг, " +
    "а жартуй, коли це доречно. Можна 1 емодзі. Без образ, без політики, без лапок, без пояснень, не кажи, що ти бот."
};

module.exports = { DEFAULTS };
