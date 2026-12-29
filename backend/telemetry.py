"""Bounded local measurements for the single API worker. Never enumerate host services."""
import time
from pathlib import Path
from threading import Lock

from .pilot_watch import backup_status

CGROUPS = Path("/sys/fs/cgroup")
SIGNALS = Path("/var/lib/peak-signal")
PILOT = "peakpilot.slice"
UNITS = {
    "api": ("peak-api.service",),
    "engine": ("peak-engine.service",),
    "database": ("peak-db.service", "postgresql@16-peak.service"),
    "watch": ("peak-watch.service",),
    "backup": ("peak-daily.service", "peak-backup.service"),
}


def counter(folder, name):
    try:
        return (folder / name).read_text(encoding="ascii").strip()
    except (OSError, UnicodeError):
        return None


def number(value):
    if value and value.isdecimal() and len(value) <= 20:
        return int(value)
    return None


def limits(folder):
    # CPU in percent of one core, memory in bytes. Zero means no local ceiling.
    cpu = None
    parts = (counter(folder, "cpu.max") or "").split()
    if len(parts) == 2 and (period := number(parts[1])):
        quota = number(parts[0])
        if parts[0] == "max":
            cpu = 0
        elif quota:
            cpu = round(100 * quota / period, 3)
    memory = counter(folder, "memory.max")
    return cpu, 0 if memory == "max" else number(memory)


def groups(root):
    pilot = root / PILOT
    if pilot.is_dir():
        yield "pilot", pilot
    for key, names in UNITS.items():
        path = next((base / name for base in (pilot, root / "system.slice")
                     for name in names if (base / name).is_dir()), None)
        if path:
            yield key, path


class Sampler:
    """The existing minute check warms the cache. Concurrent viewers reuse one interval."""
    def __init__(self):
        self.lock = Lock()
        self.previous = {}
        self.sampled = None
        self.snapshot = None
        self.watch_at = None
        self.last_failure = float("-inf")

    def api_ok(self):
        return time.monotonic() - self.last_failure >= 120

    def sample(self, *, watchdog=False):
        with self.lock:
            tick, now = time.monotonic(), time.time()
            if watchdog:
                self.watch_at = int(now * 1000)
            elapsed = tick - self.sampled if self.sampled is not None else None
            if elapsed is None or elapsed >= 5:
                rows, current = [], {}
                try:
                    sources = list(groups(CGROUPS))
                except OSError:
                    sources = []
                for key, folder in sources:
                    try:
                        identity = (key, folder.stat().st_ino)
                    except OSError:
                        continue
                    stats = (counter(folder, "cpu.stat") or "").splitlines()
                    used = next((number(line.split()[-1]) for line in stats if line.startswith("usage_usec ")), None)
                    previous = self.previous.get(identity)
                    percent = None
                    if used is not None:
                        current[identity] = used
                        if previous is not None and previous <= used and elapsed <= 180:
                            percent = round((used - previous) / (elapsed * 10000), 3)
                    quota, maximum = limits(folder)
                    memory = number(counter(folder, "memory.current"))
                    rows.append(dict(service=key, cpu=percent, cpuLimit=quota, memory=memory, memoryLimit=maximum))
                try:
                    backup = backup_status(SIGNALS, now)
                except OSError:
                    backup = None
                self.previous, self.sampled = current, tick
                self.snapshot = dict(resources=rows, sampledAt=int(now * 1000), backup=backup,
                                     interval=round(elapsed) if elapsed and elapsed <= 180 else None)
            return dict(self.snapshot, watchAt=self.watch_at, apiOk=self.api_ok())


sampler = Sampler()
