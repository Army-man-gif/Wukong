/* Wukong Loadout Presetter: all state lives in localStorage, no server needed. */
(() => {
  "use strict";

  const STORE_KEY = "wukong-loadouts-v1";
  const CATALOG = window.WUKONG_CATALOG || {};
  const RELIC_TALENTS = window.WUKONG_RELIC_TALENTS || {};   // data/relics.js: { relic: [{ name, effect }] x3 }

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
    keyitem: { label: "Key item", src: "keyitem" },
    consumable: { label: "Consumable", src: "consumable" },
  };

  const GROUPS = [
    { title: "Weapon", slots: [["weapon", 1]] },
    { title: "Armor", slots: [["headgear", 1], ["chest", 1], ["arms", 1], ["legs", 1]] },
    { title: "Gourd & Drinks", slots: [["gourd", 1], ["drink", 1], ["soak", 4]] },
    { title: "Curios", slots: [["curio", 5]] },
    { title: "Vessel & Spirit", slots: [["vessel", 1], ["spirit", 1]] },
    { title: "Spells", slots: [["transformation", 1], ["spell", 4]] },
    { title: "Relics", slots: [["relic", 6]] },
    { title: "Items used", slots: [["keyitem", 2], ["consumable", 4]] },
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
    view: "grid",
    compare: [null, null],
    customItems: [],      // { id, name, cat, img }
    imageOverrides: {},   // "cat|name" -> dataURL (user-uploaded art for wiki items)
    wikiImages: {},       // "name" -> url (looked up at runtime)
    phaseSel: {},         // loadout id -> phase index being viewed (not saved)
    editing: {},          // which text panels are in edit mode (not saved)
    cut: null,            // picking slots to copy: { id: loadout id, pi: phase index, keys: [], withText } (not saved)
  });

  // All reads/writes of loadouts go through js/store.js (data/loadouts.json).
  const Store = window.WukongStore;
  let state = defaultState();

  function applyData(data) {
    state.loadouts = data.loadouts;
    state.customItems = data.customItems;
    state.imageOverrides = data.imageOverrides;
    state.itemGates = data.itemGates || {};
    state.equippedId = data.equippedId;
    if (!byId(state.selectedId)) state.selectedId = (state.loadouts[0] || {}).id || null;
  }

  function save() { Store.save(state); }

  // ---------- favorites ----------
  // Builds starred with ♥, kept in this browser only (by build id), separate from the build data,
  // so "Reset builds" keeps them.
  const FAV_KEY = "wukong-favorites-v1";
  const favs = (() => { try { return new Set(JSON.parse(localStorage.getItem(FAV_KEY)) || []); } catch { return new Set(); } })();
  const isFav = id => favs.has(id);
  function toggleFav(id) {
    const l = byId(id);
    if (!l) return;
    if (favs.has(id)) favs.delete(id); else favs.add(id);
    try { localStorage.setItem(FAV_KEY, JSON.stringify([...favs])); } catch { /* full */ }
    render();
    toast(favs.has(id) ? `Added "${l.name}" to Favorites.` : `Removed "${l.name}" from Favorites.`);
  }
  const favBtn = (id, label) => `<button class="fav-btn ${isFav(id) ? "on" : ""}" data-act="fav" aria-pressed="${isFav(id)}"
    title="${isFav(id) ? "Remove from Favorites" : "Add to Favorites"}">${isFav(id) ? "♥" : "♡"}${label ? " Favorite" : ""}</button>`;

  // Static site: drop this browser's edits and go back to the published builds.
  function resetBuilds() {
    if (!confirm("Reset to the published builds?\nEvery edit you made in this browser is removed. Your favorites are kept.")) return;
    const r = Store.reset();
    if (!r) return;
    applyData(r.data);
    setStatus(null);
    render();
    toast("Back to the published builds.");
  }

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
      phases: [newPhase("Main")], alternatives: [], relicOptions: {}, created: Date.now(), updated: Date.now(),
    };
  }

  // ---------- relic talents ----------
  // Each relic has 3 talents. NG lets you have 1 per relic, NG+1 two, NG+2 and later all 3.
  // Nothing is enforced: the player ticks what they have, and we only point out a mismatch
  // with the build's "Available from" NG cycle. Saved per build as { relicName: [talent, ...] }.
  const talentsAllowed = ng => (ng >= 2 ? 3 : ng + 1);
  const relicsInPhase = ph => {
    const out = [];
    for (let i = 0; i < 6; i++) {
      const r = ph.slots[`relic.${i}`];
      if (r && RELIC_TALENTS[r.name] && !out.includes(r.name)) out.push(r.name);
    }
    return out;
  };
  const buildRelics = l => [...new Set(l.phases.flatMap(relicsInPhase))];
  const pickedTalents = (l, relic) => {
    const known = (RELIC_TALENTS[relic] || []).map(t => t.name);
    return ((l.relicOptions || {})[relic] || []).filter(t => known.includes(t));
  };
  const talentEffect = (relic, name) => ((RELIC_TALENTS[relic] || []).find(t => t.name === name) || {}).effect || "";
  // NG cycle the build's picks need (0 = NG), or -1 if nothing is picked.
  const talentsNg = l => Math.max(-1, ...buildRelics(l).map(r => pickedTalents(l, r).length - 1));

  function relicTalentsHtml(l) {
    const relics = relicsInPhase(phaseOf(l));
    const g = l.gating || {};
    const ng = g.ng === undefined || g.ng === null || g.ng === "" ? null : +g.ng;
    const need = talentsNg(l);
    const warn = ng !== null && need > ng
      ? `<p class="hint relic-warn">Some relics have ${need + 1} talents ticked, which needs ${(NG_LABELS[Math.min(need, 2)] || "")}${need >= 2 ? " or later" : ""}, but this build is set to ${NG_LABELS[ng] || ""}.</p>` : "";
    return `<section class="group relic-talents-editor">
      <h3>Relic talents</h3>
      <p class="hint">Tick the talents you've unlocked for each relic. NG: 1 per relic · NG+1: 2 · NG+2 and later: all 3.</p>
      ${warn}
      ${relics.length ? `<div class="relic-rows">${relics.map(r => {
        const picked = pickedTalents(l, r);
        return `<div class="relic-row">
          <div class="relic-head">${thumb({ cat: "relic", name: r }, "sm")}<b>${esc(r)}</b><span class="relic-count">${picked.length}/3</span></div>
          <div class="relic-opts">${RELIC_TALENTS[r].map(t => `<label class="relic-opt ${picked.includes(t.name) ? "on" : ""}" title="${esc(t.effect)}">
            <input type="checkbox" data-relic="${esc(r)}" data-talent="${esc(t.name)}" ${picked.includes(t.name) ? "checked" : ""}>
            <span><span class="relic-opt-name">${esc(t.name)}</span><span class="relic-opt-effect">${esc(t.effect)}</span></span>
          </label>`).join("")}</div>
        </div>`;
      }).join("")}</div>` : '<p class="hint empty-panel">Equip a relic in the Relics slots above to pick its talents.</p>'}
    </section>`;
  }

  // Compact "Relic: Talent, Talent" chips for the Grid and List views.
  function relicTalentChips(l) {
    const rows = buildRelics(l).map(r => [r, pickedTalents(l, r)]).filter(([, t]) => t.length);
    if (!rows.length) return "";
    return `<div class="relic-chips">${rows.map(([r, ts]) =>
      `<span class="relic-chip" title="${esc(ts.map(t => `${t}: ${talentEffect(r, t)}`).join("\n"))}"><b>${esc(r)}</b> ${esc(ts.join(", "))}</span>`).join("")}</div>`;
  }

  const byId = id => state.loadouts.find(l => l.id === id);
  // In the Admin tab, the build being reviewed stands in for the selected loadout, so the
  // Editor's slots, picker, phases and text panels all edit it (it is never saved to your loadouts).
  const reviewing = () => (state.view === "admin" && window.WukongCommunity && window.WukongCommunity.reviewing()) || null;
  const selected = () => reviewing() || byId(state.selectedId) || state.loadouts[0] || null;
  const touch = l => { l.updated = Date.now(); };

  // ---------- phases ----------
  // Each loadout has one or more phases (e.g. Setup -> Active), each with its own slots and steps.
  function newPhase(name, slots = {}, na = []) { return { id: uid(), name, slots, na, steps: [], notes: "" }; }
  // Slot keys marked "not relevant to this build" in a phase (stored as "none" in loadouts.json).
  const naOf = ph => (ph.na = ph.na || []);
  const isNa = (ph, key) => naOf(ph).includes(key);
  const setNa = (ph, key, on) => { ph.na = naOf(ph).filter(k => k !== key); if (on) ph.na.push(key); };
  // Slots that are tagged not relevant and have nothing in them don't count towards "x/y filled".
  const naEmpty = ph => naOf(ph).filter(k => !ph.slots[k]).length;

  // ---------- gating: when a build / phase / item becomes available ----------
  const NG_LABELS = ["NG", "NG+1", "NG+2", "NG+3"];
  const gateParts = g => {
    if (!g) return [];
    const out = [];
    if (g.chapter) out.push(`Ch ${g.chapter}+`);
    if (g.ng !== undefined && g.ng !== null && g.ng !== "") out.push(NG_LABELS[+g.ng] || `NG+${g.ng}`);
    if (g.secret) out.push(`🔒 ${g.secret}`);
    return out;
  };
  // Latest chapter / NG cycle any item in the build needs, from itemGates.
  function itemGateSummary(l) {
    let chapter = 0, ng = -1;
    const names = [];
    for (const ph of l.phases) for (const [key, ref] of Object.entries(ph.slots)) {
      const g = ref && !isNa(ph, key) && (state.itemGates || {})[ref.name];
      if (!g) continue;
      if (+g.chapter > chapter) chapter = +g.chapter;
      if (g.ng !== undefined && g.ng !== null && g.ng !== "" && +g.ng > ng) ng = +g.ng;
      names.push(ref.name);
    }
    return { chapter, ng, names: [...new Set(names)] };
  }
  // Items that only come from a Gauntlet challenge (itemGates with a secret mentioning one).
  const isGauntletItem = name => /gauntlet/i.test(((state.itemGates || {})[name] || {}).secret || "");
  const gateTitle = g => `Available: ${gateParts(g).join(", ")}${g && g.note ? ` (${g.note})` : ""}`;
  // The chip shown on an item: the lock (secret) first, as that's the hardest requirement.
  const gateBadge = (g, cls) => {
    const parts = gateParts(g);
    if (!parts.length) return "";
    const lead = parts.find(p => p.startsWith("🔒")) || parts[0];
    return `<span class="${cls}" title="${esc(gateTitle(g))}">${esc(lead)}</span>`;
  };
  const GAUNTLET_INFO = "Some weapons in these builds can only be obtained through Gauntlet challenges. Gauntlets only appear once you start New Game+, and each gauntlet only shows up in Gauntlet Challenge mode if you've already beaten all of its bosses in your playthrough.";
  function gauntletBanner(names, dismissible) {
    if (!names.length) return "";
    if (dismissible && localStorage.getItem("wukong-gauntlet-note-hidden")) return "";
    return `<div class="gauntlet-note" role="note">
      <span class="gauntlet-lock" aria-hidden="true">🔒</span>
      <div><b>Gauntlet weapons${names.length ? `: ${esc(names.join(", "))}` : ""}.</b> ${esc(GAUNTLET_INFO)}</div>
      ${dismissible ? '<button class="icon" data-act="hide-gauntlet-note" title="Hide this note" aria-label="Hide this note">✕</button>' : ""}
    </div>`;
  }
  const gauntletItemsIn = l => [...new Set(l.phases.flatMap(ph => Object.entries(ph.slots)
    .filter(([key, ref]) => ref && !isNa(ph, key) && isGauntletItem(ref.name)).map(([, ref]) => ref.name)))];

  function gateChips(g, cls = "") {
    const parts = gateParts(g);
    return parts.length ? `<span class="gates ${cls}">${parts.map(p => `<span class="gate">${esc(p)}</span>`).join("")}</span>` : "";
  }
  const phaseIndex = l => Math.min(state.phaseSel[l.id] || 0, l.phases.length - 1);
  const phaseOf = l => l.phases[phaseIndex(l)];
  const S = l => phaseOf(l).slots;                       // slots of the phase being edited
  const F = l => l.phases[l.phases.length - 1].slots;    // final phase: what the build ends up as

  // Put a picked item where the picker was opened for: a slot, or an alternative.
  function pickInto(l, ref) {
    const alt = pickerSlot.alt;
    if (!alt) { S(l)[pickerSlot.key] = ref; return; }
    const existing = alt.id && l.alternatives.find(a => a.id === alt.id);
    if (existing) Object.assign(existing, { slot: ref.cat, item: ref.name, cid: ref.cid });
    else l.alternatives.push({ id: uid(), slot: ref.cat, item: ref.name, cid: ref.cid, note: "", group: "" });
  }

  // ---------- items & images ----------
  const catalogIndex = {};
  const catalogByName = {};   // cat -> Map(name -> item): O(1) image / wiki lookups for every thumbnail
  for (const [cat, def] of Object.entries(CATS)) {
    catalogIndex[cat] = (CATALOG[def.src] || []).filter(it => !def.filter || def.filter(it.name));
    catalogByName[cat] = new Map(catalogIndex[cat].map(it => [it.name, it]));
  }
  // Custom items indexed by id and by "cat|name". Rebuilt only when the list is replaced or grows/shrinks
  // (items are added with push and removed with filter; an image change edits the same object).
  let customIdx = { arr: null, len: -1, byId: new Map(), byKey: new Map() };
  function customIndex() {
    const arr = state.customItems;
    if (customIdx.arr !== arr || customIdx.len !== arr.length) {
      customIdx = { arr, len: arr.length, byId: new Map(arr.map(c => [c.id, c])), byKey: new Map(arr.map(c => [`${c.cat}|${c.name}`, c])) };
    }
    return customIdx;
  }

  function itemsFor(cat) {
    const custom = state.customItems.filter(c => c.cat === cat).map(c => ({ name: c.name, cid: c.id, custom: true }));
    return [...custom, ...catalogIndex[cat]];
  }

  function imageFor(ref) {
    if (!ref) return "";
    const ov = state.imageOverrides[`${ref.cat}|${ref.name}`];
    if (ov) return ov;
    const ci = customIndex();
    const c = (ref.cid && ci.byId.get(ref.cid)) || ci.byKey.get(`${ref.cat}|${ref.name}`);
    if (c && c.img) return c.img;
    const hit = catalogByName[ref.cat] && catalogByName[ref.cat].get(ref.name);
    return (hit && hit.img) || state.wikiImages[ref.name] || "";
  }

  function wikiLink(ref) {
    const hit = ref && catalogByName[ref.cat] && catalogByName[ref.cat].get(ref.name);
    return hit ? hit.wiki : "";
  }

  function thumb(ref, cls = "") {
    const src = imageFor(ref);
    const name = ref ? ref.name : "";
    if (!src) return `<span class="thumb ${cls}" aria-hidden="true">${esc(name ? initials(name) : "+")}</span>`;
    return `<img class="thumb ${cls}" src="${esc(src)}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer" data-initials="${esc(initials(name))}">`;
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
    const items = state.loadouts.map((l, pos) => ({ l, pos }))
      .filter(({ l }) => !q || l.name.toLowerCase().includes(q) || l.tags.some(t => t.toLowerCase().includes(q)));
    list.innerHTML = items.map(({ l, pos }) => {
      const n = Object.values(F(l)).filter(Boolean).length;
      const na = naEmpty(l.phases[l.phases.length - 1]);
      return `<li class="loadout-item ${l.id === state.selectedId ? "selected" : ""}" draggable="${q ? "false" : "true"}" data-id="${esc(l.id)}" tabindex="0">
        <span class="swatch" style="background:${esc(l.color)}"></span>
        <div class="li-body">
          <div class="li-name">${pos < 9 ? `<span style="color:var(--muted)">${pos + 1}.</span> ` : ""}${esc(l.name)}${isFav(l.id) ? '<span class="fav-mark" title="Favorite">♥</span>' : ""}${l.id === state.equippedId ? '<span class="equipped-badge" title="Equipped">★ equipped</span>' : ""}</div>
          <div class="li-meta">${n}/${SLOT_LIST.length - na} slots${l.tags.length ? " · " + esc(l.tags.join(", ")) : ""}</div>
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
  let dropMark = null;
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
    // dragover fires many times a second: only touch the DOM when the drop marker actually moves.
    const r = li.getBoundingClientRect();
    const cls = e.clientY > r.top + r.height / 2 ? "drop-after" : "drop-before";
    if (dropMark && dropMark.li === li && dropMark.cls === cls) return;
    if (dropMark) dropMark.li.classList.remove(dropMark.cls);
    li.classList.add(cls);
    dropMark = { li, cls };
  });
  list.addEventListener("dragleave", e => {
    const li = e.target.closest(".loadout-item");
    if (li && !li.contains(e.relatedTarget)) { li.classList.remove("drop-before", "drop-after"); if (dropMark && dropMark.li === li) dropMark = null; }
  });
  list.addEventListener("drop", e => {
    const li = e.target.closest(".loadout-item");
    if (!li || !dragId) return;
    e.preventDefault();
    moveLoadoutTo(dragId, li.dataset.id, li.classList.contains("drop-after"));
    dragId = null;
  });
  list.addEventListener("dragend", () => {
    dragId = null; dropMark = null;
    list.querySelectorAll(".dragging,.drop-before,.drop-after").forEach(x => x.classList.remove("dragging", "drop-before", "drop-after"));
  });

  // ---------- views ----------
  function render() {
    document.querySelectorAll(".views button").forEach(b => b.setAttribute("aria-selected", String(b.dataset.view === state.view)));
    renderSidebar();
    const main = $("#main");
    if (state.view !== "admin") window.WukongCommunity.lock();   // leaving Admin signs you out
    if (state.view === "guides") return window.WukongGuides.render(main);
    const community = { submit: renderSubmit, feedback: renderFeedback, admin: renderAdmin }[state.view];
    if (community) return community(main);
    if (!state.loadouts.length) {
      main.innerHTML = `<div class="empty"><h2>No loadouts yet</h2><p>Make your first build for the Destined One.</p>
        <button class="primary" data-act="new">+ Create loadout</button></div>`;
      return;
    }
    ({ detail: renderDetail, grid: renderGrid, favorites: renderFavorites, list: renderList, compare: renderCompare }[state.view] || renderDetail)(main);
  }

  function renderDetail(main) {
    const l = selected();
    if (!l) return;
    state.selectedId = l.id;
    main.innerHTML = detailHtml(l, false);
  }

  // The Editor's full build view. review = true leaves out the warning banner and the
  // equip / duplicate / compare / submit / delete buttons (used by the Admin review panel).
  function detailHtml(l, review) {
    const isEq = l.id === state.equippedId;
    const pi = phaseIndex(l);
    const ph = l.phases[pi];
    const prev = pi > 0 ? l.phases[pi - 1] : null;
    const multi = l.phases.length > 1;
    return `
      ${!review && Store.mode === "static" && !localStorage.getItem("wukong-edit-note-hidden") ? `<div class="edit-warning" role="note">
        <button class="icon" data-act="hide-edit-note" title="Got it, hide this note" aria-label="Hide this note">✕</button>
        <b>Your edits are saved in this browser only.</b> They stay after a refresh, but nobody else sees them until you send them from
        <a href="#" data-act="go-submit">Submit for review</a> and an admin approves them.
        <a href="#" data-act="reset-builds">Reset builds</a> to go back to the published ones.
      </div>` : ""}
      ${gauntletBanner(gauntletItemsIn(l), false)}
      <div class="editor-head">
        <div class="title-block">
          <input class="name-input" data-field="name" value="${esc(l.name)}" maxlength="80" aria-label="Loadout name">
          <div class="meta-row">
            <input type="color" data-field="color" value="${esc(l.color)}" title="Accent colour" aria-label="Accent colour">
            <input class="search tag-input" data-field="tags" value="${esc(l.tags.join(", "))}" placeholder="Tags, comma separated (e.g. tank, cheese, poison)" aria-label="Tags">
            ${tagChips(l.tags)}
          </div>
          ${gateEditor(l)}
        </div>
        ${review ? "" : `<div class="editor-actions">
          <button class="equipped-btn ${isEq ? "on" : ""}" data-act="equip">${isEq ? "★ Equipped" : "☆ Equip"}</button>
          ${favBtn(l.id, true)}
          <button data-act="dup">Duplicate</button>
          <button data-act="compare">Compare</button>
          <button data-act="share" title="Send this build to the community review queue">Submit</button>
          <button class="danger" data-act="delete">Delete</button>
        </div>`}
      </div>

      <nav class="phase-bar" aria-label="Phases">
        <span class="phase-label">${multi ? "Phases" : "Phase"}</span>
        ${l.phases.map((p, i) => `${i ? '<span class="phase-arrow" aria-hidden="true">→</span>' : ""}
          <button class="phase-tab ${i === pi ? "on" : ""}" data-act="phase" data-i="${i}" aria-pressed="${i === pi}">
            <span class="phase-num">${i + 1}</span>${esc(p.name)}</button>`).join("")}
        <button class="ghost phase-add" data-act="phase-add" title="Add a phase that starts as a copy of this one">+ Next phase</button>
      </nav>

      <div class="editor-body">
        <div class="editor-main">
          <div class="phase-head">
            <input class="phase-name" data-pfield="name" value="${esc(ph.name)}" maxlength="40" aria-label="Phase name">
            ${prev ? `<span class="hint">Highlighted slots changed since “${esc(prev.name)}”.</span>` : ""}
            <span class="spacer"></span>
            ${review ? "" : `<span class="clip-btns" role="group" aria-label="Copy and paste">
              <button data-act="clip-phase" title="Copy this whole phase (slots, steps, notes) to your clips">⧉ Copy phase</button>
              <button data-act="cut-start" title="Pick some slots of this phase to copy, e.g. just the curios or the setup gear">✂ Copy some slots</button>
              <button data-act="open-clips" title="Paste a copied phase or slots here, as a new phase, or as a new build">📋 Paste${Clips.all().length ? ` <span class="clip-count">${Clips.all().length}</span>` : ""}</button>
            </span>`}
            <button data-act="na-all" title="Mark every slot that isn't filled yet as not relevant to this build">Empty → not relevant</button>
            <button data-act="clear">Clear this phase</button>
            ${multi ? '<button class="danger" data-act="phase-del">Delete phase</button>' : ""}
          </div>
          ${multi ? phaseGateEditor(ph) : ""}
          ${cutting(l) ? cutBar(l) : ""}
          <div class="groups ${cutting(l) ? "cut-mode" : ""}">
            ${GROUPS.map(g => `<section class="group"><h3>${cutting(l) ? `<button class="cut-group" data-act="cut-group" data-g="${esc(g.title)}" title="Pick or unpick every ${esc(g.title)} slot">${esc(g.title)} <span aria-hidden="true">☐</span></button>` : esc(g.title)}</h3><div class="slots">
              ${SLOT_LIST.filter(s => s.group === g.title).map(s => slotHtml(l, s, prev)).join("")}
            </div></section>`).join("")}
          </div>
          ${relicTalentsHtml(l)}
        </div>

        <aside class="editor-side">
          ${textPanel("steps", `Steps · ${esc(ph.name)}`, ph.steps, "One step per line, in order. E.g.\nUse Incense Trail Talisman to trigger the glitch\nSwap Preservation Orb for Back Scratcher", true)}
          ${textPanel("pnotes", `Notes · ${esc(ph.name)}`, ph.notes ? ph.notes.split("\n") : [], "Anything specific to this phase.", false)}
          ${review ? "" : window.WukongSynergy.html(synergyCtx(), l, ph)}
        </aside>
      </div>

      ${altSection(l)}

      ${textPanel("notes", "Build notes", l.notes ? l.notes.split("\n") : [], "Why it works, boss matchups, variants. One point per line.", false, "wide")}`;
  }

  // ---------- clips: copy a phase or some of its slots, paste them anywhere (js/clips.js) ----------
  const Clips = window.WukongClips;
  const clipCtx = () => ({ state, SLOT_LIST, newPhase, newLoadout });
  const synergyCtx = () => ({ state, SLOT_LIST, CATS, esc, thumb, wikiLink });
  const cutting = l => !!(state.cut && l && state.cut.id === l.id && state.cut.pi === phaseIndex(l));

  function cutBar(l) {
    const n = state.cut.keys.length;
    return `<div class="cut-bar" role="region" aria-label="Pick slots to copy">
      <b>Pick the slots to copy.</b> <span class="hint">Click slots, or a group title for the whole group.</span>
      <span class="spacer"></span>
      <label class="cut-text"><input type="checkbox" data-cuttext ${state.cut.withText ? "checked" : ""}> with steps &amp; notes</label>
      <button class="ghost small" data-act="cut-all">${n === SLOT_LIST.length ? "Pick none" : "Pick all"}</button>
      <button class="primary small" data-act="cut-copy" ${n ? "" : "disabled"}>Copy ${n} slot${n === 1 ? "" : "s"}</button>
      <button class="ghost small" data-act="cut-cancel">Cancel</button>
    </div>`;
  }

  function toggleCut(keys) {
    const cur = new Set(state.cut.keys);
    const allOn = keys.every(k => cur.has(k));
    keys.forEach(k => allOn ? cur.delete(k) : cur.add(k));
    state.cut.keys = SLOT_LIST.map(s => s.key).filter(k => cur.has(k));   // keep slot order
    render();
  }

  function saveClip(clip) {
    if (!clip.keys.length && !clip.steps.length && !clip.notes) return toast("Nothing to copy: those slots are empty.");
    if (!Clips.add(clip)) return toast("Browser storage is full: delete some clips first.");
    copyText(Clips.toText(clip), true);
    render();
    toast(`Copied “${clip.name}”. Use 📋 Paste in any build to put it there.`);
  }

  // Also put the clip on the system clipboard as text, so it can be pasted in another browser or sent.
  function copyText(text, quiet) {
    if (navigator.clipboard && window.isSecureContext) {
      navigator.clipboard.writeText(text).then(() => { if (!quiet) toast("Copied as text. Paste it into “Paste from text” anywhere."); },
        () => { if (!quiet) toast("Your browser blocked the clipboard. Select the text and copy it yourself."); });
      return true;
    }
    if (!quiet) toast("Clipboard isn't available here (needs https or localhost).");
    return false;
  }

  // ---------- clips dialog ----------
  const clipsDlg = $("#clips");
  function clipIcons(c) {
    const refs = c.keys.map(k => c.slots[k]).filter(Boolean);
    const more = refs.length > 14 ? `<span class="hint">+${refs.length - 14}</span>` : "";
    return refs.slice(0, 14).map(r => `<span title="${esc((CATS[r.cat] || {}).label || r.cat)}: ${esc(r.name)}">${thumb(r, "xs")}</span>`).join("") + more;
  }
  function renderClips() {
    const l = selected();
    const target = l && state.view === "detail" ? `“${esc(phaseOf(l).name)}” of “${esc(l.name)}”` : "";
    const list = Clips.all();
    $("#clips-target").innerHTML = target ? `Pasting into ${target}.` : "Open a build in the Editor to paste into it, or make a new build from a clip.";
    $("#clips-list").innerHTML = list.length ? list.map(c => {
      const filled = c.keys.filter(k => c.slots[k]).length;
      return `<li class="clip" data-cid="${esc(c.id)}">
        <div class="clip-head">
          <input class="clip-name" data-clipname value="${esc(c.name)}" maxlength="120" aria-label="Clip name">
          <span class="syn-kind">${c.kind === "phase" ? "Whole phase" : "Some slots"}</span>
        </div>
        <div class="clip-meta hint">From ${esc(c.from)} · ${filled} item${filled === 1 ? "" : "s"}${c.keys.length > filled ? `, ${c.keys.length - filled} not relevant` : ""}${c.steps.length ? ` · ${c.steps.length} step${c.steps.length === 1 ? "" : "s"}` : ""}${c.relicOptions ? " · relic talents" : ""}</div>
        <div class="icons">${clipIcons(c)}</div>
        <div class="clip-actions">
          ${target ? `<button class="primary small" data-clip="into">Paste into this phase</button>
          <button class="small" data-clip="phase">Paste as new phase</button>` : ""}
          <button class="small" data-clip="build">New build from it</button>
          <button class="ghost small" data-clip="text" title="Copy as text to send or paste in another browser">Copy as text</button>
          <button class="ghost small danger" data-clip="del" title="Delete this clip">Delete</button>
        </div>
      </li>`;
    }).join("") : '<li class="hint empty-panel">No clips yet. In the Editor, use ⧉ Copy phase or ✂ Copy some slots, or paste clip text below.</li>';
  }
  function openClips() {
    $("#clips-text").value = "";
    renderClips();
    clipsDlg.showModal();
  }
  $("#clips-list").addEventListener("click", e => {
    const b = e.target.closest("[data-clip]");
    if (!b) return;
    const c = Clips.get(b.closest("[data-cid]").dataset.cid);
    if (!c) return;
    const withText = $("#clips-with-text").checked;
    const how = b.dataset.clip;
    if (how === "text") return copyText(Clips.toText(c));
    if (how === "del") { if (confirm(`Delete the clip “${c.name}”?`)) { Clips.remove(c.id); renderClips(); render(); } return; }
    if (how === "build") {
      const l = Clips.newBuild(clipCtx(), c, { withText });
      state.loadouts.push(l);
      state.selectedId = l.id;
      state.view = "detail";
      clipsDlg.close(); save(); render();
      return toast(`Made “${l.name}” from the clip. Rename it at the top.`);
    }
    const l = selected();
    if (!l) return;
    if (how === "phase") {
      state.phaseSel[l.id] = Clips.pasteAsPhase(clipCtx(), l, phaseIndex(l), c, { withText });
      touch(l); clipsDlg.close(); save(); render();
      return toast(`Pasted “${c.name}” as a new phase.`);
    }
    const mode = c.kind === "phase" && $("#clips-mode").value === "over" ? "replace" : $("#clips-mode").value;
    const ph = phaseOf(l);
    const { placed, skipped } = Clips.pasteInto(clipCtx(), l, ph, c, { mode, withText });
    touch(l); clipsDlg.close(); save(); render();
    toast(`Pasted ${placed} slot${placed === 1 ? "" : "s"} into “${ph.name}”.${skipped ? ` ${skipped} didn't fit: no empty slot of that type.` : ""}`);
  });
  $("#clips-list").addEventListener("change", e => {
    if (!e.target.matches("[data-clipname]")) return;
    Clips.rename(e.target.closest("[data-cid]").dataset.cid, e.target.value.trim());
  });
  $("#clips-import").addEventListener("click", () => {
    try {
      const got = Clips.fromText(clipCtx(), $("#clips-text").value);
      got.reverse().forEach(c => Clips.add(c));
      $("#clips-text").value = "";
      renderClips(); render();
      toast(`Added ${got.length} clip${got.length === 1 ? "" : "s"}.`);
    } catch (err) { toast(err.message); }
  });

  // Build gating: chapter, NG cycle and any gauntlet/secret it needs.
  function chapterOpts(cur) {
    return `<option value="">—</option>${[1, 2, 3, 4, 5, 6].map(c => `<option value="${c}" ${+cur === c ? "selected" : ""}>Chapter ${c}</option>`).join("")}`;
  }
  function ngOpts(cur) {
    const has = cur !== undefined && cur !== null && cur !== "";
    return `<option value="">—</option>${NG_LABELS.map((n, i) => `<option value="${i}" ${has && +cur === i ? "selected" : ""}>${n}</option>`).join("")}`;
  }
  function gateEditor(l) {
    const g = l.gating || {};
    const items = itemGateSummary(l);
    const hints = [];
    if (items.chapter && items.chapter > (+g.chapter || 0)) hints.push(`items need Chapter ${items.chapter}+`);
    if (items.ng >= 0 && items.ng > (g.ng === undefined || g.ng === "" || g.ng === null ? -1 : +g.ng)) hints.push(`items need ${NG_LABELS[items.ng] || ""}`);
    return `<div class="meta-row gate-row">
      <span class="gate-label">Available from</span>
      <select data-gate="chapter" aria-label="Chapter the build becomes available">${chapterOpts(g.chapter)}</select>
      <select data-gate="ng" aria-label="New Game cycle the build needs">${ngOpts(g.ng)}</select>
      <input class="search gate-secret" data-gate="secret" value="${esc(g.secret || "")}" placeholder="Needs a gauntlet / secret? (blank if none)" aria-label="Gauntlet or secret required">
      ${hints.length ? `<span class="hint" title="${esc(items.names.join(", "))}">Heads up: ${esc(hints.join(", "))}</span>` : ""}
    </div>`;
  }
  function phaseGateEditor(ph) {
    const g = ph.gating || {};
    return `<div class="meta-row gate-row phase-gate">
      <span class="gate-label">This phase needs</span>
      <select data-pgate="chapter" aria-label="Chapter this phase needs">${chapterOpts(g.chapter)}</select>
      <select data-pgate="ng" aria-label="NG cycle this phase needs">${ngOpts(g.ng)}</select>
      <input class="search gate-secret" data-pgate="secret" value="${esc(g.secret || "")}" placeholder="Gauntlet / secret for this phase" aria-label="Gauntlet or secret this phase needs">
    </div>`;
  }

  // A read view that turns into a textarea when you click Edit.
  function textPanel(key, title, lines, placeholder, numbered, cls = "") {
    const editing = state.editing[key];
    const items = lines.filter(x => String(x).trim());
    const List = numbered ? "ol" : "ul";
    return `<section class="panel ${cls}" data-panel="${key}">
      <header><h3>${title}</h3><button class="ghost small" data-act="edit" data-key="${key}">${editing ? "Done" : "Edit"}</button></header>
      ${editing
        ? `<textarea data-text="${key}" rows="${Math.max(4, items.length + 2)}" placeholder="${esc(placeholder)}">${esc(items.join("\n"))}</textarea>
           <p class="hint">One ${numbered ? "step" : "point"} per line.</p>`
        : items.length
          ? `<${List} class="${numbered ? "steps" : "points"}">${items.map(t => `<li>${esc(t)}</li>`).join("")}</${List}>`
          : `<p class="hint empty-panel">Nothing yet. Click Edit to add.</p>`}
    </section>`;
  }

  function altSection(l) {
    const alts = l.alternatives || [];
    const groups = [...new Set(alts.map(a => a.group || "Alternatives"))];
    return `<section class="panel wide alts">
      <header><h3>Alternatives &amp; swaps</h3>
        <div class="alt-add">
          <select id="alt-cat" aria-label="Slot type for new alternative">${Object.entries(CATS).map(([k, v]) => `<option value="${k}">${esc(v.label)}</option>`).join("")}</select>
          <button class="ghost small" data-act="alt-add">+ Add</button>
        </div>
      </header>
      ${alts.length ? groups.map(g => `<div class="alt-group">
        <h4>${esc(g)}</h4>
        <div class="alt-list">${alts.filter(a => (a.group || "Alternatives") === g).map(a => {
          const ref = { cat: a.slot, name: a.item, cid: a.cid };
          return `<div class="alt" data-aid="${esc(a.id)}">
            <button class="alt-thumb" data-act="alt-pick" title="Change item">${thumb(ref, "sm")}</button>
            <div class="alt-body">
              <div class="alt-title"><span class="alt-slot">${esc((CATS[a.slot] || {}).label || a.slot)}</span> ${esc(a.item)}</div>
              <input class="alt-note" data-afield="note" value="${esc(a.note || "")}" placeholder="When or why to use it" aria-label="Note for ${esc(a.item)}">
            </div>
            <input class="alt-groupname" data-afield="group" value="${esc(a.group || "")}" placeholder="Group" title="Group (e.g. Full-defense variant)" aria-label="Group for ${esc(a.item)}">
            <button class="icon" data-act="alt-del" title="Remove" aria-label="Remove ${esc(a.item)}">✕</button>
          </div>`;
        }).join("")}</div></div>`).join("")
        : '<p class="hint empty-panel">Other staffs, spirits or armour that also work. Pick a slot type and click + Add.</p>'}
    </section>`;
  }

  function slotHtml(l, s, prev) {
    const ref = S(l)[s.key];
    const na = isNa(phaseOf(l), s.key);
    const before = prev && prev.slots[s.key];
    const changed = prev && (ref && ref.name) !== (before && before.name) && !(na && !before);
    const badge = !changed ? "" : !ref ? "removed" : before ? "swapped" : "added";
    const link = wikiLink(ref);
    const gate = ref && gateParts((state.itemGates || {})[ref.name]);
    const cut = cutting(l) ? (state.cut.keys.includes(s.key) ? "cut-on" : "cut-off") : "";
    return `<div class="slot ${ref ? "filled" : na ? "na-empty" : "unfilled"} ${na ? "na" : ""} ${changed ? "changed" : ""} ${cut}" data-slot="${s.key}" tabindex="0" role="button" aria-label="${esc(s.label)}: ${esc(ref ? ref.name : na ? "nothing needed" : "not filled yet")}${na ? ", not relevant to this build" : ""}${badge ? ", " + badge : ""}">
      ${na ? '<span class="na-tag" title="Not relevant to this build: anything works here">Not relevant</span>' : ""}
      <span class="slot-label">${esc(s.label)}</span>
      ${badge ? `<span class="slot-badge ${badge}">${badge}</span>` : ""}
      ${gate && gate.length ? gateBadge((state.itemGates || {})[ref.name], "slot-gate") : ""}
      ${ref || !na ? thumb(ref) : '<span class="thumb na-mark" aria-hidden="true">—</span>'}
      <span class="slot-name">${ref ? esc(ref.name) : na ? '<span style="color:var(--muted)">Anything</span>' : '<span style="color:var(--muted)">Not filled yet</span>'}</span>
      ${changed && before ? `<span class="slot-was" title="Before: ${esc(before.name)}">was ${esc(before.name)}</span>` : ""}
      ${cut ? `<span class="cut-tick" aria-hidden="true">${cut === "cut-on" ? "✓" : ""}</span>` : ""}
      ${ref && !cut ? `<button class="slot-x" data-act="unslot" title="Remove" aria-label="Remove ${esc(ref.name)}">✕</button>` : ""}
      ${link ? `<a href="${esc(link)}" target="_blank" rel="noopener" class="hint" style="font-size:10px" data-act="wiki">wiki ↗</a>` : ""}
    </div>`;
  }

  // Coloured chips for well-known build tags; anything else gets the default style.
  const TAG_COLORS = {
    tank: "#5f8fbf", defense: "#5f8fbf", cheese: "#c0392b", glitch: "#c0392b", spellbind: "#9a6fc4",
    poison: "#6fae6a", speed: "#3fb5a8", movement: "#3fb5a8", stun: "#8e7cc3", freeze: "#7fb3d5",
    crit: "#d6a84a", frost: "#7fb3d5", starter: "#8a7f6c", boss: "#c97a3a",
  };
  function tagChips(tags) {
    return `<span class="tags">${tags.map(t => {
      const k = t.toLowerCase(), c = Object.hasOwn(TAG_COLORS, k) ? TAG_COLORS[k] : "";
      return `<span class="tag" ${c ? `style="--tag:${c}"` : ""}>${esc(t)}</span>`;
    }).join("")}</span>`;
  }

  function loadoutIcons(l, size = "xs") {
    const sl = F(l);
    return SLOT_LIST.filter(s => s.cat !== "weapon" && sl[s.key])
      .map(s => `<span title="${esc(s.label)}: ${esc(sl[s.key].name)}">${thumb(sl[s.key], size)}</span>`).join("");
  }

  function renderGrid(main) {
    main.innerHTML = `${gauntletBanner([...new Set(state.loadouts.flatMap(gauntletItemsIn))], true)}${cardsHtml(state.loadouts)}`;
  }

  function renderFavorites(main) {
    const list = state.loadouts.filter(l => isFav(l.id));
    main.innerHTML = list.length
      ? `<p class="hint fav-hint">Your favorite builds. Click ♥ on a card to remove it. Favorites are kept in this browser.</p>${cardsHtml(list)}`
      : `<div class="empty"><h2>No favorites yet</h2><p>Click ♡ on any build in the Grid to save it here.</p>
          <button class="primary" data-act="go-grid">Browse builds</button></div>`;
  }

  function cardsHtml(loadouts) {
    return `<div class="cards">${loadouts.map(l => {
      const w = F(l)["weapon.0"];
      const n = Object.values(F(l)).filter(Boolean).length;
      const na = naEmpty(l.phases[l.phases.length - 1]);
      return `<article class="card" style="--accent:${esc(l.color)}" data-id="${esc(l.id)}" tabindex="0">
        <h3><span>${esc(l.name)}</span><span class="card-badges">${l.id === state.equippedId ? '<span class="equipped-badge" title="Equipped">★</span>' : ""}${favBtn(l.id)}</span></h3>
        <div class="hero">${thumb(w)}<div><div>${w ? esc(w.name) : '<span style="color:var(--muted)">No staff</span>'}</div>
          <div class="stats">${n}/${SLOT_LIST.length - na} slots filled${na ? ` · ${na} not relevant` : ""}${l.phases.length > 1 ? ` · <span class="phase-pill">${l.phases.map(p => esc(p.name)).join(" → ")}</span>` : ""}</div></div></div>
        <div class="icons">${loadoutIcons(l)}</div>
        ${relicTalentChips(l)}
        ${l.tags.length ? tagChips(l.tags) : ""}
        ${gateChips(l.gating)}
        ${l.phases.some(p => p.steps.length) ? `<div class="stats">${l.phases.reduce((n, p) => n + p.steps.length, 0)} steps · ${(l.alternatives || []).length} alternatives</div>` : ""}
      </article>`;
    }).join("")}</div>`;
  }

  function renderList(main) {
    const cell = ref => ref ? `<span class="cell-item">${thumb(ref, "sm")}${esc(ref.name)}</span>` : '<span style="color:var(--muted)">—</span>';
    main.innerHTML = `<div class="table-scroll"><table class="list"><thead><tr>
        <th>#</th><th>Name</th><th>Staff</th><th>Spirit</th><th>Transformation</th><th>Curios</th><th>Relic talents</th><th>Phases</th><th>Tags</th><th>Updated</th><th></th>
      </tr></thead><tbody>
      ${state.loadouts.map((l, i) => `<tr data-id="${esc(l.id)}">
        <td>${i + 1}</td>
        <td><span style="display:inline-block;width:8px;height:8px;border-radius:50%;background:${esc(l.color)};margin-right:6px"></span>
          <a href="#" data-act="open" style="color:inherit">${esc(l.name)}</a>${l.id === state.equippedId ? '<span class="equipped-badge">★</span>' : ""}</td>
        <td>${cell(F(l)["weapon.0"])}</td>
        <td>${cell(F(l)["spirit.0"])}</td>
        <td>${cell(F(l)["transformation.0"])}</td>
        <td><span class="cell-item">${[0, 1, 2, 3, 4].map(k => F(l)["curio." + k]).filter(Boolean).map(r => `<span title="${esc(r.name)}">${thumb(r, "xs")}</span>`).join("") || '<span style="color:var(--muted)">—</span>'}</span></td>
        <td>${relicTalentChips(l) || '<span style="color:var(--muted)">—</span>'}</td>
        <td style="font-size:12px;color:var(--muted)">${l.phases.map(p => esc(p.name)).join(" → ")}</td>
        <td>${tagChips(l.tags)}</td>
        <td style="color:var(--muted);font-size:12px">${new Date(l.updated).toLocaleDateString()}</td>
        <td><div class="row-btns">
          <button data-act="up" title="Move up" aria-label="Move up">▲</button>
          <button data-act="down" title="Move down" aria-label="Move down">▼</button>
          <button data-act="equip">${l.id === state.equippedId ? "★" : "☆"}</button>
          ${favBtn(l.id)}
          <button data-act="dup" title="Duplicate">⧉</button>
          <button class="danger" data-act="delete" title="Delete" aria-label="Delete">🗑</button>
        </div></td>
      </tr>`).join("")}
      </tbody></table></div>`;
  }

  // Community submissions and the admin review panel live in js/community.js.
  const communityCtx = () => ({ state, SLOT_LIST, GROUPS, CATS, itemsFor, esc, thumb, toast, rerender: render, Store, save, detailHtml });
  // Hiding the browser tab (switching tabs, minimising, closing) also signs you out of Admin.
  document.addEventListener("visibilitychange", () => {
    if (document.hidden && window.WukongCommunity.lock() && state.view === "admin") render();
  });
  function renderSubmit(main) { window.WukongCommunity.renderSubmit(main, communityCtx()); }
  function renderFeedback(main) { window.WukongCommunity.renderFeedback(main, communityCtx()); }
  function renderAdmin(main) { window.WukongCommunity.renderAdmin(main, communityCtx()); }

  // N-way stat comparison lives in js/compare.js.
  function renderCompare(main) {
    window.WukongCompare.render(main, { state, SLOT_LIST, esc, thumb, save, rerender: render });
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
      if (a === "hide-edit-note") { try { localStorage.setItem("wukong-edit-note-hidden", "1"); } catch { /* full */ } return render(); }
      if (a === "hide-gauntlet-note") { try { localStorage.setItem("wukong-gauntlet-note-hidden", "1"); } catch {} return render(); }
      if (a === "new") return createLoadout();
      if (a === "fav") return toggleFav(rowId || l.id);
      if (a === "reset-builds") return resetBuilds();
      if (a === "go-grid") { state.view = "grid"; save(); return render(); }
      if (a === "equip") return equip(rowId || l.id);
      if (a === "dup") return duplicateLoadout(rowId || l.id);
      if (a === "delete") return deleteLoadout(rowId || l.id);
      if (a === "up" || a === "down") return moveLoadout(rowId, a === "up" ? -1 : 1);
      if (a === "open") return select(rowId, "detail");
      if (a === "compare") { state.compare = [{ id: l.id }]; state.view = "compare"; save(); return render(); }
      if (a === "go-submit") { state.view = "submit"; save(); return render(); }
      if (a === "share") { window.WukongCommunity.startFrom(l, communityCtx()); state.view = "submit"; save(); return render(); }
      if (a === "swap") { state.compare.reverse(); save(); return render(); }
      if (a === "phase") { state.phaseSel[l.id] = +act.dataset.i; return render(); }
      if (a === "open-clips") return openClips();
      if (a === "clip-phase") return saveClip(Clips.fromPhase(clipCtx(), l, phaseOf(l), null));
      if (a === "cut-start") {
        state.cut = { id: l.id, pi: phaseIndex(l), keys: [], withText: false };
        render();
        return toast("Click the slots you want to copy, then “Copy”.");
      }
      if (a === "cut-cancel") { state.cut = null; return render(); }
      if (a === "cut-all") return toggleCut(state.cut.keys.length === SLOT_LIST.length ? state.cut.keys : SLOT_LIST.map(s => s.key));
      if (a === "cut-group") return toggleCut(SLOT_LIST.filter(s => s.group === act.dataset.g).map(s => s.key));
      if (a === "cut-copy") {
        const clip = Clips.fromPhase(clipCtx(), l, phaseOf(l), state.cut.keys, { withText: state.cut.withText });
        state.cut = null;
        return saveClip(clip);
      }
      if (a === "syn-add") {
        const ph = phaseOf(l);
        const { added, noRoom } = window.WukongSynergy.addItems(synergyCtx(), ph, window.WukongSynergy.decode(act.dataset.items));
        touch(l); save(); render();
        return toast(`${added ? `Added ${added} item${added === 1 ? "" : "s"} to “${ph.name}”.` : ""}${noRoom.length ? ` No free slot for ${noRoom.join(", ")}: empty one and try again.` : ""}`.trim());
      }
      if (a === "phase-add") {
        const cur = phaseOf(l);
        const first = l.phases.length === 1 && cur.name === "Main";
        const copy = newPhase(first ? "Active" : `Phase ${l.phases.length + 1}`, JSON.parse(JSON.stringify(cur.slots)), [...naOf(cur)]);
        if (first) cur.name = "Setup";
        l.phases.splice(phaseIndex(l) + 1, 0, copy);
        state.phaseSel[l.id] = phaseIndex(l) + 1;
        touch(l); save(); render();
        toast("New phase starts as a copy. Change what gets swapped; changed slots are highlighted.");
        return;
      }
      if (a === "phase-del") {
        const ph = phaseOf(l);
        if (l.phases.length < 2 || !confirm(`Delete the "${ph.name}" phase?`)) return;
        l.phases.splice(phaseIndex(l), 1);
        state.phaseSel[l.id] = Math.max(0, phaseIndex(l) - 1);
        touch(l); save(); render();
        return;
      }
      if (a === "edit") {
        const k = act.dataset.key;
        state.editing[k] = !state.editing[k];
        render();
        if (state.editing[k]) { const t = $(`[data-text="${k}"]`); if (t) t.focus(); }
        return;
      }
      if (a === "alt-add") return openPicker(null, { cat: $("#alt-cat").value });
      if (a === "alt-pick") {
        const aid = act.closest("[data-aid]").dataset.aid;
        const al = l.alternatives.find(x => x.id === aid);
        return openPicker(null, { cat: CATS[al.slot] ? al.slot : "weapon", id: aid });
      }
      if (a === "alt-del") {
        const aid = act.closest("[data-aid]").dataset.aid;
        l.alternatives = l.alternatives.filter(x => x.id !== aid);
        touch(l); save(); render();
        return;
      }
      if (a === "clear") {
        const ph = phaseOf(l);
        if (confirm(`Empty every slot in the "${ph.name}" phase of "${l.name}"?`)) { ph.slots = {}; ph.na = []; touch(l); save(); render(); }
        return;
      }
      if (a === "na-all") {
          const ph = phaseOf(l);
          SLOT_LIST.forEach(sl => { if (!ph.slots[sl.key]) setNa(ph, sl.key, true); });
          touch(l); save(); render();
          return;
        }
        if (a === "unslot") {
        e.stopPropagation();
        const key = act.closest(".slot").dataset.slot;
        delete S(l)[key]; touch(l); save(); render();
        return;
      }
    }
    const slot = e.target.closest(".slot");
    if (slot && cutting(l)) return toggleCut([slot.dataset.slot]);
    if (slot) return openPicker(slot.dataset.slot);
    const card = e.target.closest(".card");
    if (card) return select(card.dataset.id, "detail");
  });
  main.addEventListener("keydown", e => {
    if (e.key !== "Enter" && e.key !== " ") return;
    const slot = e.target.closest(".slot");
    const card = e.target.closest(".card");
    if (slot && e.target === slot) { e.preventDefault(); if (cutting(selected())) toggleCut([slot.dataset.slot]); else openPicker(slot.dataset.slot); }
    else if (card && e.target === card) { e.preventDefault(); select(card.dataset.id, "detail"); }
    else if ((e.key === "Delete" || e.key === "Backspace") && slot) { /* handled below */ }
  });
  main.addEventListener("input", e => {
    const t = e.target;
    const lo = selected();
    if (lo && t.dataset.pfield === "name") { phaseOf(lo).name = t.value || "Phase"; touch(lo); return save(); }
    if (lo && t.dataset.text) {
      if (t.dataset.text === "steps") phaseOf(lo).steps = t.value.split("\n").map(x => x.trim()).filter(Boolean);
      else if (t.dataset.text === "pnotes") phaseOf(lo).notes = t.value.trim();
      else lo.notes = t.value.trim();
      touch(lo); return save();
    }
    if (lo && t.dataset.afield) {
      const al = lo.alternatives.find(x => x.id === t.closest("[data-aid]").dataset.aid);
      if (al) { al[t.dataset.afield] = t.value; touch(lo); save(); }
      return;
    }
    const f = e.target.dataset.field;
    const l = selected();
    if (!f || !l) return;
    if (f === "tags") l.tags = e.target.value.split(",").map(t => t.trim()).filter(Boolean);
    else l[f] = e.target.value;
    touch(l); save(); renderSidebar();
  });
  const setGate = (obj, k, v) => {
      obj.gating = { ...(obj.gating || {}) };
      if (v === "" || v === null) delete obj.gating[k];
      else obj.gating[k] = k === "secret" ? v : +v;
      if (!Object.keys(obj.gating).length) delete obj.gating;
    };
    const onGate = e => {
      const t = e.target, lo = selected();
      if (!lo || !(t.dataset.gate || t.dataset.pgate)) return false;
      if (t.tagName === "SELECT" ? e.type !== "change" : e.type !== "input") return true;
      setGate(t.dataset.gate ? lo : phaseOf(lo), t.dataset.gate || t.dataset.pgate, t.value.trim());
      touch(lo); save(); renderSidebar();
      return true;
    };
    main.addEventListener("input", e => { onGate(e); }, true);
    main.addEventListener("change", e => {
      const t = e.target, lo = selected();
      if (!lo || !t.dataset.talent) return;
      const relic = t.dataset.relic;
      const cur = pickedTalents(lo, relic).filter(x => x !== t.dataset.talent);
      if (t.checked) cur.push(t.dataset.talent);
      const order = RELIC_TALENTS[relic].map(x => x.name);
      lo.relicOptions = { ...(lo.relicOptions || {}), [relic]: order.filter(x => cur.includes(x)) };
      if (!lo.relicOptions[relic].length) delete lo.relicOptions[relic];
      touch(lo); save(); render();
    });
    main.addEventListener("change", e => {
      if (e.target.matches("[data-cuttext]") && state.cut) { state.cut.withText = e.target.checked; return; }
      if (onGate(e)) return;
    const i = e.target.dataset.cmp;
    if (i !== undefined) { state.compare[+i] = e.target.value; save(); render(); }
    if (e.target.dataset.field === "name" && !e.target.value.trim()) {
      const l = selected(); l.name = "Untitled loadout"; save(); render();
    }
  });

  // ---------- item picker ----------
  let pickerSlot = null;
  const picker = $("#picker");

  function openPicker(slotKey, alt) {
    pickerSlot = alt
      ? { key: null, cat: alt.cat, label: `alternative ${CATS[alt.cat].label.toLowerCase()}`, alt }
      : SLOT_LIST.find(s => s.key === slotKey);
    $("#picker-title").textContent = `Choose ${pickerSlot.label}`;
    const naBtn = $("#picker-na");
    const tagged = !alt && isNa(phaseOf(selected()), slotKey);
    naBtn.hidden = !!alt;
    naBtn.textContent = tagged ? "Mark as relevant" : "Mark not relevant";
    naBtn.classList.toggle("on", tagged);
    $("#picker-search").value = "";
    renderPicker();
    picker.showModal();
    $("#picker-search").focus();
  }

  function renderPicker() {
    const l = selected();
    const cur = S(l)[pickerSlot.key];
    const q = $("#picker-search").value.trim().toLowerCase();
    // Items already used in a sibling slot of the same type (e.g. other curios) are marked
    const used = new Set(SLOT_LIST.filter(s => s.cat === pickerSlot.cat && s.key !== pickerSlot.key)
      .map(s => S(l)[s.key] && S(l)[s.key].name).filter(Boolean));
    const items = itemsFor(pickerSlot.cat).filter(it => !q || it.name.toLowerCase().includes(q));
    $("#picker-grid").innerHTML = items.map(it => {
      const ref = { cat: pickerSlot.cat, name: it.name, cid: it.cid };
      return `<button type="button" class="pick ${cur && cur.name === it.name ? "current" : ""}" data-name="${esc(it.name)}" ${it.cid ? `data-cid="${esc(it.cid)}"` : ""}>
        <span class="pick-tools">
          <span data-tool="img" title="Upload your own image for this item" role="button">🖼</span>
          ${state.imageOverrides[`${pickerSlot.cat}|${it.name}`] ? '<span data-tool="reset" title="Use wiki image again" role="button">↺</span>' : ""}
          ${it.custom ? '<span data-tool="del" title="Delete custom item" role="button">🗑</span>' : ""}
        </span>
        ${thumb(ref)}
        <span>${esc(it.name)}</span>
        ${it.custom ? '<span class="custom-badge">custom</span>' : ""}
        ${gateBadge((state.itemGates || {})[it.name], "pick-gate")}
        ${used.has(it.name) ? '<span class="custom-badge" style="color:var(--muted)">in another slot</span>' : ""}
      </button>`;
    }).join("") || `<p class="hint">No items match. Use “+ Custom item” to add your own.</p>`;
  }

  // Debounced: re-rendering the whole picker on every keystroke is wasted work while typing.
  let pickerTimer = null;
  $("#picker-search").addEventListener("input", () => { clearTimeout(pickerTimer); pickerTimer = setTimeout(renderPicker, 90); });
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
    pickInto(l, cid ? { cat: pickerSlot.cat, name, cid } : { cat: pickerSlot.cat, name });
    touch(l); save(); picker.close(); render();
  });
  $("#picker-clear").addEventListener("click", () => {
    const l = selected();
    if (pickerSlot.alt) { picker.close(); return; }
    delete S(l)[pickerSlot.key]; setNa(phaseOf(l), pickerSlot.key, false); touch(l); save(); picker.close(); render();
  });
  $("#picker-na").addEventListener("click", () => {
    const l = selected();
    if (pickerSlot.alt) { picker.close(); return; }
    setNa(phaseOf(l), pickerSlot.key, !isNa(phaseOf(l), pickerSlot.key)); touch(l); save(); picker.close(); render();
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
      pickInto(l, { cat, name, cid: item.id }, true);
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

  // Data menu: close after an action, on Escape, or when clicking elsewhere.
  const dataMenu = $("#data-menu");
  const closeDataMenu = () => { dataMenu.open = false; };
  dataMenu.querySelector(".menu-pop").addEventListener("click", e => { if (e.target.closest("button")) setTimeout(closeDataMenu, 0); });
  document.addEventListener("click", e => { if (dataMenu.open && !dataMenu.contains(e.target)) closeDataMenu(); });
  document.addEventListener("keydown", e => { if (e.key === "Escape" && dataMenu.open) closeDataMenu(); });
  $("#file-import").addEventListener("change", closeDataMenu);

  $("#btn-export").addEventListener("click", () => Store.download(state));
  $("#btn-reset").addEventListener("click", resetBuilds);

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
    if (e.repeat || e.target.isContentEditable || e.target.closest("input, textarea, select, dialog") || e.ctrlKey || e.metaKey || e.altKey) return;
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
    static: ["Saved in this browser", "Your edits are kept in this browser, even after a refresh, but only you see them. Send them from “Submit for review”; they go live once an admin approves them. “Reset builds” goes back to the published builds."],
    local: ["Saved in this browser", "Opened straight from disk, so loadouts.json can't be read. Run start.bat to save to the file."],
  };

  async function boot() {
    const slotCounts = {};
    for (const s of SLOT_LIST) slotCounts[s.cat] = (slotCounts[s.cat] || 0) + 1;
    // Guides (boss strats, locations, lore, builds, media) load in parallel with the loadouts.
    window.WukongGuides.init({
      loadouts: () => state.loadouts,
      openLoadout: id => select(id, "detail"),
      toast, setStatus,
    });
    window.WukongGuides.wire($("#main"));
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
    // Always open on the Grid overview; the saved view isn't restored on load.
    const { selectedId, compare, wikiImages } = result.ui;
    Object.assign(state, { view: location.hash === "#guides" ? "guides" : "grid", selectedId, compare: compare || [null, null], wikiImages: wikiImages || {} });
    applyData(result.data);
    const [label, tip] = MODE_TEXT[result.mode];
    $("#mode").textContent = label;
    $("#mode").title = tip;
    $("#mode").dataset.mode = result.mode;
    $("#btn-reset").hidden = result.mode !== "static";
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
