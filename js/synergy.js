/* Synergy suggestions for the Editor.
 *
 * Two sources:
 *  - Known synergies in data/synergies.js (armor sets, items whose own description names another
 *    item, and combos from your builds' notes).
 *  - Your own builds: items that show up together in several of your other builds.
 *
 * For the phase being edited it shows the synergies that are complete, the ones that are partly
 * there (with one-click buttons to add what's missing), items your builds often pair with what's
 * equipped, and, for an empty phase, cores to start a new build from.
 */
window.WukongSynergy = (() => {
  "use strict";

  const LIST = window.WUKONG_SYNERGIES || [];
  // Builds name spirits both "Apramana Bat" and "Apramana Bat (Spirit)": treat them as one.
  const norm = n => String(n || "").replace(/\s*\(Spirit\)$/i, "").trim().toLowerCase();
  const keyOf = ref => `${ref.cat === "transformation" ? "spell" : ref.cat}|${norm(ref.name)}`;

  function namesIn(ph) {
    const set = new Set();
    for (const ref of Object.values(ph.slots || {})) if (ref && ref.name) set.add(keyOf(ref));
    return set;
  }

  // Known synergies, sorted into complete / partial for this phase.
  function known(ph) {
    const have = namesIn(ph);
    const complete = [], partial = [];
    for (const s of LIST) {
      const got = s.items.filter(i => have.has(keyOf(i)));
      if (!got.length) continue;
      const missing = s.items.filter(i => !have.has(keyOf(i)));
      (missing.length ? partial : complete).push({ s, got, missing });
    }
    // Closest to complete first, then sets before combos.
    partial.sort((a, b) => (b.got.length / b.s.items.length) - (a.got.length / a.s.items.length) || b.got.length - a.got.length);
    return { complete, partial };
  }

  // Items that appear alongside this phase's items in at least 2 of your other builds.
  function fromBuilds(ctx, l, ph) {
    const have = namesIn(ph);
    if (!have.size) return [];
    const score = new Map();   // key -> { ref, builds: Set, with: Set }
    for (const other of ctx.state.loadouts) {
      if (other.id === l.id) continue;
      for (const p of other.phases) {
        const items = Object.values(p.slots || {}).filter(r => r && r.name);
        const keys = new Set(items.map(keyOf));
        const shared = [...keys].filter(k => have.has(k));
        if (!shared.length) continue;
        for (const r of items) {
          const k = keyOf(r);
          if (have.has(k)) continue;
          const e = score.get(k) || { ref: { cat: r.cat, name: r.name }, builds: new Set(), with: new Set() };
          e.builds.add(other.id);
          shared.forEach(x => e.with.add(x));
          score.set(k, e);
        }
      }
    }
    return [...score.values()].filter(e => e.builds.size >= 2)
      .sort((a, b) => b.builds.size - a.builds.size || b.with.size - a.with.size).slice(0, 8);
  }

  // Where an added item goes: a free slot of its type, or the only slot of a single-slot type.
  function targetSlot(ctx, ph, ref) {
    const slots = ctx.SLOT_LIST.filter(s => s.cat === ref.cat);
    const free = slots.find(s => !ph.slots[s.key] && !(ph.na || []).includes(s.key)) || slots.find(s => !ph.slots[s.key]);
    if (free) return free.key;
    return slots.length === 1 ? slots[0].key : null;
  }

  // Add items to a phase. Returns how many went in and which didn't fit.
  function addItems(ctx, ph, refs) {
    let added = 0;
    const noRoom = [];
    for (const r of refs) {
      const ref = { cat: r.cat, name: r.name };
      const c = ctx.state.customItems.find(x => x.cat === ref.cat && x.name === ref.name);
      if (c) ref.cid = c.id;
      const key = targetSlot(ctx, ph, ref);
      if (!key) { noRoom.push(ref.name); continue; }
      ph.slots[key] = ref;
      ph.na = (ph.na || []).filter(k => k !== key);
      added++;
    }
    return { added, noRoom };
  }

  const enc = s => encodeURIComponent(JSON.stringify(s));
  const dec = s => JSON.parse(decodeURIComponent(s));

  function html(ctx, l, ph) {
    const { esc, thumb, CATS } = ctx;
    const chip = (ref, addable, extra = "") => `<span class="syn-item ${addable ? "missing" : "have"}" title="${esc((CATS[ref.cat] || {}).label || ref.cat)}: ${esc(ref.name)}${esc(extra)}">
        ${thumb(ref, "xs")}<span>${esc(ref.name)}</span>${addable ? `<button class="syn-add" data-act="syn-add" data-items="${enc([ref])}" title="Add ${esc(ref.name)}" aria-label="Add ${esc(ref.name)}">+</button>` : ""}</span>`;
    const label = s => s.kind === "set" ? "Set" : s.source === "game" ? "Item text" : s.source === "wiki" ? "Wiki meta" : "Your builds";
    const bonus = s => s.bonus ? `<p class="syn-bonus">${esc(s.bonus)}</p>` : "";
    const wiki = s => {
      if (s.kind !== "set") return "";
      const first = s.items.find(i => ctx.wikiLink(i));
      return first ? ` <a href="${esc(ctx.wikiLink(first))}" target="_blank" rel="noopener" data-act="wiki">set bonus on the wiki ↗</a>` : "";
    };
    const empty = !Object.values(ph.slots || {}).some(Boolean);
    const { complete, partial } = known(ph);
    const builds = fromBuilds(ctx, l, ph);
    const parts = [];

    if (partial.length) parts.push(`<h4>Could complete</h4>${partial.slice(0, 6).map(({ s, got, missing }) => `<div class="syn">
        <div class="syn-head"><b>${esc(s.name)}</b><span class="syn-kind">${label(s)}</span><span class="syn-count">${got.length}/${s.items.length}</span>
          <button class="ghost small" data-act="syn-add" data-items="${enc(missing)}">Add ${missing.length > 1 ? `all ${missing.length}` : "it"}</button></div>
        <p class="syn-why">${esc(s.why)}${wiki(s)}</p>${bonus(s)}
        <div class="syn-items">${missing.map(r => chip(r, true)).join("")}${got.map(r => chip(r, false)).join("")}</div>
      </div>`).join("")}${partial.length > 6 ? `<p class="hint">${partial.length - 6} more partial matches.</p>` : ""}`);

    if (builds.length) parts.push(`<h4>Often paired in your builds</h4><div class="syn-items">${builds.map(e =>
      chip(e.ref, true, ` · with what's equipped in ${e.builds.size} of your builds`)).join("")}</div>`);

    if (complete.length) parts.push(`<h4>Active</h4><ul class="syn-active">${complete.map(({ s }) =>
      `<li title="${esc(s.bonus ? s.why + " " + s.bonus : s.why)}">✓ <b>${esc(s.name)}</b> <span class="syn-kind">${label(s)}</span></li>`).join("")}</ul>`);

    if (empty) {
      const cores = LIST.filter(s => s.core);
      parts.push(`<h4>Start from a core</h4><p class="hint">This phase is empty. Pick a core to drop its items in, then build around it.</p>
        ${cores.map(s => `<div class="syn">
          <div class="syn-head"><b>${esc(s.name)}</b><span class="syn-kind">${label(s)}</span>
            <button class="ghost small" data-act="syn-add" data-items="${enc(s.items)}">Use</button></div>
          <p class="syn-why">${esc(s.why)}</p>
          <div class="syn-items">${s.items.map(r => chip(r, false)).join("")}</div>
        </div>`).join("")}`);
    } else if (!parts.length) {
      parts.push('<p class="hint empty-panel">No known synergies with what\'s equipped yet. Add a few items and ideas show up here.</p>');
    }

    return `<section class="panel synergy-panel" data-panel="synergy">
      <header><h3>Synergies · ${esc(ph.name)}</h3></header>
      ${parts.join("")}
    </section>`;
  }

  return { html, addItems, known, fromBuilds, decode: dec };
})();
