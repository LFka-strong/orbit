"""Сервер Orbit. Локально читает dist, на VPS получает ресурсы от deploy/package.py."""
import base64
import gzip
import os
import re
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parent
OLD = {"/terminal.html", "/index.html", "/fantik", "/zec.html"}
ASSET = re.compile(r"/assets/(?:js/(?:app|charts)\.[0-9a-f]{16}\.min\.js|css/style\.[0-9a-f]{16}\.min\.css|images/(?:profit|loss|mountains|brand|favicon)\.[0-9a-f]{16}\.(?:webp|png|jpe?g|svg))")
MIME = {".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8",
        ".js": "text/javascript; charset=utf-8", ".svg": "image/svg+xml",
        ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".png": "image/png"}

# При публикации подставляются только статические файлы. На диск сервис не пишет.
PACKED = {}
ASSETS = {url: gzip.decompress(base64.b64decode(data)) for url, data in PACKED.items()}


def content(url):
    if url == "/":
        return (ROOT / ("terminal.html" if ASSETS else "dist/index.html")).read_bytes(), ".html"
    if not ASSET.fullmatch(url):
        raise FileNotFoundError
    if ASSETS:
        if url not in ASSETS:
            raise FileNotFoundError
        data = ASSETS[url]
    else:
        data = (ROOT / "dist" / url[1:]).read_bytes()
    return data, Path(url).suffix


class Handler(BaseHTTPRequestHandler):
    timeout = 30

    def serve(self, head=False):
        url = self.path.partition("?")[0]
        if url in OLD:
            self.send_response(302)
            self.send_header("Location", "/")
            self.send_header("Content-Length", "0")
            self.end_headers()
            return
        try:
            data, ext = content(url)
        except FileNotFoundError:
            self.send_error(404)
            return
        self.send_response(200)
        self.send_header("Content-Type", MIME[ext])
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-cache" if url == "/" else "public, max-age=31536000, immutable")
        self.end_headers()
        if not head:
            self.wfile.write(data)

    def do_GET(self):
        self.serve()

    def do_HEAD(self):
        self.serve(head=True)

    def log_message(self, *args):
        pass


if __name__ == "__main__":
    ThreadingHTTPServer((os.environ.get("HOST", "127.0.0.1"), int(os.environ.get("PORT", "8765"))), Handler).serve_forever()
