const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

const script = fs.readFileSync("static/editing-marks.js", "utf8");
const tick = () => new Promise(resolve => setImmediate(resolve));

function harness({ online = false, values = new Map(), user = "alice", fetch, tocTitle = "" } = {}) {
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
      doc: { dataset: { doc: "oc-1", tocTitle } }, "marks-status": status,
      "siman-title": { textContent: "Szimán" },
    })[id] || null,
    querySelectorAll: () => buttons,
    querySelector: () => ({ textContent: "Szimán" }),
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

test("offline marks retain the table-of-contents title", async () => {
  const key = "editing-marks:https%3A%2F%2Fissuer.example:alice";
  const values = new Map([[key, JSON.stringify({
    items: { "oc-1:2": { docId: "oc-1", seifId: 2, docTitle: "Régi cím" } }, pending: {},
  })]]);
  const app = harness({ tocTitle: "Tartalomjegyzék címe", values });
  await tick();
  app.buttons[0].click();
  const saved = JSON.parse(values.get(key));
  assert.equal(saved.items["oc-1:1"].docTitle, "Tartalomjegyzék címe");
  assert.equal(saved.items["oc-1:2"].docTitle, "Tartalomjegyzék címe");
});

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

test("map groups tiles by volume and siman, shows titles, and removes marks", async () => {
  class Element {
    constructor(tag) {
      this.tag = tag;
      this.children = [];
      this.attrs = {};
      this.listeners = {};
      this.style = {};
    }
    append(...children) { this.children.push(...children); }
    replaceChildren(...children) { this.children = children; }
    setAttribute(name, value) { this.attrs[name] = value; }
    addEventListener(name, callback) { this.listeners[name] = callback; }
    getBoundingClientRect() { return { left: 100, top: 100, bottom: 140, width: 40, height: 40 }; }
    showModal() { this.open = true; }
    close() { this.open = false; }
  }
  const open = new Element("button"), dialog = new Element("dialog"), list = new Element("div");
  const status = new Element("p"), close = new Element("button");
  const marks = [
    { docId: "oc-1", seifId: 2, letter: "ב", docTitle: "Szimán címe", seifTitle: "Második cím" },
    { docId: "oc-1", seifId: 1, letter: "א", docTitle: "Szimán címe", seifTitle: "Első cím" },
    { docId: "oc-2", seifId: 1, docTitle: "Másik szimán", seifTitle: "Cím" },
    { docId: "yd-3", seifId: 1, docAvailable: false, available: false },
  ];
  const values = new Map([["editing-marks:https%3A%2F%2Fissuer.example:alice", JSON.stringify({
    items: Object.fromEntries(marks.map(item => [`${item.docId}:${item.seifId}`, item])), pending: {},
  })]]);
  const document = {
    body: { hasAttribute: () => false },
    getElementById: id => ({
      "marks-open": open, "marks-dialog": dialog, "marks-list": list,
      "marks-status": status, "marks-close": close,
    })[id] || null,
    querySelectorAll: () => [],
    createElement: tag => new Element(tag),
  };
  const window = {
    MACHON_CONFIG: { enabled: true, oidcIssuer: "https://issuer.example" },
    innerWidth: 375, innerHeight: 667, addEventListener() {},
  };
  vm.runInNewContext(script, {
    window, document, navigator: { onLine: false },
    localStorage: { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) },
    MachonAuth: { ready: Promise.resolve(), isAuthenticated: () => true, getAccessUserId: () => "alice" },
    setInterval() {}, console,
  });
  await tick();
  const [oc, yd] = list.children;
  assert.equal(oc.children[0].textContent, "Orách Cháim");
  const [first, second] = oc.children[1].children;
  assert.equal(first.children[0].href, "/d/oc-1");
  assert.equal(first.children[1].children[0].href, "/d/oc-1/1");
  assert.equal(first.children[2].children[0].href, "/d/oc-1/2");
  assert.equal(second.children[0].href, "/d/oc-2");
  assert.equal(yd.children[1].children[0].children[0].attrs["aria-disabled"], "true");
  first.children[0].listeners.mouseenter();
  const tooltip = dialog.children[0];
  assert.equal(tooltip.textContent, "Szimán címe");
  assert.equal(tooltip.hidden, false);
  first.children[1].children[0].listeners.focus();
  assert.equal(tooltip.textContent, "Első cím");
  first.children[1].children[1].listeners.click();
  assert.equal(list.children[0].children[1].children[0].children.length, 2);
  assert.equal(tooltip.hidden, true);
});
