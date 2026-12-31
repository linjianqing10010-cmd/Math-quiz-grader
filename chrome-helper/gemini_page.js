// Runs in a Gemini tab. Does nothing unless the helper opened the tab for a chat.
"use strict";
(() => {
  // Google changes this page now and then. What the helper looks for is all in this list.
  const LOOK = {
    editor: 'rich-textarea [contenteditable="true"], div[contenteditable="true"][role="textbox"], [data-lexical-editor="true"]',
    send: 'button[aria-label="Send message"], button.send-button, button[aria-label^="Send" i]:not([aria-label*="feedback" i])',
    stop: 'button[aria-label^="Stop" i], button.send-button.stop',
    answer: 'model-response, [data-test-id="model-response"]',
    code: "pre, code-block code, code",
    option: '[role="option"], [role="menuitem"], [role="menuitemradio"], mat-option, [role="listbox"] li, [role="listbox"] button, [role="menu"] button',
    dialog: '[role="dialog"], [role="alertdialog"], mat-dialog-container',
    alert: '[role="alert"], simple-snack-bar, mat-snack-bar-container',
    busy: '[role="progressbar"], mat-progress-spinner, mat-spinner',
  };
  const LIMIT = /\b(limit|quota|too many|try again (later|in)|unusual (traffic|activity)|not available)\b/i;
  const tell = message => chrome.runtime.sendMessage(message).catch(() => null);
  const wait = ms => new Promise(done => setTimeout(done, ms));
  const shown = e => e.getClientRects().length > 0 && getComputedStyle(e).visibility !== "hidden";
  class Problem extends Error { constructor(text, all = false) { super(text); this.all = all; } }

  function all(selector) {
    const found = [...document.querySelectorAll(selector)];
    if (found.length) return found;
    const deeper = root => [...root.querySelectorAll("*")].flatMap(e => {
      const inside = !(e instanceof HTMLElement) || e.id === "mqg-label" ? null : chrome.dom?.openOrClosedShadowRoot(e);
      return inside ? [...inside.querySelectorAll(selector), ...deeper(inside)] : [];
    });
    return deeper(document);
  }
  const one = selector => all(selector).filter(shown).at(-1);
  const sendButton = () => all(LOOK.send).filter(b => shown(b) && !/^stop/i.test(b.ariaLabel || "") && !b.classList.contains("stop")).at(-1);
  const enabled = b => Boolean(b) && !b.disabled && b.ariaDisabled !== "true";
  const clean = text => text.replace(/[\s\u200b\ufeff]+/g, " ").trim();

  const label = document.createElement("div");
  label.id = "mqg-label";
  label.style.cssText = "position:fixed;z-index:2147483647;left:50%;top:8px;transform:translateX(-50%);background:#1d5ea8;color:#fff;" +
    "font:600 14px system-ui;padding:7px 14px;border-radius:8px;box-shadow:0 2px 8px #0005;pointer-events:none;max-width:70vw";
  let chat = 0, last = "";
  function say(text) {
    if (!label.isConnected) document.documentElement.append(label);
    label.textContent = `Chat ${chat}: ${text}`;
    if (text !== last) tell({kind: "progress", text});
    last = text;
  }

  // Waits for something on the page. A question from Gemini or a covered window stops the clock, not the chat.
  async function until(check, seconds, doing) {
    let left = seconds * 5, held = 0;
    while (left > 0) {
      const found = check();
      if (found) return found;
      const dialog = one(LOOK.dialog);
      if (dialog || document.hidden) {
        if (++held > 15) say(dialog ? "Gemini is asking something in this tab. Answer it and the helper goes on" : "Keep the Gemini window open where you can see it");
        if (held > 3000) return null;
      } else {
        if (held > 15) say(doing);
        held = 0;
        left--;
      }
      await wait(200);
    }
    return null;
  }

  function account() {
    const labels = all('a[aria-label*="@"], button[aria-label*="@"], [aria-label^="Google Account" i]').map(e => e.ariaLabel || "");
    const data = [...document.scripts].map(s => s.textContent.match(/"oPEP7c":"([^"]+@[^"]+)"/)?.[1]).filter(Boolean);  // Google's own page data
    return [...labels, ...data].map(t => t.match(/[^\s()<>:,]+@[^\s()<>:,]+\.[a-z]{2,}/i)?.[0].toLowerCase()).find(Boolean);
  }

  function caret(editor) {
    editor.focus();
    const range = document.createRange();
    range.selectNodeContents(editor);
    range.collapse(false);
    const selection = getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
  }
  async function empty(editor) {
    if (!clean(editor.textContent)) return;
    editor.focus();
    getSelection().selectAllChildren(editor);
    await wait(150);
    document.execCommand("delete");
    await wait(150);
  }
  function parcel(files, text) {
    const data = new DataTransfer();
    files.forEach(f => data.items.add(f));
    if (text) data.setData("text/plain", text);
    return data;
  }
  const paste = (editor, files, text) => editor.dispatchEvent(
    new ClipboardEvent("paste", {bubbles: true, cancelable: true, composed: true, clipboardData: parcel(files, text)}));
  async function type(editor, text) {
    const wanted = clean(text).slice(-40), has = () => clean(editor.innerText).includes(wanted);
    caret(editor);
    await wait(100);
    if (text.length > 200) paste(editor, [], text);
    else document.execCommand("insertText", false, text);
    if (await until(has, 4)) return;
    caret(editor);
    document.execCommand("insertText", false, text);
    if (!await until(has, 4)) throw new Problem("The helper could not type in Gemini's box. Google may have changed the page.", true);
  }

  async function pickSkill(editor, name) {
    const wanted = clean(name).toLowerCase();
    for (const sign of ["/", "@"]) {
      const before = new Set(document.querySelectorAll("*"));
      caret(editor);
      await wait(100);
      document.execCommand("insertText", false, sign);
      await wait(700);
      document.execCommand("insertText", false, name);
      const found = await until(() => {
        const fits = e => shown(e) && !editor.contains(e) && !e.closest("nav, [role=navigation], side-navigation-v2, #mqg-label");
        const options = all(LOOK.option).filter(e => !before.has(e) && fits(e) && clean(e.innerText).toLowerCase().includes(wanted));
        return options.find(e => clean(e.innerText).toLowerCase() === wanted) || options[0];
      }, 5);
      if (found) {
        for (const kind of ["pointerdown", "mousedown", "pointerup", "mouseup"]) found.dispatchEvent(new MouseEvent(kind, {bubbles: true, cancelable: true, composed: true}));
        found.click();
        await wait(600);
        return true;
      }
      await empty(editor);
    }
    return false;
  }

  const pictures = () => new Set(all("img").filter(i => /^(blob:|data:image\/(jpe?g|png|webp)|https:\/\/[^/]*(googleusercontent|google)\.com\/)/.test(i.src) && shown(i)));
  function named(files) {
    const words = all("[aria-label], [title], [alt]").map(e => `${e.ariaLabel || ""} ${e.title || ""} ${e.alt || ""}`).join("\n") + "\n" + document.body.innerText;
    return files.filter(f => words.includes(f.name) || words.includes(f.name.replace(/\.jpg$/, ""))).length;
  }
  async function attach(editor, files) {
    const old = pictures();
    const there = () => named(files) || [...pictures()].filter(i => !old.has(i)).length;
    const box = sendButton();
    const moving = () => there() || one(LOOK.busy) || (enabled(box) !== enabled(sendButton()));
    say(`Adding ${files.length} pictures`);
    caret(editor);
    const ways = {
      paste: () => paste(editor, files),
      async drop() {
        for (const kind of ["dragenter", "dragover", "drop"]) {
          editor.dispatchEvent(new DragEvent(kind, {bubbles: true, cancelable: true, composed: true, dataTransfer: parcel(files)}));
          await wait(200);
        }
      },
      input() {
        const input = all('input[type="file"]').find(i => /image/.test(i.accept) && i.multiple) || all('input[type="file"][accept*="image"]')[0];
        if (!input) return;
        input.files = parcel(files).files;
        for (const kind of ["input", "change"]) input.dispatchEvent(new Event(kind, {bubbles: true}));
      },
    };
    const {way: worked} = await chrome.storage.local.get("way");  // What worked last time goes first
    for (const way of Object.keys(ways).sort((a, b) => (b === worked) - (a === worked))) {
      await ways[way]();
      if (await until(moving, 10, "Adding the pictures")) { await chrome.storage.local.set({way}); break; }
    }
    if (!await until(() => there() >= files.length, 40, "Adding the pictures")) {
      throw new Problem(`Only ${there()} of ${files.length} pictures could be seen in Gemini, so nothing was sent.`, true);
    }
    if (there() > files.length) throw new Problem("Gemini shows too many pictures, so nothing was sent.", true);
    let calm = 0;
    if (!await until(() => (calm = enabled(sendButton()) && !one(LOOK.busy) ? calm + 1 : 0) > 7, 120, "Uploading the pictures")) {
      throw new Problem("The pictures did not finish uploading, so nothing was sent.");
    }
  }

  function answerText(answer) {
    const texts = [...answer.querySelectorAll(LOOK.code)].filter(e => !e.parentElement.closest(LOOK.code)).map(e => e.innerText);
    const lines = t => (t.match(/^\s*(copy\s+c\d+|q\d+[a-z]?\s*\|)/gim) || []).length;
    const joined = texts.join("\n"), whole = answer.innerText;
    return lines(joined) && lines(joined) >= lines(whole) ? joined : whole;
  }
  async function answerAfter(count) {
    let text = "", same = 0;
    for (let second = 0; second < 600; second++) {
      await wait(1000);
      const warning = all(LOOK.alert).filter(shown).map(e => clean(e.innerText)).find(t => LIMIT.test(t));
      if (warning) throw new Problem(`Gemini says: ${warning.slice(0, 200)}`, true);
      if (document.hidden) continue;  // Gemini does not draw the reply until this tab is shown again
      const answers = all(LOOK.answer);
      const answer = answers.length > count ? answers.at(-1) : null;
      const now = answer ? answerText(answer) : "";
      same = now === text ? same + 1 : 0;
      text = now;
      if (!clean(text) || one(LOOK.stop)) { same = Math.min(same, 1); continue; }
      const settled = answer.dataset.turnStatus === "settled" || /\b(END|MORE)\W*$/.test(text);
      if (same >= (settled ? 3 : 10)) return text;
    }
    throw new Problem("Gemini did not finish in 10 minutes. Look at its tab.");
  }
  async function send(byHand) {
    const count = all(LOOK.answer).length, editor = one(LOOK.editor);
    const started = () => all(LOOK.answer).length > count || one(LOOK.stop) || (editor.isConnected && !clean(editor.innerText) && !enabled(sendButton()));
    if (byHand) {
      say("Ready. Check it and press Send yourself");
      tell({kind: "focus"});
      if (!await until(started, 1800)) throw new Problem("It was not sent.");
      await tell({kind: "sending"});
    } else {
      if (!await tell({kind: "sending"})) throw new Problem("The helper stopped before sending.");
      sendButton().click();
      if (!await until(started, 20)) throw new Problem("Gemini did not start after Send was pressed. Look at its tab.", true);
    }
    say("Waiting for Gemini");
    return count;
  }

  async function work(job) {
    chat = job.chat;
    say("Opening");
    const editor = await until(() => one(LOOK.editor), 45, "Opening");
    if (!editor) throw new Problem("Gemini's typing box did not show up. Check that you are signed in.", true);
    await until(account, 8, "Checking the account");
    if (!account() && all("a, button").some(e => shown(e) && /^sign in$/i.test(clean(e.ariaLabel || e.innerText)))) {
      throw new Problem("Gemini is not signed in. Sign in to your school account in that window, then run again.", true);
    }
    const open = account();
    if (open ? open !== job.account : !job.checked) {
      throw new Problem(open ? `Gemini is open as ${open}, not ${job.account}. Nothing was sent.`
        : "The helper could not see which Google account is open, so nothing was sent. Check it yourself, then tick the box for this in Helper settings.", true);
    }
    await empty(editor);
    const files = job.pictures.map(p => new File([Uint8Array.from(atob(p.data), c => c.charCodeAt(0))], p.name, {type: "image/jpeg"}));
    let words = "Read";
    if (job.start === "skill") {
      say(`Picking the skill ${job.skill}`);
      if (!await pickSkill(editor, job.skill)) { say("The skill was not found, so the full instructions are used"); words = `${job.instructions.trim()}\n\nRead`; }
    } else if (job.start === "text") words = `${job.instructions.trim()}\n\nRead`;
    await type(editor, words === "Read" ? " Read" : words);
    await attach(editor, files);
    let count = await send(!job.send);
    for (let part = 0; part < 4; part++) {
      const text = await answerAfter(count);
      const more = /\bMORE\W*$/.test(text) && part < 3;
      if (!/^\s*copy\s+c\d+/im.test(text) && LIMIT.test(text)) throw new Problem(`Gemini says: ${clean(text).slice(0, 200)}`, true);
      say("Saving the reply");
      let saved = null;
      for (let tries = 0; !saved && tries < 120; tries++) {
        saved = await tell({kind: "reply", text, more});
        if (!saved) await wait(5000);
      }
      if (!saved?.ok || saved.done || !more) { say(saved?.done ? "Saved" : saved?.text || "Not saved"); return; }
      await type(one(LOOK.editor), "continue");
      await until(() => enabled(sendButton()), 10);
      count = await send(false);
    }
  }

  tell({kind: "ready"}).then(job => job && work(job).catch(error => {
    const text = error instanceof Problem ? error.message : `The helper had a problem (${error.message}).`;
    say(text);
    tell({kind: "stuck", text, all: Boolean(error.all)});
  }));
})();
