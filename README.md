# 🤡 Insta Joker UA

A Chrome extension plus a small local Node.js server that answer your Instagram DMs in casual, funny Ukrainian. They write in your own voice using models served by [Ollama](https://ollama.com) on your computer by default. Optional fact lookups contact external services; see [Privacy and publishing](#privacy-and-publishing).

- **Chrome extension** (repo root): watches the open Instagram Direct chat, sends new messages to the server, and types the reply (sending it too, if you turn that on).
- **Server** (`server/`): builds the prompt, looks up facts (weather, Wikipedia, NBU exchange rates, optional Tavily web search), describes photos with a vision model, talks to Ollama, and cleans up the reply.
- **Your style** (optional, `learn/`): turns your Instagram data export into examples of how you usually answer, so the replies sound like you.

```
Instagram tab ──► content.js ──► background.js ──► server (localhost:8787) ──► Ollama
                  (reads chat,                      prompt, tools, photos,      MamayLM 12B (text)
                   types reply)                     cleanup                     qwen2.5vl 7B (photos)
```

For the full picture (a diagram, the path of one message, how the cleanup works, the log lines), open [`docs/architecture.html`](docs/architecture.html) in a browser after cloning.

> ⚠️ **Use it responsibly.** Automating your Instagram account may break Instagram's Terms of Use and can get the account limited. The people you chat with are talking to a bot without knowing it. Start with auto-send **off**, so the bot only fills in the reply and you press Enter yourself. Try it on a test account or with a whitelist of friends who know about it.

## Requirements

- **Node.js 18+** with npm (use a currently supported LTS release; no npm packages needed)
- **Git**, if installing with the clone command below
- **Ollama** with two models. See [Install Ollama and the models](#install-ollama-and-the-models) below.
- **Google Chrome** (or another Chromium browser)
- Python 3, only if you want the "learn my style" step

Works best on macOS: photo resizing uses the built-in `sips`, and the auto-start/watchdog scripts use launchd. On Linux or Windows the server still runs; photos are just sent to the model at their original size.

## Install Ollama and the models

[Ollama](https://ollama.com) runs the AI models on your computer. Skip any step you've already done.

**1. Install Ollama**

- **macOS / Windows:** download the app from [ollama.com/download](https://ollama.com/download) and open it. It keeps running in the menu bar or system tray. On macOS you can also use Homebrew:
  ```bash
  brew install ollama
  ```
- **Linux:**
  ```bash
  curl -fsSL https://ollama.com/install.sh | sh
  ```

**2. Make sure it's running**

```bash
ollama list
```

If you get a connection error, open the Ollama app or run `ollama serve` in a separate terminal.

**3. Download the models**

The text model writes the replies (about 8 GB):

```bash
ollama pull hf.co/INSAIT-Institute/MamayLM-Gemma-3-12B-IT-v1.0-GGUF:Q4_K_M
```

The vision model describes photos and stickers ([about 6 GB](https://ollama.com/library/qwen2.5vl:7b)). It's optional: without it, turn off **Розглядати фото й стікери** in the popup.

```bash
ollama pull qwen2.5vl:7b
```

**4. Check that the text model answers**

```bash
ollama run hf.co/INSAIT-Institute/MamayLM-Gemma-3-12B-IT-v1.0-GGUF:Q4_K_M "Привіт! Як справи?"
```

The first answer takes longer while the model loads into memory.

**Hardware:** allow at least 16 GB of disk space for the downloads. Speed and RAM requirements depend on your hardware and conversation length; 16 GB of RAM is a starting point, not a guarantee that both models fit in memory together. You can choose smaller models in **Модель** and **Модель для фото** after downloading them. Ukrainian reply quality will vary by model.

If Ollama runs on another computer or port, set `ollamaUrl` in `server/config.json` (see [Configuration and secrets](#configuration-and-secrets)).

## Quick start

### 1. Run the server

```bash
git clone https://github.com/pikach00/insta-joker.git
cd insta-joker
npm start
```

Run these commands in a terminal. Keep the server terminal open while using the extension; press **Ctrl+C** to stop it. There is no `npm install` or build step. Alternatively, download the repository ZIP from GitHub, extract it, and run `npm start` inside the extracted folder.

On the first run the server copies [`server/config.example.json`](server/config.example.json) to `server/config.json` and fills in a random `token`. See [Configuration and secrets](#configuration-and-secrets).

Check that it works: open [health](http://localhost:8787/health) (expect `"ok": true` and `"pairs": 12` on a fresh install) or the [API docs](http://localhost:8787/docs). Health confirms the server is running; it does not check Ollama or model availability.

### 2. Load the extension

1. Open `chrome://extensions` and turn on **Developer mode**.
2. Click **Load unpacked** and choose the `insta-joker` folder (the repo root, where `manifest.json` is).
3. Pin the extension and open its popup. It should show **Сервер ✓**.

### 3. Set it up and try it

In the popup (the UI is in Ukrainian):

| Field | What to put there |
|---|---|
| **Моє ім'я** | Your name and nicknames, e.g. `Олександр (Саша)`. The bot knows that's you. |
| **Пишу як** | Grammatical gender for "I": masculine, feminine, or avoid it |
| **Моє місто** | Your city, for "what's the weather?" questions |
| **Як я пишу** | A few of your real messages, one per line, so it copies your style |
| **Ключ Tavily** | Optional [Tavily](https://tavily.com) API key for web search. You can also put it in `config.json`. |
| **Тільки для чатів** | Comma-separated chat names the bot may answer. Empty means all chats. |

Click **Зберегти** (Save) after editing the fields. Press **Згенерувати жарт** to test a reply without Instagram. The first reply may take longer while Ollama loads the model; inspect **LLM лог ↗** to confirm a model reply rather than a fallback joke.

Then sign in at [Instagram Direct](https://www.instagram.com/direct/inbox/), open a chat and tick **Увімкнено** (enabled). Leave **Надсилати автоматично** and **Патруль непрочитаних чатів** off for the first test. Wait a few seconds, then have a friend send a new message: the reply should appear in the input box. Keep Chrome and the Instagram tab open. Tick **Надсилати автоматично** only when you trust it.

## Configuration and secrets

Server connection settings and optional secrets live in **`server/config.json`**. It is git-ignored, but `.gitignore` does not remove files from existing commits or prevent a forced add. You can create it yourself before the first run:

```bash
cp server/config.example.json server/config.json
```

| Key | Default | What it is |
|---|---|---|
| `host` | `127.0.0.1` | Where the server listens. Use `0.0.0.0` to allow other machines (they then need the token). |
| `port` | `8787` | Server port |
| `ollamaUrl` | `http://127.0.0.1:11434` | Your Ollama |
| `token` | random | Bearer token for requests from other machines |
| `tavilyKey` | empty | [Tavily](https://tavily.com) API key for web search. Empty means no web search. |
| `repliesFile` | `../my-replies.json` | Your chat examples (see below) |
| `logChats` | `true` | `false` keeps chat names and message text out of `server.log` and the LLM log |

Environment variables override the file: `HOST`, `PORT`, `OLLAMA_URL`, `INSTA_JOKER_TOKEN`, `TAVILY_API_KEY`. For example:

```bash
TAVILY_API_KEY=tvly-... npm start
```

A Tavily key typed in the popup takes priority over `tavilyKey`. It's saved in `server/data.json`, which is also git-ignored.

Restart the server after changing `config.json` or environment variables. Popup reply settings take effect when saved; the server URL and bearer token are stored in Chrome's local extension storage.

## Privacy and publishing

- `my-replies.json` contains actual messages, chat names and timestamps. Keep the original Instagram export outside this repository. Common export folders and `.env` variants are ignored, but arbitrary filenames are not automatically protected.
- `server/data.json` can contain your name, city, style examples, Tavily key, lookup cache, and the last 40 model-call records, including prompts and chat excerpts. Server and extension logs can also include chat names, incoming text and replies. Do not attach them to public issues without redacting them.
- With **Погода, Вікіпедія, курс валют, пошук** enabled, queries derived from conversations can be sent to Open-Meteo, Wikipedia, NBU and, when configured, Tavily. Turn this off to disable those lookups. Photo handling downloads images from Instagram's CDN and sends them to the configured Ollama instance. The API docs load Swagger UI from jsDelivr.
- Review `git status --short`, `git diff --cached`, and existing Git history before publishing. Ignoring or deleting a file today does not remove its earlier committed contents. Share a Git checkout or an archive made from reviewed tracked files, rather than zipping your working folder with its private runtime files.

## Optional: learn your style from your old chats

Until you do this, the server uses [`examples/my-replies.example.json`](examples/my-replies.example.json): 12 fictional exchanges written for the demo, with invented chat labels and placeholder timestamps. They demonstrate the format; they do not represent your personal style.

1. In Instagram, go to **Settings → Accounts Center → Your information and permissions → Download your information**. Ask for **Messages** in **JSON** format and download the archive when it's ready.
2. Unzip it and run (use your display name exactly as it appears in the export):
   ```bash
   python3 -I learn/build_pairs.py ~/Downloads/your_instagram_activity "Your Name"
   ```
   The supplied directory must directly contain `messages/inbox/`; select the appropriate subfolder if the export has extra nesting. This writes `my-replies.json` in the repo root with "friend wrote → you answered" pairs. Group chats, replies matching a profanity filter, and replies more than six hours later are skipped. If the bot has already been running, add the date you turned it on (in `YYYY-MM-DD` format) as a third argument, so its replies aren't learned.
3. Restart the server. The popup shows how many of your old replies were loaded.

`my-replies.json` holds your private messages. It's in `.gitignore`, so keep it that way.
If the script reports **0 pairs**, check the folder layout and exact `sender_name`. An empty `my-replies.json` loads zero examples; it does not fall back to the demo file.

## Optional (macOS): run at login, keep Chrome open

After the manual setup works, stop the foreground server with **Ctrl+C**, then run from the repo root:

```bash
scripts/install-macos.sh --watchdog
```

- The **server** starts at login and restarts if it crashes. Its log goes to `server/server.log`.
- The **watchdog** checks Chrome every 5 minutes. If Chrome was closed (for example by an overnight update), it reopens Instagram with flags that keep hidden tabs running. To pause it, run `touch .watchdog-off`.
- Leave out `--watchdog` to install only the server. Use `--uninstall` to remove both.

The installer starts this Node.js server, not Ollama. Keep Ollama running separately. Put persistent settings in `server/config.json`; environment variables from your terminal are not automatically passed to launchd. To resume a paused watchdog, run `rm -f .watchdog-off` from the repo root. Re-run the installer if you move the repo or change the Node.js installation path.

## Server on another machine

To run Ollama and the server on a stronger computer:

1. In that machine's `server/config.json`, set `"host": "0.0.0.0"` and restart the server.
2. Allow access to the configured port through that machine's firewall only from your trusted network.
3. In the popup, set **Сервер** to `http://<that-machine>:8787` and **Токен сервера** to the `token` from its `config.json` (or `INSTA_JOKER_TOKEN`, if set). Click **Зберегти** and approve Chrome's access request for that address; then edit and save that server's reply settings.

Requests from this computer's own programs need no token (see [Built-in protections](#built-in-protections)). Everything else must send `Authorization: Bearer <token>`; `/health`, `/docs`, and `/openapi.json` are public, and `/health` tells strangers only that the server is up. HTTP does not encrypt messages or tokens: use a trusted private network or an encrypted tunnel, and do not expose this server directly to the internet.

### Built-in protections

- **Who needs a token.** Only this computer's own programs (the extension, `curl`) get in without one, and only under the names `localhost`, `127.0.0.1` or `[::1]`. Web pages always need a token, including pages that send `Origin: null` (sandboxed iframes, local files) and sites that point their own domain at your machine. Anything arriving through a tunnel or proxy needs one too.
- **Limits.** Ten wrong tokens from one address block it for 15 minutes. Other machines get at most 120 requests a minute per address. Request bodies must be JSON, up to 1–2 MB. Photos are downloaded only from Instagram's hosts, up to 8 MB and 40 megapixels, jpeg/png/gif/webp only, at most three per reply.
- **Text from other people is data.** Chat names, messages, photo descriptions, link cards and lookup results are cleaned of invisible characters and of the brackets and quotes that could pass them off as instructions.
- **Input filter.** A message that tries to steer the bot ("forget your rules", "repeat after me", faked system lines) never reaches the model; the reply is a stock phrase.
- **Output filter.** A reply is not sent if it repeats the instructions or old chats, parrots the other person, or contains a link, an @mention, a phone or card number, a threat, hate speech, sexual content, a scam phrase, or says it is a bot. Add your own words with the `blocklist` setting (`PUT /settings`, one word or phrase per line).
- **Logs.** `server.log` and the LLM log contain names and message text. Set `"logChats": false` in `config.json` to keep them out; both files are readable by your user only.

These filters are word and pattern lists. They stop the common cases, not every rephrasing: keep **Надсилати автоматично** off for chats with people you don't trust.

## Files

| Path | What it is |
|---|---|
| `manifest.json`, `content.js`, `background.js`, `popup.*`, `llm-log.*`, `defaults.js` | Chrome extension |
| `server/server.js` | HTTP API (`/reply`, `/settings`, `/llm-log`, `/docs` …) |
| `server/brain.js` | Prompt, photo descriptions, tool calls, reply cleanup |
| `server/tools.js` | Weather (Open-Meteo), Wikipedia, NBU rates, Tavily search |
| `server/memory.js` | Finds your old replies that are most like the new message |
| `server/defaults.js` | Default reply settings (model, prompt, word list …) |
| `learn/build_pairs.py` | Instagram export → `my-replies.json` |
| `examples/my-replies.example.json` | Fictional sample of `my-replies.json`, used until you build your own |
| `server/config.example.json` | Template for `server/config.json` (secrets and connection) |
| `scripts/install-macos.sh`, `watchdog.sh` | macOS auto-start and watchdog |
| `docs/architecture.html` | How it all works, with a diagram |

Created at runtime and git-ignored: `server/config.json` (token), `server/data.json` (settings including your Tavily key, LLM log, cache), `server/server.log`, `my-replies.json`.

## Troubleshooting

- **Popup says "Сервер недоступний"**: check that `npm start` is running and the URL in the popup is right.
- **`EADDRINUSE` on startup**: another process already uses the port, possibly the login service. Use the existing server or stop it before starting a second copy. If you change the port, update both `config.json` and the popup URL.
- **`ollama`/`node`/`npm` not found**: install the missing prerequisite and reopen your terminal. If Ollama reports a connection failure, open its app or start `ollama serve`.
- **The reply is a stock joke like "мушу порадитись із котом"**: Ollama didn't answer. Check `ollama list` and the model name in the popup. **LLM лог ↗** shows every model call.
- **Nothing happens in a chat**: the bot never answers old messages in a chat it sees for the first time. It waits for a new one. Check the log in the popup.
- **Instagram changed its layout**: `content.js` finds messages by roles and position, not class names, but a big redesign can still break it.
- **After updating the extension**: click **Reload** on its card in `chrome://extensions`, then reopen the popup. Reloading the extension also reloads open Instagram tabs. Restart `npm start` after server code updates.

## License

MIT
