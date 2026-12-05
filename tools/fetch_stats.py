"""Build data/stats.js: numeric stats for every item in data/catalog.js.

Usage:  python tools/fetch_stats.py [--raw out.json]
Reads the item names from data/catalog.js, downloads each wiki page's
infobox (the first {{Template ...}} on the page) through the MediaWiki API,
and keeps the fields that hold numbers (attack, crit, defense, ...).

Armour defense is listed per upgrade tier ("29 / 48 / 78 / 112"); every
tier is kept so the app can show base or fully-upgraded values.
"""
import json
import os
import re
import sys
import time
import urllib.parse
import urllib.request

API = "https://blackmythwukong.fandom.com/api.php"
UA = {"User-Agent": "WukongLoadoutPresetter/1.0 (stats builder)"}
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CATALOG = os.path.join(ROOT, "data", "catalog.js")
OUT = os.path.join(ROOT, "data", "stats.js")

# infobox fields that are never stats
TEXT_FIELDS = {"name", "image", "type", "rarity", "set", "setbonus", "caption",
               "title", "quality", "category", "location", "description",
               "chinese", "effect", "obtain", "price", "sell", "buy"}


def get(params):
    params = {**params, "format": "json"}
    url = API + "?" + urllib.parse.urlencode(params)
    req = urllib.request.Request(url, headers=UA)
    with urllib.request.urlopen(req, timeout=30) as r:
        return json.load(r)


def load_catalog():
    src = open(CATALOG, encoding="utf-8").read()
    body = src[src.index("{"):src.rindex("}") + 1]
    return json.loads(body)


def infobox(text):
    """Return (template name, {param: raw value}) for the first template."""
    m = re.search(r"\{\{\s*([^|}\n]+)", text or "")
    if not m:
        return None, {}
    i, depth, start = m.start(), 0, m.start()
    while i < len(text):
        if text.startswith("{{", i):
            depth += 1; i += 2; continue
        if text.startswith("}}", i):
            depth -= 1; i += 2
            if depth == 0:
                break
            continue
        i += 1
    inner = text[start + 2:i - 2]
    # split on top-level pipes only
    parts, buf, d = [], "", 0
    j = 0
    while j < len(inner):
        two = inner[j:j + 2]
        if two in ("{{", "[["):
            d += 1; buf += two; j += 2; continue
        if two in ("}}", "]]"):
            d -= 1; buf += two; j += 2; continue
        if inner[j] == "|" and d == 0:
            parts.append(buf); buf = ""; j += 1; continue
        buf += inner[j]; j += 1
    parts.append(buf)
    fields = {}
    for p in parts[1:]:
        if "=" in p:
            k, v = p.split("=", 1)
            fields[k.strip().lower()] = v.strip()
    return parts[0].strip(), fields


def clean(v):
    v = re.sub(r"<ref[^>]*>.*?</ref>", "", v, flags=re.S)
    v = re.sub(r"<br\s*/?>", " ", v)
    v = re.sub(r"\[\[(?:[^|\]]*\|)?([^\]]*)\]\]", r"\1", v)
    v = re.sub(r"'{2,}", "", v)
    return re.sub(r"\s+", " ", v).strip()


NUM = re.compile(r"[-+]?\d+(?:\.\d+)?")


def numeric(v):
    """'29 / 48 / 78 / 112' -> [29, 48, 78, 112]; '25%' -> [25]; text -> None."""
    v = clean(v)
    if not v:
        return None
    nums = NUM.findall(v)
    if not nums:
        return None
    # mostly-text values (an effect sentence that mentions a number) are not stats
    letters = len(re.sub(r"[^A-Za-z]", "", v))
    if letters > 6:
        return None
    return [float(n) if "." in n else int(n) for n in nums]


# infobox field -> stat key used by the app (spell/spirit costs are not summed)
INFOBOX_STATS = {"attack": "attack", "crit": "crit", "defense": "defense",
                 "health": "health", "mana": "mana", "stamina": "stamina",
                 "resistance": "resistance"}
ELEMENTS = ("burn", "chill", "poison", "shock")


def resistances(v):
    v = clean(v)
    els = [e for e in ELEMENTS if e in v.lower()]
    n = numeric(re.sub(r"[A-Za-z&()]", " ", v))
    if not els or not n:
        return {}
    val = n if len(n) > 1 else n[0]
    return {"resist_" + e: val for e in els}


def effect_text(text):
    """Plain text of the page's Effect / Unique Effect section."""
    m = re.search(r"==\s*(?:Unique )?Effects?\s*==\s*\n(.*?)(?=\n==|\Z)", text or "", re.S)
    if not m:
        return ""
    body = re.sub(r"\{\{[^{}]*\}\}", "", m.group(1))
    body = re.sub(r"\{\|.*?\|\}", "", body, flags=re.S)
    body = clean(body.replace("\n", " "))
    if re.search(r"doesn't have|does not have|^no unique effect", body.lower()):
        return ""
    return body


# phrase in "Increases <phrase> by N" -> stat key
EFFECT_NAMES = [
    (r"critical hit damage|critical damage|crit damage", "critdmg"),
    (r"critical hit chance|crit(?:ical)? chance|critical hit rate", "crit"),
    (r"(?:max(?:imum)? )?health", "health"),
    (r"(?:max(?:imum)? )?mana", "mana"),
    (r"(?:max(?:imum)? )?stamina", "stamina"),
    (r"attack", "attack"),
    (r"defense", "defense"),
    (r"burn resistance", "resist_burn"),
    (r"chill resistance", "resist_chill"),
    (r"poison resistance", "resist_poison"),
    (r"shock resistance", "resist_shock"),
]
EFFECT_RE = re.compile(r"\b(increases?|raises?|boosts?|grants?)\s+(?:your\s+|the\s+)?([A-Za-z' ]{3,40}?)\s+by\s+(\d+(?:\.\d+)?)\s*(%)?", re.I)


def effect_stats(effect):
    out = {}
    for m in EFFECT_RE.finditer(effect or ""):
        phrase = m.group(2).strip().lower()
        for pat, key in EFFECT_NAMES:
            if re.fullmatch(pat, phrase):
                n = m.group(3)
                out.setdefault(key, float(n) if "." in n else int(n))
                break
    return out


def main():
    raw_out = sys.argv[sys.argv.index("--raw") + 1] if "--raw" in sys.argv else None
    catalog = load_catalog()
    titles = sorted({i["name"] for items in catalog.values() for i in items})
    pages = {}
    for k in range(0, len(titles), 50):
        batch = titles[k:k + 50]
        d = get({"action": "query", "titles": "|".join(batch), "prop": "revisions",
                 "rvprop": "content", "rvslots": "main", "redirects": "1"})
        q = d["query"]
        back = {r["to"]: r["from"] for r in q.get("redirects", [])}
        back.update({n["to"]: n["from"] for n in q.get("normalized", [])})
        for p in q["pages"].values():
            revs = p.get("revisions")
            if not revs:
                continue
            title = p["title"]
            while title in back:
                title = back[title]
            pages[title] = revs[0]["slots"]["main"]["*"]
        time.sleep(0.3)

    raw, stats = {}, {}
    for t in titles:
        text = pages.get(t, "")
        tpl, fields = infobox(text)
        effect = effect_text(text)
        raw[t] = {"template": tpl, **fields, "_effect": effect}
        s = {}
        for k, v in fields.items():
            if k in TEXT_FIELDS or k not in INFOBOX_STATS:
                continue
            if k == "resistance":
                s.update(resistances(v))
                continue
            label = re.match(r"\s*([A-Za-z]+)\s*:", clean(v))
            key = INFOBOX_STATS.get(label.group(1).lower(), k) if label else INFOBOX_STATS[k]
            n = numeric(re.sub(r"^\s*[A-Za-z]+\s*:", "", clean(v)))
            if n:
                s[key] = n if len(n) > 1 else n[0]
        for key, val in effect_stats(effect).items():
            s.setdefault(key, val)
        entry = {}
        if s:
            entry["stats"] = s
        if effect:
            entry["effect"] = effect[:240]
        if entry:
            stats[t] = entry

    if raw_out:
        with open(raw_out, "w", encoding="utf-8") as f:
            json.dump(raw, f, indent=1, ensure_ascii=False)

    with open(OUT, "w", encoding="utf-8", newline="\n") as f:
        f.write("// Generated by tools/fetch_stats.py from blackmythwukong.fandom.com\n")
        f.write("// Item name -> numeric infobox stats. Lists are per upgrade tier.\n")
        f.write("window.WUKONG_STATS = ")
        json.dump(stats, f, indent=1, ensure_ascii=False, sort_keys=True)
        f.write(";\n")
    print(f"{len(pages)}/{len(titles)} pages fetched, {len(stats)} items with stats -> {OUT}")


if __name__ == "__main__":
    main()
