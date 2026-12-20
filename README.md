# Wukong Loadout Presetter

A loadout manager for **Black Myth: Wukong**. Build, save and switch between gear presets: staff, armor, gourd, drink and soaks, curios, vessel, spirit, transformation, spells and relics.

Item names and images come from the [Black Myth: Wukong Fandom wiki](https://blackmythwukong.fandom.com/). You can also upload your own images or add custom items.

## Run it locally

Double-click **`start.bat`**.

- With Python installed, it serves the app at http://localhost:8642/ and opens your browser. Keep the window open while you use it.
- Without Python, it opens `index.html` directly. Everything still works.

No install, build step or account needed. Item images load from the wiki, so they need an internet connection; everything else works offline.

## Your loadouts live in `data/loadouts.json`

That file is the single source of truth. You can edit it in a text editor, have Claude add builds to it, or change things in the app; it's all the same data. With `start.bat` running, app changes save straight to the file and file edits appear in the app within 2 seconds. The format is in **[data/LOADOUTS.md](data/LOADOUTS.md)**.

On GitHub Pages the site reads the file but can't write to it: changes made on the site stay in that browser until you use **Data → Download loadouts.json**, replace the file and push.

The badge at the top right tells you which it is: “● Saving to data/loadouts.json” or “Saved in this browser”.

## Put it online

See **[DEPLOY.md](DEPLOY.md)**. In short: Settings → Pages → Source = **GitHub Actions**, then every push to `main` goes live at https://army-man-gif.github.io/Wukong/.

## Features

- **Loadouts**: create, rename, duplicate, delete, clear, colour-code, tag and add notes.
- **Switch**: click a loadout to open it; **Equip** marks the one you're running (★). Keys `1`–`9` open a loadout, `Shift`+`1`–`9` or double-click equips it, `N` makes a new one.
- **Move**: drag loadouts in the sidebar, use the ▲▼ buttons, or `Alt`+`↑`/`↓`.
- **Views**: **Editor** (all slots), **Grid** (cards), **List** (table), **Compare** (any number of loadouts or variants side by side: gear stat totals per phase with the best in green and worst in red, plus the slots that differ).
- **Images**: every item has its picture stored in `images/items/`, taken from the wiki. Hover an item in the picker and click 🖼 to use your own picture, ↺ to go back to the stored one.
- **Custom items**: “+ Custom item” in the picker adds anything the wiki doesn't list, with an optional image.
- **Copy & paste phases**: in the Editor, **⧉ Copy phase** copies the phase you're on (gear, steps, notes, relic talents). **✂ Copy some slots** lets you pick just the slots you want (click slots, or a group title like *Curios* for the whole group). **📋 Paste** puts a clip into the current phase (overwrite those slots, or only fill empty ones), adds it as a new phase, or makes a new build from it. Clips are kept in this browser; **Copy as text** / **Paste from text** moves them to another browser or person.
- **Synergy suggestions**: the **Synergies** panel beside each phase shows sets and combos you've partly equipped with one-click **+** to add what's missing, items your own builds often pair with what's equipped, and, for an empty phase, cores to start a new build from. The known synergies live in `data/synergies.js` (armor sets, items whose in-game text names another item, and combos from your build notes); add your own there.
- **Backup**: the **Data** menu in the top bar downloads everything as `loadouts.json`, imports it back (replace or merge), and on the live site resets to the published builds.

Data is saved in your browser's local storage. Uploaded images are shrunk to 256 px to keep that small.

## Guides

The **Guides** tab holds everything that isn't a loadout. Open it directly with `#guides` at the end of the URL.

- **Bosses**: how to find each arena, your strats step by step, phases, rewards, recommended loadouts (one click opens them) and lore.
- **Locations**: shrines, items, curios, secret areas, NPC quests and farming spots, with the route and what you get.
- **Lore**: Daoism (Taoism), Sun Wukong's story from Journey to the West, and how the game uses them. Bosses and chapters carry their own lore too.
- **Builds & gameplay**: gauntlet, one-shot, training and farming guides linked to your loadouts, with gameplay clips.
- **Chapters**: each chapter's story, bosses and locations.
- **Media**: every photo and video in one swipeable library.

Everything is in **`data/guides.json`** (format in [data/GUIDES.md](data/GUIDES.md)); your screenshots and clips go in **`media/`**. Click **Edit** on any entry to change it. Drop files on the editor, paste a screenshot with Ctrl+V, or paste a YouTube link.

**Photos and videos.** Galleries swipe on touch, trackpad, mouse drag or arrow keys, and open fullscreen with zoom. Photos can be cropped, rotated, flipped, colour-adjusted, sharpened, scaled down or up (10–400 %) and saved as WebP, AVIF, JPEG or PNG at the quality you pick, with the resulting size shown before you save. Videos can be trimmed, sped up or slowed, and colour-adjusted without re-encoding (the settings are applied on playback), or re-encoded to a new file at 360p to 4K, 24–60 fps and the bitrate you choose. Videos over 45 MB are stored as parts so GitHub accepts them, and play on the page as one video. Links from YouTube, Vimeo, Streamable, Google Drive, Dropbox or a direct video file play in an embedded player. Nothing heavy loads until you look at it: pictures load lazily, videos show a small poster until played, and YouTube stays a thumbnail until clicked.

**Saving.** With `start.bat` running, guide edits save to `data/guides.json` and uploads to `media/`. On the live site, click **Connect GitHub to publish** once (it walks you through making a token limited to this repo with *Contents: Read and write*). After that, everything you do in Guides is committed to the repo automatically a few seconds after you stop editing, in one commit, and the site redeploys within about a minute: new photos and videos, edits, and deletions. The token stays in your browser and is only sent to GitHub. Without connecting, edits stay in your browser until you **Download guides.json**, and uploads are downloaded for you to put in `media/`.

**Clean-up.** Photos and videos you remove, replace with an edited version, or that belonged to a deleted entry are deleted too: from `media/` on your PC, or from the repo with the next publish.

## Performance report

**[reports/PERFORMANCE.md](reports/PERFORMANCE.md)** is rebuilt by the *Performance report* workflow every Monday, after every push to `main` and on demand. It covers storage by category and format, first-load size and estimated time on different networks, load and render times measured in headless Chromium, the time and space complexity of each operation, suggestions, and trend charts. Run it locally with `python tools/perf_report.py` (add `--measure` for real timings if you have Node and Playwright).

## Files

| Path | What |
|---|---|
| `index.html`, `css/`, `js/app.js` | The app (plain HTML/CSS/JS, no dependencies) |
| `data/loadouts.json` | **Your loadouts.** Format in `data/LOADOUTS.md` |
| `js/store.js` | Data layer: every read/write of loadouts.json goes through it |
| `tools/server.py` | Local server `start.bat` runs; saves app changes to loadouts.json |
| `images/` | Your own item pictures, referenced from loadouts.json |
| `data/catalog.js` | Item list with wiki image links, generated |
| `tools/fetch_wiki.py` | Rebuilds the catalog from the wiki: `python tools/fetch_wiki.py` |
| `data/stats.js` | Item stats (attack, defense, crit, resistances...) for the Compare view, generated |
| `tools/fetch_stats.py` | Rebuilds the stats from the wiki: `python tools/fetch_stats.py` |
| `js/compare.js`, `css/compare.css` | The Compare view |
| `js/clips.js`, `js/synergy.js`, `css/clips.css` | Copy/paste of phases and slots, and the Synergies panel |
| `data/synergies.js` | Known synergies the Synergies panel suggests from |
| `data/guides.json` | **Guides**: bosses, locations, lore, builds, chapters. Format in `data/GUIDES.md` |
| `media/` | Your screenshots and clips for the guides |
| `js/guides.js`, `js/guides-store.js`, `js/media.js`, `css/guides.css` | The Guides tab, its data layer, and the galleries and media editor |
| `tools/perf_report.py`, `tools/perf_measure.mjs` | Builds `reports/PERFORMANCE.md` |
| `start.bat` | Local launcher for Windows |
| `.github/workflows/deploy.yml` | GitHub Pages auto-deploy |
| `.github/workflows/perf-report.yml` | Weekly performance report |

Black Myth: Wukong is © Game Science. Item images belong to their owners and are loaded from the Fandom wiki. This is a fan tool.
