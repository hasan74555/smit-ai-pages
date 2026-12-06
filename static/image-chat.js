const imageCommand = /^\/(?:gorsel|görsel)(?:\s+|$)/i;
let imageMode = false;
const imagesToReveal = new Set();

function setImageMode(active) {
  imageMode = active;
  if (active) web = false;
  $("image-mode").setAttribute("aria-pressed", String(active));
  $("image-hint").hidden = !active;
  field.placeholder = active ? "Oluşturmak istediğin görseli tarif et…" : "Smit’e bir mesaj yaz…";
}

function renderGeneratedImage(row, message) {
  const picture = make("img", "generated-image");
  picture.alt = message.imageAlt;
  const frame = make("div", "image-frame");
  frame.append(picture);
  if (imagesToReveal.delete(message.imageId) && !reducedMotion.matches) {
    const pencil = make("span", "image-pencil");
    pencil.append(icon("pen"));
    frame.append(pencil);
    frame.classList.add("image-awaiting");
    picture.addEventListener("load", () => {
      frame.classList.replace("image-awaiting", "image-reveal");
      picture.addEventListener("animationend", () => {
        frame.classList.remove("image-reveal");
        pencil.remove();
      }, {once: true});
      bottom();
    }, {once: true});
  }
  const download = make("a", "image-download", "Görseli indir");
  download.hidden = true;
  const unavailable = () => {
    frame.replaceWith(make("p", "", "Görsel artık erişilebilir değil."));
    download.hidden = true;
  };
  picture.addEventListener("error", unavailable, {once: true});
  const show = (url) => {
    if (!url) { unavailable(); return; }
    picture.src = url;
    download.href = url;
    download.download = "smit-ai-gorsel";
    download.hidden = false;
    if (new URL(url).origin === backendOrigin && backendOrigin !== location.origin) {
      download.onclick = async (event) => {
        event.preventDefault();
        try {
          const response = await fetch(url);
          if (!response.ok) throw new Error();
          const localUrl = URL.createObjectURL(await response.blob());
          const link = make("a");
          link.href = localUrl;
          link.download = "smit-ai-gorsel.jpg";
          link.click();
          setTimeout(() => URL.revokeObjectURL(localUrl), 1000);
        } catch {
          notice("Görsel indirilemedi. Tekrar dene.");
        }
      };
    }
  };
  row.append(frame, download);
  if (message.imageUrl) { show(backendUrl(message.imageUrl)); return; }
  if (!window.caches) { unavailable(); return; }
  caches.open("smit-generated-images").then(cache => cache.match("/generated/" + message.imageId))
    .then(async saved => {
      if (!saved) { unavailable(); return; }
      const url = URL.createObjectURL(await saved.blob());
      show(url);
    }).catch(unavailable);
}

async function generateImage(prompt) {
  if (!prompt) { notice("Oluşturmak istediğin görseli tarif et."); return; }
  setImageMode(true);
  controls();
  notice();
  const task = new AbortController();
  controller = task;
  if (!current) {
    current = {title: prompt.slice(0, 62), messages: []};
    chats.unshift(current);
  }
  const chat = current;
  chat.messages.push({role: "user", content: prompt, imageTurn: true});
  field.value = "";
  field.style.height = "";
  controls();
  render();
  const pending = thinking();
  pending.lastChild.textContent = "Görsel oluşturuluyor…";
  bottom();

  try {
    const response = await requestBackend("/api/images", {
      method: "POST",
      headers: {"Content-Type": "application/json"},
      body: JSON.stringify({prompt}),
      signal: task.signal
    }, pending.lastChild);
    const result = await response.json().catch(() => ({}));
    if (!response.ok || !result.imageId || !result.imageUrl) throw new Error(result.error || "Görsel oluşturulamadı.");
    imagesToReveal.add(result.imageId);
    chat.messages.push({role: "assistant", imageId: result.imageId,
      imageUrl: result.imageUrl, imageAlt: prompt, imageTurn: true});
  } catch (error) {
    notice(error.name === "AbortError" ? "Görsel bekleme işlemi durduruldu." : error.message);
    if (!field.value) field.value = prompt;
  } finally {
    controller = null;
    save();
    render();
    controls();
  }
}

$("image-mode").onclick = () => {
  setImageMode(!imageMode);
  controls();
  field.focus();
};

render();
controls();
menuState();
