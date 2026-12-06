const backendOrigin = location.hostname.endsWith(".github.io")
  ? "https://smit-ai-vision.onrender.com"
  : location.origin;
let backendReachedAt;

function backendUrl(path) {
  return new URL(path, backendOrigin).href;
}

async function requestBackend(path, options, statusLabel) {
  if (backendOrigin !== location.origin &&
      (backendReachedAt === undefined || performance.now() - backendReachedAt > 12 * 60_000)) {
    const previousLabel = statusLabel.textContent;
    const connecting = setTimeout(() => { statusLabel.textContent = "Connecting"; }, 350);
    const {signal} = options;
    const deadline = performance.now() + 85_000;
    try {
      while (true) {
        signal.throwIfAborted();
        try {
          const probe = await fetch(backendUrl("/healthz"), {cache: "no-store",
            signal: AbortSignal.any([signal, AbortSignal.timeout(6000)])});
          if (probe.status === 204) break;
        } catch {
          signal.throwIfAborted();
        }
        if (performance.now() >= deadline) throw new Error("Sunucuya bağlanılamadı. Tekrar dene.");
        await new Promise(resolve => setTimeout(resolve, 1500));
      }
    } finally {
      clearTimeout(connecting);
      statusLabel.textContent = previousLabel;
    }
  }
  const response = await fetch(backendUrl(path), options);
  backendReachedAt = performance.now();
  return response;
}

const $ = (id) => document.getElementById(id);
const field = $("message");
const send = $("send");
const thread = $("thread");
const scroll = $("scroll");
const media = matchMedia("(max-width:700px)");
const key = "smit-chats-v1";
let chats = [];
try { chats = JSON.parse(localStorage.getItem(key) || "[]"); } catch {}
let current = null;
let controller = null;
let web = false;

function icon(name) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  const use = document.createElementNS(svg.namespaceURI, "use");
  svg.setAttribute("aria-hidden", "true");
  use.setAttribute("href", "./static/icons.svg#" + name);
  svg.append(use);
  return svg;
}

function make(tag, className, content) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (content) node.textContent = content;
  return node;
}

function notice(text = "") {
  $("notice").textContent = text;
  $("notice").hidden = !text;
}

function save() {
  try { localStorage.setItem(key, JSON.stringify(chats)); }
  catch { notice("Tarayıcı depolaması dolu. Bu sohbet sekme açıkken erişilebilir."); }
}

function bottom() { scroll.scrollTop = scroll.scrollHeight; }

function controls() {
  const label = controller ? "Yanıtı durdur" : "Gönder";
  send.replaceChildren(icon(controller ? "stop" : "arrow"));
  send.setAttribute("aria-label", label);
  send.title = label;
  send.disabled = !controller && !field.value.trim();
  $("web").setAttribute("aria-pressed", String(web || /^\/websearch(?:\s|$)/i.test(field.value.trim())));
}

function navigation() {
  $("heading").textContent = current?.title || "Yeni sohbet";
  const history = $("history");
  history.replaceChildren();
  if (!chats.length) history.append(make("p", "", "Henüz sohbet yok"));
  for (const chat of chats) {
    const row = make("div", "history-row" + (current === chat ? " current" : ""));
    const open = make("button", "open");
    open.title = chat.title;
    open.append(icon("chat"), make("span", "", chat.title));
    if (current === chat) open.setAttribute("aria-current", "true");
    open.onclick = () => select(chat);
    const remove = make("button", "icon");
    remove.title = "Sohbeti sil";
    remove.setAttribute("aria-label", chat.title + " sohbetini sil");
    remove.append(icon("trash"));
    remove.onclick = () => {
      if (controller || !confirm("Bu sohbet silinsin mi?")) return;
      chats = chats.filter((item) => item !== chat);
      if (current === chat) select(null);
      save();
      navigation();
    };
    row.append(open, remove);
    history.append(row);
  }
}

function renderText(node, content = "") {
  const parts = content.split(/^```[^\n]*\n|^```\s*$/m);
  node.replaceChildren();
  parts.forEach((part, index) => {
    if (index % 2) {
      const pre = make("pre");
      pre.append(make("code", "", part.trimEnd()));
      node.append(pre);
    } else {
      const inline = part.split(/(\*\*[^*\n]+\*\*|`[^`\n]+`)/g);
      for (const item of inline) {
        if (item.startsWith("**") && item.endsWith("**")) node.append(make("strong", "", item.slice(2, -2)));
        else if (item.startsWith("`") && item.endsWith("`")) node.append(make("code", "", item.slice(1, -1)));
        else node.append(document.createTextNode(item));
      }
    }
  });
}

function renderMessage(message) {
  const row = make("article", message.role);
  if (message.role === "user") {
    row.textContent = message.content;
    thread.append(row);
    return;
  }
  const byline = make("div", "byline");
  const mark = make("img", "smit-message-mark");
  mark.src = "./static/smit-mark.png";
  mark.alt = "";
  byline.append(mark, make("span", "", "Smit AI"));
  const content = make("div", "content");
  renderText(content, message.content);
  row.append(byline, content);
  if (message.sources?.length) {
    const sources = make("ol", "sources");
    sources.setAttribute("aria-label", "Web kaynakları");
    message.sources.forEach((source, index) => {
      if (!/^https?:\/\//i.test(source.url)) return;
      const link = make("a", "", "[" + (index + 1) + "] " + source.title);
      link.href = source.url;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      const item = make("li");
      item.append(link);
      sources.append(item);
    });
    row.append(sources);
  }
  if (message.imageId) renderGeneratedImage(row, message);
  if (message.content) {
    const copy = make("button", "message-copy");
    copy.append(icon("copy"), make("span", "", "Kopyala"));
    copy.onclick = async () => {
      try {
        await navigator.clipboard.writeText(message.content);
        copy.lastChild.textContent = "Kopyalandı";
      } catch { notice("Yanıt panoya kopyalanamadı."); }
    };
    row.append(copy);
  }
  thread.append(row);
  return content;
}

function render() {
  thread.replaceChildren();
  thread.hidden = !current?.messages.length;
  $("welcome").hidden = !thread.hidden;
  current?.messages.forEach(renderMessage);
  $("model").textContent = current?.model === "qwen/qwen3.8-27b" ? "Qwen 3.8 27B" : "GPT-OSS 120B";
  navigation();
  bottom();
}

function select(chat) {
  if (controller) return;
  current = chat;
  web = false;
  setImageMode(false);
  field.value = "";
  notice();
  document.body.classList.remove("mobile-open");
  $("menu").setAttribute("aria-expanded", String(!media.matches && !document.body.classList.contains("collapsed")));
  render();
  controls();
  field.focus();
}

function thinking() {
  const row = make("div", "thinking");
  row.setAttribute("role", "status");
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 32 32");
  svg.setAttribute("class", "thinking-mark");
  svg.setAttribute("aria-hidden", "true");
  for (let turn = 0; turn < 6; turn++) {
    const arm = document.createElementNS(svg.namespaceURI, "g");
    const stroke = document.createElementNS(svg.namespaceURI, "path");
    arm.setAttribute("transform", "rotate(" + (turn * 60) + " 16 16)");
    stroke.setAttribute("d", "M14.9 13.3C14.2 11.4 13.9 9.1 14.2 6.5C14.4 4.7 16 3.5 17.6 4.1C19.2 4.7 19.6 6.4 18.7 7.9C17.4 9.9 16.1 11.5 14.9 13.3Z");
    arm.append(stroke);
    svg.append(arm);
  }
  row.append(svg, make("span", "", "Thinking…"));
  thread.append(row);
  return row;
}

async function submit() {
  if (controller) { controller.abort(); return; }
  const value = field.value.trim();
  if (!value) return;
  if (imageMode || imageCommand.test(value)) {
    void generateImage(value.replace(imageCommand, "").trim());
    return;
  }
  if (/^\/websearch$/i.test(value)) {
    notice("Aramak istediğin konuyu /websearch komutunun yanına yaz.");
    field.focus();
    return;
  }
  notice();
  if (!current) {
    current = {title: value.replace(/^\/websearch\s+/i, "").slice(0, 62), messages: []};
    chats.unshift(current);
  }
  const chat = current;
  chat.messages.push({role: "user", content: value});
  save();
  field.value = "";
  field.style.height = "";
  controller = new AbortController();
  controls();
  render();
  const pending = thinking();
  const reply = {role: "assistant", content: "", sources: []};
  let live;
  let lineMarker;
  const emphasisTimes = [];
  const typingInterval = 30;
  let displayed = 0;
  const characters = [];
  const signal = controller.signal;
  let thinkingUntil = performance.now() + 3000;

  function reveal() {
    if (signal.aborted || displayed >= characters.length) return;
    if (!reducedMotion.matches && performance.now() < thinkingUntil) return;
    const follow = scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight < 80;
    if (!live) {
      const mark = pending.firstChild;
      pending.remove();
      live = renderMessage({role: "assistant", content: ""});
      if (!reducedMotion.matches) {
        lineMarker = make("div", "line-thinker");
        lineMarker.append(mark);
        live.parentElement.append(lineMarker);
      }
    }
    // Start with individual characters and gradually increase the pace for long replies.
    const step = reducedMotion.matches ? characters.length : 1 + Math.floor(displayed / 180);
    const end = Math.min(displayed + step, characters.length);
    reply.content += characters.slice(displayed, end).join("");
    displayed = end;
    renderText(live, reply.content);
    if (!reducedMotion.matches) {
      const now = performance.now();
      live.querySelectorAll("strong").forEach((emphasis, index) => {
        emphasisTimes[index] ??= now;
        const elapsed = now - emphasisTimes[index];
        if (elapsed < 240) {
          emphasis.classList.add("emphasis-sweep");
          emphasis.style.animationDelay = "-" + elapsed + "ms";
        }
      });
    }
    if (lineMarker) {
      const range = document.createRange();
      range.selectNodeContents(live);
      const line = Array.from(range.getClientRects()).at(-1);
      if (line) {
        const articleTop = live.parentElement.getBoundingClientRect().top;
        lineMarker.style.setProperty("--line-position", (line.top + line.height / 2 - articleTop) + "px");
      }
    }
    if (follow) bottom();
  }

  const timer = setInterval(reveal, typingInterval);
  let completed = false;
  let failed = false;
  bottom();
  try {
    const response = await requestBackend("/api/chat", {
      method: "POST", headers: {"Content-Type": "application/json"},
      body: JSON.stringify({
        messages: chat.messages.filter((message) => message.content && !message.imageTurn).slice(-31)
          .map(({role, content}) => ({role, content: content.slice(0, 24000)})),
        web
      }),
      signal: controller.signal
    }, pending.lastChild);
    if (!response.ok) {
      const error = await response.json().catch(() => ({}));
      throw new Error(error.error || "Mesaj gönderilemedi.");
    }
    const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
    let buffer = "";
    while (true) {
      const {done, value: chunk} = await reader.read();
      if (done) break;
      buffer += chunk;
      const lines = buffer.split("\n");
      buffer = lines.pop();
      for (const line of lines) {
        const event = JSON.parse(line);
        if (event.type === "status") {
          pending.lastChild.textContent = event.text;
          if (event.model) {
            thinkingUntil = Math.max(thinkingUntil, performance.now() + 450);
            $("model").textContent = event.model.startsWith("qwen/") ? "Qwen 3.8 27B" : "GPT-OSS 120B";
          }
        }
        if (event.type === "notice" || event.type === "error") notice(event.text);
        if (event.type === "error") failed = true;
        if (event.type === "sources") reply.sources = event.sources;
        if (event.type === "delta") characters.push(...event.text);
        if (event.type === "done") {
          chat.model = event.model;
          completed = true;
        }
      }
    }
    while (!signal.aborted && displayed < characters.length) {
      await new Promise((resolve) => setTimeout(resolve, typingInterval));
    }
    if (signal.aborted) notice("Yanıt durduruldu.");
    else if (!completed && !failed) notice("Yanıt bağlantısı kesildi.");
    if (completed && !signal.aborted && lineMarker && !reducedMotion.matches) {
      const mark = lineMarker.firstChild;
      const transform = getComputedStyle(mark).transform;
      const matrix = new DOMMatrixReadOnly(transform === "none" ? undefined : transform);
      const angle = Math.atan2(matrix.b, matrix.a) * 180 / Math.PI;
      const exit = mark.animate([
        {transform: "rotate(" + angle + "deg)", opacity: 1},
        {transform: "rotate(" + (angle - 220) + "deg)", opacity: 0}
      ], {duration: 290, easing: "ease-out", fill: "forwards"});
      lineMarker.classList.add("line-thinker-exit");
      const cancelExit = () => exit.cancel();
      signal.addEventListener("abort", cancelExit, {once: true});
      await exit.finished.catch(() => {});
      signal.removeEventListener("abort", cancelExit);
    }
  } catch (error) {
    notice(error.name === "AbortError" ? "Yanıt durduruldu." : error.message);
  } finally {
    clearInterval(timer);
    if (reply.content || reply.sources.length) chat.messages.push(reply);
    if (!reply.content && !reply.sources.length) {
      chat.messages.pop();
      if (!chat.messages.length) {
        chats = chats.filter((item) => item !== chat);
        current = null;
      }
      if (!field.value) field.value = value;
    }
    controller = null;
    save();
    render();
    controls();
  }
}

$("composer").onsubmit = (event) => { event.preventDefault(); submit(); };
field.oninput = () => {
  field.style.height = "auto";
  field.style.height = Math.min(field.scrollHeight, 168) + "px";
  controls();
};
field.onkeydown = (event) => {
  if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
    event.preventDefault();
    if (!controller) $("composer").requestSubmit();
  }
};
$("web").onclick = () => { setImageMode(false); web = !web; controls(); field.focus(); };
$("new").onclick = () => select(null);
function menuState() {
  $("menu").setAttribute("aria-expanded", String(media.matches ? document.body.classList.contains("mobile-open") : !document.body.classList.contains("collapsed")));
}
$("menu").onclick = () => {
  document.body.classList.toggle(media.matches ? "mobile-open" : "collapsed");
  menuState();
};
media.addEventListener("change", menuState);
document.addEventListener("keydown", (event) => {
  if (event.altKey && event.key.toLowerCase() === "n") { event.preventDefault(); select(null); }
  if (event.key === "Escape") { document.body.classList.remove("mobile-open"); menuState(); }
});
document.querySelectorAll("[data-example]").forEach((button) => {
  button.onclick = () => { field.value = button.dataset.example; controls(); field.focus(); };
});



const developerName = $("developer-name");
const developerToggle = $("kubic-toggle");
const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
let nextDeveloper = "Kuzey";
let typingTimer;

function typeDeveloper(target, deleting) {
  const current = developerName.textContent;
  if (deleting && current) {
    developerName.textContent = current.slice(0, -1);
    typingTimer = setTimeout(typeDeveloper, 40, target, true);
  } else if (current !== target) {
    developerName.textContent = target.slice(0, current.length + 1);
    typingTimer = setTimeout(typeDeveloper, 65, target);
  } else {
    developerName.classList.remove("typing");
  }
}

developerToggle.addEventListener("click", () => {
  const target = nextDeveloper;
  nextDeveloper = target === "Kuzey" ? "Kubic Systems" : "Kuzey";
  clearTimeout(typingTimer);
  developerToggle.setAttribute("aria-label", "Geliştirici adı: " + target + ". Değiştir");
  if (reducedMotion.matches) {
    developerName.textContent = target;
    developerName.classList.remove("typing");
    return;
  }
  developerName.classList.add("typing");
  typeDeveloper(target, true);
});

