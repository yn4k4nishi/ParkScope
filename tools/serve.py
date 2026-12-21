"""Local development server for ParkScope.

Like `python3 -m http.server`, but tells the browser not to cache anything. The plain server
sends no Cache-Control header, so the browser may keep using cached ES modules (js/*.js) after a
normal reload and code changes do not show up.

    python3 tools/serve.py [port]    # default 4173, serves the project root
"""

import sys
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
HOST = "127.0.0.1"


class NoCacheHandler(SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    # Without If-Modified-Since handling every reload gets the current file, never a 304.
    def send_head(self):
        if "If-Modified-Since" in self.headers:
            del self.headers["If-Modified-Since"]
        return super().send_head()


def main():
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 4173
    handler = partial(NoCacheHandler, directory=str(ROOT))
    with ThreadingHTTPServer((HOST, port), handler) as server:
        # The VS Code "serve" task waits for this line before opening the browser.
        print(f"Serving HTTP on {HOST} port {port} (http://localhost:{port}/) ...", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    main()
