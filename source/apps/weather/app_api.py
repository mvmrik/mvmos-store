"""Weather's app-to-app surface. Apps Hub asks it, once per profile, for a short live icon."""

from contextlib import closing
import asyncio
import json
import sqlite3
import sys
import time
from pathlib import Path

INTERNAL_ONLY = {"get_live_icon"}
DB = Path(__file__).parent / "data.db"
# Past this the saved forecast no longer says anything about now.
MAX_AGE = 72 * 3600
# Older than this and opening Apps Hub brings the forecast up to date, like opening the app.
REFRESH_AFTER = 30 * 60
# How long an icon request waits for that before answering with what it has.
REFRESH_WAIT = 1.2
SYMBOLS = (
    ("thunder", "⛈"), ("sleet", "🌨"), ("snow", "❄"), ("rain", "🌧"), ("fog", "≋"),
    ("partlycloudy", "⛅"), ("cloudy", "☁"), ("fair", "🌤"), ("clearsky", "☀"),
)


def _read(user_id):
    try:
        with closing(sqlite3.connect(f"file:{DB}?mode=ro", uri=True, timeout=1)) as conn:
            return conn.execute("SELECT series, saved_at, city_id FROM last_place WHERE user_id=?", (user_id,)).fetchone()
    except sqlite3.Error:
        return None


async def get_live_icon(user_id: str):
    """The icon and temperature for the place this profile last opened, for the
    current hour — {"symbol": "☀", "text": "7°"}, or None for the static icon.
    A forecast older than REFRESH_AFTER is brought up to date first (the same as
    opening the app); if that takes longer than REFRESH_WAIT the old value goes out
    marked "stale" and the page asks again."""
    row = await asyncio.to_thread(_read, user_id)
    if not row:
        return None
    stale = False
    if time.time() - row[1] > REFRESH_AFTER:
        api = sys.modules.get("app_public_weather")
        job = api.refresh_last_place(user_id, row[2]) if api else None
        if job:
            try:
                await asyncio.wait_for(asyncio.shield(job), REFRESH_WAIT)
            except Exception:
                pass
            if job.done():
                row = await asyncio.to_thread(_read, user_id) or row
            else:
                stale = True
    icon = _icon(row)
    if stale:
        return {**icon, "stale": True} if icon else {"stale": True}
    return icon


def _icon(row):
    now = time.time()
    if now - row[1] > MAX_AGE:
        return None
    current = None
    for stamp, temperature, symbol, hours in json.loads(row[0]):
        if stamp <= now < stamp + hours * 3600:
            current = (temperature, symbol or "")
    if not current:
        return None
    temperature, code = current
    symbol = next((glyph for key, glyph in SYMBOLS if key in code), "")
    if "night" in code and symbol in ("☀", "🌤"):
        symbol = "☾"
    value = round(temperature)
    # The temperature goes as a measured value in °C, so Apps Hub shows it in this profile's own unit;
    # "text" is what an older Apps Hub draws.
    return {"symbol": symbol or "—", "text": f"{'−' if value < 0 else ''}{abs(value)}°",
            "quantity": {"kind": "temperature", "value": float(temperature)}}
