"""Проверка распакованного архива PeakFunded или HTTP-ответов восстановленного сайта."""
import argparse
import hashlib
from pathlib import Path
from urllib.request import urlopen


def check(root, url):
    rows = (Path(__file__).parent / "e9914ed.sha256").read_text(encoding="utf-8").splitlines()
    count = 0
    for row in rows:
        digest, name = row.split("  ", 1)
        if url:
            if not name.startswith("dist/"):
                continue
            path = "" if name == "dist/index.html" else name.removeprefix("dist/")
            with urlopen(url.rstrip("/") + "/" + path, timeout=15) as response:
                if response.status != 200:
                    raise ValueError(f"{name}: HTTP {response.status}")
                data = response.read()
        else:
            data = (root / name).read_bytes()
        if hashlib.sha256(data).hexdigest() != digest:
            raise ValueError(f"Файл отличается от релиза e9914ed: {name}")
        count += 1
    expected = 9 if url else 69
    if count != expected:
        raise ValueError(f"Ожидалось файлов: {expected}, проверено: {count}")
    print(f"PeakFunded e9914ed: проверено файлов: {count}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    source = parser.add_mutually_exclusive_group(required=True)
    source.add_argument("--root", type=Path, help="Каталог с распакованной копией")
    source.add_argument("--url", help="Адрес восстановленного сайта")
    args = parser.parse_args()
    check(args.root, args.url)
