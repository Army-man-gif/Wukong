/* Publishes guide edits and media from the live site (GitHub Pages) straight into the repository.
 *
 * Connect once with a fine-grained GitHub token limited to this one repository ("Contents: read and
 * write"). From then on, every change in the Guides tab (new photos and videos, edits, deletions and
 * data/guides.json itself) is committed to the repo automatically, a few seconds after you stop editing,
 * as one commit. The Pages deploy then puts it live in about a minute.
 *
 * The token stays in this browser only (localStorage if you tick "remember", otherwise this tab's
 * sessionStorage) and is only ever sent to api.github.com.
 *
 * Pending changes are listed in localStorage and the files themselves are in IndexedDB, so closing the
 * tab before a publish finishes loses nothing: it picks up again next time the site opens.
 */
window.WukongGitHub = (() => {
  "use strict";
  const API = "https://api.github.com";
  const TOKEN_KEY = "wukong-gh-token";
  const QUEUE_KEY = "wukong-gh-queue";
  const cfg = window.WUKONG_CONFIG || {};

  // owner/repo: from config.js, else guessed from <owner>.github.io/<repo>/
  const repo = (() => {
    if (cfg.GITHUB_REPO) return cfg.GITHUB_REPO;
    const m = /^([\w-]+)\.github\.io$/i.exec(location.hostname);
    const seg = location.pathname.split("/").filter(Boolean)[0];
    return m && seg ? `${m[1]}/${seg}` : "";
  })();
  const branch = cfg.GITHUB_BRANCH || "main";

  let token = sessionStorage.getItem(TOKEN_KEY) || localStorage.getItem(TOKEN_KEY) || "";
  let queue = (() => { try { return JSON.parse(localStorage.getItem(QUEUE_KEY)) || {}; } catch { return {}; } })();  // path -> "put" | "delete"
  let status = { state: token ? "idle" : "off", text: "" };
  let listeners = [];
  let timer = null, running = null;
  let getFile = async () => null;      // path -> Blob (set by media.js: reads IndexedDB)
  let getText = () => ({});            // extra text files to write each publish, { "data/guides.json": "..." }

  const saveQueue = () => { try { localStorage.setItem(QUEUE_KEY, JSON.stringify(queue)); } catch { /* full */ } };
  const set = (state, text = "") => { status = { state, text }; listeners.forEach(f => f(status)); };
  const connected = () => !!token && !!repo;

  async function gh(path, opt = {}) {
    const r = await fetch(`${API}/repos/${repo}${path}`, {
      ...opt,
      headers: { Accept: "application/vnd.github+json", Authorization: `Bearer ${token}`, "X-GitHub-Api-Version": "2022-11-28",
        ...(opt.body ? { "Content-Type": "application/json" } : {}) },
    });
    const body = r.status === 204 ? {} : await r.json().catch(() => ({}));
    if (!r.ok) {
      const e = new Error(body.message || `GitHub said HTTP ${r.status}`);
      e.status = r.status;
      throw e;
    }
    return body;
  }

  async function connect(newToken, remember) {
    if (!repo) throw new Error("Set GITHUB_REPO in js/config.js (owner/repo).");
    const old = token;
    token = newToken.trim();
    try {
      const info = await gh("");
      if (!info.permissions || !info.permissions.push) throw new Error("This token can read the repo but not write to it. Give it Contents: Read and write.");
    } catch (e) { token = old; throw e; }
    sessionStorage.setItem(TOKEN_KEY, token);
    if (remember) localStorage.setItem(TOKEN_KEY, token); else localStorage.removeItem(TOKEN_KEY);
    set("idle", "Connected");
    if (Object.keys(queue).length) schedule(500);
  }
  function disconnect() {
    token = "";
    sessionStorage.removeItem(TOKEN_KEY); localStorage.removeItem(TOKEN_KEY);
    set("off");
  }

  // Queue a file to add/replace ("put") or remove ("delete"). Paths are repo paths, e.g. media/bosses/x/a.webp
  function stage(path, op) {
    queue[path] = op;
    saveQueue();
    if (connected()) schedule();
  }
  function schedule(ms = 4000) {
    clearTimeout(timer);
    timer = setTimeout(publish, ms);       // waits for a pause in editing, then publishes everything in one commit
    set("pending", `${Object.keys(queue).length || "Unsaved"} change(s) waiting`);
  }

  const toBase64 = blob => new Promise((res, rej) => {
    const fr = new FileReader();
    fr.onload = () => res(String(fr.result).split(",")[1] || "");
    fr.onerror = () => rej(fr.error);
    fr.readAsDataURL(blob);
  });

  async function publish() {
    if (!connected()) return;
    if (running) { schedule(1500); return running; }
    const ops = { ...queue };
    const texts = getText();
    if (!Object.keys(ops).length && !Object.keys(texts).length) return set("idle", "Up to date");
    running = (async () => {
      try {
        set("busy", "Uploading…");
        // 1. one blob per new or changed file
        const tree = [];
        const puts = Object.entries(ops).filter(([, op]) => op === "put");
        let i = 0;
        for (const [path] of puts) {
          i++;
          const blob = await getFile(path);
          if (!blob) continue;                        // removed again before it was published
          set("busy", `Uploading ${i} of ${puts.length}…`);
          const b = await gh("/git/blobs", { method: "POST", body: JSON.stringify({ content: await toBase64(blob), encoding: "base64" }) });
          tree.push({ path, mode: "100644", type: "blob", sha: b.sha });
        }
        for (const [path, text] of Object.entries(texts)) tree.push({ path, mode: "100644", type: "blob", content: text });
        // 2. commit on top of the branch; retry once if someone else pushed meanwhile
        for (let attempt = 0; attempt < 3; attempt++) {
          const ref = await gh(`/git/ref/heads/${branch}`);
          const head = await gh(`/git/commits/${ref.object.sha}`);
          // Deletions only for files that exist on the branch (deleting a missing path fails the whole tree).
          const dels = [];
          for (const [path, op] of Object.entries(ops)) {
            if (op !== "delete") continue;
            try { await gh(`/contents/${path.split("/").map(encodeURIComponent).join("/")}?ref=${ref.object.sha}`, { method: "HEAD" }); dels.push({ path, mode: "100644", type: "blob", sha: null }); }
            catch { /* not on the branch: nothing to delete */ }
          }
          const t = await gh("/git/trees", { method: "POST", body: JSON.stringify({ base_tree: head.tree.sha, tree: [...tree, ...dels] }) });
          if (t.sha === head.tree.sha) { set("idle", "Up to date"); break; }
          const n = Object.keys(ops).length;
          const c = await gh("/git/commits", { method: "POST", body: JSON.stringify({
            message: `Update guides from the site${n ? ` (${n} media change${n > 1 ? "s" : ""})` : ""}`, tree: t.sha, parents: [ref.object.sha] }) });
          try {
            await gh(`/git/refs/heads/${branch}`, { method: "PATCH", body: JSON.stringify({ sha: c.sha }) });
            set("done", "Published. Live in about a minute.");
            break;
          } catch (e) {
            if (e.status !== 422 || attempt === 2) throw e;      // 422: branch moved on, rebuild on the new head
          }
        }
        for (const p of Object.keys(ops)) if (queue[p] === ops[p]) delete queue[p];
        saveQueue();
        listeners.forEach(f => f(status, { published: true }));
      } catch (e) {
        if (e.status === 401) { disconnect(); set("error", "GitHub rejected the token (expired or revoked). Connect again."); }
        else set("error", `Publishing failed: ${e.message}. Will retry.`);
        if (e.status !== 401) { clearTimeout(timer); timer = setTimeout(publish, 30000); }
      } finally { running = null; }
    })();
    return running;
  }

  function onStatus(f) { listeners.push(f); f(status); }
  function hooks(h) { if (h.getFile) getFile = h.getFile; if (h.getText) getText = h.getText; }
  const pending = () => Object.keys(queue).length;

  return { connect, disconnect, connected, stage, schedule, publish, onStatus, hooks, pending,
    get repo() { return repo; }, get branch() { return branch; }, get status() { return status; } };
})();
