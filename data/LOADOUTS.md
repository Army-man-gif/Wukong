# `loadouts.json` format

`data/loadouts.json` is the one place your loadouts live. You can edit it by hand (or ask Claude to) and edit it in the app; both change the same file.

- **Run with `start.bat`**: changes made in the app are written to this file straight away, and edits you make to the file show up in the open app within 2 seconds. If the file has a typo, the app shows the error and won't overwrite it until you fix it. The previous version is kept in `data/loadouts.backup.json` (not committed).
- **GitHub Pages**: the site loads this file. Changes made on the site stay in that browser; click **Download loadouts.json**, replace this file with it, and push to publish them.

## Example

```json
{
  "schema": 1,
  "equipped": "boss-rush",
  "loadouts": [
    {
      "id": "boss-rush",
      "name": "Boss rush: Focus build",
      "color": "#b5382d",
      "tags": ["boss", "NG+"],
      "notes": "Charge heavy attacks, use Immobilize to open the fight.",
      "slots": {
        "weapon": "Jingubang",
        "headgear": "Folk Opera Mask",
        "chest": "Centipede Qiang-Jin",
        "arms": "Tiger Tendon Belt",
        "legs": "Galeguard Greaves",
        "gourd": "Multi-Glazed Gourd",
        "drink": "Monkey Wine",
        "soak": ["Gall Gem", null, "Fire Bellflower"],
        "curio": ["Gold Sun Crow", "Jade Moon Rabbit"],
        "vessel": "Plantain Fan",
        "spirit": "Wandering Wight",
        "transformation": "Red Tides",
        "spell": ["Immobilize", "Cloud Step", "A Pluck of Many", "Ring of Fire"],
        "relic": ["Craving Eyes"]
      }
    }
  ],
  "customItems": [
    { "name": "My Lucky Charm", "cat": "curio", "img": "images/lucky-charm.png" }
  ],
  "imageOverrides": {
    "weapon|Jingubang": "images/my-jingubang.jpg"
  }
}
```

(The item names above are only to show the shape; use the exact names the app's picker shows.)

## Phases, steps and alternatives

A build that changes gear partway through (like a glitch setup and then the attack) uses `phases` instead of `slots`. Each phase lists its full gear, so the app can highlight what changed from the phase before:

```json
{
  "id": "spellbinder-tank",
  "name": "Spellbinder Tank",
  "tags": ["tank", "cheese", "glitch"],
  "notes": ["Why it works, one point per line."],
  "phases": [
    {
      "name": "Setup",
      "steps": ["Use the Incense Trail Talisman to trigger the glitch", "Swap Preservation Orb for a Back Scratcher"],
      "notes": [],
      "slots": { "weapon": "Qing Mallet", "curio": ["Thunderflame Seal", "Thunderflame Seal", "Thunderflame Seal", "Back Scratcher", "Preservation Orb"] }
    },
    {
      "name": "Attack",
      "steps": ["Switch to Dark Iron Staff and the Bull King set"],
      "slots": { "weapon": "Dark Iron Staff", "curio": ["Thunderflame Seal", "Thunderflame Seal", "Thunderflame Seal", "Back Scratcher", "Back Scratcher"] }
    }
  ],
  "alternatives": [
    { "group": "Before the gauntlets are done", "slot": "weapon", "item": "Spikeshaft Staff", "note": "Instead of Qing Mallet" }
  ]
}
```

- `steps` are shown as a numbered list for that phase. `notes` (on a phase or the loadout) are a list of points.
- `alternatives` are other items that also work, shown in groups with a note. `slot` is a slot type from the table below.
- A loadout with just `slots` is a single phase. The app writes it back that way unless you add steps or a second phase.

## Fields

| Field | Meaning |
|---|---|
| `schema` | Always `1` for now. |
| `equipped` | `id` (or `name`) of the loadout marked ★ equipped. `null` for none. |
| `loadouts` | The list, in sidebar order. Reorder here to reorder in the app. |
| `loadouts[].id` | Any unique text. Optional: the app adds one if missing. |
| `loadouts[].name`, `color`, `tags`, `notes` | Shown in the app. `color` is a hex colour. |
| `loadouts[].slots` | What's equipped. See below. |
| `customItems` | Items the wiki doesn't have. `cat` is a slot type below; `img` is optional. |
| `imageOverrides` | Your own picture for a wiki item, keyed `"slot type|Item Name"`. |

Any other field you add to a loadout (for example `"difficulty": "hard"` or `"howTo": "..."`) is kept as is when the app saves.

## Slot types

A slot type with one slot takes a name. One with several takes a list, in slot order; use `null` to leave a gap. Leave a slot type out to keep it empty.

| Slot type | Slots |
|---|---|
| `weapon` | 1 |
| `headgear`, `chest`, `arms`, `legs` | 1 each |
| `gourd`, `drink` | 1 each |
| `soak` | 4 |
| `curio` | 5 |
| `vessel`, `spirit` | 1 each |
| `transformation` | 1 |
| `spell` | 4 |
| `relic` | 6 |
| `keyitem` | 2 (key items such as the Incense Trail Talisman; add them as `customItems`) |
| `consumable` | 4 (pills and other items you use; add them as `customItems`) |

Item names must match the wiki names in `data/catalog.js` to get the wiki image. A name the catalog doesn't know still works: it shows with its initials, or with its image if you list it in `customItems`.

## Images

`img` and `imageOverrides` take any of:
- a web address (`https://…`)
- a file in the repo, such as `images/my-pic.png` (put it in the `images/` folder; it's published to Pages too)
- a `data:` URL (what the app stores when you upload a picture in the app)

## Not relevant vs not filled yet

"Not relevant" is a tag on a slot: the slot still works normally, the tag just says the build doesn't care what goes there.

- Leave a slot out (or `null`) when it just hasn't been filled in yet. It shows as a dashed "Not filled yet" slot.
- `"none"`: not relevant, nothing in it. `"relic": "none"` tags every relic slot; inside a list, `["Cat Eye Beads", "none"]` tags single slots.
- `{ "name": "Agate Jar", "relevant": false }`: an item is there, but anything works in that slot.

In the app, open a slot and use "Mark not relevant" / "Mark as relevant". "Not filled yet" clears both the item and the tag.

## Gating: when a build becomes available

Optional on a loadout and on any phase:

```json
"gating": { "chapter": 5, "ng": 1, "secret": "Finish the gauntlets" }
```

- `chapter`: 1 to 6, the earliest chapter the build works in. Leave it out if unknown.
- `ng`: New Game cycle, 0 = first playthrough (NG), 1 = NG+1, up to 3. Leave it out if unknown.
- `secret`: a gauntlet, secret area or quest it needs, as plain text.

Item gates live once at the top level, keyed by item name, and show as a small badge on the slot:

```json
"itemGates": { "Envious Tongue": { "chapter": 5, "note": "Reward for beating Chapter 4" } }
```
