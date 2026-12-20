// Apply approved community suggestions from Supabase to data/loadouts.json.
// Run by .github/workflows/approve-build.yml. Node 20+, no dependencies.
//
//   node tools/merge_approved.mjs merge   apply approved rows (new builds, edits, removals)
//   node tools/merge_approved.mjs mark    mark the rows the merge step handled as "merged"
//
// Needs SUPABASE_URL, SUPABASE_ANON_KEY and SUPABASE_ADMIN_TOKEN in the environment.
// MERGED_IDS_FILE (default .merged-ids.json) passes the handled row ids from merge to mark.
import { readFileSync, writeFileSync, existsSync } from "node:fs";

const FILE = "data/loadouts.json";
const IDS_FILE = process.env.MERGED_IDS_FILE || ".merged-ids.json";
const SLOTS = { weapon: 1, headgear: 1, chest: 1, arms: 1, legs: 1, gourd: 1, drink: 1, soak: 4, curio: 5,
  vessel: 1, spirit: 1, transformation: 1, spell: 4, relic: 6, keyitem: 2, consumable: 4 };
const COLORS = ["#d6a84a", "#b5382d", "#5f8fbf", "#6fae6a", "#9a6fc4", "#c97a3a", "#3fb5a8"];

const { SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_ADMIN_TOKEN } = process.env;
if (!SUPABASE_URL || !SUPABASE_ANON_KEY || !SUPABASE_ADMIN_TOKEN) {
  console.error("Missing SUPABASE_URL, SUPABASE_ANON_KEY or SUPABASE_ADMIN_TOKEN.");
  process.exit(1);
}
const base = SUPABASE_URL.replace(/\/+$/, "").replace(/\/rest\/v1$/, "") + "/rest/v1/pending_builds";
const headers = {
  apikey: SUPABASE_ANON_KEY,
  Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
  "x-admin-token": SUPABASE_ADMIN_TOKEN,
  "Content-Type": "application/json",
};

async function approvedRows() {
  const res = await fetch(`${base}?select=*&status=eq.approved&order=created_at.asc`, { headers });
  if (!res.ok) throw new Error(`Supabase ${res.status}: ${await res.text()}`);
  return res.json();
}

// ---------- cleaning: only known fields, plain text, sane sizes ----------
const str = (v, max) => (typeof v === "string" ? v : v == null ? "" : String(v)).replace(/[\u0000-\u001f]/g, " ").trim().slice(0, max);
const lines = (v, n, max) => (Array.isArray(v) ? v : str(v, n * max).split("\n")).map(x => str(x, max)).filter(Boolean).slice(0, n);

function cleanItem(x) {
  if (x == null) return null;
  if (typeof x === "object") {
    const name = str(x.name, 80);
    if (!name) return null;
    return x.relevant === false ? { name, relevant: false } : name;
  }
  return str(x, 80) || null;
}

function cleanSlots(slots) {
  const out = {};
  for (const [cat, n] of Object.entries(SLOTS)) {
    const v = slots && slots[cat];
    if (v == null) continue;
    const list = (Array.isArray(v) ? v : n > 1 && typeof v === "string" && str(v, 80).toLowerCase() === "none" ? Array(n).fill("none") : [v])
      .slice(0, n).map(cleanItem);
    while (list.length && list[list.length - 1] === null) list.pop();
    if (list.length) out[cat] = n === 1 ? list[0] : list;
  }
  return out;
}

function cleanGating(g) {
  if (!g || typeof g !== "object") return undefined;
  const out = {};
  if (Number.isInteger(+g.chapter) && +g.chapter >= 1 && +g.chapter <= 6) out.chapter = +g.chapter;
  if (g.ng !== "" && g.ng !== null && g.ng !== undefined && Number.isInteger(+g.ng) && +g.ng >= 0 && +g.ng <= 3) out.ng = +g.ng;
  if (g.secret) out.secret = str(g.secret, 120);
  return Object.keys(out).length ? out : undefined;
}

// Relic talents: { "Envious Tongue": ["Spread the Word"] }, at most 3 per relic.
function cleanRelicOptions(o) {
  const out = {};
  if (!o || typeof o !== "object" || Array.isArray(o)) return out;
  for (const [relic, list] of Object.entries(o).slice(0, 12)) {
    const k = str(relic, 80);
    const v = (Array.isArray(list) ? list : []).map(t => str(t, 80)).filter(Boolean).slice(0, 3);
    if (k && v.length) out[k] = [...new Set(v)];
  }
  return out;
}

const hash = s => { let h = 0; for (const c of String(s)) h = (h * 31 + c.charCodeAt(0)) >>> 0; return h; };

function cleanBuild(b, row) {
  b = b && typeof b === "object" ? b : {};
  const l = {
    name: str(b.name || row.name, 80) || "Community build",
    color: /^#[0-9a-f]{6}$/i.test(b.color || "") ? b.color : COLORS[hash(row.id) % COLORS.length],
    tags: (Array.isArray(b.tags) ? b.tags : row.tags || []).map(t => str(t, 24)).filter(Boolean).slice(0, 12),
    notes: lines(b.notes ?? row.notes, 40, 500),
  };
  const gating = cleanGating(b.gating);
  if (gating) l.gating = gating;
  if (Array.isArray(b.phases) && b.phases.length) {
    l.phases = b.phases.slice(0, 6).map((p, i) => {
      const ph = { name: str(p && p.name, 40) || `Phase ${i + 1}`, steps: lines(p && p.steps, 30, 300), notes: lines(p && p.notes, 20, 500), slots: cleanSlots(p && p.slots) };
      const pg = cleanGating(p && p.gating);
      if (pg) ph.gating = pg;
      return ph;
    });
  } else {
    l.slots = cleanSlots(b.slots);
  }
  l.relicOptions = cleanRelicOptions(b.relicOptions);
  l.alternatives = (Array.isArray(b.alternatives) ? b.alternatives : []).slice(0, 40)
    .filter(a => a && SLOTS[a.slot] && str(a.item, 80))
    .map(a => {
      const out = { slot: a.slot, item: str(a.item, 80) };
      if (a.group) out.group = str(a.group, 60);
      if (a.note) out.note = str(a.note, 200);
      return out;
    });
  return l;
}

function slugify(name, taken) {
  const root = str(name, 60).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "community-build";
  let id = root, i = 2;
  while (taken.has(id)) id = `${root}-${i++}`;
  taken.add(id);
  return id;
}

// ---------- applying ----------
const readData = () => JSON.parse(readFileSync(FILE, "utf8"));

function apply(data, row, taken) {
  const kind = row.kind || "create";
  const now = Date.now();
  const list = data.loadouts;
  if (kind === "create") {
    if (list.some(l => l.community && l.community.submissionId === row.id)) return "already added";
    const b = cleanBuild(row.build, row);
    const l = { id: slugify(b.name, taken), ...b, created: now, updated: now, community: { submissionId: row.id, submitted: row.created_at } };
    const by = str(row.submitter, 60);
    if (by) l.community.submittedBy = by;
    list.push(l);
    return `added "${l.name}" as ${l.id}`;
  }
  const i = list.findIndex(l => l.id === row.target_id);
  if (i < 0) return `skipped: no build with id "${row.target_id}"`;
  if (kind === "delete") {
    const [gone] = list.splice(i, 1);
    if (data.equipped === gone.id) data.equipped = list[0] ? list[0].id : null;
    return `removed "${gone.name}"`;
  }
  if (kind === "edit") {
    const old = list[i];
    if (old.community && old.community.lastEditSubmission === row.id) return "already applied";
    const b = cleanBuild(row.build, row);
    const next = { id: old.id, ...b, created: old.created || now, updated: now };
    next.community = { ...(old.community || {}), lastEditSubmission: row.id };
    list[i] = next;
    return `updated "${next.name}"`;
  }
  return `skipped: unknown kind "${kind}"`;
}

async function merge() {
  const rows = await approvedRows();
  const data = readData();
  const taken = new Set(data.loadouts.map(l => l.id));
  const before = JSON.stringify(data);
  const handled = [];
  for (const r of rows) {
    console.log(`  ${r.kind || "create"} ${r.id}: ${apply(data, r, taken)}`);
    handled.push(r.id);
  }
  if (JSON.stringify(data) !== before) writeFileSync(FILE, JSON.stringify(data, null, 2) + "\n");
  writeFileSync(IDS_FILE, JSON.stringify(handled));
  console.log(`Approved rows handled: ${handled.length}`);
}

// Only after the commit is pushed: flip the rows the merge step handled to "merged".
async function mark() {
  const ids = existsSync(IDS_FILE) ? JSON.parse(readFileSync(IDS_FILE, "utf8")) : [];
  for (const id of ids) {
    const res = await fetch(`${base}?id=eq.${encodeURIComponent(id)}&status=eq.approved`, {
      method: "PATCH", headers: { ...headers, Prefer: "return=minimal" },
      body: JSON.stringify({ status: "merged", merged_at: new Date().toISOString() }),
    });
    if (!res.ok) throw new Error(`Supabase ${res.status} marking ${id}: ${await res.text()}`);
  }
  console.log(`Marked merged: ${ids.length}`);
}

const mode = process.argv[2];
(mode === "mark" ? mark() : mode === "merge" ? merge() : Promise.reject(new Error("Usage: merge | mark")))
  .catch(e => { console.error(e.message); process.exit(1); });
