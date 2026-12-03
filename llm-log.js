const el = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
};

function render(llmLog = []) {
  const list = document.getElementById("list");
  list.replaceChildren();
  document.getElementById("count").textContent = llmLog.length + " викликів (останні зверху)";
  for (const x of llmLog) {
    const d = el("details");
    const sum = el("summary");
    const time = new Date(x.at).toLocaleTimeString();
    const tok = x.tokens ? " · " + (x.tokens.in ?? "?") + "→" + (x.tokens.out ?? "?") + " токенів" : "";
    sum.append(el("span", "meta", time + " · " + x.kind + " · " + x.model + " · " + (x.ms / 1000).toFixed(1) + " с" + tok + "  "));
    const answer = x.error ? "Помилка: " + x.error
      : x.toolCalls?.length ? "→ виклик " + x.toolCalls.map((c) => c.name + " " + JSON.stringify(c.arguments)).join(", ")
      : x.output;
    sum.append(el("span", x.error ? "err" : "", answer));
    d.append(sum);
    if (x.tools?.length) d.append(el("div", "meta", "Інструменти: " + x.tools.join(", ")));
    for (const m of x.messages || []) {
      const box = el("div", "msg " + m.role);
      box.append(el("div", "role", m.role + (m.tool_name ? " · " + m.tool_name : "")));
      const body = m.content || (m.tool_calls ? "→ " + m.tool_calls.map((c) => c.function.name + " " + JSON.stringify(c.function.arguments)).join(", ") : "");
      box.append(document.createTextNode(body));
      d.append(box);
    }
    d.append(el("div", x.error ? "out err" : "out", "Відповідь моделі: " + answer));
    list.append(d);
  }
}

// The log lives on the Insta Joker server now.
const server = async (method, path) => callServer({ ...DEFAULTS, ...(await chrome.storage.local.get(Object.keys(DEFAULTS))) }, method, path);
const load = () => server("GET", "/llm-log").then(render)
  .catch((e) => { document.getElementById("count").textContent = "Сервер недоступний: " + e.message; });
document.getElementById("refresh").onclick = load;
document.getElementById("clear").onclick = () => server("DELETE", "/llm-log").then(load);
load();
