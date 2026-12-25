"""Сохраняем прежнюю команду сборки после установки зависимостей через npm ci."""
import subprocess
from pathlib import Path

if __name__ == "__main__":
    subprocess.run(["node", "build.cjs"], cwd=Path(__file__).resolve().parent, check=True)
