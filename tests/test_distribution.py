"""Check the exact browser files served locally and by the two-file VPS package."""
import base64
import hashlib
import http.client
import json
import os
import re
import runpy
import struct
import subprocess
import sys
import tempfile
import threading
import unittest
from http.server import ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DIST = ROOT / "dist"


class Distribution(unittest.TestCase):
    def test_browser_files(self):
        html = (DIST / "index.html").read_text(encoding="utf-8")
        self.assertIn("<title>PeakFunded</title>", html)
        self.assertIn("</html>", html)
        self.assertNotRegex(html, r"<style\b|<script>|@(STYLE|APP|CHARTS|BRAND|FAVICON)@")
        refs = re.findall(r'(?:src|href)="(assets/[^"]+)"', html)
        brand, = (DIST / "assets/images").glob("brand.*")
        self.assertIn(brand.relative_to(DIST).as_posix(), refs)
        self.assertIn('alt="PeakFunded"', html)
        favicon, = (DIST / "assets/images").glob("favicon.*")
        self.assertIn(favicon.relative_to(DIST).as_posix(), refs)
        self.assertRegex(html, r'<link rel="icon" type="image/png" href="assets/images/favicon\.[0-9a-f]{16}\.png">')
        refs = [ref for ref in refs if not ref.startswith("assets/images/")]
        self.assertEqual(len(refs), 3)
        self.assertTrue(refs[0].startswith("assets/css/style."))
        self.assertTrue(refs[1].startswith("assets/js/charts."))
        self.assertTrue(refs[2].startswith("assets/js/app."))
        for script in refs[1:]:
            subprocess.run(["node", "--check", str(DIST / script)], check=True)
        app = (DIST / refs[2]).read_text(encoding="utf-8")
        self.assertNotIn("data:image/", app)
        for name in ("profit", "loss", "mountains"):
            image, = (DIST / "assets/images").glob(name + ".*")
            self.assertIn(image.relative_to(DIST).as_posix(), app)
        for asset in (DIST / "assets").rglob("*"):
            if asset.is_file():
                self.assertIn(hashlib.sha256(asset.read_bytes()).hexdigest()[:16], asset.name)

    def test_telegram_login_bundle(self):
        script, = (DIST / "assets/js").glob("app.*.min.js")
        app = script.read_text(encoding="utf-8")
        for label in ("Войти через Telegram", "Выйти на всех устройствах", "Вход отменён."):
            self.assertIn(label, app)
        self.assertNotIn("initDataUnsafe", app)
        self.assertNotIn("TELEGRAM_CLIENT_SECRET", app)
        self.assertNotIn("TELEGRAM_BOT_TOKEN", app)

    def test_branding_png_sizes(self):
        for name, limit in (("brand", 810), ("favicon", 128)):
            image, = (DIST / "assets/images").glob(name + ".*.png")
            original = (ROOT / "src/cards" / (name + ".png")).read_bytes()
            data = image.read_bytes()
            self.assertEqual(data[:8], b"\x89PNG\r\n\x1a\n")
            w, h = struct.unpack(">II", data[16:24])
            src_w, src_h = struct.unpack(">II", original[16:24])
            self.assertEqual(w, min(limit, src_w))
            self.assertAlmostEqual(h, src_h * w / src_w, delta=0.5)

    def test_telegram_back_button(self):
        html = (DIST / "index.html").read_text(encoding="utf-8")
        # Only the Telegram navigation bridge belongs inline. It must load before boot.
        scripts = re.findall(r"<script\b([^>]*)>(.*?)</script>", html, re.S)
        inline = [(attrs.strip(), body) for attrs, body in scripts if "src=" not in attrs]
        self.assertEqual(len(inline), 1)
        attrs, code = inline[0]
        self.assertEqual(attrs, 'id="telegram-back"')
        self.assertLess(html.index(code), html.index('src="assets/js/app.'))
        self.assertLess(len(code), 512)
        probe = """
const assert = require('node:assert/strict');
let TG = null, needed = false;
const backStep = () => needed;
syncBack();
const calls = [];
TG = {isVersionAtLeast: () => true, BackButton: {
    isVisible: false,
    show() { this.isVisible = true; calls.push('show'); },
    hide() { this.isVisible = false; calls.push('hide'); }
}};
syncBack();
needed = true;
syncBack();
syncBack();
needed = false;
syncBack();
assert.deepEqual(calls, ['show', 'hide']);
"""
        subprocess.run(["node", "-"], input=(code + "\n" + probe).encode(), check=True)

    def check_server(self, script):
        handler = runpy.run_path(str(script))["Handler"]
        with ThreadingHTTPServer(("127.0.0.1", 0), handler) as server:
            thread = threading.Thread(target=server.serve_forever)
            thread.start()
            try:
                def request(url, method="GET"):
                    client = http.client.HTTPConnection(*server.server_address, timeout=5)
                    try:
                        client.request(method, url)
                        res = client.getresponse()
                        return res.status, res.headers, res.read()
                    finally:
                        client.close()

                files = [DIST / "index.html", *(DIST / "assets").rglob("*")]
                for file in files:
                    if not file.is_file():
                        continue
                    url = "/" if file.name == "index.html" else "/" + file.relative_to(DIST).as_posix()
                    status, headers, body = request(url + "?deploy=check")
                    self.assertEqual(status, 200, url)
                    self.assertEqual(body, file.read_bytes())
                    if url == "/":
                        self.assertEqual(headers["Cache-Control"], "no-cache")
                    else:
                        self.assertIn("immutable", headers["Cache-Control"])
                    if file.suffix in (".css", ".js", ".svg", ".png"):
                        expected = {".css": "text/css", ".js": "text/javascript", ".svg": "image/svg+xml", ".png": "image/png"}
                        self.assertEqual(headers.get_content_type(), expected[file.suffix])
                    status, head, body = request(url, "HEAD")
                    self.assertEqual((status, head["Content-Length"], body), (200, str(file.stat().st_size), b""))
                for url in ("/index.html", "/terminal.html", "/fantik", "/zec.html"):
                    status, headers, _ = request(url)
                    self.assertEqual((status, headers["Location"]), (302, "/"))
                for url in ("/src/core.js", "/orbit_site.py", "/assets/", "/assets/../orbit_site.py",
                            "/assets/js/app.0000000000000000.min.js", "/.git/config"):
                    self.assertEqual(request(url)[0], 404, url)
            finally:
                server.shutdown()
                thread.join()

    def test_local(self):
        self.check_server(ROOT / "orbit_site.py")

    def test_vps_bundle(self):
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp) / "orbit.json"
            subprocess.run([sys.executable, str(ROOT / "deploy/package.py"), str(out)],
                           env={**os.environ, "GITHUB_SHA": "check"}, check=True)
            data = json.loads(out.read_bytes())
            self.assertEqual(data.pop("sha"), "check")
            self.assertEqual(set(data), {"terminal.html", "orbit_site.py"})
            for name, value in data.items():
                (Path(tmp) / name).write_bytes(base64.b64decode(value, validate=True))
            # Same preflight as /usr/local/lib/orbit-publish.py on the VPS.
            size = (Path(tmp) / "orbit_site.py").stat().st_size
            self.assertGreater(size, 1)
            self.assertLess(size, 1024 * 1024)
            page = (Path(tmp) / "terminal.html").read_bytes()
            self.assertIn(b'</html>', page)
            self.assertIn(b'ORBIT', page)  # Existing VPS receiver still requires the stable application ID.
            self.assertIn(b"function syncBack()", page)
            self.assertIn(b'id="sharePct"', page)
            self.check_server(Path(tmp) / "orbit_site.py")


if __name__ == "__main__":
    unittest.main()
