"""Builds reports/PERFORMANCE.md: storage use, page weight, load times, complexity and charts.

Run by .github/workflows/perf-report.yml (weekly and after pushes to main), which commits the result.
Run it yourself with:  python tools/perf_report.py          (sizes only)
                       python tools/perf_report.py --measure (also real load times; needs Node + Playwright)

Writes:
  reports/PERFORMANCE.md      the report
  reports/perf-history.csv    one row per run, for the trend charts
  reports/charts/*.svg        charts (plain SVG, no libraries)
"""
import csv
import datetime as dt
import gzip
import json
import os
import re
import subprocess
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "reports")
CHARTS = os.path.join(OUT, "charts")
HISTORY = os.path.join(OUT, "perf-history.csv")
TEXT_EXT = {".html", ".css", ".js", ".mjs", ".json", ".md", ".svg", ".py", ".yml", ".sql", ".txt"}
IMG_EXT = {".webp", ".avif", ".png", ".jpg", ".jpeg", ".gif"}
VID_EXT = {".webm", ".mp4", ".mov"}
SKIP_DIRS = {".git", "node_modules", "reports", "__pycache__", "_site"}
# Network profiles for the estimated download times: (name, megabits per second, round trip ms)
NETS = [("Slow 3G", 0.4, 400), ("Fast 3G", 1.6, 150), ("4G", 9, 60), ("Broadband", 50, 20)]
COLORS = ["#d6a84a", "#5f8fbf", "#7fb069", "#c96b5b", "#9b7fc9", "#4fb3a9", "#a39782", "#e0c37a"]


def human(n):
    n = float(n)
    for unit in ("B", "KB", "MB", "GB"):
        if n < 1024 or unit == "GB":
            return f"{n:.0f} {unit}" if unit == "B" else f"{n:.1f} {unit}"
        n /= 1024


def gz(path):
    with open(path, "rb") as f:
        return len(gzip.compress(f.read(), 9))


def walk():
    for d, dirs, files in os.walk(ROOT):
        dirs[:] = [x for x in dirs if x not in SKIP_DIRS]
        for f in files:
            p = os.path.join(d, f)
            yield os.path.relpath(p, ROOT).replace(os.sep, "/"), os.path.getsize(p)


def category(rel):
    ext = os.path.splitext(rel)[1].lower()
    if rel.startswith("media/"):
        return "Your videos" if ext in VID_EXT else "Your photos" if ext in IMG_EXT else "Other"
    if rel.startswith("images/items/"):
        return "Item images"
    if rel.startswith("images/"):
        return "Your item images"
    if rel.startswith("data/"):
        return "Data"
    if rel.startswith(("js/", "css/")) or rel == "index.html":
        return "App code"
    if rel.startswith("tools/") or rel.startswith(".github/") or rel.startswith("supabase/"):
        return "Tools & CI"
    return "Docs & other"


def initial_load():
    """Files the browser downloads before the first screen: index.html, its CSS and scripts, and the JSON it fetches."""
    html = open(os.path.join(ROOT, "index.html"), encoding="utf-8").read()
    refs = re.findall(r'(?:href|src)="([^"?#]+\.(?:css|js))', html)
    files = ["index.html"] + refs + ["data/loadouts.json", "data/guides.json"]
    rows = []
    for rel in files:
        p = os.path.join(ROOT, rel)
        if os.path.exists(p):
            rows.append((rel, os.path.getsize(p), gz(p)))
    return rows


def counts():
    c = {}
    try:
        d = json.load(open(os.path.join(ROOT, "data", "loadouts.json"), encoding="utf-8-sig"))
        c["Loadouts"] = len(d.get("loadouts", []))
    except Exception:
        pass
    try:
        cat = open(os.path.join(ROOT, "data", "catalog.js"), encoding="utf-8").read()
        c["Catalog items"] = len(re.findall(r'"name"\s*:', cat))
    except Exception:
        pass
    try:
        g = json.load(open(os.path.join(ROOT, "data", "guides.json"), encoding="utf-8"))
        for k in ("bosses", "locations", "lore", "builds", "chapters"):
            c[f"Guide {k}"] = len(g.get(k, []))
        media = [m for k in ("bosses", "locations", "lore", "builds", "chapters") for e in g.get(k, []) for m in e.get("media", [])]
        c["Guide media items"] = len(media)
        c["Videos without a poster"] = sum(1 for m in media if m.get("type") == "video" and not m.get("poster"))
    except Exception:
        pass
    return c


def measure():
    try:
        r = subprocess.run(["node", os.path.join(ROOT, "tools", "perf_measure.mjs"), "5"], capture_output=True, text=True, timeout=300, cwd=ROOT)
        if r.returncode == 0 and r.stdout.strip():
            return json.loads(r.stdout)
        print("measure failed:", r.stderr[-2000:], file=sys.stderr)
    except Exception as e:
        print("measure skipped:", e, file=sys.stderr)
    return None


# ---------- charts (hand-written SVG) ----------
def svg_wrap(w, h, body, title):
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {w} {h}" width="{w}" height="{h}" font-family="Segoe UI, sans-serif" font-size="12">'
            f'<rect width="100%" height="100%" fill="#16130f"/><text x="16" y="24" fill="#f1d08a" font-size="15" font-weight="600">{title}</text>{body}</svg>')


def esc(s):
    return str(s).replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")


def bar_chart(items, title, fmt=human, w=720):
    """items: [(label, value)] -> horizontal bar chart."""
    items = [i for i in items if i[1] > 0]
    h = 50 + 28 * max(1, len(items))
    mx = max([v for _, v in items] or [1])
    body = ""
    for i, (label, v) in enumerate(items):
        y = 40 + i * 28
        bw = max(2, (w - 330) * v / mx)
        body += (f'<text x="16" y="{y + 15}" fill="#ece3d3">{esc(label)}</text>'
                 f'<rect x="190" y="{y + 3}" width="{bw:.1f}" height="16" rx="3" fill="{COLORS[i % len(COLORS)]}"/>'
                 f'<text x="{196 + bw:.1f}" y="{y + 15}" fill="#a39782">{esc(fmt(v))}</text>')
    return svg_wrap(w, h, body, title)


def line_chart(series, labels, title, fmt=human, w=720, h=260):
    """series: [(name, [values])] sharing x labels -> line chart."""
    vals = [v for _, s in series for v in s if v is not None]
    if not vals or len(labels) < 1:
        return svg_wrap(w, 80, '<text x="16" y="55" fill="#a39782">Not enough history yet.</text>', title)
    mx, left, top, bottom = max(vals) * 1.1 or 1, 70, 40, h - 40
    pw = w - left - 20
    step = pw / max(1, len(labels) - 1)
    body = ""
    for k in range(5):
        yv = mx * k / 4
        y = bottom - (bottom - top) * k / 4
        body += f'<line x1="{left}" x2="{w - 20}" y1="{y:.1f}" y2="{y:.1f}" stroke="#3a3127"/><text x="{left - 6}" y="{y + 4:.1f}" fill="#a39782" text-anchor="end">{esc(fmt(yv))}</text>'
    for i, lab in enumerate(labels):
        if len(labels) <= 12 or i % max(1, len(labels) // 8) == 0:
            body += f'<text x="{left + i * step:.1f}" y="{h - 18}" fill="#a39782" text-anchor="middle">{esc(lab)}</text>'
    for si, (name, s) in enumerate(series):
        pts = [(left + i * step, bottom - (bottom - top) * v / mx) for i, v in enumerate(s) if v is not None]
        col = COLORS[si % len(COLORS)]
        if len(pts) > 1:
            body += f'<polyline fill="none" stroke="{col}" stroke-width="2" points="{" ".join(f"{x:.1f},{y:.1f}" for x, y in pts)}"/>'
        body += "".join(f'<circle cx="{x:.1f}" cy="{y:.1f}" r="3" fill="{col}"/>' for x, y in pts)
        body += f'<rect x="{w - 190}" y="{12 + si * 16}" width="10" height="10" fill="{col}"/><text x="{w - 175}" y="{21 + si * 16}" fill="#ece3d3">{esc(name)}</text>'
    return svg_wrap(w, h, body, title)


def write(path, text):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w", encoding="utf-8", newline="\n") as f:
        f.write(text)


COMPLEXITY = """| Operation | Time | Space | How |
|---|---|---|---|
| Find a guide entry by id | O(1) | O(n) index | `Map` per list in `js/guides-store.js`, rebuilt only when data changes |
| Search guides | O(n · w) per search, after typing stops | O(n) cached text | Each entry's searchable text is built once and cached (`WeakMap`); input debounced 120 ms |
| Filter by chapter / type | O(n) | O(1) | Single pass with the search |
| Render a list of cards | O(n) DOM nodes, but off-screen cards skip layout and paint | O(n) | CSS `content-visibility: auto` |
| Gallery with k photos/videos | O(k) markup, O(1) network until viewed | O(k) | `loading="lazy"` images, `preload="none"` videos with a WebP poster, YouTube as a thumbnail until clicked |
| Swipe / next / previous | O(1) | O(1) | Native scroll-snap; dots update once per animation frame |
| All gallery and editor events | O(1) listeners per page | O(1) | One delegated listener on `#main` instead of one per item |
| Save guides | O(n) serialise, at most once per 400 ms of edits | O(n) | Edits coalesced into one write |
| Photo upload (quick) | O(pixels) | O(pixels) | Downscale to 1920 px + WebP encode (usually 5–20× smaller than PNG screenshots) |
| Photo editor preview | O(preview pixels ≤ 900²) per slider move | same | Full-size render only when computing the final size and on save |
| Sharpen (upscale) | O(pixels) | O(pixels) | 3×3 unsharp mask, single pass |
| Video trim / speed / colour | O(1) | O(1) | Stored as settings and applied on playback; no re-encode |
| Video re-encode | O(duration ÷ speed), real time | streamed chunks | `MediaRecorder` on a canvas at the chosen resolution and bitrate |
| Loadout picker search | O(n) per search | O(n) | Debounced 90 ms |
| Item image / wiki link lookup | O(1) per thumbnail | O(items) index | `Map` by name per slot type and by id / name for custom items in `js/app.js` (was a linear scan per thumbnail) |
| Load loadouts.json | O(slots) | O(slots) | Custom items looked up through a `Map` while parsing (was O(slots × custom items)) |
| Save loadouts (typing) | O(n) serialise, at most once per 250 ms pause | O(n) | View settings and build data written together in one coalesced flush; flushed on tab hide/close |
| Save guides (browser) | O(n) | O(n), stored compact | The published copy is normalised once, not re-parsed on every save |
| Local server save | O(n) write, atomic | O(n) | Version check and write under one lock; static files revalidate (304) instead of re-downloading |
"""


def main():
    os.makedirs(CHARTS, exist_ok=True)
    now = dt.datetime.now(dt.timezone.utc)
    commit = os.environ.get("GITHUB_SHA", "")[:8]
    if not commit:
        try:
            commit = subprocess.run(["git", "rev-parse", "--short", "HEAD"], capture_output=True, text=True, cwd=ROOT).stdout.strip()
        except Exception:
            commit = ""

    files = list(walk())
    by_cat, by_ext = {}, {}
    for rel, size in files:
        c = category(rel)
        by_cat[c] = by_cat.get(c, 0) + size
        ext = os.path.splitext(rel)[1].lower() or "(none)"
        if rel.startswith(("media/", "images/")):
            n, s = by_ext.get(ext, (0, 0))
            by_ext[ext] = (n + 1, s + size)
    total = sum(s for _, s in files)
    media_files = [(r, s) for r, s in files if r.startswith("media/") and os.path.splitext(r)[1].lower() in IMG_EXT | VID_EXT]
    big = sorted(media_files + [(r, s) for r, s in files if r.startswith("images/")], key=lambda x: -x[1])[:10]
    convertible = [(r, s) for r, s in media_files if os.path.splitext(r)[1].lower() in {".png", ".jpg", ".jpeg", ".gif"}]
    over50 = [(r, s) for r, s in files if s > 50 * 1024 * 1024]

    init = initial_load()
    init_raw, init_gz = sum(r for _, r, _ in init), sum(g for _, _, g in init)
    est = [(name, (init_gz * 8 / (mbps * 1e6)) * 1000 + rtt * 3) for name, mbps, rtt in NETS]   # ~3 round trips: HTML, then CSS/JS, then JSON
    item_imgs = [s for r, s in files if r.startswith("images/items/")]
    c = counts()
    m = measure() if "--measure" in sys.argv else None
    med = (m or {}).get("median", {})

    # history
    fields = ["date", "commit", "total_bytes", "initial_raw", "initial_gzip", "media_bytes", "media_files", "item_images_bytes",
              "dcl_ms", "load_ms", "guides_ms", "search_ms"]
    rows = []
    if os.path.exists(HISTORY):
        with open(HISTORY, encoding="utf-8") as f:
            rows = list(csv.DictReader(f))
    rows.append({"date": now.strftime("%Y-%m-%d %H:%M"), "commit": commit, "total_bytes": total, "initial_raw": init_raw, "initial_gzip": init_gz,
                 "media_bytes": sum(s for _, s in media_files), "media_files": len(media_files), "item_images_bytes": sum(item_imgs),
                 "dcl_ms": round(med["dcl"]) if med.get("dcl") else "", "load_ms": round(med["load"]) if med.get("load") else "",
                 "guides_ms": med.get("guides", ""), "search_ms": med.get("search", "")})
    rows = rows[-200:]
    with open(HISTORY, "w", encoding="utf-8", newline="") as f:
        w = csv.DictWriter(f, fieldnames=fields, lineterminator="\n")
        w.writeheader()
        w.writerows({k: r.get(k, "") for k in fields} for r in rows)

    num = lambda v: float(v) if v not in ("", None) else None
    labels = [r["date"][5:10] for r in rows]
    write(os.path.join(CHARTS, "storage-by-category.svg"), bar_chart(sorted(by_cat.items(), key=lambda x: -x[1]), "Repository storage by category"))
    write(os.path.join(CHARTS, "media-formats.svg"), bar_chart(sorted(((f"{e} ({n} files)", s) for e, (n, s) in by_ext.items()), key=lambda x: -x[1]), "Images and media by format"))
    write(os.path.join(CHARTS, "initial-load.svg"), bar_chart(sorted(((r, g) for r, _, g in init), key=lambda x: -x[1]), "First-load files (gzip size)"))
    write(os.path.join(CHARTS, "load-time-estimate.svg"), bar_chart(est, "Estimated first-load time by network", fmt=lambda v: f"{v / 1000:.2f} s"))
    write(os.path.join(CHARTS, "size-trend.svg"), line_chart([("First load (gzip)", [num(r["initial_gzip"]) for r in rows]),
                                                             ("Your media", [num(r["media_bytes"]) for r in rows])], labels, "Size over time"))
    write(os.path.join(CHARTS, "time-trend.svg"), line_chart([("DOMContentLoaded", [num(r.get("dcl_ms")) for r in rows]),
                                                             ("Guides tab render", [num(r.get("guides_ms")) for r in rows]),
                                                             ("Search", [num(r.get("search_ms")) for r in rows])],
                                                            labels, "Measured times (median of 5, ms)", fmt=lambda v: f"{v:.0f} ms"))

    md = [f"# Performance report\n",
          f"Generated {now.strftime('%Y-%m-%d %H:%M UTC')}{f' at commit `{commit}`' if commit else ''} by `tools/perf_report.py`. "
          "Updated automatically by the **Performance report** workflow (weekly and after each push to main).\n",
          "## Summary\n",
          "| | |", "|---|---|",
          f"| Repository size (without .git) | {human(total)} in {len(files)} files |",
          f"| First page load | {human(init_raw)} raw, **{human(init_gz)} gzipped** ({len(init)} files) |",
          f"| Item images | {len(item_imgs)} files, {human(sum(item_imgs))} (avg {human(sum(item_imgs) / max(1, len(item_imgs)))}) |",
          f"| Your photos and videos | {len(media_files)} files, {human(sum(s for _, s in media_files))} |",
          *[f"| {k} | {v} |" for k, v in c.items()],
          ""]
    if med:
        md += ["## Measured in headless Chromium (median of 5 runs, local server)\n", "| Metric | Value |", "|---|---|",
               f"| DOMContentLoaded | {med.get('dcl', 0):.0f} ms |", f"| Load event | {med.get('load', 0):.0f} ms |",
               f"| First view rendered | {med.get('firstView', 0)} ms |", f"| Open Guides tab | {med.get('guides', 0)} ms |",
               f"| Switch Guides sub-tab | {med.get('tabSwitch', 0)} ms |", f"| Search (after debounce) | {med.get('search', 0)} ms |",
               f"| Requests | {med.get('requests', 0)} |", *( [f"| JS heap used | {human(med['heap'])} |"] if med.get("heap") else [] ), "",
               "![Measured times](charts/time-trend.svg)\n"]
    else:
        md += ["_Real load times weren't measured this run (needs Node and Playwright: `python tools/perf_report.py --measure`)._\n"]
    md += ["## Load size and estimated time\n",
           "Estimates: gzip size over the network's bandwidth plus about three round trips. Images and videos aren't included: they load lazily, as you scroll to them or press play.\n",
           "| Network | Estimated first load |", "|---|---|", *[f"| {n} | {t / 1000:.2f} s |" for n, t in est], "",
           "![Estimated load time](charts/load-time-estimate.svg)\n", "![First-load files](charts/initial-load.svg)\n", "![Size over time](charts/size-trend.svg)\n",
           "## Storage\n", "![Storage by category](charts/storage-by-category.svg)\n", "![Formats](charts/media-formats.svg)\n",
           "| Category | Size |", "|---|---|", *[f"| {k} | {human(v)} |" for k, v in sorted(by_cat.items(), key=lambda x: -x[1])], "",
           "### Largest images and media\n", "| File | Size |", "|---|---|", *[f"| `{r}` | {human(s)} |" for r, s in big], ""]
    md += ["### Suggestions\n"]
    sugg = []
    if convertible:
        sugg.append(f"- {len(convertible)} photo(s) in media/ are PNG/JPEG/GIF ({human(sum(s for _, s in convertible))}). Open them in the Guides editor and save as WebP to shrink them.")
    if over50:
        sugg.append(f"- {len(over50)} file(s) are over 50 MB, which GitHub warns about (it refuses 100 MB): " + ", ".join(f"`{r}`" for r, _ in over50) + ". Re-encode smaller or use a YouTube link.")
    if total > 800 * 1024 * 1024:
        sugg.append(f"- The repository is {human(total)}. GitHub Pages sites are limited to 1 GB, so move long videos to YouTube (or another host) and paste the link; it still plays on the page.")
    split = [r for r, _ in media_files if ".part0" in r]
    if split:
        sugg.append(f"- {len(split)} video part file(s): big uploads are split into 45 MB parts so GitHub accepts them; the player joins them back up.")
    if c.get("Videos without a poster"):
        sugg.append(f"- {c['Videos without a poster']} video(s) have no poster frame, so the browser may download part of the video to show a preview. Open and save them in the editor to add one.")
    md += sugg or ["- Nothing to fix: all photos are in modern formats and nothing is near GitHub's size limits.\n"]
    md += ["", "## Time and space complexity\n", COMPLEXITY,
           "n = entries in a list, w = words in the search, k = photos/videos in one gallery.\n",
           "## History\n", "| Date | Commit | First load (gzip) | Media | DCL |", "|---|---|---|---|---|",
           *[f"| {r['date']} | {r['commit']} | {human(r['initial_gzip'])} | {human(r['media_bytes'] or 0)} | {r.get('dcl_ms') or '—'}{' ms' if r.get('dcl_ms') else ''} |" for r in rows[-15:][::-1]], ""]
    write(os.path.join(OUT, "PERFORMANCE.md"), "\n".join(md))
    print(f"Wrote reports/PERFORMANCE.md (first load {human(init_gz)} gzipped, {len(media_files)} media files)")


if __name__ == "__main__":
    main()
