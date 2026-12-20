/* Community suggestions: every change to the shared builds goes through review.
 *
 * Visitors can edit, create and delete builds in the app as usual, but on the public site that
 * only changes their own browser copy. The "Submit for review" tab lists those differences
 * from the published data/loadouts.json and sends them to the Supabase table pending_builds
 * as suggestions: kind "create", "edit" or "delete". It also has a form for typing in a new
 * build from scratch. The PIN-gated Admin tab approves or rejects them, and
 * .github/workflows/approve-build.yml applies approved ones to data/loadouts.json.
 * The Feedback tab is separate: it sends comments about the site itself to the Supabase table
 * feedback, which the Admin tab shows in its own "Site feedback" section.
 * Talks to Supabase's REST API directly, so no Supabase library is needed.
 */
window.WukongCommunity = (() => {
  "use strict";

  const CFG = window.WUKONG_CONFIG || {};
  const TOKEN_KEY = "wukong-admin-token";
  const PIN_KEY = "wukong-admin-pin-ok";
  const COOLDOWN_KEY = "wukong-last-submit";
  const SENT_KEY = "wukong-sent-changes";      // change signature -> time sent, so sent ones don't show again
  const NG_LABELS = ["NG", "NG+1", "NG+2", "NG+3"];
  const KIND_LABEL = { create: "New build", edit: "Edit", delete: "Remove" };
  const ARCHIVE_AFTER = 6 * 3600_000;          // rejected rows leave the main view 6 hours after rejection
  // Client-side speed check (the database does the real one, see supabase/setup.sql "Bot detection").
  const BURST_KEY = "wukong-submit-times";
  const BURST_N = 5, BURST_MS = 10_000, BURST_LOCK_MS = 10 * 60_000;
  // Site feedback (the Feedback tab): its own table and cooldown, separate from build submissions.
  const FB_COOLDOWN_KEY = "wukong-last-feedback";
  const FB_TYPES = { bug: "Bug report", feature: "Feature request", general: "General feedback" };

  const configured = () => CFG.SUPABASE_URL && CFG.SUPABASE_ANON_KEY && !/YOUR-|PASTE/.test(CFG.SUPABASE_URL + CFG.SUPABASE_ANON_KEY);
  // Admin sign-in lives only in this page's memory and is wiped whenever you leave the Admin tab,
  // switch or hide the browser tab, refresh or close: the PIN and token are asked for every time.
  let adminAuth = { pin: false, token: "" };
  const adminToken = () => adminAuth.token;
  // Clean up anything older versions of the app stored.
  try { sessionStorage.removeItem(TOKEN_KEY); localStorage.removeItem(TOKEN_KEY); sessionStorage.removeItem(PIN_KEY); } catch { /* ignore */ }
  function lock() {
    const was = adminAuth.pin || adminAuth.token;
    adminAuth = { pin: false, token: "" };
    adminRows = null;
    adminMsg = "";
    fbRows = null;
    fbErr = "";
    closeReview();
    return !!was;
  }
  const api = (path, opts = {}, admin = false) => {
    const headers = {
      apikey: CFG.SUPABASE_ANON_KEY,
      Authorization: `Bearer ${CFG.SUPABASE_ANON_KEY}`,
      "Content-Type": "application/json",
      ...(admin ? { "x-admin-token": adminToken() } : {}),
      ...(opts.headers || {}),
    };
    return fetch(`${CFG.SUPABASE_URL.replace(/\/+$/, "").replace(/\/rest\/v1$/, "")}/rest/v1/${path}`, { ...opts, headers });
  };

  let ctx = null;          // { state, SLOT_LIST, GROUPS, CATS, itemsFor, esc, thumb, toast, rerender, Store, save }
  let draft = null;        // new-build form contents, kept while switching tabs
  let adminRows = null;    // last loaded submissions
  let adminMsg = "";
  let archiveOpen = false;
  let published = null;    // { byId: Map(id -> file-format loadout) } from the deployed loadouts.json
  let publishedErr = "";
  let changeSel = {};      // change key -> checked
  let changeMeta = { note: "", submitter: "" };
  // Admin review panel: the pending submission open in the full Editor view.
  let reviewId = null;     // pending_builds id being reviewed
  let reviewL = null;      // that build as an in-memory loadout the Editor view edits
  let reviewOrig = "";     // its starting contents, to tell whether you've tweaked it
  let fbDraft = { type: "general", message: "", contact: "" };   // Feedback tab form, kept while switching tabs
  let fbRows = null;       // admin: loaded feedback rows
  let fbErr = "";          // admin: why feedback couldn't load

  // ---------- published data and local differences ----------
  async function loadPublished(force) {
    if (published && !force) return published;
    try {
      const res = await fetch("data/loadouts.json", { cache: "no-store" });
      if (!res.ok) throw new Error(res.status);
      const json = await res.json();
      // Round-trip through the app's own reader/writer so formatting differences don't count as edits.
      const parsed = ctx.Store.fromFile(json).data;
      published = { byId: new Map(parsed.loadouts.map(l => [l.id, fileForm(l, parsed.customItems)])) };
      publishedErr = "";
    } catch (e) {
      published = { byId: new Map() };
      publishedErr = "Couldn't read the published builds, so your changes can't be compared right now.";
    }
    return published;
  }

  // One loadout in loadouts.json format, without timestamps, for comparing.
  function fileForm(l, customItems) {
    const { state, Store } = ctx;
    const out = Store.toFile({ loadouts: [l], equippedId: null, customItems: customItems || state.customItems || [], imageOverrides: {}, itemGates: {} }).loadouts[0];
    return strip(out);
  }
  const strip = l => { const { created, updated, ...rest } = l || {}; return rest; };
  const canon = v => JSON.stringify(v, (k, x) => (x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort()) : x));

  function localChanges() {
    if (!published || ctx.Store.mode !== "static") return [];
    const local = ctx.state.loadouts.filter(l => !String(l.id).startsWith("sub-"));
    const out = [];
    const seen = new Set();
    for (const l of local) {
      seen.add(l.id);
      const mine = fileForm(l);
      const pub = published.byId.get(l.id);
      if (!pub) out.push({ key: `create:${l.id}`, kind: "create", id: l.id, name: l.name, build: mine });
      else if (canon(mine) !== canon(strip(pub))) out.push({ key: `edit:${l.id}`, kind: "edit", id: l.id, name: l.name, build: mine, before: strip(pub) });
    }
    for (const [id, pub] of published.byId) {
      if (!seen.has(id)) out.push({ key: `delete:${id}`, kind: "delete", id, name: pub.name, build: strip(pub) });
    }
    const sent = sentMap();
    return out.map(c => ({ ...c, sig: `${c.key}:${hash(canon(c.build))}` })).filter(c => !sent[c.sig]);
  }
  // ---------- duplicate builds ----------
  // A build's gear, for spotting copies: the items in its final phase, as "slot:item" sorted, so
  // curio/relic order and "not relevant" tags don't matter. Matches gear_sig() in supabase/setup.sql.
  function gearSig(b) {
    if (!b) return "";
    const phases = Array.isArray(b.phases) && b.phases.length ? b.phases : [{ slots: b.slots || {} }];
    const out = [];
    for (const [cat, v] of Object.entries(phases[phases.length - 1].slots || {})) {
      for (const x of Array.isArray(v) ? v : [v]) {
        if (x == null) continue;
        const n = String(typeof x === "object" ? x.name || "" : x).trim().toLowerCase();
        if (n && n !== "none") out.push(`${cat}:${n}`);
      }
    }
    return out.sort().join("|");
  }
  // The published build with exactly this gear (not counting the build itself, for edits), or null.
  function publishedTwin(build, selfId) {
    const s = gearSig(build);
    if (!s || !published) return null;
    for (const [id, pub] of published.byId) if (id !== selfId && gearSig(pub) === s) return pub;
    return null;
  }
  const twinMsg = (pub, what) => `${what} has the same items as “${pub.name}”, which is already on the site. Change at least one item, or edit “${pub.name}” instead.`;
  // The database refuses a build whose gear matches one already waiting for review (see setup.sql).
  const sendError = e => e.dupe || `Couldn't send it: ${e.message}`;

  const hash = s => { let h = 0; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0; return (h >>> 0).toString(36); };
  const sentMap = () => { try { return JSON.parse(sessionStorage.getItem(SENT_KEY)) || {}; } catch { return {}; } };

  // ---------- what changed, in words ----------
  function flatSlots(l) {
    const out = {};
    const phases = l.phases && l.phases.length ? l.phases : [{ name: "", slots: l.slots || {} }];
    const multi = phases.length > 1;
    for (const ph of phases) {
      for (const s of ctx.SLOT_LIST) {
        const v = (ph.slots || {})[s.cat];
        const raw = Array.isArray(v) ? v[+s.key.split(".")[1]] : s.key.endsWith(".0") ? v : null;
        if (raw == null) continue;
        const name = typeof raw === "object" ? `${raw.name} (not relevant)` : String(raw).toLowerCase() === "none" ? "— not relevant" : String(raw);
        out[`${multi ? ph.name + " · " : ""}${s.label}`] = name;
      }
    }
    return out;
  }
  function diffLines(before, after) {
    const out = [];
    if (before.name !== after.name) out.push(`Name: ${before.name} → ${after.name}`);
    if (canon(before.tags || []) !== canon(after.tags || [])) out.push(`Tags: ${(after.tags || []).join(", ") || "none"}`);
    if (canon(before.gating || {}) !== canon(after.gating || {})) out.push(`Availability: ${gateText(after.gating) || "cleared"}`);
    if (canon(before.notes || []) !== canon(after.notes || [])) out.push("Build notes changed");
    if (canon(before.relicOptions || {}) !== canon(after.relicOptions || {})) out.push(`Relic talents: ${Object.entries(after.relicOptions || {}).map(([r, t]) => `${r} (${t.join(", ")})`).join("; ") || "none"}`);
    const a = flatSlots(before), b = flatSlots(after);
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
      if (a[k] !== b[k]) out.push(`${k}: ${a[k] || "empty"} → ${b[k] || "empty"}`);
    }
    const steps = l => canon((l.phases || []).map(p => [p.name, p.steps, p.notes, p.gating]));
    if (steps(before) !== steps(after)) out.push("Phases, steps or phase notes changed");
    if (canon(before.alternatives || []) !== canon(after.alternatives || [])) out.push("Alternatives changed");
    return out.length ? out : ["Small changes (colour or order)"];
  }
  const gateText = g => g ? [g.chapter ? `Ch ${g.chapter}+` : "", g.ng !== undefined && g.ng !== null && g.ng !== "" ? NG_LABELS[g.ng] || "" : "", g.secret ? `🔒 ${g.secret}` : ""].filter(Boolean).join(" · ") : "";

  // ---------- submit tab ----------
  function emptyDraft() {
    return { name: "", tags: "", notes: "", submitter: "", chapter: "", ng: "", secret: "", slots: {}, from: "" };
  }

  // Prefill the new-build form from one of your loadouts (its final phase).
  function draftFrom(l) {
    const ph = l.phases[l.phases.length - 1];
    const slots = {};
    for (const s of ctx.SLOT_LIST) {
      if (ph.slots[s.key]) slots[s.key] = ph.slots[s.key].name;
      else if ((ph.na || []).includes(s.key)) slots[s.key] = "none";
    }
    const g = l.gating || {};
    return {
      ...emptyDraft(), from: l.id, name: l.name, tags: l.tags.join(", "), notes: l.notes || "",
      chapter: g.chapter || "", ng: g.ng ?? "", secret: g.secret || "", slots,
    };
  }

  function changesPanel() {
    const { esc, Store } = ctx;
    if (Store.mode === "file") return `<section class="panel wide"><header><h3>Your changes</h3></header>
      <p class="hint">You're editing loadouts.json directly (start.bat), so your changes don't need review. Commit and push them as usual.</p></section>`;
    if (Store.mode !== "static") return "";
    if (!published) { loadPublished().then(() => { if (ctx.state.view === "submit") ctx.rerender(); }); return '<section class="panel wide"><p class="hint">Checking your changes…</p></section>'; }
    const changes = localChanges();
    for (const c of changes) if (!(c.key in changeSel)) changeSel[c.key] = true;
    const picked = changes.filter(c => changeSel[c.key]);
    return `<section class="panel wide changes">
      <header><h3>Your changes <span class="hint">(${changes.length})</span></h3>
        <button type="button" class="ghost small" data-cact="recheck">Check again</button></header>
      <p class="hint">Edits, new builds and deletions you make here only change your own copy of the site.
        Send them for review and, once approved, everyone gets them.</p>
      ${publishedErr ? `<p class="status-inline">${esc(publishedErr)}</p>` : ""}
      ${changes.length ? `<div class="change-list">${changes.map(c => `<label class="change">
          <input type="checkbox" data-change="${esc(c.key)}" ${changeSel[c.key] ? "checked" : ""}>
          <span class="kind kind-${esc(c.kind)}">${esc(KIND_LABEL[c.kind] || c.kind)}</span>
          <span class="change-body"><b>${esc(c.name)}</b>
            <span class="hint">${c.kind === "edit" ? diffLines(c.before, c.build).map(esc).join(" · ") : c.kind === "delete" ? "Remove this build from the site" : "Add this build to the site"}</span></span>
        </label>`).join("")}</div>
        <div class="community-grid">
          <label class="field">Your name (optional)<input data-cm="submitter" value="${esc(changeMeta.submitter)}" maxlength="60"></label>
          <label class="field wide">Why? (optional, helps the review)<textarea data-cm="note" rows="2" maxlength="1000">${esc(changeMeta.note)}</textarea></label>
        </div>
        <div class="community-foot"><span id="changes-msg" class="hint" role="status"></span>
          <button type="button" class="primary" data-cact="send-changes" ${configured() && picked.length ? "" : "disabled"}>Send ${picked.length} for review</button></div>`
        : '<p class="hint empty-panel">No changes yet. Edit, add or delete a build in the Editor and it shows up here.</p>'}
    </section>`;
  }

  function renderSubmit(main) {
    const { esc, state, SLOT_LIST, GROUPS, CATS } = ctx;
    if (!draft) draft = emptyDraft();
    const d = draft;
    const opt = (v, label, cur) => `<option value="${esc(v)}" ${String(cur) === String(v) ? "selected" : ""}>${label}</option>`;
    main.innerHTML = `<div class="community">
      <header class="community-head">
        <h2>Submit for review</h2>
        <p class="hint">No account needed. Every change to the shared builds, whether it's a new build, an edit or a removal, goes to a review queue first.</p>
        ${configured() ? "" : '<p class="status-inline">Submissions aren\'t set up on this site yet (js/config.js has no Supabase keys).</p>'}
      </header>
      ${changesPanel()}
      <form class="panel wide" id="submit-form" autocomplete="off">
        <header><h3>Or type in a new build</h3></header>
        <p class="hint">Type <b>none</b> in a slot that doesn't matter for the build, leave it blank if you don't know.</p>
        <div class="community-grid">
          <label class="field">Start from one of your loadouts
            <select data-cf="from">${opt("", "Blank form", d.from)}${state.loadouts.map(l => opt(l.id, esc(l.name), d.from)).join("")}</select>
          </label>
          <label class="field">Build name *<input data-cf="name" value="${esc(d.name)}" maxlength="80" required></label>
          <label class="field">Tags (comma separated)<input data-cf="tags" value="${esc(d.tags)}" maxlength="200" placeholder="tank, poison, cheese"></label>
          <label class="field">Your name (optional)<input data-cf="submitter" value="${esc(d.submitter)}" maxlength="60" placeholder="Shown with the build"></label>
          <label class="field">Available from chapter
            <select data-cf="chapter">${opt("", "—", d.chapter)}${[1, 2, 3, 4, 5, 6].map(c => opt(c, `Chapter ${c}`, d.chapter)).join("")}</select>
          </label>
          <label class="field">NG cycle
            <select data-cf="ng">${opt("", "—", d.ng)}${NG_LABELS.map((n, i) => opt(i, n, d.ng)).join("")}</select>
          </label>
          <label class="field wide">Needs a gauntlet / secret?<input data-cf="secret" value="${esc(d.secret)}" maxlength="120" placeholder="Leave blank if none"></label>
          <label class="field wide">Notes: how it works, how to play it (one point per line)
            <textarea data-cf="notes" rows="5" maxlength="4000">${esc(d.notes)}</textarea></label>
          <label class="hp" aria-hidden="true">Website<input data-cf="website" tabindex="-1" autocomplete="off"></label>
        </div>
        <div class="groups">
          ${GROUPS.map(g => `<section class="group"><h3>${esc(g.title)}</h3><div class="cslots">
            ${SLOT_LIST.filter(s => s.group === g.title).map(s => `<label class="cslot">
              <span class="slot-label">${esc(s.label)}</span>
              <input data-cslot="${s.key}" data-ccat="${s.cat}" value="${esc(d.slots[s.key] || "")}" maxlength="80" placeholder="Pick or type…"
                role="combobox" aria-autocomplete="list" aria-expanded="false" autocomplete="off">
            </label>`).join("")}
          </div></section>`).join("")}
        </div>
        <footer class="community-foot">
          <span id="submit-msg" class="hint" role="status"></span>
          <button type="button" class="ghost" data-cact="reset">Clear form</button>
          <button type="submit" class="primary" ${configured() ? "" : "disabled"}>Submit for review</button>
        </footer>
      </form>
    </div>`;
  }

  function formPayload(d) {
    const { SLOT_LIST } = ctx;
    const counts = {};
    SLOT_LIST.forEach(s => { counts[s.cat] = (counts[s.cat] || 0) + 1; });
    const slots = {};
    for (const [cat, n] of Object.entries(counts)) {
      const names = Array.from({ length: n }, (_, i) => (d.slots[`${cat}.${i}`] || "").trim() || null);
      while (names.length && names[names.length - 1] === null) names.pop();
      if (names.length) slots[cat] = n === 1 ? names[0] : names;
    }
    const gating = {};
    if (d.chapter !== "") gating.chapter = +d.chapter;
    if (d.ng !== "") gating.ng = +d.ng;
    if (d.secret.trim()) gating.secret = d.secret.trim();
    const tags = d.tags.split(",").map(t => t.trim()).filter(Boolean).slice(0, 12).map(t => t.slice(0, 24));
    const notes = d.notes.trim();
    const name = d.name.trim().slice(0, 80);
    const build = { name, tags, notes: notes ? notes.split("\n").map(x => x.trim()).filter(Boolean) : [], slots };
    if (Object.keys(gating).length) build.gating = gating;
    return { kind: "create", name, tags, notes: notes.slice(0, 4000), submitter: d.submitter.trim().slice(0, 60), build };
  }

  function changePayload(c) {
    const b = c.build;
    const tags = (b.tags || []).map(t => String(t).slice(0, 24)).slice(0, 12);
    return {
      kind: c.kind,
      target_id: c.kind === "create" ? null : String(c.id).slice(0, 80),
      name: String(b.name || c.name || "Untitled").slice(0, 80) || "Untitled",
      tags,
      notes: (Array.isArray(b.notes) ? b.notes.join("\n") : String(b.notes || "")).slice(0, 4000),
      submitter: changeMeta.submitter.trim().slice(0, 60),
      reason: changeMeta.note.trim().slice(0, 1000),
      build: b,
    };
  }

  function cooldownLeft() { return 30_000 - (Date.now() - (+localStorage.getItem(COOLDOWN_KEY) || 0)); }

  // Submit attempts in this browser (tries count too, not only successful sends). 5 within
  // 10 seconds is faster than a person clicks: lock submitting for 10 minutes. The database
  // flags the same burst for the Admin tab, so a script that skips this page is caught too.
  function burstCheck() {
    const now = Date.now();
    let t;
    try { t = JSON.parse(localStorage.getItem(BURST_KEY)) || {}; } catch { t = {}; }
    if (t.lockedUntil > now) return Math.ceil((t.lockedUntil - now) / 60_000);
    t.times = (t.times || []).filter(x => now - x < BURST_MS).concat(now);
    if (t.times.length >= BURST_N) { t.lockedUntil = now + BURST_LOCK_MS; t.times = []; }
    localStorage.setItem(BURST_KEY, JSON.stringify(t));
    return t.lockedUntil > now ? Math.ceil(BURST_LOCK_MS / 60_000) : 0;
  }
  const burstMsg = mins => `Too many tries too fast, so submitting is paused for ${mins} minute${mins > 1 ? "s" : ""}. If you're a person, sorry: wait and try again.`;

  async function post(rows) {
    const res = await api("pending_builds", { method: "POST", headers: { Prefer: "return=minimal" }, body: JSON.stringify(rows) });
    if (!res.ok) {
      const text = await res.text();
      let m = "";
      try { m = JSON.parse(text).message || ""; } catch { /* not JSON */ }
      const err = new Error(`${res.status} ${(m || text).slice(0, 200)}`);
      if (/same items/.test(m)) err.dupe = m;
      throw err;
    }
    localStorage.setItem(COOLDOWN_KEY, String(Date.now()));
  }

  async function submitForm(form) {
    const msg = form.querySelector("#submit-msg");
    const d = draft;
    if (form.querySelector('[data-cf="website"]').value) return;   // bot filled the hidden field
    const locked = burstCheck();
    if (locked) { msg.textContent = burstMsg(locked); return; }
    if (!d.name.trim()) { msg.textContent = "Give the build a name."; return; }
    const filled = Object.values(d.slots).filter(v => v && v.trim() && v.trim().toLowerCase() !== "none").length;
    if (!filled) { msg.textContent = "Fill in at least one item."; return; }
    if (cooldownLeft() > 0) { msg.textContent = "You just sent something. Give it a few seconds."; return; }
    await loadPublished();
    const twin = publishedTwin(formPayload(d).build, null);
    if (twin) { msg.textContent = twinMsg(twin, "This build"); return; }
    msg.textContent = "Sending…";
    try {
      await post([formPayload(d)]);
      draft = emptyDraft();
      ctx.rerender();
      ctx.toast("Thanks! Your build is waiting for review.");
    } catch (e) {
      console.error(e);
      msg.textContent = sendError(e);
    }
  }

  async function sendChanges(btn) {
    const msg = document.querySelector("#changes-msg");
    const picked = localChanges().filter(c => changeSel[c.key]);
    if (!picked.length) return;
    const locked = burstCheck();
    if (locked) { msg.textContent = burstMsg(locked); return; }
    if (picked.length > 20) { msg.textContent = "That's a lot at once. Send 20 or fewer."; return; }
    if (cooldownLeft() > 0) { msg.textContent = "You just sent something. Give it a few seconds."; return; }
    for (const c of picked) {
      if (c.kind === "delete") continue;
      const twin = publishedTwin(c.build, c.kind === "edit" ? c.id : null);
      if (twin) { msg.textContent = twinMsg(twin, `“${c.name}”`); return; }
      const other = picked.find(o => o !== c && o.kind !== "delete" && gearSig(o.build) && gearSig(o.build) === gearSig(c.build));
      if (other) { msg.textContent = `“${c.name}” and “${other.name}” have the same items. Send only one of them.`; return; }
    }
    btn.disabled = true;
    msg.textContent = "Sending…";
    try {
      await post(picked.map(changePayload));
      const sent = sentMap();
      for (const c of picked) sent[c.sig] = Date.now();
      sessionStorage.setItem(SENT_KEY, JSON.stringify(sent));
      changeMeta.note = "";
      ctx.rerender();
      ctx.toast(`Sent ${picked.length} change${picked.length > 1 ? "s" : ""} for review. Thanks!`);
    } catch (e) {
      console.error(e);
      btn.disabled = false;
      msg.textContent = sendError(e);
    }
  }

  // ---------- feedback tab (about the site itself, not builds) ----------
  function renderFeedback(main) {
    const { esc } = ctx;
    const d = fbDraft;
    main.innerHTML = `<div class="community feedback">
      <header class="community-head">
        <h2>Feedback</h2>
        <p class="hint">Found a bug, want a feature, or have thoughts on the site? Tell us here. This is about the website itself;
          to suggest or change a build, use <a href="#" data-cact="go-submit">Submit for review</a>.</p>
        ${configured() ? "" : '<p class="status-inline">Feedback isn\'t set up on this site yet (js/config.js has no Supabase keys).</p>'}
      </header>
      <form class="panel wide" id="feedback-form" autocomplete="off">
        <div class="community-grid">
          <label class="field">Type
            <select data-fb="type">${Object.entries(FB_TYPES).map(([v, l]) => `<option value="${v}" ${d.type === v ? "selected" : ""}>${l}</option>`).join("")}</select>
          </label>
          <label class="field">Name or contact (optional)<input data-fb="contact" value="${esc(d.contact)}" maxlength="80" placeholder="If you'd like a reply"></label>
          <label class="field wide">Your feedback *
            <textarea data-fb="message" rows="7" maxlength="2000" required placeholder="What happened, what you expected, or what you'd like to see">${esc(d.message)}</textarea></label>
          <label class="hp" aria-hidden="true">Website<input data-fb="website" tabindex="-1" autocomplete="off"></label>
        </div>
        <footer class="community-foot">
          <span id="feedback-msg" class="hint" role="status"></span>
          <button type="submit" class="primary" ${configured() ? "" : "disabled"}>Send feedback</button>
        </footer>
      </form>
    </div>`;
  }

  async function submitFeedback(form) {
    const msg = form.querySelector("#feedback-msg");
    if (form.querySelector('[data-fb="website"]').value) return;   // bot filled the hidden field
    const message = fbDraft.message.trim();
    if (!message) { msg.textContent = "Write something first."; return; }
    const locked = burstCheck();
    if (locked) { msg.textContent = burstMsg(locked); return; }
    if (30_000 - (Date.now() - (+localStorage.getItem(FB_COOLDOWN_KEY) || 0)) > 0) { msg.textContent = "You just sent feedback. Give it a few seconds."; return; }
    const btn = form.querySelector('button[type="submit"]');
    btn.disabled = true;
    msg.textContent = "Sending…";
    try {
      const body = { type: FB_TYPES[fbDraft.type] ? fbDraft.type : "general", message: message.slice(0, 2000), contact: fbDraft.contact.trim().slice(0, 80) };
      const res = await api("feedback", { method: "POST", headers: { Prefer: "return=minimal" }, body: JSON.stringify(body) });
      if (!res.ok) throw new Error(`${res.status} ${(await res.text()).slice(0, 200)}`);
      localStorage.setItem(FB_COOLDOWN_KEY, String(Date.now()));
      fbDraft = { type: "general", message: "", contact: "" };
      ctx.rerender();
      ctx.toast("Thanks for the feedback!");
    } catch (e) {
      console.error(e);
      btn.disabled = false;
      msg.textContent = `Couldn't send it: ${e.message}`;
    }
  }

  // Admin: the Feedback section, separate from the build review sections.
  function feedbackSection() {
    const { esc } = ctx;
    if (fbErr) return `<section class="panel wide fb-admin"><header><h3>Site feedback</h3></header><p class="status-inline">${esc(fbErr)}</p></section>`;
    const rows = fbRows || [];
    const open = rows.filter(r => r.status !== "done");
    const done = rows.filter(r => r.status === "done").slice(0, 50);
    const item = (r, act, label) => `<article class="sub fb-item" data-fid="${esc(r.id)}">
        <div class="sub-head">
          <span class="kind fb-${esc(r.type)}">${esc(FB_TYPES[r.type] || r.type)}</span>
          <span class="hint">${new Date(r.created_at).toLocaleString()}${r.contact ? ` · from ${esc(r.contact)}` : ""}${r.status === "done" && r.reviewed_at ? ` · done ${new Date(r.reviewed_at).toLocaleString()}` : ""}</span>
          <span class="spacer"></span>
          <button class="${act === "fb-done" ? "primary" : "ghost"} small" data-cact="${act}">${label}</button>
        </div>
        <p class="fb-message">${esc(r.message)}</p>
      </article>`;
    return `<section class="panel wide fb-admin">
      <header><h3>Site feedback <span class="hint">(${open.length})</span></h3><span class="hint">From the Feedback tab: bugs, ideas and comments about the site.</span></header>
      ${open.length ? open.map(r => item(r, "fb-done", "Done")).join("") : '<p class="hint empty-panel">No new feedback.</p>'}
      ${done.length ? `<details class="fb-done-list"><summary>Done <span class="hint">(${done.length})</span></summary>${done.map(r => item(r, "fb-reopen", "Back to new")).join("")}</details>` : ""}
    </section>`;
  }

  async function loadFeedback() {
    fbErr = "";
    try {
      const res = await api("feedback?select=*&order=created_at.desc&limit=500", {}, true);
      if (!res.ok) {
        const t = await res.text();
        if (res.status === 404 || /feedback/.test(t) && /exist|schema cache/.test(t)) throw new Error("the feedback table doesn't exist yet. Run supabase/setup.sql again in the Supabase SQL Editor.");
        throw new Error(`${res.status} ${t.slice(0, 200)}`);
      }
      fbRows = await res.json();
    } catch (e) {
      fbRows = [];
      fbErr = `Couldn't load feedback: ${e.message}`;
    }
  }

  async function setFeedbackStatus(id, status) {
    const body = { status, reviewed_at: status === "done" ? new Date().toISOString() : null };
    const res = await api(`feedback?id=eq.${encodeURIComponent(id)}`, { method: "PATCH", headers: { Prefer: "return=representation" }, body: JSON.stringify(body) }, true);
    if (!res.ok) throw new Error(`${res.status} ${(await res.text()).slice(0, 200)}`);
    const rows = await res.json();
    if (!rows.length) throw new Error("Not allowed. Is the admin token right?");
    { const row = fbRows.find(r => r.id === id); if (row) Object.assign(row, rows[0]); }
  }

  // ---------- admin review panel ----------
  function openReview(r) {
    const b = r.build || {};
    const parsed = ctx.Store.fromFile({ loadouts: [{ ...b, id: `review-${r.id}`, name: b.name || r.name || "Untitled" }] });
    reviewL = parsed.data.loadouts[0];
    reviewId = r.id;
    reviewOrig = canon(reviewBuild());
    ctx.state.phaseSel[reviewL.id] = 0;
  }
  function closeReview() { reviewId = null; reviewL = null; reviewOrig = ""; }
  // The reviewed build in loadouts.json format, with the submission's own id put back.
  function reviewBuild() {
    const out = fileForm(reviewL);
    const row = adminRows && adminRows.find(r => r.id === reviewId);
    const origId = row && row.build && row.build.id;
    if (origId) out.id = origId; else delete out.id;
    return out;
  }
  const reviewDirty = () => !!reviewL && canon(reviewBuild()) !== reviewOrig;
  // Next pending submission after the one just decided, for moving straight on to it.
  function nextPending(afterId) {
    const pend = adminRows.filter(r => r.status === "pending");
    const i = pend.findIndex(r => r.id === afterId);
    return pend[i + 1] || pend[i - 1] || pend.find(r => r.id !== afterId) || null;
  }

  function queueHtml(rows) {
    const { esc } = ctx;
    if (!rows.length) return '<p class="hint empty-panel">Nothing waiting for review.</p>';
    return `<ol class="review-queue">${rows.map(r => {
      const b = r.build || {};
      const sl = Array.isArray(b.phases) && b.phases.length ? b.phases[b.phases.length - 1].slots || {} : b.slots || {};
      let w = Array.isArray(sl.weapon) ? sl.weapon[0] : sl.weapon;
      if (w && typeof w === "object") w = w.name;
      if (w && String(w).toLowerCase() === "none") w = null;
      return `<li><button type="button" class="queue-item ${r.id === reviewId ? "on" : ""}" data-cact="review" data-rid="${esc(r.id)}" aria-pressed="${r.id === reviewId}">
        ${w ? ctx.thumb({ cat: "weapon", name: String(w) }, "sm") : '<span class="thumb sm" aria-hidden="true">?</span>'}
        <span class="queue-body">
          <span class="queue-top"><span class="kind kind-${esc(r.kind || "create")}">${esc(KIND_LABEL[r.kind || "create"] || r.kind)}</span>${r.flagged ? '<span class="kind kind-flag" title="Possible bot">⚠</span>' : ""}</span>
          <span class="queue-name">${esc(r.name)}</span>
          <span class="hint">${new Date(r.created_at).toLocaleDateString()}${r.submitter ? ` · ${esc(r.submitter)}` : ""}</span>
        </span>
      </button></li>`;
    }).join("")}</ol>`;
  }

  function reviewHtml() {
    const { esc } = ctx;
    const r = adminRows.find(x => x.id === reviewId);
    if (!r || !reviewL) return `<div class="review-empty"><p>Click a build on the left to see it in full here.</p>
      <p class="hint">You'll get every slot with its picture, the phases, steps and notes. Click any slot to swap the item before you approve.</p></div>`;
    const kind = r.kind || "create";
    const pub = r.target_id && published ? published.byId.get(r.target_id) : null;
    const dirty = reviewDirty();
    let what = "";
    if (kind === "edit") {
      what = pub
        ? `<details class="review-diff" open><summary>What this changes on the site${dirty ? " (including your tweaks)" : ""}</summary><ul class="diff">${diffLines(strip(pub), reviewBuild()).map(x => `<li>${esc(x)}</li>`).join("")}</ul></details>`
        : `<p class="status-inline">The build "${esc(r.target_id)}" isn't on the site any more, so this edit would be skipped.</p>`;
    } else if (kind === "delete") {
      what = `<p class="status-inline">This asks to <b>remove</b> “${esc(pub ? pub.name : r.name)}” from the site.${pub ? "" : " (Already gone.)"} Below is the build that would be removed; changes you make to it aren't used.</p>`;
    }
    return `<div class="review-bar" data-rid="${esc(r.id)}">
        <div class="review-title">
          <span class="kind kind-${esc(kind)}">${esc(KIND_LABEL[kind] || kind)}</span>
          ${r.flagged ? `<span class="kind kind-flag" title="${esc(r.flag_reason || "")}">⚠ possible bot</span>` : ""}
          <span class="hint">Sent ${new Date(r.created_at).toLocaleString()}${r.submitter ? ` by ${esc(r.submitter)}` : ""}${r.source ? ` · sender #${esc(r.source.slice(0, 6))}` : ""}</span>
        </div>
        <div class="review-actions">
          ${dirty && kind !== "delete" ? '<span class="tweak-note">You changed this build</span><button class="ghost small" data-cact="review-undo" title="Go back to exactly what was submitted">Undo my changes</button>' : ""}
          ${kind !== "delete" ? '<button class="ghost small" data-cact="try" title="Copy into your own loadouts">Copy to my loadouts</button>' : ""}
          ${r.flagged ? '<button class="ghost small" data-cact="unflag">Not a bot</button>' : ""}
          <button class="danger" data-cact="reject">Reject</button>
          <button class="primary" data-cact="approve">${dirty && kind !== "delete" ? "Approve with my changes" : "Approve"}</button>
          <button class="icon" data-cact="review-close" title="Close" aria-label="Close review">✕</button>
        </div>
      </div>
      ${r.flagged ? `<p class="bot-note">Possible bot: ${esc(r.flag_reason || "rapid submissions")}.</p>` : ""}
      ${r.reason ? `<p class="sub-reason">“${esc(r.reason)}”</p>` : ""}
      ${what}
      <div class="review-editor">${ctx.detailHtml(reviewL, true)}</div>`;
  }

  // ---------- admin panel ----------
  const pinOk = () => adminAuth.pin;

  function renderAdmin(main) {
    const { esc } = ctx;
    if (!pinOk()) {
      main.innerHTML = `<form class="community narrow" id="pin-form">
        <h2>Admin</h2>
        <label class="field">PIN<input type="password" id="admin-pin" autocomplete="off" required></label>
        <p class="hint" id="pin-msg"></p>
        <button class="primary">Open</button>
      </form>`;
      return;
    }
    if (!adminToken()) {
      main.innerHTML = `<form class="community narrow" id="token-form">
        <h2>Access token</h2>
        <input type="password" id="admin-token" aria-label="Access token" autocomplete="off">
        <p class="hint" id="token-msg"></p>
        <button class="primary">Continue</button>
      </form>`;
      return;
    }
    if (adminRows === null) { loadAdmin(); main.innerHTML = '<div class="community"><p class="hint">Loading submissions…</p></div>'; return; }
    const by = s => adminRows.filter(r => r.status === s);
    const rejectedAt = r => new Date(r.reviewed_at || r.created_at).getTime();
    const rejected = by("rejected");
    const recentRejected = rejected.filter(r => Date.now() - rejectedAt(r) < ARCHIVE_AFTER);
    const archived = rejected.filter(r => Date.now() - rejectedAt(r) >= ARCHIVE_AFTER).sort((a, b) => rejectedAt(b) - rejectedAt(a));
    const flaggedOpen = adminRows.filter(r => r.flagged && r.status === "pending");
    const pending = by("pending");
    if (reviewId && !pending.some(r => r.id === reviewId)) closeReview();
    const blocked = adminRows.reduce((n, r) => n + (r.blocked_attempts || 0), 0);
    const section = (title, rows, actions) => `<section class="panel wide">
      <header><h3>${title} <span class="hint">(${rows.length})</span></h3></header>
      ${rows.length ? rows.map(r => rowHtml(r, actions)).join("") : '<p class="hint empty-panel">Nothing here.</p>'}
    </section>`;
    main.innerHTML = `<div class="community">
      <header class="community-head">
        <h2>Review submissions</h2>
        <p class="hint">Approved suggestions are applied to loadouts.json by the GitHub Action within about 5 minutes, then marked merged.</p>
        ${adminMsg ? `<p class="status-inline">${esc(adminMsg)}</p>` : ""}
        ${flaggedOpen.length ? `<p class="bot-alert">⚠ ${flaggedOpen.length} pending submission${flaggedOpen.length > 1 ? "s were" : " was"} sent at inhuman speed (possible bot)${blocked ? `, and ${blocked} more ${blocked > 1 ? "were" : "was"} blocked` : ""}. They're marked below: approve, reject, or press "Not a bot".</p>` : ""}
        <div class="row-btns"><button class="ghost" data-cact="reload">Refresh</button><button class="ghost" data-cact="logout">Lock</button></div>
      </header>
      <section class="panel wide review-wrap">
        <header><h3>Pending <span class="hint">(${pending.length})</span></h3><span class="hint">Click a build to review it in full.</span></header>
        <div class="review-split ${reviewL ? "open" : ""}">
          ${queueHtml(pending)}
          <div class="review-pane">${reviewHtml()}</div>
        </div>
      </section>
      ${feedbackSection()}
      ${section("Approved, waiting to merge", by("approved"), ["unapprove", "try"])}
      ${section("Rejected <span class=\"hint\">(moves to the Archive 6 hours after rejection)</span>", recentRejected, ["restore"])}
      ${section("Merged", by("merged").slice(0, 20), [])}
      <details class="panel wide archive" ${archiveOpen ? "open" : ""}>
        <summary><h3>Archive: older rejections <span class="hint">(${archived.length})</span></h3></summary>
        ${archived.length ? archived.map(r => rowHtml(r, ["restore", "approve"])).join("") : '<p class="hint empty-panel">Nothing archived yet.</p>'}
      </details>
    </div>`;
  }

  function rowHtml(r, actions) {
    const { esc, SLOT_LIST, thumb } = ctx;
    const kind = r.kind || "create";
    const b = r.build || {};
    const pub = r.target_id && published ? published.byId.get(r.target_id) : null;
    const labels = { approve: "Approve", reject: "Reject", unapprove: "Back to pending", restore: "Back to pending", try: "Copy to my loadouts", unflag: "Not a bot" };
    if (r.flagged && !actions.includes("unflag") && actions.length) actions = [...actions, "unflag"];
    let body = "";
    if (kind === "edit") {
      body = pub
        ? `<ul class="diff">${diffLines(strip(pub), b).map(x => `<li>${esc(x)}</li>`).join("")}</ul>`
        : `<p class="status-inline">The build "${esc(r.target_id)}" isn't on the site any more, so this edit would be skipped.</p>`;
    } else if (kind === "delete") {
      body = `<p>Remove <b>${esc(pub ? pub.name : r.name)}</b> from the site.${pub ? "" : ' <span class="status-inline">(Already gone.)</span>'}</p>`;
    } else {
      const items = Object.entries(flatSlots(b)).filter(([, v]) => !v.startsWith("—"));
      const slotOf = label => SLOT_LIST.find(s => label.endsWith(s.label));
      body = `${(r.tags || []).length ? `<div class="tags">${r.tags.map(t => `<span class="tag">${esc(t)}</span>`).join("")}</div>` : ""}
        ${gateText(b.gating) ? `<div class="gates"><span class="gate">${esc(gateText(b.gating))}</span></div>` : ""}
        <div class="sub-items">${items.map(([label, name]) => {
          const s = slotOf(label);
          const clean = name.replace(/ \(not relevant\)$/, "");
          return `<span class="cell-item" title="${esc(label)}">${s ? thumb({ cat: s.cat, name: clean }, "xs") : ""}<span><span class="alt-slot">${esc(label)}</span> ${esc(name)}</span></span>`;
        }).join("")}</div>
        ${r.notes ? `<details><summary>Notes</summary><p class="sub-notes">${esc(r.notes)}</p></details>` : ""}`;
    }
    return `<article class="sub" data-rid="${esc(r.id)}">
      <div class="sub-head">
        <span class="kind kind-${esc(kind)}">${esc(KIND_LABEL[kind] || kind)}</span>
        <h4>${esc(r.name)}</h4>
        ${r.flagged ? `<span class="kind kind-flag" title="${esc(r.flag_reason || "")}">⚠ flagged: rapid submissions</span>` : ""}
        <span class="hint">${new Date(r.created_at).toLocaleString()}${r.submitter ? ` · by ${esc(r.submitter)}` : ""}${r.source ? ` · sender #${esc(r.source.slice(0, 6))}` : ""}${r.status === "rejected" && r.reviewed_at ? ` · rejected ${new Date(r.reviewed_at).toLocaleString()}` : ""}</span>
        <span class="spacer"></span>
        ${actions.filter(a => a !== "try" || kind !== "delete").map(a => `<button class="${a === "approve" ? "primary" : a === "reject" ? "danger" : "ghost"} small" data-cact="${a}">${labels[a]}</button>`).join("")}
      </div>
      ${r.flagged ? `<p class="bot-note">Possible bot: ${esc(r.flag_reason || "rapid submissions")}.${r.blocked_attempts ? ` ${r.blocked_attempts} later submission${r.blocked_attempts > 1 ? "s" : ""} from this sender ${r.blocked_attempts > 1 ? "were" : "was"} blocked.` : ""}</p>` : ""}
      ${r.reason ? `<p class="sub-reason">“${esc(r.reason)}”</p>` : ""}
      ${body}
    </article>`;
  }

  // The token is only accepted once Supabase's is_admin() confirms it matches private.admin_token.
  // A wrong token, a network error or any unexpected answer keeps you on the token prompt.
  let tokenChecking = false;
  async function checkToken(f) {
    if (tokenChecking) return;
    const input = f.querySelector("#admin-token");
    const msg = f.querySelector("#token-msg");
    const btn = f.querySelector("button");
    const token = input.value.trim();
    if (token.length < 24) { msg.textContent = "Wrong access token."; return; }
    tokenChecking = true;
    btn.disabled = true;
    msg.textContent = "Checking…";
    let ok = false;
    try {
      const res = await api("rpc/is_admin", { method: "POST", body: "{}", headers: { "x-admin-token": token } });
      ok = res.ok && (await res.json()) === true;
    } catch { ok = false; }
    tokenChecking = false;
    if (!adminAuth.pin) return;            // signed out (tab hidden) while checking
    if (ok) {
      adminAuth.token = token;
      adminRows = null;
      ctx.rerender();
    } else {
      adminAuth.token = "";
      input.value = "";
      msg.textContent = "Wrong access token.";
      await new Promise(r => setTimeout(r, 1500));  // slow down guessing
      btn.disabled = false;
    }
  }

  async function loadAdmin() {
    adminMsg = "";
    try {
      await loadPublished(true);
      const res = await api("pending_builds?select=*&order=created_at.desc&limit=500", {}, true);
      if (!res.ok) throw new Error(`${res.status} ${(await res.text()).slice(0, 200)}`);
      adminRows = await res.json();
      await loadFeedback();
      if (!adminRows.length && !(fbRows || []).length) adminMsg = "No submissions yet. (If you expected some, check the admin token: a wrong token also shows an empty list.)";
    } catch (e) {
      adminRows = [];
      adminMsg = `Couldn't load submissions: ${e.message}`;
    }
    if (ctx.state.view === "admin") ctx.rerender();
  }

  async function setStatus(id, status) {
    const body = { status, reviewed_at: status === "pending" ? null : new Date().toISOString() };
    const row = adminRows.find(r => r.id === id);
    // Approving from the review panel after changing slots saves your version of the build.
    if (status === "approved" && id === reviewId && reviewDirty() && row && row.kind !== "delete") {
      const b = reviewBuild();
      body.build = b;
      body.name = String(b.name || row.name || "Untitled").slice(0, 80) || "Untitled";
      body.tags = (b.tags || []).map(t => String(t).slice(0, 24)).slice(0, 12);
      body.notes = (Array.isArray(b.notes) ? b.notes.join("\n") : String(b.notes || "")).slice(0, 4000);
    }
    return patchRow(id, body);
  }
  async function patchRow(id, body) {
    const res = await api(`pending_builds?id=eq.${encodeURIComponent(id)}`, { method: "PATCH", headers: { Prefer: "return=representation" }, body: JSON.stringify(body) }, true);
    if (!res.ok) throw new Error(`${res.status} ${(await res.text()).slice(0, 200)}`);
    const rows = await res.json();
    if (!rows.length) throw new Error("Not allowed. Is the admin token right?");
    { const row = adminRows.find(r => r.id === id); if (row) Object.assign(row, rows[0]); }
  }

  // Copy a submission into this browser's loadouts to look at it in the editor.
  function tryBuild(r) {
    const { state, Store } = ctx;
    const parsed = Store.fromFile({ loadouts: [{ ...r.build, id: `sub-${r.id.slice(0, 8)}-${Date.now().toString(36)}`, name: `${r.build.name || r.name} (submission)` }] });
    const l = parsed.data.loadouts[0];
    state.loadouts.push(l);
    state.selectedId = l.id;
    state.view = "detail";
    ctx.save();
    ctx.rerender();
    ctx.toast("Copied into your loadouts. Delete it when you're done looking.");
  }

  // ---------- slot picker for the submit form ----------
  // A <datalist> only suggests entries that match what's already in the box, so a slot filled
  // from an existing build showed just its own value. This list shows every option for the slot
  // type (same items as the Editor's picker) until you type, then filters; anything typed that
  // isn't in the list is kept as a custom entry.
  let combo = null;   // { input, list, items, active }
  function comboItems(input, filter) {
    const cat = input.dataset.ccat;
    const q = filter ? input.value.trim().toLowerCase() : "";
    const all = [{ name: "none", cat, hint: "not relevant to the build" }, ...ctx.itemsFor(cat).map(it => ({ ...it, cat }))];
    const items = q ? all.filter(it => it.name.toLowerCase().includes(q)) : all;
    const typed = input.value.trim();
    if (typed && filter && !all.some(it => it.name.toLowerCase() === typed.toLowerCase())) items.unshift({ name: typed, cat, custom: true, hint: "use what you typed" });
    return items;
  }
  function comboOpen(input, filter) {
    comboClose();
    const items = comboItems(input, filter);
    const list = document.createElement("ul");
    list.className = "combo-list";
    list.setAttribute("role", "listbox");
    const cur = input.value.trim().toLowerCase();
    list.innerHTML = items.length ? items.map((it, i) => `<li role="option" data-ci="${i}" class="${it.name.toLowerCase() === cur ? "current" : ""}">
        ${it.name === "none" && !it.custom ? '<span class="thumb xs" aria-hidden="true">—</span>' : ctx.thumb(it, "xs")}
        <span>${ctx.esc(it.name)}</span>${it.hint ? `<span class="combo-hint">${ctx.esc(it.hint)}</span>` : ""}</li>`).join("")
      : '<li class="combo-empty">No matches. Whatever you type is kept.</li>';
    input.closest(".cslot").appendChild(list);
    input.setAttribute("aria-expanded", "true");
    combo = { input, list, items, active: -1 };
    const at = list.querySelector(".current");
    if (at) at.scrollIntoView({ block: "nearest" });
  }
  function comboClose() {
    if (!combo) return;
    combo.list.remove();
    combo.input.setAttribute("aria-expanded", "false");
    combo = null;
  }
  function comboPick(i) {
    const { input, items } = combo;
    input.value = items[i].name;
    if (draft) draft.slots[input.dataset.cslot] = input.value;
    comboClose();
  }
  function comboMove(dir) {
    const lis = combo.list.querySelectorAll("[data-ci]");
    if (!lis.length) return;
    combo.active = (combo.active + dir + lis.length) % lis.length;
    lis.forEach((li, i) => li.classList.toggle("active", i === combo.active));
    lis[combo.active].scrollIntoView({ block: "nearest" });
  }

  // ---------- events (bound once) ----------
  let bound = false;
  function bind(main) {
    if (bound) return;
    bound = true;
    main.addEventListener("input", e => {
      const t = e.target;
      if (t.dataset.cm) { changeMeta[t.dataset.cm] = t.value; return; }
      if (t.dataset.fb && t.dataset.fb !== "website") { fbDraft[t.dataset.fb] = t.value; return; }
      if (!draft || !t.closest("#submit-form")) return;
      if (t.dataset.cslot) { draft.slots[t.dataset.cslot] = t.value; comboOpen(t, true); }
      else if (t.dataset.cf && t.dataset.cf !== "from" && t.dataset.cf !== "website") draft[t.dataset.cf] = t.value;
    });
    main.addEventListener("focusin", e => { if (e.target.dataset && e.target.dataset.cslot) comboOpen(e.target, false); });
    main.addEventListener("focusout", e => { if (combo && e.target === combo.input) comboClose(); });
    main.addEventListener("mousedown", e => {
      if (!combo) return;
      const li = e.target.closest(".combo-list [data-ci]");
      if (li) { e.preventDefault(); comboPick(+li.dataset.ci); }
      else if (e.target === combo.input) comboOpen(combo.input, false);
    });
    main.addEventListener("keydown", e => {
      const t = e.target;
      if (!t.dataset || !t.dataset.cslot) return;
      if (!combo && (e.key === "ArrowDown" || e.key === "ArrowUp")) { e.preventDefault(); return comboOpen(t, false); }
      if (!combo) return;
      if (e.key === "ArrowDown") { e.preventDefault(); comboMove(1); }
      else if (e.key === "ArrowUp") { e.preventDefault(); comboMove(-1); }
      else if (e.key === "Enter" && combo.active >= 0) { e.preventDefault(); comboPick(combo.active); }
      else if (e.key === "Escape" || e.key === "Tab") comboClose();
    });
    main.addEventListener("toggle", e => { if (e.target.classList && e.target.classList.contains("archive")) archiveOpen = e.target.open; }, true);
    main.addEventListener("change", e => {
      const t = e.target;
      if (t.dataset.change !== undefined) { changeSel[t.dataset.change] = t.checked; return ctx.rerender(); }
      if (t.dataset.fb) { fbDraft[t.dataset.fb] = t.value; return; }
      if (t.dataset.cf !== "from") return;
      const l = ctx.state.loadouts.find(x => x.id === t.value);
      draft = l ? draftFrom(l) : emptyDraft();
      ctx.rerender();
    });
    main.addEventListener("submit", e => {
      const f = e.target;
      if (f.id === "submit-form") { e.preventDefault(); submitForm(f); }
      else if (f.id === "feedback-form") { e.preventDefault(); submitFeedback(f); }
      else if (f.id === "pin-form") {
        e.preventDefault();
        if (CFG.ADMIN_PIN && f.querySelector("#admin-pin").value === String(CFG.ADMIN_PIN)) { adminAuth.pin = true; ctx.rerender(); }
        else f.querySelector("#pin-msg").textContent = "Wrong PIN.";
      } else if (f.id === "token-form") {
        e.preventDefault();
        checkToken(f);
      }
    });
    main.addEventListener("click", async e => {
      const b = e.target.closest("[data-cact]");
      if (!b) return;
      e.preventDefault();
      e.stopPropagation();
      const a = b.dataset.cact;
      if (a === "reset") { draft = emptyDraft(); return ctx.rerender(); }
      if (a === "recheck") { published = null; return ctx.rerender(); }
      if (a === "send-changes") return sendChanges(b);
      if (a === "reload") { adminRows = null; return ctx.rerender(); }
      if (a === "logout") { lock(); return ctx.rerender(); }
      if (a === "review-close") { closeReview(); return ctx.rerender(); }
      if (a === "go-submit") { ctx.state.view = "submit"; ctx.save(); return ctx.rerender(); }
      if (a === "fb-done" || a === "fb-reopen") {
        const fid = b.closest("[data-fid]").dataset.fid;
        b.disabled = true;
        try { await setFeedbackStatus(fid, a === "fb-done" ? "done" : "new"); adminMsg = ""; }
        catch (err) { adminMsg = `Couldn't update feedback: ${err.message}`; }
        return ctx.rerender();
      }
      const id = b.closest("[data-rid]").dataset.rid;
      const row = adminRows.find(r => r.id === id);
      if (a === "review") {
        if (reviewId !== id) openReview(row);
        ctx.rerender();
        const pane = document.querySelector(".review-pane");
        if (pane && pane.getBoundingClientRect().top < 0) pane.scrollIntoView({ block: "start", behavior: "smooth" });
        return;
      }
      if (a === "review-undo") { openReview(row); return ctx.rerender(); }
      if (a === "try") return tryBuild(id === reviewId && reviewL ? { ...row, build: reviewBuild() } : row);
      if (a === "unflag") {
        b.disabled = true;
        try { await patchRow(id, { flagged: false, flag_reason: "" }); adminMsg = ""; }
        catch (err) { adminMsg = `Couldn't update "${row.name}": ${err.message}`; }
        return ctx.rerender();
      }
      const next = { approve: "approved", reject: "rejected", unapprove: "pending", restore: "pending" }[a];
      b.disabled = true;
      const tweaked = id === reviewId && next === "approved" && reviewDirty() && row.kind !== "delete";
      const after = id === reviewId && row.status === "pending" ? nextPending(id) : null;
      try {
        await setStatus(id, next);
        adminMsg = "";
        if (id === reviewId) {
          ctx.toast(`${next === "approved" ? "Approved" : next === "rejected" ? "Rejected" : "Updated"} “${row.name}”${tweaked ? " with your changes" : ""}.`);
          if (after) openReview(after); else closeReview();
        }
      } catch (err) { adminMsg = `Couldn't update "${row.name}": ${err.message}`; }
      ctx.rerender();
      const pane = document.querySelector(".review-pane");
      if (pane && id !== reviewId && pane.getBoundingClientRect().top < 0) pane.scrollIntoView({ block: "start" });
    }, true);
  }

  return {
    renderSubmit(main, c) { ctx = c; bind(main); renderSubmit(main); },
    renderFeedback(main, c) { ctx = c; bind(main); renderFeedback(main); },
    renderAdmin(main, c) { ctx = c; bind(main); renderAdmin(main); },
    lock,
    reviewing: () => (adminRows && reviewId ? reviewL : null),
    startFrom(l, c) { ctx = c; draft = draftFrom(l); },
  };
})();
