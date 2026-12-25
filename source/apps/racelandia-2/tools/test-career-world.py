"""Exercise the solo career calendar, market and junior race in a disposable database."""
from copy import deepcopy
import importlib.util
import json
import random
import sqlite3
import tempfile
import time
from pathlib import Path
from name_service_fixture import catalogue, install, settle_starting_auction

install()
path = Path(__file__).resolve().parents[1] / 'apex_data.py'
spec = importlib.util.spec_from_file_location('career_test_data', path)
d = importlib.util.module_from_spec(spec)
spec.loader.exec_module(d)
d.name_source.country_for_language=catalogue.country_for_language
d.weather_of = lambda *_: dict(now=12, forecast=d.qualifying_forecast())
economy = d.economy
market = d.career_world
for level, partial_tier in ((1, 2), (2, 3), (3, 3)):
    world = {'teams': {str(i): {'division': level if i < 9 else None} for i in range(10)}}
    assert market.prize_level(world, level) == partial_tier
    world['teams']['9']['division'] = level
    assert market.prize_level(world, level) == level
    rows = [dict(id='winner', owner='team', position=1, points=25, best_lap=90)]
    for tier in (level, partial_tier):
        awards = economy.race_awards(rows, tier)
        assert awards['teams']['team'] == 10_000_000 // tier
        assert awards['drivers']['winner'] == 5_000_000 // tier
        assert awards['fastest_prize'] == 1_000_000
assert economy.race_awards([], 3)['fastest_prize'] == 0
assert economy.demand(1000, 35, {'air': 0, 'rain': 0}) == 150
assert economy.demand(1000, 35, {'air': 0, 'rain': .001}) == 140
assert economy.demand(1000, 35, {'air': 20, 'rain': 0}, 5000) == 175
assert economy.ranked_prize(1, 1) == 10_000_000
assert economy.ranked_prize(2, 1, individual=True) == 4_500_000
assert economy.ranked_prize(10, 2) == 500_000
assert economy.ranked_prize(11, 3) == 0
assert economy.fan_change(0, (8, 10), [(17, 20)], (1, 10), [(2, 20)]) > economy.fan_change(
    0, (8, 10), [(17, 20)], (8, 10), [(17, 20)])
best = economy.fan_change(1000, (1, 10), [(1, 20)], (1, 10), [(1, 20)])
worst = economy.fan_change(1000, (10, 10), [(20, 20)], (10, 10), [(20, 20)])
assert best > 0 and worst == -best          # a bad round takes what a good one would bring
assert economy.fan_change(0, (10, 10), [(20, 20)], (10, 10), [(20, 20)]) == 0   # nobody to lose
assert economy.fan_change(80, (10, 10), [(20, 20)], (10, 10), [(20, 20)]) == -80  # never below zero
assert economy.fan_change(50_000, (1, 10), [(1, 20)], (1, 10), [(1, 20)]) < economy.fan_change(
    1_000, (1, 10), [(1, 20)], (1, 10), [(1, 20)]) / 4        # a big club grows much more slowly
assert economy.fan_change(1000, (5, 10), [(10, 20)], (5, 10), [(10, 20)]) in range(-60, 60)
sales = economy.tickets({'seats': {'seated': 25, 'free': 12, 'vip': 3}}, 100, 'practice', d.tracks.SEAT_PRICE)
assert sales['spectators'] == 40 and sales['seats']['seated']['price'] == 65
assert sales['income'] == sum(row['income'] for row in sales['seats'].values())

with tempfile.TemporaryDirectory() as tmp:
    d._DB=tmp+'/test.db'
    own = dict(d.tracks.official()['silverstone'], id=d.tracks.OWN, grandstands=[], stands=[], cost=0, seats_cost=0)
    assert not d.tracks.hosting_income_eligible(own)
    driver = d.get_driver('simulation', 'Manager', 'bg', 'Europe/Sofia')
    d._update('simulation', own=own)
    driver = d.get_driver('simulation')
    with d._connect() as online, sqlite3.connect(':memory:') as offline:
        online.backup(offline)
        offline.row_factory = sqlite3.Row
        live = market.load(online, driver['player_id'])
        replay = market.load(offline, driver['player_id'])
        bots = [ident for ident in live['teams'] if ident != market.HUMAN]
        start = live['market_started']
        market.advance(online, driver.copy(), live, start + 120)
        assert any(p['bid'] for p in live['auctions'].values())
        assert any(live['teams'][ident].get('home') for ident in bots)
        assert 0 < live['bot_turn'] < len(bots) * 2
        for elapsed in (600, 3600, market.DAY, 2 * market.DAY - 1):
            market.advance(online, driver.copy(), live, start + elapsed)
        market.advance(offline, driver.copy(), replay, start + 2 * market.DAY - 1)
        assert live == replay and live['bot_turn'] == len(bots) * 4
        now = start + 2 * market.DAY - 1
        first_view = market.read_activity(online, driver['player_id'], now)
        replay_view = market.read_activity(offline, driver['player_id'], now)
        assert first_view == replay_view and all(e['unread'] == (not e['own']) for e in first_view)
        assert {'bid', 'circuit', 'sponsor'} <= {e['kind'] for e in first_view}
        assert not market.unread_activity(online, driver['player_id'], now)
        assert not any(e['unread'] for e in market.read_activity(online, driver['player_id'], now))
        market.human_activity(online, driver['player_id'], now - 60, 'rename')
        assert not market.unread_activity(online, driver['player_id'], now)
        market.activity(online, driver, live, bots[0], now - 90, 'bid', amount=123)
        assert market.unread_activity(online, driver['player_id'], now) == 1
        assert not market.unread_activity(online, 'different-player', now)
        entries = market.read_activity(online, driver['player_id'], now)
        assert [e['kind'] for e in entries if e['unread']] == ['bid']
        assert any(e['kind'] == 'rename' and e['own'] and not e['unread'] for e in entries)
        market.expire_activity(online, driver['player_id'], now + 8 * market.DAY)
        assert online.execute('SELECT COUNT(*) FROM career_activity').fetchone()[0] == 0
        market.advance(online, driver.copy(), live, start + 2 * market.DAY - 1)
        assert live == replay
        # A saved career from the old daily schedule resumes after its last completed day.
        del live['bot_turn']
        live['day'] = 2
        schedule = market._bot_schedule(live, bots, 3)
        first_turn = schedule[0][0]
        market.advance(online, driver.copy(), live, first_turn)
        assert live['bot_turn'] == len(bots) * 4 + sum(at == first_turn for at, _, _ in schedule)
        print('PASS staggered bot management and trading, equivalent catch-up and old saves', flush=True)

    h=d.get_driver('world','Manager','bg','Europe/Sofia')
    assert h['budget']==5700000
    absent = d.get_driver('idle', 'Manager', 'bg', 'Europe/Sofia')
    with d._connect() as conn:
        idle = market.load(conn, 'idle')
        market.advance(conn, absent, idle, idle['started'] + 30 * market.DAY)
        assert idle['event'] == 0 and not idle['initial_done'] and idle['friday'] is None
        assert not market.public_market(conn, absent, idle, time.time())['auctions']
        assert not market.human_roster(conn, absent)
    assert not d.public_division(absent)['league']['calendar']
    ctrl = [[0, 0], [750, 0], [1350, 0], [1680, 270], [1680, 690], [1350, 960], [750, 960], [0, 960], [-330, 690], [-330, 270]]
    short = [[x / 3, y / 3] for x, y in ctrl]
    assert d.transfer_action('world', 'bid', 'missing', 150000) == 'championship_circuit'
    assert d.own_build('world', short, 12, [], 'Home', 42.7, 23.3) == 'short'
    assert d.own_build('world', ctrl, 10, [], 'Home', 42.7, 23.3) == 'width'
    assert not d.own_build('world', ctrl, 12, [], 'Home', 42.7, 23.3)
    h = d.get_driver('world')
    assert h['own']['length'] >= 5000 and h['own']['width'] == 12
    assert not d.public_division(h)['league']['friday']
    assert d.own_build('world', short, 12, [], 'Home', 42.7, 23.3) == 'short'
    assert d.own_build('world', ctrl, 10, [], 'Home', 42.7, 23.3) == 'width'
    c=d._connect()
    with c:
        w=d.career_world.load(c,'world')
        assert len(w['teams'])==30 and len(w['auctions'])==60 and w['human_country']=='BG'
        listing=next(iter(w['auctions'].values()))
        assert d.career_world.bid(c,h,w,'human',listing,155000,listing['ends']-120) is None
        assert listing['ends']==w['market_started']+3*86400+480
        # A save from before bid history can recover its leading offer, without guessing its time.
        listing.pop('bids')
        assert market._bid_history(h,w,listing)==[dict(team=h['team_name'],amount=155000,at=None)]
        bid_at=listing['ends']-60
        assert market.bid(c,h,w,'1',listing,155000,bid_at) == 'transfer_bid'
        assert market.bid(c,h,w,'1',listing,164999,bid_at) == 'transfer_bid'
        assert market.bid(c,h,w,'1',listing,165000,bid_at) is None
        market.save(c,'world',w)
        stored=market.load(c,'world')
        live_listing=next(a for a in market.public_market(c,h,stored,bid_at)['auctions'] if a['id']==listing['id'])
        assert live_listing['leader']==w['teams']['1']['name']
        assert live_listing['tracked'] and not live_listing['leading']
        assert live_listing['minimum'] == 175000
        assert live_listing['bids']==[
            dict(team=h['team_name'],amount=155000,at=None),
            dict(team=w['teams']['1']['name'],amount=165000,at=bid_at),
        ]
        assert market.bid(c,h,w,'human',listing,165000,bid_at+1)=='transfer_bid'
        assert len(listing['bids'])==2
        assert h['budget'] == 5700000 - h['own']['cost']
        assert not w['calendar'] and w['friday'] is None
        d.career_world.advance(c,h,w,w['market_started']+4*86400)
        assert w['initial_done'] and len(d.career_world.human_roster(c,h))==2
        assert all(len(t['senior'])==2 for k,t in w['teams'].items() if k!='human')
        assert listing['id'] not in w['auctions']
        assert w['friday'] == market.first_friday(w['log'][0]['at'], 'Europe/Sofia')
        home_round = w['calendar'].index(d.tracks.OWN) + 1
        assert 7 <= home_round <= 10 and len(set(w['calendar'])) == 10
        print('PASS track requirements, paused start, 60 starter allocations and deferred calendar',flush=True)
        bot_world = deepcopy(w)
        bot = bot_world['teams']['1']
        bot.update(home=True, fans=2000, balance=1_000_000)
        for field in ('seats', 'kart_starts', 'kart_stamp', 'practice_starts', 'practice_stamp'):
            bot.pop(field, None)
        d.bot_manager.ensure(bot_world, '1', bot, bot_world['started'])
        bot['cars'] = [d.bot_manager._new_car() for _ in range(2)]
        senior = market._senior(c, h, bot_world, '1')
        bot['juniors'] = [deepcopy(senior[0])]
        day = next(day for day in range(1, 100) if market.rng(bot_world, 'home practice', '1', day).random() < .8)
        now = bot_world['started'] + day * market.DAY
        for pilot in senior:
            pilot.update(energy=100, energy_ts=now)
        conditions = dict(air=20, rain=0, water=0)
        forecast = d.forecast
        c.execute('SAVEPOINT bot_sessions')
        try:
            d.forecast = lambda _: [conditions] * 24
            market._bot_home_sessions(c, h, bot_world, '1', bot, senior, now, day, random.Random(1))
            sales = [json.loads(row[0]) for row in c.execute(
                "SELECT details FROM career_activity WHERE player_id=? AND at=? AND kind IN ('kart','training') ORDER BY id",
                (h['player_id'], now),
            )]
            assert len(sales) == 2 and all(row['tickets']['spectators'] > 0 for row in sales), (sales, bot['balance'], [p.get('energy') for p in senior], bot.get('practice_starts'))
            assert sales[1]['laps'] == economy.PRACTICE_LAPS
            assert bot['practice_starts'] == bot['kart_starts'] == d.kart.LIMIT - 1
            assert all(min(car['parts'].values()) > 0 and car['practice_tyres']['M'] > 0 for car in bot['cars'])
            assert all(p['energy'] < 100 for p in senior)
            assert sum(bot['seats'].values()) == 100
            assert bot['balance'] == (1_000_000 - d.tracks.seats_cost(bot['seats']) - 2 * d.TYRE_COST['M']
                                      - 2 * d.LAP_COST * (economy.PRACTICE_LAPS + 1)
                                      + sum(row['tickets']['income'] for row in sales))
            bot.update(practice_starts=0, practice_stamp=now, kart_starts=0, kart_stamp=now)
            deadline = now + d.kart.REFILL
            market._bot_home_sessions(c, h, bot_world, '1', bot, senior, deadline - 1, day, random.Random(1))
            assert bot['practice_starts'] == bot['kart_starts'] == 0
            conditions.update(rain=.15, water=1)
            market._bot_home_sessions(c, h, bot_world, '1', bot, senior, deadline, day, random.Random(1))
            wet = [json.loads(row[0]) for row in c.execute(
                "SELECT details FROM career_activity WHERE player_id=? AND at=? AND kind IN ('kart','training') ORDER BY id",
                (h['player_id'], deadline),
            )]
            assert len(wet) == 2 and all(row['tickets']['income'] == 0 for row in wet), (wet, bot['balance'], [p.get('energy') for p in senior], bot.get('practice_starts'), now, deadline)
            assert all(car['practice_tyres']['W'] > 0 for car in bot['cars'])
        finally:
            d.forecast = forecast
            c.execute('ROLLBACK TO bot_sessions')
            c.execute('RELEASE bot_sessions')
        print('PASS bot ticket sales, funded grandstands, wet tyres, practice wear and independent 24-hour allowances', flush=True)
        started=time.perf_counter()
        h['own'] = dict(h['own'], seats={'seated': 2000, 'free': 300, 'vip': 20})
        assert w['teams']['human'].get('fans', 0) == 0
        for n in range(1, 11):
            finish = market._event_at(w, n * 4 - 1)
            if w['calendar'][n - 1] == d.tracks.OWN:
                for phase in range(3):
                    market.advance(c, h, w, market._event_at(w, (n - 1) * 4 + phase))
                    assert market.public_league(h, w)['home_circuit_locked']
                home_weekend = w['weekend']
                assert home_weekend['track'] == d.tracks.OWN
                assert all(len(members) >= 2 for members in home_weekend['members'].values())
                preview = deepcopy(w)
                weekend = preview['weekend']
                level = 3
                rows = market._scores(preview, weekend, level, 'race')
                weekend['fields'][str(level)]['race'] = rows
                awards = economy.race_awards(rows, market.prize_level(preview, level))
                owner = next(owner for owner in awards['teams'] if owner != market.HUMAN)
                entries = [row for row in rows if row['owner'] == owner]
                expected = awards['teams'][owner] + sum(awards['drivers'].get(row['id'], 0) for row in entries)
                expected += awards['fastest_prize'] if awards['fastest']['owner'] == owner else 0
                expected -= (sum(row['laps'] for row in entries) * d.LAP_COST
                             + weekend['lap_expenses'][owner] + 2 * d.season.TYRE_FEE)
                bot = preview['teams'][owner]
                origin = economy.COUNTRY_CENTRES[bot['country']]
                distance = d.tracks.distance_km(origin, (h['own']['lat'], h['own']['lon']))
                expected -= d.tracks.travel_cost('race', distance) + d.tracks.ENTRY_FEE
                timed = weekend['lap_expenses'][owner] // d.LAP_COST + sum(row['laps'] for row in entries)
                expected += min(2 * d.season.TYRE_FEE, d.bot_manager.tyre_return(
                    preview['teams'][owner], timed, d.tracks.RACE_MIN_KM * 1000 / weekend['laps']))
                sponsor = deepcopy(preview['teams'][owner])
                at = market._event_at(preview, preview['event'] - 1) or 0
                expected += sum(d.bot_manager.race_result(sponsor, dict(row, position=i + 1), at)
                                for i, row in enumerate(rows) if row['owner'] == owner)
                balance = preview['teams'][owner]['balance']
                c.execute('SAVEPOINT bot_entry_fee')
                try:
                    market._settle_league_race(c, h.copy(), preview, level)
                    assert preview['teams'][owner]['balance'] == balance + expected
                finally:
                    c.execute('ROLLBACK TO bot_entry_fee')
                    c.execute('RELEASE bot_entry_fee')
            market.advance(c, h, w, finish)
            sizes=[len(d.career_world._members(w,i)) for i in d.career_world.LEVELS]
            assert sizes==[10,min(10,n*2),max(0,(n-5)*2)]
            assert [market.prize_level(w, level) for level in market.LEVELS] == [
                3, 3 if n < 5 else 2, 2 if n < 10 else 1,
            ]
            if n == home_round:
                assert all(field['race'] for field in home_weekend['fields'].values())
                assert not market.public_league(h, w)['home_circuit_locked']
                assert home_weekend['tickets']
                assert c.execute("SELECT COUNT(*) FROM finance_ledger WHERE player_id=? AND category='hosting'",
                                 (h['player_id'],)).fetchone()[0] == 3
        assert any(t.get('fans', 0) > 0 for t in w['teams'].values())
        assert all(t['points']==0 for t in w['teams'].values())
        history = w['history']
        assert [entry['season'] for entry in history] == [1] and history[0]['formation']
        assert [division['level'] for division in history[0]['divisions']] == list(market.LEVELS)
        assert sum(len(division['teams']) for division in history[0]['divisions']) >= 20
        assert sum(team['mine'] for division in history[0]['divisions'] for team in division['teams']) <= 1
        assert all(race['mine'] for race in history[0]['races'])
        assert market.public_league(h, w)['season'] == 2 and market.public_league(h, w)['history'] == history
        market._archive_season(h, w, market.FORMATION)       # archiving twice never duplicates a season
        assert len(w['history']) == 1
        saved_fans = w['teams']['human'].get('fans', 0)
        prices = {}
        for fans in (0, 10_000, 1_000_000):
            w['teams']['human']['fans'] = fans
            market.save(c, h['player_id'], w)
            prices[fans] = d.sponsors.offers(c, h, time.time())
        assert [o['id'] for o in prices[0]] == [o['id'] for o in prices[10_000]]
        for low, mid, huge in zip(prices[0], prices[10_000], prices[1_000_000]):
            assert abs(mid['daily'] / low['daily'] - 1.5) < .01 and low['daily'] < mid['daily'] < huge['daily'] < 2 * low['daily']
        assert d.sponsors.state(c, h, time.time())['fan_bonus'] > 0
        w['teams']['human']['fans'] = saved_fans
        market.save(c, h['player_id'], w)
        print('PASS three divisions form in 10 weeks and reset points; daily catch-up seconds',round(time.perf_counter()-started,2),flush=True)
        start=d.career_world._event_at(w,40)
        home_index = w['calendar'].index(d.tracks.OWN)
        home_week = market.FORMATION + home_index + 1
        assert not market.home_circuit_locked(w)
        h['own'] = None
        market.advance(c, h, w, start - 1)
        replacement = w['calendar'][home_index]
        assert replacement in d.tracks.official()
        d.career_world.advance(c,h,w,start)
        assert d.season.ensure(c,h)['league_week']==11
        assert d.career_world.public_league(h,w)['round']==1 and len(w['calendar'])==20
        assert all(len(x)==10 for x in w['weekend']['members'].values())
        opens_at = market._event_at(w, (home_week - 1) * 4)
        market.advance(c, h, w, opens_at)
        weekend = w['weekend']
        level = str(w['teams']['human']['division'])
        assert weekend['track'] == replacement and not market.home_circuit_locked(w)
        assert weekend['laps'] == d.tracks.race_laps(d.tracks.official()[replacement])
        travel = d.weekend_trip_fee(h, replacement)
        assert travel > 0
        estimate = market.public_league(h, w)['calendar'][home_index]['cost_estimate']
        assert estimate == travel + 100_000 + 2_000 * (157 + weekend['laps'])
        c.execute('SAVEPOINT mixed_weekend')
        try:
            mixed_world, mixed_driver = deepcopy(w), h.copy()
            c.execute("INSERT INTO career_session VALUES ('paid-fp1', ?, '', 'd5_fp1', '{}', ?, 2)",
                      (h['player_id'], opens_at + 1))
            c.execute("INSERT INTO career_session VALUES ('driven-fp2', ?, '', 'd5_fp2', ?, ?, 1)",
                      (h['player_id'], json.dumps({'deferred_cost': True}), opens_at + 2))
            market.save(c, h['player_id'], mixed_world)
            run = {'deferred_cost': True, 'lap_cost': 1000}
            outcome = {'laps': [None] * 8, 'other': {'laps': [None] * 7}, 'sponsor_bonus': 0}
            market.record_timed_session(c, mixed_driver, run, outcome)
            mixed_world = market.load(c, h['player_id'])
            practice = market._scores(mixed_world, mixed_world['weekend'], int(level), 'practice')
            market._track_session_costs(c, mixed_driver, mixed_world, practice, 'practice')
            duration = d.season.PRACTICE_SECONDS
            laps = [min(d.season.session_laps(duration) + 1, 1 + int(duration / row['time']))
                    for row in practice if row['owner'] == 'human']
            assert mixed_driver['budget'] == h['budget']
            assert mixed_world['weekend']['lap_expenses']['human'] == (15 + sum(laps)) * d.LAP_COST
        finally:
            c.execute('ROLLBACK TO mixed_weekend')
            c.execute('RELEASE mixed_weekend')
        ledger_id = c.execute('SELECT MAX(id) FROM finance_ledger').fetchone()[0]
        market.advance(c, h, w, market._event_at(w, (home_week - 1) * 4 + 2))
        assert not c.execute(
            "SELECT 1 FROM finance_ledger WHERE id>? AND player_id=? AND category='session'",
            (ledger_id, h['player_id'])).fetchone()
        market.advance(c, h, w, market._event_at(w, home_week * 4 - 1))
        assert w['results'][-1]['track'] == replacement
        divisions = market.public_league(h, w)['divisions']
        assert [division['level'] for division in divisions] == [3, 2, 1]
        for division in divisions:
            drivers = division['drivers']
            assert len(drivers) >= 20
            assert len({driver['id'] for driver in drivers}) == len(drivers)
            assert [(driver['points'], driver['wins']) for driver in drivers] == sorted(
                ((driver['points'], driver['wins']) for driver in drivers), reverse=True)
            assert sum(driver['points'] for driver in drivers) == sum(team['points'] for team in division['teams'])
        fields = weekend['fields'][level]
        timed_laps = sum(count * sum(min(d.season.session_laps(duration) + 1, 1 + int(duration / row['time']))
                                    for row in fields[phase] if row['owner'] == 'human')
                         for phase, duration, count in [('practice', d.season.PRACTICE_SECONDS, 3),
                                                         ('qualifying', d.season.QUALIFY_SECONDS, 1)])
        race_laps = sum(row['laps'] for row in fields['race'] if row['owner'] == 'human')
        # the weekend sets are charged (2 x 50,000) and, never driven here, all go back at the new price
        actual_cost = travel + (timed_laps + race_laps) * d.LAP_COST
        charges = [row['amount'] for row in c.execute(
            "SELECT amount FROM finance_ledger WHERE id>? AND player_id=? AND category='session' ORDER BY id",
            (ledger_id, h['player_id']))]
        assert charges == [-actual_cost]
        finance = w['results'][-1]['finance']
        assert finance['expenses']['tyres'] == 100_000 and finance['expenses']['tyres_returned'] == -100_000
        assert finance['total_expenses'] == actual_cost <= estimate
        assert finance['net'] == finance['total_income'] - actual_cost
        assert not c.execute(
            "SELECT 1 FROM finance_ledger WHERE id>? AND player_id=? AND category='hosting'",
            (ledger_id, h['player_id'])).fetchone()
        h['own'] = own
        d.career_world.advance(c,h,w,d.career_world._event_at(w,119))
        assert all(t['points']==0 for t in w['teams'].values())
        next_season = d.career_world.public_league(h, w)
        assert next_season['season'] == 3
        assert [entry['season'] for entry in next_season['history']] == [1, 2]
        assert len(next_season['history'][1]['races']) == 20 and all(r['mine'] for r in next_season['history'][1]['races'])
        assert all(driver['points'] == 0 for division in next_season['divisions'] for driver in division['drivers'])
        assert c.execute("SELECT COUNT(*) FROM finance_ledger WHERE player_id=? AND category='championship_prize'",
                         (h['player_id'],)).fetchone()[0] >= 1
        assert w['calendar'].count(d.tracks.OWN) == 1
        print('PASS relocated race weekend, travel charge and 20-round season reset',flush=True)
        export = d.career_world.human_roster(c,h)[0]
        now = d.career_world._event_at(w,119)
        assert not d.career_world.list_human(c,h,w,export['id'],125000,now)
        record = w['auctions'][export['id']]
        bidder = next(k for k in w['teams'] if k != 'human')
        w['teams'][bidder]['balance'] = 1_000_000
        assert not d.career_world.bid(c,h,w,bidder,record,125000,now+1)
        assert record['bids']==[dict(team=w['teams'][bidder]['name'],amount=125000,at=now+1)]
        balance = h['budget']
        d.career_world.settle_auctions(c,h,w,record['ends'])
        assert h['budget'] == balance + 125000
        assert export['id'] not in w['auctions'] and 'bids' not in w['log'][-1]
        assert all(p['id'] != export['id'] for p in d.career_world.human_roster(c,h))
        bought = next(p for p in w['teams'][bidder]['senior'] if p['id'] == export['id'])
        assert bought['name_identity'] == export['name_identity']
        assert bought['skills'] == export['skills']
        print('PASS transfer preserves identity and pays the seller exactly once',flush=True)
        academy = d._academy_state(c, 'world', 'bg', now)
        youth = academy['offers'][0]
        assert d.academy.sign(c, 'world', academy, youth['id'], now) is None
        assert d.career_world.list_human(c, h, w, youth['id'], 90000, now) == 'academy_age'
        row = c.execute("SELECT roster FROM academy WHERE player_id='world'").fetchone()
        juniors = json.loads(row['roster'])
        juniors[0]['joined_at'] -= 2 * d.AGE_YEAR_SECONDS
        c.execute("UPDATE academy SET roster=? WHERE player_id='world'", (json.dumps(juniors),))
        assert not d.career_world.list_human(c, h, w, youth['id'], 90000, now)
        assert all(p['id'] != youth['id'] for p in d.career_world.human_roster(c, h))
        assert json.loads(c.execute("SELECT roster FROM academy WHERE player_id='world'").fetchone()['roster'])
        record = w['auctions'][youth['id']]
        assert not d.career_world.bid(c, h, w, bidder, record, 90000, now + 1)
        d.career_world.settle_auctions(c, h, w, record['ends'])
        assert not json.loads(c.execute("SELECT roster FROM academy WHERE player_id='world'").fetchone()['roster'])
        assert any(p['id'] == youth['id'] for p in w['teams'][bidder]['senior'])
        print('PASS a graduate can transfer directly from the academy', flush=True)
    c.close()
    h=d.get_driver('kart','Manager','bg')
    state=d.public_academy(h,'bg')
    selected=state['offers'][0]
    assert d.academy_action('kart','bg','sign',selected['id']) == 'championship_circuit'
    assert d.start_kart('kart','bg')[1]=='no_track'
    d._update('kart',own=dict(own, width=10))
    assert d.academy_action('kart','bg','sign',selected['id']) == 'championship_circuit'
    d._update('kart',own=dict(own, seats={'seated': 300, 'free': 75, 'vip': 10}))
    assert d.academy_action('kart','bg','sign',selected['id']) is None
    with d._connect() as conn:
        world = market.load(conn, 'kart')
        world['teams']['human']['fans'] = 2500
        market.save(conn, 'kart', world)
    conn.close()
    payload,error=d.start_kart('kart','bg')
    assert not error, error
    assert payload['laps']==5 and len(payload['race_config']['entries'])==1
    assert d.public_academy(d.get_driver('kart'),'bg')['starts']==4
    c=d._connect()
    with c:
        c.execute('UPDATE career_session SET started=started-10000 WHERE id=?',(payload['session'],))
    c.close()
    started=time.perf_counter()
    result=d.race_engine.simulate_python(payload['race_config'],[])
    assert result['classification'][0]['laps'] == 5
    assert result['classification'][0]['stops'] == 0
    assert result['classification'][0]['dnf'] is None
    print('Kart replay seconds', round(time.perf_counter() - started, 2), flush=True)
    # Report a different, internally consistent third lap, as the browser can.
    pilot = selected['id']
    third_lap = result['laps_by'][pilot][2]
    third_lap['time'] = round(third_lap['time'] - 1.5, 3)
    third_lap['sectors'][2] = round(third_lap['sectors'][2] - 1.5, 3)
    # The finish can be recorded up to a simulation step after crossing the line.
    elapsed_laps = sum(lap['time'] for lap in result['laps_by'][pilot])
    result['classification'][0]['time'] = result['duration'] = round(elapsed_laps + .08, 3)
    invalid = deepcopy(result)
    invalid['laps_by'][pilot][2]['time'] -= 1
    assert d.finish_kart('kart', payload['session'], invalid, 'bg') == (None, 'session')
    for gap in (-.02, .12):
        invalid = deepcopy(result)
        invalid['classification'][0]['time'] = round(elapsed_laps + gap, 3)
        assert d.finish_kart('kart', payload['session'], invalid, 'bg') == (None, 'session')
    output,error=d.finish_kart('kart',payload['session'],result,'bg')
    assert not error, error
    assert output['classification'][0]['time'] == result['classification'][0]['time']
    assert output['lap_details'][pilot]['laps'] == result['laps_by'][pilot]
    assert output['gains'][selected['id']]
    assert output['tickets'] == payload['tickets'] and output['tickets']['income'] > 0
    assert output['tickets']['seats']['seated']['price'] == 35
    assert d.finish_kart('kart',payload['session'],result,'bg')[0]==output
    assert d.public_academy(d.get_driver('kart'),'bg')['starts']==4
    c = d._connect()
    with c:
        paid = c.execute("SELECT amount FROM finance_ledger WHERE player_id='kart' AND category='tickets'").fetchall()
        assert [row['amount'] for row in paid] == [output['tickets']['income']]
        assert d.public_practice(d.get_driver('kart'))['starts'] == 5
        now = time.time()
        assert all(d.kart.consume(c, 'kart', now, practice=True) for _ in range(5))
        assert not d.kart.consume(c, 'kart', now, practice=True)
        assert d.kart.allowance(c, 'kart', now + d.kart.REFILL, practice=True)[0] == 1
        _, stamp = d.kart.allowance(c, 'kart', now)
        assert d.kart.allowance(c, 'kart', stamp + d.kart.REFILL - 1)[0] == 4
        assert d.kart.allowance(c, 'kart', stamp + d.kart.REFILL)[0] == 5
    c.close()
    print('PASS solo kart, 5 laps, skill gains, allowance and idempotent finish',flush=True)

    payload,error=d.start_kart('kart','bg')
    assert not error, error
    assert payload['track_records']['pilots'][pilot]['time'] == min(
        lap['time'] for lap in result['laps_by'][pilot] if lap['valid']
    )
    session = payload['session']
    race = d.race_engine.Race(payload['race_config'])
    pilot = selected['id']
    while race.by_id[pilot]['laps'] < 1 and not race.done:
        race.step()
    at = round(race.t + .1, 1)
    assert not d.race_retire_command('kart', session, at, 'unknown')
    assert d.race_retire_command('kart', session, at, pilot)
    assert d.race_retire_command('kart', session, at, pilot)
    assert not d.race_retire_command('kart', session, at + 1, pilot)
    commands = d.kart_session('kart')['race_commands']
    assert commands == [dict(t=at, car=pilot, retire=True)]
    result = d.race_engine.simulate_python(payload['race_config'], commands)
    assert result['classification'][0]['dnf'] == 'retired'
    assert result['classification'][0]['laps'] == 1
    c = d._connect()
    with c:
        c.execute('UPDATE career_session SET started=started-10000 WHERE id=?', (session,))
    c.close()
    output,error = d.finish_kart('kart', session, result, 'bg')
    assert not error and output['classification'][0]['laps'] == 1
    print('PASS kart retirement survives a reload and settles completed laps', flush=True)

    pid = 'upgraded-team'
    saved = d.get_driver(pid, 'Manager', 'bg', 'Europe/Sofia')
    drivers = settle_starting_auction(d, saved)
    cars = d.public_team(d.get_driver(pid))['cars']
    for car, pilot in zip(cars, drivers, strict=True):
        assert d.team_action(pid, 'assign', car=car['id'], pilot=pilot['id']) is None
    d._update(pid, own=own)
    old_results = [{'round': 1, 'points': 25}]
    c = d._connect()
    with c:
        c.execute('DELETE FROM career_world WHERE player_id=?', (pid,))
        d.season.save(c, pid, {'round': 2, 'entered': True, 'results': old_results})
        c.execute("INSERT INTO career_session(id,player_id,pilot_id,kind,payload,started) VALUES(?,?,?,?,?,?)",
                  ('old-race', pid, drivers[0]['id'], 'd5_race', json.dumps({'cost':43000, 'pit_cost':2000}), time.time()))
        snapshot = d._career_snapshot(c, pid)
        c.execute('INSERT INTO career_archive VALUES (?,?,?,?)', ('old-save', pid, json.dumps(snapshot), time.time()))
    c.close()
    before_upgrade = time.time()
    upgraded = d.get_driver(pid, career_language='bg', career_timezone='Europe/Sofia')
    assert upgraded['created'] == saved['created'] and upgraded['own'] == own
    assert upgraded['budget'] == snapshot['driver']['budget'] + 45000
    assert [p['id'] for p in d.public_team(upgraded)['pilots']] == [p['id'] for p in drivers]
    assert [car['pilot_id'] for car in d.public_team(upgraded)['cars']] == [p['id'] for p in drivers]
    assert d.active_session(pid) is None
    assert d.get_driver(pid)['budget'] == upgraded['budget']
    c = d._connect()
    with c:
        migrated = market.load(c, pid)
        assert migrated['started'] >= before_upgrade and migrated['timezone'] == 'Europe/Sofia'
        assert migrated['human_starter_places'] == 0 and len(migrated['auctions']) == 58
        assert migrated['previous_results'] == old_results and len(migrated['teams']) == 30
        assert market.bid(c, upgraded, migrated, market.HUMAN, next(iter(migrated['auctions'].values())),
                          market.START_PRICE, time.time()) == 'transfer_limit'
        market.advance(c, upgraded, migrated, migrated['started'] + 4 * market.DAY)
        assert migrated['initial_done'] and len(market.human_roster(c, upgraded)) == 2
    c.close()
    assert d.restore_career(pid, upgraded['created'], 'bg', 'Europe/Sofia') is None
    restored = d.get_driver(pid)
    assert restored['own'] == own and restored['budget'] == upgraded['budget']
    assert d.public_transfers(restored)['starter_places'] == 0
    assert len(d.public_division(restored)['league']['divisions']) == 3

    legacy = d.get_driver('legacy-with-short-circuit')
    settle_starting_auction(d, legacy)
    legacy['own'] = dict(own, length=2000)
    with d._connect() as conn:
        world = market.load(conn, legacy['player_id'])
        world['friday'] = market.first_friday(world['started'], world['timezone'])
        market._calendar(world, legacy, 1)
        now = world['started'] + 30 * market.DAY
        market.advance(conn, legacy, world, now)
        assert world['initial_done'] and world['event'] == 0 and not world['calendar']
        assert market.bid(conn, legacy, world, market.HUMAN, None, market.START_PRICE, now) == 'championship_circuit'
        legacy['own'] = own
        market.prepare_schedule(conn, world, legacy, now)
        assert world['friday'] == market.first_friday(now, world['timezone'])
        assert len(world['calendar']) == 10 and d.tracks.OWN in world['calendar']

    pid = 'upgraded-one-driver'
    saved = d.get_driver(pid)
    drivers = settle_starting_auction(d, saved)
    c = d._connect()
    with c:
        c.execute('DELETE FROM career_world WHERE player_id=?', (pid,))
        c.execute('DELETE FROM team_pilot WHERE id=?', (drivers[1]['id'],))
    c.close()
    upgraded = d.get_driver(pid)
    assert upgraded['budget'] == saved['budget'] - market.START_PRICE
    c = d._connect()
    with c:
        migrated = market.load(c, pid)
        assert migrated['human_starter_places'] == 1 and len(migrated['auctions']) == 59
        market.advance(c, upgraded, migrated, migrated['started'] + 4 * market.DAY)
        assert not migrated['initial_done'] and not migrated['calendar']
        assert len(market.human_roster(c, upgraded)) == 1
        upgraded['own'] = own
        market.advance(c, upgraded, migrated, migrated['started'] + 14 * market.DAY)
        market.advance(c, upgraded, migrated, migrated['market_started'] + 4 * market.DAY)
        assert {p['id'] for p in market.human_roster(c, upgraded)} >= {drivers[0]['id']}
        assert len(market.human_roster(c, upgraded)) == 2
        assert d.tracks.OWN in migrated['calendar']
    c.close()
    print('PASS previous careers and archives join the league, retain assets, refund pending races, and fill only available seats')
