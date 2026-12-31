// Runs the app's Python code and keeps its files in this browser's storage. Requests are handled one at a time.
import {loadPyodide} from "./pyodide/pyodide.mjs";

const BUILD = "442118257b2e", PACKAGES = ["numpy-2.4.6-cp314-cp314-pyemscripten_2026_0_wasm32.whl", "pillow-12.2.0-cp314-cp314-pyemscripten_2026_0_wasm32.whl", "pydantic-2.12.5-py3-none-any.whl", "pydantic_core-2.41.5-cp314-cp314-pyemscripten_2026_0_wasm32.whl", "sympy-1.14.0-py3-none-any.whl", "mpmath-1.4.1-py3-none-any.whl", "jinja2-3.1.6-py3-none-any.whl", "markupsafe-3.0.3-cp314-cp314-pyemscripten_2026_0_wasm32.whl", "fastapi-0.136.1-py3-none-any.whl", "starlette-1.0.0-py3-none-any.whl", "anyio-4.13.0-py3-none-any.whl", "sniffio-1.3.1-py3-none-any.whl", "idna-3.11-py3-none-any.whl", "pyyaml-6.0.3-cp314-cp314-pyemscripten_2026_0_wasm32.whl", "typing_extensions-4.15.0-py3-none-any.whl", "annotated_types-0.7.0-py3-none-any.whl", "typing_inspection-0.4.2-py3-none-any.whl", "annotated_doc-0.0.4-py3-none-any.whl", "et_xmlfile-2.0.0-py3-none-any.whl", "openpyxl-3.1.5-py2.py3-none-any.whl", "pypdfium2-5.16.1-py3-none-pyemscripten_2026_0_wasm32.whl", "python_multipart-0.0.37-py3-none-any.whl"];
const BIG = /\.(png|pdf)$/;
let host, py, db, queue = Promise.resolve(), root = "";

// Storage ---------------------------------------------------------------
const finished = tx => new Promise((done, fail) => {
  tx.oncomplete = () => done();
  tx.onerror = tx.onabort = () => fail(tx.error || new Error("Storage failed."));
});
const answer = r => new Promise((done, fail) => { r.onsuccess = () => done(r.result); r.onerror = () => fail(r.error); });
async function openStorage() {
  const request = indexedDB.open("math-quiz-grader:" + root, 1);
  request.onupgradeneeded = () => { request.result.createObjectStore("files"); request.result.createObjectStore("sizes"); };
  db = await answer(request);
}
async function save(changed, gone) {
  if (!changed.length && !gone.length) return;
  const tx = db.transaction(["files", "sizes"], "readwrite", {durability: "strict"});
  const files = tx.objectStore("files"), sizes = tx.objectStore("sizes"), done = finished(tx);
  for (const name of changed) {
    const data = py.FS.readFile("/data/" + name);
    files.put(data, name);
    sizes.put(data.length, name);
  }
  for (const name of gone) { files.delete(name); sizes.delete(name); }
  await done;  // All of a request's changes are saved, or none
}
async function load(names) {
  for (const name of names) {
    const data = await answer(db.transaction("files").objectStore("files").get(name));
    if (!data) throw new Error("A saved picture is missing from this browser.");
    const path = "/data/" + name;
    py.FS.mkdirTree(path.slice(0, path.lastIndexOf("/")));
    py.FS.writeFile(path, data);
  }
  if (names.length) host.loaded();
}
const list = proxy => { const found = proxy.toJs(); proxy.destroy(); return found; };
async function flush() {
  const [changed, gone] = list(host.changes());
  await save(changed, gone);
}

// Requests ---------------------------------------------------------------
const store = job => (queue = queue.then(job).catch(fail));
function fail(error) {
  console.error(error);
  const full = error?.name === "QuotaExceededError";
  postMessage({type: full ? "storage" : "failed", text: full
    ? "This browser is out of space for this page. Load the page again, save a backup of an old class, and delete that class here."
    : String(error?.message || error).trim().split("\n").pop().slice(0, 300)});
  queue = new Promise(() => {});  // Memory and storage may differ now, so nothing more is handled
}
async function handle({id, request}) {
  await load(list(host.need(request.path)));
  const proxy = await host.handle(request.method, request.path, request.query, request.headers, new Uint8Array(request.body || 0));
  const [status, headers, content] = proxy.toJs({dict_converter: Object.fromEntries});
  proxy.destroy();
  await flush();
  const own = content.byteLength === content.buffer.byteLength ? content : content.slice();
  postMessage({type: "reply", id, reply: {status, headers, body: own.buffer}}, [own.buffer]);
  const job = host.next_job();
  if (job) store(() => split(list(job)));
}
async function split([classId, testId]) {
  postMessage({type: "job", path: `/classes/${classId}/names`});
  await load(list(host.for_job(classId, testId)));
  await new Promise(done => setTimeout(done, 50));
  host.run_job();
  await flush();
  postMessage({type: "done"});
}

// Start -------------------------------------------------------------------
async function start(message) {
  root = message.root;
  const step = (share, text) => postMessage({type: "loading", share, text});
  step(0.05, "Loading Python");
  const at = new URL("./pyodide/", import.meta.url).href;
  const need = async (reply, name) => {
    if (!reply.ok) throw new Error(`${name} is missing from the website (${reply.status}). Check that every file was uploaded.`);
    return reply.arrayBuffer();
  };
  py = await loadPyodide({indexURL: at, env: {HOME: "/home/app"}});
  py.FS.mkdirTree("/app"); py.FS.mkdirTree("/data");
  step(0.3, "Loading the math and picture tools");
  await py.loadPackage(PACKAGES.map(name => new URL("./packages/" + name, import.meta.url).href), {
    messageCallback: () => {}, errorCallback: text => { throw new Error(text); },
  });
  step(0.75, "Loading the grader");
  py.unpackArchive(await need(await fetch(new URL("app.zip?" + BUILD, import.meta.url)), "app.zip"), "zip", {extractDir: "/app"});
  await openStorage();
  const tx = db.transaction("sizes").objectStore("sizes");
  const [names, sizes] = await Promise.all([answer(tx.getAllKeys()), answer(tx.getAll())]);
  const away = {};
  names.forEach((name, i) => { if (BIG.test(name)) away[name] = sizes[i]; });
  const make = py.runPython(`
import sys
sys.path[:0] = ["/app/web", "/app"]
import web_host
def make(root, report):
    return web_host.Host(root, lambda now, total: report(now, total))
make`);
  let total = 0, calls = 0;
  host = make(root, (now, pages) => {
    if (pages !== total) { total = pages; calls = 0; }
    calls += 1;
    const share = Math.min(1, calls / (2 * pages));  // Each page is opened twice: to match it, then to cut it
    postMessage({type: "progress", share, text: calls <= pages ? `Matching page ${now} of ${pages}` : `Cutting out questions, page ${now} of ${pages}`});
  });
  await load(names.filter(n => !BIG.test(n)));
  host.loaded();
  host.set_away(away);
  postMessage({type: "ready"});
}

onmessage = ({data}) => {
  if (data.type === "start") store(() => start(data));
  if (data.type === "request") store(() => handle(data));
};
