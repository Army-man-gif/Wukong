/* Clips: copy a whole phase, or a hand-picked cut of slots, and paste it into any phase of any build,
 * as a new phase, or as a new build.
 *
 * Clips are kept in this browser (localStorage), like favorites, so they survive a refresh and
 * "Reset builds". "Copy as text" puts a clip on the system clipboard as JSON, so it can be pasted
 * into another browser, sent to someone, or pasted back with "Paste from text".
 *
 * A clip: { v: 1, id, name, kind: "phase" | "cut", from, created,
 *           keys: ["curio.0", ...],            slots the clip covers (filled or "not relevant")
 *           slots: { "curio.0": { cat, name, cid? } },  na: ["spell.3"],
 *           steps: [], notes: "", gating?, relicOptions?: { relic: [talent] }, customItems?: [{ name, cat, img }] }
 */
window.WukongClips = (() => {
  "use strict";

  const KEY = "wukong-clips-v1";
  const MAX = 60;
  const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
  const clone = o => JSON.parse(JSON.stringify(o));

  let clips = (() => {
    try { const v = JSON.parse(localStorage.getItem(KEY)); return Array.isArray(v) ? v.filter(valid) : []; } catch { return []; }
  })();
  function persist() {
    try { localStorage.setItem(KEY, JSON.stringify(clips)); return true; } catch { return false; }
  }
  function valid(c) {
    return c && typeof c === "object" && Array.isArray(c.keys) && c.slots && typeof c.slots === "object";
  }

  const all = () => clips;
  const get = id => clips.find(c => c.id === id);

  // Build a clip from a phase. keys = null copies the whole phase; otherwise only those slots.
  function fromPhase(ctx, l, ph, keys, opts = {}) {
    const whole = !keys;
    const want = new Set(keys || ctx.SLOT_LIST.map(s => s.key));
    const na = (ph.na || []).filter(k => want.has(k));
    const slots = {};
    for (const [k, ref] of Object.entries(ph.slots || {})) if (ref && want.has(k)) slots[k] = clone(ref);
    const covered = ctx.SLOT_LIST.map(s => s.key).filter(k => slots[k] || na.includes(k));
    const withText = whole || opts.withText;
    // Relic talents ticked for relics in the clip travel with it.
    const relics = Object.values(slots).filter(r => r.cat === "relic").map(r => r.name);
    const relicOptions = {};
    for (const r of relics) if ((l.relicOptions || {})[r]) relicOptions[r] = [...l.relicOptions[r]];
    // Custom items used by the clip travel with it, so a text paste elsewhere keeps their pictures.
    const customItems = [];
    for (const ref of Object.values(slots)) {
      const c = ref.cid && ctx.state.customItems.find(x => x.id === ref.cid);
      if (c && !customItems.some(x => x.name === c.name && x.cat === c.cat)) customItems.push({ name: c.name, cat: c.cat, img: c.img || "" });
    }
    const clip = {
      v: 1, id: uid(), kind: whole ? "phase" : "cut",
      name: opts.name || (whole ? `${l.name} › ${ph.name}` : `${l.name} › ${ph.name} (${covered.length} slot${covered.length === 1 ? "" : "s"})`),
      phaseName: ph.name, from: `${l.name} › ${ph.name}`, created: Date.now(),
      keys: covered, slots, na,
      steps: withText ? [...(ph.steps || [])] : [],
      notes: withText ? (ph.notes || "") : "",
    };
    if (whole && ph.gating) clip.gating = clone(ph.gating);
    if (Object.keys(relicOptions).length) clip.relicOptions = relicOptions;
    if (customItems.length) clip.customItems = customItems;
    return clip;
  }

  function add(clip) {
    clips.unshift(clip);
    if (clips.length > MAX) clips.length = MAX;
    if (!persist()) { clips.shift(); return false; }
    return true;
  }
  function remove(id) { clips = clips.filter(c => c.id !== id); persist(); }
  function rename(id, name) { const c = get(id); if (c && name) { c.name = name; persist(); } }

  // ---------- text form (system clipboard) ----------
  const toText = c => JSON.stringify({ wukongClip: 1, ...c }, null, 1);
  function fromText(ctx, text) {
    let o;
    try { o = JSON.parse(String(text).trim()); } catch { throw new Error("That isn't clip text. Use “Copy as text” on a clip to get it."); }
    const list = Array.isArray(o) ? o : [o];
    const out = [];
    const slotKeys = new Set(ctx.SLOT_LIST.map(s => s.key));
    for (const raw of list) {
      if (!valid(raw)) continue;
      const slots = {};
      for (const [k, r] of Object.entries(raw.slots)) {
        if (!slotKeys.has(k) || !r || !r.name) continue;
        slots[k] = { cat: k.split(".")[0], name: String(r.name).slice(0, 120) };
      }
      const na = (Array.isArray(raw.na) ? raw.na : []).filter(k => slotKeys.has(k));
      out.push({
        v: 1, id: uid(), kind: raw.kind === "phase" ? "phase" : "cut",
        name: String(raw.name || "Pasted clip").slice(0, 120), phaseName: String(raw.phaseName || "Pasted").slice(0, 40),
        from: String(raw.from || "pasted text").slice(0, 160), created: Date.now(),
        keys: raw.keys.filter(k => slotKeys.has(k) && (slots[k] || na.includes(k))), slots, na,
        steps: (Array.isArray(raw.steps) ? raw.steps : []).map(String).slice(0, 100),
        notes: typeof raw.notes === "string" ? raw.notes.slice(0, 5000) : "",
        gating: raw.gating && typeof raw.gating === "object" ? raw.gating : undefined,
        relicOptions: raw.relicOptions && typeof raw.relicOptions === "object" ? Object.fromEntries(Object.entries(raw.relicOptions)
          .filter(([, v]) => Array.isArray(v)).map(([k, v]) => [String(k), v.map(String)])) : undefined,
        customItems: Array.isArray(raw.customItems) ? raw.customItems.filter(c => c && c.name && c.cat).map(c => ({
          name: String(c.name), cat: String(c.cat), img: typeof c.img === "string" && /^(data:image\/(png|jpe?g|gif|webp|avif);base64,|https:\/\/|images\/|media\/)/i.test(c.img) ? c.img : "",
        })) : undefined,
      });
    }
    if (!out.length) throw new Error("No clips found in that text.");
    return out;
  }

  // ---------- pasting ----------
  // Make sure the clip's custom items exist here, and point its slots at them.
  function adoptCustom(ctx, clip) {
    const slots = clone(clip.slots);
    for (const ref of Object.values(slots)) {
      delete ref.cid;
      let c = ctx.state.customItems.find(x => x.cat === ref.cat && x.name === ref.name);
      const src = (clip.customItems || []).find(x => x.cat === ref.cat && x.name === ref.name);
      if (!c && src) { c = { id: uid(), name: src.name, cat: src.cat, img: src.img || "" }; ctx.state.customItems.push(c); }
      if (c) ref.cid = c.id;
    }
    return slots;
  }

  function mergeRelics(l, clip) {
    for (const [r, ts] of Object.entries(clip.relicOptions || {})) {
      l.relicOptions = l.relicOptions || {};
      if (!(l.relicOptions[r] || []).length) l.relicOptions[r] = [...ts];
    }
  }

  function addText(ph, clip) {
    for (const s of clip.steps || []) if (!(ph.steps || []).includes(s)) (ph.steps = ph.steps || []).push(s);
    if (clip.notes && !(ph.notes || "").includes(clip.notes)) ph.notes = ph.notes ? `${ph.notes}\n${clip.notes}` : clip.notes;
  }

  // mode: "replace" = the phase becomes the clip (whole-phase clips);
  //       "over"    = the clip's slots overwrite the same slots;
  //       "fill"    = only empty slots are filled (an item moves to another free slot of its type if its own is taken).
  // Returns { placed, skipped }.
  function pasteInto(ctx, l, ph, clip, { mode = "over", withText = true } = {}) {
    const slots = adoptCustom(ctx, clip);
    const na = new Set(ph.na || []);
    let placed = 0, skipped = 0;
    if (mode === "replace") {
      ph.slots = slots;
      ph.na = [...clip.na];
      placed = clip.keys.length;
      if (withText) { ph.steps = [...(clip.steps || [])]; ph.notes = clip.notes || ""; }
      if (clip.gating) ph.gating = clone(clip.gating);
    } else {
      for (const key of clip.keys) {
        const ref = slots[key];
        if (mode === "fill") {
          if (!ref) { if (!ph.slots[key] && !na.has(key)) { na.add(key); placed++; } continue; }
          let target = !ph.slots[key] ? key : null;
          if (!target) {
            const free = ctx.SLOT_LIST.find(s => s.cat === ref.cat && !ph.slots[s.key]);
            target = free ? free.key : null;
          }
          if (!target) { skipped++; continue; }
          ph.slots[target] = ref; na.delete(target); placed++;
        } else {
          if (ref) ph.slots[key] = ref; else delete ph.slots[key];
          if (clip.na.includes(key)) na.add(key); else na.delete(key);
          placed++;
        }
      }
      ph.na = [...na];
      if (withText) addText(ph, clip);
    }
    mergeRelics(l, clip);
    return { placed, skipped };
  }

  // A new phase made from the clip, inserted after phase index `after`.
  // A cut starts from a copy of the phase it's pasted after, then gets the clip on top.
  function pasteAsPhase(ctx, l, after, clip, { withText = true } = {}) {
    const base = l.phases[after];
    const ph = clip.kind === "phase" || !base
      ? ctx.newPhase(clip.phaseName && clip.phaseName !== "Main" ? clip.phaseName : `Phase ${l.phases.length + 1}`)
      : ctx.newPhase(`Phase ${l.phases.length + 1}`, clone(base.slots), [...(base.na || [])]);
    if (l.phases.length === 1 && l.phases[0].name === "Main") l.phases[0].name = "Setup";
    if (ph.name === "Main") ph.name = `Phase ${l.phases.length + 1}`;
    pasteInto(ctx, l, ph, clip, { mode: clip.kind === "phase" ? "replace" : "over", withText });
    // Two phases with the same name would be confusing in the phase bar.
    const base0 = ph.name;
    for (let n = 2; l.phases.some(p => p.name === ph.name); n++) ph.name = `${base0} ${n}`;
    l.phases.splice(after + 1, 0, ph);
    return after + 1;
  }

  function newBuild(ctx, clip, { withText = true } = {}) {
    const l = ctx.newLoadout(clip.kind === "phase" ? `${clip.from.split(" › ")[0]} (from clip)` : `New build (from ${clip.name})`);
    const ph = l.phases[0];
    pasteInto(ctx, l, ph, clip, { mode: "replace", withText });
    ph.name = clip.kind === "phase" && clip.phaseName ? clip.phaseName : "Main";
    return l;
  }

  return { all, get, add, remove, rename, fromPhase, toText, fromText, pasteInto, pasteAsPhase, newBuild };
})();
