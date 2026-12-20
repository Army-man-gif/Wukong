/* Data layer for the Wukong Loadout Presetter.
 *
 * data/loadouts.json is the single source of truth for loadouts, custom items
 * and custom images. Everything reads and writes it through this file.
 *
 * Three modes, picked automatically:
 *  - "file":   started with start.bat (tools/server.py). UI edits are written
 *              straight back to data/loadouts.json, and hand edits to that file
 *              show up in the open app within a couple of seconds.
 *  - "static": GitHub Pages or any plain web server. loadouts.json is read on
 *              load; UI edits are kept in this browser (localStorage) and
 *              survive a refresh. "Reset builds" drops them. Use "Download
 *              loadouts.json" and commit it to publish them.
 *  - "local":  index.html opened straight from disk (file://). Browsers block
 *              reading files there, so it's localStorage only.
 *
 * View settings (current view, selection, image cache) always stay in
 * localStorage; they are not part of loadouts.json.
 */
window.WukongStore = (() => {
  "use strict";

  const FILE_URL = "data/loadouts.json";
  const API_URL = "api/loadouts";
  const LOCAL_KEY = "wukong-loadouts-v1";
  // Public site (static mode) and opened-from-disk (local mode): a visitor's edits are kept in
  // localStorage, so they survive a refresh. reset() drops them and goes back to the published file.
  const UI_KEY = "wukong-ui-v1";            // view settings
  const SCHEMA = 1;

  let mode = "local";
  let version = null;         // file version from the server (mtime), for change detection
  let fileSig = null;         // signature of the deployed loadouts.json (static mode)
  let publishedText = null;   // the deployed loadouts.json itself (static mode), for reset()
  let fileNorm = null;        // file mode: loadouts.json as toFile() last wrote/read it, so no-op saves aren't sent
  let publishedNorm = null;   // the same, as toFile() writes it: edits equal to it aren't stored
  let slotCounts = {};        // { weapon: 1, curio: 4, ... } supplied by the app
  let saveTimer = null;
  let pending = null;
  let externalHandler = () => {};
  let statusHandler = () => {};
  let pollTimer = null;

  const NONE = "none";
  const isNone = v => typeof v === "string" && ["none", "-", "—", "n/a"].includes(v.trim().toLowerCase());
  const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
  const sig = s => { let h = 0; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0; return `${s.length}:${h}`; };

  // ---------- file format <-> in-app state ----------
  //
  // In the file, slots are keyed by slot type and hold item names:
  //   "slots": { "weapon": "Jingubang", "curio": ["Tiger Tendon Belt", null, "Jade Moon Rabbit"] }
  // In the app, slots are keyed by position: { "curio.0": { cat, name, cid } }.

  const safeImg = v => typeof v === "string" && /^(data:image\/(png|jpe?g|gif|webp|avif);base64,|https:\/\/|images\/|media\/)/i.test(v.trim()) ? v.trim() : "";
  const cleanId = v => String(v).replace(/[^\w.-]/g, "").slice(0, 80) || uid();

  function fromFile(json) {
    const d = json && typeof json === "object" ? json : {};
    const customItems = (Array.isArray(d.customItems) ? d.customItems : [])
      .filter(c => c && c.name && c.cat)
      .map(c => ({ ...c, id: c.id ? cleanId(c.id) : uid(), img: safeImg(c.img) }));
    // O(1) lookup instead of scanning customItems for every slot of every phase.
    const customByKey = new Map(customItems.map(c => [`${c.cat}|${c.name}`, c]));
    const findCustom = (cat, name) => customByKey.get(`${cat}|${name}`);
    const warnings = [];
    const seenIds = new Set();

    // "Not relevant to this build" is a tag on a slot, separate from a slot that's simply
    // missing (not filled in yet). "none" = not relevant and empty; "relic": "none" tags every
    // relic slot; { "name": "Jingubang", "relevant": false } = an item that's there but doesn't matter.
    const parseSlots = (fileSlots, label, na) => {
      const slots = {};
      for (const [key, val] of Object.entries(fileSlots || {})) {
        // Older saves keyed slots by position ("curio.0": {name}); accept those too.
        const [cat, pos] = key.includes(".") ? key.split(".") : [key, null];
        const count = slotCounts[cat];
        if (!count) { warnings.push(`${label}: unknown slot type "${cat}"`); continue; }
        const names = pos !== null ? [] : Array.isArray(val) ? val : isNone(val) ? Array(count).fill(NONE) : [val];
        if (pos !== null) names[+pos] = val;
        if (names.length > count) warnings.push(`${label}: ${cat} lists ${names.length} items but has ${count} slot(s)`);
        names.slice(0, count).forEach((name, idx) => {
          if (!name) return;
          if (isNone(name)) { if (na) na.push(`${cat}.${idx}`); return; }
          if (typeof name === "object" && name.relevant === false && na) na.push(`${cat}.${idx}`);
          const n = typeof name === "object" ? name.name : String(name);
          const c = findCustom(cat, n);
          slots[`${cat}.${idx}`] = c ? { cat, name: n, cid: c.id } : { cat, name: n };
        });
      }
      return slots;
    };
    const lines = v => Array.isArray(v) ? v.map(String).filter(x => x.trim()) : v ? String(v).split("\n").filter(x => x.trim()) : [];
    const text = v => Array.isArray(v) ? v.map(String).join("\n") : v == null ? "" : String(v);

    const loadouts = (Array.isArray(d.loadouts) ? d.loadouts : []).filter(l => l && typeof l === "object").map((l, i) => {
      const { slots: fileSlots, phases: filePhases, alternatives: fileAlts, ...rest } = l;
      const label = `"${rest.name || `loadout ${i + 1}`}"`;
      const phases = Array.isArray(filePhases) && filePhases.length
        ? filePhases.map((p, j) => {
          const { name, slots, steps, notes, ...prest } = p || {};
          const na = [];
          return { ...prest, id: uid(), name: name ? String(name) : `Phase ${j + 1}`, slots: parseSlots(slots, `${label} › ${name || j + 1}`, na), na, steps: lines(steps), notes: text(notes) };
        })
        : (() => { const na = []; return [{ id: uid(), name: "Main", slots: parseSlots(fileSlots, label, na), na, steps: [], notes: "" }]; })();
      const alternatives = (Array.isArray(fileAlts) ? fileAlts : []).filter(a => a && a.item).map(a => {
        const slot = a.slot || "weapon";
        if (!slotCounts[slot]) warnings.push(`${label}: alternative "${a.item}" has unknown slot type "${slot}"`);
        const c = findCustom(slot, a.item);
        return { ...a, id: uid(), slot, item: String(a.item), note: a.note || "", group: a.group || "", cid: c ? c.id : undefined };
      });
      let id = rest.id ? cleanId(rest.id) : uid();
      if (seenIds.has(id)) { id = uid(); warnings.push(`${label}: duplicate id, gave it a new one`); }
      seenIds.add(id);
      return {
        name: `Loadout ${i + 1}`, color: "#d6a84a", created: Date.now(), updated: Date.now(),
        ...rest,
        notes: text(rest.notes),
        name: rest.name ? String(rest.name) : `Loadout ${i + 1}`,
        id,
        tags: (Array.isArray(rest.tags) ? rest.tags : (rest.tags ? String(rest.tags).split(",") : [])).map(t => String(t).trim()).filter(Boolean),
        // Relic talents ticked for this build: { "Envious Tongue": ["Spread the Word"] }.
        relicOptions: rest.relicOptions && typeof rest.relicOptions === "object" && !Array.isArray(rest.relicOptions)
          ? Object.fromEntries(Object.entries(rest.relicOptions).filter(([, v]) => Array.isArray(v)).map(([k, v]) => [k, v.map(String)]))
          : {},
        phases,
        alternatives,
      };
    });

    const eq = d.equipped ? loadouts.find(l => l.id === d.equipped || l.name === d.equipped) : null;
    return {
      data: {
        loadouts,
        customItems,
        imageOverrides: d.imageOverrides && typeof d.imageOverrides === "object" && !Array.isArray(d.imageOverrides)
          ? Object.fromEntries(Object.entries(d.imageOverrides).map(([k, v]) => [k, safeImg(v)]).filter(([, v]) => v)) : {},
        itemGates: d.itemGates && typeof d.itemGates === "object" ? d.itemGates : {},
        equippedId: eq ? eq.id : null,
      },
      warnings,
    };
  }

  function toFile(state) {
    const eq = state.loadouts.find(l => l.id === state.equippedId);
    return {
      schema: SCHEMA,
      equipped: eq ? eq.id : null,
      loadouts: state.loadouts.map(l => {
        const { slots: _old, phases, alternatives, notes, ...rest } = l;
        const slotsOut = (slots, na) => {
          const out = {};
          const skip = new Set(na || []);
          for (const [cat, count] of Object.entries(slotCounts)) {
            const names = Array.from({ length: count }, (_, i) =>
              { const n = ((slots || {})[`${cat}.${i}`] || {}).name, k = skip.has(`${cat}.${i}`);
                return n ? (k ? { name: n, relevant: false } : n) : k ? NONE : null; });
            while (names.length && names[names.length - 1] === null) names.pop();
            if (!names.length) continue;
            out[cat] = count === 1 || (names.length === count && names.every(isNone)) ? names[0] : names;
          }
          return out;
        };
        const out = { id: rest.id, name: rest.name, ...rest };
        // Notes are written as a list of lines: easier to read and edit in the file.
        out.notes = notes ? notes.split("\n").filter(x => x.trim()) : [];
        const ph = phases || [];
        const simple = ph.length === 1 && ph[0].name === "Main" && !ph[0].steps.length && !ph[0].notes;
        if (simple) out.slots = slotsOut(ph[0].slots, ph[0].na);
        else out.phases = ph.map(({ id, name, slots, na, steps, notes: pn, ...prest }) => ({
          name, ...prest, steps: steps || [], notes: pn ? pn.split("\n").filter(x => x.trim()) : [], slots: slotsOut(slots, na),
        }));
        out.alternatives = (alternatives || []).map(({ id, cid, slot, item, note, group, ...arest }) => {
          const a = { slot, item, ...arest };
          if (group) a.group = group;
          if (note) a.note = note;
          return a;
        });
        return out;
      }),
      customItems: (state.customItems || []).map(({ id, name, cat, img, ...rest }) => ({ name, cat, img: img || "", ...rest })),
      imageOverrides: state.imageOverrides || {},
      // When an item becomes available: { "Envious Tongue": { "chapter": 5, "ng": 0, "secret": "", "note": "" } }
      itemGates: state.itemGates || {},
    };
  }

  const pretty = obj => JSON.stringify(obj, null, 2) + "\n";

  // ---------- UI settings ----------
  function loadUi() {
    try { return JSON.parse(localStorage.getItem(UI_KEY)) || {}; } catch { return {}; }
  }
  function saveUi(state) {
    const { view, selectedId, compare, wikiImages } = state;
    try { localStorage.setItem(UI_KEY, JSON.stringify({ view, selectedId, compare, wikiImages })); } catch { /* full */ }
  }

  // ---------- loading ----------
  async function fetchOk(url, opts) {
    const res = await fetch(url, { cache: "no-store", ...opts });
    if (!res.ok) throw new Error(`${url}: ${res.status}`);
    return res;
  }

  async function init({ slots, onExternalChange, onStatus }) {
    slotCounts = slots;
    externalHandler = onExternalChange || externalHandler;
    statusHandler = onStatus || statusHandler;
    let result = null;

    if (location.protocol !== "file:") {
      try {
        // 1) Local save server (start.bat)? Only asked when js/runtime.js says it's running,
        //    so the live site never requests api/loadouts (it doesn't exist there).
        if (!window.WUKONG_SERVER) throw new Error("static hosting");
        const body = await (await fetchOk(API_URL)).json();
        if (!body || !("data" in body)) throw new Error("not the save server");
        mode = "file";
        version = body.version;
        result = fromFile(body.data);
        fileNorm = JSON.stringify(toFile(result.data));
        if (body.error) result.error = body.error;
        startPolling();
      } catch {
        // 2) Plain static hosting: read the committed file, overlay this browser's edits.
        try {
          const text = await (await fetchOk(FILE_URL)).text();
          const json = JSON.parse(text);
          mode = "static";
          fileSig = sig(text);
          publishedText = text;
          const published = fromFile(json);
          publishedNorm = JSON.stringify(toFile(published.data));
          const local = readLocal();
          if (local && local.edited) {
            result = fromFile(local.data);
            if (local.fileSig !== fileSig) { result.newerFile = true; result.fileText = text; }
          } else {
            result = published;
          }
        } catch (e) { console.warn("Could not read", FILE_URL, e); }
      }
    }
    if (!result) {
      mode = "local";
      const local = readLocal();
      result = fromFile(local ? local.data : null);
    }
    result.ui = loadUi();
    result.mode = mode;
    return result;
  }

  function readLocal() {
    try {
      const raw = localStorage.getItem(LOCAL_KEY);
      if (!raw) return null;
      let parsed;
      try { parsed = JSON.parse(raw); } catch {
        try { localStorage.setItem(`${LOCAL_KEY}-corrupt-backup`, raw); } catch { /* full */ }
        const msg = "Saved loadouts in this browser couldn't be read, so a backup copy was kept. Use Data ▾ → Import on an exported file if anything is missing.";
        if (statusHandler) statusHandler(msg); else console.warn(msg);
        return null;
      }
      // The first version of the app stored its whole state here with position-keyed slots.
      if (parsed && Array.isArray(parsed.loadouts) && !parsed.data) {
        const loadouts = parsed.loadouts.map(l => ({ ...l, phases: [{ name: "Main", slots: l.slots || {}, steps: [], notes: "" }] }));
        return { data: toFile(Object.assign({ customItems: [], imageOverrides: {} }, parsed, { loadouts })), edited: true, fileSig: null };
      }
      return parsed;
    } catch { return null; }
  }

  // ---------- saving ----------
  // Typing in a name or notes box calls save() on every keystroke. Serialising the whole state and
  // writing localStorage each time is wasted work, so writes are coalesced: one per pause in typing.
  function save(state) {
    pending = state;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(flush, mode === "file" ? 350 : 250);
  }

  async function flush() {
    clearTimeout(saveTimer);
    if (!pending) return;
    const state = pending;
    pending = null;
    saveUi(state);
    const data = toFile(state);
    if (mode !== "file") return writeLocal(data);
    // Switching views or opening the app saves too: don't rewrite loadouts.json when nothing changed.
    const norm = JSON.stringify(data);
    if (norm === fileNorm) return;
    try {
      const body = JSON.stringify({ baseVersion: version, data });
      const res = await fetch(API_URL, {
        method: "PUT", headers: { "Content-Type": "application/json" }, body,
        // keepalive lets the last save finish while the tab closes (browsers cap it at 64 KB).
        keepalive: body.length < 60000,
      });
      if (res.status === 409) {
        // The file was edited on disk since we loaded it: the disk copy wins.
        const body = await res.json();
        version = body.version;
        const fresh = fromFile(body.data);
        fileNorm = JSON.stringify(toFile(fresh.data));
        externalHandler(fresh);
        statusHandler("loadouts.json was edited outside the app, so I reloaded it. Your last change wasn't saved; redo it if you still want it.");
        return;
      }
      if (res.status === 423) {
        statusHandler(`${(await res.json()).error}. Not saved: fix the file first.`);
        writeLocal(data);
        return;
      }
      if (!res.ok) throw new Error(`${res.status}`);
      version = (await res.json()).version;
      fileNorm = norm;
      statusHandler(null);
    } catch (e) {
      console.error(e);
      statusHandler("Couldn't save to loadouts.json. Is the start.bat window still open?");
      writeLocal(data);   // keep a copy in the browser so nothing is lost
    }
  }

  function writeLocal(data) {
    try {
      // Nothing changed from the published builds (e.g. only the view was switched): store nothing,
      // so a later update to the published file loads without asking.
      if (mode === "static" && publishedNorm && JSON.stringify(data) === publishedNorm) return localStorage.removeItem(LOCAL_KEY);
      localStorage.setItem(LOCAL_KEY, JSON.stringify({ data, edited: true, fileSig }));
    } catch {
      statusHandler("Browser storage is full. Remove some uploaded images or export a backup.");
    }
  }

  // Static mode: drop this browser's edits and take the published file.
  function useFile(text) {
    localStorage.removeItem(LOCAL_KEY);
    return fromFile(JSON.parse(text));
  }

  // Static mode: forget every edit made in this browser and reload the published builds.
  function reset() {
    clearTimeout(saveTimer);
    pending = null;
    localStorage.removeItem(LOCAL_KEY);
    return publishedText ? fromFile(JSON.parse(publishedText)) : null;
  }

  // ---------- watching the file (file mode) ----------
  function startPolling() {
    clearInterval(pollTimer);
    pollTimer = setInterval(async () => {
      if (pending || document.hidden) return;
      try {
        const res = await fetch(`${API_URL}?since=${encodeURIComponent(version)}`, { cache: "no-store" });
        if (res.status !== 200) return;   // 304 = unchanged
        const body = await res.json();
        if (body.version === version) return;
        version = body.version;
        if (body.error) return statusHandler(body.error);   // typo in a hand edit: wait for the fix
        const fresh = fromFile(body.data);
        fileNorm = JSON.stringify(toFile(fresh.data));
        externalHandler(fresh);
        statusHandler(null);
      } catch { /* server stopped; the next save reports it */ }
    }, 2000);
  }

  function download(state) {
    const blob = new Blob([pretty(toFile(state))], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "loadouts.json";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  // Write any pending edit straight away when the tab is hidden or closed (mobile browsers often skip beforeunload).
  window.addEventListener("beforeunload", () => { if (pending) flush(); });
  window.addEventListener("pagehide", () => { if (pending) flush(); });
  document.addEventListener("visibilitychange", () => { if (document.hidden && pending) flush(); });

  return {
    init, save, flush, download, useFile, reset, fromFile, toFile,
    get mode() { return mode; },
  };
})();
