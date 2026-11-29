"""Training progression and skill effects shared by server-owned sessions."""
import math
import time

CYCLE_LIMIT = 10
ENERGY = 30
DAY = 86400
STEP = 9000  # 2.5 hours: every training keeps one attempt busy this long


def difficulty(level):
    # Same rule as the pilot games: the current skill alone sets the challenge, from the easiest at
    # skill 1 to 1.0 at skill 100. There is no final level: it keeps rising beyond 100.
    return round(max(0.0, (level-1.0)/99.0), 4)


def capped(before, step, floor=0.0, top=100.0):
    """A skill after a step: never above 100; a value already above it can only lose, and not below 100."""
    if before > top:
        return max(top, before+min(0.0, step))
    return min(top, max(floor, before+step))


def gain(skill, aptitude, weight, performance, threshold=.4):
    if performance < threshold:
        return -.35*weight*(threshold-performance)/threshold
    effort = ((performance-threshold)/(1-threshold))**1.2
    return 1.4*weight*effort*(.65+.35*min(100,max(0,aptitude))/100)/(1+(skill/100)**2)


def effective_skill(value):
    """Physical effects approach an elite ceiling smoothly; stored skills stay uncapped."""
    value = max(0, value)
    return value if value <= 80 else 80+20*(1-math.exp(-(value-80)/20))


def start_delay(reaction, energy=100):
    return .12+.95*(1-effective_skill(reaction)/100)**1.8+max(0,1-energy/100)*.18


def schema(conn):
    conn.execute('CREATE TABLE IF NOT EXISTS training_hall_state (player_id TEXT PRIMARY KEY, used INTEGER NOT NULL, reset_at REAL NOT NULL)')
    # Older rows counted attempts and waited a day after the tenth. Now reset_at is the moment
    # every attempt is back; a row with attempts but no date gets one from the attempts it held.
    conn.execute('UPDATE training_hall_state SET reset_at=? + used*? WHERE reset_at=0 AND used>0',(time.time(),STEP))
    conn.commit()  # without it every request would start the clock again from its own moment


def hall(conn, player_id, now):
    """Every start adds STEP seconds to one date (reset_at) when all attempts are back.
    The attempts still recovering are the time left divided by STEP, rounded up."""
    row=conn.execute('SELECT reset_at FROM training_hall_state WHERE player_id=?',(player_id,)).fetchone()
    ready_at=row['reset_at'] if row else 0
    left=max(0.0,ready_at-now)
    used=min(CYCLE_LIMIT,math.ceil(left/STEP-1e-9)) if left else 0
    # the attempt that is recovering now is ready at next_at; the bar fills towards it
    next_at=ready_at-(used-1)*STEP if used else 0
    return dict(limit=CYCLE_LIMIT,used=used,remaining=CYCLE_LIMIT-used,reset_at=ready_at if left else 0,next_at=next_at,step=STEP,server_time=now)


def consume(conn,player_id,now):
    """Called under the same write lock as energy debit and session creation."""
    state=hall(conn,player_id,now)
    if not state['remaining']:return False
    ready_at=max(now,state['reset_at'])+STEP
    conn.execute('INSERT INTO training_hall_state VALUES(?,?,?) ON CONFLICT(player_id) DO UPDATE SET used=excluded.used,reset_at=excluded.reset_at',(player_id,state['used']+1,ready_at))
    return True


def minimum_seconds(game, level, default):
    q=level*level
    if game=='catch':return max(.5, 28*1.2/(1+3*q)*.45)
    if game in ('brake','lights'):return max(.5, default/(1+2*q))
    if game=='pit':return max(.1, default/(1+7*q))
    return default


def driving_energy(base, fitness):
    return round(base*(1.2-.7*effective_skill(fitness)/100),2)
