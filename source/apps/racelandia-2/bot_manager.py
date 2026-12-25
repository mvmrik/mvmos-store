"""The computer teams run their teams by the player's rules: the computer only makes the decisions.

A computer team keeps, inside the career world, the same things the player's team has: two cars with eight parts and
their fitted designs, a research lab with a production line (parts_lab), a warehouse of spare parts, a training hall
whose slots recharge, drivers with energy, specialists and pit crews who are people with salaries, sponsor contracts,
reputation and a loan. Every price, limit and formula comes from the modules the player's team uses; nothing here is
cheaper, faster or free for the computer.

Where the player plays a mini game or drives, the computer gets a result drawn around a decent, not perfect, effort.
"""
import math

D = None


def bind(context):
    global D
    D = context


MODEL = 2
DAY = 86400
RESERVE = 250_000
# The specialists whose work matters to a team that does not drive in the browser: the coach (training points),
# the doctor (recovery), the manager (sponsors, hall discount), the scout (juniors) and the chief mechanic (who
# tells the lab how far a research can safely be pushed). The others only give the player information on screen.
USEFUL_ROLES = ('coach', 'doctor', 'manager', 'scout', 'mechanic')
# A computer team's own circuit is the plainest one the player could draw: the shortest length, the narrowest
# width and a few corners, priced by the player's own formula.
PLAIN_CIRCUIT = dict(length=5000.0, corners=8, tight=2)
PLAIN_WIDTH = 12
OLD_HOME_COST = 500_000
OLD_CAR_LEVEL_PRICE, OLD_ENGINE_STEP_PRICE = 75_000, 50_000


def _cw():
    return D['career_world']


def _rng(world, *parts):
    return _cw().rng(world, *parts)


def _record(conn, d, world, team_id, at, kind, **details):
    _cw().activity(conn, d, world, team_id, at, kind, **details)


def circuit_cost():
    return D['tracks'].build_cost(PLAIN_CIRCUIT, PLAIN_WIDTH)


# ── the state, in the player's shape ────────────────────────────────────────

def _new_car(wear=0.0, tyres=None):
    return dict(level=20, parts={p: round(float(wear), 4) for p in D['PARTS']}, fitted={}, practice_tyres=tyres or {})


def ensure(world, team_id, team, now):
    """Bring an older computer team to the player's model, once. What it bought under the old rules (car levels,
    engine steps, a cheap circuit) is settled at the player's prices, and the free pit crew is gone."""
    if team.get('model') == MODEL:
        return False
    rnd = _rng(world, 'bot model', team_id)
    specialists = D['specialists']
    refund = 0
    cars = team.pop('cars', None) or [dict(level=team.pop('car', 20), engine=team.pop('engine', 0), wear=0) for _ in range(2)]
    new = []
    for car in cars:
        if 'parts' in car:
            new.append(car)
            continue
        refund += max(0, int(car.get('level', 20)) - 20) * OLD_CAR_LEVEL_PRICE
        refund += int(round(float(car.get('engine', 0)) / .25)) * OLD_ENGINE_STEP_PRICE
        new.append(_new_car(car.get('wear', 0), car.get('practice_tyres')))
    team['cars'] = new
    staff = {}
    for role in ('coach', 'scout', 'mechanic'):
        level = float(team.pop(role, 0) or 0)
        if level:
            p = specialists.person(rnd, now)
            p.update(level=round(level, 1), potential=round(max(p['potential'], level), 1))
            staff[role] = p
    team['staff'] = staff
    team.pop('crew', None)
    team['crews'] = [{} for _ in team['cars']]
    team['lab'] = D['parts_lab'].new_lab()
    team['warehouse'] = dict(seq=0, parts=[])
    team['hall'] = dict(limit=D['training_rules'].BASE_CAPACITY, recovery_level=0, recovery_base_hours=4,
                        recovery_upgrade_at=0, recoveries=[])
    old = team.pop('sponsor', None)
    team['sponsors'] = []
    if old and old.get('until', 0) > now:
        variants = D['sponsors'].VARIANTS
        variant = min(range(len(variants)), key=lambda i: abs(variants[i][0] - old['daily']))
        team['sponsors'].append(_contract(0, variant, old['daily'], variants[variant][2], old['until'] - 30 * DAY, now))
    team['reputation'] = dict(races=0, points=0, podiums=0)
    if team.get('home') is True:
        team['home'] = dict(cost=circuit_cost())
        refund -= team['home']['cost'] - OLD_HOME_COST
    team['balance'] += refund
    for pilot in team['senior']:
        pilot.setdefault('energy', 100)
        pilot.setdefault('energy_ts', now)
    team['payroll_at'] = now - DAY
    team['model'] = MODEL
    return True


# ── what the specialists do (specialists.py, for a team kept in the world) ──

def _alive(team, role, now):
    p = team.get('staff', {}).get(role)
    return p if p and D['specialists'].years_left(p, now) > 0 else None


def level(team, role, now):
    p = _alive(team, role, now)
    return float(p['level']) if p else None


def coach(team, now):
    lv = level(team, 'coach', now)
    return lv / 100.0 if lv else 0.0


def regen(team, now):
    lv = level(team, 'doctor', now)
    return D['ENERGY_REGEN'] / (1 - lv / 200.0) if lv else D['ENERGY_REGEN']


def scout_cap(team, now):
    lv = level(team, 'scout', now)
    return max(D['specialists'].NO_SCOUT_CAP, lv) if lv else D['specialists'].NO_SCOUT_CAP


def sponsor_factor(team, now):
    lv = level(team, 'manager', now)
    return 1.0 + lv / 100.0 if lv else 1.0


def hall_discount(team, now):
    return int(min(100, max(0, level(team, 'manager', now) or 0)) / 4)


def energy(team, who, now):
    """Energy comes back with time for drivers, crews and specialists alike, faster with a doctor."""
    who['energy'] = min(100.0, who.get('energy', 100) + max(0, now - who.get('energy_ts', now)) * regen(team, now))
    who['energy_ts'] = max(now, who.get('energy_ts', now))
    return who['energy']


def spend_energy(team, who, amount, now):
    energy(team, who, now)
    who['energy'] = max(0.0, who['energy'] - amount)


# ── the cars ─────────────────────────────────────────────────────────────────

def fitted_stats(lab, fitted):
    pl = D['parts_lab']
    return {p: pl.design_of(lab, p, (fitted or {}).get(p, pl.stock_id(p)))['stats'] for p in D['PARTS']}


def car_value(lab, fitted, parts_wear, level=20):
    """The strength of a car in the league's timing, the same for every team: its fitted designs and its wear."""
    pace = D['parts_lab'].car_mods(fitted_stats(lab, fitted))['pace']
    tracks = D['tracks']
    wear = sum(parts_wear.values()) / len(parts_wear) if parts_wear else 0
    return level + pace * tracks.AI_LAP_BASE / tracks.AI_LAP_PER_CAR - wear * 8, wear


def bot_car_value(team, index):
    car = team['cars'][index]
    return car_value(team['lab'], car['fitted'], car['parts'], car.get('level', 20))


def wear_car(team, index, km, *, race=False):
    """The player's wear per part (apex_data.PARTS rates over WEAR_KM), with what the fitted design does to it."""
    car = team['cars'][index]
    mods = D['parts_lab'].car_mods(fitted_stats(team['lab'], car['fitted']))['wear']
    for part, info in D['PARTS'].items():
        add = info['rate'] * km / D['WEAR_KM'] * mods.get(part, 1) * (1.12 if race else 1)
        car['parts'][part] = round(min(1.0, car['parts'][part] + add), 4)


def crew_of(team, index, now):
    """{position: profile} with today's energy, as the race engine expects it."""
    crews = team.get('crews') or []
    crew = crews[index] if index < len(crews) else {}
    rate = regen(team, now)
    return {p: D['crew'].member_at(m, now, rate) for p, m in crew.items() if m}


# ── money ────────────────────────────────────────────────────────────────────

def daily_expenses(team, now):
    tracks = D['tracks']
    total = sum(D['team'].salary(p) for p in team['senior']) + len(team['cars']) * 2400
    total += sum(D['crew'].salary(m) for crew in team.get('crews', ()) for m in crew.values() if m)
    total += sum(D['specialists'].salary(p, now) for role in team.get('staff', {}) if (p := _alive(team, role, now)))
    if isinstance(team.get('home'), dict):
        seats = team.get('seats', {})
        seats_cost = tracks.seats_cost({key: seats.get(key, 0) for key in tracks.SEAT_COST})
        total += tracks.maintenance_per_day(dict(cost=team['home']['cost'], seats_cost=seats_cost))
    return total


def _contract(slot, variant, daily, bonus, started, now):
    sponsors = D['sponsors']
    return dict(slot=slot, variant=variant, name=sponsors.BRANDS[slot * 3 + variant], daily=int(daily), bonus=int(bonus),
                goal=sponsors.VARIANTS[variant][3], started=started, expires=started + sponsors.TERM,
                paid_at=max(started, min(now, started + sponsors.TERM) - DAY) if started < now else started, bonus_at=0)


def _tier(team):
    rep = team.get('reputation') or {}
    return D['sponsors']._tier(dict(license_unlocked=team.get('division') is not None),
                               rep.get('races', 0), rep.get('points', 0), rep.get('podiums', 0))


def _sign_sponsors(conn, d, world, team_id, team, at):
    """The player's offers: the same three kinds per slot, scaled by reputation and the manager."""
    sponsors = D['sponsors']
    tier = _tier(team)
    used = {c['slot'] for c in team['sponsors'] if c['expires'] > at}
    rep = team.get('reputation') or {}
    scoring = rep.get('races', 0) >= 3 and rep.get('points', 0) / max(1, rep['races']) >= 4
    signed = False
    for slot in range(min(3, 1 + tier)):
        if slot in used:
            continue
        variant = 1 if scoring or team['balance'] < 2 * RESERVE else 0
        daily, advance, bonus, _ = sponsors.VARIANTS[variant]
        scale = sponsors.TIER_SCALE[tier] * sponsors.SLOT_SCALE[slot] * sponsor_factor(team, at)
        team['sponsors'].append(_contract(slot, variant, daily * scale, bonus * scale, at, at))
        if advance:
            _cw()._money(conn, d, world, team_id, int(advance * scale), 'sponsor')
        signed = True
    if signed:
        _record(conn, d, world, team_id, at, 'sponsor')


def _accrue(conn, d, world, team_id, team, at):
    """Every whole day: sponsor money in, salaries, cars, crews, specialists and the circuit out, then the loan."""
    for c in team['sponsors']:
        days = int(max(0, min(at, c['expires']) - c['paid_at']) // DAY)
        if days:
            team['balance'] += days * c['daily']
            c['paid_at'] += days * DAY
    team['sponsors'] = [c for c in team['sponsors'] if c['expires'] > at or c['paid_at'] < c['expires']]
    days = int(max(0, at - team.get('payroll_at', at - DAY)) // DAY)
    if days:
        team['balance'] -= days * daily_expenses(team, at)
        team['payroll_at'] = team.get('payroll_at', at - DAY) + days * DAY
    loan = team.get('loan')
    while loan and loan['next_due'] <= at and loan['plan']:
        team['balance'] -= loan['payment']
        loan['principal'] -= loan['plan'].pop(0)
        loan['next_due'] += DAY
    if loan and not loan['plan']:
        team.pop('loan')


def _borrow(conn, d, world, team_id, team, at):
    """A team in the red borrows like the player: what half of its daily surplus can repay in 30 days, at least the
    emergency amount, at the player's rate."""
    loans = D['loans']
    if team['balance'] >= 0 or team.get('loan'):
        return
    income = sum(c['daily'] for c in team['sponsors'] if c['expires'] > at)
    surplus = max(0, income - daily_expenses(team, at)) // 2
    days = 30
    limit = min(loans.MAXIMUM, max(loans.EMERGENCY_LIMIT, loans._principal_limit(surplus, days, loans.ANNUAL_RATE)))
    cash = min(limit, max(loans.MINIMUM, -team['balance'] + RESERVE // 5))
    if cash < loans.MINIMUM:
        return
    schedule = loans._schedule(int(cash), days, loans.ANNUAL_RATE)
    team['loan'] = dict(principal=int(cash), payment=schedule[0]['payment'], plan=[row['principal'] for row in schedule],
                        next_due=at + DAY)
    team['balance'] += int(cash)
    _record(conn, d, world, team_id, at, 'loan', amount=int(cash))


# ── people: specialists and the pit crew, hired from the same weekly offers ──

def _week(at):
    return int(at // D['RECRUIT_INTERVAL'])


def _staff_offers(world, team_id, role, at):
    rnd = _rng(world, 'staff offers', team_id, role, _week(at))
    return [D['specialists'].person(rnd, at, name='') for _ in range(D['specialists'].OFFERS_PER_ROLE)]


def _crew_offers(world, team_id, index, position, at):
    rnd = _rng(world, 'crew offers', team_id, index, position, _week(at))
    return [D['crew'].person(rnd, name='') for _ in range(D['crew'].OFFERS_PER_POSITION)]


def _affordable(team, at, cost, daily):
    """A purchase that leaves the reserve and that the sponsors can still carry."""
    income = sum(c['daily'] for c in team['sponsors'] if c['expires'] > at)
    return team['balance'] - cost >= RESERVE * 2 and income >= daily_expenses(team, at) + daily - 2000


def _hire(conn, d, world, team_id, team, at):
    specialists, crew = D['specialists'], D['crew']
    staff = team.setdefault('staff', {})
    for role in list(staff):
        if not _alive(team, role, at):
            staff.pop(role)
    for role in USEFUL_ROLES:
        if role in staff:
            continue
        offers = sorted(_staff_offers(world, team_id, role, at),
                        key=lambda o: specialists.worth(o, at) / max(1, specialists.price(o, at)), reverse=True)
        for o in offers:
            cost = specialists.price(o, at)
            if _affordable(team, at, cost, specialists.salary(o, at)):
                o.update(D['name_source'].person(_rng(world, 'staff name', team_id, role, at)), energy=100, energy_ts=at, trainings=0)
                staff[role] = o
                team['balance'] -= cost
                _record(conn, d, world, team_id, at, 'hire', role=role)
                return
        return
    hired = 0
    for index, members in enumerate(team['crews']):
        for position in crew.ORDER:
            if members.get(position) or hired >= 2:
                continue
            offers = sorted(_crew_offers(world, team_id, index, position, at),
                            key=lambda o: crew.level(o, position) / max(1, crew.hire_price(o)), reverse=True)
            for o in offers:
                if _affordable(team, at, crew.hire_price(o), crew.salary(o)):
                    o.update(D['name_source'].person(_rng(world, 'crew name', team_id, index, position, at)))
                    members[position] = dict(name=o['name'], name_identity=o.get('name_identity'), age=o['age'],
                                             skills=o['skills'], potential=o['potential'], energy=100, energy_ts=at,
                                             trainings=0)
                    team['balance'] -= crew.hire_price(o)
                    hired += 1
                    break
    if hired:
        _record(conn, d, world, team_id, at, 'hire_crew')


# ── the training hall: the same slots, recharge and prices as the player's ──

def _hall(team, at):
    h = team['hall']
    h['recoveries'] = [r for r in h['recoveries'] if r[0] > at]
    return h


def _hall_step(h):
    rules = D['training_rules']
    return rules.recharge_seconds(h['recovery_level'], rules.hall_base_hours(h['recovery_level'], h.get('recovery_base_hours')))


def _hall_take(team, at):
    h = _hall(team, at)
    if len(h['recoveries']) >= h['limit']:
        return False
    step = _hall_step(h)
    h['recoveries'].append([(h['recoveries'][-1][0] if h['recoveries'] else at) + step, step])
    return True


def _clip(value, low, high):
    return max(low, min(high, value))


def _train(conn, d, world, team_id, team, at, rnd):
    """Every free slot is used, like a player who comes back to the hall: drivers first, then the crew and the staff.
    Each session costs the person's energy (30), as for the player."""
    rules, crew, specialists = D['training_rules'], D['crew'], D['specialists']
    done = 0
    people = []
    for pilot in sorted(team['senior'], key=_cw().overall, reverse=True)[:len(team['cars'])]:
        people.append(('pilot', pilot))
    for members in team['crews']:
        for position, m in members.items():
            if m:
                people.append(('crew', (position, m)))
    for role in USEFUL_ROLES:
        if _alive(team, role, at):
            people.append(('staff', team['staff'][role]))
    for _ in range(3):
        for kind, who in people:
            target = who[1] if kind == 'crew' else who
            cost = rules.ENERGY if kind == 'pilot' else crew.TRAIN_ENERGY if kind == 'crew' else specialists.TRAIN_ENERGY
            if energy(team, target, at) < cost or not _hall_take(team, at):
                continue
            spend_energy(team, target, cost, at)
            if kind == 'pilot':
                # the hall prepares the skill with the most room to grow: its potential
                levels = rules.reach(target)
                key = min(levels, key=lambda k: levels[k] - target['skills'][k] + rnd.uniform(0, 3))
                rules.raise_reach(target, key, _clip(rnd.gauss(.36, .3), -1, 1) + coach(team, at))
                target['trainings'] = target.get('trainings', 0) + 1
            elif kind == 'crew':
                position, member = who
                group = crew.POSITIONS[position][0]
                training = next(k for k, (g, _, _) in crew.TRAINING.items() if g == group)
                crew.apply_training(member, training, _clip(rnd.gauss(.68, .15), 0, 1))
            else:
                specialists.apply_training(target, _clip(rnd.gauss(.68, .15), 0, 1))
            done += 1
    if done:
        _record(conn, d, world, team_id, at, 'training')


def _upgrade_hall(conn, d, world, team_id, team, at):
    rules = D['training_rules']
    h = _hall(team, at)
    discount = hall_discount(team, at)
    options = []
    capacity = rules.hall_capacity_price(h['limit'])
    if capacity:
        options.append(('capacity', (capacity * (100 - discount) + 99) // 100))
    if at >= h.get('recovery_upgrade_at', 0):
        options.append(('recovery', (rules.hall_recovery_price(h['recovery_level']) * (100 - discount) + 99) // 100))
    if not options:
        return
    kind, price = min(options, key=lambda o: o[1])
    if team['balance'] - price < 1_500_000:
        return
    if kind == 'capacity':
        h['limit'] += 1
    else:
        step = _hall_step(h)
        h['recovery_base_hours'] = rules.hall_base_hours(h['recovery_level'], h.get('recovery_base_hours'))
        h['recovery_level'] += 1
        ratio = _hall_step(h) / step
        h['recoveries'] = [[at + (ready - at) * ratio, duration * ratio] for ready, duration in h['recoveries']]
        h['recovery_upgrade_at'] = at + (8 + 4 * (h['recovery_level'] - 1)) * 3600
    team['balance'] -= price
    _record(conn, d, world, team_id, at, 'hall')


# ── the lab, the production line and the garage ─────────────────────────────

_BEST = {}


def _best_design(lab, fitted, part):
    """The design of the part that gives the car the most pace with the rest of what is fitted."""
    key = (id(lab), len(lab['designs']), part, tuple(sorted((fitted or {}).items())))
    if key not in _BEST:
        _BEST[key] = _find_best(lab, fitted, part)
    return _BEST[key]


def _find_best(lab, fitted, part):
    pl = D['parts_lab']
    best, best_pace = None, None
    for g in pl.designs_of(lab, part):
        stats = fitted_stats(lab, dict(fitted, **{part: g['id']}))
        pace = pl.car_mods(stats)['pace']
        if best_pace is None or pace > best_pace + 1e-9:
            best, best_pace = g, pace
    return best, best_pace


def _target(team, team_id, at, part, base, rnd):
    """The settings a team asks for, by the player's own rules: with a chief mechanic it moves toward the zones he
    advises (the same zones the player sees), without one it guesses a couple of settings."""
    pl = D['parts_lab']
    params = pl.params_of(base, part)
    target = dict(params)
    lv = level(team, 'mechanic', at)
    zones = pl.hints(part, base, lv, str(team_id))
    if zones:
        moves = []
        for key, (lo, hi, mid) in zones.items():
            if abs(mid - params[key]) > 3:
                moves.append((key, mid - params[key]))
        rnd.shuffle(moves)
        left = pl.MAX_TOTAL_MOVE
        for key, gap in moves[:rnd.randint(3, 5)]:
            step = int(round(max(-pl.MAX_MOVE, min(pl.MAX_MOVE, gap)) * rnd.uniform(.6, 1.0)))
            step = max(-left, min(left, step))
            target[key] = max(pl.PARAM_MIN, min(pl.PARAM_MAX, params[key] + step))
            left -= abs(step)
    else:
        for key in rnd.sample(list(params), 2):
            target[key] = max(pl.PARAM_MIN, min(pl.PARAM_MAX, params[key] + rnd.choice((-1, 1)) * rnd.randint(3, 8)))
    return target, lv


def weekend_lock(world, team_id, team):
    """The designs a car started the race weekend with; nothing better in any segment may be fitted before the race."""
    if not _cw().team_weekend(world, team_id):
        return None
    week = (world.get('weekend') or {}).get('week')
    lock = team.get('weekend_lock')
    if not lock or lock.get('week') != week:
        lock = dict(week=week, cars=[dict(car['fitted']) for car in team['cars']])
        team['weekend_lock'] = lock
    return lock


def _may_fit(world, team_id, team, index, part, design):
    lock = weekend_lock(world, team_id, team)
    if not lock:
        return True
    pl = D['parts_lab']
    base = lock['cars'][index].get(part, pl.stock_id(part))
    return not D['_design_beats'](team['lab'], part, design, base)


def _fit(team, index, unit):
    car = team['cars'][index]
    w = team['warehouse']
    part = unit['part']
    w['parts'].remove(unit)
    w['seq'] += 1
    w['parts'].append(dict(id=f"u{w['seq']}", part=part, design=car['fitted'].get(part, D['parts_lab'].stock_id(part)),
                           wear=car['parts'][part]))
    car['parts'][part] = unit['wear']
    car['fitted'][part] = unit['design']


def _garage(conn, d, world, team_id, team, at, rnd):
    pl, parts = D['parts_lab'], D['PARTS']
    lab, w = team['lab'], team['warehouse']
    _BEST.clear()
    pl.advance(lab, w, at)
    r = lab.get('research')
    if r and r.get('status') == 'ready':
        # accept a report that gives either car more pace than what it has now
        trial = dict(lab, designs=lab['designs'] + [dict(id='trial', part=r['part'], ver=0, stats=r['report']['after'])])
        better = any(pl.car_mods(fitted_stats(trial, dict(car['fitted'], **{r['part']: 'trial'})))['pace']
                     > pl.car_mods(fitted_stats(lab, car['fitted']))['pace'] + 1e-6 for car in team['cars'])
        if better:
            part = r['part']
            ver = max(lab['next_ver'].get(part, 2), 2)
            lab['next_ver'][part] = ver + 1
            lab['designs'].append(dict(id=f'{part}-{ver}', part=part, ver=ver, stats=r['report']['after'], base=r['base'], params=r['report'].get('params_after'), at=at))
        lab['research'] = None
        _record(conn, d, world, team_id, at, 'design_accept' if better else 'design_reject', part=part if better else r['part'])
    # fit the best built part, a better design or a fresher unit of the same design
    fitted_any = None
    for index, car in enumerate(team['cars']):
        for part in parts:
            current = car['fitted'].get(part, pl.stock_id(part))
            best, _ = _best_design(lab, car['fitted'], part)
            for unit in sorted([u for u in w['parts'] if u['part'] == part], key=lambda u: u['wear']):
                upgrade = unit['design'] == best['id'] and best['id'] != current
                fresher = unit['design'] == current and unit['wear'] + .25 < car['parts'][part]
                if (upgrade or fresher) and unit['wear'] < .5 and _may_fit(world, team_id, team, index, part, unit['design']):
                    _fit(team, index, unit)
                    fitted_any = part
                    break
    if fitted_any:
        _record(conn, d, world, team_id, at, 'fit', part=fitted_any)
    # repair what is worn (the player's price: a share of building that design, in proportion to the wear)
    repaired = None
    for car in team['cars']:
        for part, wear in car['parts'].items():
            if .55 <= wear < .999:
                stats = fitted_stats(lab, car['fitted'])[part]
                cost = int(round(D['REPAIR_SHARE'] * pl.unit_cost(part, stats, parts[part]['new']) * max(.25, wear) / 100.0) * 100)
                if team['balance'] - cost >= RESERVE:
                    team['balance'] -= cost
                    car['parts'][part] = round(wear * D['REPAIR_KEEPS'], 4)
                    repaired = part
    if repaired:
        _record(conn, d, world, team_id, at, 'repair_part', part=repaired)
    # sell what is no use any more: the old designs and the worn units
    keep = {(car['fitted'].get(p, pl.stock_id(p))) for car in team['cars'] for p in parts}
    for unit in list(w['parts']):
        if unit['wear'] >= .5 or unit['design'] not in keep and not any(
                unit['design'] == _best_design(lab, car['fitted'], unit['part'])[0]['id'] for car in team['cars']):
            w['parts'].remove(unit)
            price = pl.unit_cost(unit['part'], pl.design_of(lab, unit['part'], unit['design'])['stats'], parts[unit['part']]['new'])
            team['balance'] += D['resale_value'](price, unit['wear'])
    # order production: the best design for a car that does not have it, or a spare for a broken part
    ordered = None
    waiting = {(o['part'], o['design']) for o in lab['queue']}
    stocked = {(u['part'], u['design']) for u in w['parts']}
    for car in team['cars']:
        for part in parts:
            best, _ = _best_design(lab, car['fitted'], part)
            current = car['fitted'].get(part, pl.stock_id(part))
            need = best['id'] != current or car['parts'][part] >= .999
            if not need or (part, best['id']) in waiting or (part, best['id']) in stocked:
                continue
            if len(lab['queue']) >= pl.MAX_QUEUE:
                break
            qty = sum(1 for c in team['cars'] if _best_design(lab, c['fitted'], part)[0]['id'] == best['id']
                      and (c['fitted'].get(part, pl.stock_id(part)) != best['id'] or c['parts'][part] >= .999))
            qty = max(1, min(pl.MAX_BATCH, qty))
            cost = pl.unit_cost(part, best['stats'], parts[part]['new']) * qty
            if team['balance'] - cost < RESERVE * 2:
                continue
            per = pl.build_seconds(part, best.get('ver', 1), best['stats'])
            start = max([at] + [o['start'] + o['qty'] * o['per_unit'] for o in lab['queue']])
            lab['seq'] += 1
            lab['queue'].append(dict(id=lab['seq'], part=part, design=best['id'], qty=qty, delivered=0, start=start,
                                     per_unit=per, done_at=start + qty * per))
            team['balance'] -= cost
            waiting.add((part, best['id']))
            ordered = part
    if ordered:
        _record(conn, d, world, team_id, at, 'parts_order', part=ordered)
    # start a research: the part whose step brings the most pace for its price
    if not lab.get('research'):
        options = []
        for part in parts:
            cost = pl.research_cost(lab, part)
            if team['balance'] - cost < 1_000_000:
                continue
            if len([g for g in lab['designs'] if g['part'] == part]) >= pl.MAX_DESIGNS:
                continue
            fitted = team['cars'][0]['fitted']
            base, before = _best_design(lab, fitted, part)
            target, skill = _target(team, team_id, at, part, base, rnd)
            if target == pl.params_of(base, part):
                continue
            # a team does not know what a research will find: it favours the cheap parts it has researched least
            options.append((rnd.uniform(.5, 1.5) / cost / (1 + max(0.0, pl.efficiency(base['stats']) - 100) / 40), part, base, target, skill, cost))
        if options:
            _, part, base, target, skill, cost = max(options, key=lambda o: o[0])
            lab['research'] = dict(part=part, base=base['id'], target=target, skill=skill, gen=lab['done'].get(part, 0), salt=str(team_id), cost=cost, started=at,
                                   done_at=at + pl.research_seconds(lab, part), seed=rnd.getrandbits(40), status='running')
            lab['done'][part] = lab['done'].get(part, 0) + 1
            team['balance'] -= cost
            _record(conn, d, world, team_id, at, 'research', part=part)


# ── the weekend ──────────────────────────────────────────────────────────────

def league_session(world, team_id, team, row, key, km, at):
    """What an official session costs a computer car: the drivers' energy, as for the player, and the parts' wear."""
    car_index = next((i for i, p in enumerate(_cw()._bot_senior(team)) if p['id'] == row['id']), None)
    pilot = next((p for p in team['senior'] if p['id'] == row['id']), None)
    if pilot is not None:
        apex = D
        laps = row.get('laps') or 0
        base = (apex['QUALIFY_ENERGY'] if key == 'qualifying'
                else apex['energy_cost']('race', laps) if key == 'race' else apex['energy_cost']('practice', 8) * 3)
        spend_energy(team, pilot, D['training_rules'].driving_energy(base, pilot['skills']['fitness']), at)
    if car_index is not None and car_index < len(team['cars']):
        wear_car(team, car_index, km, race=key == 'race')


def tyre_return(team, laps, length_m):
    """The 20 sets of each car go back after the race like the player's: a set still at 100% at the new price, the
    used ones at what they would sell for. The computer's cars use the sets one after another on mediums."""
    season = D['season']
    rate = D['race_engine'].TYRES['M'][1]
    sets = sum(count for _, count in season.SETS)
    care = sum(p['skills']['tyreCare'] for p in _cw()._bot_senior(team)) / max(1, len(_cw()._bot_senior(team)))
    cars = max(1, len(_cw()._bot_senior(team)))
    used = laps / cars * length_m * rate * (1.3 - .5 * care / 100)
    whole = min(sets, int(used))
    part = used - whole
    left = sets - whole
    total = 0
    if left and part > 0:
        total += D['resale_value'](season.TYRE_SET_PRICE, part)
        left -= 1
    total += left * season.TYRE_SET_PRICE
    return total * cars


def race_result(team, row, at):
    """Reputation and the sponsors' bonuses, by the player's rules (sponsors.result)."""
    finished = not row.get('dnf')
    points = row.get('points', 0) if finished else 0
    podium = finished and row.get('position', 99) <= 3
    rep = team.setdefault('reputation', dict(races=0, points=0, podiums=0))
    rep['races'] += int(finished)
    rep['points'] += points
    rep['podiums'] += int(podium)
    total = 0
    for c in team.get('sponsors', ()):
        if not (c['started'] <= at < c['expires']):
            continue
        success = finished if c['goal'] == 'finish' else points > 0 if c['goal'] == 'points' else finished and row.get('position', 99) <= 10
        if success and (not c.get('bonus_at') or at - c['bonus_at'] >= DAY):
            total += c['bonus']
            c['bonus_at'] = at
    return total


# ── the day of a computer team ───────────────────────────────────────────────

def manage_money(conn, d, world, team_id, team, at):
    """The day's money, as the player's team has it, and the sponsors and loan that keep it going."""
    _accrue(conn, d, world, team_id, team, at)
    _sign_sponsors(conn, d, world, team_id, team, at)
    _borrow(conn, d, world, team_id, team, at)


def manage_team(conn, d, world, team_id, team, at, rnd):
    """Everything else a player does with the team in a day: the garage and the lab, hiring, the hall."""
    _garage(conn, d, world, team_id, team, at, rnd)
    _hire(conn, d, world, team_id, team, at)
    _train(conn, d, world, team_id, team, at, rnd)
    _upgrade_hall(conn, d, world, team_id, team, at)
