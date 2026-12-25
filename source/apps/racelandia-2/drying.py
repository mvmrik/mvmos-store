"""How water collects on the track and leaves it again (mirrored in public/sim.js `waterIn`).

Every forecast table of the game holds one entry per hour with the film of water at the START of that hour; inside
the hour the water is worked out minute by minute from the rain of the hour and of the next, the air, the sun and the cloud.
It builds while it rains (and runs off a little), and as soon as the rain stops it dries by itself:

    water' = (1 + water) * exp(-DRY * k * dt) - 1        k from 1 (cool, grey) up to 1.5 (hot, sunny asphalt)

so a film of 0.1 is gone in about a minute, 1.0 takes 5-8 minutes and the worst downpour (6.0) 14-21 minutes.
A light drizzle below HOLD of rain still lets the track dry; from HOLD up it keeps the track wet.
"""
import math

GAIN = 3.4 / 60      # water per minute of full rain (the old table gave 3.4 per hour)
RUN = 1 / 60         # run-off per minute while it is wet: the water settles at about 3.4 x rain
DRY = 0.085          # drying speed per minute, before the sun and the heat
HOLD = 0.10          # rain from which the track does not dry at all
CAP = 6.0
ZERO = 0.02          # less than this is a dry track


def dry_k(air, sun, cloud):
    """How much faster than the base the asphalt dries: warm, sunny asphalt helps, a cool grey day does not."""
    t = air + 18 * sun * (1 - 0.75 * cloud)
    return min(1.5, max(1.0, 1 + 0.03 * (t - 12)))


def step(w, rain, k, dt):
    e = math.exp(-RUN * dt)
    w = w * e + GAIN * rain / RUN * (1 - e)
    f = max(0.0, 1 - rain / HOLD)
    if f > 0 and w > 0:
        w = (1 + w) * math.exp(-DRY * k * f * dt) - 1
    return min(CAP, max(0.0, w))


def clean(w):
    return round(w, 2) if w >= ZERO else 0.0


def hour_water(w, a, b, minutes=60.0):
    """The water `minutes` into the hour of entry `a` (whose next hour is `b`), starting from `w`."""
    m = 0.0
    while m < minutes - 1e-9:
        dt = min(1.0, minutes - m)
        f = (m + dt / 2) / 60
        lerp = lambda key: a[key] + (b[key] - a[key]) * f
        w = step(w, lerp('rain'), dry_k(lerp('air'), lerp('sun'), lerp('cloud')), dt)
        m += dt
    return w


def water_at(fc, hour):
    """The water at a (fractional) hour of a table that went through `finish`."""
    h = ((hour % 24) + 24) % 24
    i = int(h)
    return clean(hour_water(fc[i]['water'], fc[i], fc[(i + 1) % 24], (h - i) * 60))


def finish(fc, sol=None):
    """Turn a table of hours (rain, air, sun, cloud, and `sol`: how much the sun adds to dry asphalt) into the one the
    simulation reads: the water at the start of each hour, the asphalt that goes with it and the marker `dm`."""
    w = 0.0
    for i, e in enumerate(fc):
        e['dm'] = 1
        e['sol'] = round(sol[i] if sol else e.get('sol', 0.0), 1)
        e['water'] = clean(w)
        air, s = e['air'], e['sol']
        e['track'] = round(air + 1 if e['water'] > 0.3 else air + 0.4 * s if e['water'] > 0.05 else air + s, 1)
        w = hour_water(w, e, fc[i + 1] if i + 1 < len(fc) else e)
    return fc


def curve(fc, hour, seconds, step_s=60):
    """The water from `hour` on, every `step_s` seconds for `seconds`: what the computer drivers' race reads."""
    n = int(seconds // step_s) + 1
    return [water_at(fc, hour + i * step_s / 3600) for i in range(n)]
