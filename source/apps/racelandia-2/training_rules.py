"""Training progression and skill effects shared by server-owned sessions."""
import json
import math
import time

BASE_CAPACITY = 6
MAX_CAPACITY = 24
ENERGY = 30
DAY = 86400
LEGACY_STEP = 9000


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
    if "recovery_base_hours" not in {row[1] for row in conn.execute("PRAGMA table_info(training_hall_state)")}:
        with conn:
            conn.execute("BEGIN IMMEDIATE")
            columns = {row[1] for row in conn.execute("PRAGMA table_info(training_hall_state)")}
            if "recoveries" not in columns:
                conn.execute("ALTER TABLE training_hall_state ADD COLUMN capacity INTEGER NOT NULL DEFAULT 6")
                conn.execute("ALTER TABLE training_hall_state ADD COLUMN recovery_level INTEGER NOT NULL DEFAULT 0")
                conn.execute("ALTER TABLE training_hall_state ADD COLUMN recovery_upgrade_at REAL NOT NULL DEFAULT 0")
                conn.execute("ALTER TABLE training_hall_state ADD COLUMN recoveries TEXT")
            if "recovery_base_hours" not in columns:
                conn.execute("ALTER TABLE training_hall_state ADD COLUMN recovery_base_hours INTEGER")
    # Keep the original deadlines, including for careers archived before either migration.
    if conn.execute("SELECT 1 FROM training_hall_state WHERE recoveries IS NULL AND reset_at=0 AND used>0 LIMIT 1").fetchone():
        with conn:
            conn.execute("UPDATE training_hall_state SET reset_at=? + used*? WHERE recoveries IS NULL AND reset_at=0 AND used>0",
                         (time.time(), LEGACY_STEP))


def recharge_seconds(level, base_hours=4):
    # Drops by ten minutes on the first upgrade and
    # approaches thirty minutes with progressively smaller improvements.
    if base_hours == 3:
        return 1800 + 126000 / (14 + level)
    return 1800 + 252000 / (20 + level)


def hall_capacity_price(capacity):
    """One more slot in the hall; the same price for every team, the computer's included."""
    return 75_000 * (capacity - BASE_CAPACITY + 1) ** 2 if capacity < MAX_CAPACITY else None


def hall_recovery_price(level):
    return 120_000 * (level + 1) ** 3


def hall_base_hours(level, stored):
    """Keep the faster schedule for teams that already bought a speed upgrade."""
    return (stored or 3) if level else 4


def hall(conn, player_id, now, discount=0):
    row = conn.execute("SELECT * FROM training_hall_state WHERE player_id=?", (player_id,)).fetchone()
    capacity = row["capacity"] if row else BASE_CAPACITY
    level = row["recovery_level"] if row else 0
    base_hours = hall_base_hours(level, row["recovery_base_hours"] if row else None)
    recoveries = []
    if row and row["recoveries"] is not None:
        recoveries = [entry for entry in json.loads(row["recoveries"]) if entry[0] > now]
    elif row:
        # Drop the latest deadlines for the slots removed in the 10-to-6 transition.
        # Trim the original queue before filtering out elapsed deadlines.
        used = row["used"]
        kept = min(used, capacity)
        first = row["reset_at"] - (used - 1) * LEGACY_STEP
        deadlines = (first + i * LEGACY_STEP for i in range(kept))
        recoveries = [[ready, LEGACY_STEP] for ready in deadlines if ready > now]
    step = recharge_seconds(level, base_hours)
    used = len(recoveries)
    capacity_price = hall_capacity_price(capacity)
    recovery_price = hall_recovery_price(level)
    return dict(limit=capacity, max_capacity=MAX_CAPACITY, used=used, remaining=max(0, capacity-used),
                recoveries=recoveries, step=step, server_time=now, recovery_level=level,
                recovery_upgrade_at=row["recovery_upgrade_at"] if row else 0,
                next_step=recharge_seconds(level+1, base_hours), recovery_base_hours=base_hours, discount=discount,
                capacity_price=(capacity_price * (100-discount) + 99) // 100 if capacity_price else None,
                recovery_price=(recovery_price * (100-discount) + 99) // 100)


def save_hall(conn, player_id, state):
    conn.execute("""INSERT INTO training_hall_state
        (player_id, used, reset_at, capacity, recovery_level, recovery_upgrade_at, recoveries, recovery_base_hours)
        VALUES (?,0,0,?,?,?,?,?)
        ON CONFLICT(player_id) DO UPDATE SET used=0, reset_at=0, capacity=excluded.capacity,
        recovery_level=excluded.recovery_level, recovery_upgrade_at=excluded.recovery_upgrade_at,
        recoveries=excluded.recoveries, recovery_base_hours=excluded.recovery_base_hours""",
        (player_id, state["limit"], state["recovery_level"], state["recovery_upgrade_at"],
         json.dumps(state["recoveries"]), state["recovery_base_hours"]))


def consume(conn,player_id,now):
    """Called under the same write lock as energy debit and session creation."""
    state = hall(conn, player_id, now)
    if not state["remaining"]:
        return False
    queue = state["recoveries"]
    step = state["step"]
    queue.append([(queue[-1][0] if queue else now) + step, step])
    save_hall(conn, player_id, state)
    return True


def minimum_seconds(game, level, default):
    q=level*level
    if game=='catch':return max(.5, 28*1.2/(1+3*q)*.45)
    if game in ('brake','lights'):return max(.5, default/(1+2*q))
    if game=='pit':return max(.1, default/(1+7*q))
    return default


def driving_energy(base, fitness):
    return round(base*(1.2-.7*effective_skill(fitness)/100),2)


# ── Potential: the hall prepares a skill, driving makes it real ──────────────
# `reach` is the level each skill may grow to now. The training hall raises it; driving on the circuit raises
# the skill up to it (drive_training.py). It starts at the skill itself, so a driver without hall work has none.
# The older `potential` of a profile was a hidden talent ceiling; nothing limits a skill by it any more.

def reach(profile):
    """Every skill's reachable level: never below the skill itself."""
    stored = profile.get('reach') or {}
    return {k: round(max(v, float(stored.get(k, v))), 3) for k, v in profile['skills'].items()}


def raise_reach(profile, key, step):
    """A hall session: moves the skill's reachable level by `step`, between the skill and 100."""
    levels = reach(profile)
    skill = profile['skills'][key]
    before = levels[key]
    levels[key] = round(min(max(100.0, skill), max(skill, before + step)), 3)
    profile['reach'] = levels
    return round(levels[key] - before, 3)


def lower_with_skill(profile, key, loss):
    """Age takes the same from the reachable level as from the skill, so the prepared part stays."""
    if loss > 0 and key in (profile.get('reach') or {}):
        profile['reach'][key] = max(25.0, profile['reach'][key] - loss)


def rating(skills, character):
    """Stars: the current skills together with the permanent character. Skills can reach 100; the
    character never changes, so it alone decides how close to five stars a driver can get."""
    values = [float(v) for v in skills.values()] + [float(v) for v in (character or {}).values()]
    if not values:
        return 1.0
    score = sum(values) / len(values)
    return round(min(5.0, max(1.0, 1.0 + 4.0 * (score - 30.0) / 70.0)), 1)
