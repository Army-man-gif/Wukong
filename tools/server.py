"""Local server for the Wukong Loadout Presetter (started by start.bat).

Serves the app and lets it read and write data/loadouts.json:
  GET /api/loadouts            -> {"version": "...", "data": {...}}
  GET /api/loadouts?since=V    -> 304 if the file hasn't changed since version V
  PUT /api/loadouts            body {"baseVersion": V, "data": {...}}
                               -> 200 {"version": new} | 409 {"version", "data"} if the
                                  file changed on disk since V (it is never overwritten then)

Only listens on 127.0.0.1, so nothing outside this PC can reach it.
Usage: python tools/server.py [port]
"""
import http.server
import json
import os
import shutil
import sys
import tempfile
from urllib.parse import urlparse, parse_qs

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.path.join(ROOT, "data", "loadouts.json")
BACKUP = os.path.join(ROOT, "data", "loadouts.backup.json")
MAX_BODY = 20 * 1024 * 1024
EMPTY = {"schema": 1, "equipped": None, "loadouts": [], "customItems": [], "imageOverrides": {}}


def version():
    try:
        return str(os.stat(DATA).st_mtime_ns)
    except FileNotFoundError:
        return "missing"


def read_data():
    """Returns (data, error). A hand edit with a typo gives an error instead of crashing."""
    try:
        with open(DATA, encoding="utf-8-sig") as f:
            return json.load(f), None
    except FileNotFoundError:
        return EMPTY, None
    except json.JSONDecodeError as e:
        return None, f"data/loadouts.json has a JSON error on line {e.lineno}, column {e.colno}: {e.msg}"


def write_data(data):
    os.makedirs(os.path.dirname(DATA), exist_ok=True)
    if os.path.exists(DATA):
        shutil.copyfile(DATA, BACKUP)
    fd, tmp = tempfile.mkstemp(dir=os.path.dirname(DATA), suffix=".tmp")
    with os.fdopen(fd, "w", encoding="utf-8", newline="\n") as f:
        json.dump(data, f, indent=2, ensure_ascii=False)
        f.write("\n")
    os.replace(tmp, DATA)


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
        if url.path != "/api/loadouts":
            return super().do_GET()
        v = version()
        since = parse_qs(url.query).get("since", [None])[0]
        if since == v:
            self.send_response(304)
            self.end_headers()
            return
        data, err = read_data()
        self.send_json(200, {"version": v, "data": data, "error": err})

    def do_PUT(self):
        if urlparse(self.path).path != "/api/loadouts":
            return self.send_json(404, {"error": "not found"})
        length = int(self.headers.get("Content-Length") or 0)
        if length <= 0 or length > MAX_BODY:
            return self.send_json(413, {"error": "body missing or too large"})
        try:
            body = json.loads(self.rfile.read(length).decode("utf-8"))
            data = body["data"]
            if not isinstance(data, dict) or not isinstance(data.get("loadouts"), list):
                raise ValueError("data.loadouts must be a list")
        except (ValueError, KeyError, UnicodeDecodeError) as e:
            return self.send_json(400, {"error": f"bad request: {e}"})
        current = version()
        disk, err = read_data()
        if err:
            # Never overwrite a file someone is halfway through editing.
            return self.send_json(423, {"version": current, "error": err})
        if body.get("baseVersion") not in (current, None) and current != "missing":
            return self.send_json(409, {"version": current, "data": disk})
        write_data(data)
        self.send_json(200, {"version": version()})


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
