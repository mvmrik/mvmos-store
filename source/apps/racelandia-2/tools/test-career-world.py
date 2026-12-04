"""Exercise the solo career calendar, market and junior race in a disposable database."""
import importlib.util
import json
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
with tempfile.TemporaryDirectory() as tmp:
    d._DB=tmp+'/test.db'
    market = d.career_world
    own = dict(d.tracks.official()['zandvoort'], id=d.tracks.OWN, grandstands=[], stands=[], cost=0, seats_cost=0)
    assert not d.tracks.hosting_income_eligible(own)
    driver = d.get_driver('simulation', 'Manager', 'bg', 'Europe/Sofia')
    with d._connect() as online, sqlite3.connect(':memory:') as offline:
        online.backup(offline)
        offline.row_factory = sqlite3.Row
        live = market.load(online, driver['player_id'])
        replay = market.load(offline, driver['player_id'])
        bots = [ident for ident in live['teams'] if ident != market.HUMAN]
        start = live['started']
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
        assert first_view == replay_view and all(e['unread'] for e in first_view)
        assert {'bid', 'circuit', 'sponsor'} <= {e['kind'] for e in first_view}
        assert not market.unread_activity(online, driver['player_id'], now)
        assert not any(e['unread'] for e in market.read_activity(online, driver['player_id'], now))
        market.human_activity(online, driver['player_id'], now - 60, 'rename')
        assert market.unread_activity(online, driver['player_id'], now) == 1
        assert not market.unread_activity(online, 'different-player', now)
        assert [e['kind'] for e in market.read_activity(online, driver['player_id'], now) if e['unread']] == ['rename']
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
    c=d._connect()
    with c:
        w=d.career_world.load(c,'world')
        assert len(w['teams'])==30 and len(w['auctions'])==60 and w['human_country']=='BG'
        listing=next(iter(w['auctions'].values()))
        assert d.career_world.bid(c,h,w,'human',listing,155000,listing['ends']-120) is None
        assert listing['ends']==w['started']+3*86400+480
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
        assert h['budget']==5700000
        d.career_world.advance(c,h,w,w['started']+4*86400)
        assert w['initial_done'] and len(d.career_world.human_roster(c,h))==2
        assert all(len(t['senior'])==2 for k,t in w['teams'].items() if k!='human')
        assert listing['id'] not in w['auctions']
        print('PASS 60 starter allocations, anti-sniping and escrow refund',flush=True)
        started=time.perf_counter()
        for n in range(1, 11):
            finish = market._event_at(w, n * 4 - 1)
            if w['calendar'][n - 1] == d.tracks.OWN:
                for phase in range(3):
                    market.advance(c, h, w, market._event_at(w, (n - 1) * 4 + phase))
                    assert market.public_league(h, w)['home_circuit_locked']
                home_weekend = w['weekend']
                assert home_weekend['track'] == d.tracks.OWN
                assert all(len(members) >= 2 for members in home_weekend['members'].values())
            market.advance(c, h, w, finish)
            sizes=[len(d.career_world._members(w,i)) for i in d.career_world.LEVELS]
            assert sizes==[10,min(10,n*2),max(0,(n-5)*2)]
            if n == 1:
                previous = market.public_league(h, w)['calendar']
                cached = d.season.ensure(c, h)
                market.advance(c, h, w, finish)
                assert market.public_league(h, w)['calendar'] == previous
                h['own'] = own
                market.advance(c, h, w, finish)
                calendar = market.public_league(h, w)['calendar']
                home_round = next(i for i, entry in enumerate(calendar, 1) if entry['track'] == d.tracks.OWN)
                assert 7 <= home_round <= 10
                assert calendar[:6] == previous[:6]
                updated = d.season.ensure(c, h)
                assert updated['league_phase'] == cached['league_phase'] and updated['slots'] == cached['slots']
                assert updated['calendar'][home_round - 1]['track'] == d.tracks.OWN
                assert len(set(w['calendar'])) == 10
                h['own'] = dict(own, width=10)
                market.advance(c, h, w, finish)
                assert market.public_league(h, w)['calendar'] == calendar
            if n == home_round:
                assert all(field['race'] for field in home_weekend['fields'].values())
                assert not market.public_league(h, w)['home_circuit_locked']
        assert all(t['points']==0 for t in w['teams'].values())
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
        assert weekend['track'] == replacement and not market.home_circuit_locked(w)
        assert weekend['laps'] == d.tracks.race_laps(d.tracks.official()[replacement])
        travel = d.weekend_trip_fee(h, replacement)
        assert travel > 0
        assert d.season.public(c, h)['trip_fee'] == travel
        ledger_id = c.execute('SELECT MAX(id) FROM finance_ledger').fetchone()[0]
        market.advance(c, h, w, market._event_at(w, home_week * 4 - 1))
        assert w['results'][-1]['track'] == replacement
        assert [row['amount'] for row in c.execute(
            "SELECT amount FROM finance_ledger WHERE id>? AND player_id=? AND category='session' AND detail='{}'",
            (ledger_id, h['player_id']))] == [-travel]
        assert not c.execute(
            "SELECT 1 FROM finance_ledger WHERE id>? AND player_id=? AND category='hosting'",
            (ledger_id, h['player_id'])).fetchone()
        h['own'] = own
        d.career_world.advance(c,h,w,d.career_world._event_at(w,119))
        assert all(t['points']==0 for t in w['teams'].values())
        assert d.career_world.public_league(h,w)['season']==2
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
    state=d.public_academy('kart','bg')
    selected=state['offers'][0]
    assert d.academy_action('kart','bg','sign',selected['id']) is None
    assert d.start_kart('kart','bg')[1]=='no_track'
    d._update('kart',own=own)
    payload,error=d.start_kart('kart','bg')
    assert not error, error
    assert payload['laps']==5 and len(payload['race_config']['entries'])==1
    assert d.public_academy('kart','bg')['starts']==4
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
    output,error=d.finish_kart('kart',payload['session'],result,'bg')
    assert not error, error
    assert output['gains'][selected['id']]
    assert d.finish_kart('kart',payload['session'],result,'bg')[0]==output
    assert d.public_academy('kart','bg')['starts']==4
    c = d._connect()
    with c:
        _, stamp = d.kart.allowance(c, 'kart', time.time())
        assert d.kart.allowance(c, 'kart', stamp + d.kart.REFILL - 1)[0] == 4
        assert d.kart.allowance(c, 'kart', stamp + d.kart.REFILL)[0] == 5
    c.close()
    print('PASS solo kart, 5 laps, skill gains, allowance and idempotent finish',flush=True)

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
        assert {p['id'] for p in market.human_roster(c, upgraded)} >= {drivers[0]['id']}
        assert len(market.human_roster(c, upgraded)) == 2
    c.close()
    print('PASS previous careers and archives join the league, retain assets, refund pending races, and fill only available seats')
