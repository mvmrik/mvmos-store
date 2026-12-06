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
    import random
    rnd = random.Random(seed)
    grid = sorted(roster, key=lambda p: -(p['skills']['pace'] * .5 + p['skills']['cornering'] * .3
                                         + p['skills']['focus'] * .2 + rnd.gauss(0, 3)))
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
        entry['fuel'] = 1
        entry['energy_cost'] = 26
    return cfg, tyres


def train(race, pilot, coach, engine):
    car = race.by_id[pilot['id']]
    entry = car['e']
    laps = [lap for lap in race.laps_by[pilot['id']][1:] if lap['valid']]
    covered = car['laps'] / race.cfg['laps']
    pace = statistics.median(lap['time'] for lap in laps) if laps else entry['target'] * 1.25
    consistency = statistics.pstdev(lap['time'] for lap in laps) / pace if len(laps) > 1 else .06
    ref = car.get('kart_stats', {})
    count = ref.get('samples', 0)
    mistakes = sum(event.get('id') == pilot['id'] and event['type'] in ('contact', 'penalty')
                   for event in race.events) + int(bool(car['dnf']))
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
        tyreCare=.65 - car['wear'] / max(.3, covered) - consistency * 4,
        wet=(ref.get('wet', 0) / max(1, ref.get('wet_samples', 0)) * 1.6 - .85
             if ref.get('wet_samples') else .5 - consistency * 13 - mistakes * .18),
        fitness=covered * 1.30 - .5 - max(0, ref.get('late_loss', 0)) / max(1, count) * 8,
        feedback=.66 - consistency * 16 - abs(1 - covered) * 1.4,
    )
    gains = {}
    for key, before in pilot['skills'].items():
        measured = metrics[key] if car['laps'] else -.55
        performance = min(1.0, max(-1.0, measured - .14 * mistakes + .30 * (covered - 1)))
        after = round(engine.capped(before, performance + coach, 25, max(before, pilot['potential'][key])), 3)
        if after != before:
            pilot['skills'][key] = after
            gains[key] = round(after - before, 3)
    return gains
