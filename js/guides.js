/* Guides section: boss strats, locations (shrines, items, curios, farming), lore, builds & gameplay, media.
 * Data: data/guides.json through js/guides-store.js. Media: js/media.js.
 * Rendered into #main by js/app.js when the "Guides" tab is open.
 */
window.WukongGuides = (() => {
  "use strict";
  const G = window.WukongGuidesStore, M = window.WukongMedia, GH = window.WukongGitHub;
  const $ = (sel, root = document) => root.querySelector(sel);
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const slug = s => String(s || "").toLowerCase().normalize("NFKD").replace(/[^\w\s-]/g, "").trim().replace(/[\s_]+/g, "-").slice(0, 60) || "entry";
  // Tiny formatting: **bold**, *italic*, and links. Everything else is escaped.
  const fmt = s => esc(s).replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>").replace(/\*(.+?)\*/g, "<em>$1</em>")
    .replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" target="_blank" rel="noopener">$1</a>');
  const paras = arr => (Array.isArray(arr) ? arr : arr ? [arr] : []).map(p => `<p>${fmt(p)}</p>`).join("");

  const TABS = [
    { id: "bosses", label: "Bosses", list: "bosses" },
    { id: "locations", label: "Locations", list: "locations" },
    { id: "lore", label: "Lore", list: "lore" },
    { id: "builds", label: "Builds & gameplay", list: "builds" },
    { id: "chapters", label: "Chapters", list: "chapters" },
    { id: "media", label: "Media", list: null },
  ];
  const LOC_KINDS = { shrine: "Shrine", item: "Item", curio: "Curio", farming: "Farming spot", secret: "Secret area", npc: "NPC / quest", boss: "Boss arena", other: "Other" };
  const BUILD_KINDS = { gauntlet: "Gauntlet", "one-shot": "One-shot", training: "Training", gameplay: "Gameplay", farming: "Farming" };
  const LORE_TOPICS = { daoism: "Daoism (Taoism)", wukong: "Sun Wukong", game: "The game's story", other: "Other" };
  const BOSS_KINDS = ["Chapter boss", "Yaoguai king", "Yaoguai chief", "Character", "Secret boss", "Final boss", "Lesser yaoguai"];
  // Boss list filters: a boss type, or one of its tags (tag:...)
  const BOSS_FILTERS = { "Chapter boss": "Chapter bosses", "Yaoguai king": "Kings", "Yaoguai chief": "Chiefs", Character: "Characters",
    "tag:secret": "Secret areas", "tag:optional": "Optional", "tag:needs-check": "Needs checking" };

  const UI_KEY = "wukong-guides-ui-v1";
  const ui = Object.assign({ tab: "bosses", chapter: "", kind: "", q: "", open: null, editing: null },
    (() => { try { return JSON.parse(localStorage.getItem(UI_KEY)) || {}; } catch { return {}; } })());
  ui.editing = null;
  const saveUi = () => { try { localStorage.setItem(UI_KEY, JSON.stringify({ tab: ui.tab, chapter: ui.chapter, kind: ui.kind, open: ui.open })); } catch { /* full */ } };

  let ctx = null;          // { loadouts, openLoadout(id), toast(msg), setStatus(msg) }
  let main = null;
  let ready = null;

  function init(c) {
    ctx = c;
    ready = ready || G.init({
      onChange: () => { if (main && main.isConnected && !ui.editing) draw(); },
      onStatus: msg => ctx.setStatus(msg),
    }).then(() => {
      M.setMode(G.mode);
      if (G.mode === "file" || !GH) return;
      GH.hooks({ getText: () => ({ "data/guides.json": G.fileText() }) });
      GH.onStatus((st, ev) => {
        if (ev && ev.published) G.markPublished();
        const el = document.getElementById("g-sync");
        if (el) { el.textContent = syncText(st); el.dataset.state = st.state; }
        if (ev && ev.published && main && main.isConnected && main.querySelector(".guides") && !ui.editing) draw();
      });
      if (GH.connected() && (GH.pending() || G.edited())) GH.schedule(1500);   // finish anything left from last time
    });
    return ready;
  }

  const syncText = st => ({ off: "", idle: "● Publishing to GitHub", pending: `● ${st.text}`, busy: `⟳ ${st.text}`,
    done: `✓ ${st.text}`, error: `⚠ ${st.text}` }[st.state] || st.text);

  // Every media file still used by some entry, so removed or replaced files can be cleaned up.
  function referenced() {
    const set = new Set();
    for (const t of TABS) if (t.list) for (const e of G.all(t.list)) for (const m of e.media || []) M.filesOf(m).forEach(f => set.add(f));
    return set;
  }
  function cleanup(candidates) {
    const used = referenced();
    const gone = [...new Set(candidates)].filter(f => !used.has(f));
    gone.forEach(f => M.deleteFile(f));
    return gone.length;
  }

  function connectDialog() {
    const d = document.createElement("dialog");
    d.className = "modal small";
    const [owner, name] = (GH.repo || "/").split("/");
    d.innerHTML = `<form method="dialog" class="modal-inner">
      <header class="modal-head"><h3>Publish from this site</h3><button type="button" class="icon" data-close aria-label="Close">✕</button></header>
      <p>Connect once and every change you make in Guides (photos, videos, edits, deletions) is committed to
        <strong>${esc(GH.repo || "your repository")}</strong> automatically and goes live in about a minute.</p>
      <ol class="small">
        <li>Open <a href="https://github.com/settings/personal-access-tokens/new" target="_blank" rel="noopener">GitHub → new fine-grained token</a>.</li>
        <li>Repository access: <em>Only select repositories</em> → <strong>${esc(name || "this repo")}</strong>${owner ? ` (owner ${esc(owner)})` : ""}.</li>
        <li>Permissions → Repository → <strong>Contents: Read and write</strong>. Nothing else.</li>
        <li>Generate, copy, paste it here.</li>
      </ol>
      <label class="field">Token<input class="gh-token" type="password" autocomplete="off" placeholder="github_pat_…" required></label>
      <label class="check"><input type="checkbox" class="gh-remember" checked> Remember on this device</label>
      <p class="muted small">The token is kept in this browser only and is sent only to api.github.com.</p>
      <p class="gh-err" style="color:#f0a49b"></p>
      <footer class="modal-foot"><button type="button" class="ghost" data-close>Cancel</button><button class="primary gh-go">Connect</button></footer>
    </form>`;
    document.body.appendChild(d);
    d.addEventListener("click", e => { if (e.target.closest("[data-close]")) d.close(); });
    d.addEventListener("close", () => d.remove());
    $("form", d).addEventListener("submit", async e => {
      e.preventDefault();
      const btn = $(".gh-go", d); btn.disabled = true; btn.textContent = "Checking…";
      try {
        await GH.connect($(".gh-token", d).value, $(".gh-remember", d).checked);
        d.close(); draw(); ctx.toast(`Connected. Changes now publish to ${GH.repo}.`);
        if (G.edited()) GH.schedule(1000);
      } catch (err) { $(".gh-err", d).textContent = err.message; btn.disabled = false; btn.textContent = "Connect"; }
    });
    d.showModal();
  }

  // ---------- search ----------
  // Each entry's searchable text is built once and cached by object identity (edits replace the object).
  const hayCache = new WeakMap();
  const hay = e => {
    let h = hayCache.get(e);
    if (h === undefined) {
      h = [e.name, e.title, e.area, e.find, e.region, e.summary, e.lore, e.body, e.strats, e.steps, e.tags, e.rewards, e.reward, e.notes]
        .flat().filter(Boolean).join(" ").toLowerCase();
      hayCache.set(e, h);
    }
    return h;
  };
  const matches = (e, words) => words.every(w => hay(e).includes(w));
  const chapterName = id => { const c = G.get("chapters", id); return c ? `Ch. ${c.num}: ${c.region || c.name}` : ""; };
  const loadoutName = id => { const l = ctx.loadouts().find(x => x.id === id); return l ? l.name : null; };
  // Your own screenshots/videos come first; otherwise the entry's stock picture (boss portraits from the wiki, images/bosses/).
  const cover = e => (e.media || []).find(m => m.type === "image" || (m.type === "video" && m.poster) || m.type === "youtube")
    || (e.img && M.safeUrl(e.img) ? { type: "image", src: e.img } : null);
  const coverSrc = m => !m ? "" : m.type === "image" ? M.safeUrl(m.src) : m.type === "video" ? M.safeUrl(m.poster) : m.type === "youtube" ? `https://i.ytimg.com/vi/${encodeURIComponent(m.id)}/mqdefault.jpg` : "";
  const initials = n => String(n || "?").split(/[\s-]+/).filter(Boolean).slice(0, 2).map(w => w[0]).join("").toUpperCase();

  // ---------- render ----------
  async function render(target) {
    main = target;
    if (!ready) return;
    if (!main.querySelector(".guides")) main.innerHTML = `<div class="guides"><p class="muted">Loading guides…</p></div>`;
    await ready;
    draw();
  }

  function draw() {
    const root = main.querySelector(".guides") || (main.innerHTML = `<div class="guides"></div>`, main.querySelector(".guides"));
    const edited = G.edited();
    root.innerHTML = `
      <div class="g-head">
        <nav class="g-tabs" role="tablist">${TABS.map(t => `<button role="tab" data-g-tab="${t.id}" aria-selected="${ui.tab === t.id}">${t.label}
          ${t.list ? `<span class="count">${G.all(t.list).length}</span>` : ""}</button>`).join("")}</nav>
        <div class="g-actions">
          ${G.mode === "file" ? `<span class="mode-badge file">● Saving to data/guides.json and media/</span>`
            : GH && GH.connected() ? `<span id="g-sync" class="mode-badge sync" data-state="${GH.status.state}">${esc(syncText(GH.status))}</span>
               <button class="ghost" data-g="publish" title="Publish now instead of waiting">Publish now</button>
               <button class="ghost" data-g="disconnect" title="Stop publishing from this browser">Disconnect</button>`
            : `${GH && GH.repo ? `<button class="primary" data-g="connect" title="Commit changes to the repo straight from this site">Connect GitHub to publish</button>` : ""}
               <button class="ghost" data-g="download" title="Download your guide edits to commit them">Download guides.json</button>
               ${edited ? `<button class="ghost" data-g="reset" title="Drop this browser's guide edits">Reset guides</button>` : ""}`}
        </div>
      </div>
      <div class="g-body">${ui.editing ? editorHtml() : ui.open && G.get(ui.open.list, ui.open.id) ? detailHtml(ui.open.list, G.get(ui.open.list, ui.open.id)) : listHtml()}</div>`;
    if (ui.editing) wireEditor(root);
    const s = root.querySelector(".g-search");
    if (s && document.activeElement !== s && ui.focusSearch) { s.focus(); s.setSelectionRange(s.value.length, s.value.length); ui.focusSearch = false; }
  }

  function filtersHtml(kinds, placeholder) {
    const chapters = G.all("chapters");
    return `<div class="g-filters">
      <input class="search g-search" type="search" placeholder="${esc(placeholder)}" value="${esc(ui.q)}">
      ${chapters.length && ui.tab !== "chapters" ? `<div class="chips"><button class="chip ${ui.chapter ? "" : "on"}" data-g-ch="">All chapters</button>
        ${chapters.map(c => `<button class="chip ${ui.chapter === c.id ? "on" : ""}" data-g-ch="${esc(c.id)}">Ch. ${esc(c.num)}</button>`).join("")}</div>` : ""}
      ${kinds ? `<div class="chips"><button class="chip ${ui.kind ? "" : "on"}" data-g-kind="">All</button>
        ${Object.entries(kinds).map(([k, l]) => `<button class="chip ${ui.kind === k ? "on" : ""}" data-g-kind="${esc(k)}">${esc(l)}</button>`).join("")}</div>` : ""}
    </div>`;
  }

  function listHtml() {
    const words = ui.q.toLowerCase().split(/\s+/).filter(Boolean);
    const byCh = e => !ui.chapter || e.chapter === ui.chapter || (e.related && (e.related.chapters || []).includes(ui.chapter));
    const t = ui.tab;
    if (t === "media") return mediaHtml(words);
    const list = TABS.find(x => x.id === t).list;
    const kinds = t === "locations" ? LOC_KINDS : t === "builds" ? BUILD_KINDS : t === "lore" ? LORE_TOPICS : t === "bosses" ? BOSS_FILTERS : null;
    const kindKey = t === "lore" ? "topic" : "kind";
    const kindOk = e => !ui.kind || !kinds || (ui.kind.startsWith("tag:") ? (e.tags || []).includes(ui.kind.slice(4)) : e[kindKey] === ui.kind);
    let items = G.all(list).filter(e => byCh(e) && kindOk(e) && matches(e, words));
    if (t === "chapters") items = items.slice().sort((a, b) => a.num - b.num);
    const noun = { bosses: "boss", locations: "location", lore: "lore entry", builds: "build guide", chapters: "chapter" }[t];
    const add = `<button class="primary" data-g="new" data-list="${list}">+ Add ${noun}</button>`;
    const intro = {
      bosses: "Strats, arena locations, recommended builds, lore and your own screenshots and clips for each boss.",
      locations: "Where to find shrines, items, curios, secret areas and the best farming spots, with your own photos.",
      lore: "Daoist (Taoist) ideas, Sun Wukong's story from Journey to the West, and how the game uses them. Boss and chapter lore is on their own pages too.",
      builds: "Gauntlet runs, one-shot setups, training routines and gameplay videos, linked to your loadouts.",
      chapters: "The six chapters: their region, story and the novel episodes behind them.",
    }[t];
    const total = G.all(list).length;
    const count = t === "bosses" ? `<span class="g-count">${items.length === total ? `${total} bosses` : `${items.length} of ${total} bosses`}</span>` : "";
    return `<p class="g-intro">${intro}</p>${filtersHtml(kinds, `Search ${t}…`)}<div class="g-toolbar">${count}${add}</div>
      ${items.length ? `<div class="g-grid">${items.map(e => cardHtml(list, e)).join("")}</div>`
        : `<div class="empty small"><h3>Nothing here yet</h3><p>${words.length || ui.chapter || ui.kind ? "No match for these filters." : emptyHint(t)}</p></div>`}`;
  }
  const emptyHint = t => ({
    locations: "Add a shrine, item, curio or farming spot. Paste a screenshot (Ctrl+V) straight into the editor.",
    builds: "Add a gauntlet, one-shot or training guide and link it to one of your loadouts.",
  }[t] || "Add the first entry.");

  function cardHtml(list, e) {
    const c = cover(e), title = e.name || e.title;
    const sub = list === "bosses" ? [e.kind, chapterName(e.chapter)] : list === "locations" ? [LOC_KINDS[e.kind] || e.kind, chapterName(e.chapter)]
      : list === "builds" ? [BUILD_KINDS[e.kind] || e.kind, (e.loadoutIds || []).map(loadoutName).filter(Boolean).join(", ")]
      : list === "lore" ? [LORE_TOPICS[e.topic] || e.topic] : [e.region];
    const blurb = list === "lore" ? (e.body || [])[0] : list === "chapters" ? e.summary : list === "bosses" ? (e.strats || [])[0] || [].concat(e.lore || [])[0] || (e.area ? `Found in ${e.area}.` : "") : e.summary || e.find || e.notes;
    const counts = mediaCounts(e.media);
    return `<article class="g-card" data-g-open="${list}" data-id="${esc(e.id)}" tabindex="0">
      <div class="g-cover">${c ? `<img src="${esc(coverSrc(c))}" data-media="${esc(coverSrc(c))}" alt="" loading="lazy" decoding="async" ${+c.w && +c.h ? `width="${+c.w}" height="${+c.h}"` : ""}>`
        : `<span class="g-initials">${list === "chapters" ? esc(e.num) : esc(initials(title))}</span>`}
        ${counts ? `<span class="g-mcount">${counts}</span>` : ""}</div>
      <div class="g-card-body"><h3>${esc(title)}</h3><p class="g-sub">${sub.filter(Boolean).map(esc).join(" · ")}</p>
      ${blurb ? `<p class="g-blurb">${esc(String(blurb).slice(0, 160))}${String(blurb).length > 160 ? "…" : ""}</p>` : ""}
      ${list === "bosses" && !(e.strats || []).length ? `<span class="todo">Strat to add</span>` : ""}</div>
    </article>`;
  }
  function mediaCounts(media) {
    const m = media || [];
    const p = m.filter(x => x.type === "image").length, v = m.length - p;
    return [p && `📷 ${p}`, v && `🎬 ${v}`].filter(Boolean).join(" ");
  }

  function relatedHtml(e) {
    const r = e.related || {};
    const bosses = (r.bosses || []).map(id => G.get("bosses", id)).filter(Boolean);
    const chapters = (r.chapters || []).map(id => G.get("chapters", id)).filter(Boolean);
    if (!bosses.length && !chapters.length) return "";
    return `<section><h3>Related</h3><div class="chips">${bosses.map(b => `<button class="chip" data-g-open="bosses" data-id="${esc(b.id)}">${esc(b.name)}</button>`).join("")}
      ${chapters.map(c => `<button class="chip" data-g-open="chapters" data-id="${esc(c.id)}">Ch. ${esc(c.num)}: ${esc(c.name)}</button>`).join("")}</div></section>`;
  }
  const loadoutChips = ids => (ids || []).length ? `<div class="chips">${ids.map(id => {
    const n = loadoutName(id);
    return n ? `<button class="chip build" data-g="loadout" data-id="${esc(id)}" title="Open this loadout">⚔ ${esc(n)}</button>` : `<span class="chip missing">${esc(id)} (deleted)</span>`;
  }).join("")}</div>` : "";
  const section = (title, body, placeholder) => body ? `<section><h3>${title}</h3>${body}</section>`
    : placeholder ? `<section class="placeholder"><h3>${title}</h3><p class="muted">${placeholder}</p></section>` : "";
  const ol = arr => (arr || []).length ? `<ol class="g-steps">${arr.map(s => `<li>${fmt(s)}</li>`).join("")}</ol>` : "";

  function detailHtml(list, e) {
    const title = e.name || e.title;
    const key = `${list}:${e.id}`;
    const back = TABS.find(t => t.list === list);
    let body = "";
    if (list === "bosses") {
      const lore = G.all("lore").filter(l => (l.related && l.related.bosses || []).includes(e.id));
      const portrait = e.img && M.safeUrl(e.img);
      body = (portrait ? `<figure class="g-portrait"><img src="${esc(portrait)}" data-media="${esc(portrait)}" alt="${esc(title)}" loading="lazy" decoding="async"><figcaption class="muted">Picture: Black Myth: Wukong wiki</figcaption></figure>` : "")
        + section("How to find", paras(e.find) + (e.area ? `<p class="muted">Area: ${esc(e.area)}</p>` : ""), "Add where the arena is and how to get there, with a screenshot of the route.")
        + section("Strategy", ol(e.strats), "Add the strats that work for you: openers, what to dodge, punish windows, spells and transformations to use.")
        + section("Phases", ol(e.phases), "")
        + section("Recommended builds", loadoutChips(e.buildIds), "Link one of your loadouts in the editor.")
        + section("Rewards", paras(e.rewards), "")
        + section("Lore", paras(e.lore) + (lore.length ? `<div class="chips">${lore.map(l => `<button class="chip" data-g-open="lore" data-id="${esc(l.id)}">📜 ${esc(l.title)}</button>`).join("")}</div>` : ""), "");
    } else if (list === "locations") {
      body = section("How to find", paras(e.find) + (e.area ? `<p class="muted">Area: ${esc(e.area)}</p>` : ""), "Add the route.")
        + section("What you get", paras(e.reward), "") + section("Notes", paras(e.notes), "");
    } else if (list === "builds") {
      body = section("Loadouts", loadoutChips(e.loadoutIds), "Link a loadout in the editor.")
        + section("Summary", paras(e.summary), "Add what this build is for and why it works.")
        + section(e.kind === "training" ? "Routine" : "How to play it", ol(e.steps), "Add the rotation, setup steps or training drills.");
    } else if (list === "lore") {
      body = section("", paras(e.body), "") + relatedHtml(e);
    } else if (list === "chapters") {
      const bosses = G.all("bosses").filter(b => b.chapter === e.id);
      const locs = G.all("locations").filter(l => l.chapter === e.id);
      body = section("Overview", paras(e.summary), "") + section("Lore", paras(e.lore), "")
        + section("Bosses", bosses.length ? `<div class="chips">${bosses.map(b => `<button class="chip" data-g-open="bosses" data-id="${esc(b.id)}">${esc(b.name)}</button>`).join("")}</div>` : "", "")
        + section("Locations", locs.length ? `<div class="chips">${locs.map(l => `<button class="chip" data-g-open="locations" data-id="${esc(l.id)}">${esc(l.name)}</button>`).join("")}</div>` : "", "");
    }
    const meta = list === "bosses" ? [e.kind, chapterName(e.chapter)] : list === "locations" ? [LOC_KINDS[e.kind], chapterName(e.chapter)]
      : list === "builds" ? [BUILD_KINDS[e.kind]] : list === "lore" ? [LORE_TOPICS[e.topic]] : [`Chapter ${e.num}`, e.region];
    return `<div class="g-detail">
      <div class="g-detail-head"><button class="ghost" data-g="back">← ${esc(back.label)}</button>
        <div class="g-title"><h2>${esc(title)}</h2><p class="g-sub">${meta.filter(Boolean).map(esc).join(" · ")}</p>
        ${(e.tags || []).length ? `<div class="tags">${e.tags.map(t => `<span class="tag">${esc(t)}</span>`).join("")}</div>` : ""}</div>
        <div class="g-detail-actions"><button data-g="edit">✎ Edit</button><button class="ghost" data-g="up" title="Move earlier">▲</button><button class="ghost" data-g="down" title="Move later">▼</button>
          <button class="ghost danger" data-g="delete">Delete</button></div></div>
      <div class="g-detail-body">
        <div class="g-media-col">${M.gallery(e.media, { key, empty: "No photos or videos yet. Click Edit to add screenshots or clips from your game." })}</div>
        <div class="g-text-col">${body}</div>
      </div></div>`;
  }

  // ---------- media library ----------
  function mediaHtml(words) {
    const all = [];
    let bytes = 0, known = 0;
    for (const t of TABS) if (t.list) for (const e of G.all(t.list)) for (const m of e.media || []) {
      all.push({ m, list: t.list, e });
      if (m.bytes) { bytes += m.bytes; known++; }
    }
    const kind = ui.kind;
    const shown = all.filter(x => (!kind || (kind === "video" ? x.m.type !== "image" : x.m.type === kind))
      && (!ui.chapter || x.e.chapter === ui.chapter) && (!words.length || words.every(w => `${x.m.caption || ""} ${x.e.name || x.e.title}`.toLowerCase().includes(w))));
    const key = "library";
    const lbList = shown.map(x => x.m);
    if (lbList.length) M.gallery(lbList, { key });     // registers the list for the fullscreen viewer
    const img = all.filter(x => x.m.type === "image").length, vid = all.length - img;
    return `<p class="g-intro">Every photo and video in the guides. Click one to open it fullscreen and swipe through.</p>
      ${filtersHtml({ image: "Photos", video: "Videos" }, "Search captions…")}
      <p class="muted small">${img} photos · ${vid} videos${known ? ` · ${M.fmtBytes(bytes)} stored (${known} files with a known size)` : ""}
       · new photos are saved as ${M.canvasType.avif ? "WebP or AVIF" : "WebP"}; video export: ${esc((M.videoType() || "not supported in this browser").split(";")[0])}</p>
      ${shown.length ? `<div class="g-library">${shown.map((x, i) => `<button class="lib-item" data-g-lib="${i}" title="${esc(x.m.caption || (x.e.name || x.e.title))}">
        ${coverSrc(x.m) ? `<img src="${esc(coverSrc(x.m))}" data-media="${esc(coverSrc(x.m))}" alt="" loading="lazy" decoding="async">` : `<span>🔗</span>`}
        ${x.m.type !== "image" ? `<span class="lib-play">▶</span>` : ""}<span class="lib-cap">${esc(x.e.name || x.e.title)}</span></button>`).join("")}</div>`
        : `<div class="empty small"><h3>No media yet</h3><p>Open a boss, location or build, click Edit, and drop in screenshots or clips.</p></div>`}`;
  }

  // ---------- editor ----------
  const FIELDS = {
    bosses: [["name", "Name", "text"], ["chapter", "Chapter", "chapter"], ["kind", "Type", "select", BOSS_KINDS], ["area", "Area", "text"],
      ["find", "How to find (one paragraph per line)", "paras"], ["strats", "Strategy (one step per line)", "lines"], ["phases", "Phases (one per line)", "lines"],
      ["buildIds", "Recommended loadouts", "loadouts"], ["rewards", "Rewards", "paras"], ["lore", "Lore", "paras"], ["tags", "Tags (comma separated)", "tags"]],
    locations: [["name", "Name", "text"], ["kind", "Type", "select", LOC_KINDS], ["chapter", "Chapter", "chapter"], ["area", "Area", "text"],
      ["find", "How to find (one paragraph per line)", "paras"], ["reward", "What you get", "paras"], ["notes", "Notes", "paras"], ["tags", "Tags (comma separated)", "tags"]],
    builds: [["title", "Title", "text"], ["kind", "Type", "select", BUILD_KINDS], ["loadoutIds", "Loadouts", "loadouts"],
      ["summary", "Summary", "paras"], ["steps", "Steps, rotation or drills (one per line)", "lines"], ["tags", "Tags (comma separated)", "tags"]],
    lore: [["title", "Title", "text"], ["topic", "Topic", "select", LORE_TOPICS], ["body", "Text (one paragraph per line)", "paras"],
      ["related.bosses", "Related bosses", "bosses"], ["related.chapters", "Related chapters", "chapters"]],
    chapters: [["num", "Number", "number"], ["name", "Name", "text"], ["region", "Region", "text"], ["summary", "Summary", "paras"], ["lore", "Lore (one paragraph per line)", "paras"]],
  };
  const getPath = (o, p) => p.split(".").reduce((a, k) => (a == null ? a : a[k]), o);
  const setPath = (o, p, v) => { const ks = p.split("."); const last = ks.pop(); ks.reduce((a, k) => (a[k] = a[k] || {}), o)[last] = v; };
  const opts = v => Array.isArray(v) ? v.map(x => [x, x]) : Object.entries(v);

  function editorHtml() {
    const { list, draft, isNew } = ui.editing;
    const field = ([k, label, type, choices]) => {
      const v = getPath(draft, k);
      const name = `name="${esc(k)}"`;
      if (type === "text" || type === "number") return `<label class="field">${label}<input ${name} type="${type}" value="${esc(v ?? "")}" ${k === "name" || k === "title" ? "required" : ""}></label>`;
      if (type === "select") return `<label class="field">${label}<select ${name}>${opts(choices).map(([val, l]) => `<option value="${esc(val)}" ${val === v ? "selected" : ""}>${esc(l)}</option>`).join("")}</select></label>`;
      if (type === "chapter") return `<label class="field">${label}<select ${name}><option value="">—</option>${G.all("chapters").map(c => `<option value="${esc(c.id)}" ${c.id === v ? "selected" : ""}>Ch. ${esc(c.num)}: ${esc(c.name)}</option>`).join("")}</select></label>`;
      if (type === "paras" || type === "lines") return `<label class="field wide">${label}<textarea ${name} rows="${type === "lines" ? 6 : 4}">${esc((Array.isArray(v) ? v : v ? [v] : []).join("\n"))}</textarea></label>`;
      if (type === "tags") return `<label class="field">${label}<input ${name} value="${esc((v || []).join(", "))}"></label>`;
      const pool = type === "loadouts" ? ctx.loadouts().map(l => [l.id, l.name]) : type === "bosses" ? G.all("bosses").map(b => [b.id, b.name]) : G.all("chapters").map(c => [c.id, `Ch. ${c.num}: ${c.name}`]);
      return `<fieldset class="field wide picks"><legend>${label}</legend>${pool.map(([id, n]) => `<label class="check"><input type="checkbox" data-multi="${esc(k)}" value="${esc(id)}" ${(v || []).includes(id) ? "checked" : ""}> ${esc(n)}</label>`).join("") || `<span class="muted">None yet.</span>`}</fieldset>`;
    };
    return `<form class="g-editor" autocomplete="off">
      <div class="g-detail-head"><button type="button" class="ghost" data-g="cancel">← Cancel</button><h2>${isNew ? "New" : "Edit"} ${esc({ bosses: "boss", locations: "location", lore: "lore entry", builds: "build guide", chapters: "chapter" }[list])}</h2>
        <div class="g-detail-actions"><button type="submit" class="primary">Save</button></div></div>
      <div class="g-form">${FIELDS[list].map(field).join("")}</div>
      <section class="media-manager">
        <h3>Photos and videos</h3>
        <div class="mm-list">${(draft.media || []).map((m, i) => mmItem(m, i)).join("") || `<p class="muted">None yet.</p>`}</div>
        <div class="mm-drop" tabindex="0">
          <p><strong>Drop screenshots or clips here</strong>, paste with Ctrl+V, or <label class="btn-like">choose files<input type="file" class="mm-files" accept="image/*,video/*" multiple hidden></label></p>
          <label class="check"><input type="checkbox" class="mm-editor" ${localStorage.getItem("wukong-mm-editor") === "1" ? "checked" : ""}> Open the editor for each file (crop, filters, scale, trim)</label>
          <p class="muted small">Without the editor, photos are converted to ${M.canvasType.webp ? "WebP" : "JPEG"} and capped at 1920 px; videos are kept as they are, with a small poster frame so pages stay fast.
          ${G.mode === "file" ? "Files are saved into the media/ folder; removed or replaced ones are deleted from it when you save."
            : GH && GH.connected() ? `Files are committed to ${esc(GH.repo)} automatically when you save; removed or replaced ones are deleted from the repo.`
            : "Not connected to GitHub, so each file is kept in this browser and also downloaded. Click “Connect GitHub to publish” at the top to upload them automatically instead."}</p>
          <div class="mm-url"><input class="search mm-link" placeholder="…or paste a video link: YouTube, Vimeo, Streamable, Google Drive, Dropbox or a direct .mp4/.webm"><button type="button" data-g="add-link">Add link</button></div>
          <p class="mm-progress muted small"></p>
        </div>
      </section>
    </form>`;
  }
  function mmItem(m, i) {
    const src = coverSrc(m);
    return `<div class="mm-item" data-mi="${i}">
      <div class="mm-thumb">${src ? `<img src="${esc(src)}" data-media="${esc(src)}" alt="" loading="lazy" decoding="async">` : "🔗"}${m.type !== "image" ? `<span class="lib-play">▶</span>` : ""}</div>
      <input class="mm-cap" data-mi-cap="${i}" placeholder="Caption" value="${esc(m.caption || "")}">
      <span class="muted small">${esc(m.type)}${+m.w ? ` ${+m.w}×${+m.h || 0}` : ""}${m.bytes ? ` · ${M.fmtBytes(m.bytes)}` : ""}${+m.start || +m.end ? ` · ${+m.start || 0}s–${+m.end || "end"}` : ""}${m.chunks ? ` · ${m.chunks.length} parts` : ""}${m.provider ? ` · ${esc(m.provider)}` : ""}</span>
      <div class="mm-btns">${m.type === "image" || m.type === "video" ? `<button type="button" data-mm="edit" title="Edit">✎</button>` : ""}
        <button type="button" data-mm="left" title="Move earlier">◀</button><button type="button" data-mm="right" title="Move later">▶</button>
        <button type="button" class="danger" data-mm="del" title="Remove">✕</button></div></div>`;
  }

  function readForm(form) {
    const { list, draft } = ui.editing;
    for (const [k, , type] of FIELDS[list]) {
      if (["loadouts", "bosses", "chapters"].includes(type)) {
        setPath(draft, k, [...form.querySelectorAll(`[data-multi="${CSS.escape(k)}"]:checked`)].map(x => x.value));
        continue;
      }
      const el = form.elements[k]; if (!el) continue;
      const v = el.value;
      setPath(draft, k, type === "number" ? +v : type === "paras" || type === "lines" ? v.split("\n").map(s => s.trim()).filter(Boolean)
        : type === "tags" ? v.split(",").map(s => s.trim()).filter(Boolean) : v.trim());
    }
    form.querySelectorAll("[data-mi-cap]").forEach(inp => { const m = draft.media[+inp.dataset.miCap]; if (m) { if (inp.value.trim()) m.caption = inp.value.trim(); else delete m.caption; } });
  }

  function wireEditor(root) {
    const form = $(".g-editor", root);
    const prog = $(".mm-progress", root);
    const refreshMedia = () => { readForm(form); draw(); };
    form.addEventListener("submit", e => {
      e.preventDefault();
      readForm(form);
      const { list, draft, isNew } = ui.editing;
      const title = draft.name || draft.title;
      if (!title) return ctx.toast("Give it a name first.");
      if (isNew) { let id = slug(title), n = 2; while (G.get(list, id)) id = `${slug(title)}-${n++}`; draft.id = id; }
      const before = isNew ? [] : (G.get(list, draft.id) && G.get(list, draft.id).media || []).flatMap(M.filesOf);
      const created = ui.editing.created || [];
      G.upsert(list, draft);
      cleanup([...before, ...created]);       // photos/videos removed or replaced in this edit
      ui.editing = null; ui.open = { list, id: draft.id }; saveUi();
      draw(); ctx.toast(`Saved “${title}”.`);
    });
    $(".mm-editor", root).addEventListener("change", e => localStorage.setItem("wukong-mm-editor", e.target.checked ? "1" : "0"));
    const addFiles = async files => {
      files = [...files].filter(f => /^(image|video)\//.test(f.type));
      if (!files.length) return;
      readForm(form);
      const { list, draft } = ui.editing;
      const useEditor = $(".mm-editor", root).checked;
      const base = `${list}/${draft.id || slug(draft.name || draft.title || "new")}`;
      draft.media = draft.media || [];
      let i = 0;
      for (const f of files) {
        i++;
        prog.textContent = `Processing ${i} of ${files.length}: ${f.name}…`;
        const path = `${base}/${Date.now().toString(36)}${i}`;
        try {
          const item = useEditor ? await M.open(f, { path }) : await M.quickAdd(f, path);
          if (item) { draft.media.push(item); (ui.editing.created = ui.editing.created || []).push(...M.filesOf(item)); }
        } catch (err) { ctx.toast(`${f.name}: ${err.message}`); }
      }
      prog.textContent = "";
      draw();
    };
    $(".mm-files", root).addEventListener("change", e => addFiles(e.target.files));
    const drop = $(".mm-drop", root);
    drop.addEventListener("dragover", e => { e.preventDefault(); drop.classList.add("over"); });
    drop.addEventListener("dragleave", () => drop.classList.remove("over"));
    drop.addEventListener("drop", e => { e.preventDefault(); drop.classList.remove("over"); addFiles(e.dataTransfer.files); });
    form.addEventListener("paste", e => { const files = [...(e.clipboardData || {}).files || []]; if (files.length) { e.preventDefault(); addFiles(files); } });
    form.addEventListener("click", async e => {
      const b = e.target.closest("[data-mm]");
      if (b) {
        readForm(form);
        const media = ui.editing.draft.media, i = +b.closest("[data-mi]").dataset.mi;
        const act = b.dataset.mm;
        if (act === "del") media.splice(i, 1);
        if (act === "left" && i > 0) [media[i - 1], media[i]] = [media[i], media[i - 1]];
        if (act === "right" && i < media.length - 1) [media[i + 1], media[i]] = [media[i], media[i + 1]];
        if (act === "edit") {
          const m = media[i];
          const path = m.src.replace(/^media\//, "").replace(/(\.poster)?\.\w+$/, "") + "-e" + Date.now().toString(36);
          try {
            const out = await M.open(m, { path });
            if (out) { media[i] = { ...out, caption: out.caption || m.caption }; (ui.editing.created = ui.editing.created || []).push(...M.filesOf(out)); }
          }
          catch (err) { return ctx.toast(err.message); }
        }
        return draw();
      }
      if (e.target.closest("[data-g=add-link]")) {
        const inp = $(".mm-link", root), url = inp.value.trim();
        if (!url) return;
        readForm(form);
        const item = M.parseVideoLink(url);
        if (!item) return ctx.toast("That doesn't look like a link.");
        if (item.type === "embed") item.src = url;
        (ui.editing.draft.media = ui.editing.draft.media || []).push(item);
        refreshMedia();
      }
    });
  }

  function blank(list) {
    const base = { media: [] };
    if (list === "bosses") return { ...base, name: "", chapter: ui.chapter, kind: "Yaoguai chief", area: "", find: [], strats: [], phases: [], buildIds: [], rewards: [], lore: [], tags: [] };
    if (list === "locations") return { ...base, name: "", kind: ui.kind || "shrine", chapter: ui.chapter, area: "", find: [], reward: [], notes: [], tags: [] };
    if (list === "builds") return { ...base, title: "", kind: ui.kind || "gauntlet", loadoutIds: [], summary: [], steps: [], tags: [] };
    if (list === "lore") return { ...base, title: "", topic: ui.kind || "daoism", body: [], related: { bosses: [], chapters: ui.chapter ? [ui.chapter] : [] } };
    return { ...base, num: G.all("chapters").length + 1, name: "", region: "", summary: [], lore: [] };
  }

  // ---------- list scroll position ----------
  // Opening a card from a list remembers where that card sat on screen, so "← Bosses" lands back on it
  // instead of at the top. #main scrolls on desktop; on phones the whole page scrolls (css/responsive.css).
  let listPos = null;      // { tab, list, id, top }
  const pageScrolls = () => getComputedStyle(main).overflowY === "visible";
  function rememberListPos(card) {
    listPos = { tab: ui.tab, list: card.dataset.gOpen, id: card.dataset.id, top: card.getBoundingClientRect().top };
  }
  function restoreListPos() {
    const p = listPos;
    listPos = null;
    if (!p || p.tab !== ui.tab || ui.open || ui.editing) return;
    const card = [...main.querySelectorAll(".g-card[data-g-open]")].find(c => c.dataset.gOpen === p.list && c.dataset.id === p.id);
    if (!card) return;
    // Cards use content-visibility: auto, so cards above the target only get their real height once they
    // have been rendered near the screen, and the layout settles over a few frames. Keep re-aligning until
    // the card has stayed put for a while, and stop as soon as the user scrolls themselves. Scroll anchoring
    // is paused meanwhile: it would otherwise "correct" the position again as the cards settle.
    const end = performance.now() + 1000;
    let still = 0, stopped = false;
    const scroller = pageScrolls() ? document.documentElement : main;
    scroller.style.overflowAnchor = "none";
    const stop = () => {
      if (stopped) return;
      stopped = true;
      scroller.style.overflowAnchor = "";
      ["wheel", "touchstart", "keydown", "mousedown"].forEach(t => window.removeEventListener(t, stop, true));
    };
    ["wheel", "touchstart", "keydown", "mousedown"].forEach(t => window.addEventListener(t, stop, { capture: true, passive: true }));
    const align = () => {
      if (stopped || !card.isConnected) return stop();
      const delta = card.getBoundingClientRect().top - p.top;
      if (Math.abs(delta) >= 1) { still = 0; if (pageScrolls()) window.scrollBy(0, delta); else main.scrollTop += delta; }
      else still++;
      if (still < 15 && performance.now() < end) requestAnimationFrame(align); else stop();
    };
    align();
  }
  function scrollToTop() {
    main.scrollTop = 0;
    if (pageScrolls()) { const y = main.getBoundingClientRect().top + window.scrollY; if (window.scrollY > y) window.scrollTo(0, y); }
  }

  // ---------- events (one delegated handler on #main) ----------
  let searchTimer = null;
  function wire(mainEl) {
    M.wire(mainEl);
    mainEl.addEventListener("input", e => {
      if (!e.target.classList.contains("g-search")) return;
      clearTimeout(searchTimer);
      const v = e.target.value;
      searchTimer = setTimeout(() => { ui.q = v; ui.focusSearch = true; draw(); }, 120);   // debounced
    });
    mainEl.addEventListener("click", e => {
      if (!mainEl.querySelector(".guides")) return;
      const tab = e.target.closest("[data-g-tab]");
      if (tab) { ui.tab = tab.dataset.gTab; ui.kind = ""; ui.q = ""; ui.open = null; ui.editing = null; listPos = null; saveUi(); return draw(); }
      const ch = e.target.closest("[data-g-ch]");
      if (ch) { ui.chapter = ch.dataset.gCh; saveUi(); return draw(); }
      const kd = e.target.closest("[data-g-kind]");
      if (kd) { ui.kind = kd.dataset.gKind; saveUi(); return draw(); }
      const lib = e.target.closest("[data-g-lib]");
      if (lib) return M.openLightbox ? M.openLightbox("library", +lib.dataset.gLib) : null;
      const op = e.target.closest("[data-g-open]");
      if (op && !e.target.closest(".gallery")) {
        if (!ui.open && op.classList.contains("g-card")) rememberListPos(op);
        ui.open = { list: op.dataset.gOpen, id: op.dataset.id }; ui.tab = TABS.find(t => t.list === op.dataset.gOpen).id; saveUi(); draw(); scrollToTop(); return;
      }
      const b = e.target.closest("[data-g]");
      if (!b) return;
      const a = b.dataset.g;
      if (a === "back") { ui.open = null; saveUi(); draw(); return restoreListPos(); }
      if (a === "new") { ui.editing = { list: b.dataset.list, draft: blank(b.dataset.list), isNew: true }; return draw(); }
      if (a === "cancel") { if (ui.editing.created) cleanup(ui.editing.created); ui.editing = null; return draw(); }
      if (a === "connect") return connectDialog();
      if (a === "disconnect") { if (confirm("Stop publishing from this browser? Unpublished changes stay here until you connect again.")) { GH.disconnect(); draw(); } return; }
      if (a === "publish") { GH.publish(); return; }
      if (a === "download") return G.download();
      if (a === "reset") { if (confirm("Drop the guide edits made in this browser and load the published guides?")) { G.reset(); draw(); } return; }
      if (a === "loadout") return ctx.openLoadout(b.dataset.id);
      const cur = ui.open && G.get(ui.open.list, ui.open.id);
      if (!cur) return;
      if (a === "edit") { ui.editing = { list: ui.open.list, draft: structuredClone(cur), isNew: false }; return draw(); }
      if (a === "up" || a === "down") { G.move(ui.open.list, cur.id, a === "up" ? -1 : 1); return ctx.toast("Moved."); }
      if (a === "delete") {
        if (!confirm(`Delete “${cur.name || cur.title}” and its photos and videos?`)) return;
        G.remove(ui.open.list, cur.id);
        cleanup((cur.media || []).flatMap(M.filesOf)); ui.open = null; saveUi(); draw(); ctx.toast("Deleted.");
      }
    });
    mainEl.addEventListener("keydown", e => {
      const card = e.target.closest && e.target.closest(".g-card");
      if (card && e.key === "Enter") card.click();
    });
  }

  return { init, render, wire };
})();
