// Merge approved community builds from Supabase into data/loadouts.json.
// Run by .github/workflows/approve-build.yml. Node 20+, no dependencies.
//
//   node tools/merge_approved.mjs merge   append approved rows to data/loadouts.json
//   node tools/merge_approved.mjs mark    mark rows already in loadouts.json as "merged"
//
// Needs SUPABASE_URL, SUPABASE_ANON_KEY and SUPABASE_ADMIN_TOKEN in the environment.
import { readFileSync, writeFileSync } from "node:fs";

const FILE = "data/loadouts.json";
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

const str = (v, max) => (typeof v === "string" ? v : v == null ? "" : String(v)).replace(/[\u0000-\u001f]/g, " ").trim().slice(0, max);

// Keep only known slot types and plain item names; anything else is dropped.
function cleanSlots(slots) {
  const out = {};
  for (const [cat, n] of Object.entries(SLOTS)) {
    const v = slots && slots[cat];
    if (v == null) continue;
    const list = (Array.isArray(v) ? v : n > 1 && str(v, 80).toLowerCase() === "none" ? Array(n).fill("none") : [v])
      .slice(0, n).map(x => (x == null ? null : str(x, 80) || null));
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

function slugify(name, taken) {
  const root = str(name, 60).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "community-build";
  let id = root, i = 2;
  while (taken.has(id)) id = `${root}-${i++}`;
  taken.add(id);
  return id;
}

function toLoadout(row, taken) {
  const b = row.build || {};
  const now = Date.now();
  const notes = Array.isArray(b.notes) ? b.notes : str(row.notes, 4000).split("\n");
  const l = {
    id: slugify(b.name || row.name, taken),
    name: str(b.name || row.name, 80) || "Community build",
    color: COLORS[Math.floor(Math.random() * COLORS.length)],
    created: now,
    updated: now,
    tags: (Array.isArray(b.tags) ? b.tags : row.tags || []).map(t => str(t, 24)).filter(Boolean).slice(0, 12),
    notes: notes.map(x => str(x, 500)).filter(Boolean).slice(0, 40),
    slots: cleanSlots(b.slots),
    alternatives: [],
    community: { submissionId: row.id, submitted: row.created_at },
  };
  const by = str(row.submitter, 60);
  if (by) l.community.submittedBy = by;
  const gating = cleanGating(b.gating);
  if (gating) l.gating = gating;
  return l;
}

const readData = () => JSON.parse(readFileSync(FILE, "utf8"));
const mergedIds = data => new Set((data.loadouts || []).map(l => l.community && l.community.submissionId).filter(Boolean));

async function merge() {
  const rows = await approvedRows();
  const data = readData();
  const done = mergedIds(data);
  const taken = new Set((data.loadouts || []).map(l => l.id));
  const fresh = rows.filter(r => !done.has(r.id));
  for (const r of fresh) data.loadouts.push(toLoadout(r, taken));
  if (fresh.length) writeFileSync(FILE, JSON.stringify(data, null, 2) + "\n");
  console.log(`Approved rows: ${rows.length}, newly added: ${fresh.length}`);
  for (const r of fresh) console.log(`  + ${r.name} (${r.id})`);
}

// Only after the commit is pushed: flip rows that are now in loadouts.json to "merged".
async function mark() {
  const done = mergedIds(readData());
  const rows = (await approvedRows()).filter(r => done.has(r.id));
  for (const r of rows) {
    const res = await fetch(`${base}?id=eq.${encodeURIComponent(r.id)}`, {
      method: "PATCH", headers: { ...headers, Prefer: "return=minimal" },
      body: JSON.stringify({ status: "merged", merged_at: new Date().toISOString() }),
    });
    if (!res.ok) throw new Error(`Supabase ${res.status} marking ${r.id}: ${await res.text()}`);
  }
  console.log(`Marked merged: ${rows.length}`);
}

const mode = process.argv[2];
(mode === "mark" ? mark() : mode === "merge" ? merge() : Promise.reject(new Error("Usage: merge | mark")))
  .catch(e => { console.error(e.message); process.exit(1); });
