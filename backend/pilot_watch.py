"""Lightweight pilot monitor. No database credentials, trades, or user data."""
import json
import os
import shutil
import subprocess
import sys
import time
from pathlib import Path

import httpx

LABELS = {
    "ready": "API или база данных", "engine": "движок", "quotes": "котировки",
    "queue": "очередь", "transactions": "исполнение", "api": "ошибки API",
    "site": "HTTPS или вход", "backup": "резервная копия",
    "timer": "расписание копий", "disk": "мало места на диске",
    "gap": "пропуск проверки", "test": "проверка доставки",
}


def runtime(client):
    failed = set()
    if client.get("/api/ready").raise_for_status().json().get("status") != "ready":
        failed.add("ready")
    response = client.get("/internal/runtime")
    flags = response.json()
    failed.update(k for k in ("engine", "quotes", "queue", "transactions", "api")
                  if flags.get(k) is not True)
    if not failed and (response.status_code != 200 or flags.get("status") != "ready"):
        failed.add("ready")
    return failed


def backup_status(folder, now):
    # ExecStopPost marks SERVICE_RESULT. Read timestamps only, never archive or file contents.
    success = failure = None
    for marker in folder.iterdir():
        if marker.is_symlink() or not marker.is_file():
            continue
        stamp = marker.stat().st_mtime_ns
        if marker.name == "success":
            success = stamp
        else:
            failure = max(failure or 0, stamp)
    attempt = max(success or 0, failure or 0)
    return {"successAt": success // 1_000_000 if success else None,
            "attemptAt": attempt // 1_000_000 if attempt else None,
            "result": ("failed" if failure == attempt else "ok") if attempt else None,
            "overdue": not success or not 0 <= now - success / 1e9 < 26 * 3600}


def backup_ok(folder, now):
    status = backup_status(folder, now)
    return status["result"] == "ok" and not status["overdue"]


def probe():
    failed = set()
    try:
        transport = httpx.HTTPTransport(uds="/run/peak-api/http.sock")
        with httpx.Client(transport=transport, base_url="http://localhost", timeout=4) as client:
            failed.update(runtime(client))
    except (httpx.HTTPError, ValueError, AttributeError):
        failed.add("ready")
    try:
        with httpx.Client(timeout=5, trust_env=False) as client:
            result = client.get(os.environ["PEAK_ORIGIN"] + "/api/auth/session")
            if result.raise_for_status().json() != {"enabled": True, "profile": None}:
                failed.add("site")
    except (httpx.HTTPError, ValueError):
        failed.add("site")
    try:
        if not backup_ok(Path("/var/lib/peak-signal"), time.time()):
            failed.add("backup")
    except OSError:
        failed.add("backup")
    try:
        if subprocess.run(["systemctl", "is-active", "--quiet", "peak-daily.timer"],
                          timeout=3, check=False).returncode:
            failed.add("timer")
    except (OSError, subprocess.TimeoutExpired):
        failed.add("timer")
    if shutil.disk_usage("/var/lib").free < 2200 * 1024**2:
        failed.add("disk")
    return failed


def send(text):
    config = json.loads((Path(os.environ["CREDENTIALS_DIRECTORY"]) / "telegram").read_text())
    target = config["owner"]
    if type(target) is not int or target <= 0:
        raise ValueError("A private chat is required")
    with httpx.Client(timeout=6, trust_env=False, follow_redirects=False) as client:
        response = client.post("https://api.telegram.org/bot" + config["token"] + "/sendMessage",
                               json={"chat_id": target, "text": text})
        reply = response.raise_for_status().json()
        chat = reply["result"]["chat"]
        if not reply["ok"] or chat["id"] != target or chat["type"] != "private":
            raise RuntimeError("Delivery not confirmed")


def report(folder, failed, notify, test=False):
    state = folder / ("test.json" if test else "status.json")
    previous = set(json.loads(state.read_text())) if state.exists() else set()
    if failed != previous:
        title = "PeakFunded · ТЕСТ, сервисы не отключались" if test else "PeakFunded · Пилот"
        message = ("Сбой — " if failed else "Восстановлено — ")
        notify(title + "\n" + message + ", ".join(LABELS[k] for k in sorted(failed or previous)))
    # Only mark a change delivered when Telegram acknowledged it.
    tmp = state.with_suffix(".tmp")
    tmp.write_text(json.dumps(sorted(failed)))
    tmp.replace(state)


def main():
    folder = Path(os.environ["STATE_DIRECTORY"])
    if sys.argv[1:] == ["--test"]:
        report(folder, {"test"}, send, test=True)
        time.sleep(2)
        report(folder, set(), send, test=True)
        print("Test alert and recovery delivered to the configured private chat")
        return
    failed = probe()
    last = folder / "status.json"
    if last.exists() and time.time() - last.stat().st_mtime > 180:
        failed.add("gap")
    print("Pilot health", ",".join(sorted(failed)) or "ok", flush=True)
    report(folder, failed, send)
    if failed:
        sys.exit(1)


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        # Never log HTTP exceptions containing the Bot API URL or the response.
        print("Pilot monitor failed:", type(exc).__name__, file=sys.stderr)
        sys.exit(1)
