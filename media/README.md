# media/

Your own screenshots and gameplay clips for the **Guides** tab (bosses, locations, lore, builds).

- With `start.bat` running, files you add in the app's editor are saved here automatically,
  as `media/<section>/<entry-id>/<name>.<ext>` (for example `media/bosses/red-boy/m1a2b3.webp`),
  and `data/guides.json` points at them.
- On the GitHub Pages site you can't write files, so each upload is kept in your browser and also
  downloaded. Put the downloaded file at the path the entry shows, commit and push.

Formats: photos are converted to **WebP** (or **AVIF** if you pick it), capped at 1920 px unless you
choose otherwise. Videos are kept as you upload them (or re-encoded to WebM/MP4 if you tick
"Re-encode" in the editor) with a small `.poster.webp` frame, so pages load nothing heavy until you
press play. Trims, speed and colour edits on videos are stored in guides.json and applied on playback,
so they never cost a re-encode.

GitHub warns on files over 50 MB and refuses files over 100 MB. For long videos, either re-encode
them smaller in the editor or upload to YouTube and paste the link instead.
