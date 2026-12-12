"""What driving on the circuit teaches a team driver.

The training hall does not raise a skill any more: it raises the skill's potential, the level the
skill may grow to (training_rules.raise_reach, stored as `reach`). Driving turns that potential into skill.

Every session on the circuit is judged on its own driving, whatever potential the driver has: each skill
gets a quality from 0 to 1 from what the laps show, times the share of a full run (FULL_LAPS flying laps),
times the coach (up to 2x with a coach of level 100). That is what the driving earned, at most 1 point a
skill before the coach. The driver then receives as much of it as his potential still allows; the rest is
reported as lost, so a weak week in the hall shows up as driving that could not be used.
"""
import statistics

FULL_LAPS = 8          # flying laps that make a full run on the circuit
WET_WATER = .3         # mm of water from which a lap counts as driven in the wet
LONG_STINT = 8         # clean laps in a row on one set of tyres for the full tyre-care credit
SESSION_LAPS = 12      # laps a driver must last for the full fitness credit


def _clamp(value):
    return min(1.0, max(0.0, value))


def _stints(rows):
    """Longest run of clean laps in a row, broken by a pit stop or a lap that did not count."""
    best = run = 0
    for row in rows:
        if row['out'] or row['pit']:
            run = 0
            continue
        run = run + 1 if row['valid'] else 0
        best = max(best, run)
    return best


def quality(rows, *, race=False, spins=0, crash=False, contacts=0, reaction=None, water=0.0):
    """Every skill's quality of driving in this session, from 0 to 1, and the share of a full run.

    `rows` are the settled laps (time, valid, out, pit, sectors and the optional per-lap `drive` details).
    """
    flying = [r for r in rows if not r['out'] and not r['pit']]
    clean = [r for r in flying if r['valid']]
    if not flying:
        return {}, 0.0
    count = len(flying)
    clean_share = len(clean) / count
    slips = sum(1 for r in flying if (r.get('drive') or {}).get('slip')) + contacts
    slip_rate = min(1.0, slips / count)
    # Driving cleanly is the base of every skill: laps that count and no mistakes in them.
    base = _clamp(.6 * clean_share + .4 * (1 - slip_rate) - .2 * spins - (.5 if crash else 0))
    times = [r['time'] for r in clean]
    if len(times) >= 2:
        best = min(times)
        ideal = sum(min(r['sectors'][i] for r in clean) for i in range(3))
        pace = _clamp(1 - (best / max(ideal, 1e-6) - 1) / .025)
    else:
        pace = 0.0
    if len(times) >= 3:
        mean = statistics.fmean(times)
        consistency = _clamp(1 - (statistics.pstdev(times) / mean - .004) / .02)
    else:
        consistency = 0.0
    details = [r.get('drive') or {} for r in flying]
    per_lap = lambda key: statistics.fmean(min(30.0, max(0.0, d.get(key, 0.0))) for d in details)
    lock = per_lap('lock')
    wheelspin = per_lap('spin')
    understeer = statistics.fmean(abs(max(-1.0, min(1.0, d.get('us', 0.0)))) for d in details)
    wet_laps = [r for r in flying if (r.get('drive') or {}).get('water', water) >= WET_WATER]
    wet_clean = sum(1 for r in wet_laps if r['valid'])
    late = flying[len(flying) * 2 // 3:]
    late_slips = sum(1 for r in late if (r.get('drive') or {}).get('slip') or not r['valid'])
    fade = late_slips / len(late) if late else 0.0
    q = dict(
        pace=.5 * base + .5 * pace,
        braking=.6 * base + .4 * _clamp(1 - lock / .4),
        cornering=.6 * base + .4 * _clamp(1 - understeer / .04),
        traction=.6 * base + .4 * _clamp(1 - wheelspin / 6),
        consistency=.3 * base + .7 * consistency,
        focus=_clamp(clean_share - .25 * slip_rate - .15 * spins),
        composure=_clamp(1 - .3 * spins - (.6 if crash else 0) - .4 * slip_rate) * (1 if race else .8),
        tyreCare=base * _clamp(_stints(rows) / LONG_STINT),
        wet=base * _clamp(len(wet_laps) / FULL_LAPS) * (wet_clean / len(wet_laps)) if wet_laps else 0.0,
        fitness=_clamp(count / SESSION_LAPS) * _clamp(1 - fade) * (0 if crash else 1),
        feedback=_clamp(count / FULL_LAPS) * (.7 + .3 * base),
        # a standing start is only in the race
        reaction=_clamp(.35 + (.48 - reaction) * 2) * (.5 + .5 * base) if race and reaction is not None else 0.0,
    )
    # the reflexes are what the driver does among other cars: in the race, and a little in the busy sessions
    q['reflexes'] = (.5 + .5 * base) * _clamp(1 - .35 * contacts) if race else .5 * base
    return {k: round(_clamp(v), 4) for k, v in q.items()}, _clamp(count / FULL_LAPS)


def points(q, share, coach):
    """Quality times the share of a full run times the coach: at most 1 a skill, up to 2 with a coach of 100."""
    factor = _clamp(share) * (1 + max(0.0, min(1.0, coach)))
    return {k: round(v * factor, 3) for k, v in q.items() if v * factor >= .001}


def earned(rows, coach, **context):
    """The points this session's driving earned for each skill, before the potential is applied."""
    q, share = quality(rows, **context)
    return points(q, share, coach)


def bot_quality(skills, rnd, *, race=False, wet=False, crash=False):
    """A bot has no laps to look at: its day form and its own steadiness give every skill a quality."""
    steady = (skills.get('consistency', 50) + skills.get('focus', 50)) / 200
    form = rnd.gauss(.1, .15)
    q = {k: _clamp(rnd.gauss(.35 + .3 * steady + form, .15)) for k in skills}
    if not wet:
        q['wet'] = 0.0
    if not race:
        q['reaction'] = 0.0
        q['reflexes'] = .5 * q.get('reflexes', 0.0)
    if crash:
        q = {k: v * .3 for k, v in q.items()}
        q['fitness'] = 0.0
    return {k: round(v, 4) for k, v in q.items()}


def realize(profile, earned_points):
    """Turn earned points into skill as far as the potential (`reach`) allows. Returns (gained, lost) per skill."""
    gained, lost = {}, {}
    reach = profile.get('reach') or {}
    for key, value in earned_points.items():
        if key not in profile['skills']:
            continue
        skill = profile['skills'][key]
        room = max(0.0, float(reach.get(key, skill)) - skill)
        got = round(min(value, room), 3)
        if got > 0:
            profile['skills'][key] = round(min(100.0, skill + got), 3)
            gained[key] = got
        if value - got >= .001:
            lost[key] = round(value - got, 3)
    return gained, lost
