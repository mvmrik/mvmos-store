"""Racelandia - the circuit model on the server, in plain Python.

It builds a circuit from its centre-line points the way public/sim.js does (the same
resampling, the same racing line, the same pit lane, the same speed profile of a driver
who knows the circuit) and measures it: where the start line is, how fast the racing
line can be driven everywhere (the profile the race model uses) and the best lap a
perfect driver manages (the reference for lap points and for the cheat floor).

The browser drives with the full dynamic simulation of sim.js. The server does not need
it to measure a circuit, and so nothing here needs any program besides Python.
"""

import math

G = 9.81
TAU = math.pi * 2
M32 = 0xFFFFFFFF


def _round(x):
    """Math.round of JavaScript: halves go up."""
    return math.floor(x + 0.5)


def _clamp(v, a, b):
    return a if v < a else b if v > b else v


def _lerp(a, b, t):
    return a + (b - a) * t


def _wrap(a):
    while a > math.pi:
        a -= TAU
    while a < -math.pi:
        a += TAU
    return a


def _cbrt(x):
    f = getattr(math, "cbrt", None)
    if f:
        return f(x)
    return math.copysign(abs(x) ** (1.0 / 3.0), x)


def rng(seed):
    """The same generator as sim.js (mulberry32), so a seed gives the same numbers."""
    state = [(int(seed) & M32) or 1]

    def nxt():
        a = (state[0] + 0x6D2B79F5) & M32
        state[0] = a
        t = a
        t = ((t ^ (t >> 15)) * (t | 1)) & M32
        t = (t ^ ((t + (((t ^ (t >> 7)) * (t | 61)) & M32)) & M32)) & M32
        return ((t ^ (t >> 14)) & M32) / 4294967296

    return nxt


def _gauss(r):
    a = r()
    b = r()
    return math.sqrt(-2 * math.log(1 - a)) * math.cos(TAU * b)


# ── The track ────────────────────────────────────────────────────────────────

def _resample(points, DS):
    n = len(points)
    total = 0.0
    cum = [0.0] * (n + 1)
    for i in range(n):
        b = (i + 1) % n
        total += math.hypot(points[b][0] - points[i][0], points[b][1] - points[i][1])
        cum[i + 1] = total
    N = _round(total / DS)
    ds = total / N
    x = [0.0] * N
    y = [0.0] * N
    seg = 0
    for i in range(N):
        s = i * ds
        while cum[seg + 1] < s and seg < n - 1:
            seg += 1
        a = points[seg]
        b = points[(seg + 1) % n]
        u = (s - cum[seg]) / max(1e-9, cum[seg + 1] - cum[seg])
        x[i] = a[0] + (b[0] - a[0]) * u
        y[i] = a[1] + (b[1] - a[1]) * u
    for _ in range(6):
        tx = x[:]
        ty = y[:]
        for i in range(N):
            a = (i + N - 1) % N
            b = (i + 1) % N
            x[i] = (tx[a] + 2 * tx[i] + tx[b]) / 4
            y[i] = (ty[a] + 2 * ty[i] + ty[b]) / 4
    return N, ds, x, y


def build_track(d):
    """The circuit of a definition {points, width, runoff, sectors, start}."""
    DS = 3
    N, ds, x, y = _resample(d["points"], DS)
    psi = [0.0] * N
    nx = [0.0] * N
    ny = [0.0] * N
    kappa = [0.0] * N
    for i in range(N):
        a = (i + N - 1) % N
        b = (i + 1) % N
        psi[i] = math.atan2(y[b] - y[a], x[b] - x[a])
        nx[i] = -math.sin(psi[i])
        ny[i] = math.cos(psi[i])
    for i in range(N):
        a = (i + N - 1) % N
        b = (i + 1) % N
        kappa[i] = _wrap(psi[b] - psi[a]) / (2 * ds)
    for _ in range(3):
        t = kappa[:]
        for i in range(N):
            kappa[i] = (t[(i + N - 1) % N] + 2 * t[i] + t[(i + 1) % N]) / 4
    k0 = int(d.get("start") or 0)

    def rot(a):
        return [a[(i + k0) % N] for i in range(N)]

    width = d["width"]
    T = {"N": N, "ds": ds, "len": N * ds, "width": width, "half": width / 2, "runoff": d.get("runoff", 18),
         "x": rot(x), "y": rot(y), "psi": rot(psi), "nx": rot(nx), "ny": rot(ny), "kappa": rot(kappa),
         "sectors": d.get("sectors") or [0.34, 0.68]}
    T["line"] = _racing_line(T)
    T["pit"] = _pit(T)
    return T


FINE = 150


def _racing_line(T):
    N = T["N"]
    lim = T["half"] - 1.7
    step = max(1, _round(12 / T["ds"]))
    M = math.ceil(N / step)
    Tx, Ty, Tnx, Tny = T["x"], T["y"], T["nx"], T["ny"]
    cx = [0.0] * M
    cy = [0.0] * M
    nx = [0.0] * M
    ny = [0.0] * M
    for j in range(M):
        i = min(N - 1, _round(j * N / M))
        cx[j] = Tx[i]
        cy[j] = Ty[i]
        nx[j] = Tnx[i]
        ny[j] = Tny[i]
    o = [0.0] * M
    px = cx[:]
    py = cy[:]
    for _ in range(400):
        for j in range(M):
            a = (j - 1) % M
            b = (j + 1) % M
            t = ((px[a] + px[b]) * 0.5 - cx[j]) * nx[j] + ((py[a] + py[b]) * 0.5 - cy[j]) * ny[j]
            v = o[j] + (t - o[j]) * 0.6
            o[j] = -lim if v < -lim else lim if v > lim else v
            px[j] = cx[j] + o[j] * nx[j]
            py[j] = cy[j] + o[j] * ny[j]
    for _ in range(6000):
        moved = 0.0
        for j in range(M):
            a = (j - 1) % M
            b = (j + 1) % M
            c = (j - 2) % M
            d = (j + 2) % M
            tx = (4 * (px[a] + px[b]) - px[c] - px[d]) / 6
            ty = (4 * (py[a] + py[b]) - py[c] - py[d]) / 6
            t = (tx - cx[j]) * nx[j] + (ty - cy[j]) * ny[j]
            v = o[j] + (t - o[j]) * 1.6
            n = -lim if v < -lim else lim if v > lim else v
            dm = abs(n - o[j])
            if dm > moved:
                moved = dm
            o[j] = n
            px[j] = cx[j] + n * nx[j]
            py[j] = cy[j] + n * ny[j]
        if moved < 0.002:
            break
    off = [0.0] * N
    for i in range(N):
        f = i * M / N
        j = math.floor(f)
        u = f - j
        p0 = o[(j - 1) % M]
        p1 = o[j % M]
        p2 = o[(j + 1) % M]
        p3 = o[(j + 2) % M]
        off[i] = 0.5 * (2 * p1 + (p2 - p0) * u + (2 * p0 - 5 * p1 + 4 * p2 - p3) * u * u + (3 * p1 - p0 - 3 * p2 + p3) * u * u * u)
    qx = [Tx[i] + off[i] * Tnx[i] for i in range(N)]
    qy = [Ty[i] + off[i] * Tny[i] for i in range(N)]
    px = qx[:]
    py = qy[:]
    for _ in range(FINE):
        for i in range(N):
            a = (i + N - 1) % N
            b = (i + 1) % N
            c = (i + N - 2) % N
            d = (i + 2) % N
            tx = (4 * (px[a] + px[b]) - px[c] - px[d]) / 6
            ty = (4 * (py[a] + py[b]) - py[c] - py[d]) / 6
            t = (tx - Tx[i]) * Tnx[i] + (ty - Ty[i]) * Tny[i]
            v = off[i] + (t - off[i]) * 1.6
            off[i] = -lim if v < -lim else lim if v > lim else v
            px[i] = Tx[i] + off[i] * Tnx[i]
            py[i] = Ty[i] + off[i] * Tny[i]
    for i in range(N):
        off[i] = _clamp(off[i], -lim, lim)
        qx[i] = Tx[i] + off[i] * Tnx[i]
        qy[i] = Ty[i] + off[i] * Tny[i]
    return _line_from_points(N, qx, qy, off)


def _line_from_points(N, px, py, off):
    ls = [0.0] * N
    kap = [0.0] * N
    psi = [0.0] * N
    s = 0.0
    for i in range(N):
        ls[i] = s
        b = (i + 1) % N
        s += math.hypot(px[b] - px[i], py[b] - py[i])
    length = s
    for i in range(N):
        a = (i + N - 1) % N
        b = (i + 1) % N
        psi[i] = math.atan2(py[b] - py[a], px[b] - px[a])
    for i in range(N):
        a = (i + N - 1) % N
        b = (i + 1) % N
        dd = math.hypot(px[b] - px[a], py[b] - py[a]) or 1
        kap[i] = _wrap(psi[b] - psi[a]) / dd
    for _ in range(6):
        t = kap[:]
        for i in range(N):
            kap[i] = (t[(i + N - 1) % N] + 2 * t[i] + t[(i + 1) % N]) / 4
    corners = []
    thr = 1 / 520
    i0 = -1
    for i in range(N * 2):
        k = abs(kap[i % N])
        if k > thr and i0 < 0:
            i0 = i
        if (k <= thr or i == N * 2 - 1) and i0 >= 0:
            corners.append([i0, i - 1])
            i0 = -1
    seen = []
    for c in corners:
        if c[0] >= N:
            continue
        seen.append([c[0], min(c[1], c[0] + N - 1)])
    merged = []
    for c in seen:
        last = merged[-1] if merged else None
        if last and c[0] - last[1] < 14:
            last[1] = max(last[1], c[1])
        else:
            merged.append([c[0], c[1]])
    return {"x": px, "y": py, "psi": psi, "kap": kap, "ls": ls, "len": length, "off": off, "corners": merged}


def _pit(T):
    """Where the pit lane starts, ends and has its box (indices counted back from the start/finish line)."""
    N = T["N"]
    D = 3 / T["ds"]
    return {"box": (N - _round(18 * D)) % N, "inA": N - _round(90 * D), "inB": N - _round(60 * D),
            "outA": _round(40 * D), "outB": _round(75 * D), "limit": 22}


def straightest_start(d):
    """The index where the start line goes: the straightest stretch, with room for the pit lane."""
    T0 = build_track({**d, "start": 0})
    k = [abs(v) for v in T0["kappa"]]
    N = T0["N"]
    before = _round(150 / T0["ds"])
    after = _round(90 / T0["ds"])
    best = 1e9
    at = 0
    for i in range(N):
        s = 0.0
        for j in range(-before, after + 1):
            s += k[(i + j + N) % N]
        if s < best:
            best = s
            at = i
    return at


# ── Weather, tyres and the car ───────────────────────────────────────────────

def dry_day():
    hours = []
    for h in range(24):
        sun = max(0, math.sin((h - 6) / 14 * math.pi))
        air = 17 + 9 * max(0, math.sin((h - 8) / 14 * math.pi))
        hours.append({"air": air, "track": air + 18 * sun * 0.85, "cloud": 0.15, "rain": 0, "water": 0, "sun": sun,
                      "hum": 45, "rubber": 0.975})
    return hours


def cond_at(forecast, hour):
    h = ((hour % 24) + 24) % 24
    i = math.floor(h)
    f = h - i
    a = forecast[i]
    b = forecast[(i + 1) % 24]
    return {k: _lerp(a[k], b[k], f) for k in a}


COMPOUND_M = {"mu": 2.03, "Topt": 100, "Wd": 22, "B": 17.0, "wear": 1.0, "heat": 1.0, "d": 0.7, "start": 84}

CAR = {"mass": 798, "L": 3.6, "wf": 0.445, "pIce": 560e3, "pErs": 120e3, "fuelMax": 110, "Fz0": 2500}
MODE_P = [0, 0.93, 0.965, 1.0, 1.025, 1.045]

DEFAULT_SETUP = {"frontWing": 6, "rearWing": 6, "rideF": 32, "rideR": 68, "springF": 240, "springR": 200, "arbF": 5, "arbR": 5,
                 "camberF": -3.2, "camberR": -1.8, "pressF": 21.5, "pressR": 20.5, "brakeBias": 59, "diff": 40,
                 "gearing": 2, "engine": 3, "fuel": 28}


def _mu_load(Fz):
    return max(0.55, 1 - 0.10 * (Fz / CAR["Fz0"] - 1))


def _driver(skill):
    """The driver of a perfect skill (100 in everything), as sim.js builds it."""
    def g(_k):
        v = skill
        return (v if v <= 80 else 80 + 20 * (1 - math.exp(-(v - 80) / 20))) / 100
    d = {}
    d["pace"] = 0.905 + 0.095 * math.pow(g("pace"), 1.15)
    d["brakeF"] = 0.88 + 0.115 * g("braking")
    d["corner"] = g("cornering")
    d["noise"] = 0.010 + 0.034 * (1 - g("consistency"))
    d["mistake"] = 0.03 + 0.22 * (1 - g("focus"))
    d["compo"] = g("composure")
    d["wet"] = g("wet")
    d["fit"] = g("fitness")
    return d


def _mu_tyre(T, wear, press, cam, cam_rear, comp, cond):
    dT = (T - comp["Topt"]) / comp["Wd"]
    gT = 0.78 + 0.22 * math.exp(-dT * dT)
    gW = 1 - 0.08 * wear ** 2 - 0.27 * wear ** 6
    pHot = press * (273 + T) / (273 + 60)
    gP = 1 - 0.0016 * (pHot - 25.5) ** 2
    camOpt = -3.2
    gC = 1 - 0.006 * (cam - (camOpt + 1.4 if cam == cam_rear else camOpt)) ** 2
    gWater = 1 / (1 + math.pow(cond["water"] / comp["d"], 1.2))
    return comp["mu"] * gT * gW * gP * gC * cond["rubber"] * gWater


def speed_profile(T, tyre_temp, pace_mul, lap_noise=None, mistake_at=-1, mistake_amt=0.0, skill=100, hour=12):
    """The speed the driver aims for all along the racing line (the profile of Run._profile in sim.js)
    on tyres at tyre_temp, with the lap's pace factor, and the noise and mistake planned for the lap."""
    N = T["N"]
    L = T["line"]
    s = DEFAULT_SETUP
    comp = COMPOUND_M
    d = _driver(skill)
    c = cond_at(dry_day(), hour)
    mode = round(s["engine"])
    pIce = CAR["pIce"] * MODE_P[mode]
    cdw = 0.62 + 0.018 * s["frontWing"] + 0.040 * s["rearWing"]
    pErs = CAR["pErs"]
    vmax = 80 + 3.4 * s["gearing"]
    mass = CAR["mass"]
    fuel = min(CAR["fuelMax"], s["fuel"])
    m = mass + fuel
    rho = 101325 / (287.05 * (273.15 + c["air"])) * (1 - 0.0004 * c["hum"])
    cla0, cda0 = 4.6, 1.1
    kk = 0.5 * rho * cla0 / m
    cd = 0.5 * rho * cda0 / m
    mt = [_mu_tyre(tyre_temp, 0.0, s["pressF"] if i < 2 else s["pressR"], s["camberF"] if i < 2 else s["camberR"],
                   s["camberR"], comp, c) for i in range(4)]
    muT = min((mt[0] + mt[1]) / 2, (mt[2] + mt[3]) / 2) * 0.5 + (mt[0] + mt[1] + mt[2] + mt[3]) / 8
    cold = _clamp((comp["Topt"] - 25 - tyre_temp) / (comp["Wd"] * 1.5), 0, 1)
    mu = muT * (0.82 + 0.07 * d["corner"]) * (1 - 0.12 * cold)
    vEq = _cbrt(((pIce + pErs * 0.7) * 0.97) / (0.5 * rho * cda0)) * 0.995
    vTop = min(vmax, vEq)
    kap = L["kap"]
    vlat = [0.0] * N
    ref_load = _mu_load(0.5 * m * G / 4 * 2.2)
    for i in range(N):
        k = abs(kap[i])
        v = vTop
        if k > 1e-5:
            vv = 40.0
            for _ in range(4):
                Fz = (m * G + kk * m * vv * vv) / 4
                mm = mu * _mu_load(Fz) / ref_load
                den = k - mm * kk
                vv = vTop if den <= 1e-6 else math.sqrt(mm * G / den)
                vv = min(vv, vTop)
            v = vv
        vlat[i] = v
    gw = 1 / (1 + math.pow(c["water"] / comp["d"], 1.2))
    straightPace = d["pace"] * (0.80 + 0.20 * d["corner"] ** 3) * (1 - (1 - gw) * 0.20 * (1.0 - 0.55 * d["wet"]))
    base = straightPace * pace_mul
    corners = L["corners"]
    kc = 0.95
    for ci, (a, b) in enumerate(corners):
        f = base * kc * (1 + (lap_noise[ci] if lap_noise else 0.0))
        if ci == mistake_at:
            f *= 1 + mistake_amt
        for i in range(a - 8, b + 7):
            j = i % N
            vlat[j] = min(vlat[j] * f, vTop)
    in_corner = [False] * N
    for a, b in corners:
        for i in range(max(0, a - 8), min(N - 1, b + 6) + 1):
            in_corner[i] = True
    cap = min(1, straightPace * 1.04)
    for i in range(N):
        if not in_corner[i]:
            vlat[i] = min(vTop, vlat[i] * cap)
    v = vlat[:]
    ds = L["len"] / N
    bias = s["brakeBias"] / 100
    dyn = 0.93 if bias > 0.60 or bias < 0.50 else 1
    brakeF = d["brakeF"]
    kbrk = 1.0

    def a_brk(vv, ay):
        Fz = m * G + kk * m * vv * vv
        mmu = mu * _mu_load(Fz / 4) / ref_load
        lim = mmu * (G + kk * vv * vv)
        use = min(1, ay / max(lim, 1))
        return (lim * math.sqrt(1 - use * use) * 0.97 * dyn + cd * vv * vv) * brakeF * kbrk

    def a_acc(vv, ay):
        Fz = m * G + kk * m * vv * vv
        mmu = mu * _mu_load(Fz / 4) / ref_load
        lim = mmu * (G * 0.55 + kk * vv * vv * 0.60) * 0.92
        use = min(1, ay / max(mmu * (G + kk * vv * vv), 1))
        trac = lim * math.sqrt(1 - use * use)
        pw = ((pIce + pErs * 0.8) / max(vv, 12)) / m
        return min(trac, pw) - cd * vv * vv - 0.015 * G

    for _ in range(2):
        for k in range(2 * N - 1, -1, -1):
            i = k % N
            j = (i + 1) % N
            ay = v[j] * v[j] * abs(kap[j])
            vb = math.sqrt(v[j] * v[j] + 2 * a_brk(v[j], ay) * ds)
            if vb < v[i]:
                v[i] = vb
        for k in range(2 * N):
            i = k % N
            j = (i + 1) % N
            ay = v[i] * v[i] * abs(kap[i])
            va = math.sqrt(v[i] * v[i] + 2 * max(a_acc(v[i], ay), 0.05) * ds)
            if va < v[j]:
                v[j] = va
    return v


def lap_time(T, v):
    """Seconds to drive once round the racing line at the given speeds."""
    N = T["N"]
    ds = T["line"]["len"] / N
    return sum(ds / x for x in v)


def measure(d):
    """What the server needs to know about a circuit {points, width, runoff, sectors[, start]}:
    start index, length, the best lap of a perfect driver (None when the circuit cannot be driven),
    where a car would leave the track and the profile of the race model."""
    d = dict(d)
    if d.get("start") is None:
        d["start"] = straightest_start(d)
    T = build_track(d)
    N = T["N"]
    # the plan of the first lap of a race, with the same random numbers as the browser's run
    r = rng(1)
    r()  # the time before the lights go out
    n = len(T["line"]["corners"])
    dr = _driver(100)
    noise = [_gauss(r) * dr["noise"] for _ in range(n)]
    mistake_at, mistake_amt = -1, 0.0
    pressure = 0.5
    p = 0.75 * dr["mistake"] * (0.6 + 0.8 * pressure * (1 - 0.75 * dr["compo"]))
    if r() < p:
        mistake_at = math.floor(r() * n)
        mistake_amt = 0.03 + 0.06 * r()
    prof = speed_profile(T, COMPOUND_M["start"], 0.95, noise, mistake_at, mistake_amt)
    speeds = [round(prof[math.floor(i * N / 180)], 3) for i in range(180)]
    lap = sum(T["line"]["len"] / 180 / v for v in speeds)
    out_speeds = [v * lap / 65 for v in speeds]
    off = [round(T["line"]["off"][math.floor(i * N / 180)], 2) for i in range(180)]
    profile = {"length": T["line"]["len"], "speeds": out_speeds, "pitIn": T["pit"]["inA"] / N, "pitOut": T["pit"]["outB"] / N,
               "pitBox": T["pit"]["box"] / N, "sectors": d.get("sectors") or [0.34, 0.68], "off": off, "half": T["half"]}
    best, crash = _best_lap(T)
    return {"start": d["start"], "length": T["len"], "best": best, "crash": crash, "profile": profile}


# A circuit whose racing line forces the driver below this speed (m/s) somewhere has a bend the car cannot take.
MIN_DRIVABLE_SPEED = 6.0

# The best lap of the full dynamic simulation compared with the lap at the speeds of the profile on warm tyres:
# measured on the 24 official circuits it is 0.945 of it on average, and within 3% of it on any one of them.
BEST_RATIO = 0.945


def _best_lap(T):
    """The best lap of a perfect driver on warm tyres, and the place where the car would leave the circuit."""
    v = speed_profile(T, COMPOUND_M["Topt"], 1.0, hour=14)
    slowest = min(range(len(v)), key=lambda i: v[i])
    if v[slowest] < MIN_DRIVABLE_SPEED:
        return None, slowest / T["N"]
    return lap_time(T, v) * BEST_RATIO, None
