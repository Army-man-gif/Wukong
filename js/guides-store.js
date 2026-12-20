/* Data layer for the Guides section (data/guides.json): boss strats, locations, lore, builds, media.
 *
 * Same three modes as js/store.js:
 *  - "file":   start.bat is running. Edits are written to data/guides.json and uploads to media/.
 *  - "static": GitHub Pages. guides.json is read; edits stay in this browser (localStorage) until
 *              you download guides.json and commit it. Uploaded files are kept in IndexedDB so they
 *              show right away, and are also downloaded so you can drop them into media/.
 *  - "local":  index.html opened from disk; localStorage + IndexedDB only.
 *
 * Lookups: every list is indexed by id in a Map (O(1) get) and rebuilt only when the data changes,
 * so rendering a page never scans arrays to find an entry.
 */
window.WukongGuidesStore = (() => {
  "use strict";
  const FILE_URL = "data/guides.json";
  const API_URL = "api/guides";
  const LOCAL_KEY = "wukong-guides-v1";
  const REMOVED_KEY = "wukong-guides-removed-v1";   // ids deleted in this browser, so a merge doesn't bring them back
  const LISTS = ["chapters", "bosses", "locations", "builds", "lore"];
  const EMPTY = () => ({ schema: 1, chapters: [], bosses: [], locations: [], builds: [], lore: [] });

  let mode = "local";
  let data = EMPTY();
  let version = null;
  let publishedText = null;
  let publishedNorm = null;       // JSON.stringify(normalize(published)), computed once, not on every save
  let index = {};                 // list -> Map(id -> entry)
  let saveTimer = null;
  let onChange = () => {};
  let onStatus = () => {};

  const normalize = d => {
    const out = EMPTY();
    if (d && typeof d === "object") for (const k of LISTS) if (Array.isArray(d[k])) out[k] = d[k].filter(x => x && x.id);
    return out;
  };
  function reindex() {
    index = {};
    for (const k of LISTS) index[k] = new Map(data[k].map(x => [x.id, x]));
  }

  // Keep a copy of unreadable saved text so it isn't silently overwritten by the next save.
  function backupCorrupt(key, raw) {
    try { localStorage.setItem(`${key}-corrupt-backup`, raw); } catch { /* full */ }
  }

  async function fetchOk(url, opt) {
    const r = await fetch(url, { cache: "no-store", ...opt });
    if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
    return r;
  }

  async function init(handlers = {}) {
    onChange = handlers.onChange || onChange;
    onStatus = handlers.onStatus || onStatus;
    if (location.protocol !== "file:") {
      try {
        if (!window.WUKONG_SERVER) throw new Error("static hosting");   // see js/runtime.js
        const body = await (await fetchOk(API_URL)).json();
        if (!body || !("data" in body)) throw new Error("not the save server");
        mode = "file"; version = body.version;
        if (body.error) onStatus(body.error);
        data = normalize(body.data);
        setInterval(poll, 2500);
      } catch {
        try {
          publishedText = await (await fetchOk(FILE_URL)).text();
          mode = "static";
          let local = localStorage.getItem(LOCAL_KEY);
          try { data = normalize(JSON.parse(local || publishedText)); } catch (e) {
            if (!local) throw e;
            backupCorrupt(LOCAL_KEY, local);
            data = normalize(JSON.parse(publishedText));
            onStatus("Saved guides in this browser couldn't be read, so a backup copy was kept.");
            local = null;
          }
          if (local) mergePublished(normalize(JSON.parse(publishedText)));
        } catch (e) { console.warn("Could not read", FILE_URL, e); }
      }
    }
    if (mode === "local") {
      const raw = localStorage.getItem(LOCAL_KEY);
      try { data = normalize(JSON.parse(raw || "null")); } catch {
        backupCorrupt(LOCAL_KEY, raw);
        data = EMPTY();
        onStatus("Saved guides in this browser couldn't be read, so a backup copy was kept.");
      }
    }
    reindex();
    return data;
  }

  // Local edits are kept, but entries added to the published guides.json since then (new bosses etc.)
  // are added in too, unless they were deleted in this browser.
  function removedIds() {
    const raw = localStorage.getItem(REMOVED_KEY) || "[]";
    try { return new Set(JSON.parse(raw)); } catch { backupCorrupt(REMOVED_KEY, raw); return new Set(); }
  }
  function mergePublished(pub) {
    const gone = removedIds();
    let added = 0;
    for (const k of LISTS) {
      const have = new Set(data[k].map(x => x.id));
      for (const x of pub[k]) if (!have.has(x.id) && !gone.has(`${k}:${x.id}`)) { data[k].push(x); added++; }
      // Stock pictures added to the published file later (e.g. boss portraits) also reach entries edited in this browser.
      const pubById = new Map(pub[k].map(x => [x.id, x]));
      for (const x of data[k]) { const p = pubById.get(x.id); if (p && p.img && !x.img) x.img = p.img; }
    }
    return added;
  }

  async function poll() {
    if (document.hidden || saveTimer) return;
    try {
      const r = await fetch(`${API_URL}?since=${encodeURIComponent(version)}`, { cache: "no-store" });
      if (r.status !== 200) return;
      const body = await r.json();
      version = body.version;
      if (body.error) return onStatus(body.error);
      data = normalize(body.data); reindex(); onChange(data);
    } catch { /* server stopped */ }
  }

  function save() {
    reindex();
    clearTimeout(saveTimer);
    saveTimer = setTimeout(flush, 400);   // coalesce bursts of edits into one write
  }
  const pubNorm = () => {
    if (publishedNorm === null && publishedText) { try { publishedNorm = JSON.stringify(normalize(JSON.parse(publishedText))); } catch { publishedNorm = ""; } }
    return publishedNorm;
  };
  async function flush() {
    clearTimeout(saveTimer);
    saveTimer = null;
    // Live site connected to GitHub: guides.json is committed along with any media, a few seconds later.
    if (mode !== "file" && window.WukongGitHub && window.WukongGitHub.connected()) window.WukongGitHub.schedule();
    if (mode === "file") {
      try {
        const text = JSON.stringify({ baseVersion: version, data });
        const r = await fetch(API_URL, { method: "PUT", headers: { "Content-Type": "application/json" },
          body: text, keepalive: text.length < 60000 });
        const body = await r.json();
        if (r.status === 409) { data = normalize(body.data); version = body.version; reindex(); onChange(data);
          return onStatus("guides.json changed on disk, so the file's version was loaded. Redo your last edit."); }
        if (!r.ok) return onStatus(body.error || `Saving guides failed (HTTP ${r.status}).`);
        version = body.version;
      } catch { onStatus("Couldn't reach the save server. Is the start.bat window still open?"); }
      return;
    }
    try {
      // Stored compact (no indentation): about a third smaller in the 5 MB localStorage quota.
      const text = JSON.stringify(data);
      if (publishedText && pubNorm() === text) localStorage.removeItem(LOCAL_KEY);
      else localStorage.setItem(LOCAL_KEY, text);
    } catch { onStatus("This browser's storage is full. Download guides.json to keep your edits."); }
  }

  // Don't lose the last edit if the tab is closed or hidden inside the 400 ms coalescing window.
  const flushNow = () => { if (saveTimer) flush(); };
  window.addEventListener("beforeunload", flushNow);
  window.addEventListener("pagehide", flushNow);
  document.addEventListener("visibilitychange", () => { if (document.hidden) flushNow(); });

  const get = (list, id) => (index[list] && index[list].get(id)) || null;
  const all = list => data[list] || [];
  function upsert(list, entry) {
    const arr = data[list];
    const i = arr.findIndex(x => x.id === entry.id);
    if (i >= 0) arr[i] = entry; else arr.push(entry);
    save();
  }
  function remove(list, id) {
    data[list] = data[list].filter(x => x.id !== id);
    if (mode !== "file") try { const g = removedIds(); g.add(`${list}:${id}`); localStorage.setItem(REMOVED_KEY, JSON.stringify([...g])); } catch { /* full */ }
    save();
  }
  function move(list, id, delta) {
    const arr = data[list], i = arr.findIndex(x => x.id === id), j = i + delta;
    if (i < 0 || j < 0 || j >= arr.length) return;
    [arr[i], arr[j]] = [arr[j], arr[i]];
    save();
  }
  // Called after a successful publish to GitHub: what's in this browser is now the published version.
  function markPublished() {
    publishedText = JSON.stringify(data, null, 2) + "\n";
    publishedNorm = null;
    localStorage.removeItem(LOCAL_KEY); localStorage.removeItem(REMOVED_KEY);
  }
  const fileText = () => JSON.stringify(data, null, 2) + "\n";

  function download() {
    const blob = new Blob([JSON.stringify(data, null, 2) + "\n"], { type: "application/json" });
    const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(blob), download: "guides.json" });
    a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
  function reset() {
    if (!publishedText) return false;
    localStorage.removeItem(LOCAL_KEY); localStorage.removeItem(REMOVED_KEY);
    data = normalize(JSON.parse(publishedText)); reindex();
    return true;
  }
  const edited = () => mode !== "file" && !!localStorage.getItem(LOCAL_KEY);

  return { init, save, flush, get, all, upsert, remove, move, download, reset, edited, markPublished, fileText,
    get data() { return data; }, get mode() { return mode; } };
})();
