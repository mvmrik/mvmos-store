"""A private practice may be driven by a driver who sits in no car, for that session only: the team is not changed,
the substitute earns and spends the energy, the titular keeps his seat, his energy and his skills.

Run: /var/www/mvmos.mvmrik.com/venv/bin/python3 apps/racelandia-2/tools/test-practice-substitute.py"""
import importlib.util
import json
import sys
import tempfile
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from name_service_fixture import install, settle_starting_auction  # noqa: E402

install()
ROOT = Path(__file__).resolve().parents[3]
spec = importlib.util.spec_from_file_location('substitute_data', ROOT / 'apps/racelandia-2/apex_data.py')
data = importlib.util.module_from_spec(spec)
spec.loader.exec_module(data)


def seats(pid):
    with data._connect() as conn:
        return {r['id']: r['pilot_id'] for r in conn.execute('SELECT id,pilot_id FROM team_car WHERE player_id=?', (pid,))}


with tempfile.TemporaryDirectory(prefix='racelandia-substitute-') as scratch:
    data._DB = str(Path(scratch) / 'career.db')
    pid = 'substitute-test'
    d = data.get_driver(pid, 'Manager')
    first, second = settle_starting_auction(data, d)
    cars = [c['id'] for c in data.public_team(data.get_driver(pid))['cars']]
    assert data.team_action(pid, 'assign', car=cars[0], pilot=first['id']) is None
    assert data.team_action(pid, 'assign', car=cars[1], pilot=second['id']) is None
    # a third driver who is in no car
    with data._connect() as conn:
        row = conn.execute('SELECT profile FROM team_pilot WHERE id=?', (second['id'],)).fetchone()
        reserve = json.loads(row['profile'])
        reserve.update(pilot_id='reserve-1', name='Reserve Rookie', energy=100, energy_ts=1e12)
        conn.execute('INSERT INTO team_pilot VALUES(?,?,?,?,?)', ('reserve-1', pid, json.dumps(reserve), time.time(), time.time()))
        conn.commit()
    warehouse = data.get_driver(pid)['warehouse']
    warehouse['tyres'] += [dict(id=f'M{n}', compound='M', wear=[0.0] * 4, laps=0, runs=0) for n in (1, 2)]
    conn = data._connect()
    data._save_warehouse(conn, pid, warehouse)
    conn.commit(); conn.close()
    d = data.get_driver(pid)
    sets = [t['id'] for t in d['warehouse']['tyres']]
    setup = data.clean_setup({})
    circuit = sorted(data.tracks.official())[0]
    with data._connect() as conn:
        conn.execute('UPDATE driver SET licences=?,budget=50000000 WHERE player_id=?', (json.dumps([circuit]), pid))
        conn.commit()
    before_seats = seats(pid)
    open_before, open_energy = d['pilot_id'], d['energy']
    assert open_before == first['id']

    # who may be lent: not a driver who sits in a car, not an unknown one, nothing outside a private practice
    for bad, expect in (('nobody', 'driver'), (second['id'], 'driver_seated')):
        payload, error = data.reserve_session(pid, 'practice', setup, 'M', 8, 12, tyre_set=sets[0], track=circuit, driver=bad)
        assert payload is None and error == expect, (bad, error)
    payload, error = data.reserve_session(pid, 'qualifying', setup, 'M', 8, 12, tyre_set=sets[0], track=circuit, driver='reserve-1')
    assert payload is None and error == 'driver', error
    assert data.active_session(pid) is None

    payload, error = data.reserve_session(pid, 'practice', setup, 'M', 8, 12, tyre_set=sets[0], track=circuit, driver='reserve-1')
    assert error is None, error
    assert payload['pilot_id'] == 'reserve-1' and payload['titular'] == first['id']
    assert payload['skills'] == reserve['skills'] and payload['character'] == reserve['character']
    assert seats(pid) == before_seats, 'the team is not rearranged'
    d = data.get_driver(pid)
    assert d['pilot_id'] == first['id'] and abs(d['energy'] - open_energy) < 1, 'the titular is not tired'
    shown = data.session_view(pid, payload)
    assert shown['pilot_id'] == 'reserve-1' and shown['name'] == 'Reserve Rookie'
    # the pit service still works for the driver on the track, and a reload finds the session
    assert data.pending_session_payload(pid)['pilot_id'] == 'reserve-1'
    with data._connect() as conn:
        spent = json.loads(conn.execute('SELECT profile FROM team_pilot WHERE id=?', ('reserve-1',)).fetchone()['profile'])
    assert spent['energy'] < 100, 'the substitute pays the energy'

    out = data.settle_session(pid, payload['session'], dict(laps=[], dnf='retired', duration=1))
    assert out is not None, 'the session settles'
    d = data.get_driver(pid)
    assert d['pilot_id'] == first['id'] and d['name'] == first['name'], 'the titular is the open driver again'
    assert seats(pid) == before_seats
    assert data.active_session(pid) is None
    with data._connect() as conn:
        run = conn.execute('SELECT pilot_id FROM runs WHERE player_id=? ORDER BY id DESC LIMIT 1', (pid,)).fetchone()
    assert run is None or run['pilot_id'] == 'reserve-1', 'the run belongs to the substitute'
    assert d['skills'] == first['skills'], 'nothing of the titular changed'

    # both cars, each with a driver of the reserve
    with data._connect() as conn:
        spare = dict(reserve, pilot_id='reserve-2', name='Reserve Veteran')
        conn.execute('INSERT INTO team_pilot VALUES(?,?,?,?,?)', ('reserve-2', pid, json.dumps(spare), time.time(), time.time()))
        conn.commit()
    payload, error = data.reserve_session(pid, 'practice', setup, 'M', 8, 12, tyre_set=sets[0], track=circuit, both=True,
                                          tyre_set2=sets[1], driver='reserve-1', driver2='reserve-2')
    assert error is None, error
    assert payload['pilot_id'] == 'reserve-1' and payload['other']['pilot_id'] == 'reserve-2' and payload['other']['name'] == 'Reserve Veteran'
    assert data.reserve_session(pid, 'practice', setup, 'M', 8, 12, tyre_set=sets[0], track=circuit, driver='reserve-1')[1] == 'busy'
    out = data.settle_session(pid, payload['session'], dict(laps=[], dnf='retired', duration=1, other=dict(laps=[], dnf='retired', duration=1)))
    assert out is not None
    d = data.get_driver(pid)
    assert d['pilot_id'] == first['id'] and seats(pid) == before_seats
    # a second driver without a second car, or the same driver twice
    payload, error = data.reserve_session(pid, 'practice', setup, 'M', 8, 12, tyre_set=sets[0], track=circuit, driver2='reserve-2')
    assert payload is None and error == 'driver'
    payload, error = data.reserve_session(pid, 'practice', setup, 'M', 8, 12, tyre_set=sets[0], track=circuit, both=True,
                                          tyre_set2=sets[1], driver='reserve-1', driver2='reserve-1')
    assert payload is None and error == 'driver'
print('practice substitute ok')
