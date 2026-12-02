(() => {
  "use strict";
  const open = document.getElementById("marks-open");
  const main = document.getElementById("doc");
  if (!open && !main) return;

  const status = document.getElementById("marks-status");
  const dialog = document.getElementById("marks-dialog");
  const list = document.getElementById("marks-list");
  const buttons = [...document.querySelectorAll("[data-edit-mark]")];
  const volumes = { oc: "Orách Cháim", yd: "Jore Deá", eh: "Even Háezer", cm: "Chosen Mispát" };
  let storageKey, syncing = false, resyncRequested = false, loaded = false, error = "";
  let tooltip, tooltipTarget;

  if (dialog) {
    tooltip = document.createElement("div");
    tooltip.id = "marks-tooltip";
    tooltip.setAttribute("role", "tooltip");
    tooltip.hidden = true;
    dialog.append(tooltip);
  }

  function hideTooltip() {
    if (!tooltip) return;
    tooltip.hidden = true;
    tooltipTarget = null;
  }

  function showTooltip(target, title) {
    if (!title) return;
    tooltipTarget = target;
    tooltip.textContent = title;
    tooltip.hidden = false;
    const rect = target.getBoundingClientRect();
    const tip = tooltip.getBoundingClientRect();
    const margin = 8;
    const left = Math.max(margin, Math.min(rect.left + rect.width / 2 - tip.width / 2, window.innerWidth - tip.width - margin));
    const top = rect.top >= tip.height + margin * 2 ? rect.top - tip.height - margin : rect.bottom + margin;
    tooltip.style.left = `${left}px`;
    tooltip.style.top = `${Math.max(margin, Math.min(top, window.innerHeight - tip.height - margin))}px`;
  }

  function attachTooltip(target, title) {
    if (!title) return;
    target.setAttribute("aria-describedby", "marks-tooltip");
    target.addEventListener("mouseenter", () => showTooltip(target, title));
    target.addEventListener("mouseleave", () => { if (tooltipTarget === target && document.activeElement !== target) hideTooltip(); });
    target.addEventListener("focus", () => showTooltip(target, title));
    target.addEventListener("blur", hideTooltip);
  }

  if (dialog) {
    dialog.addEventListener("scroll", hideTooltip);
    dialog.addEventListener("close", hideTooltip);
    window.addEventListener("resize", hideTooltip);
  }

  function read() {
    const raw = localStorage.getItem(storageKey);
    return raw ? JSON.parse(raw) : { items: {}, pending: {} };
  }
  function write(state) {
    localStorage.setItem(storageKey, JSON.stringify(state));
  }
  const keyOf = (docId, seifId) => `${docId}:${seifId}`;

  function render() {
    const state = read();
    const pending = Object.keys(state.pending).length;
    status.textContent = error || (!navigator.onLine
      ? `Offline · ${pending ? "a jelölések szinkronizálásra várnak" : "helyi másolat"}`
      : syncing ? "Jelölések szinkronizálása…"
      : pending ? "A jelölések szinkronizálásra várnak."
      : !loaded ? "Jelölések betöltése…" : "");

    buttons.forEach(button => {
      const selected = Boolean(state.items[keyOf(main.dataset.doc, button.dataset.editMark)]);
      button.classList.toggle("active", selected);
      button.setAttribute("aria-pressed", String(selected));
      const label = selected ? "Szerkesztett jelölés eltávolítása" : "Megjelölés szerkesztettként";
      button.title = label;
      button.setAttribute("aria-label", label);
    });
    if (!list) return;
    hideTooltip();
    list.replaceChildren();
    const items = Object.values(state.items).sort((a, b) => {
      const [av, an] = a.docId.split("-"), [bv, bn] = b.docId.split("-");
      return Object.keys(volumes).indexOf(av) - Object.keys(volumes).indexOf(bv)
        || Number(an) - Number(bn) || a.seifId - b.seifId;
    });
    if (!items.length) {
      const empty = document.createElement("p");
      empty.className = "marks-empty";
      empty.textContent = !loaded
        ? (navigator.onLine && !error ? "Betöltés…" : "A lista még nem érhető el ezen az eszközön.")
        : "Még nincs megjelölt széif. A szerkesztőben a ✓ gombbal jelölheted meg, amit átnéztél.";
      list.append(empty);
      return;
    }
    let lastDoc = "", lastVol = "";
    let group, tiles;
    for (const item of items) {
      const [vol, number] = item.docId.split("-");
      if (vol !== lastVol) {
        lastVol = vol;
        const volume = document.createElement("section");
        volume.className = "marks-volume";
        const heading = document.createElement("h3");
        heading.textContent = volumes[vol] || vol;
        tiles = document.createElement("div");
        tiles.className = "marks-tiles";
        volume.append(heading, tiles);
        list.append(volume);
      }
      if (item.docId !== lastDoc) {
        lastDoc = item.docId;
        group = document.createElement("div");
        group.className = "marks-group";
        const siman = document.createElement(item.docAvailable === false ? "button" : "a");
        siman.className = "marks-siman";
        if (item.docAvailable === false) { siman.type = "button"; siman.setAttribute("aria-disabled", "true"); }
        else siman.href = `/d/${encodeURIComponent(item.docId)}`;
        siman.textContent = number;
        siman.setAttribute("aria-label", `${volumes[vol] || vol} · ${number}. szimán${item.docTitle ? ` — ${item.docTitle}` : ""}${item.docAvailable === false ? " (nem elérhető)" : ""}`);
        attachTooltip(siman, item.docTitle);
        group.append(siman);
        tiles.append(group);
      }
      const row = document.createElement("div");
      row.className = "marks-seif-wrap";
      const label = `${item.letter ? `${item.letter} · ` : ""}${item.seifId}. széif${item.seifTitle ? ` — ${item.seifTitle}` : ""}`;
      const target = document.createElement(item.available === false ? "button" : "a");
      target.className = "marks-seif";
      target.textContent = item.letter || item.seifId;
      target.setAttribute("aria-label", `${number}. szimán · ${label}${item.available === false ? " (nem elérhető)" : ""}`);
      if (item.available === false) { target.type = "button"; target.setAttribute("aria-disabled", "true"); }
      if (item.available !== false) target.href = `/d/${encodeURIComponent(item.docId)}/${item.seifId}`;
      attachTooltip(target, item.seifTitle);
      const remove = document.createElement("button");
      remove.className = "marks-remove";
      remove.type = "button";
      remove.textContent = "×";
      remove.setAttribute("aria-label", `${number}. szimán · ${label} jelölésének eltávolítása`);
      remove.addEventListener("click", () => change(item, false));
      row.append(target, remove);
      group.append(row);
    }
  }

  function showError(message) {
    error = message;
    if (status) status.textContent = message;
  }

  function change(item, selected) {
    try {
      const state = read(), key = keyOf(item.docId, item.seifId);
      if (main?.dataset.tocTitle) {
        for (const existing of Object.values(state.items)) {
          if (existing.docId === item.docId) existing.docTitle = main.dataset.tocTitle;
        }
        for (const operation of Object.values(state.pending)) {
          if (operation.item.docId === item.docId) operation.item.docTitle = main.dataset.tocTitle;
        }
      }
      if (selected) state.items[key] = item;
      else delete state.items[key];
      state.pending[key] = { item, selected, version: `${Date.now()}-${Math.random()}` };
      write(state);
      error = "";
      render();
      sync();
    } catch (e) {
      showError("A jelölés helyi mentése nem sikerült. Ellenőrizd a böngésző tárhelyét.");
      console.error("Editing mark local save failed", e);
    }
  }

  async function synchronize() {
    if (!navigator.onLine) return;
    let state = read();
    for (const [key, operation] of Object.entries(state.pending)) {
      const url = `/api/editing-marks/${encodeURIComponent(operation.item.docId)}/${operation.item.seifId}`;
      const response = await MachonAuth.fetch(url, { method: operation.selected ? "PUT" : "DELETE" });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      state = read();
      if (state.pending[key]?.version === operation.version) {
        delete state.pending[key];
        write(state);
      }
    }
    const response = await MachonAuth.fetch("/api/editing-marks", { cache: "no-store" });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const items = await response.json();
    state = read();
    state.items = Object.fromEntries(items.map(item => [keyOf(item.docId, item.seifId), item]));
    for (const [key, operation] of Object.entries(state.pending)) {
      if (operation.selected) state.items[key] = operation.item;
      else delete state.items[key];
    }
    write(state);
    loaded = true;
  }

  async function sync() {
    if (syncing) { resyncRequested = true; return; }
    if (!navigator.onLine) return;
    syncing = true;
    try {
      render();
      if (navigator.locks) await navigator.locks.request(storageKey, synchronize);
      else await synchronize();
      error = "";
    } catch (e) {
      error = "A jelölések szinkronizálása nem sikerült; a helyi változások megmaradnak.";
      console.error("Editing marks sync failed", e);
    } finally {
      syncing = false;
      try { render(); } catch (e) { showError("A jelölések helyi adatai nem olvashatók."); console.error(e); }
      if (resyncRequested) { resyncRequested = false; sync(); }
    }
  }

  async function initialize() {
    await MachonAuth.ready;
    if (!window.MACHON_CONFIG?.enabled || !MachonAuth.isAuthenticated() || document.body.hasAttribute("data-readonly")) return;
    const userId = MachonAuth.getAccessUserId();
    if (typeof userId !== "string" || !userId) throw new Error("Missing access token subject");
    storageKey = `editing-marks:${encodeURIComponent(window.MACHON_CONFIG.oidcIssuer)}:${encodeURIComponent(userId)}`;
    if (open) {
      open.hidden = false;
      open.addEventListener("click", () => {
        try { render(); sync(); }
        catch (e) { showError("A jelölések helyi adatai nem olvashatók."); console.error(e); }
        dialog.showModal();
      });
      document.getElementById("marks-close").addEventListener("click", () => dialog.close());
    }
    try {
      read();
      loaded = localStorage.getItem(storageKey) !== null;
      buttons.forEach(button => { button.hidden = false; });
      render();
    } catch (e) {
      showError("A jelölések helyi adatai nem olvashatók.");
      console.error("Editing marks initialization failed", e);
      return;
    }
    buttons.forEach(button => button.addEventListener("click", () => {
      const sec = button.closest(".seif");
      try {
        const state = read();
        const cachedTitle = Object.values(state.items).find(item => item.docId === main.dataset.doc && item.docTitle)?.docTitle;
        const item = {
          docId: main.dataset.doc, seifId: Number(button.dataset.editMark),
          docTitle: main.dataset.tocTitle || cachedTitle || document.querySelector('[data-meta="title.hu"]')?.textContent.trim() || "",
          seifTitle: sec.querySelector(".hu .t").textContent.trim(),
          letter: sec.querySelector(".num").textContent.trim(), available: true
        };
        change(item, !state.items[keyOf(item.docId, item.seifId)]);
      }
      catch (e) { showError("A jelölések helyi adatai nem olvashatók."); console.error(e); }
    }));
    window.addEventListener("online", sync);
    window.addEventListener("offline", render);
    window.addEventListener("storage", event => {
      if (event.key === storageKey) { render(); if (read().pending && Object.keys(read().pending).length) sync(); }
    });
    setInterval(() => { if (error || Object.keys(read().pending).length) sync(); }, 15000);
    sync();
  }

  initialize().catch(e => { showError("A jelölések betöltése nem sikerült."); console.error(e); });
})();
