# data/guides.json format

You can edit everything from the **Guides** tab, but the file is plain JSON if you'd rather write it by hand
(or ask Claude to). With `start.bat` running, hand edits show up in the app within a few seconds.

```jsonc
{
  "schema": 1,
  "chapters": [ { "id": "ch1", "num": 1, "name": "...", "region": "...", "summary": "...", "lore": ["paragraph", "..."], "media": [] } ],
  "bosses": [ {
    "id": "red-boy", "name": "Red Boy", "chapter": "ch5", "kind": "Chapter boss", "area": "...",
    "find": ["How to reach the arena"],          // paragraphs
    "strats": ["Step 1", "Step 2"],              // numbered list
    "phases": ["Phase 1: ..."],
    "buildIds": ["stunlock-core"],               // loadout ids from loadouts.json
    "rewards": ["..."], "lore": ["..."], "tags": ["fire"], "media": []
  } ],
  "locations": [ { "id": "...", "name": "...", "kind": "shrine | item | curio | farming | secret | npc | boss | other",
                   "chapter": "ch2", "area": "...", "find": ["..."], "reward": ["..."], "notes": ["..."], "tags": [], "media": [] } ],
  "builds": [ { "id": "...", "title": "...", "kind": "gauntlet | one-shot | training | gameplay | farming",
                "loadoutIds": ["..."], "summary": ["..."], "steps": ["..."], "tags": [], "media": [] } ],
  "lore": [ { "id": "...", "title": "...", "topic": "daoism | wukong | game | other", "body": ["paragraph"],
              "related": { "bosses": ["red-boy"], "chapters": ["ch5"] }, "media": [] } ]
}
```

Any text field can be a string or a list of strings (one paragraph or step each). `**bold**`, `*italic*` and links work.

## Media items

```jsonc
{ "type": "image", "src": "media/bosses/red-boy/a1.webp", "w": 1920, "h": 1080, "caption": "Arena entrance" }
{ "type": "video", "src": "media/builds/x/b2.mp4", "poster": "media/builds/x/b2.poster.webp",
  "start": 12.5, "end": 40, "rate": 1.5, "filter": "brightness(110%) contrast(105%)", "caption": "Full kill" }
{ "type": "youtube", "id": "VIDEO_ID", "start": 30, "caption": "..." }
{ "type": "link", "src": "https://...", "caption": "..." }
```

`start`/`end` trim a video and `rate` sets its speed when it plays; the file itself isn't changed.
`w`/`h` let the page reserve space before the picture loads. `bytes` is filled in by the editor for the performance report.
