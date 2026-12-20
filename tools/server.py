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
import threading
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


# One writer at a time: ThreadingHTTPServer handles requests in parallel, and the version check and the
# write must happen together or two quick saves could both pass the check and the later one would win silently.
WRITE_LOCK = threading.Lock()


def content_length(headers):
    try:
        return int(headers.get("Content-Length") or 0)
    except ValueError:
        return -1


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
        # The API and the data files must never be cached. Code and pictures may be, as long as the browser
        # checks first: a reload then gets a tiny 304 per file instead of downloading 2.5 MB of images again.
        p = urlparse(self.path or "").path
        fresh = p.startswith("/api/") or p.endswith(".json")
        self.send_header("Cache-Control", "no-store" if fresh else "no-cache")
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

    def guard(self, strict):
        """Blocks other websites from using this server (CSRF, DNS rebinding): Host (and Origin) must be this PC."""
        port = self.server.server_address[1]
        hosts = (f"127.0.0.1:{port}", f"localhost:{port}")
        origin = self.headers.get("Origin")
        if self.headers.get("Host") not in hosts or (strict and origin is not None and origin not in tuple("http://" + h for h in hosts)):
            self.send_json(403, {"error": "forbidden"})
            return False
        return True

    def do_GET(self):
        url = urlparse(self.path)
        if url.path.startswith("/api/") and not self.guard(False):
            return
        if url.path == "/js/runtime.js":
            # The repo's static js/runtime.js says "no server" (GitHub Pages); here the server is running.
            body = b"window.WUKONG_SERVER = true;\n"
            self.send_response(200)
            self.send_header("Content-Type", "text/javascript; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        path = {"/api/loadouts": DATA, "/api/guides": GUIDES}.get(url.path)
        if not path:
            # Nothing outside the app itself (git history, CI config) is served.
            segs = url.path.split("/")
            if (url.path.startswith(("/.git", "/.github", "/tools/")) or url.path.endswith(".backup.json")
                    or any(x.startswith(".") for x in segs)):
                return self.send_json(404, {"error": "not found"})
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
        if not self.guard(True):
            return
        url = urlparse(self.path)
        if url.path != "/api/media":
            return self.send_json(404, {"error": "not found"})
        rel = parse_qs(url.query).get("path", [""])[0].strip("/")
        ext = os.path.splitext(rel)[1].lower()
        if not MEDIA_PATH.match(rel) or ".." in rel or ext not in MEDIA_EXT:
            return self.send_json(400, {"error": "bad media path"})
        length = content_length(self.headers)
        if length <= 0 or length > MAX_MEDIA:
            return self.send_json(413, {"error": "file missing or larger than 200 MB"})
        dest = os.path.normpath(os.path.join(MEDIA, rel))
        if not dest.startswith(MEDIA + os.sep) or not os.path.realpath(dest).startswith(os.path.realpath(MEDIA) + os.sep):
            return self.send_json(400, {"error": "bad media path"})
        os.makedirs(os.path.dirname(dest), exist_ok=True)
        fd, tmp = tempfile.mkstemp(dir=os.path.dirname(dest), suffix=".part")
        left = length
        try:
            with os.fdopen(fd, "wb") as f:
                while left:
                    chunk = self.rfile.read(min(left, 1 << 20))
                    if not chunk:
                        break
                    f.write(chunk)
                    left -= len(chunk)
            if not left:
                os.chmod(tmp, 0o644)
                os.replace(tmp, dest)
        finally:
            if os.path.exists(tmp):
                os.remove(tmp)   # never leave a half-written .part file behind
        if left:
            return self.send_json(400, {"error": "upload cut off"})
        self.send_json(200, {"src": "media/" + rel, "bytes": length})

    def do_DELETE(self):
        if not self.guard(True):
            return
        url = urlparse(self.path)
        if url.path != "/api/media":
            return self.send_json(404, {"error": "not found"})
        rel = parse_qs(url.query).get("path", [""])[0].strip("/")
        dest = os.path.normpath(os.path.join(MEDIA, rel))
        if not MEDIA_PATH.match(rel) or ".." in rel or not dest.startswith(MEDIA + os.sep):
            return self.send_json(400, {"error": "bad media path"})
        if not os.path.realpath(dest).startswith(os.path.realpath(MEDIA) + os.sep):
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
        if not self.guard(True):
            return
        path = {"/api/loadouts": DATA, "/api/guides": GUIDES}.get(urlparse(self.path).path)
        if not path:
            return self.send_json(404, {"error": "not found"})
        length = content_length(self.headers)
        if length <= 0 or length > MAX_BODY:
            return self.send_json(413, {"error": "body missing or too large"})
        try:
            body = json.loads(self.rfile.read(length).decode("utf-8"))
            if not isinstance(body, dict):
                raise ValueError("body must be a JSON object")
            data = body["data"]
            key = "loadouts" if path == DATA else "bosses"
            if not isinstance(data, dict) or not isinstance(data.get(key), list):
                raise ValueError(f"data.{key} must be a list")
        except (ValueError, KeyError, UnicodeDecodeError) as e:
            return self.send_json(400, {"error": f"bad request: {e}"})
        with WRITE_LOCK:
            current = version(path)
            disk, err = read_data(path)
            if err:
                # Never overwrite a file someone is halfway through editing.
                return self.send_json(423, {"version": current, "error": err})
            if current != "missing" and ("baseVersion" not in body or body["baseVersion"] not in (current, None)):
                return self.send_json(409, {"version": current, "data": disk})
            write_data(data, path)
            new = version(path)
        self.send_json(200, {"version": new})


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
