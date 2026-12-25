"""Race payouts, fan growth and ticket sales."""

from collections import defaultdict
from math import floor, fsum

PRACTICE_LAPS = 8
TICKET_PRICE = {'kart': 35, 'practice': 65, 'race': 90}
FASTEST_PRIZE = 1_000_000

# Representative points for the countries in the Game Hub name catalogue.
COUNTRY_CENTRES = {
    'BG': (42.7, 25.5), 'BR': (-15.8, -47.9), 'CN': (35.9, 104.2),
    'DE': (51.2, 10.4), 'ES': (40.4, -3.7), 'FR': (46.6, 2.2),
    'JP': (36.2, 138.3), 'RU': (55.8, 37.6), 'US': (39.8, -98.6),
}


def team_order(rows):
    by_owner = defaultdict(list)
    for row in rows:
        by_owner[row['owner']].append(row)
    return sorted(by_owner, key=lambda owner: (
        -sum(row['points'] for row in by_owner[owner]),
        tuple(sorted(row['position'] for row in by_owner[owner])),
        owner,
    ))


def ranked_prize(place, level, *, individual=False):
    return max(0, 11 - place) * (500_000 if individual else 1_000_000) // level


FASTEST_LAP_POINTS = 1


def fastest_lap(rows):
    """The row with the fastest lap of the race, wherever it finished; only a disqualified car cannot have it."""
    return min((row for row in rows if row.get('best_lap') and row.get('dnf') != 'dsq'),
               key=lambda row: (row['best_lap'], row.get('best_at', 0), row['position']), default=None)


def race_awards(rows, level):
    order = team_order(rows)
    fastest = fastest_lap(rows)
    teams = {owner: ranked_prize(place, level) for place, owner in enumerate(order, 1)}
    drivers = {row['id']: ranked_prize(row['position'], level, individual=True)
               for row in rows if not row.get('dnf')}
    return dict(teams=teams, drivers=drivers, fastest=fastest,
                fastest_prize=FASTEST_PRIZE if fastest else 0)


FAN_BASE = 500          # fans a flawless round would add to a club with no fans yet
FAN_SATURATION = 5000   # at this many fans the same result moves half as many people


def fan_change(fans, team_round, driver_round, team_season, driver_season):
    """Fans gained (positive) or lost (negative) after a round.

    The result is scored from -1 (last everywhere) to +1 (first everywhere), the team and its drivers
    weighted .6/.4 and the round and the season equally. A bad result takes away exactly as many fans
    as the mirrored good one would have brought. The same result moves fewer people the bigger the club
    already is, so the club settles instead of growing without end."""
    def score(rank):
        place, field = rank
        return (field - place) / (field - 1) if field > 1 else .5

    team = (score(team_round) + score(team_season)) / 2
    drivers = (fsum(map(score, driver_round)) / len(driver_round)
               + fsum(map(score, driver_season)) / len(driver_season)) / 2
    result = 2 * (.6 * team + .4 * drivers) - 1
    change = round(FAN_BASE * result / (1 + fans / FAN_SATURATION))
    return max(-fans, change)


def quality(roster):
    averages = [fsum(p['skills'].values()) / len(p['skills']) for p in roster if p.get('skills')]
    return fsum(averages) / len(averages) if averages else 0


def demand(fans, skill, conditions, distance=0):
    # Rain intensity is stored on a 0–1 scale. Every 0.001 is one percentage point.
    weather_penalty = abs(20 - conditions['air']) + 1000 * conditions.get('rain', 0)
    share = max(0, min(100, skill - weather_penalty)) / 100
    travel_share = max(0, 1 - distance / 10_000)
    return fans * share * travel_share


def club_tickets(venue, fans, roster, conditions, kind, seat_prices):
    return tickets(venue, demand(fans, quality(roster), conditions), kind, seat_prices)


def tickets(venue, audience, kind, seat_prices):
    seats = (venue or {}).get('seats', {})
    capacity = sum(seats.get(k, 0) for k in seat_prices)
    count = min(capacity, floor(audience + 1e-9))
    ideal = {k: count * seats.get(k, 0) / capacity if capacity else 0 for k in seat_prices}
    filled = {k: floor(value) for k, value in ideal.items()}
    for key in sorted(ideal, key=lambda k: ideal[k] - filled[k], reverse=True)[:count - sum(filled.values())]:
        filled[key] += 1
    rows = {}
    for key, race_price in seat_prices.items():
        price = round(TICKET_PRICE[kind] * race_price / TICKET_PRICE['race'])
        rows[key] = dict(spectators=filled[key], price=price, income=filled[key] * price)
    return dict(spectators=count, income=sum(row['income'] for row in rows.values()),
                occupancy=count / capacity if capacity else 0, seats=rows)
