// Sends every address under app/ to the open page, where the app runs. Nothing under app/ ever goes to a server.
const BUILD = "442118257b2e";
const scope = new URL(self.registration.scope);
const appPath = scope.pathname + "app/";

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", event => event.waitUntil((async () => {
  for (const name of await caches.keys()) {
    if (name.startsWith("math-quiz-grader:" + scope.pathname + ":") && !name.endsWith(BUILD)) await caches.delete(name);
  }
  await self.clients.claim();
})()));

self.addEventListener("fetch", event => {
  const url = new URL(event.request.url);
  if (url.origin !== scope.origin || !url.pathname.startsWith(scope.pathname)) return;
  if (url.pathname.startsWith(appPath)) event.respondWith(ask(event.request, url));
  else if (event.request.method === "GET" && (url.search === "?" + BUILD || /^(pyodide|packages)\//.test(url.pathname.slice(scope.pathname.length)))) event.respondWith(kept(event.request));
});

async function kept(request) {
  const cache = await caches.open("math-quiz-grader:" + scope.pathname + ":" + BUILD);
  const found = await cache.match(request);
  if (found) return found;
  const reply = await fetch(request);
  if (reply.ok) await cache.put(request, reply.clone());
  return reply;
}

const plain = (status, body) => new Response(body, {status, headers: {"Content-Type": "text/plain; charset=utf-8"}});

async function ask(request, url) {
  const write = request.method !== "GET" && request.method !== "HEAD";
  // Another website must not be able to change anything here.
  if (write && !(request.referrer && request.referrer.startsWith(scope.href))) return plain(403, "Not allowed.");
  const shells = (await self.clients.matchAll({type: "window", includeUncontrolled: true}))
    .filter(c => c.frameType === "top-level" && [scope.pathname, scope.pathname + "index.html"].includes(new URL(c.url).pathname));
  if (!shells.length || (request.mode === "navigate" && request.destination === "document")) return Response.redirect(scope.href, 302);
  const body = write ? await request.arrayBuffer() : null;
  const message = {
    method: request.method, path: decodeURIComponent(url.pathname.slice(appPath.length - 1)), query: url.search.slice(1),
    headers: Object.fromEntries(request.headers), navigate: request.mode === "navigate",
  };
  const reply = await new Promise(done => {
    for (const shell of shells) {
      const channel = new MessageChannel();
      channel.port1.onmessage = event => done(event.data);
      const copy = body && (shells.length > 1 ? body.slice(0) : body);
      shell.postMessage({request: {...message, body: copy}}, copy ? [channel.port2, copy] : [channel.port2]);
    }
  });
  if (reply.status >= 300 && reply.status < 400 && reply.headers.location) {
    return Response.redirect(new URL(reply.headers.location, scope).href, reply.status);
  }
  return new Response([204, 304].includes(reply.status) ? null : reply.body, {status: reply.status, headers: reply.headers});
}
