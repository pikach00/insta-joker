// OpenAPI 3.1 description of the server, served at /openapi.json and shown at /docs (Swagger UI).
const { DEFAULTS } = require("./defaults");

const Message = {
  type: "object",
  required: ["text", "mine"],
  properties: {
    text: { type: "string", maxLength: 2000, description: "Message text as content.js reads it. Pictures arrive as «[фото або стікер]», shares as «[поділився рілсом]», link cards as «[посилання: …]»." },
    mine: { type: "boolean", description: "true = my message, false = the friend's" },
    img: { type: "string", format: "uri", description: "Picture URL. Only https://*.cdninstagram.com and *.fbcdn.net are used; the server downloads and describes friends' pictures sent after my last message." }
  },
  example: { text: "[фото або стікер]", mine: false, img: "https://scontent-waw2-1.cdninstagram.com/v/t51.2885-15/123_n.jpg?stp=…" }
};

const Settings = {
  type: "object",
  description: "Reply settings. PUT accepts any subset; unknown keys and values of the wrong type are ignored.",
  properties: {
    model: { type: "string", description: "Ollama model that writes replies" },
    visionModel: { type: "string", description: "Ollama model that describes pictures" },
    maxPerHour: { type: "integer", minimum: 1, description: "Global cap on /reply answers per hour" },
    signature: { type: "string", description: "Appended to every reply, e.g. \" 🤖\"" },
    useTools: { type: "boolean", description: "Weather, Wikipedia, NBU rates and web search" },
    searchKey: { type: "string", description: "Tavily API key (tvly-…); empty = use tavilyKey from config.json / TAVILY_API_KEY, if any" },
    seeImages: { type: "boolean", description: "Describe friends' pictures with visionModel" },
    learnFromChats: { type: "boolean", description: "Show the model my similar old replies (my-replies.json)" },
    homeCity: { type: "string", description: "City for weather questions without a city" },
    myGender: { type: "string", enum: ["", "m", "f"], description: "Grammatical gender for «я»; empty = avoid it" },
    myName: { type: "string", description: "Names that mean «me»" },
    vocab: { type: "string", description: "Word list, one «wrong → right» pair per line" },
    styleExamples: { type: "string", description: "A few of my real messages, one per line" },
    prompt: { type: "string", description: "Main instruction; the server always adds its fixed conversation rules" }
  },
  example: { ...DEFAULTS, searchKey: "tvly-…" }
};

const Notes = { type: "array", items: { type: "string" }, description: "Log lines for the popup: picture descriptions (👁️), lookups (🔧), errors, the final «chat: message → reply» line" };

const ReplyResult = {
  type: "object",
  required: ["text", "notes"],
  properties: {
    text: { type: ["string", "null"], description: "The reply to type, or null = stay quiet (hourly limit reached, empty history, or only pictures the bot couldn't make out)" },
    notes: Notes
  }
};

const ErrorBody = { type: "object", properties: { error: { type: "string" } }, example: { error: "token required" } };
const errors = (...codes) => Object.fromEntries(codes.map((c) => [c, {
  description: { 400: "Body is not JSON or is over 1 MB", 401: "No or wrong token (or the request came from a web page)", 500: "Server error" }[c],
  content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } }
}]));
const json = (schema, example) => ({ content: { "application/json": { schema, ...(example ? { example } : {}) } } });

const spec = {
  openapi: "3.1.0",
  info: {
    title: "Insta Joker server",
    version: "0.6.0",
    description:
      "Writes replies to Instagram DMs in my voice through local Ollama models. The Chrome extension sends the chat, the server answers.\n\n" +
      "**Access:** requests from this Mac need no token. From any other machine send `Authorization: Bearer <token>` " +
      "(the token is in `server/config.json`). Requests made by web pages on other sites are refused."
  },
  servers: [{ url: "/", description: "This server" }],
  security: [{}, { bearerAuth: [] }],
  tags: [{ name: "Replies" }, { name: "Settings" }, { name: "Logs and cache" }],
  paths: {
    "/health": {
      get: {
        tags: ["Settings"], summary: "Server status", security: [{}],
        description: "Always works without a token.",
        responses: { 200: { description: "OK", ...json({ type: "object", properties: { ok: { type: "boolean" }, pairs: { type: "integer", description: "How many of my old replies are loaded" }, model: { type: "string" } } },
          { ok: true, pairs: 0, model: DEFAULTS.model }) } }
      }
    },
    "/reply": {
      post: {
        tags: ["Replies"], summary: "Write a reply for a chat",
        description: "Called by the extension for every message it decides to answer. Counts toward `maxPerHour`. Takes 5–15 s, longer with pictures.",
        requestBody: { required: true, ...json({
          type: "object", required: ["history"],
          properties: {
            chat: { type: "string", description: "Chat name as shown in Instagram (used for the friend's name and their old replies)" },
            history: { type: "array", items: { $ref: "#/components/schemas/Message" }, description: "Oldest first; the last 20 are used. The last message should be the friend's." }
          }
        }, {
          chat: "friend.name",
          history: [
            { text: "Здоров! Як вихідні?", mine: false },
            { text: "Норм, на лижах катався 🏂", mine: true },
            { text: "Ого, а де?", mine: false }
          ]
        }) },
        responses: {
          200: { description: "Reply, or null when the bot should stay quiet", ...json({ $ref: "#/components/schemas/ReplyResult" },
            { text: "Та в Буковелі, сніг шикарний був 😎 А ти де відпочивав?", notes: ["«friend.name»: Ого, а де? → Та в Буковелі, сніг шикарний був 😎 А ти де відпочивав?"] }) },
          ...errors(400, 401, 500)
        }
      }
    },
    "/test": {
      post: {
        tags: ["Replies"], summary: "Try one message",
        description: "The popup's «Згенерувати жарт» button. A one-message chat with no name; doesn't count toward the hourly limit.",
        requestBody: { required: true, ...json({ type: "object", required: ["text"], properties: { text: { type: "string" } } }, { text: "Привіт, як справи?" }) },
        responses: { 200: { description: "Reply", ...json({ $ref: "#/components/schemas/ReplyResult" }) }, ...errors(400, 401, 500) }
      }
    },
    "/settings": {
      get: {
        tags: ["Settings"], summary: "Read reply settings",
        responses: { 200: { description: "Current settings", ...json({ $ref: "#/components/schemas/Settings" }) }, ...errors(401) }
      },
      put: {
        tags: ["Settings"], summary: "Change reply settings",
        description: "Send only the keys you want to change.",
        requestBody: { required: true, ...json({ $ref: "#/components/schemas/Settings" }, { seeImages: false, maxPerHour: 30 }) },
        responses: { 200: { description: "All settings after the change", ...json({ $ref: "#/components/schemas/Settings" }) }, ...errors(400, 401) }
      }
    },
    "/llm-log": {
      get: {
        tags: ["Logs and cache"], summary: "Last 40 model calls",
        description: "Everything sent to Ollama and what came back, newest first.",
        responses: { 200: { description: "Log", ...json({ type: "array", items: { $ref: "#/components/schemas/LlmCall" } }) }, ...errors(401) }
      },
      delete: { tags: ["Logs and cache"], summary: "Clear the model log", responses: { 200: { description: "Cleared", ...json({ type: "object", properties: { ok: { type: "boolean" } } }) }, ...errors(401) } }
    },
    "/cache": {
      get: { tags: ["Logs and cache"], summary: "Lookup cache size", description: "Weather 30 min, rates 6 h, web search 12 h, Wikipedia 30 days.",
        responses: { 200: { description: "Entries", ...json({ type: "object", properties: { count: { type: "integer" } } }, { count: 12 }) }, ...errors(401) } },
      delete: { tags: ["Logs and cache"], summary: "Clear the lookup cache", responses: { 200: { description: "Cleared", ...json({ type: "object", properties: { ok: { type: "boolean" } } }) }, ...errors(401) } }
    }
  },
  components: {
    securitySchemes: { bearerAuth: { type: "http", scheme: "bearer", description: "Token from server/config.json. Not needed from this Mac." } },
    schemas: {
      Message, Settings, ReplyResult, Error: ErrorBody,
      LlmCall: {
        type: "object",
        properties: {
          at: { type: "integer", description: "Start time, ms since epoch" },
          model: { type: "string" },
          kind: { type: "string", description: "«відповідь» = the reply, «пошук?» = the does-it-need-a-search check" },
          ms: { type: "integer", description: "How long the call took" },
          tools: { type: "array", items: { type: "string" } },
          messages: { type: "array", items: { type: "object", properties: { role: { type: "string" }, content: { type: "string" } } } },
          output: { type: "string" },
          toolCalls: { type: "array", items: { type: "object" } },
          tokens: { type: "object", properties: { in: { type: "integer" }, out: { type: "integer" } } },
          error: { type: "string" }
        }
      }
    }
  }
};

// Swagger UI from jsDelivr; "Try it out" calls this same server.
const DOCS_HTML = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Insta Joker server API</title>
<link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/swagger-ui-dist@5.17.14/swagger-ui.css">
</head><body><div id="ui"></div>
<script src="https://cdn.jsdelivr.net/npm/swagger-ui-dist@5.17.14/swagger-ui-bundle.js"></script>
<script>SwaggerUIBundle({ url: "/openapi.json", dom_id: "#ui", persistAuthorization: true, tryItOutEnabled: true });</script>
</body></html>`;

module.exports = { spec, DOCS_HTML };
