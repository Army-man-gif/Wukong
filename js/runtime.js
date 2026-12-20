/* Tells the app whether the local save server (start.bat / tools/server.py) is running.
 * On GitHub Pages and any plain web server this static file is served, so the app goes
 * straight to the published data/*.json files instead of probing api/loadouts and
 * api/guides (which only exist on the local server and would 404 there).
 * tools/server.py answers this path itself with `window.WUKONG_SERVER = true;`. */
window.WUKONG_SERVER = false;
