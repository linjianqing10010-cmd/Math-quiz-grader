// Holds the app's Python worker, shows its pages in a frame, and passes requests from the service worker to it.
const $ = id => document.getElementById(id);
const base = new URL("./", location.href);
const cover = (title, message, {bar = null, detail = ""} = {}) => {
  $("cover").hidden = false;
  $("title").textContent = title;
  $("message").textContent = message;
  $("detail").textContent = detail;
  $("bar").hidden = bar === false;
  if (typeof bar === "number") $("bar").value = bar; else $("bar").removeAttribute("value");
};
const stop = (title, message) => { cover(title, message, {bar: false}); throw new Error(title); };

let worker, busy = null, nextId = 1, started = false;
const waiting = new Map();

const text = (status, body, type = "text/html; charset=utf-8") =>
  ({status, headers: {"content-type": type, "cache-control": "no-store"}, body: new TextEncoder().encode(body).buffer});

navigator.serviceWorker?.addEventListener("message", event => {
  const {request} = event.data || {}, port = event.ports[0];
  if (!request || !port || !started) return;
  if (busy) {
    port.postMessage(request.method === "GET" && request.navigate
      ? text(200, "<!doctype html><title>Working</title>")
      : text(503, JSON.stringify({problems: ["The app is still reading a scan. Wait until it is done."]}), "application/json"));
    return;
  }
  const id = nextId++;
  waiting.set(id, port);
  worker.postMessage({type: "request", id, request}, request.body ? [request.body] : []);
});

function fromWorker({data}) {
  if (data.type === "reply") {
    waiting.get(data.id)?.postMessage(data.reply, data.reply.body ? [data.reply.body] : []);
    waiting.delete(data.id);
  } else if (data.type === "loading") {
    cover("Math Quiz Grader", $("message").textContent, {bar: data.share, detail: data.text});
  } else if (data.type === "ready") {
    started = true;
    $("app").hidden = false;
    $("app").src = new URL("app/", base).href;
    $("app").addEventListener("load", () => { if (!busy) $("cover").hidden = true; });
  } else if (data.type === "job") {
    busy = data.path;
    cover("Splitting the scan into papers", "Keep this tab open. You can use other tabs while you wait.");
  } else if (data.type === "progress") {
    cover("Splitting the scan into papers", "Keep this tab open. You can use other tabs while you wait.",
      {bar: data.share, detail: data.text});
  } else if (data.type === "done") {
    const path = busy;
    busy = null;
    $("app").src = new URL("app" + path, base).href;
  } else if (data.type === "storage") {
    alertBar(data.text);
  } else if (data.type === "failed") {
    started = false;
    cover("The app stopped", "Load this page again. Work saved before this is still here.", {bar: false, detail: data.text});
  }
}
function alertBar(message) {
  busy = null;
  started = false;
  cover("This change was not saved", message, {bar: false});
}
addEventListener("beforeunload", event => { if (busy) event.preventDefault(); });

async function serviceWorker() {
  if (!("serviceWorker" in navigator)) stop("This browser cannot run the app", "Use Chrome or Edge, and not a private window.");
  try {
    await navigator.serviceWorker.register("sw.js", {updateViaCache: "none"});
  } catch (error) {
    stop("This browser blocked the app", "Use Chrome or Edge, and not a private window. A school setting may also block it.");
  }
  await navigator.serviceWorker.ready;
  if (!navigator.serviceWorker.controller) {
    await Promise.race([
      new Promise(done => navigator.serviceWorker.addEventListener("controllerchange", done, {once: true})),
      new Promise(done => setTimeout(done, 3000)),
    ]);
  }
}

async function main() {
  if (top !== self) return;
  // Two open copies would overwrite each other's work.
  const mine = await new Promise(done => {
    navigator.locks.request("math-quiz-grader:" + base.pathname, {ifAvailable: true}, lock => {
      done(!!lock);
      return lock ? new Promise(() => {}) : undefined;
    });
  });
  if (!mine) stop("The app is open in another tab", "Use that tab, or close it and load this page again.");
  await serviceWorker();
  navigator.storage?.persist?.();
  worker = new Worker("worker.js?442118257b2e", {type: "module"});
  worker.onmessage = fromWorker;
  worker.onerror = event => fromWorker({data: {type: "failed", text: event.message || "The app could not start."}});
  worker.postMessage({type: "start", root: new URL("app", base).pathname});
}
main().catch(error => { if ($("bar").hidden !== true) cover("The app could not start", String(error.message || error), {bar: false}); });
