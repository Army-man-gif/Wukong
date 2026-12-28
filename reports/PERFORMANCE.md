# Performance report

Generated 2026-12-28 15:26 UTC at commit `dd0d81e0` by `tools/perf_report.py`. Updated automatically by the **Performance report** workflow (weekly and after each push to main).

## Summary

| | |
|---|---|
| Repository size (without .git) | 4.4 MB in 504 files |
| First page load | 553.8 KB raw, **142.9 KB gzipped** (25 files) |
| Item images | 361 files, 2.5 MB (avg 7.2 KB) |
| Your photos and videos | 0 files, 0 B |
| Loadouts | 14 |
| Catalog items | 360 |
| Guide bosses | 94 |
| Guide locations | 0 |
| Guide lore | 8 |
| Guide builds | 4 |
| Guide chapters | 6 |
| Guide media items | 0 |
| Videos without a poster | 0 |

## Measured in headless Chromium (median of 5 runs, local server)

| Metric | Value |
|---|---|
| DOMContentLoaded | 51 ms |
| Load event | 51 ms |
| First view rendered | 164 ms |
| Open Guides tab | 55 ms |
| Switch Guides sub-tab | 61 ms |
| Search (after debounce) | 17 ms |
| Requests | 102 |
| JS heap used | 9.5 MB |

![Measured times](charts/time-trend.svg)

## Load size and estimated time

Estimates: gzip size over the network's bandwidth plus about three round trips. Images and videos aren't included: they load lazily, as you scroll to them or press play.

| Network | Estimated first load |
|---|---|
| Slow 3G | 4.13 s |
| Fast 3G | 1.18 s |
| 4G | 0.31 s |
| Broadband | 0.08 s |

![Estimated load time](charts/load-time-estimate.svg)

![First-load files](charts/initial-load.svg)

![Size over time](charts/size-trend.svg)

## Storage

![Storage by category](charts/storage-by-category.svg)

![Formats](charts/media-formats.svg)

| Category | Size |
|---|---|
| Item images | 2.5 MB |
| Your item images | 1.2 MB |
| App code | 344.5 KB |
| Data | 218.3 KB |
| Tools & CI | 87.3 KB |
| Docs & other | 31.9 KB |
| Other | 1.4 KB |

### Largest images and media

| File | Size |
|---|---|
| `images/items/sources.json` | 67.8 KB |
| `images/bosses/venom-daoist.webp` | 32.8 KB |
| `images/bosses/hundred-eyed-daoist-master.webp` | 30.4 KB |
| `images/bosses/non-able.webp` | 28.5 KB |
| `images/bosses/cyan-loong.webp` | 25.2 KB |
| `images/bosses/earth-wolf.webp` | 25.2 KB |
| `images/bosses/shigandang.webp` | 22.9 KB |
| `images/bosses/daoist-mi.webp` | 22.2 KB |
| `images/bosses/yellow-robed-squire.webp` | 21.8 KB |
| `images/bosses/erlang.webp` | 21.4 KB |

### Suggestions

- Nothing to fix: all photos are in modern formats and nothing is near GitHub's size limits.


## Time and space complexity

| Operation | Time | Space | How |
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

n = entries in a list, w = words in the search, k = photos/videos in one gallery.

## History

| Date | Commit | First load (gzip) | Media | DCL |
|---|---|---|---|---|
| 2026-12-28 15:26 | dd0d81e0 | 142.9 KB | 0 B | 51 ms |
| 2026-12-21 13:58 | 6f9b38fe | 142.9 KB | 0 B | 52 ms |
| 2026-12-20 16:09 | ff67ebdb | 142.9 KB | 0 B | 63 ms |
| 2026-12-20 15:57 | 06a374f8 | 142.0 KB | 0 B | 52 ms |
| 2026-12-20 15:51 | 6fb528a8 | 141.8 KB | 0 B | 47 ms |
| 2026-12-20 15:36 | 7f358609 | 140.6 KB | 0 B | 49 ms |
| 2026-12-20 15:31 | 29a24ca0 | 138.4 KB | 0 B | 65 ms |
| 2026-12-20 13:41 | e3a7a874 | 124.8 KB | 0 B | 55 ms |
| 2026-12-20 12:13 | 1907ba14 | 123.6 KB | 0 B | 39 ms |
| 2026-12-20 11:42 | 932e8bff | 121.6 KB | 0 B | 44 ms |
| 2026-12-19 16:14 | b1bdd910 | 118.2 KB | 0 B | 53 ms |
| 2026-12-19 16:04 | fc9c3ca5 | 114.9 KB | 0 B | 40 ms |
| 2026-12-19 15:55 | e67f32b1 | 114.7 KB | 0 B | 44 ms |
| 2026-12-19 15:47 | 2ec88bc2 | 107.3 KB | 0 B | 54 ms |
| 2026-12-19 15:42 | 4da1a94 | 107.3 KB | 0 B | 42 ms |
