"""Junior race setup, time-based start allowance and race-derived training."""

import statistics

LIMIT = 5
REFILL = 86400
LAPS = 5
TYRE_WEAR_DISTANCE = 22000  # Soft tyres should show meaningful wear over five laps on any circuit.
WET_TYRE_WATER = .4  # Around this water depth, wets offer more grip than slicks.


def schema(conn):
    for table in ('academy_racing', 'practice_starts'):
        conn.execute(f'CREATE TABLE IF NOT EXISTS {table} '
                     '(player_id TEXT PRIMARY KEY, remaining INTEGER NOT NULL, stamp REAL NOT NULL)')


def allowance(conn, pid, now, *, practice=False):
    table = 'practice_starts' if practice else 'academy_racing'
    row = conn.execute(f'SELECT remaining,stamp FROM {table} WHERE player_id=?', (pid,)).fetchone()
    if not row:
        return LIMIT, now
    return refill(row['remaining'], row['stamp'], now)


def public_allowance(conn, pid, now, *, practice=False):
    remaining, stamp = allowance(conn, pid, now, practice=practice)
    return dict(starts=remaining, start_limit=LIMIT, start_refill=REFILL, server_time=now,
                next_start=stamp + REFILL if remaining < LIMIT else None)


def refill(remaining, stamp, now):
    ticks = int(max(0, now - stamp) // REFILL)
    remaining = min(LIMIT, remaining + ticks)
    return remaining, now if remaining == LIMIT else stamp + ticks * REFILL


def consume(conn, pid, now, *, practice=False):
    table = 'practice_starts' if practice else 'academy_racing'
    remaining, stamp = allowance(conn, pid, now, practice=practice)
    if not remaining:
        return False
    conn.execute(f'INSERT INTO {table} VALUES (?,?,?) '
                 'ON CONFLICT(player_id) DO UPDATE SET remaining=excluded.remaining,stamp=excluded.stamp',
                 (pid, remaining - 1, stamp))
    return True


def configuration(data, roster, profile, circuit, seed, weather):
    # The weakest driver starts from the front and the strongest from the back, always in that order: the slower
    # kart gets the better chance. No luck in the order, ties by id.
    grid = sorted(roster, key=lambda p: (p['skills']['pace'] * .5 + p['skills']['cornering'] * .3
                                         + p['skills']['focus'] * .2, str(p['id'])))
    positions = {p['id']: index for index, p in enumerate(grid)}
    distance = LAPS * circuit['length']
    start_water = weather['w0']
    forecast_water = (start_water + weather['w1']) / 2
    compound = 'W' if max(start_water, forecast_water) >= WET_TYRE_WATER else 'S'
    tyres = dict(id='kart', compound=compound, wear=[0, 0, 0, 0], runs=0)
    cars = []
    for p in roster:
        cars.append(dict(
            key=p['id'], view=dict(p, car_level=20, energy=100, parts=dict.fromkeys(data['PARTS'], 0)),
            setup=data['DEFAULT_SETUP'], tyre_set=tyres, tyres=[tyres], compound=compound, livery=p['livery'], crew={},
        ))
    race_engine = data['race_engine']
    cfg = race_engine.config(cars, dict(seed=seed, weather=weather, laps=LAPS, profile=profile,
                                       pace=circuit['ref']['pace'], roster=[],
                                       grid=[dict(id=p['id']) for p in grid]), data['_DIR'])
    # Keep tyre care equally visible over five laps with either compound.
    wear_scale = TYRE_WEAR_DISTANCE * race_engine.TYRES['S'][1] / (distance * race_engine.TYRES[compound][1])
    cfg.update(kart=True, fuel_rate=0, fuel_k=0, wear_scale=wear_scale,
               max_time=round(cfg['max_time'] * 1.5), wear_rates={k: v['rate'] for k, v in data['PARTS'].items()},
               wear_km=data['WEAR_KM'])
    for entry in cfg['entries']:
        entry['target'] *= 1.42
        entry['grid'] = positions[entry['id']]
        entry['kart'] = True
        entry['fuel'] = 1
        entry['energy_cost'] = 26
    return cfg, tyres


def checked_timing(engine, cfg, result, report):
    number = engine._number

    entries = {entry['id']: entry for entry in cfg['entries']}
    raw_telemetry = report.get('kart_telemetry', {})
    if not isinstance(raw_telemetry, dict):
        return None
    laps_by = {}
    telemetry = {}
    duration = result['duration']
    length = cfg['profile']['length']
    top_speed = max(cfg['profile']['speeds'])
    for row in result['classification']:
        ident = row['id']
        entry = entries[ident]
        laps = result['laps_by'].get(ident, [])
        if len(laps) != row['laps']:
            return None
        # A generous lower bound from the circuit and this kart's speed envelope.
        floor = length / (top_speed * 65 / entry['target'] * 1.5)
        clean = []
        for lap in laps:
            lap_time = number(lap.get('time'), floor, duration + .01)
            sectors = lap.get('sectors')
            pit = lap.get('pit')
            valid = lap.get('valid')
            if (lap_time is None or not isinstance(sectors, list) or len(sectors) != 3
                    or not isinstance(pit, bool) or not isinstance(valid, bool)):
                return None
            sectors = [number(value, 0, lap_time) for value in sectors]
            if None in sectors or abs(sum(sectors) - lap_time) > .01:
                return None
            clean.append(dict(time=round(lap_time, 3), sectors=sectors, valid=valid and not pit, out=False, pit=pit, pen=0))
        total = sum(lap['time'] for lap in clean)
        if total > duration + .01:
            return None
        if row['time'] is not None:
            # Laps use the interpolated crossing; classification uses the end of that simulation step.
            rounding = .0005 * (len(clean) + 1) + 1e-9
            finish_gap = row['time'] - row['penalty'] - total
            if not -rounding <= finish_gap <= engine.DT + rounding:
                return None
        laps_by[ident] = clean

        # Older open clients send timing without telemetry.
        sample = raw_telemetry.get(ident, {})
        if not isinstance(sample, dict):
            return None
        wear = number(sample.get('wear'), 0, 1)
        if wear is None:
            distance = (row['laps'] * length + 8 + entry['grid'] * 7) if row['laps'] else 0
            wear = min(1, entry.get('wear0', 0) + distance * engine.TYRES[entry['compound']][1]
                       * cfg['wear_scale'] * (1.3 - .5 * entry['care']))
        ref = sample.get('stats', {})
        if not isinstance(ref, dict):
            return None
        counts = ('corners', 'exits', 'traffic', 'wet_samples')
        samples = number(ref.get('samples'), 0, duration + cfg['lights'] + 1) or 0
        stats = {key: number(ref.get(key), 0, samples) or 0 for key in counts}
        stats['samples'] = samples
        for key, limit in zip(('braking', 'cornering', 'traction', 'reflexes', 'wet', 'late_loss'),
                              ('corners', 'corners', 'exits', 'traffic', 'wet_samples', 'samples')):
            stats[key] = number(ref.get(key), 0, stats[limit]) or 0
        mistakes = int(number(sample.get('mistakes'), 0, 20) or 0)
        telemetry[ident] = wear, stats, mistakes
    return laps_by, telemetry


def train(pilot, entry, timed_laps, race_laps, wear, ref, mistakes, result, engine):
    laps = [lap for lap in timed_laps[1:] if lap['valid']]
    covered = len(timed_laps) / race_laps
    pace = statistics.median(lap['time'] for lap in laps) if laps else entry['target'] * 1.25
    consistency = statistics.pstdev(lap['time'] for lap in laps) / pace if len(laps) > 1 else .06
    count = ref['samples']
    metrics = dict(
        reaction=(.48-entry['reaction']) * 4,
        reflexes=ref.get('reflexes', 0) / max(1, ref.get('traffic', 0)) * 1.4 - .65 if ref.get('traffic') else .55-consistency*16,
        pace=(entry['target'] / pace - .84) * 5,
        braking=ref.get('braking', 0) / max(1, ref.get('corners', 0)) * 1.5 - .82,
        cornering=ref.get('cornering', 0) / max(1, ref.get('corners', 0)) * 1.5 - .82,
        traction=ref.get('traction', 0) / max(1, ref.get('exits', 0)) * 1.8 - .9,
        consistency=.76 - consistency * 30,
        focus=covered * 1.25 - .45 - .32 * mistakes,
        composure=covered * 1.2 - .40 - .52 * mistakes,
        tyreCare=.65 - wear / max(.3, covered) - consistency * 4,
        wet=(ref.get('wet', 0) / max(1, ref.get('wet_samples', 0)) * 1.6 - .85
             if ref.get('wet_samples') else .5 - consistency * 13 - mistakes * .18),
        fitness=covered * 1.30 - .5 - max(0, ref.get('late_loss', 0)) / max(1, count) * 8,
        feedback=.66 - consistency * 16 - abs(1 - covered) * 1.4,
    )
    gains = {}
    for key, before in pilot['skills'].items():
        measured = metrics[key] if timed_laps else -.55
        performance = min(1.0, max(-1.0, measured - .14 * mistakes + .30 * (covered - 1)))
        # How the race went for this junior counts for a third: places gained against the grid (the grid is the
        # weakest first, so beating it means driving above one's level) and not finishing costs the full third.
        performance = min(1.0, max(-1.0, .7 * performance + .3 * result))
        # Juniors learn straight from racing and from nobody else: no coach, no talent ceiling, at most one point a
        # skill in a race. Nothing but 100 limits a skill.
        after = round(engine.capped(before, performance, 25), 3)
        if after != before:
            pilot['skills'][key] = after
            gains[key] = round(after - before, 3)
    return gains
