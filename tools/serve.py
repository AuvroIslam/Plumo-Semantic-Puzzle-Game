"""Local dev server for public/ that tells the browser not to cache, so edits always show on reload.

    python tools/serve.py          # http://127.0.0.1:8765/
"""
import functools
import http.server
import sys
from pathlib import Path

PUBLIC = Path(__file__).resolve().parents[1] / "public"
PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 8765


class NoCache(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()


if __name__ == "__main__":
    handler = functools.partial(NoCache, directory=str(PUBLIC))
    with http.server.ThreadingHTTPServer(("127.0.0.1", PORT), handler) as httpd:
        print(f"Serving {PUBLIC} at http://127.0.0.1:{PORT}/ (no caching)")
        httpd.serve_forever()
