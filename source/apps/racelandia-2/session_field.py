"""The computer drivers of a practice or a qualifying, driven for real.

Their laps come from the same car simulation as the player's (public/sim.js, run by Node in session_field.mjs):
each driver chooses tyres, when to go to the box, when to charge the battery and drives timed laps, exactly
as the player does. The result is stored with the session, so it is computed once.
`simulate()` returns None when it cannot (no Node, own circuit, a timeout): the caller then keeps the timetable.
"""
import hashlib
import json
import math
import os
import shutil
import subprocess
import sys
import tempfile
import threading
import time
from concurrent.futures import ThreadPoolExecutor

_DIR = os.path.dirname(os.path.realpath(__file__))
_SCRIPT = os.path.join(_DIR, "session_field.mjs")
_CACHE = os.path.join(tempfile.gettempdir(), "racelandia2-session-field")
WORKERS = max(1, min(4, os.cpu_count() or 2))
TIMEOUT = 300
ATTEMPTS = 3


def _node():
    return shutil.which("node") or shutil.which("nodejs")


def _lap_guess(r, tracks, factor):
    """The lap the driver is expected to do: only used to plan the runs (when to leave the box)."""
    skill = sum(r["skills"].values()) / len(r["skills"])
    return tracks.ai_lap(skill, r["car"]) * factor * 0.97


def build_job(meta, tracks):
    catalog = tracks.official()
    track = None
    if catalog:
        track = catalog.get(meta["track"])
    if not track or not track.get("points"):
        return None
    factor = meta.get("time_factor", 1)
    rivals = []
    for r in meta["roster"]:
        seed = int(hashlib.sha1(f"session-field:{meta['seed']}:{meta['phase']}:{r['id']}".encode()).hexdigest()[:8], 16)
        rivals.append(dict(id=r["id"], skills={k: float(v) for k, v in r["skills"].items()}, car=float(r["car"]),
                           character=r.get("character") or None, seed=seed, lap=round(_lap_guess(r, tracks, factor), 2)))
    return dict(
        track=dict(id=meta["track"], points=track["points"], width=track.get("width"), runoff=track.get("runoff"),
                   sectors=track.get("sectors"), start=track.get("start"), grandstands=track.get("grandstands")),
        forecast=meta["forecast"], hour=meta["hour"], hour_frac=meta.get("hour_frac"), weather=meta.get("weather") or {},
        duration=meta["duration"], phase=meta["phase"], knockout=meta.get("knockout") if meta["phase"] == "qualifying" else None,
        seed=int(meta["seed"]) & 0x7fffffff, ers_version=3, rivals=rivals, players=len(meta.get("mine") or []) or 2)


_locks = {}
_locks_guard = threading.Lock()


def _run(job):
    # the drivers are a background job of the machine: they must not slow down the game for everybody else
    nice = shutil.which("nice")
    proc = subprocess.run(([nice, "-n", "10"] if nice else []) + [_node(), _SCRIPT], input=json.dumps(job).encode(),
                          capture_output=True, timeout=TIMEOUT)
    if proc.returncode:
        raise RuntimeError(proc.stderr.decode(errors="replace")[-600:])
    return json.loads(proc.stdout)


def simulate(meta, tracks):
    """One result per rival of meta['roster'], in order: dict(id, laps, segments, trace, replay), or None."""
    if not _node() or not meta.get("roster"):
        print("racelandia-2 session_field: node not found or empty roster: timetable used", file=sys.stderr, flush=True)
        return None
    try:
        job = build_job(meta, tracks)
    except (KeyError, TypeError, ValueError) as e:
        print(f"racelandia-2 session_field: job not built ({type(e).__name__}: {e}): timetable used", file=sys.stderr, flush=True)
        return None
    if not job:
        return None
    digest = hashlib.sha1((open(_SCRIPT, "rb").read() + open(os.path.join(_DIR, "public", "sim.js"), "rb").read()
                           + json.dumps(job, sort_keys=True).encode())).hexdigest()
    path = os.path.join(_CACHE, digest + ".json")
    # the same session asked for twice at once is driven once
    with _locks_guard:
        lock = _locks.setdefault(digest, threading.Lock())
    with lock:
        return _simulate_locked(job, path)


def _drive(job, rivals):
    """Every driver of `rivals` driven for real. A failed run is repeated (a busy machine, a killed process);
    only when every attempt fails is None returned, and the reason is written to stderr (the service log)."""
    chunks = [rivals[i::WORKERS] for i in range(WORKERS)]
    for attempt in range(1, ATTEMPTS + 1):
        try:
            with ThreadPoolExecutor(WORKERS) as pool:
                parts = list(pool.map(lambda c: _run(dict(job, rivals=c)) if c else [], chunks))
            return {x["id"]: x for part in parts for x in part}
        except (RuntimeError, OSError, ValueError, subprocess.SubprocessError) as e:
            print(f"racelandia-2 session_field: attempt {attempt}/{ATTEMPTS} failed: {type(e).__name__}: {str(e)[-400:]}",
                  file=sys.stderr, flush=True)
            time.sleep(2 * attempt)
    return None


def _second_runs(job, by_id):
    """Qualifying: {driver id: [parts]} of the drivers who must go out again. A driver knows the times of the
    others (not the player's: they are not known yet, so the player cars count as part of the field) and goes out
    again when his time is in the danger zone of the part or not clearly outside it."""
    ko = job.get("knockout")
    if not ko:
        return {}
    cuts = list(ko["cuts"])
    bounds = [0.0] + [float(c) for c in cuts] + [float("inf")]
    alive = [r["id"] for r in job["rivals"]]
    players = job.get("players", 2)
    take = {}
    for part in range(len(cuts) + 1):
        lo, hi = bounds[part], bounds[part + 1]
        best = {}
        for i in alive:
            times = [l["time"] for l in by_id[i]["laps"] if l.get("valid", True) and lo <= l["start"] < hi]
            if times:
                best[i] = min(times)
        order = sorted(alive, key=lambda i: (i not in best, best.get(i, 0.0)))
        m = len(order)
        if not m:
            break
        if part < len(cuts):
            safe_n = m - math.ceil(ko["drop"][part] * m / (m + players))
        else:
            safe_n = max(1, math.ceil(m / 3))
        line = best.get(order[safe_n - 1]) if safe_n >= 1 else None
        for k, i in enumerate(order):
            # the slowest are in danger, so is anyone within half a percent of the line
            if k >= safe_n or i not in best or (line is not None and best[i] > line * 0.995 and k != 0):
                take.setdefault(i, []).append(part)
        if part < len(cuts):
            alive = order[:safe_n]
    return take


def _simulate_locked(job, path):
    try:
        with open(path) as f:
            return json.load(f)
    except (OSError, ValueError):
        pass
    rivals = job["rivals"]
    by_id = _drive(job, rivals)
    if by_id is None or any(r["id"] not in by_id for r in rivals):
        print("racelandia-2 session_field: the drivers could not be driven: timetable used", file=sys.stderr, flush=True)
        return None
    # a driver whose first time is not safe goes out again; nobody else drives more than he planned
    take = _second_runs(job, by_id)
    if take:
        again = _drive(dict(job, take=take), [r for r in rivals if r["id"] in take])
        if again is None:
            print("racelandia-2 session_field: the second runs could not be driven: timetable used", file=sys.stderr, flush=True)
            return None
        by_id.update(again)
    result = [by_id[r["id"]] for r in rivals]
    try:
        os.makedirs(_CACHE, exist_ok=True)
        tmp = path + f".{os.getpid()}.{time.time_ns()}"
        with open(tmp, "w") as f:
            json.dump(result, f)
        os.replace(tmp, path)
    except OSError:
        pass
    return result
