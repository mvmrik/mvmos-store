"""Persistent single-player league, team decisions and transfer auctions."""

from datetime import datetime, timedelta
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError
import hashlib
import json
import random

DAY = 86400
TEAM_COUNT = 30
LEVELS = (3, 2, 1)
GRID = 10
SEASON = 20
FORMATION = 10
# Division 1 gets its first two teams after the sixth formation race.
FIRST_ALL_DIVISIONS_WEEK = 7
START_PRICE = 150_000
INCREMENT = 10_000
PRICE_ROUNDING = 5_000
ACTIVITY_KEEP = 7 * DAY
CLOSING_WINDOW = 600
AUCTION_LENGTH = 3 * DAY
PHASES = ('practice', 'qualifying', 'race')
HUMAN = 'human'

D = None


def bind(context):
    global D
    D = context


def schema(conn):
    conn.execute(
        'CREATE TABLE IF NOT EXISTS career_world '
        '(player_id TEXT PRIMARY KEY, state TEXT NOT NULL)'
    )
    conn.execute(
        'CREATE TABLE IF NOT EXISTS career_activity ('
        'id INTEGER PRIMARY KEY AUTOINCREMENT, player_id TEXT NOT NULL, '
        'at REAL NOT NULL, team TEXT NOT NULL, kind TEXT NOT NULL, details TEXT NOT NULL)'
    )
    conn.execute('CREATE INDEX IF NOT EXISTS career_activity_time ON career_activity(player_id, at, id)')
    conn.execute(
        'CREATE TABLE IF NOT EXISTS career_activity_read ('
        'player_id TEXT PRIMARY KEY, last_id INTEGER NOT NULL)'
    )


def activity(conn, d, world, team_id, at, kind, **details):
    conn.execute(
        'INSERT INTO career_activity (player_id, at, team, kind, details) VALUES (?, ?, ?, ?, ?)',
        (d['player_id'], at, _team_name(d, world, team_id), kind, json.dumps(details))
    )


def human_activity(conn, pid, at, kind, **details):
    row = conn.execute('SELECT player_id, team_name FROM driver WHERE player_id=?', (pid,)).fetchone()
    activity(conn, row, None, HUMAN, at, kind, **details)


def expire_activity(conn, pid, now):
    conn.execute('DELETE FROM career_activity WHERE player_id=? AND at<?', (pid, now - ACTIVITY_KEEP))


def _activity_cursor(conn, pid):
    row = conn.execute('SELECT last_id FROM career_activity_read WHERE player_id=?', (pid,)).fetchone()
    return row['last_id'] if row else 0


def unread_activity(conn, pid, now):
    return conn.execute(
        'SELECT COUNT(*) FROM career_activity WHERE player_id=? AND at>=? AND id>?',
        (pid, now - ACTIVITY_KEEP, _activity_cursor(conn, pid))
    ).fetchone()[0]


def read_activity(conn, pid, now):
    cursor = _activity_cursor(conn, pid)
    rows = conn.execute(
        'SELECT id, at, team, kind, details FROM career_activity WHERE player_id=? AND at>=? ORDER BY at DESC, id DESC',
        (pid, now - ACTIVITY_KEEP)
    ).fetchall()
    last_id = max((row['id'] for row in rows), default=cursor)
    if last_id > cursor:
        conn.execute(
            'INSERT INTO career_activity_read VALUES (?, ?) '
            'ON CONFLICT(player_id) DO UPDATE SET last_id=excluded.last_id', (pid, last_id)
        )
    return [dict(id=row['id'], at=row['at'], team=row['team'], kind=row['kind'],
                 unread=row['id'] > cursor, details=json.loads(row['details'])) for row in rows]


def load(conn, pid):
    row = conn.execute('SELECT state FROM career_world WHERE player_id=?', (pid,)).fetchone()
    return json.loads(row['state']) if row else None


def save(conn, pid, world):
    conn.execute('INSERT INTO career_world VALUES (?,?) '
                 'ON CONFLICT(player_id) DO UPDATE SET state=excluded.state',
                 (pid, json.dumps(world, separators=(',', ':'))))


def rng(world, *parts):
    return random.Random(':'.join(map(str, (world['seed'], *parts))))


def zone(name):
    try:
        return ZoneInfo(name or 'UTC')
    except (ValueError, ZoneInfoNotFoundError):
        return ZoneInfo('UTC')


def first_friday(now, timezone='UTC'):
    current = datetime.fromtimestamp(now, zone(timezone))
    monday = current.replace(hour=0, minute=0, second=0, microsecond=0) - timedelta(days=current.weekday())
    return int((monday + timedelta(days=11)).timestamp())


def new_pilot(ident, identity, rnd, *, junior=False, cap=98, now):
    low, high = (25, 35) if junior else (40, 50)
    ceiling = rnd.uniform(max(high, cap - (18 if junior else 35)), cap)
    potential = {k: round(min(cap, max(min(cap, high), ceiling + rnd.gauss(0, 5))), 2) for k in D['SKILLS']}
    skills = {k: round(min(potential[k], rnd.uniform(low, high)), 2) for k in D['SKILLS']}
    return dict(id=ident, name=identity['latin'], name_identity=identity, skills=skills, potential=potential,
                character={k: rnd.randrange(101) for k in ('aggression', 'defence', 'patience')},
                age=rnd.randint(15, 16) if junior else 17, born_at=now)


def auction(ident, pilot, seller, price, now, initial=False):
    return dict(id=ident, pilot=pilot, seller=seller, price=price, ends=now + AUCTION_LENGTH,
                bidder=None, bid=0, initial=initial, closed=False)


def init(conn, d, language, timezone=None, *, started=None):
    started = d['created'] if started is None else started
    seed = hashlib.sha256(f"{d['player_id']}:{started}".encode()).hexdigest()
    timezone = zone(timezone).key
    world = dict(seed=seed, started=started, timezone=timezone, friday=first_friday(started, timezone), bot_turn=0, event=0,
                 teams={}, auctions={}, log=[], calendar=[], weekend=None, results=[], driver_points={},
                 initial_done=False, human_country=D['name_source'].country_for_language(language))
    source = D['name_source']
    identities = source.generate(count=TEAM_COUNT - 1, rng=rng(world, 'countries'))
    names = source.generate(country='teams', count=TEAM_COUNT - 1, rng=rng(world, 'teams'))
    teams = world['teams']
    places = min(max(0, 2 - len(human_roster(conn, d))), max(0, d['budget'] // START_PRICE))
    world['human_starter_places'] = places
    countries = {HUMAN: world['human_country']}
    for index, (identity, name) in enumerate(zip(identities, names), 1):
        team_id = str(index)
        countries[team_id] = identity['country']
        teams[team_id] = dict(name=name['latin'], country=identity['country'], balance=D['START_BUDGET'] - 2 * START_PRICE,
                              senior=[], juniors=[], scouting_week=-1, scout=0, coach=0, mechanic=0,
                              crew=25, cars=[dict(level=20, engine=0, wear=0) for _ in range(2)], division=None, points=0, wins=0)
    teams[HUMAN] = dict(division=None, points=0, wins=0)
    for country in sorted(set(countries.values())):
        owners = [team_id for team_id, code in countries.items() if code == country]
        randomizer = rng(world, 'start', country)
        count = sum(places if owner == HUMAN else 2 for owner in owners)
        if not count:
            continue
        people = source.generate(country=country, count=count, rng=randomizer)
        for index, identity in enumerate(people):
            ident = f'{seed}-starter-{country}-{index}'
            pilot = new_pilot(ident, identity, randomizer, now=started)
            world['auctions'][ident] = auction(ident, pilot, None, START_PRICE, started, initial=True)
    _money(conn, d, world, HUMAN, -places * START_PRICE, 'driver_recruitment')
    _calendar(world, d, 1)
    save(conn, d['player_id'], world)
    return world


def _money(conn, d, world, team_id, amount, category, name=None):
    if not amount:
        return
    if team_id == HUMAN:
        D['team'].note(conn, d['player_id'], category, {'name': name} if name else {})
        conn.execute('UPDATE driver SET budget=budget+? WHERE player_id=?', (amount, d['player_id']))
        d['budget'] += amount
    else:
        world['teams'][team_id]['balance'] += amount


def _available(d, world, team_id):
    return d['budget'] if team_id == HUMAN else world['teams'][team_id]['balance']


def _held(listing, amount):
    return amount - START_PRICE if listing['initial'] else amount


def minimum(listing):
    return listing['bid'] + INCREMENT if listing['bidder'] else listing['price']


def _starter_places(world, team_id):
    return world.get('human_starter_places', 2) if team_id == HUMAN else 2


def _team_name(d, world, team_id):
    return d['team_name'] if team_id == HUMAN else world['teams'][team_id]['name']


def _bid_history(d, world, listing):
    if 'bids' in listing:
        return listing['bids']
    if not listing['bidder']:
        return []
    # Existing auctions only stored the leader and amount. The time was not recorded.
    return [dict(team=_team_name(d, world, listing['bidder']), amount=listing['bid'], at=None)]


def _human_bid(d, world, listing):
    if 'human_bid' in listing:
        return listing['human_bid']
    if listing['bidder'] == HUMAN:
        return True
    name = _team_name(d, world, HUMAN)
    return any(bid['team'] == name for bid in _bid_history(d, world, listing))


def _activity_person(pilot):
    return dict(name=pilot['name'], name_identity=pilot.get('name_identity'))


def bid(conn, d, world, team_id, listing, amount, at):
    if listing is None or listing['closed'] or at >= listing['ends'] or team_id == listing['seller']:
        return 'offer'
    if listing['bidder'] == team_id:
        return 'transfer_bid'
    if listing['initial']:
        commitments = sum(item['bidder'] == team_id for item in world['auctions'].values() if item['initial'])
        if commitments >= _starter_places(world, team_id):
            return 'transfer_limit'
    if not isinstance(amount, int) or isinstance(amount, bool) or amount < minimum(listing):
        return 'transfer_bid'
    held = _held(listing, amount)
    if _available(d, world, team_id) < held:
        return 'budget'
    previous = listing['bidder']
    if previous:
        _money(conn, d, world, previous, _held(listing, listing['bid']), 'adjustment', listing['pilot']['name'])
    _money(conn, d, world, team_id, -held, 'driver_recruitment', listing['pilot']['name'])
    near_close = listing['ends'] - at <= CLOSING_WINDOW
    bids = _bid_history(d, world, listing)
    listing['human_bid'] = team_id == HUMAN or _human_bid(d, world, listing)
    bids.append(dict(team=_team_name(d, world, team_id), amount=amount, at=at))
    listing['bids'] = bids
    listing.update(bidder=team_id, bid=amount, ends=max(listing['ends'], at + CLOSING_WINDOW))
    listing.pop('response_at', None)
    activity(conn, d, world, team_id, at, 'bid', person=_activity_person(listing['pilot']), amount=amount)
    if team_id == HUMAN:
        reaction = rng(world, 'auction', listing['id'], amount)
        if near_close:
            listing['response_at'] = at + reaction.randrange(120, 450)
        elif reaction.random() < .35:
            reply_at = at + reaction.randrange(60, 720)
            if reply_at < listing['ends']:
                listing['response_at'] = reply_at
    return None


def _receive(conn, d, world, buyer, pilot, at):
    if buyer != HUMAN:
        world['teams'][buyer]['senior'].append(pilot)
        return
    age_origin = pilot.get('age_origin', pilot['born_at'] - (pilot['age'] - 17) * D['AGE_YEAR_SECONDS'])
    ident = pilot['id']
    if conn.execute('SELECT 1 FROM team_pilot WHERE id=?', (ident,)).fetchone():
        # Older bot rosters shared identifiers across careers.
        ident = f"{world['seed']}-{ident}"
    profile = dict(
        pilot_id=ident, name=pilot['name'], name_identity=pilot['name_identity'],
        age=17 + int(max(0, at - age_origin) / D['AGE_YEAR_SECONDS']), age_origin=age_origin,
        age_checked=pilot.get('age_checked', max(age_origin, at)), recruited_at=at,
        skills=pilot['skills'], potential=pilot['potential'], character=pilot['character'],
        energy=pilot.get('energy', 100), energy_ts=pilot.get('energy_ts', at), trainings=pilot.get('trainings', 0),
    )
    conn.execute('INSERT INTO team_pilot VALUES (?,?,?,?,?)',
                 (ident, d['player_id'], json.dumps(profile), at, at))
    if not d['has_driver']:
        D['team'].activate_pilot(conn, d, ident)


def _remove_human(conn, d, ident):
    pid = d['player_id']
    conn.execute('UPDATE team_car SET pilot_id=NULL WHERE player_id=? AND pilot_id=?', (pid, ident))
    conn.execute('DELETE FROM team_pilot WHERE player_id=? AND id=?', (pid, ident))
    if d['pilot_id'] != ident:
        return
    replacement = conn.execute('SELECT id FROM team_pilot WHERE player_id=? ORDER BY created,id LIMIT 1', (pid,)).fetchone()
    if replacement:
        D['team'].activate_pilot(conn, d, replacement['id'])
    else:
        conn.execute("UPDATE driver SET has_driver=0,pilot_id=NULL WHERE player_id=?", (pid,))
        d.update(has_driver=0, pilot_id=None)


def _finish_initial(conn, d, world, at):
    starters = [item for item in world['auctions'].values() if item['initial']]
    if world['initial_done'] or not all(item['closed'] for item in starters):
        return
    settled_at = min(at, max(item['ends'] for item in starters))
    already = {team_id: 0 for team_id in world['teams']}
    for item in starters:
        if item['bidder']:
            already[item['bidder']] += 1
    free = [team_id for team_id, n in already.items() for _ in range(_starter_places(world, team_id) - n)]
    rng(world, 'allocation').shuffle(free)
    for item in starters:
        buyer = item['bidder'] or free.pop()
        _receive(conn, d, world, buyer, item['pilot'], settled_at)
        _record_sale(conn, d, world, item, buyer, settled_at)
        del world['auctions'][item['id']]
    world['initial_done'] = True


def _record_sale(conn, d, world, listing, buyer, at):
    details = dict(person=_activity_person(listing['pilot']), amount=listing['bid'] or listing['price'])
    activity(conn, d, world, buyer, at, 'bought', **details)
    if listing['seller']:
        activity(conn, d, world, listing['seller'], at, 'sold', **details)
    if buyer == HUMAN or listing['seller'] == HUMAN:
        world['log'].append(dict(name=listing['pilot']['name'], name_identity=listing['pilot']['name_identity'],
                                 bought=buyer == HUMAN, price=listing['bid'] or listing['price'], at=at))


def settle_auctions(conn, d, world, at):
    for item in list(world['auctions'].values()):
        if item['closed'] or item['ends'] > at:
            continue
        seller, buyer, pilot = item['seller'], item['bidder'], item['pilot']
        if seller == HUMAN and buyer and D['_busy'](conn, d['player_id']):
            continue
        item['closed'] = True
        if item['initial']:
            continue
        if buyer:
            if seller == HUMAN and item.get('academy'):
                row = conn.execute('SELECT roster FROM academy WHERE player_id=?', (d['player_id'],)).fetchone()
                roster = [p for p in json.loads(row['roster']) if p['id'] != pilot['id']]
                conn.execute('UPDATE academy SET roster=? WHERE player_id=?', (json.dumps(roster), d['player_id']))
            elif seller == HUMAN:
                row = conn.execute('SELECT profile FROM team_pilot WHERE player_id=? AND id=?',
                                   (d['player_id'], pilot['id'])).fetchone()
                if row:
                    pilot = dict(pilot, **json.loads(row['profile']))
                _remove_human(conn, d, pilot['id'])
            else:
                team = world['teams'][seller]
                pilot = next((p for p in team['senior'] if p['id'] == pilot['id']), pilot)
                team['senior'] = [p for p in team['senior'] if p['id'] != pilot['id']]
            _receive(conn, d, world, buyer, pilot, item['ends'])
            _money(conn, d, world, seller, item['bid'], 'driver_sale', pilot['name'])
            _record_sale(conn, d, world, item, buyer, item['ends'])
        del world['auctions'][item['id']]
    _finish_initial(conn, d, world, at)


def listed(world, ident):
    return any(item['pilot']['id'] == ident and not item['initial'] for item in world['auctions'].values())


def list_human(conn, d, world, ident, price, at):
    if not world['initial_done'] or listed(world, ident):
        return 'offer'
    if not isinstance(price, int) or isinstance(price, bool) or not 1 <= price <= 100_000_000:
        return 'transfer_bid'
    row = conn.execute('SELECT profile FROM team_pilot WHERE player_id=? AND id=?', (d['player_id'], ident)).fetchone()
    if row:
        pilot = json.loads(row['profile'])
        pilot.update(id=ident, born_at=pilot['age_origin'])
        world['auctions'][ident] = auction(ident, pilot, HUMAN, price, at)
        activity(conn, d, world, HUMAN, at, 'listed', person=_activity_person(pilot), amount=price)
        return None

    academy = conn.execute('SELECT roster FROM academy WHERE player_id=?', (d['player_id'],)).fetchone()
    junior = next((p for p in json.loads(academy['roster']) if p['id'] == ident), None) if academy else None
    if not junior:
        return 'member'
    year = D['AGE_YEAR_SECONDS']
    graduation = junior['joined_at'] + (17 - junior['age']) * year
    if graduation > at:
        return 'academy_age'
    pilot = dict(junior, age=17 + int((at - graduation) / year), born_at=graduation, age_origin=graduation)
    world['auctions'][ident] = dict(auction(ident, pilot, HUMAN, price, at), academy=True)
    activity(conn, d, world, HUMAN, at, 'listed', person=_activity_person(pilot), amount=price)
    return None


def overall(pilot):
    return sum(pilot['skills'].values()) / len(pilot['skills'])


def _bot_bid(conn, d, world, team_id, team, rnd, at):
    if world['initial_done'] and len(team['senior']) >= 3 and rnd.random() > .15:
        return
    options = []
    for item in world['auctions'].values():
        low = minimum(item)
        if item['closed'] or item['ends'] <= at or team_id in (item['seller'], item['bidder']):
            continue
        ceiling = round(START_PRICE + (overall(item['pilot']) - 35) * 9500)
        if low <= ceiling and _held(item, low) <= team['balance'] * (.36 if item['initial'] else .18):
            utility = overall(item['pilot']) - low / 19000 + rnd.uniform(-4, 4)
            options.append((utility, item))
    if options:
        item = max(options, key=lambda pair: pair[0])[1]
        bid(conn, d, world, team_id, item, minimum(item), at)


def _auction_responses(conn, d, world, at):
    for item in world['auctions'].values():
        if item.get('response_at') != at:
            continue
        item.pop('response_at')
        if item['closed'] or item['bidder'] != HUMAN or item['ends'] <= at:
            continue
        randomizer = rng(world, 'auction response', item['id'], item['bid'])
        value = START_PRICE + (overall(item['pilot']) - 35) * 9500
        low = minimum(item)
        eligible = [
            team_id for team_id, team in world['teams'].items()
            if team_id not in (HUMAN, item['seller'])
            and (item['initial'] or len(team['senior']) < 4)
            and low <= value * randomizer.uniform(.8, 1.15)
            and _held(item, low) < team['balance'] * .25
        ]
        randomizer.shuffle(eligible)
        for team_id in eligible:
            if not bid(conn, d, world, team_id, item, low, at):
                break


def _bot_kart(team, rnd):
    for pilot in team['juniors']:
        day_form = rnd.gauss(.12, .26)
        for key, level in pilot['skills'].items():
            lap_samples = [rnd.gauss(day_form + (level - 32) / 140, .58) for _ in range(D['kart'].LAPS)]
            gain = max(-1, min(1, sum(lap_samples) / len(lap_samples))) + team['coach'] / 100
            pilot['skills'][key] = round(D['training_rules'].capped(level, gain, 25, max(level, pilot['potential'][key])), 3)


def _garage(team):
    if 'cars' not in team:
        level, engine = team.pop('car', 20), team.pop('engine', 0)
        team['cars'] = [dict(level=level, engine=engine, wear=0) for _ in range(2)]
    return team['cars']


def _grow_bot(conn, d, world, team_id, team, at, day):
    rnd = rng(world, 'team', team_id, day)
    def record(kind, **details):
        activity(conn, d, world, team_id, at, kind, **details)

    salary = sum(D['team'].salary(p) for p in team['senior'])
    salary += 4800 + sum(team[role] * 25 for role in ('scout', 'coach', 'mechanic'))
    if not team.get('sponsor') or team['sponsor']['until'] <= at:
        team['sponsor'] = dict(daily=rnd.choice((16000, 22000, 30000)), until=at+30*DAY)
        record('sponsor')
    team['balance'] += team['sponsor']['daily'] - salary
    if not team.get('home') and team['balance'] >= 550000:
        team['home'] = True
        team['balance'] -= 500000
        record('circuit')
    if day // 7 != team['scouting_week'] and len(team['juniors']) < 20:
        team['scouting_week'] = day // 7
        people = D['name_source'].generate(country=team['country'], count=4, rng=rnd)
        cap = max(D['specialists'].NO_SCOUT_CAP, team['scout'])
        options = [new_pilot(f"{world['seed']}-junior-{team_id}-{day}-{i}", p, rnd, junior=True, cap=cap, now=at)
                   for i, p in enumerate(people)]
        signed = max(options, key=lambda p: sum(p['potential'].values()))
        team['juniors'].append(signed)
        record('academy_sign', person=_activity_person(signed))
    year = D['AGE_YEAR_SECONDS']
    for pilot in list(team['juniors']):
        graduation = pilot['born_at'] + (17 - pilot['age']) * year
        if graduation <= at:
            pilot.update(age=17, born_at=graduation)
            team['senior'].append(pilot)
            team['juniors'].remove(pilot)
            record('academy_graduate', person=_activity_person(pilot))
    if team.get('home') and team['juniors']:
        kart = D['kart']
        previous_day = world['started'] + world.get('day', 0) * DAY
        starts, team['kart_stamp'] = kart.refill(
            team.get('kart_starts', kart.LIMIT), team.get('kart_stamp', previous_day), at)
        if starts and rnd.random() < .9:
            starts -= 1
            _bot_kart(team, rnd)
            record('kart')
        team['kart_starts'] = starts
    for pilot in team['senior']:
        origin = pilot.get('age_origin', pilot['born_at'])
        before = 17 + max(0, pilot.get('age_checked', origin) - origin) / year
        age = 17 + max(0, at - origin) / year
        for key in D['SKILLS']:
            loss = D['_age_penalty'](age, key) - D['_age_penalty'](before, key)
            if loss > 0:
                pilot['skills'][key] = max(25, pilot['skills'][key] - loss)
                pilot['potential'][key] = max(25, pilot['potential'][key] - loss)
        pilot.update(age=int(age), age_origin=origin, age_checked=at)
    trainees = sorted(team['senior'], key=overall, reverse=True)[:2]
    for pilot in trainees:
        for key in rnd.sample(D['SKILLS'], k=3):
            value = pilot['skills'][key]
            pilot['skills'][key] = round(max(25, min(100, value + rnd.uniform(-.12, .85) + team['coach'] / 100)), 3)
    if trainees:
        record('training')
    if team['balance'] >= 250_000:
        car = rnd.choice(_garage(team))
        role = rnd.choice(('scout', 'coach', 'mechanic', 'crew', 'car', 'engine', 'repair'))
        if role in ('scout', 'coach', 'mechanic') and team[role] == 0:
            team[role] = rnd.randint(30, 55)
            team['balance'] -= 100_000
            record('hire', role=role)
        elif role == 'car':
            if car['level'] < 100:
                record('upgrade')
            car['level'] = min(100, car['level'] + 1)
            team['balance'] -= 75000
        elif role == 'engine':
            if car['engine'] < 20:
                record('upgrade_part', part='engine')
            car['engine'] = min(20, car['engine'] + .25)
            team['balance'] -= 50000
        elif role == 'repair':
            if car['wear'] > 0:
                record('repair')
            team['balance'] -= int(car['wear'] * 380000)
            car['wear'] = 0
        else:
            if team[role] < 100 and not trainees:
                record('training')
            team[role] = min(100, team[role] + rnd.uniform(.1, .6))


def _bot_market(conn, d, world, team_id, team, at, day):
    rnd = rng(world, 'market', team_id, day)
    if world['initial_done'] and len(team['senior']) > 2 and rnd.random() < .6:
        available = [p for p in team['senior'] if not listed(world, p['id'])]
        if len(available) > 2:
            surplus = min(available, key=overall)
            if overall(surplus) < 33 and rnd.random() < .20:
                team['senior'].remove(surplus)
                activity(conn, d, world, team_id, at, 'dismiss_pilot', person=_activity_person(surplus))
            else:
                price = round(max(45_000, overall(surplus) ** 2 * 50) / PRICE_ROUNDING) * PRICE_ROUNDING
                world['auctions'][surplus['id']] = auction(surplus['id'], surplus, team_id, price, at)
                activity(conn, d, world, team_id, at, 'listed', person=_activity_person(surplus), amount=price)
    _bot_bid(conn, d, world, team_id, team, rnd, at)


def _senior(conn, d, world, team_id):
    if team_id != HUMAN:
        return sorted(world['teams'][team_id]['senior'], key=overall, reverse=True)[:2]
    assigned = [entry['pilot_id'] for entry in D['team'].slots(conn, d) if entry['pilot_id']]
    rows = conn.execute('SELECT profile FROM team_pilot WHERE player_id=?', (d['player_id'],))
    at = _event_at(world, world['event'])
    roster = [D['team'].pilot_at(json.loads(row['profile']), at) for row in rows]
    roster.sort(key=lambda p: (p['pilot_id'] not in assigned, -overall(p)))
    return [dict(p, id=p['pilot_id']) for p in roster[:2]]


def strength(conn, d, world, team_id):
    drivers = sorted(map(overall, _senior(conn, d, world, team_id)))
    return (len(drivers), sum(drivers), drivers[0] if drivers else 0)


def _members(world, level):
    return [team_id for team_id, team in world['teams'].items() if team['division'] == level]


def _waiting(conn, d, world):
    free = [team_id for team_id, team in world['teams'].items() if team['division'] is None]
    return sorted(free, key=lambda team_id: strength(conn, d, world, team_id), reverse=True)


def _move(world, team_id, level):
    for ident, driver in list(world.get('driver_points', {}).items()):
        if driver['owner'] == team_id:
            del world['driver_points'][ident]
    world['teams'][team_id].update(division=level, points=0, wins=0)


def _order(world, ids):
    return sorted(ids, key=lambda ident: (-world['teams'][ident]['points'], -world['teams'][ident]['wins'], ident))


def _promote(conn, d, world, week, weekend):
    if week <= FORMATION:
        for level in reversed(LEVELS[:-1]):
            participants = weekend['members'][str(level)]
            if len(participants) != GRID or GRID - len(_members(world, level - 1)) < 2:
                continue
            for team_id in _order(world, participants)[:2]:
                _move(world, team_id, level - 1)
        missing = GRID - len(_members(world, LEVELS[0]))
        for team_id in _waiting(conn, d, world)[:missing]:
            _move(world, team_id, LEVELS[0])
        if week == FORMATION:
            world['driver_points'] = {}
            for team in world['teams'].values():
                team.update(points=0, wins=0)
    elif (week - FORMATION) % SEASON == 0:
        before = {level: _order(world, _members(world, level)) for level in LEVELS}
        for level in LEVELS[:-1]:
            for team_id in before[level][:2]:
                _move(world, team_id, level - 1)
            for team_id in before[level - 1][-2:]:
                _move(world, team_id, level)
        world['driver_points'] = {}
        for team in world['teams'].values():
            team.update(points=0, wins=0)


def _calendar(world, d, week):
    block = 0 if week <= FORMATION else (week - FORMATION - 1) // SEASON + 1
    new = world.get('calendar_block') != block
    if new:
        venues = sorted(D['tracks'].official())
        size = SEASON if block else FORMATION
        world.update(calendar_block=block, calendar=rng(world, 'calendar', block).sample(venues, size))
        world.pop('relocated_rounds', None)

    calendar = world['calendar']
    tracks = D['tracks']
    home = tracks.OWN
    weekend = world.get('weekend')
    first_unopened = round_of(week) - 1 + int(bool(weekend and weekend['week'] == week))
    if not d.get('own'):
        for index in range(first_unopened, len(calendar)):
            if calendar[index] == home:
                _replace_home(world, index)
                new = True
        return new

    first_eligible = 0 if block else FIRST_ALL_DIVISIONS_WEEK - 1
    if home in calendar[first_eligible:]:
        return new

    start = max(first_unopened, first_eligible)
    if start >= len(calendar):
        return new

    index = rng(world, 'home', block).randrange(start, len(calendar))
    if home in calendar[first_unopened:start]:
        calendar[calendar.index(home, first_unopened, start)] = calendar[index]
    calendar[index] = home
    return True


def _replace_home(world, index):
    calendar = world['calendar']
    available = sorted(set(D['tracks'].official()) - set(calendar))
    track = rng(world, 'home replacement', world['calendar_block'], index).choice(available)
    calendar[index] = track
    world.setdefault('relocated_rounds', {})[str(index + 1)] = track


def _relocated(world, weekend):
    round_no = str(round_of(weekend['week']))
    return world.get('relocated_rounds', {}).get(round_no) == weekend['track']


def round_of(week):
    return week if week <= FORMATION else (week - FORMATION - 1) % SEASON + 1


def _roster(conn, d, world, members):
    result = []
    for team_id in members:
        team = world['teams'][team_id]
        if team_id == HUMAN:
            cars = [dict(level=c['level'], wear=sum(c['parts'].values())/len(c['parts']), engine=0)
                    for c in D['team'].roster(conn, d)['cars']]
        else:
            cars = _garage(team)
        name = d['team_name'] if team_id == HUMAN else team['name']
        for index, pilot in enumerate(_senior(conn, d, world, team_id)):
            car = cars[index]
            level = car['level'] + car['engine'] - car['wear'] * 8
            result.append(dict(
                id=pilot['id'], name=pilot['name'], name_identity=pilot['name_identity'], team=name,
                owner=team_id, skills=pilot['skills'], character=pilot['character'],
                country=pilot['name_identity']['country'], age=pilot['age'], car=level, car_index=index, wear=car['wear'],
                col=0 if team_id == HUMAN else 1 + int(team_id) % 7,
                crew={} if team_id == HUMAN else {
                    p: {'skills': {key: team['crew'] + team['mechanic'] / 10 for key in D['crew'].SKILLS}}
                    for p in D['crew'].ORDER
                },
            ))
    return result


def _scores(world, weekend, level, phase):
    grid = {row['id']: index for index, row in enumerate(weekend['fields'][str(level)].get('qualifying', []))}
    practice = {row['id']: index for index, row in enumerate(weekend['fields'][str(level)].get('practice', []))}
    rnd = rng(world, 'timing', level, weekend['week'], phase)
    rows = []
    for p in weekend['rosters'][str(level)]:
        skill = p['skills']
        pace = 66.9 - .30 * (overall(p) - 50) - .08 * (p['car'] - 24)
        if phase == 'race':
            pace += grid.get(p['id'], 10) * .065
            spread = (100 - skill['consistency']) / 45
        else:
            pace += practice.get(p['id'], 10) * (.02 if phase == 'qualifying' else 0)
            spread = (100 - skill['focus']) / 65
        pace = round((pace + rnd.gauss(0, spread)) * weekend['pace'], 3)
        rows.append(dict(id=p['id'], name=p['name'], owner=p['owner'], name_identity=p['name_identity'],
                         team=p['team'], time=pace))
    rows.sort(key=lambda row: row['time'])
    if phase == 'race':
        cars = {p['id']: p for p in weekend['rosters'][str(level)]}
        laps = weekend['laps']
        for row in rows:
            pilot = cars[row['id']]
            failure = .02 + pilot['wear'] ** 2 * .18 + (100 - pilot['skills']['composure']) / 900
            dnf = rnd.random() < failure
            row.update(laps=rnd.randrange(1, laps) if dnf else laps,
                       dnf=rnd.choice(('crash', 'failure')) if dnf else None,
                       time=None if dnf else round(row['time'] * laps + rnd.uniform(5, 23), 3),
                       points=0 if dnf else None)
        rows.sort(key=lambda row: (row['time'] is None, row['time'] or -row['laps']))
        for i, row in enumerate(rows):
            row['position'] = i + 1
            if row['points'] is None:
                row['points'] = D['season'].POINTS[i] if i < len(D['season'].POINTS) else 0
    return rows


def _open_weekend(conn, d, world, week):
    if week == 1:
        for team_id in _waiting(conn, d, world)[:GRID]:
            _move(world, team_id, LEVELS[0])
    _calendar(world, d, week)
    track = world['calendar'][round_of(week) - 1]
    circuit = D['track_of'](d, track)
    members = {str(level): _members(world, level) for level in LEVELS}
    world['weekend'] = dict(week=week, track=track, phase=0, members=members,
                            pace=circuit['ref']['pace'], laps=D['tracks'].race_laps(circuit), fields={str(level): {} for level in LEVELS},
                            rosters={key: _roster(conn, d, world, value) for key, value in members.items()})


def home_circuit_locked(world):
    weekend = world.get('weekend') if world else None
    return bool(weekend and weekend['track'] == D['tracks'].OWN)


def refresh_calendar(world, d):
    return _calendar(world, d, world['event'] // 4 + 1)


def _pay_relocated_trip(conn, d, world, weekend, rows):
    if (weekend.get('human_race') or not _relocated(world, weekend)
            or not any(row['owner'] == HUMAN for row in rows)):
        return
    stored = conn.execute('SELECT state FROM division_season WHERE player_id=?', (d['player_id'],)).fetchone()
    state = json.loads(stored['state']) if stored else {}
    if state.get('league_week') == weekend['week'] and state.get('trip_paid'):
        return
    _money(conn, d, world, HUMAN, -D['weekend_trip_fee'](d, weekend['track']), 'session')


def _end_phase(conn, d, world, phase, at):
    weekend = world['weekend']
    week = weekend['week']
    key = PHASES[phase]
    kind = ('d5_fp%', 'd5_qualifying', 'd5_race')[phase]
    conn.execute("UPDATE career_session SET status=2 WHERE player_id=? AND status=0 AND kind LIKE ?",
                 (d['player_id'], kind))
    human_level = world['teams'][HUMAN]['division']
    for level in LEVELS:
        if len(weekend['members'][str(level)]) < 2:
            continue
        field = weekend['fields'][str(level)]
        if key not in field:
            field[key] = _scores(world, weekend, level, key)
        for owner in dict.fromkeys(row['owner'] for row in field[key] if row['owner']):
            if owner != HUMAN or (key == 'race' and not weekend.get('human_race')):
                activity(conn, d, world, owner, at, 'session', phase=key, track=weekend['track'])

        if phase == 0 and level == human_level:
            stored = conn.execute('SELECT state FROM division_season WHERE player_id=?', (d['player_id'],)).fetchone()
            if stored:
                state = json.loads(stored['state'])
                if state.get('league_week') == week:
                    actual = {}
                    for entry in D['_entries'](conn, d):
                        times = [value for name, value in state['slots'][entry['key']]['times'].items()
                                 if name.startswith('fp') and value]
                        if times:
                            actual[entry['pilot_id']] = min(times)
                    for row in field[key]:
                        row['time'] = actual.get(row['id'], row['time'])
                    field[key].sort(key=lambda row: row['time'])
        if phase == 2:
            rows = field[key]
            if level == human_level:
                _pay_relocated_trip(conn, d, world, weekend, rows)
            roster = {p['id']: p for p in weekend['rosters'][str(level)]}
            for position, row in enumerate(rows):
                points = row.get('points', D['season'].POINTS[position] if position < len(D['season'].POINTS) else 0)
                row['points'] = points
                team = world['teams'][row['owner']]
                team['points'] += points
                win = int(position == 0 and not row.get('dnf'))
                team['wins'] += win
                drivers = world.setdefault('driver_points', {})
                previous = drivers.get(row['id'])
                if not previous or previous['division'] != level:
                    previous = dict(points=0, wins=0)
                drivers[row['id']] = dict(id=row['id'], name=row['name'], name_identity=row.get('name_identity'),
                                          team=row['team'], owner=row['owner'], division=level,
                                          points=previous['points'] + points, wins=previous['wins'] + win)
                if row['owner'] == HUMAN and not weekend.get('human_race'):
                    bonus = 0 if row.get('dnf') else max(100000, 420000 - position * 16000)
                    _money(conn, d, world, HUMAN, -110000, 'session', row['name'])
                    _money(conn, d, world, HUMAN, bonus, 'prize', row['name'])
                elif row['owner'] != HUMAN:
                    bonus = 0 if row.get('dnf') else max(100000, 420000 - position * 16000)
                    team['balance'] += bonus - 110000
                    car = _garage(team)[roster[row['id']]['car_index']]
                    car['wear'] = min(.98, car['wear'] + .035 + row['laps'] * .001 + bool(row.get('dnf')) * .06)
            if level == human_level:
                world['results'].append(dict(week=week, track=weekend['track'], classification=rows,
                                             simulated=not weekend.get('human_race')))
    if phase == 2:
        _promote(conn, d, world, week, weekend)
        world['weekend'] = None
        _calendar(world, d, week + 1)
    else:
        weekend['phase'] = phase + 1


def _event_at(world, event):
    first = datetime.fromtimestamp(world['friday'], zone(world.get('timezone')))
    return int((first + timedelta(days=(event // 4) * 7 + event % 4)).timestamp())


def _bot_schedule(world, teams, day):
    schedule_rng = rng(world, 'bot schedule', day)
    day_start = world['started'] + (day - 1) * DAY
    first_team = schedule_rng.choice(teams) if day == 1 else None
    turns = []
    for team_id in teams:
        if team_id == first_team:
            # Let the first career see some activity during its opening minutes.
            management_at = schedule_rng.randrange(30, 90)
            market_at = schedule_rng.randrange(60, 120)
        else:
            management_at = schedule_rng.randrange(DAY)
            market_at = schedule_rng.randrange(DAY)
        turns.append((day_start + management_at, team_id, 'management'))
        turns.append((day_start + market_at, team_id, 'market'))
    return sorted(turns)


def advance(conn, d, world, now):
    if not world:
        return None
    teams = [team_id for team_id in world['teams'] if team_id != HUMAN]
    turns_per_day = len(teams) * 2
    # Older careers completed all their bot actions together at the end of each day.
    turn = world.get('bot_turn', world.get('day', 0) * turns_per_day)
    scheduled_day = 0
    changed = refresh_calendar(world, d)
    while True:
        event = world['event']
        bot_at = float('inf')
        if turns_per_day:
            day, slot = divmod(turn, turns_per_day)
            day += 1
            if day != scheduled_day:
                schedule = _bot_schedule(world, teams, day)
                scheduled_day = day
            bot_at, team_id, action = schedule[slot]
        calendar_at = _event_at(world, event)
        response_at = min((item['response_at'] for item in world['auctions'].values() if 'response_at' in item),
                          default=float('inf'))
        listings = world['auctions'].values()
        blocked = any(not item['closed'] and item['seller'] == HUMAN and item['bidder'] for item in listings)
        blocked = blocked and D['_busy'](conn, d['player_id'])
        auction_at = min(
            (item['ends'] for item in listings if not item['closed']
             and not (blocked and item['seller'] == HUMAN and item['bidder'])),
            default=float('inf'),
        )
        at = min(bot_at, calendar_at, response_at, auction_at)
        if at > now:
            break
        settle_auctions(conn, d, world, at)
        if at == response_at:
            _auction_responses(conn, d, world, at)
        if at == bot_at:
            act = _grow_bot if action == 'management' else _bot_market
            act(conn, d, world, team_id, world['teams'][team_id], at, day)
            turn += 1
            world['bot_turn'] = turn
        if at == calendar_at:
            if event % 4 == 0:
                _open_weekend(conn, d, world, event // 4 + 1)
            else:
                _end_phase(conn, d, world, event % 4 - 1, at)
            world['event'] += 1
        changed = True
    if any(not item['closed'] and item['ends'] <= now for item in world['auctions'].values()):
        settle_auctions(conn, d, world, now)
        changed = True
    if changed:
        save(conn, d['player_id'], world)
    expire_activity(conn, d['player_id'], now)
    return world


def public_market(conn, d, world, now):
    year = D['AGE_YEAR_SECONDS']
    auctions = []
    for a in world['auctions'].values():
        pilot = a['pilot']
        origin = pilot.get('age_origin', pilot['born_at'])
        years, remainder = divmod(max(0, now - origin), year)
        auctions.append(dict(id=a['id'], name=pilot['name'], name_identity=pilot['name_identity'],
                             age=17 + int(years), age_days=int(remainder / year * 365),
                             overall=round(overall(pilot), 1),
                             skills=pilot['skills'], character=pilot.get('character', {}),
                             minimum=minimum(a), ends=a['ends'],
                             mine=a['seller'] == HUMAN, leading=a['bidder'] == HUMAN,
                             tracked=_human_bid(d, world, a),
                             leader=_team_name(d, world, a['bidder']) if a['bidder'] else None,
                             bids=_bid_history(d, world, a),
                             closed=a['closed'], bid=a['bid'], price=a['price']))
    return dict(initial=not world['initial_done'], starter_places=_starter_places(world, HUMAN), log=world['log'][-25:],
                owned=[dict(id=p['id'], name=p['name'], name_identity=p['name_identity'])
                       for p in human_roster(conn, d) if not listed(world, p['id'])],
                auctions=auctions)


def human_roster(conn, d):
    return [dict(p, id=p['pilot_id']) for p in
            (json.loads(row['profile']) for row in conn.execute(
                'SELECT profile FROM team_pilot WHERE player_id=? ORDER BY created,id', (d['player_id'],)
            ))]


def public_league(d, world):
    week = world['event'] // 4 + 1
    weekend = world['weekend']
    round_number = round_of(week)
    first_of_block = week - round_number + 1
    calendar = [dict(track=track, friday=_event_at(world, (first_of_block + i - 1) * 4))
                for i, track in enumerate(world['calendar'])]
    return dict(week=week, formation=week <= FORMATION, round=round_number,
                season=0 if week <= FORMATION else (week - FORMATION - 1) // SEASON + 1,
                friday=_event_at(world, (week - 1) * 4), phase_until=_event_at(world, world['event']),
                phase=PHASES[weekend['phase']] if weekend else None,
                home_circuit_locked=home_circuit_locked(world),
                division=world['teams'][HUMAN]['division'],
                calendar=calendar, results=world['results'][-SEASON:],
                drivers=sorted((p for p in world.get('driver_points', {}).values()
                                if p['division'] == world['teams'][HUMAN]['division']),
                               key=lambda p: (-p['points'], -p['wins'], p['name'])),
                divisions=[
                    dict(level=level, teams=[
                        dict(name=d['team_name'] if team_id == HUMAN else world['teams'][team_id]['name'],
                             mine=team_id == HUMAN, points=world['teams'][team_id]['points'],
                             wins=world['teams'][team_id]['wins'])
                        for team_id in _order(world, _members(world, level))])
                    for level in LEVELS
                ])


def session_state(conn, d, world, cached):
    season = D['season']
    weekend = world['weekend']
    week = world['event'] // 4 + 1
    level = world['teams'][HUMAN]['division']
    phase = weekend['phase'] if weekend else -1
    calendar = [dict(round=i + 1, track=track, status='pending')
                for i, track in enumerate(world['calendar'])]
    calendar += [dict(round=i + 1, track='zandvoort', status='pending') for i in range(len(calendar), SEASON)]
    round_no = round_of(week)
    if weekend:
        calendar[round_no - 1].update(track=weekend['track'], status='ready')
    new = not cached or cached.get('league_week') != week
    state = (dict(v=season.STATE_VERSION, career_started=d['created'], round=round_no, roster=[],
                  seed=rng(world, 'race', week).getrandbits(30), ready_at=0,
                  points={}, wins={}, grid=[], results=[], league_week=week)
             if new else cached)
    old_phase = state.get('league_phase')
    calendar_changed = state.get('calendar') != calendar
    state['calendar'] = calendar
    if new or old_phase != phase:
        state.update(league_phase=phase, entered=bool(level and weekend),
                     roster=[row for row in weekend['rosters'][str(level)] if row['owner'] != HUMAN]
                     if level and weekend else [])
        season._round_slots(state)
        if level and weekend:
            entries = D['_entries'](conn, d)
            aliases = {row['pilot_id']: row['key'] for row in entries if row['pilot_id']}
            for entry in entries:
                slot = state['slots'][entry['key']]
                if phase >= 1:
                    slot['stage'] = max(slot['stage'], 3)
                if phase == 2:
                    if not slot['locked_setup']:
                        view = D['team'].slot_view(d, entry)
                        slot['locked_setup'] = D['track_setup'](view, weekend['track'])
                        slot['locked_pilot'] = entry['pilot_id']
                    slot['stage'] = 4
            if phase == 2:
                field = weekend['fields'][str(level)]['qualifying']
                state['grid'] = [dict(row, id=aliases.get(row['id'], row['id'])) for row in field]
    if new or old_phase != phase or calendar_changed:
        season.save(conn, d['player_id'], state)
    return state


def record_driven(conn, d, run, outcome):
    world = load(conn, d['player_id'])
    meta = run['weekend']
    if not world or not world['weekend']:
        return
    weekend = world['weekend']
    level = world['teams'][HUMAN]['division']
    key = meta['phase']
    if not level or meta.get('league_week') != weekend['week'] or key not in ('qualifying', 'race'):
        return
    field = weekend['fields'][str(level)]
    ids = {p['key']: p['pilot_id'] for p in meta['mine']}
    if key == 'qualifying':
        state = D['season'].ensure(conn, d)
        if D['season'].team_stage(state) < 4:
            return
        rows = state['grid']
    else:
        rows = outcome['classification']
        weekend['human_race'] = True
    lookup = {row['id']: row for row in weekend['rosters'][str(level)]}
    result = []
    for row in rows:
        ident = ids.get(row['id'], row['id'])
        person = lookup.get(ident, {})
        result.append(dict(row, id=ident, owner=HUMAN if row['id'] in ids else person.get('owner'),
                           name_identity=person.get('name_identity') or row.get('name_identity')))
    if all(row['owner'] for row in result):
        field[key] = result
        save(conn, d['player_id'], world)
