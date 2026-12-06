`items/` holds a local copy of every catalog picture (one WebP per item, at most 256 px),
grouped by slot: `items/<slot>/<item-name>.webp`. `data/catalog.js` points at these files,
so the site never hotlinks the wiki CDNs. `items/sources.json` maps each file back to the
wiki URL it came from. After rebuilding the catalog with `tools/fetch_wiki.py`, run
`tools/localize_images.py` to download any new pictures.

Put your own item pictures here and reference them as images/<file> in data/loadouts.json.
