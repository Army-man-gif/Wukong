/* Community builds: a public "Submit a build" form and a PIN-gated admin review panel.
 *
 * Submissions go to the Supabase table pending_builds (see supabase/setup.sql) through its
 * REST API, so no Supabase library is needed. Approved rows are merged into
 * data/loadouts.json by .github/workflows/approve-build.yml.
 */
window.WukongCommunity = (() => {
  "use strict";

  const CFG = window.WUKONG_CONFIG || {};
  const TOKEN_KEY = "wukong-admin-token";
  const PIN_KEY = "wukong-admin-pin-ok";
  const COOLDOWN_KEY = "wukong-last-submit";
  const NG_LABELS = ["NG", "NG+1", "NG+2", "NG+3"];

  const configured = () => CFG.SUPABASE_URL && CFG.SUPABASE_ANON_KEY && !/YOUR-|PASTE/.test(CFG.SUPABASE_URL + CFG.SUPABASE_ANON_KEY);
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
  const adminToken = () => sessionStorage.getItem(TOKEN_KEY) || localStorage.getItem(TOKEN_KEY) || "";

  let ctx = null;          // { state, SLOT_LIST, GROUPS, CATS, itemsFor, esc, thumb, toast, rerender, Store, save }
  let draft = null;        // submit form contents, kept while switching tabs
  let adminRows = null;    // last loaded submissions
  let adminMsg = "";

  // ---------- submit form ----------
  function emptyDraft() {
    return { name: "", tags: "", notes: "", submitter: "", chapter: "", ng: "", secret: "", slots: {}, from: "" };
  }

  // Prefill the form from one of your loadouts (its final phase).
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

  function renderSubmit(main) {
    const { esc, state, SLOT_LIST, GROUPS, CATS } = ctx;
    if (!draft) draft = state.selectedId && state.loadouts.find(l => l.id === state.selectedId) ? draftFrom(state.loadouts.find(l => l.id === state.selectedId)) : emptyDraft();
    const d = draft;
    const opt = (v, label, cur) => `<option value="${v}" ${String(cur) === String(v) ? "selected" : ""}>${label}</option>`;
    main.innerHTML = `<form class="community" id="submit-form" autocomplete="off">
      <header class="community-head">
        <h2>Submit a build</h2>
        <p class="hint">No account needed. Your build goes to a review queue; once approved it shows up for everyone.
          Type <b>none</b> in a slot that doesn't matter for the build, leave it blank if you don't know.</p>
        ${configured() ? "" : '<p class="status-inline">Submissions aren\'t set up on this site yet (js/config.js has no Supabase keys).</p>'}
      </header>

      <div class="community-grid">
        <label class="field">Start from one of your loadouts
          <select data-cf="from">${opt("", "Blank form", d.from)}${state.loadouts.map(l => opt(l.id, esc(l.name), d.from)).join("")}</select>
        </label>
        <label class="field">Build name *<input data-cf="name" value="${esc(d.name)}" maxlength="80" required></label>
        <label class="field">Tags (comma separated)<input data-cf="tags" value="${esc(d.tags)}" maxlength="200" placeholder="tank, poison, cheese"></label>
        <label class="field">Your name (optional)<input data-cf="submitter" value="${esc(d.submitter)}" maxlength="60" placeholder="Shown with the build"></label>
        <label class="field">Available from chapter
          <select data-cf="chapter">${opt("", "Unknown", d.chapter)}${[1, 2, 3, 4, 5, 6].map(c => opt(c, `Chapter ${c}`, d.chapter)).join("")}</select>
        </label>
        <label class="field">NG cycle
          <select data-cf="ng">${opt("", "Unknown", d.ng)}${NG_LABELS.map((n, i) => opt(i, n, d.ng)).join("")}</select>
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
            <input data-cslot="${s.key}" list="dl-${s.cat}" value="${esc(d.slots[s.key] || "")}" maxlength="80" placeholder="—">
          </label>`).join("")}
        </div></section>`).join("")}
      </div>
      ${Object.keys(CATS).map(cat => `<datalist id="dl-${cat}"><option value="none">${ctx.itemsFor(cat).map(it => `<option value="${esc(it.name)}">`).join("")}</datalist>`).join("")}

      <footer class="community-foot">
        <span id="submit-msg" class="hint" role="status"></span>
        <button type="button" class="ghost" data-cact="reset">Clear form</button>
        <button type="submit" class="primary" ${configured() ? "" : "disabled"}>Submit for review</button>
      </footer>
    </form>`;
  }

  function buildPayload(d) {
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
    const build = { name: d.name.trim(), tags, notes: notes ? notes.split("\n").map(x => x.trim()).filter(Boolean) : [], slots };
    if (Object.keys(gating).length) build.gating = gating;
    return { name: build.name, tags, notes, submitter: d.submitter.trim(), build };
  }

  async function submit(form) {
    const msg = form.querySelector("#submit-msg");
    const d = draft;
    if (form.querySelector('[data-cf="website"]').value) return;   // bot filled the hidden field
    if (!d.name.trim()) { msg.textContent = "Give the build a name."; return; }
    const filled = Object.values(d.slots).filter(v => v && v.trim() && v.trim().toLowerCase() !== "none").length;
    if (!filled) { msg.textContent = "Fill in at least one item."; return; }
    const last = +localStorage.getItem(COOLDOWN_KEY) || 0;
    if (Date.now() - last < 60_000) { msg.textContent = "You just submitted one. Give it a minute before sending another."; return; }
    msg.textContent = "Sending…";
    try {
      const res = await api("pending_builds", { method: "POST", headers: { Prefer: "return=minimal" }, body: JSON.stringify(buildPayload(d)) });
      if (!res.ok) throw new Error(`${res.status} ${(await res.text()).slice(0, 200)}`);
      localStorage.setItem(COOLDOWN_KEY, String(Date.now()));
      draft = emptyDraft();
      ctx.rerender();
      ctx.toast("Thanks! Your build is waiting for review.");
    } catch (e) {
      console.error(e);
      msg.textContent = `Couldn't send it: ${e.message}`;
    }
  }

  // ---------- admin panel ----------
  const pinOk = () => sessionStorage.getItem(PIN_KEY) === "1";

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
        <h2>Admin token</h2>
        <p class="hint">The long random string you saved in Supabase (private.admin_token). It's only kept in this browser.</p>
        <label class="field">Token<input type="password" id="admin-token" autocomplete="off" required minlength="24"></label>
        <label class="check"><input type="checkbox" id="admin-remember"> Remember on this device</label>
        <button class="primary">Continue</button>
      </form>`;
      return;
    }
    if (adminRows === null) { loadAdmin(); main.innerHTML = '<div class="community"><p class="hint">Loading submissions…</p></div>'; return; }
    const by = s => adminRows.filter(r => r.status === s);
    const section = (title, rows, actions) => `<section class="panel wide">
      <header><h3>${title} <span class="hint">(${rows.length})</span></h3></header>
      ${rows.length ? rows.map(r => rowHtml(r, actions)).join("") : '<p class="hint empty-panel">Nothing here.</p>'}
    </section>`;
    main.innerHTML = `<div class="community">
      <header class="community-head">
        <h2>Review submissions</h2>
        <p class="hint">Approved builds are added to loadouts.json by the GitHub Action within about 5 minutes, then marked merged.</p>
        ${adminMsg ? `<p class="status-inline">${esc(adminMsg)}</p>` : ""}
        <div class="row-btns"><button class="ghost" data-cact="reload">Refresh</button><button class="ghost" data-cact="logout">Forget token</button></div>
      </header>
      ${section("Pending", by("pending"), ["approve", "reject", "try"])}
      ${section("Approved, waiting to merge", by("approved"), ["unapprove", "try"])}
      ${section("Rejected", by("rejected"), ["restore"])}
      ${section("Merged", by("merged").slice(0, 20), [])}
    </div>`;
  }

  function rowHtml(r, actions) {
    const { esc, SLOT_LIST, thumb } = ctx;
    const b = r.build || {};
    const slots = b.slots || {};
    const items = SLOT_LIST.map(s => {
      const v = slots[s.cat];
      const name = Array.isArray(v) ? v[+s.key.split(".")[1]] : s.key.endsWith(".0") ? v : null;
      return name && String(name).toLowerCase() !== "none" ? { s, name: String(name) } : null;
    }).filter(Boolean);
    const g = b.gating || {};
    const gate = [g.chapter ? `Ch ${g.chapter}+` : "", g.ng !== undefined ? NG_LABELS[g.ng] || "" : "", g.secret ? `🔒 ${g.secret}` : ""].filter(Boolean);
    const labels = { approve: "Approve", reject: "Reject", unapprove: "Back to pending", restore: "Back to pending", try: "Copy to my loadouts" };
    return `<article class="sub" data-rid="${esc(r.id)}">
      <div class="sub-head">
        <h4>${esc(r.name)}</h4>
        <span class="hint">${new Date(r.created_at).toLocaleString()}${r.submitter ? ` · by ${esc(r.submitter)}` : ""}</span>
        <span class="spacer"></span>
        ${actions.map(a => `<button class="${a === "approve" ? "primary" : a === "reject" ? "danger" : "ghost"} small" data-cact="${a}">${labels[a]}</button>`).join("")}
      </div>
      ${(r.tags || []).length ? `<div class="tags">${r.tags.map(t => `<span class="tag">${esc(t)}</span>`).join("")}</div>` : ""}
      ${gate.length ? `<div class="gates">${gate.map(x => `<span class="gate">${esc(x)}</span>`).join("")}</div>` : ""}
      <div class="sub-items">${items.map(({ s, name }) => `<span class="cell-item" title="${esc(s.label)}">${thumb({ cat: s.cat, name }, "xs")}<span><span class="alt-slot">${esc(s.label)}</span> ${esc(name)}</span></span>`).join("")}</div>
      ${r.notes ? `<details><summary>Notes</summary><p class="sub-notes">${esc(r.notes)}</p></details>` : ""}
    </article>`;
  }

  async function loadAdmin() {
    adminMsg = "";
    try {
      const res = await api("pending_builds?select=*&order=created_at.desc&limit=200", {}, true);
      if (!res.ok) throw new Error(`${res.status} ${(await res.text()).slice(0, 200)}`);
      adminRows = await res.json();
      if (!adminRows.length) adminMsg = "No submissions yet. (If you expected some, check the admin token: a wrong token also shows an empty list.)";
    } catch (e) {
      adminRows = [];
      adminMsg = `Couldn't load submissions: ${e.message}`;
    }
    if (ctx.state.view === "admin") ctx.rerender();
  }

  async function setStatus(id, status) {
    const body = { status, reviewed_at: status === "pending" ? null : new Date().toISOString() };
    const res = await api(`pending_builds?id=eq.${encodeURIComponent(id)}`, { method: "PATCH", headers: { Prefer: "return=representation" }, body: JSON.stringify(body) }, true);
    if (!res.ok) throw new Error(`${res.status} ${(await res.text()).slice(0, 200)}`);
    const rows = await res.json();
    if (!rows.length) throw new Error("Not allowed. Is the admin token right?");
    Object.assign(adminRows.find(r => r.id === id), rows[0]);
  }

  // Copy a submission into this browser's loadouts to look at it in the editor.
  function tryBuild(r) {
    const { state, Store } = ctx;
    const parsed = Store.fromFile({ loadouts: [{ ...r.build, id: `sub-${r.id.slice(0, 8)}-${Date.now().toString(36)}`, name: `${r.build.name} (submission)` }] });
    const l = parsed.data.loadouts[0];
    state.loadouts.push(l);
    state.selectedId = l.id;
    state.view = "detail";
    ctx.save();
    ctx.rerender();
    ctx.toast("Copied into your loadouts. Delete it when you're done looking.");
  }

  // ---------- events (bound once) ----------
  let bound = false;
  function bind(main) {
    if (bound) return;
    bound = true;
    main.addEventListener("input", e => {
      const t = e.target;
      if (!draft || !t.closest("#submit-form")) return;
      if (t.dataset.cslot) draft.slots[t.dataset.cslot] = t.value;
      else if (t.dataset.cf && t.dataset.cf !== "from" && t.dataset.cf !== "website") draft[t.dataset.cf] = t.value;
    });
    main.addEventListener("change", e => {
      const t = e.target;
      if (t.dataset.cf !== "from") return;
      const l = ctx.state.loadouts.find(x => x.id === t.value);
      draft = l ? draftFrom(l) : emptyDraft();
      ctx.rerender();
    });
    main.addEventListener("submit", e => {
      const f = e.target;
      if (f.id === "submit-form") { e.preventDefault(); submit(f); }
      else if (f.id === "pin-form") {
        e.preventDefault();
        if (CFG.ADMIN_PIN && f.querySelector("#admin-pin").value === String(CFG.ADMIN_PIN)) { sessionStorage.setItem(PIN_KEY, "1"); ctx.rerender(); }
        else f.querySelector("#pin-msg").textContent = "Wrong PIN.";
      } else if (f.id === "token-form") {
        e.preventDefault();
        const tok = f.querySelector("#admin-token").value.trim();
        (f.querySelector("#admin-remember").checked ? localStorage : sessionStorage).setItem(TOKEN_KEY, tok);
        adminRows = null;
        ctx.rerender();
      }
    });
    main.addEventListener("click", async e => {
      const b = e.target.closest("[data-cact]");
      if (!b) return;
      e.preventDefault();
      e.stopPropagation();
      const a = b.dataset.cact;
      if (a === "reset") { draft = emptyDraft(); return ctx.rerender(); }
      if (a === "reload") { adminRows = null; return ctx.rerender(); }
      if (a === "logout") { sessionStorage.removeItem(TOKEN_KEY); localStorage.removeItem(TOKEN_KEY); adminRows = null; return ctx.rerender(); }
      const id = b.closest("[data-rid]").dataset.rid;
      const row = adminRows.find(r => r.id === id);
      if (a === "try") return tryBuild(row);
      const next = { approve: "approved", reject: "rejected", unapprove: "pending", restore: "pending" }[a];
      b.disabled = true;
      try { await setStatus(id, next); adminMsg = ""; }
      catch (err) { adminMsg = `Couldn't update "${row.name}": ${err.message}`; }
      ctx.rerender();
    }, true);
  }

  return {
    renderSubmit(main, c) { ctx = c; bind(main); renderSubmit(main); },
    renderAdmin(main, c) { ctx = c; bind(main); renderAdmin(main); },
    startFrom(l, c) { ctx = c; draft = draftFrom(l); },
  };
})();
