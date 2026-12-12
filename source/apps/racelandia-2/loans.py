"""One amortizing bank loan per career, in whole units of game currency."""
import hashlib
import json
import math
import uuid

DAY = 86400
ANNUAL_RATE = 18
RATE_DENOMINATOR = 36500
TERMS = (7, 14, 30, 60, 90, 180, 365)
MINIMUM = 10_000
EMERGENCY_LIMIT = 10_000
MAXIMUM = 3_000_000
INCOME_DAYS = 28
D = None


def bind(context):
    global D
    D = context


def schema(conn):
    conn.execute("""
        CREATE TABLE IF NOT EXISTS team_loan (
            player_id TEXT PRIMARY KEY, id TEXT NOT NULL, principal INTEGER NOT NULL,
            payment INTEGER NOT NULL, installments INTEGER NOT NULL, next_due REAL NOT NULL,
            annual_rate INTEGER NOT NULL, principal_plan TEXT
        )
    """)
    if 'principal_plan' not in {row[1] for row in conn.execute('PRAGMA table_info(team_loan)')}:
        with conn:
            conn.execute('BEGIN IMMEDIATE')
            if 'principal_plan' not in {row[1] for row in conn.execute('PRAGMA table_info(team_loan)')}:
                conn.execute('ALTER TABLE team_loan ADD COLUMN principal_plan TEXT')


def _annuity_factor(days, rate):
    daily_rate = rate / RATE_DENOMINATOR
    return -math.expm1(-days * math.log1p(daily_rate)) / daily_rate if daily_rate else days


def _principal_limit(payment, days, rate):
    return math.floor(payment * _annuity_factor(days, rate))


def _schedule(principal, days, rate):
    payment = math.ceil(principal / _annuity_factor(days, rate))
    # Principal grows by the daily rate under a fixed-payment annuity.
    # Allocate whole dollars by largest remainder so they sum to the loan amount.
    growth = 1 + rate / RATE_DENOMINATOR
    weights = [growth ** day for day in range(days)]
    total_weight = math.fsum(weights)
    shares = [principal * weight / total_weight for weight in weights]
    parts = [int(share) for share in shares]
    by_remainder = sorted(range(days), key=lambda day: (shares[day] - parts[day], day), reverse=True)
    for day in by_remainder[:principal - sum(parts)]:
        parts[day] += 1
    return [_payment_split(payment, part) for part in parts]


def _payment_split(payment, principal):
    return dict(payment=payment, principal=principal, interest=payment - principal)


def _next_payment(loan, plan):
    if plan is not None:
        return _payment_split(loan['payment'], plan[-loan['installments']])
    # Existing agreements retain the amounts and rounding they were signed with.
    principal, payment, rate = loan['principal'], loan['payment'], loan['annual_rate']
    interest = (principal * rate + RATE_DENOMINATOR // 2) // RATE_DENOMINATOR
    part = min(principal, payment - interest)
    return _payment_split(part + interest, part)


def _active(conn, pid):
    row = conn.execute('SELECT * FROM team_loan WHERE player_id=?', (pid,)).fetchone()
    return dict(row) if row else None


def _post(conn, d, note, category, amount, detail=None):
    pid = d['player_id']
    note(conn, pid, category, detail)
    conn.execute('UPDATE driver SET budget=budget+? WHERE player_id=?', (amount, pid))
    d['budget'] += amount


def accrue(conn, d, now, note):
    loan = _active(conn, d['player_id'])
    if not loan or loan['next_due'] > now:
        return
    plan = json.loads(loan['principal_plan']) if loan['principal_plan'] else None
    while loan['principal'] and loan['next_due'] <= now:
        split = _next_payment(loan, plan)
        _post(conn, d, note, 'loan_installment', -split['payment'], {**split, 'due_at': loan['next_due']})
        loan['principal'] -= split['principal']
        loan['next_due'] += DAY
        loan['installments'] -= 1
    if loan['principal']:
        conn.execute("""UPDATE team_loan SET principal=:principal, installments=:installments,
                        next_due=:next_due WHERE player_id=:player_id""", loan)
    else:
        conn.execute('DELETE FROM team_loan WHERE player_id=?', (d['player_id'],))


def _offers(conn, d, expenses, principal, now, terms):
    race = D['career_world'].credit_forecast(conn, d, now)
    sponsorship = D['sponsors'].credit_forecast(conn, d, now, terms, race)
    recent = dict(conn.execute("""
        SELECT category, SUM(amount) FROM finance_ledger
        WHERE player_id=? AND at>=? AND at<=?
          AND category IN ('tickets','hosting','sponsor_bonus','repair','tyres','pit')
        GROUP BY category
    """, (d['player_id'], now - INCOME_DAYS * DAY, now)).fetchall())
    track_income = recent.get('tickets', 0) + recent.get('hosting', 0) if d.get('own') else 0
    overhead = expenses + max(0, -sum(recent.get(key, 0) for key in ('repair', 'tyres', 'pit'))) // INCOME_DAYS
    track_limit = D['tracks'].value(d.get('own') or {}) * 3 // 4
    overdraft = max(0, -d['budget'])
    offers = []
    for days in terms:
        # Allow half of recent variable income and hold back part of a projected race surplus.
        bonus = recent.get('sponsor_bonus', 0) if sponsorship[days] else 0
        variable_daily = max(0, track_income + bonus) // (2 * INCOME_DAYS)
        income = sponsorship[days] + variable_daily * days
        spend = overhead * days
        until = now + days * DAY
        if race:
            weekends = max(0, 1 + int((until - race['next_race']) // (7 * DAY)))
            prize = race['prize'] - max(0, race['prize'] - race['cost']) * 35 // 100
            income += weekends * prize
            spend += weekends * race['cost']
            if race['season_end'] and now < race['season_end'] <= until:
                income += race['season_prize'] // 4
        # Reserve half the projected surplus for the team, after making room to recover an overdraft.
        payment_limit = max(0, income - spend - overdraft) // (2 * days)
        operating_limit = _principal_limit(payment_limit, days, ANNUAL_RATE)
        # A team with a circuit can qualify for development funds before race results establish a surplus.
        sponsor_surplus = max(0, sponsorship[days] - overhead * days - overdraft)
        development_payment = sponsor_surplus * 3 // (4 * days)
        development_limit = min(track_limit, _principal_limit(development_payment, days, ANNUAL_RATE))
        approved = min(MAXIMUM, max(EMERGENCY_LIMIT, operating_limit, development_limit))
        offers.append(dict(days=days, expected_daily=income // days, expected_expenses=spend // days,
                           max_cash=max(0, approved - principal)))
    return offers


def state(conn, d, expenses, now):
    loan = _active(conn, d['player_id'])
    principal = loan['principal'] if loan else 0
    offers = _offers(conn, d, expenses, principal, now, TERMS)
    if loan:
        loan.pop('player_id')
        plan = loan.pop('principal_plan')
        loan['next_payment'] = _next_payment(loan, json.loads(plan) if plan else None)
    return dict(active=loan, offers=offers, minimum=MINIMUM, annual_rate=ANNUAL_RATE, expenses=expenses)


def quote(conn, d, expenses, now, cash, days, *, include_schedule=False):
    if type(days) is not int or days not in TERMS or type(cash) is not int or cash < MINIMUM:
        return None
    loan = _active(conn, d['player_id'])
    old_principal = loan['principal'] if loan else 0
    offer, = _offers(conn, d, expenses, old_principal, now, (days,))
    if cash > offer['max_cash']:
        return None
    principal = cash + old_principal
    schedule = _schedule(principal, days, ANNUAL_RATE)
    interest = sum(row['interest'] for row in schedule)
    booking = conn.execute("""
        SELECT COALESCE(MAX(id),0) FROM finance_ledger WHERE player_id=?
        AND category IN ('loan_draw','loan_refinance','loan_installment','loan_payoff')
    """, (d['player_id'],)).fetchone()[0]
    # Recompute under the write lock and reject a stale or replayed confirmation.
    terms = [d['player_id'], d['created'], booking, cash, days, principal, ANNUAL_RATE, schedule]
    key = hashlib.sha256(json.dumps(terms).encode()).hexdigest()
    offer = dict(key=key, cash=cash, days=days, principal=principal, old_principal=old_principal,
                 annual_rate=ANNUAL_RATE, interest=interest, total=principal + interest,
                 installments=days, first=schedule[0], last=schedule[-1])
    if include_schedule:
        offer['principal_plan'] = [row['principal'] for row in schedule]
    return offer


def take(conn, d, offer, now, note):
    conn.execute("""
        INSERT INTO team_loan(player_id,id,principal,payment,installments,next_due,annual_rate,principal_plan)
        VALUES (?,?,?,?,?,?,?,?) ON CONFLICT(player_id) DO UPDATE SET id=excluded.id,
        principal=excluded.principal, payment=excluded.payment, installments=excluded.installments,
        next_due=excluded.next_due, annual_rate=excluded.annual_rate, principal_plan=excluded.principal_plan
    """, (d['player_id'], uuid.uuid4().hex, offer['principal'], offer['first']['payment'],
          offer['installments'], now + DAY, offer['annual_rate'], json.dumps(offer['principal_plan'])))
    category = 'loan_refinance' if offer['old_principal'] else 'loan_draw'
    _post(conn, d, note, category, offer['cash'], {'principal': offer['principal']})


def payoff(conn, d, ident, principal, note):
    loan = _active(conn, d['player_id'])
    if not loan or loan['id'] != ident or type(principal) is not int or loan['principal'] != principal:
        return 'loan_changed'
    if d['budget'] < principal:
        return 'budget'
    _post(conn, d, note, 'loan_payoff', -principal)
    conn.execute('DELETE FROM team_loan WHERE player_id=?', (d['player_id'],))
    return None
