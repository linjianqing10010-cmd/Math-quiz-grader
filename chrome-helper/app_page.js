// Runs in the grading app's own page. Gets pictures from the app and gives it Gemini's replies.
"use strict";
(() => {
  const box = document.querySelector("#helper");
  if (!box) return;
  const base = `/classes/${box.dataset.class}`;
  const page = data => window.postMessage({from: "mqg-helper", ...data}, location.origin);
  const worker = data => chrome.runtime.sendMessage({...data, class: box.dataset.class}).catch(() => null);

  async function save({chat, text}) {
    const reply = await fetch(`${base}/paste`, {
      method: "POST", headers: {"Content-Type": "application/json"}, body: JSON.stringify({text, chat}),
    });
    const body = await reply.json();
    page({kind: "saved"});
    if (!reply.ok) return {ok: false, text: (body.problems || ["The app could not save this reply."]).join(" ")};
    return {ok: true, done: body.chat_done, text: [...body.saved, ...body.notes].join(". ")};
  }
  async function job({chat}) {
    const reply = await fetch(`${base}/chats/${chat}/job`);
    return reply.ok ? reply.json() : null;
  }

  chrome.runtime.onMessage.addListener((message, sender, answer) => {
    if (message.kind === "state") { page(message); return false; }
    const work = {save, job}[message.kind];
    if (!work || message.class !== box.dataset.class) return false;
    work(message).then(answer, () => answer(null));
    return true;
  });
  addEventListener("message", e => {
    if (e.source !== window || e.origin !== location.origin || e.data?.to !== "mqg-helper") return;
    if (e.data.kind === "hello") hello();
    if (e.data.kind === "stop") worker({kind: "stop"});
    if (e.data.kind === "run") worker({kind: "run", chats: e.data.chats, page: box.dataset.page, atOnce: Number(box.dataset.atOnce)});
  });
  const hello = async () => { page({kind: "here"}); const state = await worker({kind: "hello"}); if (state) page({kind: "state", state}); };
  hello();
})();
