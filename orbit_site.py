"""Отдаёт одну страницу Orbit (terminal.html) по адресу /. Цены страница берёт сама, сервер в этом не участвует."""
import os
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

ROOT = os.path.dirname(os.path.abspath(__file__))
OLD = {"/terminal.html", "/index.html", "/fantik", "/zec.html"}  # прежние адреса ведут на главную


class Handler(SimpleHTTPRequestHandler):
    timeout = 30

    def __init__(self, *a, **k):
        super().__init__(*a, directory=ROOT, **k)

    def route(self):
        path = self.path.split("?")[0]
        if path in OLD:
            self.send_response(302)
            self.send_header("Location", "/")
            self.send_header("Content-Length", "0")
            self.end_headers()
        elif path != "/":
            self.send_error(404)
        else:
            self.path = "/terminal.html"
            return True

    def do_GET(self):
        if self.route():
            super().do_GET()

    def do_HEAD(self):
        if self.route():
            super().do_HEAD()

    def end_headers(self):
        self.send_header("Cache-Control", "no-cache")
        super().end_headers()

    def log_message(self, *a):
        pass


if __name__ == "__main__":
    ThreadingHTTPServer((os.environ.get("HOST", "127.0.0.1"), int(os.environ.get("PORT", "8765"))), Handler).serve_forever()
