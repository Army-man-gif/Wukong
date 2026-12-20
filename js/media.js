/* Media for the Guides section: swipeable galleries, a fullscreen viewer, and the upload editor.
 *
 * A media item in data/guides.json looks like
 *   { "type": "image", "src": "media/bosses/red-boy/1734.webp", "caption": "...", "w": 1920, "h": 1080 }
 *   { "type": "video", "src": "media/builds/x/1734.webm", "poster": "media/builds/x/1734.poster.webp",
 *     "start": 12.5, "end": 40, "rate": 1, "filter": "brightness(1.1)", "caption": "..." }
 *   { "type": "youtube", "id": "dQw4w9WgXcQ", "start": 30, "caption": "..." }
 *   { "type": "link", "src": "https://...", "caption": "..." }
 *
 * Video trims, speed and filters are stored as settings and applied when the clip plays, so a quick
 * edit never re-encodes the file. "Export" re-encodes only when you want a smaller or rescaled file.
 *
 * Efficiency:
 *  - images use loading="lazy" + decoding="async" and carry width/height so the page never reflows;
 *  - videos use preload="none" and a small WebP poster, so nothing downloads until you press play;
 *  - YouTube is a thumbnail until clicked (no iframe, no player script, until then);
 *  - photos are converted to WebP (or AVIF where the browser can encode it) and capped in size.
 */
window.WukongMedia = (() => {
  "use strict";
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const $ = (sel, root = document) => root.querySelector(sel);
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const fmtBytes = n => n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(0)} KB` : `${(n / 1048576).toFixed(1)} MB`;
  const fmtTime = t => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, "0")}${t % 1 ? "." + Math.round((t % 1) * 10) : ""}`;

  const safeUrl = u => { const s = String(u || "").trim(); return /^(https?:|blob:|data:image\/|data:video\/)/i.test(s) || /^(media|images|data)\//.test(s) ? s : ""; };
  const num = x => +x || 0;

  // ---------- IndexedDB: uploads kept in the browser when there is no save server ----------
  const DB_NAME = "wukong-media", STORE = "files";
  let dbp = null;
  const db = () => dbp || (dbp = new Promise((res, rej) => {
    const r = indexedDB.open(DB_NAME, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE);
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  }));
  const idb = async (mode, fn) => {
    const d = await db();
    return new Promise((res, rej) => {
      const tx = d.transaction(STORE, mode), req = fn(tx.objectStore(STORE));
      tx.oncomplete = () => res(req && req.result);
      tx.onerror = () => rej(tx.error);
    });
  };
  const idbPut = (key, blob) => idb("readwrite", s => s.put(blob, key));
  const idbGet = key => idb("readonly", s => s.get(key)).catch(() => null);
  const idbDel = key => idb("readwrite", s => s.delete(key)).catch(() => null);
  const GH = window.WukongGitHub;
  if (GH) GH.hooks({ getFile: path => idbGet(path) });
  const urlCache = new Map();           // src -> object URL for blobs from IndexedDB

  // A picture or clip that isn't on the server yet (uploaded on GitHub Pages) falls back to IndexedDB.
  document.addEventListener("error", async e => {
    const el = e.target;
    if (!(el instanceof HTMLElement) || !el.dataset || !el.dataset.media || el.dataset.tried) return;
    el.dataset.tried = "1";
    const src = el.dataset.media;
    let url = urlCache.get(src);
    if (!url) {
      const blob = await idbGet(src);
      if (!blob) return el.classList.add("missing");
      url = URL.createObjectURL(blob);
      urlCache.set(src, url);
    }
    if (el.tagName === "VIDEO" && el.dataset.frag) url += el.dataset.frag;
    el.src = url;
  }, true);

  async function blobFor(src) {
    const stored = await idbGet(src);
    if (stored) return stored;
    if (!safeUrl(src)) throw new Error(`Couldn't load ${src}`);
    const r = await fetch(src);
    if (!r.ok) throw new Error(`Couldn't load ${src}`);
    return r.blob();
  }

  // ---------- saving a file ----------
  let mode = "local";
  const setMode = m => { mode = m; };

  async function storeFile(path, blob) {
    if (mode === "file") {
      const r = await fetch(`api/media?path=${encodeURIComponent(path)}`, { method: "POST", body: blob });
      const body = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(body.error || `Upload failed (HTTP ${r.status})`);
      return `media/${path}`;
    }
    const src = `media/${path}`;
    await idbPut(src, blob);
    const old = urlCache.get(src); if (old) URL.revokeObjectURL(old);
    urlCache.delete(src);
    // Connected to GitHub: it's committed to the repo automatically with the next publish.
    if (GH && GH.connected()) { GH.stage(src, "put"); return src; }
    // Otherwise hand the file to the user so it can be dropped into the repo's media/ folder and pushed.
    const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(blob), download: path.split("/").pop() });
    a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    return src;
  }

  // Videos bigger than this are split into parts. GitHub refuses files over 100 MB and warns
  // over 50 MB; GitHub Pages serves any number of parts, and the player joins them back up.
  const CHUNK = window.WUKONG_CHUNK_BYTES || 45 * 1024 * 1024;   // overridable for testing
  async function storeVideo(path, ext, blob) {
    if (blob.size <= CHUNK) return { src: await storeFile(`${path}.${ext}`, blob) };
    const chunks = [];
    for (let i = 0, off = 0; off < blob.size; i++, off += CHUNK) {
      chunks.push(await storeFile(`${path}.part${String(i).padStart(3, "0")}.${ext}`, blob.slice(off, off + CHUNK, blob.type)));
    }
    return { src: chunks[0], chunks, mime: (blob.type || `video/${ext}`).split(";")[0] };
  }
  // The whole file for a media item, joining parts and falling back to this browser's copy.
  async function mediaBlob(m) {
    if (!m.chunks) return blobFor(m.src);
    const parts = [];
    for (const c of m.chunks) parts.push(await blobFor(c));
    return new Blob(parts, { type: m.mime || "video/mp4" });
  }

  // Plays a split video. Streams it through MediaSource when the browser can (playback starts
  // after the first part); otherwise downloads every part and joins them.
  async function playChunked(v) {
    if (v.dataset.loading) return;
    v.dataset.loading = "1";
    const chunks = JSON.parse(v.dataset.chunks), mime = v.dataset.mime || "video/mp4", codecs = v.dataset.codecs;
    const overlay = v.parentElement.querySelector(".chunk-play");
    const say = t => { if (overlay) overlay.textContent = t; };
    const type = codecs ? `${mime}; codecs="${codecs}"` : "";
    const start = () => {
      if (overlay) overlay.remove();
      if (v.dataset.start) v.currentTime = +v.dataset.start;
      v.play().catch(() => {});
    };
    try {
      if (type && window.MediaSource && MediaSource.isTypeSupported(type)) {
        const ms = new MediaSource();
        if (v._objUrl) URL.revokeObjectURL(v._objUrl);
        v.src = v._objUrl = URL.createObjectURL(ms);
        await new Promise(r => ms.addEventListener("sourceopen", r, { once: true }));
        const sb = ms.addSourceBuffer(type);
        sb.mode = "sequence";
        for (let i = 0; i < chunks.length; i++) {
          say(`Loading part ${i + 1} of ${chunks.length}…`);
          const buf = await (await blobFor(chunks[i])).arrayBuffer();
          sb.appendBuffer(buf);
          await new Promise(r => sb.addEventListener("updateend", r, { once: true }));
          if (i === 0) start();
        }
        ms.endOfStream();
      } else {
        const parts = [];
        for (let i = 0; i < chunks.length; i++) { say(`Loading part ${i + 1} of ${chunks.length}…`); parts.push(await blobFor(chunks[i])); }
        if (v._objUrl) URL.revokeObjectURL(v._objUrl);
        v.src = v._objUrl = URL.createObjectURL(new Blob(parts, { type: mime }));
        start();
      }
    } catch (err) {
      say(`Couldn't load this video: ${err.message}`);
      delete v.dataset.loading;
    }
  }

  // Removes a file that nothing uses any more: from disk (start.bat), from this browser, and from
  // the repo with the next publish when connected to GitHub.
  async function deleteFile(src) {
    if (!src || !src.startsWith("media/")) return;
    if (mode === "file") {
      await fetch(`api/media?path=${encodeURIComponent(src.slice(6))}`, { method: "DELETE" }).catch(() => {});
      return;
    }
    await idbDel(src);
    const u = urlCache.get(src); if (u) { URL.revokeObjectURL(u); urlCache.delete(src); }
    if (GH && GH.connected()) GH.stage(src, "delete");
  }
  // Every file a media item owns.
  const filesOf = m => !m ? [] : [m.src, m.poster, ...(m.chunks || [])].filter(s => typeof s === "string" && s.startsWith("media/"));

  // ---------- encoding support ----------
  const canvasType = (() => {
    const c = document.createElement("canvas"); c.width = c.height = 1;
    const ok = t => c.toDataURL(t).startsWith(`data:${t}`);
    return { webp: ok("image/webp"), avif: ok("image/avif") };
  })();
  const videoType = () => ["video/webm;codecs=vp9,opus", "video/webm;codecs=vp8,opus", "video/webm", "video/mp4;codecs=avc1,mp4a", "video/mp4"]
    .find(t => window.MediaRecorder && MediaRecorder.isTypeSupported(t)) || "";
  const extFor = type => type.includes("avif") ? "avif" : type.includes("webp") ? "webp" : type.includes("png") ? "png"
    : type.includes("jpeg") ? "jpg" : type.includes("mp4") ? "mp4" : "webm";
  const toBlob = (canvas, type, q) => new Promise(res => canvas.toBlob(res, type, q));

  // ---------- rendering: gallery ----------
  const ytThumb = id => `https://i.ytimg.com/vi/${encodeURIComponent(id)}/hqdefault.jpg`;
  const frag = m => (num(m.start) || num(m.end)) ? `#t=${num(m.start)}${num(m.end) ? "," + num(m.end) : ""}` : "";
  function parseYouTube(url) {
    const m = /(?:youtu\.be\/|youtube\.com\/(?:watch\?v=|embed\/|shorts\/|live\/))([\w-]{11})/.exec(url || "");
    if (!m) return null;
    const t = /[?&#]t=(\d+)/.exec(url);
    return { type: "youtube", id: m[1], start: t ? +t[1] : 0 };
  }
  // Any video link becomes something that plays on the page: YouTube, Vimeo, Streamable, Google Drive,
  // Dropbox and direct video files have known players; anything else is tried in an embedded frame.
  function parseVideoLink(url) {
    url = String(url || "").trim();
    if (!/^https?:\/\//i.test(url)) return null;
    const yt = parseYouTube(url);
    if (yt) return yt;
    let m;
    if ((m = /vimeo\.com\/(?:video\/)?(\d+)/.exec(url))) return { type: "embed", provider: "Vimeo", url: `https://player.vimeo.com/video/${m[1]}` };
    if ((m = /streamable\.com\/(?:e\/)?(\w+)/.exec(url))) return { type: "embed", provider: "Streamable", url: `https://streamable.com/e/${m[1]}` };
    if ((m = /drive\.google\.com\/(?:file\/d\/|open\?id=)([\w-]+)/.exec(url))) return { type: "embed", provider: "Google Drive", url: `https://drive.google.com/file/d/${m[1]}/preview` };
    if (/dropbox\.com\//.test(url)) return { type: "video", src: url.replace("www.dropbox.com", "dl.dropboxusercontent.com").replace(/[?&]dl=0/, "") };
    if (/\.(mp4|webm|mov|m4v|ogv)(\?|#|$)/i.test(url)) return { type: "video", src: url };
    let host = "";
    try { host = new URL(url).hostname.replace(/^www\./, ""); } catch { return null; }
    return { type: "embed", provider: host, url };
  }

  function slideHtml(m, i, big) {
    const cap = m.caption ? `<figcaption>${esc(m.caption)}</figcaption>` : "";
    const dims = num(m.w) && num(m.h) ? ` width="${num(m.w)}" height="${num(m.h)}"` : "";
    const src = safeUrl(m.src), poster = safeUrl(m.poster), rate = num(m.rate), st = num(m.start), en = num(m.end);
    let inner;
    if (m.type === "video" && m.chunks) {
      inner = `<video data-chunks="${esc(JSON.stringify(m.chunks))}" data-mime="${esc(m.mime || "")}" data-codecs="${esc(m.codecs || "")}"
        ${poster ? `poster="${esc(poster)}"` : ""} preload="none" controls playsinline ${rate && rate !== 1 ? `data-rate="${rate}"` : ""}
        ${en ? `data-end="${en}"` : ""} ${st ? `data-start="${st}"` : ""} style="${m.filter ? `filter:${esc(m.filter)}` : ""}"></video>
        <button class="chunk-play" data-chunked aria-label="Play video">▶ Play${m.bytes ? ` (${fmtBytes(m.bytes)})` : ""}</button>`;
    } else if (m.type === "video") {
      inner = `<video data-media="${esc(src)}" data-frag="${frag(m)}" src="${esc(src)}${frag(m)}" ${poster ? `poster="${esc(poster)}"` : ""}
        preload="${big ? "metadata" : "none"}" controls playsinline ${rate && rate !== 1 ? `data-rate="${rate}"` : ""}
        ${en ? `data-end="${en}"` : ""} ${st ? `data-start="${st}"` : ""} style="${m.filter ? `filter:${esc(m.filter)}` : ""}"></video>`;
    } else if (m.type === "youtube") {
      inner = `<button class="yt" data-yt="${esc(m.id)}" data-start="${+m.start || 0}" aria-label="Play video">
        <img src="${ytThumb(m.id)}" alt="" loading="lazy" decoding="async" width="480" height="360"><span class="yt-play">▶</span></button>`;
    } else if (m.type === "embed" || m.type === "link") {
      const e = m.type === "link" ? parseVideoLink(m.src) || { url: safeUrl(m.src), provider: "" } : m;
      const eu = safeUrl(e.url || e.src), ou = safeUrl(m.src || e.url);
      inner = `${eu ? `<button class="yt embed-btn" data-embed="${esc(eu)}" aria-label="Play video">
        <span class="yt-play">▶</span><span class="embed-from">${esc(e.provider ? `Play from ${e.provider}` : "Play video")}</span></button>` : ""}
        ${ou ? `<a class="embed-open" href="${esc(ou)}" target="_blank" rel="noopener" title="Open in a new tab">↗</a>` : ""}`;
    } else {
      inner = `<img data-media="${esc(src)}" src="${esc(src)}" alt="${esc(m.caption || "")}"${dims} loading="lazy" decoding="async"
        style="${m.filter ? `filter:${esc(m.filter)}` : ""}">`;
    }
    return `<figure class="slide" data-i="${i}">${inner}${cap}</figure>`;
  }

  // media: the list; opts.empty: text when there's nothing yet; opts.key: id for the lightbox
  function gallery(media, opts = {}) {
    const list = (media || []).filter(Boolean);
    if (!list.length) return opts.empty ? `<div class="media-empty">📷 ${esc(opts.empty)}</div>` : "";
    galleries.set(opts.key || "", list);
    const many = list.length > 1;
    return `<div class="gallery" data-gallery="${esc(opts.key || "")}" tabindex="0" aria-roledescription="carousel">
      <div class="track">${list.map((m, i) => slideHtml(m, i, false)).join("")}</div>
      ${many ? `<button class="g-nav prev" data-g-nav="-1" aria-label="Previous">‹</button>
      <button class="g-nav next" data-g-nav="1" aria-label="Next">›</button>
      <div class="g-dots">${list.map((_, i) => `<span class="${i ? "" : "on"}"></span>`).join("")}</div>` : ""}
      <span class="g-count">${many ? `1 / ${list.length}` : ""}</span>
      <button class="g-full" data-g-full aria-label="View fullscreen" title="Fullscreen">⤢</button>
    </div>`;
  }
  const galleries = new Map();     // key -> media list, for the lightbox

  // One set of listeners for every gallery on the page (event delegation, no per-gallery setup).
  let drag = null;
  window.addEventListener("pointermove", e => {
    if (!drag) return;
    const dx = e.clientX - drag.x;
    if (Math.abs(dx) > 4) drag.moved = true;
    drag.t.scrollLeft = drag.left - dx;
  });
  window.addEventListener("pointerup", () => {
    if (!drag) return;
    const { t, moved } = drag; drag = null;
    t.classList.remove("dragging");
    const w = t.clientWidth;
    t.scrollTo({ left: Math.round(t.scrollLeft / w) * w, behavior: "smooth" });
    if (moved) { const stop = ev => { ev.stopPropagation(); ev.preventDefault(); }; t.addEventListener("click", stop, { capture: true, once: true }); }
  });
  const wired = new WeakSet();
  function wire(root) {
    if (wired.has(root)) return;
    wired.add(root);
    root.addEventListener("click", e => {
      const nav = e.target.closest("[data-g-nav]");
      if (nav) return step(nav.closest(".gallery"), +nav.dataset.gNav);
      const full = e.target.closest("[data-g-full]");
      if (full) { const g = full.closest(".gallery"); return openLightbox(g.dataset.gallery, current(g)); }
      const yt = e.target.closest("[data-yt]");
      if (yt) return playYouTube(yt);
      const em = e.target.closest("[data-embed]");
      if (em) return /^https:\/\//i.test(em.dataset.embed) ? void (em.outerHTML = `<iframe class="yt-frame" src="${esc(em.dataset.embed)}" title="Embedded video"
        allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowfullscreen></iframe>`) : undefined;
      const ch = e.target.closest("[data-chunked]");
      if (ch) return playChunked(ch.parentElement.querySelector("video"));
      const img = e.target.closest(".gallery .slide img");
      if (img && !e.target.closest(".yt")) { const g = img.closest(".gallery"); openLightbox(g.dataset.gallery, +img.closest(".slide").dataset.i); }
    });
    root.addEventListener("keydown", e => {
      const g = e.target.closest && e.target.closest(".gallery");
      if (!g || e.target !== g) return;
      if (e.key === "ArrowRight") { e.preventDefault(); step(g, 1); }
      if (e.key === "ArrowLeft") { e.preventDefault(); step(g, -1); }
      if (e.key === "Enter") openLightbox(g.dataset.gallery, current(g));
    });
    // Dots and counter follow the scroll position (throttled to one update per frame).
    root.addEventListener("scroll", e => {
      const t = e.target;
      if (!(t instanceof HTMLElement) || !t.classList.contains("track") || t._raf) return;
      t._raf = requestAnimationFrame(() => { t._raf = 0; syncDots(t.closest(".gallery")); });
    }, true);
    // Mouse drag to swipe (touch and trackpads swipe natively through scroll-snap).
    root.addEventListener("pointerdown", e => {
      const t = e.target.closest(".gallery .track");
      if (!t || e.pointerType !== "mouse" || e.target.closest("video,button,a")) return;
      drag = { t, x: e.clientX, left: t.scrollLeft, moved: false };
      t.classList.add("dragging");
    });
    // Apply stored speed and trim end to videos when they play.
    root.addEventListener("play", e => {
      const v = e.target;
      if (v.tagName !== "VIDEO") return;
      if (v.dataset.chunks && !v.currentSrc) { v.pause(); return playChunked(v); }
      if (v.dataset.rate) v.playbackRate = +v.dataset.rate;
      document.querySelectorAll("video").forEach(o => { if (o !== v && !o.paused) o.pause(); });
    }, true);
    root.addEventListener("timeupdate", e => {
      const v = e.target;
      if (v.tagName === "VIDEO" && v.dataset.end && v.currentTime >= +v.dataset.end) { v.pause(); v.currentTime = +(v.dataset.start || 0); }
    }, true);
  }
  const current = g => { const t = $(".track", g); return Math.round(t.scrollLeft / Math.max(1, t.clientWidth)); };
  function step(g, d) {
    const t = $(".track", g), n = t.children.length;
    const i = (current(g) + d + n) % n;
    t.scrollTo({ left: i * t.clientWidth, behavior: "smooth" });
  }
  function syncDots(g) {
    if (!g) return;
    const i = current(g), dots = g.querySelectorAll(".g-dots span"), n = $(".track", g).children.length;
    dots.forEach((d, j) => d.classList.toggle("on", i === j));
    const c = $(".g-count", g); if (c && n > 1) c.textContent = `${i + 1} / ${n}`;
    g.querySelectorAll("video").forEach(v => { if (!v.paused && +v.closest(".slide").dataset.i !== i) v.pause(); });
  }
  function playYouTube(btn) {
    const id = btn.dataset.yt, start = +btn.dataset.start || 0;
    btn.outerHTML = `<iframe class="yt-frame" src="https://www.youtube-nocookie.com/embed/${encodeURIComponent(id)}?autoplay=1&start=${start}"
      title="YouTube video" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowfullscreen loading="lazy"></iframe>`;
  }

  // ---------- lightbox ----------
  let lb = null;
  function openLightbox(key, i) {
    const list = galleries.get(key);
    if (!list) return;
    if (!lb) {
      lb = document.createElement("dialog");
      lb.className = "lightbox";
      document.body.appendChild(lb);
      wire(lb);
      lb.addEventListener("click", e => { if (e.target === lb || e.target.closest("[data-lb-close]")) lb.close(); });
      lb.addEventListener("keydown", e => {
        const g = $(".gallery", lb);
        if (e.key === "ArrowRight") step(g, 1);
        if (e.key === "ArrowLeft") step(g, -1);
      });
      // Zoom: wheel or double-click on a picture; drag to pan while zoomed.
      lb.addEventListener("wheel", e => {
        const img = e.target.closest(".slide img"); if (!img) return;
        e.preventDefault();
        zoom(img, (+img.dataset.z || 1) * (e.deltaY < 0 ? 1.15 : 1 / 1.15));
      }, { passive: false });
      lb.addEventListener("dblclick", e => { const img = e.target.closest(".slide img"); if (img) zoom(img, (+img.dataset.z || 1) > 1 ? 1 : 2.5); });
      lb.addEventListener("close", () => { lb.querySelectorAll("video").forEach(v => v.pause()); lb.innerHTML = ""; });
    }
    lb.innerHTML = `<button class="lb-close" data-lb-close aria-label="Close">✕</button>
      <div class="gallery big" data-gallery="${esc(key)}" tabindex="0"><div class="track">${list.map((m, j) => slideHtml(m, j, true)).join("")}</div>
      ${list.length > 1 ? `<button class="g-nav prev" data-g-nav="-1" aria-label="Previous">‹</button><button class="g-nav next" data-g-nav="1" aria-label="Next">›</button>
      <div class="g-dots">${list.map(() => "<span></span>").join("")}</div>` : ""}<span class="g-count"></span></div>
      <p class="lb-hint">Swipe or ← → to move · scroll or double-click a picture to zoom</p>`;
    lb.showModal();
    const g = $(".gallery", lb), t = $(".track", g);
    requestAnimationFrame(() => { t.scrollLeft = i * t.clientWidth; syncDots(g); g.focus(); });
  }
  function zoom(img, z) {
    z = clamp(z, 1, 6);
    img.dataset.z = z;
    img.style.transform = z > 1 ? `scale(${z})` : "";
    img.style.cursor = z > 1 ? "zoom-out" : "";
    img.closest(".track").style.overflowX = z > 1 ? "hidden" : "";
  }

  // ---------- the editor ----------
  // open(file | {src, type}, { path }) -> Promise<media item | null>
  let ed = null;
  // A fresh dialog for every open: the editors attach input listeners to it, and reusing one element
  // stacked a new set on each open (old editors kept re-rendering their detached previews on every slider move).
  function editorDialog() {
    if (ed) ed.remove();
    ed = document.createElement("dialog");
    ed.className = "modal media-editor";
    document.body.appendChild(ed);
    return ed;
  }

  function open(input, opts = {}) {
    const isFile = input instanceof Blob;
    const type = isFile ? (input.type.startsWith("video") ? "video" : "image") : input.type;
    return type === "video" ? editVideo(input, opts) : editImage(input, opts);
  }

  // Image editor: crop, rotate, flip, filters, sharpen, scale up or down, format and quality.
  async function editImage(input, opts) {
    const d = editorDialog();
    const blob = input instanceof Blob ? input : await blobFor(input.src);
    const bmp = await createImageBitmap(blob);
    const s = { rot: 0, flip: false, crop: null, b: 100, c: 100, sat: 100, sharp: 0, scale: 100, max: 1920,
      fmt: canvasType.avif && opts.preferAvif ? "image/avif" : canvasType.webp ? "image/webp" : "image/jpeg", q: 82, caption: input.caption || "" };
    d.innerHTML = `<form method="dialog" class="modal-inner ed">
      <header class="modal-head"><h3>Edit photo</h3><button type="button" class="icon" data-x aria-label="Close">✕</button></header>
      <div class="ed-body">
        <div class="ed-stage"><canvas class="ed-canvas"></canvas><div class="ed-crop" hidden></div></div>
        <div class="ed-side">
          <div class="ed-row"><button type="button" data-a="rotl" title="Rotate left">⟲</button><button type="button" data-a="rotr" title="Rotate right">⟳</button>
            <button type="button" data-a="flip" title="Flip">⇋</button><button type="button" data-a="crop">Crop</button><button type="button" data-a="uncrop">Full</button></div>
          ${slider("b", "Brightness", 30, 200, s.b, "%")}${slider("c", "Contrast", 30, 200, s.c, "%")}${slider("sat", "Saturation", 0, 200, s.sat, "%")}
          ${slider("sharp", "Sharpen", 0, 100, s.sharp, "")}
          ${slider("scale", "Scale (down or up)", 10, 400, s.scale, "%")}
          <label class="field">Longest side cap<select data-k="max">${[0, 1280, 1600, 1920, 2560, 3840].map(v => `<option value="${v}" ${v === s.max ? "selected" : ""}>${v ? v + " px" : "No cap"}</option>`).join("")}</select></label>
          <label class="field">Format<select data-k="fmt">
            ${canvasType.webp ? `<option value="image/webp" ${s.fmt === "image/webp" ? "selected" : ""}>WebP (small, recommended)</option>` : ""}
            ${canvasType.avif ? `<option value="image/avif" ${s.fmt === "image/avif" ? "selected" : ""}>AVIF (smallest)</option>` : ""}
            <option value="image/jpeg" ${s.fmt === "image/jpeg" ? "selected" : ""}>JPEG</option><option value="image/png">PNG (lossless, large)</option></select></label>
          ${slider("q", "Quality", 30, 100, s.q, "")}
          <label class="field">Caption<input data-k="caption" value="${esc(s.caption)}" maxlength="200"></label>
          <p class="ed-info"></p>
        </div>
      </div>
      <footer class="modal-foot"><button type="button" class="ghost" data-x>Cancel</button><button type="button" class="primary" data-a="save">Save photo</button></footer>
    </form>`;
    const cv = $(".ed-canvas", d), info = $(".ed-info", d), cropBox = $(".ed-crop", d);
    let cropping = false;

    // Draw the source with rotation, flip, crop and filters at the requested output size.
    function render(target, w, h) {
      const ctx = target.getContext("2d");
      const r = s.rot % 180 !== 0;
      const src = s.crop || { x: 0, y: 0, w: bmp.width, h: bmp.height };
      target.width = w; target.height = h;
      ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = "high";
      ctx.filter = `brightness(${s.b}%) contrast(${s.c}%) saturate(${s.sat}%)`;
      ctx.save();
      ctx.translate(w / 2, h / 2);
      ctx.rotate(s.rot * Math.PI / 180);
      if (s.flip) ctx.scale(-1, 1);
      const dw = r ? h : w, dh = r ? w : h;
      ctx.drawImage(bmp, src.x, src.y, src.w, src.h, -dw / 2, -dh / 2, dw, dh);
      ctx.restore();
      if (s.sharp > 0) sharpen(ctx, w, h, s.sharp / 100);
    }
    function outSize() {
      const src = s.crop || { w: bmp.width, h: bmp.height };
      let w = src.w, h = src.h;
      if (s.rot % 180) [w, h] = [h, w];
      w *= s.scale / 100; h *= s.scale / 100;
      if (s.max && Math.max(w, h) > s.max) { const k = s.max / Math.max(w, h); w *= k; h *= k; }
      return [Math.max(1, Math.round(w)), Math.max(1, Math.round(h))];
    }
    let sizeTimer = null;
    function preview() {
      const [w, h] = outSize();
      const k = Math.min(1, 900 / Math.max(w, h));         // preview at most 900 px: fast while dragging sliders
      render(cv, Math.round(w * k), Math.round(h * k));
      info.textContent = `Original ${bmp.width}×${bmp.height}, ${fmtBytes(blob.size)} → output ${w}×${h}…`;
      clearTimeout(sizeTimer);
      sizeTimer = setTimeout(async () => {
        const out = document.createElement("canvas"); render(out, w, h);
        const b = await toBlob(out, s.fmt, s.q / 100);
        if (!b) { info.textContent = `${extFor(s.fmt).toUpperCase()} isn't supported by this browser; pick another format.`; return; }
        info.textContent = `Original ${bmp.width}×${bmp.height}, ${fmtBytes(blob.size)} → ${w}×${h}, ${fmtBytes(b.size)} ${extFor(s.fmt).toUpperCase()}` +
          (b.size < blob.size ? ` (${Math.round(100 - b.size / blob.size * 100)}% smaller)` : "");
      }, 350);
    }
    d.addEventListener("input", e => {
      const k = e.target.dataset.k; if (!k) return;
      s[k] = e.target.type === "range" || k === "max" ? +e.target.value : e.target.value;
      const out = e.target.closest("label") && e.target.closest("label").querySelector("output");
      if (out) out.textContent = e.target.value + (out.dataset.u || "");
      if (k !== "caption") preview();
    });
    // Crop: drag a rectangle over the preview.
    let start = null;
    cv.addEventListener("pointerdown", e => {
      if (!cropping) return;
      const r = cv.getBoundingClientRect();
      start = { x: e.clientX - r.left, y: e.clientY - r.top, r };
      cv.setPointerCapture(e.pointerId);
    });
    cv.addEventListener("pointermove", e => {
      if (!start) return;
      const x = clamp(e.clientX - start.r.left, 0, start.r.width), y = clamp(e.clientY - start.r.top, 0, start.r.height);
      Object.assign(cropBox.style, { left: `${Math.min(x, start.x) + cv.offsetLeft}px`, top: `${Math.min(y, start.y) + cv.offsetTop}px`,
        width: `${Math.abs(x - start.x)}px`, height: `${Math.abs(y - start.y)}px` });
      cropBox.hidden = false; start.end = { x, y };
    });
    cv.addEventListener("pointerup", () => {
      if (!start || !start.end) { start = null; return; }
      // Map the rectangle from preview space back to source pixels (only when unrotated/unflipped, for simplicity).
      const { r } = start; start = null;
      const base = s.crop || { x: 0, y: 0, w: bmp.width, h: bmp.height };
      if (s.rot % 360 || s.flip) { info.textContent = "Crop before rotating or flipping."; cropBox.hidden = true; return; }
      const kx = base.w / r.width, ky = base.h / r.height;
      cropping = false; cropBox.hidden = true;
      const sel = cropBox.style;
      const left = parseFloat(sel.left) - cv.offsetLeft, top = parseFloat(sel.top) - cv.offsetTop;
      const w = parseFloat(sel.width), h = parseFloat(sel.height);
      if (w < 8 || h < 8) return;
      s.crop = { x: Math.round(base.x + left * kx), y: Math.round(base.y + top * ky), w: Math.round(w * kx), h: Math.round(h * ky) };
      $("[data-a=crop]", d).classList.remove("on");
      preview();
    });

    return new Promise(resolve => {
      const done = v => { d.close(); bmp.close && bmp.close(); resolve(v); };
      d.onclick = async e => {
        if (e.target.closest("[data-x]")) return done(null);
        const a = e.target.closest("[data-a]"); if (!a) return;
        const act = a.dataset.a;
        if (act === "rotl") s.rot = (s.rot + 270) % 360;
        if (act === "rotr") s.rot = (s.rot + 90) % 360;
        if (act === "flip") s.flip = !s.flip;
        if (act === "crop") { cropping = !cropping; a.classList.toggle("on", cropping); info.textContent = cropping ? "Drag over the picture to crop." : ""; return; }
        if (act === "uncrop") s.crop = null;
        if (act === "save") {
          a.disabled = true; a.textContent = "Saving…";
          try {
            const [w, h] = outSize();
            const out = document.createElement("canvas"); render(out, w, h);
            const b = await toBlob(out, s.fmt, s.q / 100);
            const src = await storeFile(`${opts.path}.${extFor(s.fmt)}`, b);
            const item = { type: "image", src, w, h, bytes: b.size };
            if (s.caption) item.caption = s.caption;
            return done(item);
          } catch (err) { info.textContent = err.message; a.disabled = false; a.textContent = "Save photo"; return; }
        }
        preview();
      };
      d.addEventListener("cancel", () => { bmp.close && bmp.close(); resolve(null); }, { once: true });
      d.showModal();
      preview();
    });
  }

  // 3x3 unsharp mask; amount 0..1. Runs once per preview/export, O(pixels).
  function sharpen(ctx, w, h, amount) {
    const img = ctx.getImageData(0, 0, w, h), src = img.data, out = new Uint8ClampedArray(src);
    const a = amount, c = 1 + 4 * a;
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
      const i = (y * w + x) * 4;
      for (let k = 0; k < 3; k++) {
        out[i + k] = c * src[i + k] - a * (src[i + k - 4] + src[i + k + 4] + src[i + k - w * 4] + src[i + k + w * 4]);
      }
    }
    img.data.set(out); ctx.putImageData(img, 0, 0);
  }

  function slider(k, label, min, max, val, unit) {
    return `<label class="field slider">${label} <output data-u="${unit}">${val}${unit}</output>
      <input type="range" data-k="${k}" min="${min}" max="${max}" value="${val}"></label>`;
  }

  // Video editor: trim, speed, filters, and optional re-encode (scale up or down, bitrate, fps).
  async function editVideo(input, opts) {
    const d = editorDialog();
    const blob = input instanceof Blob ? input : await mediaBlob(input);
    const url = URL.createObjectURL(blob);
    const s = { start: +input.start || 0, end: +input.end || 0, rate: +input.rate || 1, b: 100, c: 100, sat: 100,
      height: 0, fps: 30, kbps: 4000, mute: false, caption: input.caption || "", reencode: input instanceof Blob && blob.size > 40 * 1048576 };
    const parseFilter = f => { const m = {}; (f || "").replace(/(\w+)\(([\d.]+)%?\)/g, (_, k, v) => { m[k] = v; }); return m; };
    const pf = parseFilter(input.filter);
    if (pf.brightness) s.b = Math.round(pf.brightness * (pf.brightness > 3 ? 1 : 100));
    if (pf.contrast) s.c = Math.round(pf.contrast * (pf.contrast > 3 ? 1 : 100));
    if (pf.saturate) s.sat = Math.round(pf.saturate * (pf.saturate > 3 ? 1 : 100));
    const vt = videoType();
    d.innerHTML = `<form method="dialog" class="modal-inner ed">
      <header class="modal-head"><h3>Edit video</h3><button type="button" class="icon" data-x aria-label="Close">✕</button></header>
      <div class="ed-body">
        <div class="ed-stage"><video class="ed-video" src="${url}" controls playsinline preload="metadata"></video>
          <div class="trim"><div class="trim-bar"><div class="trim-sel"></div></div>
            <div class="ed-row"><button type="button" data-a="in">Set start here</button><span class="trim-label"></span><button type="button" data-a="out">Set end here</button>
            <button type="button" data-a="clear">Whole clip</button></div></div></div>
        <div class="ed-side">
          <label class="field slider">Speed <output>${s.rate}×</output><input type="range" data-k="rate" min="0.25" max="2" step="0.25" value="${s.rate}"></label>
          ${slider("b", "Brightness", 30, 200, s.b, "%")}${slider("c", "Contrast", 30, 200, s.c, "%")}${slider("sat", "Saturation", 0, 200, s.sat, "%")}
          <label class="field">Caption<input data-k="caption" value="${esc(s.caption)}" maxlength="200"></label>
          <fieldset class="ed-encode"><legend><label><input type="checkbox" data-k="reencode" ${s.reencode ? "checked" : ""} ${vt ? "" : "disabled"}> Re-encode to a new file</label></legend>
            <p class="muted small">Off: the clip is stored as-is and the trim, speed and filters are applied when it plays (instant, no quality loss).
            On: makes a new ${vt.includes("mp4") ? "MP4" : "WebM"} file with the trim, speed and filters baked in, at the size and quality below. It records in real time, so a 30 s clip at 1× takes 30 s.</p>
            <label class="field">Resolution<select data-k="height">${[[0, "Same as source"], [360, "360p (downscale)"], [480, "480p"], [720, "720p"], [1080, "1080p"], [1440, "1440p (upscale)"], [2160, "4K (upscale)"]]
              .map(([v, l]) => `<option value="${v}">${l}</option>`).join("")}</select></label>
            <label class="field">Frame rate<select data-k="fps"><option value="30">30 fps</option><option value="60">60 fps</option><option value="24">24 fps</option></select></label>
            ${slider("kbps", "Bitrate (kbps)", 500, 16000, s.kbps, "")}
            <label class="check"><input type="checkbox" data-k="mute"> Remove sound</label>
          </fieldset>
          <p class="ed-info"></p><progress class="ed-progress" max="1" value="0" hidden></progress>
        </div>
      </div>
      <footer class="modal-foot"><button type="button" class="ghost" data-x>Cancel</button><button type="button" class="primary" data-a="save">Save video</button></footer>
    </form>`;
    const v = $(".ed-video", d), info = $(".ed-info", d), sel = $(".trim-sel", d), label = $(".trim-label", d), bar = $(".trim-bar", d);
    const filter = () => [s.b !== 100 && `brightness(${s.b}%)`, s.c !== 100 && `contrast(${s.c}%)`, s.sat !== 100 && `saturate(${s.sat}%)`].filter(Boolean).join(" ");
    const dur = () => v.duration || 0;
    function sync() {
      const D = dur(), end = s.end || D;
      v.style.filter = filter(); v.playbackRate = s.rate;
      if (D) Object.assign(sel.style, { left: `${s.start / D * 100}%`, width: `${(end - s.start) / D * 100}%` });
      label.textContent = D ? `${fmtTime(s.start)} → ${fmtTime(end)} (${fmtTime((end - s.start) / s.rate)} at ${s.rate}×)` : "";
      const est = s.reencode ? ` · new file ≈ ${fmtBytes(Math.round((s.kbps + (s.mute ? 0 : 128)) * 125 * (end - s.start) / s.rate))}` : "";
      info.textContent = `${v.videoWidth}×${v.videoHeight}, ${fmtBytes(blob.size)}${est}`;
    }
    v.addEventListener("loadedmetadata", sync);
    v.addEventListener("timeupdate", () => { if (s.end && v.currentTime >= s.end) { v.pause(); v.currentTime = s.start; } });
    bar.addEventListener("click", e => { const r = bar.getBoundingClientRect(); v.currentTime = (e.clientX - r.left) / r.width * dur(); });
    d.addEventListener("input", e => {
      const k = e.target.dataset.k; if (!k) return;
      s[k] = e.target.type === "checkbox" ? e.target.checked : k === "caption" ? e.target.value : +e.target.value;
      const out = e.target.closest("label") && e.target.closest("label").querySelector("output");
      if (out) out.textContent = e.target.value + (k === "rate" ? "×" : out.dataset.u || "");
      sync();
    });

    return new Promise(resolve => {
      const done = val => { d.close(); v.pause(); URL.revokeObjectURL(url); resolve(val); };
      d.onclick = async e => {
        if (e.target.closest("[data-x]")) return done(null);
        const a = e.target.closest("[data-a]"); if (!a) return;
        const act = a.dataset.a;
        if (act === "in") { s.start = Math.min(v.currentTime, (s.end || dur()) - 0.1); }
        if (act === "out") { s.end = Math.max(v.currentTime, s.start + 0.1); }
        if (act === "clear") { s.start = 0; s.end = 0; }
        if (act === "save") {
          a.disabled = true; a.textContent = "Saving…";
          try {
            const item = s.reencode ? await reencode() : await keepOriginal();
            if (s.caption) item.caption = s.caption;
            return done(item);
          } catch (err) { info.textContent = err.message; a.disabled = false; a.textContent = "Save video"; return; }
        }
        sync();
      };
      d.addEventListener("cancel", () => { URL.revokeObjectURL(url); resolve(null); }, { once: true });
      d.showModal();
    });

    async function poster(at) {
      v.currentTime = at;
      // Don't hang if the browser skips "seeked" (e.g. it is already at that time).
      await new Promise(r => { v.addEventListener("seeked", r, { once: true }); setTimeout(r, 1500); });
      const k = Math.min(1, 640 / Math.max(v.videoWidth, v.videoHeight));
      const c = document.createElement("canvas");
      c.width = Math.round(v.videoWidth * k); c.height = Math.round(v.videoHeight * k);
      const ctx = c.getContext("2d"); ctx.filter = filter() || "none";
      ctx.drawImage(v, 0, 0, c.width, c.height);
      return toBlob(c, canvasType.webp ? "image/webp" : "image/jpeg", 0.7);
    }
    async function keepOriginal() {
      const isNew = input instanceof Blob;
      const ext = (blob.type.split("/")[1] || "mp4").replace("quicktime", "mov").split(";")[0];
      const stored = isNew ? await storeVideo(opts.path, ext, blob) : { src: input.src, chunks: input.chunks, mime: input.mime, codecs: input.codecs };
      const src = stored.src;
      const pSrc = await storeFile(`${opts.path}.poster.${canvasType.webp ? "webp" : "jpg"}`, await poster(s.start + 0.05));
      const item = { type: "video", src, poster: pSrc, w: v.videoWidth, h: v.videoHeight };
      if (stored.chunks) Object.assign(item, { chunks: stored.chunks, mime: stored.mime }, stored.codecs ? { codecs: stored.codecs } : {});
      if (isNew) item.bytes = blob.size; else if (input.bytes) item.bytes = input.bytes;
      if (s.start) item.start = +s.start.toFixed(2);
      if (s.end) item.end = +s.end.toFixed(2);
      if (s.rate !== 1) item.rate = s.rate;
      if (filter()) item.filter = filter();
      return item;
    }
    // Plays the trimmed range into a canvas at the chosen size and records it with MediaRecorder.
    async function reencode() {
      const prog = $(".ed-progress", d); prog.hidden = false;
      const H = s.height || v.videoHeight, W = Math.round(v.videoWidth * H / v.videoHeight / 2) * 2;
      const c = document.createElement("canvas"); c.width = W; c.height = H;
      const ctx = c.getContext("2d"); ctx.imageSmoothingQuality = "high";
      const stream = c.captureStream(s.fps);
      let ac = null;
      if (!s.mute) {
        try {
          ac = new AudioContext();
          const srcNode = ac.createMediaElementSource(v), dest = ac.createMediaStreamDestination();
          srcNode.connect(dest);
          dest.stream.getAudioTracks().forEach(t => stream.addTrack(t));
        } catch { /* no audio track */ }
      }
      const rec = new MediaRecorder(stream, { mimeType: vt, videoBitsPerSecond: s.kbps * 1000, audioBitsPerSecond: 128000 });
      const chunks = [];
      rec.ondataavailable = e => e.data.size && chunks.push(e.data);
      const end = s.end || dur();
      v.controls = false; v.muted = false; v.currentTime = s.start; v.playbackRate = s.rate;
      // Don't hang if the browser skips "seeked" (e.g. it is already at that time).
      await new Promise(r => { v.addEventListener("seeked", r, { once: true }); setTimeout(r, 1500); });
      const f = filter() || "none";
      let stop;
      const finished = new Promise(r => { stop = r; });
      const draw = () => {
        ctx.filter = f; ctx.drawImage(v, 0, 0, W, H);
        prog.value = (v.currentTime - s.start) / (end - s.start);
        if (v.currentTime >= end || v.ended) return stop();
        v.requestVideoFrameCallback ? v.requestVideoFrameCallback(draw) : requestAnimationFrame(draw);
      };
      // Frame callbacks stop when the clip reaches its very end, so also finish on "ended",
      // on a time check, and if playback stalls for 3 s.
      let lastT = -1, idle = 0;
      const watch = setInterval(() => {
        if (v.ended || v.currentTime >= end - 0.02) return stop();
        idle = v.currentTime === lastT ? idle + 1 : 0; lastT = v.currentTime;
        if (idle >= 12) { v.play().catch(() => {}); if (idle >= 24) stop(); }
      }, 250);
      v.addEventListener("ended", () => stop(), { once: true });
      rec.start(1000);
      const cleanup = () => { if (rec.state === "recording") try { rec.stop(); } catch { /* already stopped */ } stream.getTracks().forEach(t => t.stop()); ac && ac.close(); };
      let ok = false;
      try { await v.play(); draw(); await finished; ok = true; }
      finally { clearInterval(watch); if (!ok) cleanup(); }
      v.pause();
      const recorded = await new Promise(r => { rec.onstop = () => r(new Blob(chunks, { type: vt.split(";")[0] })); rec.stop(); });
      cleanup();
      v.controls = true;
      const stored = await storeVideo(opts.path, extFor(vt), recorded);
      const pSrc = await storeFile(`${opts.path}.poster.${canvasType.webp ? "webp" : "jpg"}`, await poster(s.start + 0.05));
      const codecs = (/codecs=([\w.,]+)/.exec(vt) || [])[1];
      // Recorded WebM streams cleanly through MediaSource, so split ones start playing after the first part.
      if (stored.chunks && codecs) stored.codecs = codecs;
      return { type: "video", ...stored, poster: pSrc, w: W, h: H, bytes: recorded.size };
    }
  }

  // Quick add without the editor: photos become WebP/AVIF capped at 1920 px; videos stored as-is with a poster.
  async function quickAdd(file, path) {
    if (file.type.startsWith("video")) {
      const url = URL.createObjectURL(file);
      try {
      const v = Object.assign(document.createElement("video"), { src: url, muted: true, preload: "auto" });
      await new Promise((r, j) => { v.onloadeddata = r; v.onerror = () => j(new Error(`Can't read ${file.name}`)); });
      v.currentTime = Math.min(1, v.duration / 10);
      await new Promise(r => { v.onseeked = r; });
      const k = Math.min(1, 640 / Math.max(v.videoWidth, v.videoHeight));
      const c = Object.assign(document.createElement("canvas"), { width: Math.round(v.videoWidth * k), height: Math.round(v.videoHeight * k) });
      c.getContext("2d").drawImage(v, 0, 0, c.width, c.height);
      const ext = (file.type.split("/")[1] || "mp4").replace("quicktime", "mov").split(";")[0];
      const stored = await storeVideo(path, ext, file);
      const poster = await storeFile(`${path}.poster.${canvasType.webp ? "webp" : "jpg"}`, await toBlob(c, canvasType.webp ? "image/webp" : "image/jpeg", 0.7));
      const item = { type: "video", ...stored, poster, w: v.videoWidth, h: v.videoHeight, bytes: file.size };
      return item;
      } finally { URL.revokeObjectURL(url); }
    }
    const bmp = await createImageBitmap(file);
    const k = Math.min(1, 1920 / Math.max(bmp.width, bmp.height));
    const c = Object.assign(document.createElement("canvas"), { width: Math.round(bmp.width * k), height: Math.round(bmp.height * k) });
    const ctx = c.getContext("2d"); ctx.imageSmoothingQuality = "high"; ctx.drawImage(bmp, 0, 0, c.width, c.height);
    const type = canvasType.webp ? "image/webp" : "image/jpeg";
    const b = await toBlob(c, type, 0.82);
    const src = await storeFile(`${path}.${extFor(type)}`, b);
    return { type: "image", src, w: c.width, h: c.height, bytes: b.size };
  }

  return { gallery, wire, open, openLightbox, quickAdd, deleteFile, filesOf, parseYouTube, parseVideoLink, setMode, canvasType, videoType, fmtBytes, safeUrl };
})();
