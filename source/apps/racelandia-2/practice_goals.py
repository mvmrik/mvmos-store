"""The goals of a practice: a driver trains by beating himself.

Only practices count, the private one and the league's free practices; qualifying, races and the kart never do.
Before a session the driver's own best times are looked up and kept for the whole session:

* dry: every tyre has three sector goals (the best time of that sector on that tyre) and one more goal is shared by all
  tyres, the best whole lap. That is 3 x 3 + 1 = 10 goals, 10% each;
* any water on the track: the tyres for rain count too, whichever of them, with three sector goals and the lap,
  4 goals, 25% each; the better of the two sets of goals is the result. On a dry track the rain tyres count for nothing.

A goal is reached by a valid lap that is faster than its reference. With nothing driven before there is no reference
and any valid lap on that tyre reaches it. The references come from the laps of the same driver on the same circuit at the
air temperature nearest to today's (the lower one when two are equally near): every sector from its own best lap, the
lap from the best whole lap, each plus a tolerance of one second. The share of the goals reached is the share of what the driving earned that the driver keeps.
"""
import math
import re

DRY = ('S', 'M', 'H')
RAIN = ('I', 'W')
DRY_TARGETS = len(DRY) * 3 + 1
WET_TARGETS = 4

# every reference is the driver's record plus this many seconds, so a goal is reached by coming within a second of it
TOLERANCE = 1.0

PRACTICE_KINDS = "('practice','d5_fp1','d5_fp2','d5_fp3')"


def is_practice(kind):
    return kind == 'practice' or bool(re.fullmatch(r'd5_fp[123]', kind or ''))


def targets(wet):
    return WET_TARGETS if wet else DRY_TARGETS


def _degrees(air):
    return int(math.floor(float(air) + .5))


def _nearest(temps, air):
    """The temperature nearest to the air's; between two equally near ones the lower."""
    return min(temps, key=lambda t: (abs(t - air), t)) if temps else None


def _best(rows, i):
    values = [r[i] for r in rows if r[i] is not None and r[i] > 0]
    return round(min(values) + TOLERANCE, 3) if values else None


def reference(conn, player_id, track, pilot_id, air, wet=False):
    """What this driver has to beat in this session. `track` is the stored track key (laps are kept under it)."""
    found = conn.execute(
        f"""SELECT l.n, l.lap_time, l.s1, l.s2, l.s3, l.compound lc, r.compound rc, r.air, r.pits,
                   (SELECT MIN(x.n) FROM lap_log x WHERE x.run_id=l.run_id AND x.pit=1) first_pit
            FROM lap_log l JOIN runs r ON r.id=l.run_id
            WHERE r.player_id=? AND r.pilot_id=? AND r.track=? AND r.kind IN {PRACTICE_KINDS}
              AND l.valid=1 AND l.pit=0 AND l.pen=0 AND l.s1 IS NOT NULL AND l.s2 IS NOT NULL AND l.s3 IS NOT NULL""",
        (player_id, pilot_id, track, )).fetchall() if pilot_id else []
    laps = []
    for r in found:
        # laps before the log kept the tyre of each lap: the tyre of the run is known only until its first stop
        compound = r['lc'] or (r['rc'] if r['first_pit'] is None or r['n'] < r['first_pit'] else None)
        if compound in DRY or compound in RAIN:
            laps.append((compound, _degrees(r['air']), r['lap_time'], (r['s1'], r['s2'], r['s3'])))
    here = _degrees(air)
    out = {'wet': bool(wet), 'air': here, 'pilot': pilot_id, 'dry': {}, 'lap': None, 'wetref': {'sectors': None, 'lap': None}}
    dry = [x for x in laps if x[0] in DRY]
    for compound in DRY:
        mine = [x for x in dry if x[0] == compound]
        temp = _nearest({x[1] for x in mine}, here)
        pick = [x[3] for x in mine if x[1] == temp]
        out['dry'][compound] = {'air': temp, 'sectors': [_best(pick, i) for i in range(3)] if pick else None}
    temp = _nearest({x[1] for x in dry}, here)
    best = min((x[2] for x in dry if x[1] == temp), default=0) or 0
    out['lap'] = round(best + TOLERANCE, 3) if best else None
    rain = [x for x in laps if x[0] in RAIN]
    if rain:
        out['wetref'] = {'sectors': [_best([x[3] for x in rain], i) for i in range(3)], 'lap': round(min(x[2] for x in rain) + TOLERANCE, 3)}
    return out


def score(rows, ref, wet):
    """The goals the laps of a session reached. `rows` carry valid, time, sectors and compound.

    With any water on the track (`wet`) the rain tyres count as well: the session is judged by whichever of the two
    sets of goals, the dry tyres' or the rain tyres', the driver reached more of (never both added, 100% is the top).
    On a dry track the rain tyres count for nothing."""
    dry = _score(rows, ref, False)
    if not wet:
        return dry
    rain = _score(rows, ref, True)
    return rain if rain['share'] > dry['share'] else dry


def _score(rows, ref, wet):
    group = RAIN if wet else DRY
    laps = [r for r in rows if r.get('valid') and r.get('compound') in group and len(r.get('sectors') or []) == 3]
    beats = lambda value, best: best is None or value < best - 1e-9
    items = []
    if wet:
        ref_s = (ref.get('wetref') or {}).get('sectors') or [None] * 3
        for i in range(3):
            items.append(dict(sec=i, hit=any(beats(l['sectors'][i], ref_s[i]) for l in laps)))
        items.append(dict(lap=True, hit=any(beats(l['time'], (ref.get('wetref') or {}).get('lap')) for l in laps)))
    else:
        for compound in DRY:
            ref_s = ((ref.get('dry') or {}).get(compound) or {}).get('sectors') or [None] * 3
            mine = [l for l in laps if l['compound'] == compound]
            for i in range(3):
                items.append(dict(c=compound, sec=i, hit=any(beats(l['sectors'][i], ref_s[i]) for l in mine)))
        items.append(dict(lap=True, hit=any(beats(l['time'], ref.get('lap')) for l in laps)))
    hits = sum(1 for x in items if x['hit'])
    return dict(wet=bool(wet), targets=len(items), hits=hits, share=round(hits / len(items), 4), items=items)


def bot_share(rnd, pace, wet=False):
    """A bot has no laps: each goal is reached with a chance that grows with its pace."""
    n = targets(wet)
    chance = min(.95, max(.1, .3 + .5 * pace))
    return sum(1 for _ in range(n) if rnd.random() < chance) / n
