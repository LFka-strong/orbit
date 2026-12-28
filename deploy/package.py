"""Подготовить два файла для существующего приёмника Orbit на VPS."""
import base64
import gzip
import json
import os
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
VPS_SERVER_LIMIT = 1024 * 1024  # Строгая верхняя граница в orbit-publish.py


def encode(data):
    return base64.b64encode(data).decode("ascii")


def package():
    dist = ROOT / "dist"
    assets = {"/" + f.relative_to(dist).as_posix(): encode(gzip.compress(f.read_bytes(), mtime=0))
              for f in sorted((dist / "assets").rglob("*")) if f.is_file()}
    server = (ROOT / "orbit_site.py").read_text(encoding="utf-8")
    if len(assets) != 8 or server.count("PACKED = {}") != 1:
        raise ValueError("Проверьте состав сборки и шаблон сервера")
    server = server.replace("PACKED = {}", "PACKED = " + json.dumps(assets)).encode("utf-8")
    if not 1 < len(server) < VPS_SERVER_LIMIT:
        raise ValueError(f"VPS отклонит orbit_site.py размером {len(server)} байт. "
                         f"Допустимо от 2 до {VPS_SERVER_LIMIT - 1} байт. Проверьте ресурсы в dist/assets.")
    return {"terminal.html": (dist / "index.html").read_bytes(), "orbit_site.py": server}


if __name__ == "__main__":
    files = package()
    if len(sys.argv) == 2:
        bundle = {name: encode(data) for name, data in files.items()}
        bundle["sha"] = os.environ["GITHUB_SHA"]
        Path(sys.argv[1]).write_text(json.dumps(bundle), encoding="utf-8")
    else:
        out = ROOT / "release"
        out.mkdir(exist_ok=True)
        for name, data in files.items():
            (out / name).write_bytes(data)
