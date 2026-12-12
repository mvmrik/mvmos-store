"""Private schedules, pillbox occurrences and Apps Hub cards for Medications."""

import calendar
import hashlib
import json
import logging
import sqlite3
import sys
import time
import uuid
from collections import Counter
from contextlib import contextmanager
from datetime import date, datetime, time as wall_time, timedelta, timezone
from pathlib import Path
from typing import Annotated, Literal
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from fastapi import APIRouter, Depends, Header, HTTPException, Response
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field, model_validator

APP = "medications"
DB = Path(__file__).with_name("data.db")
log = logging.getLogger(__name__)


def _private_response(response: Response):
    response.headers["Cache-Control"] = "private, no-store"


router = APIRouter(dependencies=[Depends(_private_response)])
desktop_router = APIRouter(dependencies=[Depends(_private_response)])
get_current_session = sys.modules["backend.auth"].get_current_session
hub = sys.modules["backend.apphub"]

Form = Literal["tablet", "capsule", "liquid", "drops", "powder", "sachet", "spray", "injection", "patch", "cream", "inhaler", "other"]
Unit = Literal["tablet", "capsule", "ml", "l", "mg", "mcg", "g", "iu", "drop", "sachet", "spray", "dose", "patch", "puff", "unit"]
Color = Literal["mint", "iris", "rose", "sky", "amber", "slate"]
Amount = Annotated[float, Field(ge=0.000001, le=1_000_000, allow_inf_nan=False)]
Day = Annotated[date, Field(ge=date(100, 1, 1), le=date(9999, 12, 30))]
Clock = Annotated[str, Field(pattern=r"^(?:[01]\d|2[0-3]):[0-5]\d$")]
Cadence = Literal["once", "daily", "weekdays", "days", "weeks", "months", "hours", "as_needed"]
State = Literal["pending", "taken", "skipped"]
STATUS = {"taken": "completed", "skipped": "declined", "pending": "cancelled"}


class Schedule(BaseModel):
    mode: Cadence = "daily"
    start: Day
    end: Day | None = None
    times: list[Clock] = Field(default_factory=lambda: ["08:00"], max_length=24)
    interval: int = Field(default=1, ge=1, le=365)
    weekdays: list[Annotated[int, Field(ge=0, le=6)]] = Field(default_factory=list, max_length=7)
    amount: Amount | None = None

    @model_validator(mode="after")
    def check_recurrence(self):
        if self.end and self.end < self.start:
            raise ValueError("Invalid date range")
        self.times = sorted(set(self.times))
        self.weekdays = sorted(set(self.weekdays))
        if self.mode != "as_needed" and not self.times:
            raise ValueError("A time is required")
        if self.mode == "weekdays" and not self.weekdays:
            raise ValueError("A weekday is required")
        if self.mode in ("once", "hours") and len(self.times) != 1:
            raise ValueError("Exactly one time is required")
        return self


class Purchase(BaseModel):
    mode: Literal["once", "days", "weeks", "months"]
    start: Day
    clock: Clock
    interval: int = Field(default=1, ge=1, le=365)


class Medication(BaseModel):
    name: str = Field(min_length=1, max_length=120, pattern=r"\S")
    notes: str = Field(default="", max_length=1000)
    info: str = Field(default="", max_length=6000)
    strength: str = Field(default="", max_length=120)
    form: Form = "tablet"
    icon: Form | None = None
    color: Color = "mint"
    amount: Amount
    unit: Unit
    tz: str = "UTC"
    rules: list[Schedule] = Field(min_length=1, max_length=12)
    purchase: Purchase | None = None
    reminders: bool = True
    important: bool = True

    @model_validator(mode="after")
    def check_timezone(self):
        try:
            ZoneInfo(self.tz)
        except (ValueError, ZoneInfoNotFoundError) as exc:
            raise ValueError("Invalid time zone") from exc
        return self


class StatusBody(BaseModel):
    status: State


class IntakeBody(BaseModel):
    due: int | None = Field(default=None, ge=0)


class HealthBody(BaseModel):
    enabled: bool


class AISettings(BaseModel):
    assistant: bool = True


class InfoRequest(BaseModel):
    name: str = Field(min_length=1, max_length=120, pattern=r"\S")
    strength: str = Field(default="", max_length=120)
    form: Form = "tablet"
    lang: str = Field(default="en", max_length=10)


class DraftRequest(BaseModel):
    text: str = Field(default="", max_length=4000)
    image: str = Field(default="", max_length=4_000_000)
    lang: str = Field(default="en", max_length=10)


@contextmanager
def _db(write=False):
    conn = sqlite3.connect(DB, timeout=10)
    conn.row_factory = sqlite3.Row
    try:
        conn.executescript("""
            CREATE TABLE IF NOT EXISTS medications (
                id TEXT PRIMARY KEY, user_id TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1
            );
            CREATE INDEX IF NOT EXISTS medications_owner ON medications(user_id, active);
            CREATE TABLE IF NOT EXISTS plans (
                id TEXT PRIMARY KEY, medication_id TEXT NOT NULL, begin INTEGER NOT NULL,
                end INTEGER, data TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS plans_medication ON plans(medication_id, end);
            CREATE TABLE IF NOT EXISTS generated (
                plan_id TEXT NOT NULL, low INTEGER NOT NULL, high INTEGER NOT NULL,
                PRIMARY KEY(plan_id,low)
            );
            CREATE TABLE IF NOT EXISTS events (
                id TEXT PRIMARY KEY, user_id TEXT NOT NULL, medication_id TEXT NOT NULL,
                kind TEXT NOT NULL, due INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'pending',
                recorded INTEGER, snapshot TEXT NOT NULL, delivery INTEGER NOT NULL DEFAULT 0
            );
            CREATE INDEX IF NOT EXISTS events_owner ON events(user_id, due);
            CREATE INDEX IF NOT EXISTS events_delivery ON events(status, delivery, due);
            CREATE TABLE IF NOT EXISTS preferences (user_id TEXT PRIMARY KEY, health INTEGER NOT NULL);
            CREATE TABLE IF NOT EXISTS cfg (key TEXT PRIMARY KEY, value TEXT NOT NULL);
        """)
        if write:
            conn.execute("BEGIN IMMEDIATE")
        with conn:
            yield conn
    finally:
        conn.close()


def _now():
    return int(time.time())


def _utc(ts):
    return datetime.fromtimestamp(ts, timezone.utc)


def _at(day, clock, tz):
    # Wall-clock schedules repeat at the same local time. At the spring
    # transition the skipped hour moves forward by the offset change.
    return int(datetime.combine(day, wall_time.fromisoformat(clock), tzinfo=tz).timestamp())


def _window(day, tz):
    return _at(day, "00:00", tz), _at(day + timedelta(days=1), "00:00", tz)


def _dates(rule, low, high):
    day = max(low, rule.start)
    end = min(high, rule.end or high)
    while day <= end:
        elapsed = (day - rule.start).days
        months = (day.year - rule.start.year) * 12 + day.month - rule.start.month
        month_day = min(rule.start.day, calendar.monthrange(day.year, day.month)[1])
        if (rule.mode == "daily"
                or rule.mode == "once" and elapsed == 0
                or rule.mode == "weekdays" and day.weekday() in rule.weekdays
                or rule.mode == "days" and elapsed % rule.interval == 0
                or rule.mode == "weeks" and elapsed % (7 * rule.interval) == 0
                or rule.mode == "months" and not months % rule.interval and day.day == month_day):
            yield day
        day += timedelta(days=1)


def _occurrences(rule, tz, low, high):
    if rule.mode == "as_needed":
        return
    if rule.mode == "hours":
        origin = _at(rule.start, rule.times[0], tz)
        step = rule.interval * 3600
        start = origin + max(0, (low - origin + step - 1) // step) * step
        until = _window(rule.end, tz)[1] if rule.end else high
        yield from range(start, min(high, until), step)
        return
    # Look back a day for a skipped local hour which crosses midnight.
    first = _utc(low).astimezone(tz).date() - timedelta(days=1)
    last = _utc(high - 1).astimezone(tz).date()
    for day in _dates(rule, first, last):
        for clock in rule.times:
            due = _at(day, clock, tz)
            if low <= due < high:
                yield due


def _snapshot(med, amount):
    data = med.model_dump(include={"name", "strength", "notes", "form", "icon", "color", "unit", "reminders", "important"})
    return json.dumps(dict(data, amount=amount), ensure_ascii=False)


def _plan_events(plan, low, high):
    med = Medication.model_validate_json(plan["data"])
    tz = ZoneInfo(med.tz)
    # Two rules matching the same instant remain distinct scheduled intakes.
    rules = [("dose", rule) for rule in med.rules]
    if med.purchase:
        p = med.purchase
        rules.append(("purchase", Schedule(mode=p.mode, start=p.start, times=[p.clock], interval=p.interval)))
    slots = Counter()
    for kind, rule in rules:
        snap = _snapshot(med, rule.amount or med.amount)
        for due in set(_occurrences(rule, tz, low, high)):
            index = slots[kind, due]
            slots[kind, due] += 1
            key = hashlib.sha256(f"{plan['medication_id']}:{kind}:{due}:{index}".encode()).hexdigest()[:32]
            yield key, plan["user_id"], plan["medication_id"], kind, due, snap


def _materialize(conn, low, high, uid=None):
    query = """
        SELECT p.*,m.user_id FROM plans p JOIN medications m ON m.id=p.medication_id
        WHERE p.begin<? AND (p.end IS NULL OR p.end>?)
    """
    args = [high, low]
    if uid is not None:
        query += " AND m.user_id=?"
        args.append(uid)
    for plan in conn.execute(query, args):
        first = max(low, plan["begin"])
        last = min(high, plan["end"]) if plan["end"] is not None else high
        if first >= last:
            continue
        covered = conn.execute("""
            SELECT low,high FROM generated WHERE plan_id=? AND low<=? AND high>=? ORDER BY low
        """, (plan["id"], last, first)).fetchall()
        if len(covered) == 1 and covered[0]["low"] <= first and covered[0]["high"] >= last:
            continue
        cursor = first
        for span in covered:
            if cursor < span["low"]:
                _insert_events(conn, plan, cursor, span["low"])
            cursor = max(cursor, span["high"])
        if cursor < last:
            _insert_events(conn, plan, cursor, last)
        if covered:
            first = min(first, covered[0]["low"])
            last = max(last, covered[-1]["high"])
            conn.execute("DELETE FROM generated WHERE plan_id=? AND low<=? AND high>=?",
                         (plan["id"], last, first))
        conn.execute("INSERT INTO generated VALUES (?,?,?)", (plan["id"], first, last))


def _insert_events(conn, plan, low, high):
    conn.executemany(
        "INSERT OR IGNORE INTO events(id,user_id,medication_id,kind,due,snapshot) VALUES(?,?,?,?,?,?)",
        _plan_events(plan, low, high),
    )


def _identity(token):
    user = hub.get_pub_session(token)
    if not user:
        raise HTTPException(401, "login_required")
    return user["id"]


def _zone(tz):
    try:
        return ZoneInfo(tz)
    except (ValueError, ZoneInfoNotFoundError):
        raise HTTPException(422, "invalid_timezone") from None


def _cards():
    return sys.modules.get("backend.community_cards")


def _finish(keys, state="cancelled"):
    if not keys:
        return
    # The bell notification for a dose shares its ref with the event id, so it
    # is read as soon as the dose is settled, wherever that happened.
    notification = sys.modules.get("backend.notifications")
    if notification:
        notification.resolve(APP, keys)
    if not _cards():
        return
    try:
        _cards().finish(APP, keys, state)
    except Exception:
        log.exception("Could not close Medications Community cards")


def _list(conn, uid):
    return [
        dict(json.loads(row["data"]), id=row["id"])
        for row in conn.execute("""
            SELECT m.id,p.data FROM medications m JOIN plans p ON p.medication_id=m.id AND p.end IS NULL
            WHERE m.user_id=? AND m.active=1 ORDER BY m.rowid
        """, (uid,))
    ]


def _backfill(conn, uid, ident, now):
    """Make the history begin on the schedule's start date.

    A start moved back fills in the earlier days. A start moved forward drops the
    unrecorded intakes before it; recorded ones stay. Days that already had a
    schedule keep their original plan. Returns the ids of the dropped events.
    """
    current = conn.execute("SELECT begin,data FROM plans WHERE medication_id=? AND end IS NULL", (ident,)).fetchone()
    if not current:
        return []
    med = Medication.model_validate_json(current["data"])
    tz = ZoneInfo(med.tz)
    earliest = min([rule.start for rule in med.rules] + ([med.purchase.start] if med.purchase else []))
    history_begin = _window(earliest, tz)[0]
    dropped = [row["id"] for row in conn.execute("""
        DELETE FROM events WHERE medication_id=? AND due<? AND status='pending' AND kind!='manual' RETURNING id
    """, (ident, history_begin))]
    conn.execute("UPDATE plans SET begin=? WHERE medication_id=? AND end IS NOT NULL AND begin<?",
                 (history_begin, ident, history_begin))
    conn.execute("DELETE FROM plans WHERE medication_id=? AND end IS NOT NULL AND end<=begin", (ident,))
    covered = current["begin"]
    for row in conn.execute("SELECT begin,data FROM plans WHERE medication_id=?", (ident,)):
        old = Medication.model_validate_json(row["data"])
        zone = ZoneInfo(old.tz)
        starts = [r.start for r in old.rules if r.mode != "as_needed"] + ([old.purchase.start] if old.purchase else [])
        covered = min([covered] + [max(row["begin"], _window(day, zone)[0]) for day in starts])
    if history_begin >= covered:
        return dropped
    conn.execute("INSERT INTO plans VALUES (?,?,?,?,?)", (uuid.uuid4().hex, ident, history_begin, covered, current["data"]))
    # Filled-in past days are history, not reminders: never publish cards for them.
    low = max(history_begin, now - 8 * 86400)
    high = min(covered, _window(_utc(now).astimezone(tz).date(), tz)[0])
    if low < high:
        _materialize(conn, low, high, uid)
        conn.execute("UPDATE events SET delivery=1 WHERE medication_id=? AND due>=? AND due<?", (ident, low, high))
    return dropped


def _save(uid, med, ident=None):
    now = _now()
    with _db(write=True) as conn:
        if ident:
            old = conn.execute("SELECT id FROM medications WHERE id=? AND user_id=? AND active=1",
                               (ident, uid)).fetchone()
            if not old:
                raise HTTPException(404)
            # Replace future unrecorded doses, preserving the history and its original values.
            begin = now + 1
            conn.execute("UPDATE plans SET end=? WHERE medication_id=? AND end IS NULL", (begin, ident))
            cancelled = [row["id"] for row in conn.execute(
                "DELETE FROM events WHERE medication_id=? AND due>=? AND status='pending' RETURNING id",
                (ident, begin))]
        else:
            if conn.execute("SELECT count(*) FROM medications WHERE user_id=? AND active=1", (uid,)).fetchone()[0] >= 100:
                raise HTTPException(409, "medication_limit")
            ident = uuid.uuid4().hex
            conn.execute("INSERT INTO medications (id,user_id) VALUES (?,?)", (ident, uid))
            tz = ZoneInfo(med.tz)
            begin, _ = _window(_utc(now).astimezone(tz).date(), tz)
            cancelled = []
        conn.execute("INSERT INTO plans VALUES (?,?,?,NULL,?)", (uuid.uuid4().hex, ident, begin, med.model_dump_json()))
        cancelled += _backfill(conn, uid, ident, now)
    _finish(cancelled)
    return dict(med.model_dump(mode="json"), id=ident)


def _archive(uid, ident):
    now = _now() + 1
    with _db(write=True) as conn:
        if not conn.execute("UPDATE medications SET active=0 WHERE id=? AND user_id=? AND active=1", (ident, uid)).rowcount:
            raise HTTPException(404)
        conn.execute("UPDATE plans SET end=? WHERE medication_id=? AND end IS NULL", (now, ident))
        cancelled = [row["id"] for row in conn.execute(
            "DELETE FROM events WHERE medication_id=? AND due>=? AND status='pending' RETURNING id", (ident, now))]
        cancelled.extend(row["id"] for row in conn.execute(
            "SELECT id FROM events WHERE medication_id=? AND status='pending' AND delivery=1", (ident,)))
        conn.execute("UPDATE events SET delivery=1 WHERE medication_id=? AND status='pending'", (ident,))
    _finish(cancelled)


def _event(row):
    return dict(json.loads(row["snapshot"]), **{k: row[k] for k in (
        "id", "medication_id", "kind", "due", "status", "recorded",
    )})


def _events(conn, uid, low, high):
    return [_event(row) for row in conn.execute("""
        SELECT * FROM events WHERE user_id=? AND due>=? AND due<? ORDER BY due,id
    """, (uid, low, high))]


def _change(uid, ident, status, from_card=False):
    with _db(write=True) as conn:
        row = conn.execute("SELECT * FROM events WHERE user_id=? AND id=?", (uid, ident)).fetchone()
        if not row:
            raise HTTPException(404)
        if row["kind"] == "manual" and status != "taken":
            raise HTTPException(409, "invalid_status")
        if from_card and row["status"] != "pending":
            return row["status"]
        if row["status"] != status:
            conn.execute("UPDATE events SET status=?,recorded=? WHERE id=?",
                         (status, None if status == "pending" else _now(), ident))
    if not from_card and status != "pending":
        _finish([ident], STATUS[status])
    return status


def _manual(uid, ident, event_id, due=None):
    now = _now()
    if due is None:
        due = now
    elif due > now or due < now - 366 * 86400:
        raise HTTPException(422, "invalid_date")
    with _db(write=True) as conn:
        row = conn.execute("""SELECT p.data FROM plans p JOIN medications m ON m.id=p.medication_id
            WHERE m.id=? AND m.user_id=? AND m.active=1 AND p.end IS NULL""", (ident, uid)).fetchone()
        if not row:
            raise HTTPException(404)
        med = Medication.model_validate_json(row["data"])
        day = _utc(due).astimezone(ZoneInfo(med.tz)).date()
        if not any(r.mode == "as_needed" and r.start <= day and (not r.end or day <= r.end) for r in med.rules):
            raise HTTPException(409, "invalid_status")
        key = hashlib.sha256(f"{uid}:{ident}:{event_id}".encode()).hexdigest()[:32]
        conn.execute("""
            INSERT OR IGNORE INTO events(id,user_id,medication_id,kind,due,status,recorded,snapshot)
            VALUES(?,?,?,'manual',?,'taken',?,?)
        """, (key, uid, ident, due, now, _snapshot(med, med.amount)))
        return _event(conn.execute("SELECT * FROM events WHERE id=?", (key,)).fetchone())


def _counts(events, now):
    doses = [e for e in events if e["kind"] == "dose"]
    return {
        "taken": sum(e["status"] == "taken" for e in doses),
        "skipped": sum(e["status"] == "skipped" for e in doses),
        "unrecorded": sum(e["status"] == "pending" and e["due"] <= now for e in doses),
        "upcoming": sum(e["status"] == "pending" and e["due"] > now for e in doses),
        "manual": sum(e["kind"] == "manual" for e in events),
    }


def _health_link(conn, uid):
    row = conn.execute("SELECT health FROM preferences WHERE user_id=?", (uid,)).fetchone()
    return bool(row and row["health"])


def _health_summary(uid, tz_name, days):
    tz = _zone(tz_name)
    now = _now()
    today = _utc(now).astimezone(tz).date()
    low, _ = _window(today - timedelta(days=days - 1), tz)
    _, high = _window(today, tz)
    with _db(write=True) as conn:
        if not _health_link(conn, uid):
            return {"enabled": False}
        _materialize(conn, low, high, uid)
        active = []
        for med in _list(conn, uid):
            day = _utc(now).astimezone(ZoneInfo(med["tz"])).date().isoformat()
            if any(rule["start"] <= day and (not rule["end"] or day <= rule["end"]) for rule in med["rules"]):
                active.append({k: med[k] for k in ("name", "form", "strength")})
        return {"enabled": True, "active": active, **_counts(_events(conn, uid, low, high), now)}


@router.get("/")
def index():
    if not hub.is_app_public(APP):
        return hub.private_page("Medications", "💊")
    return FileResponse(Path(__file__).with_name("public") / "index.html")


@router.get("/data")
def get_data(day: Day, tz: str = "UTC", days: Annotated[int, Field(ge=1, le=90)] = 30,
             x_pub_token: str | None = Header(default=None)):
    uid = _identity(x_pub_token)
    zone = _zone(tz)
    now = _now()
    today = _utc(now).astimezone(zone).date()
    if abs((day - today).days) > 366:
        raise HTTPException(422, "invalid_date")
    first = today - timedelta(days=days - 1)
    low, _ = _window(first, zone)
    _, high = _window(today, zone)
    selected_low, selected_high = _window(day, zone)
    with _db(write=True) as conn:
        # Brings medications saved by earlier versions in line with their start date.
        dropped = []
        for row in conn.execute("SELECT id FROM medications WHERE user_id=? AND active=1", (uid,)).fetchall():
            dropped += _backfill(conn, uid, row["id"], now)
    _finish(dropped)
    with _db(write=True) as conn:
        _materialize(conn, low, high, uid)
        _materialize(conn, selected_low, selected_high, uid)
        history = _events(conn, uid, low, high)
        daily = {}
        for e in history:
            daily.setdefault(_utc(e["due"]).astimezone(zone).date(), []).append(e)
        meds = _list(conn, uid)
        for med in meds:
            # As-needed intakes can be recorded on the selected day, up to today.
            med_day = min(day, _utc(now).astimezone(ZoneInfo(med["tz"])).date()).isoformat()
            med["as_needed_day"] = day <= today and any(
                r["mode"] == "as_needed" and r["start"] <= med_day and (not r["end"] or med_day <= r["end"])
                for r in med["rules"]
            )
        return {
            "today": today, "day": day, "medications": meds,
            "events": _events(conn, uid, selected_low, selected_high),
            "past": list(reversed([e for e in history if e["due"] <= now or e["status"] != "pending"])),
            "counts": _counts(history, now),
            "series": [dict(day=d, **_counts(daily.get(d, []), now)) for d in
                       (first + timedelta(days=i) for i in range(days))],
            "health": _health_link(conn, uid),
        }


@router.post("/items")
def post_item(body: Medication, x_pub_token: str | None = Header(default=None)):
    return _save(_identity(x_pub_token), body)


@router.put("/items/{ident}")
def put_item(ident: str, body: Medication, x_pub_token: str | None = Header(default=None)):
    return _save(_identity(x_pub_token), body, ident)


@router.delete("/items/{ident}")
def delete_item(ident: str, x_pub_token: str | None = Header(default=None)):
    _archive(_identity(x_pub_token), ident)
    return Response(status_code=204)


@router.get("/events/{ident}")
def get_event(ident: str, x_pub_token: str | None = Header(default=None)):
    uid = _identity(x_pub_token)
    with _db() as conn:
        row = conn.execute("SELECT * FROM events WHERE user_id=? AND id=?", (uid, ident)).fetchone()
        if not row:
            raise HTTPException(404)
        return _event(row)


@router.put("/events/{ident}")
def put_event(ident: str, body: StatusBody, x_pub_token: str | None = Header(default=None)):
    return {"status": _change(_identity(x_pub_token), ident, body.status)}


@router.post("/items/{ident}/intake/{event_id}")
def post_intake(ident: str, event_id: uuid.UUID, body: IntakeBody | None = None,
                x_pub_token: str | None = Header(default=None)):
    return _manual(_identity(x_pub_token), ident, str(event_id), body.due if body else None)


@router.delete("/intake/{event_id}")
def delete_intake(event_id: str, x_pub_token: str | None = Header(default=None)):
    uid = _identity(x_pub_token)
    with _db(write=True) as conn:
        conn.execute("DELETE FROM events WHERE user_id=? AND id=? AND kind='manual'", (uid, event_id))
    return Response(status_code=204)


@router.put("/health")
def put_health(body: HealthBody, x_pub_token: str | None = Header(default=None)):
    uid = _identity(x_pub_token)
    with _db(write=True) as conn:
        conn.execute("INSERT INTO preferences VALUES (?,?) ON CONFLICT(user_id) DO UPDATE SET health=excluded.health",
                     (uid, int(body.enabled)))
    return {"enabled": body.enabled}


def _community_available(uid, keys):
    with _db() as conn:
        return [row["id"] for row in conn.execute("""
            SELECT e.id FROM events e JOIN medications m ON m.id=e.medication_id
            WHERE e.user_id=? AND e.status='pending' AND m.active=1 AND e.id IN (SELECT value FROM json_each(?))
        """, (uid, json.dumps(keys)))]


def _community_action(uid, key, action, values, request_id):
    if action not in ("record", "skip", "open") or not _community_available(uid, [key]):
        raise HTTPException(409)
    if action == "open":
        return {"state": "pending", "url": f"/pub/medications/?event={key}"}
    status = _change(uid, key, "taken" if action == "record" else "skipped", from_card=True)
    return {"state": STATUS[status]}


def _translations():
    # The same locale table feeds the interface and cards.
    raw = Path(__file__).with_name("public").joinpath("i18n.js").read_text(encoding="utf-8")
    return json.loads(raw.removeprefix("window.MedicationsI18n = ").split(";\n", 1)[0])


def _deliver(now):
    if not DB.exists() or not _cards():
        return
    labels = _translations()
    def localized(key):
        return {lang: table[key] for lang, table in labels.items()}

    # Keep one private card per event. Scheduled intakes expire at the end of
    # their reminder window; purchases stay actionable until dealt with.
    with _db(write=True) as conn:
        _materialize(conn, now - 7 * 86400, now + 1)
        rows = conn.execute("""
            SELECT e.* FROM events e JOIN medications m ON m.id=e.medication_id
            WHERE e.delivery=0 AND e.status='pending' AND m.active=1 AND e.due BETWEEN ? AND ?
            ORDER BY e.due
        """, (now - 7 * 86400, now)).fetchall()

    for row in rows:
        event = _event(row)
        buy = event["kind"] == "purchase"
        expiry = _utc(event["due"] + 86400)
        if buy or event["reminders"] and expiry.timestamp() > now:
            created = _cards().publish(
                APP, event["id"], row["user_id"], source=localized("title"),
                text={
                    lang: table["card_purchase" if buy else "card_dose"].format(name=event["name"])
                    + ("" if buy else f" · {event['amount']:g} {table['unit_' + event['unit']]}")
                    for lang, table in labels.items()
                },
                important=event["important"] and not buy, expires_at=None if buy else expiry,
                actions=[
                    {"id": "record", "label": localized("bought" if buy else "taken"), "primary": True},
                    {"id": "skip", "label": localized("skip")},
                    {"id": "open", "label": localized("open_app"), "opens_page": True},
                ],
            )
            if created and not buy and now - event["due"] <= 900:
                notification = sys.modules.get("backend.notifications")
                if notification:
                    try:
                        notification.notify_hub_user(
                            APP, user_id=row["user_id"], title=labels["en"]["med_notif_due"],
                            title_key="med_notif_due", kind="push", ref=event["id"],
                            link=f"/pub/medications/?event={event['id']}",
                        )
                    except Exception:
                        log.exception("Could not send Medications push")
        with _db(write=True) as conn:
            conn.execute("UPDATE events SET delivery=1 WHERE id=?", (event["id"],))
        if not _community_available(row["user_id"], [event["id"]]):
            _finish([event["id"]])


def _premium():
    manager = sys.modules.get("backend.premium")
    module = manager.load_premium_backend(APP) if manager else None
    return module if module and module.is_available() else None


def _ai_settings():
    with _db() as conn:
        values = {row["key"]: json.loads(row["value"]) for row in conn.execute("SELECT * FROM cfg")}
    return AISettings(**values)


@desktop_router.get("/settings")
def get_settings(session=Depends(get_current_session)):
    return dict(_ai_settings().model_dump(), premium=bool(_premium()))


@desktop_router.put("/settings")
def put_settings(body: AISettings, session=Depends(get_current_session)):
    if not _premium():
        raise HTTPException(403, "premium_required")
    with _db(write=True) as conn:
        conn.executemany("INSERT INTO cfg VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
                         [(k, json.dumps(v)) for k, v in body.model_dump().items()])
    return body


def _ai_access():
    premium = _premium()
    return premium, bool(premium and _ai_settings().assistant and premium.ready())


def _ai_info(uid):
    premium, enabled = _ai_access()
    return {"enabled": enabled, "premium": bool(premium),
            "credits": premium.credits(uid) if enabled else None}


async def _draft(uid, body, confirmed):
    premium, enabled = _ai_access()
    if not enabled:
        raise HTTPException(403, "ai_unavailable")
    data = await premium.extract(uid, body.text, body.image, body.lang, confirmed)
    return {"draft": data, "credits": premium.credits(uid)}


async def _info(uid, body, confirmed):
    premium, enabled = _ai_access()
    if not enabled:
        raise HTTPException(403, "ai_unavailable")
    info = await premium.describe(uid, body.name, body.strength, body.form, body.lang, confirmed)
    return {"info": info, "credits": premium.credits(uid)}


@router.post("/ai/info")
async def post_public_info(body: InfoRequest, x_pub_token: str | None = Header(default=None),
                           x_ai_credits: Annotated[int | None, Header(ge=0)] = None):
    return await _info(_identity(x_pub_token), body, x_ai_credits)


@desktop_router.post("/ai/info")
async def post_desktop_info(body: InfoRequest, session=Depends(get_current_session),
                            x_pub_token: str | None = Header(default=None),
                            x_ai_credits: Annotated[int | None, Header(ge=0)] = None):
    return await _info(_identity(x_pub_token), body, x_ai_credits)


@router.get("/ai")
def get_public_ai(x_pub_token: str | None = Header(default=None)):
    return _ai_info(_identity(x_pub_token))


@router.post("/ai")
async def post_public_ai(body: DraftRequest, x_pub_token: str | None = Header(default=None),
                         x_ai_credits: Annotated[int | None, Header(ge=0)] = None):
    return await _draft(_identity(x_pub_token), body, x_ai_credits)


@desktop_router.get("/ai")
def get_desktop_ai(session=Depends(get_current_session), x_pub_token: str | None = Header(default=None)):
    return _ai_info(_identity(x_pub_token))


@desktop_router.post("/ai")
async def post_desktop_ai(body: DraftRequest, session=Depends(get_current_session),
                          x_pub_token: str | None = Header(default=None),
                          x_ai_credits: Annotated[int | None, Header(ge=0)] = None):
    return await _draft(_identity(x_pub_token), body, x_ai_credits)


@router.get("/ai-ui.js")
def ai_ui():
    if not _premium():
        raise HTTPException(404)
    return FileResponse(Path(__file__).with_name("premium") / "public" / "ai-ui.js",
                        media_type="application/javascript", headers={"Cache-Control": "private, no-store"})


# These writes concern private health data. Intentional reminders go through
# Community's recipient-only cards, never generic shareable app activity.
for route in router.routes:
    route.endpoint._mvm_private_action = True
