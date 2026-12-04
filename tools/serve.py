"""Local preview server that serves clean URLs the way Cloudflare Pages does.

The site links pages without '.html' ('clasa-9', 'materiale/x', '../'), so the
plain `python -m http.server` answers those links with 404. This server tries
'<path>.html' when '<path>' is not a file. Standard library only.

Run from the repo root: python tools/serve.py [port]   (default 8000)
"""
import http.server
import os
import sys
from functools import partial
from urllib.parse import urlsplit

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


class CleanUrlHandler(http.server.SimpleHTTPRequestHandler):
    def translate_path(self, path):
        local = super().translate_path(path)
        url_path = urlsplit(path).path
        if not url_path.endswith('/') and not os.path.exists(local) and os.path.isfile(local + '.html'):
            return local + '.html'
        return local


def main():
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8000
    handler = partial(CleanUrlHandler, directory=ROOT)
    with http.server.ThreadingHTTPServer(('', port), handler) as server:
        print(f'Serving {ROOT} at http://localhost:{port}/')
        server.serve_forever()


if __name__ == '__main__':
    main()
