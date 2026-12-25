"""Persistent single-player league, team decisions and transfer auctions."""

from collections import defaultdict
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

# A logo for every computer team: one emoji each, chosen by the team's number so that no two teams of a world share one.
# (61 is prime, so any multiplier below it spreads the 29 team numbers over different places of the list.)
LOGOS = ['🐺', '🦁', '🐯', '🐻', '🦊', '🐉', '🦈', '🐙', '🦂', '🦋', '🐝', '🦉', '🐍', '🦎', '🐊', '🐬', '🦄', '🐗', '🦌', '🐘',
         '🦏', '🐆', '🦍', '🦬', '🐂', '🐎', '🦇', '🐢', '🦀', '🦞', '🐳', '🦭', '🐧', '🦜', '🦚', '🦢', '🔥', '⚡', '🌊', '🌙',
         '🌞', '🌋', '💎', '👑', '🏆', '🚀', '🧭', '🎯', '🧨', '🪐', '⭐', '🍀', '🌟', '🎲', '🧿', '🔱', '⚓', '🗿', '🥇', '🛞', '🏴']
assert len(LOGOS) == 61 and len(set(LOGOS)) == 61
DEFAULT_LOGO = '🦅'


def team_logo(team_id):
    return LOGOS[(int(team_id) * 17) % len(LOGOS)]


def valid_logo(text):
    """One emoji (a joined sequence of up to eight characters counts as one); letters, digits and markup never."""
    text = (text or '').strip()
    return bool(text) and len(text) <= 8 and all(not ch.isascii() for ch in text) and any(ord(ch) >= 0x2190 for ch in text)
BOT_OPERATING_RESERVE = 250_000
# Older entries only stored the display name. Bot names are stable within a career.
ACTIVITY_OWN = """COALESCE(a.own, CASE WHEN w.state IS NOT NULL THEN NOT EXISTS (
    SELECT 1 FROM json_each(w.state, '$.teams') bot
    WHERE bot.key <> 'human' AND json_extract(bot.value, '$.name') = a.team
) ELSE a.team = d.team_name END, 0)"""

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
        'at REAL NOT NULL, team TEXT NOT NULL, kind TEXT NOT NULL, details TEXT NOT NULL, own INTEGER)'
    )
    if 'own' not in {row[1] for row in conn.execute('PRAGMA table_info(career_activity)')}:
        with conn:
            conn.execute('BEGIN IMMEDIATE')
            if 'own' not in {row[1] for row in conn.execute('PRAGMA table_info(career_activity)')}:
                conn.execute('ALTER TABLE career_activity ADD COLUMN own INTEGER')
    conn.execute('CREATE INDEX IF NOT EXISTS career_activity_time ON career_activity(player_id, at, id)')
    conn.execute(
        'CREATE TABLE IF NOT EXISTS career_activity_read ('
        'player_id TEXT PRIMARY KEY, last_id INTEGER NOT NULL)'
    )


def activity(conn, d, world, team_id, at, kind, **details):
    conn.execute(
        'INSERT INTO career_activity (player_id, at, team, kind, details, own) VALUES (?, ?, ?, ?, ?, ?)',
        (d['player_id'], at, _team_name(d, world, team_id), kind, json.dumps(details), team_id == HUMAN)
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
        f'''SELECT COUNT(*) FROM career_activity a
            LEFT JOIN career_world w ON w.player_id=a.player_id
            LEFT JOIN driver d ON d.player_id=a.player_id
            WHERE a.player_id=? AND a.at>=? AND a.id>? AND NOT ({ACTIVITY_OWN})''',
        (pid, now - ACTIVITY_KEEP, _activity_cursor(conn, pid))
    ).fetchone()[0]


def read_activity(conn, pid, now):
    cursor = _activity_cursor(conn, pid)
    rows = conn.execute(
        f'''SELECT a.id, a.at, a.team, a.kind, a.details, {ACTIVITY_OWN} AS own
            FROM career_activity a
            LEFT JOIN career_world w ON w.player_id=a.player_id
            LEFT JOIN driver d ON d.player_id=a.player_id
            WHERE a.player_id=? AND a.at>=? ORDER BY a.at DESC, a.id DESC''',
        (pid, now - ACTIVITY_KEEP)
    ).fetchall()
    last_id = max((row['id'] for row in rows), default=cursor)
    if last_id > cursor:
        conn.execute(
            'INSERT INTO career_activity_read VALUES (?, ?) '
            'ON CONFLICT(player_id) DO UPDATE SET last_id=excluded.last_id', (pid, last_id)
        )
    return [dict(id=row['id'], at=row['at'], team=row['team'], kind=row['kind'], own=bool(row['own']),
                 unread=not row['own'] and row['id'] > cursor, details=json.loads(row['details'])) for row in rows]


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
    skills = {k: round(rnd.uniform(low, high), 2) for k in D['SKILLS']}
    # No talent ceiling: the permanent character, found by the scout for juniors, sets how high a driver can be rated.
    top = int(cap) if junior else 100
    return dict(id=ident, name=identity['latin'], name_identity=identity, skills=skills, potential=dict(skills),
                character={k: rnd.randint(max(0, top - 45), top) if junior else rnd.randrange(101) for k in ('aggression', 'defence', 'patience')},
                age=rnd.randint(15, 16) if junior else 17, born_at=now)


def auction(ident, pilot, seller, price, now, initial=False):
    return dict(id=ident, pilot=pilot, seller=seller, price=price, ends=now + AUCTION_LENGTH,
                bidder=None, bid=0, initial=initial, closed=False)


def init(conn, d, language, timezone=None, *, started=None):
    started = d['created'] if started is None else started
    seed = hashlib.sha256(f"{d['player_id']}:{started}".encode()).hexdigest()
    timezone = zone(timezone).key
    world = dict(seed=seed, started=started, timezone=timezone, friday=None, market_started=None, bot_turn=0, event=0,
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
    if D['tracks'].championship_ready(d.get('own')):
        world['market_started'] = started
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
    if team_id == HUMAN and not D['tracks'].championship_ready(d.get('own')):
        return 'championship_circuit'
    if listing is None or listing['closed'] or at >= listing['ends'] or team_id == listing['seller']:
        return 'offer'
    if listing['bidder'] == team_id:
        return 'transfer_bid'
    if listing['initial']:
        opened = world.get('market_started', world['started'])
        if opened is None or at < opened:
            return 'offer'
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
        skills=pilot['skills'], potential=pilot['potential'], reach=dict(pilot.get('reach') or {}), character=pilot['character'],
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
    if world['initial_done'] or world.get('market_started', world['started']) is None:
        return
    starters = [item for item in world['auctions'].values() if item['initial']]
    if not starters or not all(item['closed'] for item in starters):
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
    refresh_calendar(conn, world, d, settled_at)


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
        if item['initial'] and world.get('market_started', world['started']) is None:
            continue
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
    opened = world.get('market_started', world['started'])
    if not world['initial_done'] and (opened is None or at < opened):
        return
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


def _junior_order(team):
    """The juniors from the best to the weakest by overall: the first KART_FIELD race in the kart, as for the player."""
    return sorted(team['juniors'], key=overall, reverse=True)


def _bot_kart(team, rnd, at):
    coach = D['bot_manager'].coach(team, at)
    for pilot in _junior_order(team)[:D['academy'].KART_FIELD]:
        day_form = rnd.gauss(.12, .26)
        for key, level in pilot['skills'].items():
            lap_samples = [rnd.gauss(day_form + (level - 32) / 140, .58) for _ in range(D['kart'].LAPS)]
            gain = max(-1, min(1, sum(lap_samples) / len(lap_samples))) + coach
            pilot['skills'][key] = round(D['training_rules'].capped(level, gain, 25), 3)


def _bot_home_sessions(conn, d, world, team_id, team, senior, at, day, rnd):
    tracks, economy, kart = D['tracks'], D['economy'], D['kart']
    seats = team.setdefault('seats', dict.fromkeys(tracks.SEAT_PRICE, 0))
    fans = team.get('fans', 0)
    if fans:
        # Size the stands for good weather; racing revenue and the operating reserve
        # still limit how much the team can build at a time.
        juniors = team['juniors']
        peak = int(fans * max(economy.quality(juniors), economy.quality(senior)) / 100)
        capacity = sum(seats.values())
        room = peak - capacity
        if room > (0 if not capacity else capacity // 10):
            batch = min(100, room)
            standing, vip = batch // 4, batch // 50
            addition = dict(seated=batch - standing - vip, free=standing, vip=vip)
            cost = tracks.seats_cost(addition)
            if team['balance'] >= cost + BOT_OPERATING_RESERVE:
                _money(conn, d, world, team_id, -cost, 'grandstands')
                for key, count in addition.items():
                    seats[key] += count
                activity(conn, d, world, team_id, at, 'circuit_update')

    # The offline world uses the game's fallback forecast so catch-up is reproducible.
    _, longitude = economy.COUNTRY_CENTRES.get(team.get('country'), (0, 0))
    local = datetime.fromtimestamp(at, zone('UTC')) + timedelta(hours=round(longitude / 15))
    conditions = D['forecast'](local.toordinal())[local.hour]
    previous_day = world['started'] + world.get('day', 0) * DAY
    venue = dict(seats=seats)
    if team['juniors']:
        starts, stamp = kart.refill(team.get('kart_starts', kart.LIMIT), team.get('kart_stamp', previous_day), at)
        if starts and rnd.random() < .9:
            sales = economy.club_tickets(venue, fans, team['juniors'], conditions, 'kart', tracks.SEAT_PRICE)
            _bot_kart(team, rnd, at)
            _money(conn, d, world, team_id, sales['income'], 'tickets')
            starts -= 1
            activity(conn, d, world, team_id, at, 'kart', tickets=sales)
        team.update(kart_starts=starts, kart_stamp=stamp)

    if len(senior) == 2:
        starts, stamp = kart.refill(team.get('practice_starts', kart.LIMIT), team.get('practice_stamp', previous_day), at)
        cars = team['cars']
        if (starts and not team_weekend(world, team_id) and max(max(car['parts'].values()) for car in cars) < .7
                and rng(world, 'home practice', team_id, day).random() < .8):
            if _bot_private_practice(conn, d, world, team_id, team, senior, venue, conditions, at):
                starts -= 1
        team.update(practice_starts=starts, practice_stamp=stamp)


def _bot_drive(team, pilot, rnd, at, *, race=False, wet=False, crash=False, share=1.0, practice=False):
    """A bot's session on the circuit: the driving earns points, the hall's potential decides how many become skill.
    In a practice it keeps only the share of its goals it reached, as the player does."""
    dt = D['drive_training']
    q = dt.bot_quality(pilot['skills'], rnd, race=race, wet=wet, crash=crash)
    if practice:
        share *= D['practice_goals'].bot_share(rnd, q.get('pace', .5), wet)
    pilot['reach'] = D['training_rules'].reach(pilot)
    return dt.realize(pilot, dt.points(q, share, D['bot_manager'].coach(team, at)))


def _bot_session_learning(world, weekend, level, key, rows, at):
    """Every bot driver who took part in a league session learns from it, three practices counting as three. The
    session also costs the driver's energy and wears the car, as the player's sessions do."""
    rnd = rng(world, 'drive learning', level, weekend['week'], key)
    # a championship race is about RACE_MIN_KM long, so the lap count gives the circuit's length
    length = D['tracks'].RACE_MIN_KM * 1000 / max(1, weekend.get('laps', 1))
    sessions = 3 if key == 'practice' else 1
    for row in rows:
        owner = row.get('owner')
        team = world['teams'].get(owner) if owner and owner != HUMAN else None
        pilot = next((p for p in (team or {}).get('senior', ()) if p.get('id') == row['id']), None)
        if pilot is None:
            continue
        crash = row.get('dnf') == 'crash'
        share = 1.0 if not row.get('dnf') else min(1.0, row.get('laps', 0) / max(1, weekend.get('laps', 1)))
        for _ in range(sessions):
            _bot_drive(team, pilot, rnd, at, race=key == 'race', crash=crash, share=share, practice=key == 'practice')
        laps = (row.get('laps', 0) if key == 'race' else
                sum(_billed_timed_laps(stage, weekend['laps'], row.get('time') or D['tracks'].ai_lap(50, 20) * weekend['pace'])
                    for stage in (range(3) if key == 'practice' else (3,))))
        D['bot_manager'].league_session(world, owner, team, row, key, laps * length / 1000, at)


def _bot_practice_drivers(team, senior, at):
    """Who drives the cars of a private practice. Like the player, a team with a driver in reserve lends a car to him
    for the session (nobody is moved): the reserve with the most room left to grow, in the car of the titular who has
    the least, when his room is bigger and he has the energy. The team itself does not change."""
    rules, bots = D['training_rules'], D['bot_manager']
    room = lambda p: sum(level - p['skills'][k] for k, level in rules.reach(p).items()) / len(p['skills'])
    reserves = [p for p in team['senior'] if all(p['id'] != s['id'] for s in senior)]
    need = lambda p: rules.driving_energy(D['energy_cost']('practice', D['economy'].PRACTICE_LAPS), p['skills']['fitness'])
    reserves = [p for p in reserves if bots.energy(team, p, at) >= need(p)]
    if not reserves:
        return senior
    best = max(reserves, key=lambda p: (room(p), p['id']))
    seat = min(range(len(senior)), key=lambda i: (room(senior[i]), i))
    if room(best) <= room(senior[seat]) + .25:
        return senior
    return [best if i == seat else p for i, p in enumerate(senior)]


def _bot_private_practice(conn, d, world, team_id, team, senior, venue, conditions, at):
    """The player's private practice on the own circuit: tyres, a thousand for every lap and the drivers' energy."""
    economy, tracks, bots = D['economy'], D['tracks'], D['bot_manager']
    cars = team['cars']
    senior = _bot_practice_drivers(team, senior, at)
    laps = economy.PRACTICE_LAPS
    distance = tracks.MIN_LENGTH * (laps + 1)
    compound = 'W' if conditions['water'] >= D['kart'].WET_TYRE_WATER else 'M'
    tyre_rate = D['race_engine'].TYRES[compound][1]
    energy = [D['training_rules'].driving_energy(D['energy_cost']('practice', laps), p['skills']['fitness']) for p in senior]
    if any(bots.energy(team, p, at) < need for p, need in zip(senior, energy, strict=True)):
        return False
    fitted = [car.get('practice_tyres', {}).get(compound, 1) for car in cars]
    new_sets = [wear >= D['TYRE_DEAD'] for wear in fitted]
    cost = sum(new_sets) * D['TYRE_COST'][compound] + len(cars) * D['LAP_COST'] * (laps + 1)
    if team['balance'] < cost + BOT_OPERATING_RESERVE:
        return False
    sales = economy.club_tickets(venue, team.get('fans', 0), senior, conditions, 'practice', tracks.SEAT_PRICE)
    _money(conn, d, world, team_id, -cost, 'tyres')
    for index, (car, pilot, wear, replace, need) in enumerate(zip(cars, senior, fitted, new_sets, energy, strict=True)):
        used = distance * tyre_rate * (1.3 - .5 * pilot['skills']['tyreCare'] / 100)
        car.setdefault('practice_tyres', {})[compound] = min(1, (0 if replace else wear) + used)
        bots.wear_car(team, index, distance / 1000)
        bots.spend_energy(team, pilot, need, at)
        _bot_drive(team, pilot, rng(world, 'practice learning', team_id, at), at, wet=conditions['water'] >= .3, practice=True)
    _money(conn, d, world, team_id, sales['income'], 'tickets')
    activity(conn, d, world, team_id, at, 'training', laps=economy.PRACTICE_LAPS, tickets=sales)
    return True


def _grow_bot(conn, d, world, team_id, team, at, day):
    rnd = rng(world, 'team', team_id, day)
    def record(kind, **details):
        activity(conn, d, world, team_id, at, kind, **details)

    bots = D['bot_manager']
    bots.ensure(world, team_id, team, at)
    # the day's money first, as the player's team has it: sponsors in; salaries, cars, crews, staff and circuit out
    bots.manage_money(conn, d, world, team_id, team, at)
    cost = bots.circuit_cost()
    if not team.get('home') and team['balance'] >= cost + 4 * BOT_OPERATING_RESERVE:
        team['home'] = dict(cost=cost)
        team['balance'] -= cost
        record('circuit')
    if day // 7 != team['scouting_week']:
        team['scouting_week'] = day // 7
        people = D['name_source'].generate(country=team['country'], count=4, rng=rnd)
        cap = bots.scout_cap(team, at)
        options = [new_pilot(f"{world['seed']}-junior-{team_id}-{day}-{i}", p, rnd, junior=True, cap=cap, now=at)
                   for i, p in enumerate(people)]
        signed = max(options, key=lambda p: D['training_rules'].rating(p['skills'], p['character']))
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
    # Like the player, a bot releases a junior who waits outside the kart field and is clearly behind its last driver.
    ordered = _junior_order(team)
    if len(ordered) > D['academy'].KART_FIELD:
        last = overall(ordered[D['academy'].KART_FIELD - 1])
        for pilot in ordered[D['academy'].KART_FIELD:]:
            if overall(pilot) < last - 3:
                team['juniors'].remove(pilot)
                record('academy_release', person=_activity_person(pilot))
    if team.get('home'):
        _bot_home_sessions(conn, d, world, team_id, team, _senior(conn, d, world, team_id), at, day, rnd)
    for pilot in team['senior']:
        origin = pilot.get('age_origin', pilot['born_at'])
        before = 17 + max(0, pilot.get('age_checked', origin) - origin) / year
        age = 17 + max(0, at - origin) / year
        for key in D['SKILLS']:
            loss = D['_age_penalty'](age, key) - D['_age_penalty'](before, key)
            if loss > 0:
                pilot['skills'][key] = max(25, pilot['skills'][key] - loss)
                pilot['potential'][key] = max(25, pilot['potential'][key] - loss)
                D['training_rules'].lower_with_skill(pilot, key, loss)
        pilot.update(age=int(age), age_origin=origin, age_checked=at)
    # the garage, the people and the hall, by the player's rules (bot_manager.py)
    bots.manage_team(conn, d, world, team_id, team, at, rnd)


OUTLOOK_YEARS = 3


def _outlook(pilot):
    """The level the pilot is expected to have in a few years: the room he can still grow into (more of it while he
    is young) less what age will take from him."""
    age = pilot.get('age', 25)
    share = min(.7, max(.15, (34 - age) / 10))
    total = 0
    for key, level in pilot['skills'].items():
        room = max(0, D['training_rules'].reach(pilot).get(key, level) - level)
        loss = D['_age_penalty'](age + OUTLOOK_YEARS, key) - D['_age_penalty'](age, key)
        total += level + room * share - max(0, loss)
    return total / len(pilot['skills'])


def _team_value(pilots, future):
    """What a squad is worth to its team: its two drivers now and the two it will have in a few years."""
    now = sorted(map(overall, pilots), reverse=True)[:2]
    later = sorted(map(_outlook, pilots), reverse=True)[:2]
    return sum(now) + future * sum(later)


def _bot_surplus(world, team_id, available):
    """Whom a bot lets go. Not always the weakest: it asks what the squad is worth without each one, now and later,
    and gives up the one whose loss costs it least. How much it cares about the future differs from team to team, so
    one keeps a young driver to grow while another sells an ageing one before he declines."""
    future = .4 + rng(world, 'foresight', team_id).random() * .9
    return max(available, key=lambda p: (_team_value([q for q in available if q is not p], future), -overall(p), p['id']))


def _bot_market(conn, d, world, team_id, team, at, day):
    rnd = rng(world, 'market', team_id, day)
    if world['initial_done'] and len(team['senior']) > 2 and rnd.random() < .6:
        available = [p for p in team['senior'] if not listed(world, p['id'])]
        if len(available) > 2:
            surplus = _bot_surplus(world, team_id, available)
            if overall(surplus) < 33 and rnd.random() < .20:
                team['senior'].remove(surplus)
                activity(conn, d, world, team_id, at, 'dismiss_pilot', person=_activity_person(surplus))
            else:
                price = round(max(45_000, overall(surplus) ** 2 * 50) / PRICE_ROUNDING) * PRICE_ROUNDING
                world['auctions'][surplus['id']] = auction(surplus['id'], surplus, team_id, price, at)
                activity(conn, d, world, team_id, at, 'listed', person=_activity_person(surplus), amount=price)
    _bot_bid(conn, d, world, team_id, team, rnd, at)


def _bot_senior(team):
    return sorted(team['senior'], key=overall, reverse=True)[:2]


def _senior(conn, d, world, team_id):
    if team_id != HUMAN:
        return _bot_senior(world['teams'][team_id])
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


def season_number(week):
    """The league formation is season 1 and every block of SEASON rounds after it counts on."""
    return 1 if week <= FORMATION else (week - FORMATION - 1) // SEASON + 2


def _archive_season(d, world, week):
    """Keep the finished season before the points are cleared and the teams move between divisions."""
    history = world.setdefault('history', [])
    number = season_number(week)
    if any(entry['season'] == number for entry in history):
        return
    first = 1 if number == 1 else FORMATION + (number - 2) * SEASON + 1
    divisions = []
    for level in LEVELS:
        teams = []
        for team_id in _order(world, _members(world, level)):
            team = world['teams'][team_id]
            mine = team_id == HUMAN
            teams.append(dict(name=d['team_name'] if mine else team['name'], mine=mine, points=team['points'],
                              wins=team['wins'], fans=team.get('fans', 0)))
        drivers = [dict(name=p['name'], team=p['team'], mine=p['owner'] == HUMAN, points=p['points'], wins=p['wins'])
                   for p in driver_order(world, level)]
        divisions.append(dict(level=level, teams=teams, drivers=drivers))
    races = []
    for result in world['results']:
        if not first <= result['week'] <= week:
            continue
        rows = result['classification']
        winner = next((row for row in rows if not row.get('dnf')), None)
        races.append(dict(
            round=result['week'] - first + 1, track=result['track'],
            winner=dict(name=winner['name'], team=winner['team']) if winner else None,
            mine=[dict(name=row['name'], position=row.get('position') or i + 1, points=row.get('points', 0), dnf=bool(row.get('dnf')))
                  for i, row in enumerate(rows) if row['owner'] == HUMAN]))
    history.append(dict(season=number, formation=number == 1, division=world['teams'][HUMAN]['division'],
                        divisions=divisions, races=races))


def _promote(conn, d, world, week, weekend):
    if week == FORMATION or (week > FORMATION and (week - FORMATION) % SEASON == 0):
        _archive_season(d, world, week)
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

    calendar = world['calendar']
    tracks = D['tracks']
    home = tracks.OWN
    weekend = world.get('weekend')
    first_unopened = round_of(week) - 1 + int(bool(weekend and weekend['week'] == week))
    if not tracks.championship_ready(d.get('own')):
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


def round_of(week):
    return week if week <= FORMATION else (week - FORMATION - 1) % SEASON + 1


def _human_cars(conn, d):
    """The player's cars for the league's timing, valued like the computer's: fitted designs and wear (bot_manager)."""
    bots, pl = D['bot_manager'], D['parts_lab']
    lab = d['lab'] if isinstance(d.get('lab'), dict) else pl.load_lab(d.get('lab'))
    fitted_of = {row['id']: (json.loads(row['profile']).get('fitted') or {})
                 for row in conn.execute('SELECT id, profile FROM team_car WHERE player_id=?', (d['player_id'],))}
    cars = []
    for c in D['team'].roster(conn, d)['cars']:
        active = c['id'] == d.get('car_id')
        fitted = (d.get('fitted') if active else fitted_of.get(c['id'])) or {}
        parts = (d.get('parts') if active and isinstance(d.get('parts'), dict) else c['parts']) or {}
        value, wear = bots.car_value(lab, fitted, parts, c['level'])
        cars.append(dict(value=value, wear=wear))
    return cars


def _roster(conn, d, world, members):
    result = []
    bots = D['bot_manager']
    for team_id in members:
        team = world['teams'][team_id]
        if team_id == HUMAN:
            cars = _human_cars(conn, d)
        else:
            bots.ensure(world, team_id, team, world['started'] + world.get('day', 0) * DAY)
            cars = [dict(zip(('value', 'wear'), bots.bot_car_value(team, i))) for i in range(len(team['cars']))]
        name = d['team_name'] if team_id == HUMAN else team['name']
        for index, pilot in enumerate(_senior(conn, d, world, team_id)):
            car = cars[index]
            result.append(dict(
                id=pilot['id'], name=pilot['name'], name_identity=pilot['name_identity'], team=name,
                owner=team_id, skills=pilot['skills'], character=pilot['character'],
                country=pilot['name_identity']['country'], age=pilot['age'], car=round(car['value'], 3), car_index=index,
                wear=car['wear'], col=0 if team_id == HUMAN else 1 + int(team_id) % 7,
                # the computer's crews are people hired and trained like the player's (bot_manager)
                crew={} if team_id == HUMAN else {p: dict(m, energy=m.get('energy', 100)) for p, m in
                                                 (team['crews'][index] if index < len(team['crews']) else {}).items() if m},
            ))
    return result


def _scores(world, weekend, level, phase):
    grid = {row['id']: index for index, row in enumerate(weekend['fields'][str(level)].get('qualifying', []))}
    practice = {row['id']: index for index, row in enumerate(weekend['fields'][str(level)].get('practice', []))}
    rnd = rng(world, 'timing', level, weekend['week'], phase)
    rows = []
    for p in weekend['rosters'][str(level)]:
        skill = p['skills']
        pace = _base_pace(p)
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
            row.update(best_lap=round(row['time'] * .985, 3),
                       laps=rnd.randrange(1, laps) if dnf else laps,
                       dnf=rnd.choice(('crash', 'failure')) if dnf else None,
                       time=None if dnf else round(row['time'] * laps + rnd.uniform(5, 23), 3),
                       points=0 if dnf else None)
        rows.sort(key=lambda row: (row['time'] is None, row['time'] or -row['laps']))
        for i, row in enumerate(rows):
            row['position'] = i + 1
            if row['points'] is None:
                row['points'] = D['season'].POINTS[i] if i < len(D['season'].POINTS) else 0
        fastest = D['economy'].fastest_lap(rows)
        if fastest:
            fastest['points'] += D['economy'].FASTEST_LAP_POINTS
    return rows


def _base_pace(pilot):
    return D['tracks'].ai_lap(overall(pilot), pilot['car'])


def _open_weekend(conn, d, world, week):
    if week == 1:
        for team_id in _waiting(conn, d, world)[:GRID]:
            _move(world, team_id, LEVELS[0])
    _calendar(world, d, week)
    track = world['calendar'][round_of(week) - 1]
    circuit = D['track_of'](d, track)
    members = {str(level): _members(world, level) for level in LEVELS}
    world['weekend'] = dict(week=week, track=track, phase=0, members=members,
                            pace=circuit['ref']['pace'], laps=D['tracks'].race_laps(circuit), deferred_billing=True,
                            fields={str(level): {} for level in LEVELS},
                            rosters={key: _roster(conn, d, world, value) for key, value in members.items()})


def team_weekend(world, team_id=HUMAN):
    """True from the opening of a race weekend to its race when the team takes part: its drivers are at the circuit
    and have only the official sessions there, no private practice anywhere. Bots follow the same rule."""
    weekend = world.get('weekend') if world else None
    return bool(weekend and any(team_id in members for members in (weekend.get('members') or {}).values()))


def home_circuit_locked(world):
    weekend = world.get('weekend') if world else None
    return bool(weekend and weekend['track'] == D['tracks'].OWN)


def refresh_calendar(conn, world, d, at):
    started = False
    if not world['event'] and not world.get('calendar_started'):
        ready = (world['initial_done'] and D['tracks'].championship_ready(d.get('own'))
                 and len(human_roster(conn, d)) >= 2)
        if not ready:
            # Saves from before the prerequisites may already have an unused calendar.
            changed = world['friday'] is not None or bool(world['calendar'])
            if changed:
                world.update(friday=None, calendar=[])
                world.pop('calendar_block', None)
            return changed
        if world['friday'] is None:
            world['friday'] = first_friday(at, world.get('timezone'))
        world['calendar_started'] = True
        started = True
    return _calendar(world, d, world['event'] // 4 + 1) or started


def prepare_schedule(conn, world, d, at):
    changed = False
    if not world['initial_done']:
        opened = world.get('market_started', world['started'])
        if D['tracks'].championship_ready(d.get('own')):
            if opened is None:
                world['market_started'] = at
                for item in world['auctions'].values():
                    if item['initial'] and not item['closed']:
                        item['ends'] = max(item['ends'], at + AUCTION_LENGTH)
                        if 'response_at' in item:
                            item['response_at'] = max(item['response_at'], at + 120)
                changed = True
        elif opened is not None:
            world['market_started'] = None
            changed = True
    return refresh_calendar(conn, world, d, at) or changed


def weekend_estimate(d, track):
    circuit = D['track_of'](d, track)
    if not circuit:
        return None
    season, tracks = D['season'], D['tracks']
    cars = len(season.KEYS)
    race_laps = tracks.race_laps(circuit)
    laps = sum(season.billed_lap_limit(stage, race_laps) for stage in range(len(season.PHASES)))
    return D['weekend_trip_fee'](d, track) + cars * (season.TYRE_FEE + laps * D['LAP_COST'])


def _billed_timed_laps(stage, race_laps, lap_time):
    season = D['season']
    return min(season.billed_lap_limit(stage, race_laps),
               1 + int(season.DURATIONS[stage] / max(1, lap_time)))


def _expected_weekend_cost(d, track, entries, timed_share):
    circuit = D['track_of'](d, track)
    if not circuit:
        return None
    season = D['season']
    race_laps = D['tracks'].race_laps(circuit)
    pace = circuit['ref']['pace']
    timed_stages = [stage for stage, duration in enumerate(season.DURATIONS) if duration is not None]
    timed_laps = sum(_billed_timed_laps(stage, race_laps, _base_pace(pilot) * pace)
                     for pilot in entries for stage in timed_stages)
    laps = len(entries) * race_laps + round(timed_laps * timed_share)
    return D['weekend_trip_fee'](d, track) + len(entries) * season.TYRE_FEE + laps * D['LAP_COST']


def credit_forecast(conn, d, now):
    """Estimate a weekly race budget from the current field and recent results."""
    world = load(conn, d['player_id'])
    if not world or world['friday'] is None:
        return None
    division = world['teams'][HUMAN]['division']
    if division is None:
        return None
    event = world['event']
    week = event // 4 + 1
    prize_division = prize_level(world, division)
    members = _members(world, division)
    field = sorted(_roster(conn, d, world, members),
                   key=lambda p: _base_pace(p) + (.4 if p['owner'] == HUMAN else 0))
    if not any(p['owner'] == HUMAN for p in field):
        return None
    points = D['season'].POINTS
    # Allow for variation in pace and reliability instead of underwriting a perfect race.
    rows = [dict(p, position=i, points=points[i - 1] if i <= len(points) else 0,
                 best_lap=None, dnf=False) for i, p in enumerate(field, 1)]
    economy = D['economy']
    awards = economy.race_awards(rows, prize_division)
    own = [r for r in rows if r['owner'] == HUMAN]
    model_prize = awards['teams'][HUMAN] + sum(awards['drivers'].get(r['id'], 0) for r in own)
    model_points = sum(r['points'] for r in own)

    recent = [r for r in world['results'][-5:] if r['week'] >= week - 5]
    actual_points = [sum(r['points'] for r in result['classification'] if r['owner'] == HUMAN) for result in recent]
    actual_prizes = [r.get('team_prize', 0) + r.get('driver_prize', 0) + r.get('fastest_prize', 0)
                     for r in recent]
    expected_points = (2 * model_points + sum(actual_points)) / (2 + len(actual_points))
    expected_prize = (2 * model_prize + sum(actual_prizes)) / (2 + len(actual_prizes))
    manual_share = sum(not r.get('simulated', True) for r in recent) / len(recent) if recent else .25
    full_costs = [f['total_expenses'] for result in recent if (f := result.get('finance')) and not f.get('partial')]
    tracks = world['calendar'][round_of(week) - 1:][:3]
    estimates = [cost for track in tracks if (cost := _expected_weekend_cost(d, track, own, manual_share)) is not None]
    costs = full_costs or estimates
    cost = sum(costs) // len(costs) if costs else 0

    # The forecast assumes the team stays in its current division. Only count the next season payout.
    season_prize = 0
    season_end = None
    if week > FORMATION and len(recent) >= 2:
        remaining = SEASON - round_of(week) + 1
        standings = world['teams']
        projected = standings[HUMAN]['points'] + remaining * expected_points
        rank = 1 + sum(
            standings[other]['points'] * (1 + remaining / max(1, round_of(week) - 1)) >= projected
            for other in members if other != HUMAN
        )
        season_prize = economy.ranked_prize(rank, prize_division)
        season_end = _event_at(world, (week + remaining - 2) * 4 + 3)

    latest = world.get('weekend')
    if latest and division in latest.get('settled_divisions', ()):
        week += 1
    next_race = _event_at(world, (week - 1) * 4 + 3)
    return dict(prize=int(expected_prize), cost=cost, points=expected_points,
                next_race=max(now, next_race), season_prize=season_prize, season_end=season_end,
                manual_share=manual_share,
                podium_share=sum(any(row['owner'] == HUMAN and not row.get('dnf') and row['position'] <= 3
                                     for row in r['classification']) for r in recent) / max(1, len(recent)))


def record_timed_session(conn, d, run, outcome):
    world = load(conn, d['player_id'])
    weekend = world['weekend']
    if run.get('deferred_cost'):
        laps = len(outcome['laps']) + len((outcome.get('other') or {}).get('laps', ()))
        expense = weekend.setdefault('lap_expenses', {})
        expense[HUMAN] = expense.get(HUMAN, 0) + laps * run['lap_cost']
    income = weekend.setdefault('timed_income', {})
    income['tickets'] = income.get('tickets', 0) + (outcome.get('tickets') or {}).get('income', 0)
    income['sponsor_bonus'] = (income.get('sponsor_bonus', 0) + outcome['sponsor_bonus']
                              + (outcome.get('other') or {}).get('sponsor_bonus', 0))
    save(conn, d['player_id'], world)


def _track_session_costs(conn, d, world, rows, phase):
    weekend = world['weekend']
    season = D['season']
    stages = range(3) if phase == 'practice' else (3,)
    by_owner = defaultdict(list)
    for row in rows:
        by_owner[row['owner']].append(row)
    expenses = weekend.setdefault('lap_expenses', {})
    for owner, entries in by_owner.items():
        pending = stages
        if owner == HUMAN:
            # Completed sessions have verified lap counts. Old sessions were billed at launch.
            accounted = {row['kind'] for row in _manual_sessions(conn, d, world)
                         if row['status'] == 1 or not row['deferred']}
            pending = [stage for stage in stages if 'd5_' + season.PHASES[stage] not in accounted]
        laps = sum(_billed_timed_laps(stage, weekend['laps'], entry['time'] or D['tracks'].ai_lap(50, 20) * weekend['pace'])
                   for stage in pending for entry in entries)
        expenses[owner] = expenses.get(owner, 0) + D['LAP_COST'] * laps


def _manual_sessions(conn, d, world):
    week = world['weekend']['week']
    opening = _event_at(world, (week - 1) * 4)
    return conn.execute(
        """SELECT kind, status, json_extract(payload, '$.deferred_cost') AS deferred
           FROM career_session WHERE player_id=? AND kind GLOB 'd5_*'
           AND COALESCE(json_extract(payload, '$.weekend.league_week'), CASE WHEN started>=? THEN ? END)=?""",
        (d['player_id'], opening, week, week),
    )


def _settle_weekend_costs(conn, d, world, rows):
    weekend = world['weekend']
    season, tracks = D['season'], D['tracks']
    track = weekend['track']
    circuit = D['track_of'](d, track)
    by_owner = defaultdict(list)
    for row in rows:
        by_owner[row['owner']].append(row)
    human_expenses = dict(transport=0, circuit=0, tyres=0, tyres_returned=0, laps=0)
    for owner, entries in by_owner.items():
        hire = tracks.OFFICIAL_RENT_RACE if track != tracks.OWN else 0
        tyres = len(entries) * season.TYRE_FEE
        race_laps = sum(row['laps'] for row in entries)
        if owner == HUMAN:
            state = season.ensure(conn, d, world)
            transport = D['weekend_trip_fee'](d, track) - hire
            if state.get('trip_paid'):
                transport = hire = 0
            charged = [slot for slot in state['slots'].values() if not slot.get('tyre_paid')]
            tyres = len(charged) * season.TYRE_FEE
            # the sets go back after the race: what is left of them is taken off the bill
            returned = sum(season.tyre_return(slot) for slot in charged)
            if any(row['kind'] == 'd5_race' and not row['deferred']
                   for row in _manual_sessions(conn, d, world)):
                race_laps = 0
        else:
            country = D['economy'].COUNTRY_CENTRES.get(world['teams'][owner].get('country'))
            location = (circuit.get('lat'), circuit.get('lon'))
            km = tracks.distance_km(country, location) if country and None not in location else 0
            transport = tracks.travel_cost('race', km)
            if owner in weekend.get('bot_session_allocations', ()):
                transport = hire = tyres = 0
            if track == tracks.OWN and tracks.hosting_income_eligible(d.get('own')):
                hire = tracks.ENTRY_FEE
            # the computer's sets go back after the race too, by the player's rule (season.tyre_return)
            if tyres:
                timed = weekend.get('lap_expenses', {}).get(owner, 0) // D['LAP_COST']
                returned = D['bot_manager'].tyre_return(world['teams'][owner], timed + race_laps,
                                                        tracks.RACE_MIN_KM * 1000 / max(1, weekend['laps']))
                returned = min(returned, tyres)
            else:
                returned = 0
        laps = weekend.get('lap_expenses', {}).get(owner, 0) + D['LAP_COST'] * race_laps
        expenses = dict(transport=transport, circuit=hire, tyres=tyres, laps=laps, tyres_returned=-returned)
        _money(conn, d, world, owner, -sum(expenses.values()), 'session')
        if owner == HUMAN:
            human_expenses = expenses
    return human_expenses


def prize_level(world, level):
    """Use the next lower division's prizes until the grid is full."""
    if len(_members(world, level)) >= GRID:
        return level
    return min(level + 1, LEVELS[0])


def _driver_rank(pilot):
    return -pilot['points'], -pilot['wins'], pilot['name'], pilot['id']


def driver_order(world, level):
    return sorted((p for p in world.get('driver_points', {}).values() if p['division'] == level),
                  key=_driver_rank)


def _division_driver_standings(d, world, level, members, human_entries):
    drivers = {pilot['id']: pilot for pilot in driver_order(world, level)}
    for owner in members:
        if owner == HUMAN:
            entries = ((entry['pilot_id'], entry) for entry in human_entries if entry['pilot_id'])
            team_name = d['team_name']
        else:
            team = world['teams'][owner]
            entries = ((pilot['id'], pilot) for pilot in _bot_senior(team))
            team_name = team['name']
        for ident, pilot in entries:
            record = drivers.get(ident, {})
            drivers[ident] = dict(id=ident, name=pilot['name'], name_identity=pilot.get('name_identity'),
                                  owner=owner, team=team_name, division=level,
                                  points=record.get('points', 0), wins=record.get('wins', 0))
    return sorted(drivers.values(), key=_driver_rank)


def _grow_fans(world, rows, level):
    order = D['economy'].team_order(rows)
    standings = _order(world, _members(world, level))
    drivers = driver_order(world, level)
    ranks = {p['id']: place for place, p in enumerate(drivers, 1)}
    for place, owner in enumerate(order, 1):
        own = [row for row in rows if row['owner'] == owner]
        team = world['teams'][owner]
        growth = D['economy'].fan_change(
            team.get('fans', 0), (place, len(order)), [(row['position'], len(rows)) for row in own],
            (standings.index(owner) + 1, len(standings)),
            [(ranks[row['id']], len(drivers)) for row in own],
        )
        team.update(fans=team.get('fans', 0) + growth, last_fan_growth=growth)


def _season_prizes(conn, d, world, level):
    tier = prize_level(world, level)
    for place, owner in enumerate(_order(world, _members(world, level)), 1):
        _money(conn, d, world, owner, D['economy'].ranked_prize(place, tier), 'championship_prize')
    for place, pilot in enumerate(driver_order(world, level), 1):
        award = D['economy'].ranked_prize(place, tier, individual=True)
        _money(conn, d, world, pilot['owner'], award, 'championship_prize', pilot['name'])


def local_tickets(d, world, roster, conditions, kind):
    fans = (world or {}).get('teams', {}).get(HUMAN, {}).get('fans', 0)
    return D['economy'].club_tickets(d.get('own'), fans, roster, conditions, kind, D['tracks'].SEAT_PRICE)


def league_tickets(d, world, level, conditions):
    economy, tracks = D['economy'], D['tracks']
    own = d.get('own')
    weekend = world and world.get('weekend')
    if not weekend or weekend['track'] != tracks.OWN or not tracks.hosting_income_eligible(own):
        return dict(economy.tickets(None, 0, 'race', tracks.SEAT_PRICE), fees=0)
    roster = weekend['rosters'][str(level)]
    active = {p['owner'] for p in roster}
    audience = 0
    for owner in sorted(active):
        team = world['teams'][owner]
        country = economy.COUNTRY_CENTRES.get(team.get('country'))
        distance = 0
        if owner != HUMAN and country and own.get('lat') is not None and own.get('lon') is not None:
            distance = tracks.distance_km(country, (own['lat'], own['lon']))
        quality = economy.quality([p for p in roster if p['owner'] == owner])
        audience += economy.demand(team.get('fans', 0), quality, conditions, distance)
    fees = tracks.ENTRY_FEE * len(active - {HUMAN})
    return dict(economy.tickets(own, audience, 'race', tracks.SEAT_PRICE), fees=fees)


def _snapshot_league_tickets(conn, d, world, at):
    weekend = world['weekend']
    if weekend['track'] != D['tracks'].OWN or 'tickets' in weekend:
        return
    state = dict(seed=rng(world, 'race', weekend['week']).getrandbits(30), round=round_of(weekend['week']))
    forecast, info = D['season'].weather_state(state, 4)
    conditions = forecast[info['hour']]
    place = D['circuit_place'](d, weekend['track'])
    if place:
        conditions = D['weather'].cached_at(conn, *place, at, info['hour']) or conditions
    weekend['tickets'] = {str(level): league_tickets(d, world, level, conditions) for level in LEVELS}


def pay_tickets(conn, d, world, tickets):
    if tickets:
        _money(conn, d, world, HUMAN, tickets['income'], 'tickets')
        _money(conn, d, world, HUMAN, tickets.get('fees', 0), 'hosting')


def _settle_league_race(conn, d, world, level, sponsor_bonus=0):
    weekend = world['weekend']
    week = weekend['week']
    human_level = world['teams'][HUMAN]['division']
    rows = weekend['fields'][str(level)]['race']
    expenses = _settle_weekend_costs(conn, d, world, rows)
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
        if row['owner'] != HUMAN:
            # reputation and the sponsors' bonuses by the player's rules
            bonus = D['bot_manager'].race_result(team, dict(row, position=position + 1), _event_at(world, world['event'] - 1) or 0)
            _money(conn, d, world, row['owner'], bonus, 'sponsor_bonus')
    awards = D['economy'].race_awards(rows, prize_level(world, level))
    driven = level == human_level and bool(weekend.get('human_race'))
    for row in rows:
        owner = row['owner']
        if owner != HUMAN or not driven:
            _money(conn, d, world, owner, awards['drivers'].get(row['id'], 0), 'prize', row['name'])
    for owner, award in awards['teams'].items():
        if owner != HUMAN or not driven:
            _money(conn, d, world, owner, award, 'prize')
    fastest = awards['fastest']
    if fastest:
        fastest['fastest'] = True
        owner = fastest['owner']
        if owner != HUMAN or not driven:
            _money(conn, d, world, owner, awards['fastest_prize'], 'fastest_prize', fastest['name'])
    ticket_sales = weekend.get('driven_tickets') if driven else weekend.get('tickets', {}).get(str(level))
    if not driven:
        pay_tickets(conn, d, world, ticket_sales)
    if ticket_sales and level != human_level:
        results = world.setdefault('hosting_results', [])
        results.append(dict(week=week, division=level, tickets=ticket_sales))
        del results[:-SEASON * len(LEVELS)]
    _grow_fans(world, rows, level)
    weekend.setdefault('settled_divisions', []).append(level)
    if level == human_level:
        result = dict(
            week=week, track=weekend['track'], classification=rows, simulated=not driven,
            tickets=ticket_sales, team_prize=awards['teams'].get(HUMAN, 0),
            driver_prize=sum(awards['drivers'].get(row['id'], 0) for row in rows if row['owner'] == HUMAN),
            fastest_prize=awards['fastest_prize'] if fastest and fastest['owner'] == HUMAN else 0,
        )
        timed_income = weekend.get('timed_income', {})
        tickets = ticket_sales or {}
        income = dict(
            prizes=result['team_prize'] + result['driver_prize'] + result['fastest_prize'],
            tickets=tickets.get('income', 0) + timed_income.get('tickets', 0),
            hosting=tickets.get('fees', 0),
            sponsor_bonus=sponsor_bonus + timed_income.get('sponsor_bonus', 0),
        )
        result['finance'] = dict(expenses=expenses, income=income,
                                 total_expenses=sum(expenses.values()), total_income=sum(income.values()),
                                 net=sum(income.values()) - sum(expenses.values()),
                                 partial=not weekend.get('deferred_billing'))
        world['results'].append(result)
        return result


def _end_phase(conn, d, world, phase, at):
    weekend = world['weekend']
    week = weekend['week']
    key = PHASES[phase]
    kind = ('d5_fp%', 'd5_qualifying', 'd5_race')[phase]
    conn.execute("UPDATE career_session SET status=2 WHERE player_id=? AND status=0 AND kind LIKE ?",
                 (d['player_id'], kind))
    human_level = world['teams'][HUMAN]['division']
    if phase == 2:
        _snapshot_league_tickets(conn, d, world, _event_at(world, world['event'] - 1) or at)
    for level in LEVELS:
        if len(weekend['members'][str(level)]) < 2:
            continue
        field = weekend['fields'][str(level)]
        if key not in field:
            field[key] = _scores(world, weekend, level, key)
        if phase != 2:
            _track_session_costs(conn, d, world, field[key], key)
        _bot_session_learning(world, weekend, level, key, field[key], at)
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
            if level not in weekend.get('settled_divisions', ()):
                _settle_league_race(conn, d, world, level)
            if week > FORMATION and (week - FORMATION) % SEASON == 0:
                _season_prizes(conn, d, world, level)
    if phase == 2:
        _promote(conn, d, world, week, weekend)
        world['weekend'] = None
        _calendar(world, d, week + 1)
    else:
        weekend['phase'] = phase + 1
        if phase == 1:
            _snapshot_league_tickets(conn, d, world, at)


def _event_at(world, event):
    if world['friday'] is None:
        return None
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
    for team_id in teams:
        D['bot_manager'].ensure(world, team_id, world['teams'][team_id], now)
    turns_per_day = len(teams) * 2
    # Older careers completed all their bot actions together at the end of each day.
    turn = world.get('bot_turn', world.get('day', 0) * turns_per_day)
    scheduled_day = 0
    changed = prepare_schedule(conn, world, d, now)
    market_paused = world.get('market_started', world['started']) is None and not world['initial_done']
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
        calendar_at = _event_at(world, event) or float('inf')
        listings = [item for item in world['auctions'].values() if not (market_paused and item['initial'])]
        response_at = min((item['response_at'] for item in listings if 'response_at' in item),
                          default=float('inf'))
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
    if any(not item['closed'] and item['ends'] <= now for item in listings):
        settle_auctions(conn, d, world, now)
        changed = True
    if changed:
        save(conn, d['player_id'], world)
    expire_activity(conn, d['player_id'], now)
    return world


def public_market(conn, d, world, now):
    year = D['AGE_YEAR_SECONDS']
    can_bid = D['tracks'].championship_ready(d.get('own'))
    auctions = []
    for a in world['auctions'].values():
        if a['initial'] and world.get('market_started', world['started']) is None:
            continue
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
    return dict(initial=not world['initial_done'], can_bid=can_bid, starter_places=_starter_places(world, HUMAN), log=world['log'][-25:],
                owned=[dict(id=p['id'], name=p['name'], name_identity=p['name_identity'])
                       for p in human_roster(conn, d) if not listed(world, p['id'])],
                auctions=auctions)


def human_roster(conn, d):
    return [dict(p, id=p['pilot_id']) for p in
            (json.loads(row['profile']) for row in conn.execute(
                'SELECT profile FROM team_pilot WHERE player_id=? ORDER BY created,id', (d['player_id'],)
            ))]


def public_league(d, world, *, human_entries=()):
    week = world['event'] // 4 + 1
    weekend = world['weekend']
    round_number = round_of(week)
    first_of_block = week - round_number + 1
    results = {result['week']: result for result in world['results'][-SEASON:]}
    calendar = []
    for i, track in enumerate(world['calendar']):
        calendar_week = first_of_block + i
        result = results.get(calendar_week)
        finance = (result or {}).get('finance')
        calendar.append(dict(
            track=track, friday=_event_at(world, (calendar_week - 1) * 4),
            cost_estimate=weekend_estimate(d, track) if not result and calendar_week >= week else None,
            settled_cost=finance['total_expenses'] if finance and not finance['partial'] else None,
        ))
    divisions = []
    for level in LEVELS:
        members = _order(world, _members(world, level))
        divisions.append(dict(
            level=level,
            teams=[dict(name=d['team_name'] if team_id == HUMAN else world['teams'][team_id]['name'],
                        mine=team_id == HUMAN, points=world['teams'][team_id]['points'],
                        wins=world['teams'][team_id]['wins']) for team_id in members],
            drivers=_division_driver_standings(d, world, level, members, human_entries),
        ))
    return dict(week=week, formation=week <= FORMATION, round=round_number,
                season=season_number(week), history=world.get('history', []),
                friday=_event_at(world, (week - 1) * 4), phase_until=_event_at(world, world['event']),
                # the three days of the weekend: practices on Friday, qualifying on Saturday, the race on Sunday
                windows=[dict(phase=name, start=_event_at(world, (week - 1) * 4 + k), end=_event_at(world, (week - 1) * 4 + k + 1))
                         for k, name in enumerate(PHASES)] if world['friday'] is not None else None,
                phase=PHASES[weekend['phase']] if weekend else None,
                home_circuit_locked=home_circuit_locked(world), team_weekend=team_weekend(world),
                division=world['teams'][HUMAN]['division'],
                calendar=calendar, results=world['results'][-SEASON:], hosting_results=world.get('hosting_results', []),
                drivers=driver_order(world, world['teams'][HUMAN]['division']),
                divisions=divisions)


def session_state(conn, d, world, cached):
    season = D['season']
    weekend = world['weekend']
    week = world['event'] // 4 + 1
    level = world['teams'][HUMAN]['division']
    phase = weekend['phase'] if weekend else -1
    calendar = [dict(round=i + 1, track=track, status='pending')
                for i, track in enumerate(world['calendar'])]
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
    # Between weekends there is no weekend roster, so the rivals are the other members of the division itself.
    unfilled = bool(level and not weekend and not state.get('roster'))
    if new or old_phase != phase or unfilled:
        if level and weekend:
            rivals = [row for row in weekend['rosters'][str(level)] if row['owner'] != HUMAN]
        elif level:
            rivals = _roster(conn, d, world, [t for t in _members(world, level) if t != HUMAN])
        else:
            rivals = []
        state.update(league_phase=phase, entered=bool(level and weekend), roster=rivals)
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
    if new or old_phase != phase or calendar_changed or (unfilled and state['roster']):
        season.save(conn, d['player_id'], state)
    return state


def record_driven(conn, d, run, outcome, sponsor_bonus=0):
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
    lookup = {row['id']: row for row in weekend['rosters'][str(level)]}
    result = []
    for row in rows:
        ident = ids.get(row['id'], row['id'])
        person = lookup.get(ident, {})
        result.append(dict(row, id=ident, owner=HUMAN if row['id'] in ids else person.get('owner'),
                           name_identity=person.get('name_identity') or row.get('name_identity')))
    if all(row['owner'] for row in result):
        field[key] = result
        if key == 'race':
            weekend.update(human_race=True, driven_tickets=run.get('tickets'))
            result_row = _settle_league_race(conn, d, world, level, sponsor_bonus)
        save(conn, d['player_id'], world)
        return result_row if key == 'race' else True
