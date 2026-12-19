"""Local server for the Wukong Loadout Presetter (started by start.bat).

Serves the app and lets it read and write data/loadouts.json:
  GET /api/loadouts            -> {"version": "...", "data": {...}}
  GET /api/loadouts?since=V    -> 304 if the file hasn't changed since version V
  PUT /api/loadouts            body {"baseVersion": V, "data": {...}}
                               -> 200 {"version": new} | 409 {"version", "data"} if the
                                  file changed on disk since V (it is never overwritten then)

  GET/PUT /api/guides          same, for data/guides.json (boss strats, locations, lore, builds)
  POST /api/media?path=P       saves the request body as media/P (photos and videos you upload
                               in the Guides editor). P must be like bosses/x/shot-1.webp.

Only listens on 127.0.0.1, so nothing outside this PC can reach it.
Usage: python tools/server.py [port]
"""
import http.server
import json
import re
import os
import shutil
import sys
import tempfile
from urllib.parse import urlparse, parse_qs

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.path.join(ROOT, "data", "loadouts.json")
BACKUP = os.path.join(ROOT, "data", "loadouts.backup.json")
MAX_BODY = 20 * 1024 * 1024
GUIDES = os.path.join(ROOT, "data", "guides.json")
MEDIA = os.path.join(ROOT, "media")
MAX_MEDIA = 200 * 1024 * 1024
MEDIA_EXT = {".webp", ".jpg", ".jpeg", ".png", ".gif", ".avif", ".webm", ".mp4", ".mov"}
MEDIA_PATH = re.compile(r"^[A-Za-z0-9_-]+(?:/[A-Za-z0-9_-]+)*/?[A-Za-z0-9_.-]+$")
EMPTY_GUIDES = {"schema": 1, "chapters": [], "bosses": [], "locations": [], "builds": [], "lore": []}
EMPTY = {"schema": 1, "equipped": None, "loadouts": [], "customItems": [], "imageOverrides": {}}


def version(path=DATA):
    try:
        return str(os.stat(path).st_mtime_ns)
    except FileNotFoundError:
        return "missing"


def read_data(path=DATA):
    """Returns (data, error). A hand edit with a typo gives an error instead of crashing."""
    try:
        with open(path, encoding="utf-8-sig") as f:
            return json.load(f), None
    except FileNotFoundError:
        return (EMPTY if path == DATA else EMPTY_GUIDES), None
    except json.JSONDecodeError as e:
        return None, f"data/{os.path.basename(path)} has a JSON error on line {e.lineno}, column {e.colno}: {e.msg}"


def write_data(data, path=DATA):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    if os.path.exists(path):
        shutil.copyfile(path, path.replace(".json", ".backup.json"))
    fd, tmp = tempfile.mkstemp(dir=os.path.dirname(path), suffix=".tmp")
    with os.fdopen(fd, "w", encoding="utf-8", newline="\n") as f:
        json.dump(data, f, indent=2, ensure_ascii=False)
        f.write("\n")
    os.replace(tmp, path)


class Handler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *a, **kw):
        super().__init__(*a, directory=ROOT, **kw)

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def log_message(self, fmt, *args):
        if "/api/" not in (self.path or "") or self.command != "GET":
            super().log_message(fmt, *args)

    def send_json(self, code, obj):
        body = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        url = urlparse(self.path)
        path = {"/api/loadouts": DATA, "/api/guides": GUIDES}.get(url.path)
        if not path:
            return super().do_GET()
        v = version(path)
        since = parse_qs(url.query).get("since", [None])[0]
        if since == v:
            self.send_response(304)
            self.end_headers()
            return
        data, err = read_data(path)
        self.send_json(200, {"version": v, "data": data, "error": err})

    def do_POST(self):
        url = urlparse(self.path)
        if url.path != "/api/media":
            return self.send_json(404, {"error": "not found"})
        rel = parse_qs(url.query).get("path", [""])[0].strip("/")
        ext = os.path.splitext(rel)[1].lower()
        if not MEDIA_PATH.match(rel) or ".." in rel or ext not in MEDIA_EXT:
            return self.send_json(400, {"error": "bad media path"})
        length = int(self.headers.get("Content-Length") or 0)
        if length <= 0 or length > MAX_MEDIA:
            return self.send_json(413, {"error": "file missing or larger than 200 MB"})
        dest = os.path.normpath(os.path.join(MEDIA, rel))
        if not dest.startswith(MEDIA + os.sep):
            return self.send_json(400, {"error": "bad media path"})
        os.makedirs(os.path.dirname(dest), exist_ok=True)
        fd, tmp = tempfile.mkstemp(dir=os.path.dirname(dest), suffix=".part")
        with os.fdopen(fd, "wb") as f:
            left = length
            while left:
                chunk = self.rfile.read(min(left, 1 << 20))
                if not chunk:
                    break
                f.write(chunk)
                left -= len(chunk)
        if left:
            os.remove(tmp)
            return self.send_json(400, {"error": "upload cut off"})
        os.chmod(tmp, 0o644)
        os.replace(tmp, dest)
        self.send_json(200, {"src": "media/" + rel, "bytes": length})

    def do_DELETE(self):
        url = urlparse(self.path)
        if url.path != "/api/media":
            return self.send_json(404, {"error": "not found"})
        rel = parse_qs(url.query).get("path", [""])[0].strip("/")
        dest = os.path.normpath(os.path.join(MEDIA, rel))
        if not MEDIA_PATH.match(rel) or ".." in rel or not dest.startswith(MEDIA + os.sep):
            return self.send_json(400, {"error": "bad media path"})
        if os.path.isfile(dest):
            os.remove(dest)
            # Tidy up folders left empty (never media/ itself).
            d = os.path.dirname(dest)
            while d != MEDIA and not os.listdir(d):
                os.rmdir(d)
                d = os.path.dirname(d)
        self.send_json(200, {"deleted": "media/" + rel})

    def do_PUT(self):
        path = {"/api/loadouts": DATA, "/api/guides": GUIDES}.get(urlparse(self.path).path)
        if not path:
            return self.send_json(404, {"error": "not found"})
        length = int(self.headers.get("Content-Length") or 0)
        if length <= 0 or length > MAX_BODY:
            return self.send_json(413, {"error": "body missing or too large"})
        try:
            body = json.loads(self.rfile.read(length).decode("utf-8"))
            data = body["data"]
            key = "loadouts" if path == DATA else "bosses"
            if not isinstance(data, dict) or not isinstance(data.get(key), list):
                raise ValueError(f"data.{key} must be a list")
        except (ValueError, KeyError, UnicodeDecodeError) as e:
            return self.send_json(400, {"error": f"bad request: {e}"})
        current = version(path)
        disk, err = read_data(path)
        if err:
            # Never overwrite a file someone is halfway through editing.
            return self.send_json(423, {"version": current, "error": err})
        if body.get("baseVersion") not in (current, None) and current != "missing":
            return self.send_json(409, {"version": current, "data": disk})
        write_data(data, path)
        self.send_json(200, {"version": version(path)})


def main():
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8642
    server = http.server.ThreadingHTTPServer(("127.0.0.1", port), Handler)
    print(f"  Serving {ROOT}")
    print(f"  Open http://localhost:{port}/   (Ctrl+C or close this window to stop)")
    print(f"  Loadouts file: {DATA}")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
