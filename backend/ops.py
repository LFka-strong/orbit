"""Local watchdog. The external check also detects a missed timer or an offline host."""
import os

import httpx

from .backup.archive import ping


def check():
    transport = httpx.HTTPTransport(uds="/run/peak-api/http.sock")
    with httpx.Client(transport=transport, base_url="http://localhost", timeout=5) as client:
        for path in ("/api/ready", "/internal/runtime"):
            response = client.get(path)
            response.raise_for_status()
            if response.json().get("status") != "ready":
                raise RuntimeError("Not ready")


def main():
    monitor = os.environ["PEAK_RUNTIME_HEARTBEAT"]
    try:
        check()
        ping(monitor)
    except Exception as error:
        print("Runtime check failed:", type(error).__name__, flush=True)
        try:
            ping(monitor, "/fail")
        except Exception as alert:
            print("Failure ping unavailable:", type(alert).__name__, flush=True)
        raise SystemExit(1) from None


if __name__ == "__main__":
    main()
