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

On GitHub Pages the site reads the file but can't write to it: changes made on the site stay in that browser until you **Download loadouts.json**, replace the file and push.

The badge at the top right tells you which it is: “● Saving to data/loadouts.json” or “Saved in this browser”.

## Put it online

See **[DEPLOY.md](DEPLOY.md)**. In short: Settings → Pages → Source = **GitHub Actions**, then every push to `main` goes live at https://army-man-gif.github.io/Wukong/.

## Features

- **Loadouts**: create, rename, duplicate, delete, clear, colour-code, tag and add notes.
- **Switch**: click a loadout to open it; **Equip** marks the one you're running (★). Keys `1`–`9` open a loadout, `Shift`+`1`–`9` or double-click equips it, `N` makes a new one.
- **Move**: drag loadouts in the sidebar, use the ▲▼ buttons, or `Alt`+`↑`/`↓`.
- **Views**: **Editor** (all slots), **Grid** (cards), **List** (table), **Compare** (any number of loadouts or variants side by side: gear stat totals per phase with the best in green and worst in red, plus the slots that differ).
- **Images**: wiki art for every item. Hover an item in the picker and click 🖼 to use your own picture, ↺ to go back to the wiki image. **Refresh images** looks up anything missing on the wiki.
- **Custom items**: “+ Custom item” in the picker adds anything the wiki doesn't list, with an optional image.
- **Backup**: **Export** downloads everything as JSON; **Import** loads it back (replace or merge).

Data is saved in your browser's local storage. Uploaded images are shrunk to 256 px to keep that small.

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
| `start.bat` | Local launcher for Windows |
| `.github/workflows/deploy.yml` | GitHub Pages auto-deploy |

Black Myth: Wukong is © Game Science. Item images belong to their owners and are loaded from the Fandom wiki. This is a fan tool.
