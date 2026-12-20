/* Compare view: put 2 or more builds (or variants of one build) side by side
   and total up the gear stats in data/stats.js for each.

   app.js calls WukongCompare.render(main, ctx) whenever the Compare tab is shown.
   A column is { id, phase, alts }: a loadout, which phase (-1 = last phase), and
   which of its alternatives are swapped in. Columns live in state.compare. */
(() => {
  "use strict";

  const STATS_DB = window.WUKONG_STATS || {};
  const UI_KEY = "wukong-compare-ui";

  // Higher is better for every stat shown here.
  const STAT_ROWS = [
    { key: "attack", label: "Attack" },
    { key: "defense", label: "Defense" },
    { key: "crit", label: "Crit chance", pct: true },
    { key: "critdmg", label: "Crit damage", pct: true },
    { key: "health", label: "Max health" },
    { key: "mana", label: "Max mana" },
    { key: "stamina", label: "Max stamina" },
    { key: "resist_burn", label: "Burn resist" },
    { key: "resist_chill", label: "Chill resist" },
    { key: "resist_poison", label: "Poison resist" },
    { key: "resist_shock", label: "Shock resist" },
  ];

  let ui = { tier: "max", allSlots: false };
  try { Object.assign(ui, JSON.parse(localStorage.getItem(UI_KEY)) || {}); } catch { /* ignore */ }
  const saveUi = () => { try { localStorage.setItem(UI_KEY, JSON.stringify(ui)); } catch { /* full */ } };

  // Alternative ids are regenerated on every load, so key swaps by slot + item.
  const altKey = a => `${a.slot}:${a.item}`;
  const fmt = (n, pct) => {
    const v = Math.round(n * 10) / 10;
    return (Number.isInteger(v) ? String(v) : v.toFixed(1)) + (pct ? "%" : "");
  };
  const signed = (n, pct) => (n > 0 ? "+" : n < 0 ? "−" : "±") + fmt(Math.abs(n), pct);

  function statValue(v) {
    if (Array.isArray(v)) return ui.tier === "base" ? v[0] : v[v.length - 1];
    return v;
  }

  // Old saves stored plain loadout ids; turn every entry into a column object.
  function columns(state) {
    const valid = (state.compare || [])
      .map(c => (typeof c === "string" ? { id: c } : c))
      .filter(c => c && state.loadouts.some(l => l.id === c.id))
      .map(c => ({ id: c.id, phase: Number.isInteger(c.phase) ? c.phase : -1, alts: Array.isArray(c.alts) ? c.alts : [] }));
    // Make sure there is something to compare.
    for (const l of [state.loadouts.find(x => x.id === state.selectedId), ...state.loadouts]) {
      if (valid.length >= 2 || !l) break;
      if (!valid.some(c => c.id === l.id && !c.alts.length)) valid.push({ id: l.id, phase: -1, alts: [] });
    }
    state.compare = valid;
    return valid;
  }

  // The slots a column ends up with: chosen phase + swapped-in alternatives.
  function build(ctx, col) {
    const l = ctx.state.loadouts.find(x => x.id === col.id);
    const pi = col.phase < 0 || col.phase >= l.phases.length ? l.phases.length - 1 : col.phase;
    const slots = { ...l.phases[pi].slots };
    const swaps = [];
    for (const a of l.alternatives || []) {
      if (!col.alts.includes(altKey(a))) continue;
      const keys = ctx.SLOT_LIST.filter(s => s.cat === a.slot).map(s => s.key);
      if (!keys.length) continue;
      if (keys.some(k => slots[k] && slots[k].name === a.item)) continue;
      // Single slot: replace it. Several (curios, soaks...): first empty one, else the last one.
      const key = keys.length === 1 ? keys[0] : (keys.find(k => !slots[k]) || keys[keys.length - 1]);
      swaps.push({ key, from: slots[key] ? slots[key].name : "", to: a.item });
      slots[key] = { name: a.item, cat: a.slot, cid: a.cid };
    }
    const totals = {}, sources = {}, effects = [];
    for (const s of ctx.SLOT_LIST) {
      const ref = slots[s.key];
      if (!ref || !ref.name) continue;
      const entry = STATS_DB[ref.name];
      if (!entry) continue;
      for (const [k, raw] of Object.entries(entry.stats || {})) {
        const v = statValue(raw);
        if (typeof v !== "number") continue;
        totals[k] = (totals[k] || 0) + v;
        (sources[k] = sources[k] || []).push(`${ref.name} +${fmt(v)}`);
      }
      if (entry.effect && !entry.stats) effects.push({ name: ref.name, text: entry.effect });
    }
    return { l, pi, slots, swaps, totals, sources, effects };
  }

  function render(main, ctx) {
    const { state, esc, thumb } = ctx;
    const cols = columns(state);
    const builds = cols.map(c => build(ctx, c));

    if (state.loadouts.length < 1) {
      main.innerHTML = `<p class="cmp-empty">Make a loadout first, then come back to compare.</p>`;
      return;
    }

    const addOpts = state.loadouts.map(l => {
      const n = (l.alternatives || []).length;
      return `<option value="${esc(l.id)}">${esc(l.name)}${n ? ` (${n} variant${n === 1 ? "" : "s"})` : ""}</option>`;
    }).join("");

    // ----- column headers -----
    const head = builds.map((b, i) => {
      const col = cols[i];
      const alts = b.l.alternatives || [];
      const phaseOpts = b.l.phases.length > 1
        ? `<select class="cmp-phase" data-cmpx="phase" data-i="${i}" aria-label="Phase for ${esc(b.l.name)}">
            ${b.l.phases.map((p, pi) => `<option value="${pi}" ${pi === b.pi ? "selected" : ""}>${esc(p.name || `Phase ${pi + 1}`)}</option>`).join("")}
          </select>`
        : "";
      const swapped = b.swaps.map(w => w.to);
      const altList = alts.length ? `<details class="cmp-alts">
          <summary>${swapped.length ? `With ${esc(swapped.join(", "))}` : `Variants (${alts.length})`}</summary>
          ${alts.map(a => `<label title="${esc(a.note || "")}"><input type="checkbox" data-cmpx="alt" data-i="${i}" value="${esc(altKey(a))}" ${col.alts.includes(altKey(a)) ? "checked" : ""}>
            <span>${a.group ? `<em>${esc(a.group)}:</em> ` : ""}${esc(a.item)}</span></label>`).join("")}
          <button type="button" class="link" data-cmpx="variants" data-i="${i}">Add each as its own column</button>
        </details>` : "";
      return `<th class="cmp-col" style="--c:${esc(b.l.color || "#d6a84a")}">
        <div class="cmp-colhead">
          <span class="cmp-name">${esc(b.l.name)}</span>
          ${i === 0 ? '<span class="cmp-base" title="Differences are measured against this column">baseline</span>' : `<button type="button" class="link" data-cmpx="base" data-i="${i}" title="Measure differences against this column">set baseline</button>`}
          <button type="button" class="icon" data-cmpx="remove" data-i="${i}" aria-label="Remove ${esc(b.l.name)}" ${cols.length < 2 ? "disabled" : ""}>✕</button>
        </div>
        ${phaseOpts}
        ${altList}
      </th>`;
    }).join("");

    // ----- stat rows -----
    const shown = STAT_ROWS.filter(r => builds.some(b => b.totals[r.key]));
    const statRows = shown.map(r => {
      const vals = builds.map(b => b.totals[r.key] || 0);
      const hi = Math.max(...vals), lo = Math.min(...vals);
      const cells = vals.map((v, i) => {
        const cls = hi === lo ? "" : v === hi ? "best" : v === lo ? "worst" : "";
        const d = v - vals[0];
        const delta = i > 0 ? `<span class="cmp-delta ${d > 0 ? "up" : d < 0 ? "down" : ""}">${d ? signed(d, r.pct) : "same"}</span>` : "";
        const src = (builds[i].sources[r.key] || []).join("\n");
        return `<td class="cmp-stat ${cls}" title="${esc(src || "Nothing in this build adds " + r.label)}"><span class="cmp-num">${fmt(v, r.pct)}</span>${delta}</td>`;
      }).join("");
      return `<tr><th scope="row" class="cmp-label">${esc(r.label)}</th>${cells}</tr>`;
    }).join("") || `<tr><td class="cmp-note" colspan="${cols.length + 1}">None of the chosen gear has stats on the wiki.</td></tr>`;

    // ----- gear rows -----
    let diffCount = 0;
    const gearRows = ctx.SLOT_LIST.map(s => {
      const refs = builds.map(b => b.slots[s.key]);
      const names = refs.map(r => (r && r.name) || "");
      if (names.every(n => !n)) return "";
      const diff = names.some(n => n !== names[0]);
      if (diff) diffCount++;
      if (!diff && !ui.allSlots) return "";
      const cells = refs.map((ref, i) => {
        if (!ref || !ref.name) return `<td class="cmp-gear none">—</td>`;
        const e = STATS_DB[ref.name];
        const bits = e && e.stats ? Object.entries(e.stats).map(([k, v]) => {
          const row = STAT_ROWS.find(r => r.key === k);
          return row ? `${fmt(statValue(v), row.pct)} ${row.label.replace(/^Max /, "").toLowerCase()}` : "";
        }).filter(Boolean).join(", ") : "";
        const swapped = builds[i].swaps.some(w => w.key === s.key);
        return `<td class="cmp-gear${swapped ? " swapped" : ""}"><span class="cell-item">${thumb(ref, "sm")}<span>${esc(ref.name)}${bits ? `<small>${esc(bits)}</small>` : ""}</span></span></td>`;
      }).join("");
      return `<tr class="${diff ? "diff" : ""}"><th scope="row" class="cmp-label">${esc(s.label)}</th>${cells}</tr>`;
    }).join("");

    // ----- effects not in the totals -----
    const effectRow = builds.some(b => b.effects.length)
      ? `<tr><th scope="row" class="cmp-label">Effects</th>${builds.map(b => `<td class="cmp-effects">${b.effects.length
          ? `<details><summary>${b.effects.length} item effect${b.effects.length === 1 ? "" : "s"}</summary><ul>${b.effects.map(e => `<li><b>${esc(e.name)}</b> ${esc(e.text)}</li>`).join("")}</ul></details>`
          : '<span class="none">—</span>'}</td>`).join("")}</tr>`
      : "";

    main.innerHTML = `<div class="cmp" id="cmp-root">
      <div class="cmp-bar">
        <label>Add a build <select data-cmpx="add"><option value="">Choose…</option>${addOpts}</select></label>
        <label>Gear level <select data-cmpx="tier">
          <option value="max" ${ui.tier === "max" ? "selected" : ""}>Fully upgraded</option>
          <option value="base" ${ui.tier === "base" ? "selected" : ""}>Base (not upgraded)</option>
        </select></label>
        <label class="cmp-check"><input type="checkbox" data-cmpx="allslots" ${ui.allSlots ? "checked" : ""}> Show matching slots too</label>
        <span class="hint">${cols.length} builds · ${diffCount} slot${diffCount === 1 ? "" : "s"} differ</span>
      </div>
      <div class="cmp-scroll">
        <table class="cmp-table" style="--n:${cols.length}">
          <thead><tr><th class="cmp-corner"></th>${head}</tr></thead>
          <tbody>
            <tr class="cmp-section"><th colspan="${cols.length + 1}">Stat totals <small>green = best, red = worst, +/− vs baseline</small></th></tr>
            ${statRows}
            <tr class="cmp-section"><th colspan="${cols.length + 1}">Gear ${ui.allSlots ? "" : "<small>slots that differ</small>"}</th></tr>
            ${gearRows || `<tr><td class="cmp-note" colspan="${cols.length + 1}">Every slot matches.</td></tr>`}
            ${effectRow}
          </tbody>
        </table>
      </div>
      <p class="cmp-foot">Stats come from the Black Myth: Wukong wiki (rebuild with <code>python tools/fetch_stats.py</code>).
        Totals add up flat gear stats only: set bonuses, conditional effects, gourds, drinks, soaks, spirits and spells
        aren't counted. Hover a number to see which items add to it.</p>
    </div>`;

    wire(main.querySelector("#cmp-root"), ctx, cols);
  }

  function wire(root, ctx, cols) {
    const { state } = ctx;
    const commit = () => { state.compare = cols; ctx.save(); ctx.rerender(); };
    root.addEventListener("change", e => {
      const t = e.target, act = t.dataset.cmpx, i = +t.dataset.i;
      if (act === "add" && t.value) { cols.push({ id: t.value, phase: -1, alts: [] }); return commit(); }
      if (act === "tier") { ui.tier = t.value; saveUi(); return ctx.rerender(); }
      if (act === "allslots") { ui.allSlots = t.checked; saveUi(); return ctx.rerender(); }
      if (act === "phase") { cols[i].phase = +t.value; return commit(); }
      if (act === "alt") {
        const col = cols[i];
        const l = state.loadouts.find(x => x.id === col.id);
        const alt = l && (l.alternatives || []).find(a => altKey(a) === t.value);
        if (!alt) return ctx.rerender();
        if (t.checked) {
          // Only one swap per single-slot category (two staffs can't both be equipped).
          const single = ctx.SLOT_LIST.filter(s => s.cat === alt.slot).length === 1;
          if (single) col.alts = col.alts.filter(k => {
            const o = l.alternatives.find(a => altKey(a) === k);
            return !o || o.slot !== alt.slot;
          });
          col.alts.push(t.value);
        } else col.alts = col.alts.filter(k => k !== t.value);
        return commit();
      }
    });
    root.addEventListener("click", e => {
      const b = e.target.closest("button[data-cmpx]");
      if (!b) return;
      const act = b.dataset.cmpx, i = +b.dataset.i;
      if (act === "remove" && cols.length > 1) { cols.splice(i, 1); return commit(); }
      if (act === "base") { cols.unshift(cols.splice(i, 1)[0]); return commit(); }
      if (act === "variants") {
        // Base build plus one column per alternative.
        const col = cols[i];
        const l = state.loadouts.find(x => x.id === col.id);
        const extra = (l.alternatives || []).map(a => ({ id: l.id, phase: col.phase, alts: [altKey(a)] }));
        cols.splice(i, 1, { id: l.id, phase: col.phase, alts: [] }, ...extra);
        return commit();
      }
    });
  }

  window.WukongCompare = { render };
})();
