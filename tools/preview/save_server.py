#!/usr/bin/env python3
"""Serve this folder and save PNGs the page POSTs to /save/<name> (README screenshots).
Usage: python3 save_server.py <out-dir>   then open index.html?js=...&data=...&pages=...&shot=1 and,
in the page, eval(await (await fetch('cap.js')).text()); await capAll('<prefix>')  (cap.js rasterises each widget at 2x)."""
import base64, http.server, os, sys, urllib.parse

ROOT = os.path.dirname(os.path.abspath(__file__))
OUT = sys.argv[1]
os.makedirs(OUT, exist_ok=True)


class H(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *a, **k):
        super().__init__(*a, directory=ROOT, **k)

    def do_POST(self):
        body = self.rfile.read(int(self.headers["Content-Length"]))
        name = os.path.basename(urllib.parse.unquote(self.path.removeprefix("/save/")))
        with open(os.path.join(OUT, name), "wb") as f:
            f.write(base64.b64decode(body.split(b",", 1)[1]))
        self.send_response(200)
        self.end_headers()

    def log_message(self, *a):
        pass


http.server.ThreadingHTTPServer(("127.0.0.1", 8793), H).serve_forever()
