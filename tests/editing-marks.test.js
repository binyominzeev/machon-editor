const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

const script = fs.readFileSync("static/editing-marks.js", "utf8");
const tick = () => new Promise(resolve => setImmediate(resolve));

function harness({ online = false, values = new Map(), user = "alice", fetch } = {}) {
  const handlers = {};
  const status = { textContent: "" };
  const sections = [1, 2].map(n => ({
    querySelector: selector => ({ textContent: selector === ".num" ? `${n}` : `Cím ${n}` }),
  }));
  const buttons = sections.map((section, index) => {
    const listeners = {};
    return {
      dataset: { editMark: `${index + 1}` }, hidden: true, attrs: {}, listeners,
      classList: { toggle() {} },
      setAttribute(name, value) { this.attrs[name] = value; },
      getAttribute() { return ""; },
      closest: () => section,
      addEventListener(name, callback) { listeners[name] = callback; },
      click() { listeners.click(); },
    };
  });
  const navigator = { onLine: online };
  const localStorage = {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
  };
  const document = {
    body: { hasAttribute: () => false },
    getElementById: id => ({
      doc: { dataset: { doc: "oc-1" } }, "marks-status": status,
      "siman-title": { textContent: "Szimán" },
    })[id] || null,
    querySelectorAll: () => buttons,
  };
  const window = {
    MACHON_CONFIG: { enabled: true, oidcIssuer: "https://issuer.example" },
    addEventListener: (name, callback) => { handlers[name] = callback; },
  };
  const MachonAuth = {
    ready: Promise.resolve(), isAuthenticated: () => true, getAccessUserId: () => user,
    fetch: fetch || (() => { throw new Error("unexpected request"); }),
  };
  let interval;
  vm.runInNewContext(script, {
    window, document, navigator, localStorage, MachonAuth, console,
    setInterval: callback => { interval = callback; },
  });
  return { buttons, status, navigator, values, handlers, retry: () => interval() };
}

test("offline marks persist separately and synchronize when online", async () => {
  const server = new Set(), calls = [];
  const fetch = async (url, options) => {
    calls.push([url, options.method]);
    if (url === "/api/editing-marks") {
      return { ok: true, json: async () => [...server].map(seifId => ({
        docId: "oc-1", seifId, docTitle: "Szimán", seifTitle: `Cím ${seifId}`, available: true,
      })) };
    }
    const id = Number(url.split("/").pop());
    if (options.method === "PUT") server.add(id); else server.delete(id);
    return { ok: true };
  };
  const app = harness({ fetch });
  await tick();
  app.buttons[0].click();
  app.buttons[1].click();
  assert.match(app.status.textContent, /szinkronizálásra várnak/);
  assert.equal(app.buttons[0].attrs["aria-pressed"], "true");
  assert.equal(app.buttons[1].attrs["aria-pressed"], "true");
  const other = harness({ values: app.values, user: "bob", fetch });
  await tick();
  assert.equal(other.buttons[0].attrs["aria-pressed"], "false");
  app.navigator.onLine = true;
  app.handlers.online();
  await tick();
  assert.deepEqual([...server], [1, 2]);
  assert.equal(calls.filter(call => call[1] === "PUT").length, 2);
  assert.equal(app.status.textContent, "");
  const saved = JSON.parse([...app.values.values()][0]);
  assert.deepEqual(saved.pending, {});
  assert.equal(Object.keys(saved.items).length, 2);
});

test("a newer offline toggle survives an in-flight request", async () => {
  let resolvePut;
  const server = new Set();
  const fetch = async (url, options) => {
    if (url === "/api/editing-marks") {
      return { ok: true, json: async () => [...server].map(seifId => ({ docId: "oc-1", seifId })) };
    }
    if (options.method === "PUT") {
      await new Promise(resolve => { resolvePut = resolve; });
      server.add(1);
    } else server.delete(1);
    return { ok: true };
  };
  const app = harness({ fetch });
  await tick();
  app.buttons[0].click();
  app.navigator.onLine = true;
  app.handlers.online();
  await tick();
  app.buttons[0].click();
  resolvePut();
  await tick();
  await tick();
  assert.equal(app.buttons[0].attrs["aria-pressed"], "false");
  assert.equal(server.size, 0);
  assert.equal(app.status.textContent, "");
});

test("failed sync retains the mark and reports the error", async () => {
  const app = harness({ fetch: async () => ({ ok: false, status: 503 }) });
  await tick();
  app.buttons[0].click();
  app.navigator.onLine = true;
  app.handlers.online();
  await tick();
  assert.match(app.status.textContent, /nem sikerült/);
  const saved = JSON.parse([...app.values.values()][0]);
  assert.equal(Object.keys(saved.pending).length, 1);
  assert.equal(app.buttons[0].attrs["aria-pressed"], "true");
});
