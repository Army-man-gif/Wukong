/* Wukong Loadout Presetter: all state lives in localStorage, no server needed. */
(() => {
  "use strict";

  const STORE_KEY = "wukong-loadouts-v1";
  const WIKI_API = "https://blackmythwukong.fandom.com/api.php";
  const CATALOG = window.WUKONG_CATALOG || {};

  // The wiki files transformations under "Spells"; the game gives them their own slot.
  const TRANSFORMS = new Set(["Ashen Slumber", "Azure Dust", "Dark Thunder", "Ebon Flow", "Golden Lining",
    "Hoarfrost", "Red Tides", "Umbral Abyss", "Violet Hail"]);

  const CATS = {
    weapon: { label: "Staff", src: "weapon" },
    headgear: { label: "Headgear", src: "headgear" },
    chest: { label: "Chest", src: "chest" },
    arms: { label: "Arms", src: "arms" },
    legs: { label: "Legs", src: "legs" },
    gourd: { label: "Gourd", src: "gourd" },
    drink: { label: "Drink", src: "drink" },
    soak: { label: "Soak", src: "soak" },
    curio: { label: "Curio", src: "curio" },
    vessel: { label: "Vessel", src: "vessel" },
    spirit: { label: "Spirit", src: "spirit" },
    transformation: { label: "Transformation", src: "spell", filter: n => TRANSFORMS.has(n) },
    spell: { label: "Spell", src: "spell", filter: n => !TRANSFORMS.has(n) },
    relic: { label: "Relic", src: "relic" },
  };

  const GROUPS = [
    { title: "Weapon", slots: [["weapon", 1]] },
    { title: "Armor", slots: [["headgear", 1], ["chest", 1], ["arms", 1], ["legs", 1]] },
    { title: "Gourd & Drinks", slots: [["gourd", 1], ["drink", 1], ["soak", 4]] },
    { title: "Curios", slots: [["curio", 4]] },
    { title: "Vessel & Spirit", slots: [["vessel", 1], ["spirit", 1]] },
    { title: "Spells", slots: [["transformation", 1], ["spell", 4]] },
    { title: "Relics", slots: [["relic", 6]] },
  ];

  // Flat list of every slot: { key: "curio.0", cat: "curio", label: "Curio 1" }
  const SLOT_LIST = GROUPS.flatMap(g => g.slots.flatMap(([cat, n]) =>
    Array.from({ length: n }, (_, i) => ({
      key: `${cat}.${i}`, cat, group: g.title,
      label: n > 1 ? `${CATS[cat].label} ${i + 1}` : CATS[cat].label,
    }))));

  const $ = (sel, root = document) => root.querySelector(sel);
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
  const initials = n => String(n || "?").split(/[\s-]+/).filter(Boolean).slice(0, 2).map(w => w[0]).join("").toUpperCase();

  // ---------- state ----------
  const defaultState = () => ({
    loadouts: [],
    selectedId: null,
    equippedId: null,
    view: "detail",
    compare: [null, null],
    customItems: [],      // { id, name, cat, img }
    imageOverrides: {},   // "cat|name" -> dataURL (user-uploaded art for wiki items)
    wikiImages: {},       // "name" -> url (looked up at runtime)
  });

  // All reads/writes of loadouts go through js/store.js (data/loadouts.json).
  const Store = window.WukongStore;
  let state = defaultState();

  function applyData(data) {
    state.loadouts = data.loadouts;
    state.customItems = data.customItems;
    state.imageOverrides = data.imageOverrides;
    state.equippedId = data.equippedId;
    if (!byId(state.selectedId)) state.selectedId = (state.loadouts[0] || {}).id || null;
  }

  function save() { Store.save(state); }

  // Banner under the top bar for save problems and file notices.
  function setStatus(msg, actions = []) {
    const bar = $("#status");
    if (!msg) { bar.hidden = true; bar.innerHTML = ""; return; }
    bar.innerHTML = `<span>${esc(msg)}</span>${actions.map((a, i) => `<button data-i="${i}">${esc(a.label)}</button>`).join("")}`;
    bar.querySelectorAll("button").forEach(b => b.addEventListener("click", () => actions[+b.dataset.i].run()));
    bar.hidden = false;
  }

  function newLoadout(name) {
    const colors = ["#d6a84a", "#b5382d", "#5f8fbf", "#6fae6a", "#9a6fc4", "#c97a3a", "#3fb5a8"];
    return {
      id: uid(), name: name || "New loadout", notes: "", tags: [],
      color: colors[Math.floor(Math.random() * colors.length)],
      slots: {}, created: Date.now(), updated: Date.now(),
    };
  }

  const byId = id => state.loadouts.find(l => l.id === id);
  const selected = () => byId(state.selectedId) || state.loadouts[0] || null;
  const touch = l => { l.updated = Date.now(); };

  // ---------- items & images ----------
  const catalogIndex = {};
  for (const [cat, def] of Object.entries(CATS)) {
    catalogIndex[cat] = (CATALOG[def.src] || []).filter(it => !def.filter || def.filter(it.name));
  }

  function itemsFor(cat) {
    const custom = state.customItems.filter(c => c.cat === cat).map(c => ({ name: c.name, cid: c.id, custom: true }));
    return [...custom, ...catalogIndex[cat]];
  }

  function imageFor(ref) {
    if (!ref) return "";
    const ov = state.imageOverrides[`${ref.cat}|${ref.name}`];
    if (ov) return ov;
    const c = state.customItems.find(x => x.id === ref.cid) || state.customItems.find(x => x.cat === ref.cat && x.name === ref.name);
    if (c && c.img) return c.img;
    const hit = (catalogIndex[ref.cat] || []).find(i => i.name === ref.name);
    return (hit && hit.img) || state.wikiImages[ref.name] || "";
  }

  function wikiLink(ref) {
    const hit = ref && (catalogIndex[ref.cat] || []).find(i => i.name === ref.name);
    return hit ? hit.wiki : "";
  }

  function thumb(ref, cls = "") {
    const src = imageFor(ref);
    const name = ref ? ref.name : "";
    if (!src) return `<span class="thumb ${cls}" aria-hidden="true">${esc(name ? initials(name) : "+")}</span>`;
    return `<img class="thumb ${cls}" src="${esc(src)}" alt="" loading="lazy" data-initials="${esc(initials(name))}">`;
  }

  // Broken image -> initials tile
  document.addEventListener("error", e => {
    const img = e.target;
    if (img.tagName === "IMG" && img.classList.contains("thumb")) {
      const span = document.createElement("span");
      span.className = img.className;
      span.textContent = img.dataset.initials || "?";
      img.replaceWith(span);
    }
  }, true);

  // Resize an uploaded image to keep localStorage small.
  function readImage(file, max = 256) {
    return new Promise((resolve, reject) => {
      if (!file || !file.type.startsWith("image/")) return reject(new Error("Not an image"));
      const reader = new FileReader();
      reader.onerror = () => reject(reader.error);
      reader.onload = () => {
        const img = new Image();
        img.onerror = () => reject(new Error("Could not read image"));
        img.onload = () => {
          const scale = Math.min(1, max / Math.max(img.width, img.height));
          const c = document.createElement("canvas");
          c.width = Math.round(img.width * scale);
          c.height = Math.round(img.height * scale);
          const ctx = c.getContext("2d");
          ctx.fillStyle = "#0b0a08";
          ctx.fillRect(0, 0, c.width, c.height);
          ctx.drawImage(img, 0, 0, c.width, c.height);
          resolve(c.toDataURL("image/jpeg", 0.86));
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }

  function pickImageFile() {
    return new Promise(resolve => {
      const input = $("#file-image");
      input.value = "";
      input.onchange = () => resolve(input.files[0] || null);
      input.click();
    });
  }

  async function refreshWikiImages() {
    const missing = [];
    for (const cat of Object.keys(CATS)) {
      for (const it of catalogIndex[cat]) if (!it.img && !state.wikiImages[it.name]) missing.push(it.name);
    }
    for (const l of state.loadouts) for (const ref of Object.values(l.slots)) {
      if (ref && !ref.cid && !imageFor(ref)) missing.push(ref.name);
    }
    const names = [...new Set(missing)];
    if (!names.length) return toast("All items already have images.");
    toast(`Looking up ${names.length} image(s) on the wiki…`);
    let found = 0;
    try {
      for (let i = 0; i < names.length; i += 50) {
        const p = new URLSearchParams({ action: "query", titles: names.slice(i, i + 50).join("|"), prop: "pageimages",
          pithumbsize: "256", redirects: "1", format: "json", origin: "*" });
        const res = await fetch(`${WIKI_API}?${p}`);
        const data = await res.json();
        const redir = {};
        for (const r of data.query.redirects || []) redir[r.to] = r.from;
        for (const page of Object.values(data.query.pages || {})) {
          if (page.thumbnail) { state.wikiImages[redir[page.title] || page.title] = page.thumbnail.source; found++; }
        }
      }
      save(); render();
      toast(`Found ${found} of ${names.length} image(s).`);
    } catch (e) {
      console.error(e);
      toast("Could not reach the wiki. Check your connection.");
    }
  }

  // ---------- toast ----------
  let toastTimer;
  function toast(msg) {
    const t = $("#toast");
    t.textContent = msg;
    t.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove("show"), 2600);
  }

  // ---------- loadout actions ----------
  function createLoadout() {
    const l = newLoadout(`Loadout ${state.loadouts.length + 1}`);
    state.loadouts.push(l);
    state.selectedId = l.id;
    state.view = "detail";
    save(); render();
    setTimeout(() => { const n = $(".name-input"); if (n) { n.focus(); n.select(); } }, 0);
  }

  function duplicateLoadout(id) {
    const src = byId(id);
    if (!src) return;
    const copy = JSON.parse(JSON.stringify(src));
    Object.assign(copy, { id: uid(), name: `${src.name} (copy)`, created: Date.now(), updated: Date.now() });
    state.loadouts.splice(state.loadouts.indexOf(src) + 1, 0, copy);
    state.selectedId = copy.id;
    save(); render();
    toast("Duplicated.");
  }

  function deleteLoadout(id) {
    const l = byId(id);
    if (!l || !confirm(`Delete "${l.name}"? This can't be undone (unless you exported a backup).`)) return;
    const idx = state.loadouts.indexOf(l);
    state.loadouts.splice(idx, 1);
    if (state.equippedId === id) state.equippedId = null;
    if (state.selectedId === id) state.selectedId = (state.loadouts[idx] || state.loadouts[idx - 1] || {}).id || null;
    state.compare = state.compare.map(c => (c === id ? null : c));
    save(); render();
    toast("Loadout deleted.");
  }

  function moveLoadout(id, delta) {
    const i = state.loadouts.findIndex(l => l.id === id);
    const j = i + delta;
    if (i < 0 || j < 0 || j >= state.loadouts.length) return;
    const [l] = state.loadouts.splice(i, 1);
    state.loadouts.splice(j, 0, l);
    save(); render();
  }

  function moveLoadoutTo(id, targetId, after) {
    if (id === targetId) return;
    const i = state.loadouts.findIndex(l => l.id === id);
    const [l] = state.loadouts.splice(i, 1);
    let j = state.loadouts.findIndex(x => x.id === targetId);
    if (after) j++;
    state.loadouts.splice(j, 0, l);
    save(); render();
  }

  function equip(id) {
    state.equippedId = state.equippedId === id ? null : id;
    save(); render();
    const l = byId(id);
    if (l && state.equippedId === id) toast(`Switched to "${l.name}".`);
  }

  function select(id, view) {
    state.selectedId = id;
    if (view) state.view = view;
    save(); render();
  }

  // ---------- sidebar ----------
  function renderSidebar() {
    const q = $("#side-search").value.trim().toLowerCase();
    const list = $("#loadout-list");
    const items = state.loadouts.filter(l => !q || l.name.toLowerCase().includes(q) || l.tags.some(t => t.toLowerCase().includes(q)));
    list.innerHTML = items.map(l => {
      const n = Object.values(l.slots).filter(Boolean).length;
      const pos = state.loadouts.indexOf(l);
      return `<li class="loadout-item ${l.id === state.selectedId ? "selected" : ""}" draggable="${q ? "false" : "true"}" data-id="${l.id}" tabindex="0">
        <span class="swatch" style="background:${esc(l.color)}"></span>
        <div class="li-body">
          <div class="li-name">${pos < 9 ? `<span style="color:var(--muted)">${pos + 1}.</span> ` : ""}${esc(l.name)}${l.id === state.equippedId ? '<span class="equipped-badge" title="Equipped">★ equipped</span>' : ""}</div>
          <div class="li-meta">${n}/${SLOT_LIST.length} slots${l.tags.length ? " · " + esc(l.tags.join(", ")) : ""}</div>
        </div>
        <div class="li-btns">
          <button data-act="up" title="Move up" aria-label="Move ${esc(l.name)} up">▲</button>
          <button data-act="down" title="Move down" aria-label="Move ${esc(l.name)} down">▼</button>
        </div>
      </li>`;
    }).join("") || `<li class="hint">No loadouts match.</li>`;
  }

  $("#loadout-list").addEventListener("click", e => {
    const li = e.target.closest(".loadout-item");
    if (!li) return;
    const act = e.target.closest("[data-act]");
    if (act) { e.stopPropagation(); return moveLoadout(li.dataset.id, act.dataset.act === "up" ? -1 : 1); }
    select(li.dataset.id, state.view === "compare" || state.view === "detail" ? state.view : "detail");
  });
  $("#loadout-list").addEventListener("dblclick", e => {
    const li = e.target.closest(".loadout-item");
    if (li && !e.target.closest("[data-act]")) equip(li.dataset.id);
  });
  $("#loadout-list").addEventListener("keydown", e => {
    const li = e.target.closest(".loadout-item");
    if (!li) return;
    if (e.key === "Enter") select(li.dataset.id, "detail");
    if (e.altKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
      e.preventDefault();
      moveLoadout(li.dataset.id, e.key === "ArrowUp" ? -1 : 1);
      const again = $(`.loadout-item[data-id="${li.dataset.id}"]`);
      if (again) again.focus();
    }
  });

  // Drag-and-drop reordering
  let dragId = null;
  const list = $("#loadout-list");
  list.addEventListener("dragstart", e => {
    const li = e.target.closest(".loadout-item");
    if (!li) return;
    dragId = li.dataset.id;
    li.classList.add("dragging");
    e.dataTransfer.effectAllowed = "move";
    e.dataTransfer.setData("text/plain", dragId);
  });
  list.addEventListener("dragover", e => {
    const li = e.target.closest(".loadout-item");
    if (!li || !dragId) return;
    e.preventDefault();
    list.querySelectorAll(".drop-before,.drop-after").forEach(x => x.classList.remove("drop-before", "drop-after"));
    const r = li.getBoundingClientRect();
    li.classList.add(e.clientY > r.top + r.height / 2 ? "drop-after" : "drop-before");
  });
  list.addEventListener("dragleave", e => {
    const li = e.target.closest(".loadout-item");
    if (li) li.classList.remove("drop-before", "drop-after");
  });
  list.addEventListener("drop", e => {
    const li = e.target.closest(".loadout-item");
    if (!li || !dragId) return;
    e.preventDefault();
    moveLoadoutTo(dragId, li.dataset.id, li.classList.contains("drop-after"));
    dragId = null;
  });
  list.addEventListener("dragend", () => {
    dragId = null;
    list.querySelectorAll(".dragging,.drop-before,.drop-after").forEach(x => x.classList.remove("dragging", "drop-before", "drop-after"));
  });

  // ---------- views ----------
  function render() {
    document.querySelectorAll(".views button").forEach(b => b.setAttribute("aria-selected", String(b.dataset.view === state.view)));
    renderSidebar();
    const main = $("#main");
    if (!state.loadouts.length) {
      main.innerHTML = `<div class="empty"><h2>No loadouts yet</h2><p>Make your first build for the Destined One.</p>
        <button class="primary" data-act="new">+ Create loadout</button></div>`;
      return;
    }
    ({ detail: renderDetail, grid: renderGrid, list: renderList, compare: renderCompare }[state.view] || renderDetail)(main);
  }

  function renderDetail(main) {
    const l = selected();
    if (!l) return;
    state.selectedId = l.id;
    const isEq = l.id === state.equippedId;
    main.innerHTML = `
      <div class="editor-head">
        <div class="title-block">
          <input class="name-input" data-field="name" value="${esc(l.name)}" maxlength="80" aria-label="Loadout name">
          <div class="meta-row">
            <input type="color" data-field="color" value="${esc(l.color)}" title="Accent colour" aria-label="Accent colour">
            <input class="search tag-input" data-field="tags" value="${esc(l.tags.join(", "))}" placeholder="Tags, comma separated (e.g. boss, NG+, spirit build)" aria-label="Tags">
          </div>
        </div>
        <div class="editor-actions">
          <button class="equipped-btn ${isEq ? "on" : ""}" data-act="equip">${isEq ? "★ Equipped" : "☆ Equip"}</button>
          <button data-act="dup">Duplicate</button>
          <button data-act="compare">Compare</button>
          <button data-act="clear">Clear slots</button>
          <button class="danger" data-act="delete">Delete</button>
        </div>
      </div>
      <div class="groups">
        ${GROUPS.map(g => `<section class="group"><h3>${esc(g.title)}</h3><div class="slots">
          ${SLOT_LIST.filter(s => s.group === g.title).map(s => slotHtml(l, s)).join("")}
        </div></section>`).join("")}
      </div>
      <div class="notes">
        <label for="notes">Notes</label>
        <textarea id="notes" data-field="notes" placeholder="Rotation, which boss it's for, stance, spirit timing…">${esc(l.notes)}</textarea>
      </div>`;
  }

  function slotHtml(l, s) {
    const ref = l.slots[s.key];
    const link = wikiLink(ref);
    return `<div class="slot ${ref ? "filled" : ""}" data-slot="${s.key}" tabindex="0" role="button" aria-label="${esc(s.label)}: ${esc(ref ? ref.name : "empty")}">
      <span class="slot-label">${esc(s.label)}</span>
      ${thumb(ref)}
      <span class="slot-name">${ref ? esc(ref.name) : '<span style="color:var(--muted)">Empty</span>'}</span>
      ${ref ? `<button class="slot-x" data-act="unslot" title="Remove" aria-label="Remove ${esc(ref.name)}">✕</button>` : ""}
      ${link ? `<a href="${esc(link)}" target="_blank" rel="noopener" class="hint" style="font-size:10px" data-act="wiki">wiki ↗</a>` : ""}
    </div>`;
  }

  function loadoutIcons(l, size = "xs") {
    return SLOT_LIST.filter(s => s.cat !== "weapon" && l.slots[s.key])
      .map(s => `<span title="${esc(s.label)}: ${esc(l.slots[s.key].name)}">${thumb(l.slots[s.key], size)}</span>`).join("");
  }

  function renderGrid(main) {
    main.innerHTML = `<div class="cards">${state.loadouts.map(l => {
      const w = l.slots["weapon.0"];
      const n = Object.values(l.slots).filter(Boolean).length;
      return `<article class="card" style="--accent:${esc(l.color)}" data-id="${l.id}" tabindex="0">
        <h3><span>${esc(l.name)}</span>${l.id === state.equippedId ? '<span class="equipped-badge">★</span>' : ""}</h3>
        <div class="hero">${thumb(w)}<div><div>${w ? esc(w.name) : '<span style="color:var(--muted)">No staff</span>'}</div>
          <div class="stats">${n}/${SLOT_LIST.length} slots filled</div></div></div>
        <div class="icons">${loadoutIcons(l)}</div>
        ${l.tags.length ? `<div class="tags">${l.tags.map(t => `<span class="tag">${esc(t)}</span>`).join("")}</div>` : ""}
      </article>`;
    }).join("")}</div>`;
  }

  function renderList(main) {
    const cell = ref => ref ? `<span class="cell-item">${thumb(ref, "sm")}${esc(ref.name)}</span>` : '<span style="color:var(--muted)">—</span>';
    main.innerHTML = `<table class="list"><thead><tr>
        <th>#</th><th>Name</th><th>Staff</th><th>Spirit</th><th>Transformation</th><th>Curios</th><th>Tags</th><th>Updated</th><th></th>
      </tr></thead><tbody>
      ${state.loadouts.map((l, i) => `<tr data-id="${l.id}">
        <td>${i + 1}</td>
        <td><span style="display:inline-block;width:8px;height:8px;border-radius:50%;background:${esc(l.color)};margin-right:6px"></span>
          <a href="#" data-act="open" style="color:inherit">${esc(l.name)}</a>${l.id === state.equippedId ? '<span class="equipped-badge">★</span>' : ""}</td>
        <td>${cell(l.slots["weapon.0"])}</td>
        <td>${cell(l.slots["spirit.0"])}</td>
        <td>${cell(l.slots["transformation.0"])}</td>
        <td><span class="cell-item">${[0, 1, 2, 3].map(k => l.slots["curio." + k]).filter(Boolean).map(r => `<span title="${esc(r.name)}">${thumb(r, "xs")}</span>`).join("") || '<span style="color:var(--muted)">—</span>'}</span></td>
        <td><div class="tags">${l.tags.map(t => `<span class="tag">${esc(t)}</span>`).join("")}</div></td>
        <td style="color:var(--muted);font-size:12px">${new Date(l.updated).toLocaleDateString()}</td>
        <td><div class="row-btns">
          <button data-act="up" title="Move up" aria-label="Move up">▲</button>
          <button data-act="down" title="Move down" aria-label="Move down">▼</button>
          <button data-act="equip">${l.id === state.equippedId ? "★" : "☆"}</button>
          <button data-act="dup" title="Duplicate">⧉</button>
          <button class="danger" data-act="delete" title="Delete" aria-label="Delete">🗑</button>
        </div></td>
      </tr>`).join("")}
      </tbody></table>`;
  }

  function renderCompare(main) {
    let [a, b] = state.compare;
    if (!byId(a)) a = state.selectedId;
    if (!byId(b) || b === a) b = (state.loadouts.find(l => l.id !== a) || {}).id || null;
    state.compare = [a, b];
    const opts = sel => state.loadouts.map(l => `<option value="${l.id}" ${l.id === sel ? "selected" : ""}>${esc(l.name)}</option>`).join("");
    const A = byId(a), B = byId(b);
    const cell = ref => ref ? `<span class="cell-item">${thumb(ref, "sm")}${esc(ref.name)}</span>` : '<span class="none">—</span>';
    let diffs = 0;
    const rows = SLOT_LIST.map(s => {
      const ra = A && A.slots[s.key], rb = B && B.slots[s.key];
      const diff = (ra && ra.name) !== (rb && rb.name);
      if (diff) diffs++;
      return `<tr class="${diff ? "diff" : ""}"><td class="slotname">${esc(s.label)}</td><td>${cell(ra)}</td><td>${cell(rb)}</td></tr>`;
    }).join("");
    main.innerHTML = `<div class="compare-pick">
        <select data-cmp="0" aria-label="First loadout">${opts(a)}</select>
        <button data-act="swap" title="Swap sides">⇄</button>
        <select data-cmp="1" aria-label="Second loadout">${B ? opts(b) : "<option>Need a second loadout</option>"}</select>
        <span class="hint">${diffs} slot${diffs === 1 ? "" : "s"} differ</span>
      </div>
      <table class="compare"><thead><tr><th>Slot</th><th>${A ? esc(A.name) : ""}</th><th>${B ? esc(B.name) : ""}</th></tr></thead>
      <tbody>${rows}</tbody></table>`;
  }

  // ---------- main area events ----------
  const main = $("#main");
  main.addEventListener("click", e => {
    const act = e.target.closest("[data-act]");
    const l = selected();
    if (act) {
      const a = act.dataset.act;
      const rowId = (act.closest("[data-id]") || {}).dataset?.id;
      if (a === "wiki") return;
      e.preventDefault();
      if (a === "new") return createLoadout();
      if (a === "equip") return equip(rowId || l.id);
      if (a === "dup") return duplicateLoadout(rowId || l.id);
      if (a === "delete") return deleteLoadout(rowId || l.id);
      if (a === "up" || a === "down") return moveLoadout(rowId, a === "up" ? -1 : 1);
      if (a === "open") return select(rowId, "detail");
      if (a === "compare") { state.compare = [l.id, null]; state.view = "compare"; save(); return render(); }
      if (a === "swap") { state.compare.reverse(); save(); return render(); }
      if (a === "clear") {
        if (confirm(`Empty every slot in "${l.name}"?`)) { l.slots = {}; touch(l); save(); render(); }
        return;
      }
      if (a === "unslot") {
        e.stopPropagation();
        const key = act.closest(".slot").dataset.slot;
        delete l.slots[key]; touch(l); save(); render();
        return;
      }
    }
    const slot = e.target.closest(".slot");
    if (slot) return openPicker(slot.dataset.slot);
    const card = e.target.closest(".card");
    if (card) return select(card.dataset.id, "detail");
  });
  main.addEventListener("keydown", e => {
    if (e.key !== "Enter" && e.key !== " ") return;
    const slot = e.target.closest(".slot");
    const card = e.target.closest(".card");
    if (slot && e.target === slot) { e.preventDefault(); openPicker(slot.dataset.slot); }
    else if (card && e.target === card) { e.preventDefault(); select(card.dataset.id, "detail"); }
    else if ((e.key === "Delete" || e.key === "Backspace") && slot) { /* handled below */ }
  });
  main.addEventListener("input", e => {
    const f = e.target.dataset.field;
    const l = selected();
    if (!f || !l) return;
    if (f === "tags") l.tags = e.target.value.split(",").map(t => t.trim()).filter(Boolean);
    else l[f] = e.target.value;
    touch(l); save(); renderSidebar();
  });
  main.addEventListener("change", e => {
    const i = e.target.dataset.cmp;
    if (i !== undefined) { state.compare[+i] = e.target.value; save(); render(); }
    if (e.target.dataset.field === "name" && !e.target.value.trim()) {
      const l = selected(); l.name = "Untitled loadout"; save(); render();
    }
  });

  // ---------- item picker ----------
  let pickerSlot = null;
  const picker = $("#picker");

  function openPicker(slotKey) {
    pickerSlot = SLOT_LIST.find(s => s.key === slotKey);
    $("#picker-title").textContent = `Choose ${pickerSlot.label}`;
    $("#picker-search").value = "";
    renderPicker();
    picker.showModal();
    $("#picker-search").focus();
  }

  function renderPicker() {
    const l = selected();
    const cur = l.slots[pickerSlot.key];
    const q = $("#picker-search").value.trim().toLowerCase();
    // Items already used in a sibling slot of the same type (e.g. other curios) are marked
    const used = new Set(SLOT_LIST.filter(s => s.cat === pickerSlot.cat && s.key !== pickerSlot.key)
      .map(s => l.slots[s.key] && l.slots[s.key].name).filter(Boolean));
    const items = itemsFor(pickerSlot.cat).filter(it => !q || it.name.toLowerCase().includes(q));
    $("#picker-grid").innerHTML = items.map(it => {
      const ref = { cat: pickerSlot.cat, name: it.name, cid: it.cid };
      return `<button type="button" class="pick ${cur && cur.name === it.name ? "current" : ""}" data-name="${esc(it.name)}" ${it.cid ? `data-cid="${it.cid}"` : ""}>
        <span class="pick-tools">
          <span data-tool="img" title="Upload your own image for this item" role="button">🖼</span>
          ${state.imageOverrides[`${pickerSlot.cat}|${it.name}`] ? '<span data-tool="reset" title="Use wiki image again" role="button">↺</span>' : ""}
          ${it.custom ? '<span data-tool="del" title="Delete custom item" role="button">🗑</span>' : ""}
        </span>
        ${thumb(ref)}
        <span>${esc(it.name)}</span>
        ${it.custom ? '<span class="custom-badge">custom</span>' : ""}
        ${used.has(it.name) ? '<span class="custom-badge" style="color:var(--muted)">in another slot</span>' : ""}
      </button>`;
    }).join("") || `<p class="hint">No items match. Use “+ Custom item” to add your own.</p>`;
  }

  $("#picker-search").addEventListener("input", renderPicker);
  $("#picker-search").addEventListener("keydown", e => {
    // Enter picks the first match
    if (e.key === "Enter") { e.preventDefault(); const first = $("#picker-grid .pick"); if (first) first.click(); }
  });
  document.querySelectorAll("[data-close]").forEach(b => b.addEventListener("click", () => b.closest("dialog").close()));
  $("#picker-grid").addEventListener("click", async e => {
    const btn = e.target.closest(".pick");
    if (!btn) return;
    const name = btn.dataset.name;
    const cid = btn.dataset.cid;
    const tool = e.target.closest("[data-tool]");
    const key = `${pickerSlot.cat}|${name}`;
    if (tool) {
      e.stopPropagation();
      if (tool.dataset.tool === "img") {
        const file = await pickImageFile();
        if (!file) return;
        try {
          const url = await readImage(file);
          if (cid) state.customItems.find(c => c.id === cid).img = url;
          else state.imageOverrides[key] = url;
          save(); renderPicker(); render(); toast("Image updated.");
        } catch (err) { toast(err.message); }
      } else if (tool.dataset.tool === "reset") {
        delete state.imageOverrides[key]; save(); renderPicker(); render();
      } else if (tool.dataset.tool === "del") {
        if (!confirm(`Delete custom item "${name}"? Loadouts using it will keep the name but lose the image.`)) return;
        state.customItems = state.customItems.filter(c => c.id !== cid);
        save(); renderPicker(); render();
      }
      return;
    }
    const l = selected();
    l.slots[pickerSlot.key] = cid ? { cat: pickerSlot.cat, name, cid } : { cat: pickerSlot.cat, name };
    touch(l); save(); picker.close(); render();
  });
  $("#picker-clear").addEventListener("click", () => {
    const l = selected();
    delete l.slots[pickerSlot.key]; touch(l); save(); picker.close(); render();
  });
  $("#picker-custom").addEventListener("click", () => openCustom(pickerSlot.cat));

  // ---------- custom item dialog ----------
  const custom = $("#custom");
  let customImg = "";
  $("#custom-cat").innerHTML = Object.entries(CATS).map(([k, v]) => `<option value="${k}">${esc(v.label)}</option>`).join("");

  function openCustom(cat) {
    customImg = "";
    $("#custom-name").value = $("#picker-search").value.trim();
    $("#custom-cat").value = cat;
    $("#custom-file").value = "";
    $("#custom-preview").hidden = true;
    custom.showModal();
    $("#custom-name").focus();
  }
  $("#custom-file").addEventListener("change", async e => {
    try {
      customImg = await readImage(e.target.files[0]);
      $("#custom-preview").src = customImg;
      $("#custom-preview").hidden = false;
    } catch (err) { toast(err.message); }
  });
  $("#custom-form").addEventListener("submit", e => {
    if (e.submitter && e.submitter.value !== "save") return;
    const name = $("#custom-name").value.trim();
    if (!name) { e.preventDefault(); return; }
    const cat = $("#custom-cat").value;
    const item = { id: uid(), name, cat, img: customImg };
    state.customItems.push(item);
    // If opened from a slot of the same type, put the new item straight into it.
    if (picker.open && pickerSlot && pickerSlot.cat === cat) {
      const l = selected();
      l.slots[pickerSlot.key] = { cat, name, cid: item.id };
      touch(l);
      picker.close();
    }
    save(); render();
    if (picker.open) renderPicker();
    toast(`Added custom ${CATS[cat].label.toLowerCase()} “${name}”.`);
  });

  // ---------- top bar ----------
  document.querySelectorAll(".views button").forEach(b => b.addEventListener("click", () => {
    state.view = b.dataset.view; save(); render();
  }));
  $("#btn-new").addEventListener("click", createLoadout);
  $("#side-search").addEventListener("input", renderSidebar);
  $("#btn-images").addEventListener("click", refreshWikiImages);

  $("#btn-export").addEventListener("click", () => Store.download(state));

  $("#file-import").addEventListener("change", async e => {
    const file = e.target.files[0];
    e.target.value = "";
    if (!file) return;
    try {
      const { data, warnings } = Store.fromFile(JSON.parse(await file.text()));
      if (!data.loadouts.length) throw new Error("No loadouts found in that file.");
      const replace = state.loadouts.length && confirm("Replace your current loadouts?\nOK = replace, Cancel = add them alongside.");
      if (replace) {
        applyData(data);
      } else {
        const ids = new Set(state.loadouts.map(l => l.id));
        state.loadouts = state.loadouts.concat(data.loadouts.map(l => (ids.has(l.id) ? { ...l, id: uid() } : l)));
        const known = new Set(state.customItems.map(c => `${c.cat}|${c.name}`));
        for (const c of data.customItems) if (!known.has(`${c.cat}|${c.name}`)) state.customItems.push(c);
        Object.assign(state.imageOverrides, data.imageOverrides);
      }
      state.selectedId = data.loadouts[0].id;
      save(); render();
      toast(`Imported ${data.loadouts.length} loadout(s).${warnings.length ? ` ${warnings.length} warning(s) in the console.` : ""}`);
      warnings.forEach(w => console.warn(w));
    } catch (err) {
      toast(`Import failed: ${err.message}`);
    }
  });

  // Keyboard: 1–9 select loadout, N new, Shift+1–9 equip
  document.addEventListener("keydown", e => {
    if (e.target.closest("input, textarea, select, dialog") || e.ctrlKey || e.metaKey || e.altKey) return;
    const m = /^Digit([1-9])$/.exec(e.code);
    if (m) {
      const l = state.loadouts[+m[1] - 1];
      if (!l) return;
      if (e.shiftKey) equip(l.id); else select(l.id);
    } else if (e.key === "n" || e.key === "N") {
      e.preventDefault(); createLoadout();
    }
  });

  // ---------- start-up ----------
  const MODE_TEXT = {
    file: ["Saving to data/loadouts.json", "Every change is written to data/loadouts.json. Edits made to that file directly appear here within 2 seconds."],
    static: ["Saved in this browser", "Loaded from data/loadouts.json. Changes are kept in this browser; use “Download loadouts.json” and commit it to make them permanent."],
    local: ["Saved in this browser", "Opened straight from disk, so loadouts.json can't be read. Run start.bat to save to the file."],
  };

  async function boot() {
    const slotCounts = {};
    for (const s of SLOT_LIST) slotCounts[s.cat] = (slotCounts[s.cat] || 0) + 1;
    const result = await Store.init({
      slots: slotCounts,
      onStatus: msg => setStatus(msg),
      onExternalChange: ({ data, warnings }) => {
        applyData(data);
        render();
        if (picker.open) renderPicker();
        warnings.forEach(w => console.warn(w));
        setStatus(warnings.length ? `loadouts.json: ${warnings.join("; ")}` : null,
          warnings.length ? [{ label: "Dismiss", run: () => setStatus(null) }] : []);
        toast("Reloaded loadouts.json.");
      },
    });
    const { view, selectedId, compare, wikiImages } = result.ui;
    Object.assign(state, { view: view || "detail", selectedId, compare: compare || [null, null], wikiImages: wikiImages || {} });
    applyData(result.data);
    const [label, tip] = MODE_TEXT[result.mode];
    $("#mode").textContent = label;
    $("#mode").title = tip;
    $("#mode").dataset.mode = result.mode;
    render();
    result.warnings.forEach(w => console.warn(w));
    if (result.error) setStatus(`${result.error}. Fix it and the app reloads on its own; edits here won't save until then.`);
    else if (result.warnings.length) setStatus(`loadouts.json: ${result.warnings.join("; ")}`, [{ label: "Dismiss", run: () => setStatus(null) }]);
    else if (result.newerFile) {
      setStatus("The published loadouts.json has changed since you last edited here.", [
        { label: "Load published version", run: () => { applyData(Store.useFile(result.fileText).data); setStatus(null); render(); } },
        { label: "Keep mine", run: () => { save(); setStatus(null); } },
      ]);
    }
  }

  boot();
})();
