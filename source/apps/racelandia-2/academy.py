"""The solo team's academy and weekly scouting offers."""

import json
import random
import uuid

KART_FIELD = 20        # the best juniors by overall race in the kart; the academy itself has no limit
OFFER_COUNT = 4
GRADUATION_AGE = 17


def schema(conn):
    conn.execute(
        """CREATE TABLE IF NOT EXISTS academy (
            player_id TEXT PRIMARY KEY, country TEXT NOT NULL, week INTEGER NOT NULL,
            signed INTEGER NOT NULL, offers TEXT NOT NULL, roster TEXT NOT NULL)"""
    )


def _candidate(identity, cap, skills, rng):
    starting_levels = {key: round(rng.uniform(25, 35), 2) for key in skills}
    potential = dict(starting_levels)   # legacy field: no talent ceiling limits a skill any more
    return {
        'id': uuid.uuid4().hex,
        'name': identity['latin'],
        'name_identity': identity,
        'age': rng.randint(15, 16),
        'skills': starting_levels,
        'potential': potential,
        # The scout finds stronger characters. The character never changes, so it sets how high the driver can be rated.
        'character': {key: rng.randint(max(0, int(cap) - 45), int(cap)) for key in ('aggression', 'defence', 'patience')},
    }


def ensure(conn, pid, week, country_of, generate_names, scout_cap, skills):
    row = conn.execute('SELECT * FROM academy WHERE player_id=?', (pid,)).fetchone()
    if row and row['week'] >= week:
        return dict(row, offers=json.loads(row['offers']), roster=json.loads(row['roster']))

    country = row['country'] if row else country_of()
    roster = json.loads(row['roster']) if row else []
    rng = random.SystemRandom()
    cap = scout_cap()
    people = generate_names(country=country, count=OFFER_COUNT, rng=rng)
    offers = [_candidate(person, cap, skills, rng) for person in people]
    conn.execute(
        'INSERT INTO academy VALUES (?, ?, ?, 0, ?, ?) '
        'ON CONFLICT(player_id) DO UPDATE SET week=excluded.week, signed=0, offers=excluded.offers',
        (pid, country, week, json.dumps(offers), json.dumps(roster)),
    )
    return dict(country=country, week=week, signed=0, offers=offers, roster=roster)


def _age(pilot, now, year_seconds):
    years, remainder = divmod(max(0, now - pilot.get('joined_at', now)), year_seconds)
    return pilot['age'] + int(years), int(remainder / year_seconds * 365)


def public(state, now, year_seconds, recruit_interval):
    def card(person):
        skills = person['skills']
        age, age_days = _age(person, now, year_seconds)
        return dict(id=person['id'], name=person['name'], name_identity=person['name_identity'],
                    age=age, age_days=age_days, skills=skills, character=person.get('character', {}),
                    overall=round(sum(skills.values()) / len(skills), 1))

    racing = {p['id'] for p in kart_field(state['roster'], now, year_seconds)}
    return dict(country=state['country'], signed=bool(state['signed']), field=KART_FIELD,
                refresh_at=(state['week'] + 1) * recruit_interval,
                offers=[card(p) for p in state['offers']],
                roster=[dict(card(p), racing=p['id'] in racing,
                             ready=now >= p['joined_at'] + (GRADUATION_AGE - p['age']) * year_seconds)
                        for p in state['roster']])


def kart_field(roster, now, year_seconds):
    """Who races in the kart: the KART_FIELD best by overall among the juniors under 17."""
    young = [p for p in roster if now < p['joined_at'] + (GRADUATION_AGE - p['age']) * year_seconds]
    young.sort(key=lambda p: -sum(p['skills'].values()) / max(1, len(p['skills'])))
    return young[:KART_FIELD]


def release(conn, pid, state, pilot_id):
    """A junior the team does not want leaves the academy for good, without money either way."""
    if not any(p['id'] == pilot_id for p in state['roster']):
        return 'member'
    roster = [p for p in state['roster'] if p['id'] != pilot_id]
    conn.execute('UPDATE academy SET roster=? WHERE player_id=?', (json.dumps(roster), pid))
    state['roster'] = roster
    return None


def sign(conn, pid, state, offer_id, now):
    if state['signed']:
        return 'academy_week'
    offer = next((p for p in state['offers'] if p['id'] == offer_id), None)
    if offer is None:
        return 'offer'
    roster = [*state['roster'], dict(offer, joined_at=now)]
    conn.execute("UPDATE academy SET roster=?, signed=1, offers='[]' WHERE player_id=?",
                 (json.dumps(roster), pid))
    return None


def graduate(conn, pid, state, pilot_id, now, year_seconds):
    pilot = next((p for p in state['roster'] if p['id'] == pilot_id), None)
    if pilot is None:
        return 'member'
    age_origin = pilot['joined_at'] + (GRADUATION_AGE - pilot['age']) * year_seconds
    if now < age_origin:
        return 'academy_age'
    age, _ = _age(pilot, now, year_seconds)
    profile = dict(
        pilot_id=pilot_id, name=pilot['name'], name_identity=pilot['name_identity'],
        age=age, age_origin=age_origin, age_checked=age_origin,
        recruited_at=now, skills=pilot['skills'], potential=pilot['potential'], character=pilot['character'],
        energy=100, energy_ts=now, trainings=0,
    )
    conn.execute('INSERT INTO team_pilot VALUES (?, ?, ?, ?, ?)',
                 (pilot_id, pid, json.dumps(profile), now, now))
    roster = [p for p in state['roster'] if p['id'] != pilot_id]
    conn.execute('UPDATE academy SET roster=? WHERE player_id=?', (json.dumps(roster), pid))
    return None
