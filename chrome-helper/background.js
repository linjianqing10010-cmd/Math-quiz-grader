// Opens the Gemini tabs, keeps count, and passes messages between the grading app and Gemini.
"use strict";
const START_GAP = 4000, LOOK = 5000;  // Milliseconds between two new chats, and on each tab while waiting
let run = null;
const loaded = chrome.storage.session.get("run").then(kept => { run = kept.run || null; });
const wait = ms => new Promise(done => setTimeout(done, ms));

// One change at a time, so two tabs finishing together cannot overwrite each other
let line = loaded;
const inTurn = work => { const mine = line.then(work); line = mine.catch(e => console.error(e)); return mine; };

const jobs = () => Object.entries(run?.jobs || {}).map(([chat, job]) => ({chat: Number(chat), ...job}));
const going = () => jobs().filter(j => j.phase === "starting" || j.phase === "sent");
const running = () => Boolean(run && (run.queue.length || going().length));
const jobOf = tab => { const found = jobs().find(j => j.tab === tab); return found && run.jobs[found.chat]; };
const state = () => ({
  running: running(), say: run?.say || "",
  chats: Object.fromEntries(jobs().map(j => [j.chat, {text: j.text, stuck: j.phase === "stuck"}])),
});
async function changed() {
  if (run && !running()) {
    const stuck = jobs().filter(j => j.phase === "stuck").length, done = jobs().filter(j => j.phase === "done").length;
    run.say = `${run.why ? run.why + " " : ""}${done} ${done === 1 ? "chat" : "chats"} finished${stuck ? `. ${stuck} ${stuck === 1 ? "needs" : "need"} you, and the Gemini tab is still open` : ""}.`;
  }
  await chrome.storage.session.set({run});
  if (run) chrome.tabs.sendMessage(run.app, {kind: "state", state: state()}).catch(() => {});
}
function stop(why) {
  run.queue = [];
  run.why = why;
  run.say = why;
}
async function stuck(job, text, all) {
  job.phase = "stuck";
  job.text = text;
  run.failed += 1;
  if (all) stop(text);
  else if (run.failed >= 2 && run.queue.length) stop("Two chats in a row had a problem, so no new ones were started.");
  await changed();
}

let ticking = false;
async function tick() {  // Starts chats, and shows each waiting tab in turn, because Gemini does not draw in a hidden one
  if (ticking) return;
  ticking = true;
  try {
    let turn = 0;
    while (await inTurn(async () => {
      if (!running()) return false;
      const starting = going().find(j => j.phase === "starting");
      if (!starting && run.queue.length && going().length < run.atOnce && Date.now() - run.last >= START_GAP) await open();
      else {
        const next = starting || going()[turn++ % going().length];
        if (next) await chrome.tabs.update(next.tab, {active: true}).catch(() => {});
      }
      return true;
    })) await wait(run.queue.length && going().length < run.atOnce ? 1000 : LOOK);
  } finally { ticking = false; }
}
async function open() {
  const chat = run.queue.shift();
  run.last = Date.now();
  let tab;
  try { tab = run.window && await chrome.tabs.create({windowId: run.window, url: run.page, active: true}); } catch { /* the window was closed */ }
  if (!tab) {
    const made = await chrome.windows.create({url: run.page, focused: true, width: 1100, height: 900});
    run.window = made.id;
    tab = made.tabs[0];
  }
  run.jobs[chat] = {tab: tab.id, phase: "starting", text: "Opening Gemini", given: 0};
  await changed();
}

const fromApp = {
  async hello(message, tab) {
    if (run?.class === message.class) { run.app = tab; await chrome.storage.session.set({run}); return state(); }
    return running() ? {running: true, chats: {}, say: "The helper is busy with another class."} : null;
  },
  async run(message, tab) {
    if (running()) return;
    if (!/^https:\/\/gemini\.google\.com\//.test(message.page)) return;
    const window = run?.window;
    run = {class: message.class, app: tab, page: message.page, atOnce: message.atOnce || 1, queue: message.chats, jobs: {},
      failed: 0, last: 0, why: "", say: "Starting", window: null};
    if (window && await chrome.windows.get(window).catch(() => null)) run.window = window;
    run.say = "Running. You can watch it in the Gemini window.";
    await changed();
    chrome.alarms.create("tick", {periodInMinutes: 0.5});
  },
  async stop() {
    if (run) { stop("Stopped. Chats that were already sent will still be saved."); await changed(); }
  },
};
const fromGemini = {
  async ready(message, job, chat) {
    if (job.phase === "sent") { await stuck(job, "This tab was loaded again after sending. Copy its reply yourself."); return null; }
    if (job.phase !== "starting" || ++job.given > 4) return null;
    const work = await chrome.tabs.sendMessage(run.app, {kind: "job", chat, class: run.class}).catch(() => null);
    if (!work) { await stuck(job, "The app did not give the pictures. Keep its page open and try again.", true); return null; }
    return {...work, chat};
  },
  async progress(message, job) { job.text = message.text; await changed(); },
  async focus() { await chrome.windows.update(run.window, {focused: true}).catch(() => {}); },
  async sending(message, job) { job.phase = "sent"; job.text = "Waiting for Gemini"; await changed(); return true; },
  async reply(message, job, chat) {
    const saved = await chrome.tabs.sendMessage(run.app, {kind: "save", chat, class: run.class, text: message.text}).catch(() => null);
    if (!saved) { job.text = "Open the class page in the app again, so this reply can be saved"; await changed(); return null; }
    if (saved.ok && saved.done) {
      job.phase = "done";
      job.text = "Done";
      run.failed = 0;
      await changed();
      chrome.tabs.remove(job.tab).catch(() => {});
    } else if (!saved.ok || !message.more) await stuck(job, saved.text || "Some questions are missing from this reply.");
    return saved;
  },
  async stuck(message, job) { await stuck(job, message.text, message.all); },
};

chrome.runtime.onMessage.addListener((message, sender, answer) => {
  if (sender.id !== chrome.runtime.id || !sender.tab) return false;
  const app = /^http:\/\/127\.0\.0\.1:\d+\//.test(sender.url || "");
  inTurn(async () => {
    if (app) return fromApp[message.kind]?.(message, sender.tab.id);
    const job = jobOf(sender.tab.id);
    if (!job) return null;
    return fromGemini[message.kind]?.(message, job, jobs().find(j => j.tab === sender.tab.id).chat);
  }).then(result => { answer(result ?? null); tick(); }, () => answer(null));
  return true;
});
chrome.tabs.onRemoved.addListener(tab => inTurn(async () => {
  const job = jobOf(tab);
  if (job && (job.phase === "starting" || job.phase === "sent")) { await stuck(job, "Its tab was closed"); tick(); }
}));
chrome.alarms.onAlarm.addListener(() => loaded.then(() => { if (running()) tick(); else chrome.alarms.clear("tick"); }));
