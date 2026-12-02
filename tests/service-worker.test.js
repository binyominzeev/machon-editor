const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

const script = fs.readFileSync("static/sw.js", "utf8");

test("offline permalinks use the cached document page", async () => {
  const handlers = {}, pages = new Map(), origin = "https://editor.example";
  const cache = { put: async (url, response) => pages.set(url, response) };
  const self = {
    location: { origin }, addEventListener: (name, handler) => { handlers[name] = handler; },
  };
  const caches = {
    open: async () => cache,
    match: async request => pages.get(typeof request === "string" ? request : request.url),
  };
  vm.runInNewContext(script, {
    self, caches, URL, Response, fetch: async () => { throw new Error("offline"); },
  });
  let saved;
  handlers.message({
    data: { type: "CACHE_PAGE", url: `${origin}/d/oc-1/2`, html: "editor" },
    waitUntil: promise => { saved = promise; },
  });
  await saved;
  let result;
  handlers.fetch({
    request: { url: `${origin}/d/oc-1/1`, method: "GET", headers: new Headers() },
    respondWith: promise => { result = promise; },
  });
  assert.equal(await (await result).text(), "editor");
});
