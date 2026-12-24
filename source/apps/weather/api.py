"""Weather forecasts and private location bookmarks for Apps Hub profiles."""

import asyncio
from bisect import bisect_left
from collections import OrderedDict
from contextlib import closing
from datetime import datetime, timedelta, timezone
from email.utils import parsedate_to_datetime
from functools import lru_cache
import gzip
import json
import logging
from math import cos, exp, isfinite, radians
from pathlib import Path
import re
import sqlite3
import sys
import time
import unicodedata

import httpx
from fastapi import APIRouter, Depends, Header, HTTPException, Query, Request, Response
from fastapi.responses import HTMLResponse

APP_ID = "weather"
APP_DIR = Path(__file__).parent
PUBLIC = APP_DIR / "public"
MET_URL = "https://api.met.no/weatherapi/locationforecast/2.0/complete"
BRIGHT_SKY_URL = "https://api.brightsky.dev/weather"
NWS_URL = "https://api.weather.gov"
SMHI_URL = "https://opendata-download-metfcst.smhi.se/api/category/snow1g/version/1/geotype/point/lon/{lon}/lat/{lat}/data.json"
WEATHER_USER_AGENT = "mvmOS Weather/0.1 (https://mvmos.org/)"
MAX_STATION_DISTANCE = 25_000
HOUR = 3600
BRIGHT_SKY_SYMBOLS = {
    "clear-day": "clearsky_day",
    "clear-night": "clearsky_night",
    "partly-cloudy-day": "partlycloudy_day",
    "partly-cloudy-night": "partlycloudy_night",
    "cloudy": "cloudy",
    "fog": "fog",
    "wind": "cloudy",
    "rain": "rain",
    "sleet": "sleet",
    "snow": "snow",
    "hail": "sleet",
    "thunderstorm": "rainandthunder",
}
PROVIDERS = ("met", "dwd", "nws", "smhi")
US_COUNTRIES = {"US", "PR", "GU", "VI", "AS", "MP"}
SMHI_SYMBOLS = {
    1: "clearsky", 2: "fair", 3: "partlycloudy", 4: "partlycloudy", 5: "cloudy", 6: "cloudy", 7: "fog",
    8: "rain", 9: "rain", 10: "rain", 11: "rainandthunder", 12: "sleet", 13: "sleet", 14: "sleet",
    15: "snow", 16: "snow", 17: "snow", 18: "rain", 19: "rain", 20: "rain", 21: "rainandthunder",
    22: "sleet", 23: "sleet", 24: "sleet", 25: "snow", 26: "snow", 27: "snow",
}
logger = logging.getLogger("mvmos.weather")

router = APIRouter()
desktop_router = APIRouter()
_forecasts = OrderedDict()
_inflight = {}
_upstream_slots = asyncio.Semaphore(4)
_upstream_pacing = asyncio.Lock()
_next_request = 0.0
_upstream_paused_until = 0.0
_provider_cache = OrderedDict()
_provider_inflight = {}
_provider_paused = {}
_provider_slots = asyncio.Semaphore(4)
_nws_grids = OrderedDict()


def _hub():
    return sys.modules["backend.apphub"]


def _profile(request: Request, x_pub_token: str | None = Header(default=None)):
    hub = _hub()
    if request.url.path.startswith("/pub/") and not hub.is_app_public(APP_ID):
        raise HTTPException(403, "private")
    user = hub.get_pub_session(x_pub_token)
    if user is None:
        raise HTTPException(401, "login_required")
    return user["id"]


@router.get("/")
def public_index():
    if not _hub().is_app_public(APP_ID):
        return _hub().private_page("Weather", "🌦️")
    return HTMLResponse("""<!doctype html>
<html>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Weather</title>
<script src="/i18n/i18n.js"></script>
<script src="/apps/weather/weather.js"></script>
</head>
<body>
<main id="weather-root"></main>
<script>window.WeatherApp.bootPublic();</script>
</body>
</html>
""")


def _normalized(value):
    return "".join(c for c in unicodedata.normalize("NFKD", value.casefold()) if not unicodedata.combining(c))


@lru_cache(maxsize=1)
def _cities():
    cities = {}
    with open(PUBLIC / "data" / "cities.tsv.gz", "rb") as source, gzip.open(source, "rt", encoding="utf-8") as file:
        for line in file:
            ident, name, local, country, lat, lon, population, aliases = line.rstrip("\n").split("\t")
            cities[int(ident)] = (
                dict(id=int(ident), name=name, local=local, country=country, lat=float(lat), lon=float(lon)),
                int(population),
                aliases.split("|"),
            )
    return cities


GEOCODER = "https://geocoding-api.open-meteo.com/v1/search"
_geo_cache = OrderedDict()


def _live_places(q):
    """Places the bundled list does not have (villages), from Open-Meteo's free geocoder.
    Its ids are GeoNames ids, the same as the bundled list. Returns [] when it is unreachable."""
    key = q.casefold()
    if key in _geo_cache:
        _geo_cache.move_to_end(key)
        return _geo_cache[key]
    found = {}
    try:
        for language in ("en", "bg" if re.search(r"[\u0400-\u04FF]", q) else None):
            if language is None:
                continue
            response = httpx.get(GEOCODER, params={"name": q, "count": 6, "language": language, "format": "json"},
                                 timeout=4, headers={"User-Agent": "mvmOS-Weather"})
            response.raise_for_status()
            for item in response.json().get("results") or []:
                ident = item.get("id")
                if not isinstance(ident, int) or not isinstance(item.get("latitude"), (int, float)) \
                        or not isinstance(item.get("longitude"), (int, float)) or not item.get("name"):
                    continue
                place = found.setdefault(ident, dict(id=ident, name=item["name"], local=item["name"],
                                                     country=(item.get("country_code") or "").upper(),
                                                     lat=round(item["latitude"], 4), lon=round(item["longitude"], 4)))
                if language == "en":
                    place["name"] = item["name"]
                else:
                    place["local"] = item["name"]
    except (httpx.HTTPError, ValueError):
        return []
    result = list(found.values())
    _geo_cache[key] = result
    while len(_geo_cache) > 200:
        _geo_cache.popitem(last=False)
    return result


def _remember_places(places):
    with closing(_db()) as conn, conn:
        for p in places:
            conn.execute("INSERT OR REPLACE INTO extra_places VALUES (?, ?, ?, ?, ?, ?)",
                         (p["id"], p["name"], p["local"], p["country"], p["lat"], p["lon"]))


def _place(city_id):
    """A place by id: the bundled list first, then places found by live search."""
    city = _cities().get(city_id)
    if city:
        return city[0]
    with closing(_db()) as conn:
        row = conn.execute("SELECT id, name, local, country, lat, lon FROM extra_places WHERE id = ?", (city_id,)).fetchone()
    return dict(zip(("id", "name", "local", "country", "lat", "lon"), row)) if row else None


@router.get("/locations")
@desktop_router.get("/locations")
def search_locations(q: str = Query(min_length=2, max_length=80), user_id: str = Depends(_profile)):
    query = _normalized(q.strip())
    if len(query) < 2:
        return []
    matches = []
    for city, population, aliases in _cities().values():
        if query in aliases:
            matches.append((0, -population, city["id"]))
        elif any(alias.startswith(query) for alias in aliases):
            matches.append((1, -population, city["id"]))
    result = [_cities()[ident][0] for _, _, ident in sorted(matches)[:10]]
    if len(result) < 5:
        known = {p["id"] for p in result}
        extra = [p for p in _live_places(q.strip()) if p["id"] not in known]
        if extra:
            _remember_places(extra)
            result += extra[:10 - len(result)]
    return result


def _db():
    conn = sqlite3.connect(APP_DIR / "data.db")
    conn.execute("""CREATE TABLE IF NOT EXISTS saved_locations (
        user_id TEXT NOT NULL,
        city_id INTEGER NOT NULL,
        PRIMARY KEY (user_id, city_id)
    )""")
    conn.execute("""CREATE TABLE IF NOT EXISTS profile_settings (
        user_id TEXT PRIMARY KEY,
        default_location TEXT
    )""")
    columns = {row[1] for row in conn.execute("PRAGMA table_info(profile_settings)")}
    for column in ("primary_provider", "secondary_provider"):
        if column not in columns:
            conn.execute(f"ALTER TABLE profile_settings ADD COLUMN {column} TEXT")
    conn.execute("""CREATE TABLE IF NOT EXISTS extra_places (
        id INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        local TEXT NOT NULL,
        country TEXT NOT NULL,
        lat REAL NOT NULL,
        lon REAL NOT NULL
    )""")
    conn.execute("""CREATE TABLE IF NOT EXISTS last_place (
        user_id TEXT PRIMARY KEY,
        city_id INTEGER NOT NULL,
        series TEXT NOT NULL,
        saved_at INTEGER NOT NULL
    )""")
    return conn


def _remember_place(user_id, city_id, forecast):
    """Keep the place this profile last looked at, with a compact copy of its
    next hours, so Apps Hub can draw the app icon without asking a provider."""
    now = int(time.time())
    series = [[p["time"], p["temperature"], p.get("symbol"), p.get("hours") or 6]
              for p in forecast["points"]
              if p["time"] + (p.get("hours") or 6) * HOUR > now - HOUR and p["time"] < now + 72 * HOUR
              and isinstance(p.get("temperature"), (int, float))]
    if not series:
        return
    with closing(_db()) as conn, conn:
        conn.execute(
            "INSERT INTO last_place (user_id, city_id, series, saved_at) VALUES (?, ?, ?, ?) "
            "ON CONFLICT(user_id) DO UPDATE SET city_id=excluded.city_id, series=excluded.series, saved_at=excluded.saved_at",
            (user_id, city_id, json.dumps(series, separators=(",", ":")), now))


@router.get("/saved")
@desktop_router.get("/saved")
def saved_locations(response: Response, user_id: str = Depends(_profile)):
    response.headers["Cache-Control"] = "private, no-store"
    with closing(_db()) as conn:
        ids = conn.execute("SELECT city_id FROM saved_locations WHERE user_id = ? ORDER BY rowid", (user_id,)).fetchall()
    places = (_place(ident) for ident, in ids)
    return [place for place in places if place]


@router.put("/saved/{city_id}")
@desktop_router.put("/saved/{city_id}")
def save_location(city_id: int, user_id: str = Depends(_profile)):
    if not _place(city_id):
        raise HTTPException(404, "location_not_found")
    with closing(_db()) as conn, conn:
        conn.execute("INSERT OR IGNORE INTO saved_locations VALUES (?, ?)", (user_id, city_id))
    return {"ok": True}


@router.delete("/saved/{city_id}")
@desktop_router.delete("/saved/{city_id}")
def remove_location(city_id: int, user_id: str = Depends(_profile)):
    with closing(_db()) as conn, conn:
        conn.execute("DELETE FROM saved_locations WHERE user_id = ? AND city_id = ?", (user_id, city_id))
        # A removed place cannot stay the default one.
        conn.execute("UPDATE profile_settings SET default_location = NULL WHERE user_id = ? AND default_location = ?",
                     (user_id, str(city_id)))
    return {"ok": True}


@router.get("/settings")
@desktop_router.get("/settings")
def get_settings(response: Response, user_id: str = Depends(_profile)):
    response.headers["Cache-Control"] = "private, no-store"
    with closing(_db()) as conn:
        row = conn.execute("SELECT default_location FROM profile_settings WHERE user_id = ?", (user_id,)).fetchone()
        saved = {ident for ident, in conn.execute("SELECT city_id FROM saved_locations WHERE user_id = ?", (user_id,))}
    value = row[0] if row else None
    if value is not None and value != "auto":
        value = int(value) if value.isdigit() and int(value) in saved else None
    return {"default": value, **dict(zip(("primary", "secondary"), _provider_choice(user_id)))}


def _provider_choice(user_id):
    with closing(_db()) as conn:
        row = conn.execute("SELECT primary_provider, secondary_provider FROM profile_settings WHERE user_id = ?",
                           (user_id,)).fetchone()
    primary, secondary = row or (None, None)
    return (primary if primary in (*PROVIDERS, "auto") else "auto",
            secondary if secondary in (*PROVIDERS, "none", "auto") else "auto")


@router.put("/settings/providers")
@desktop_router.put("/settings/providers")
def set_providers(primary: str = Query(pattern=r"^(auto|met|dwd|nws|smhi)$"),
                  secondary: str = Query(pattern=r"^(auto|none|met|dwd|nws|smhi)$"),
                  user_id: str = Depends(_profile)):
    with closing(_db()) as conn, conn:
        conn.execute("INSERT INTO profile_settings (user_id, primary_provider, secondary_provider) VALUES (?, ?, ?) "
                     "ON CONFLICT(user_id) DO UPDATE SET primary_provider = excluded.primary_provider, "
                     "secondary_provider = excluded.secondary_provider", (user_id, primary, secondary))
    return {"ok": True}


@router.put("/settings/default")
@desktop_router.put("/settings/default")
def set_default_location(value: str = Query(pattern=r"^(auto|none|\d{1,9})$"), user_id: str = Depends(_profile)):
    stored = None if value == "none" else value
    with closing(_db()) as conn, conn:
        if stored not in (None, "auto"):
            owned = conn.execute("SELECT 1 FROM saved_locations WHERE user_id = ? AND city_id = ?",
                                 (user_id, int(stored))).fetchone()
            if not owned:
                raise HTTPException(404, "location_not_saved")
        conn.execute("INSERT INTO profile_settings (user_id, default_location) VALUES (?, ?) "
                     "ON CONFLICT(user_id) DO UPDATE SET default_location = excluded.default_location", (user_id, stored))
    return {"ok": True}


@router.get("/nearest")
@desktop_router.get("/nearest")
def nearest_location(lat: float = Query(ge=-90, le=90), lon: float = Query(ge=-180, le=180),
                     user_id: str = Depends(_profile)):
    if not (isfinite(lat) and isfinite(lon)):
        raise HTTPException(422, "invalid_coordinates")
    scale = cos(radians(lat))
    best = None
    for city, _population, _aliases in _cities().values():
        dlon = abs(city["lon"] - lon)
        dlon = min(dlon, 360 - dlon) * scale
        distance = (city["lat"] - lat) ** 2 + dlon ** 2
        if best is None or distance < best[0]:
            best = (distance, city)
    return best[1]


def _parse_forecast(payload):
    properties = payload["properties"]
    points = []
    for item in properties["timeseries"]:
        data = item["data"]
        instant = data["instant"]["details"]
        interval = data.get("next_1_hours") or data.get("next_6_hours") or {}
        measures = interval.get("details", {})
        points.append({
            "time": int(datetime.fromisoformat(item["time"]).timestamp()),
            "temperature": instant["air_temperature"],
            "feels": instant.get("apparent_air_temperature"),
            "wind": instant.get("wind_speed"),
            "direction": instant.get("wind_from_direction"),
            "gust": instant.get("wind_speed_of_gust"),
            "humidity": instant.get("relative_humidity"),
            "pressure": instant.get("air_pressure_at_sea_level"),
            "clouds": instant.get("cloud_area_fraction"),
            "symbol": interval.get("summary", {}).get("symbol_code"),
            "precipitation": measures.get("precipitation_amount"),
            "min": measures.get("air_temperature_min"),
            "max": measures.get("air_temperature_max"),
            "hours": 1 if data.get("next_1_hours") else 6 if interval else None,
            "provider": "met",
        })
    if not points:
        raise ValueError("Empty weather forecast")
    return {"updated": int(datetime.fromisoformat(properties["meta"]["updated_at"]).timestamp()), "points": points}


def _parse_hourly(payload):
    stations = {
        source["id"] for source in payload["sources"]
        if source.get("observation_type") == "forecast"
        and isinstance(source.get("distance"), (int, float))
        and source["distance"] <= MAX_STATION_DISTANCE
    }
    records = {}
    for entry in payload["weather"]:
        temperature = entry.get("temperature")
        if entry.get("source_id") not in stations or not isinstance(temperature, (int, float)) or not isfinite(temperature):
            continue
        stamp = datetime.fromisoformat(entry["timestamp"])
        if stamp.tzinfo is not None:
            records[int(stamp.timestamp())] = entry

    points = {}
    for ts, entry in records.items():
        following = records.get(ts + HOUR, {})
        if following.get("source_id") != entry["source_id"]:
            following = {}
        # Bright Sky stamps precipitation at the end of the accumulation hour.
        precipitation = following.get("precipitation")
        symbol = BRIGHT_SKY_SYMBOLS.get(entry.get("icon"))
        if following.get("condition") in {"rain", "sleet", "snow", "hail", "thunderstorm"}:
            symbol = BRIGHT_SKY_SYMBOLS[following["condition"]]
        speed, gust = entry.get("wind_speed"), entry.get("wind_gust_speed")
        points[ts] = {
            "time": ts, "temperature": entry["temperature"],
            "wind": speed / 3.6 if speed is not None else None,
            "gust": gust / 3.6 if gust is not None else None,
            "direction": entry.get("wind_direction"),
            "humidity": _humidity(entry),
            "pressure": entry.get("pressure_msl"),
            "clouds": entry.get("cloud_cover"),
            "symbol": symbol,
            "precipitation": precipitation,
            "hours": 1,
            "provider": "dwd",
        }
    return points


def _tiles(run, end):
    """True when consecutive points cover the time up to `end` without a gap."""
    for i, point in enumerate(run):
        following = run[i + 1]["time"] if i + 1 < len(run) else end
        if point["time"] + HOUR * (point["hours"] or 1) != following:
            return False
    return True


def _merge(primary, secondary):
    """Finer points of the second provider replace the coarse intervals of the first,
    and its points continue the forecast after the first one ends."""
    original = primary["points"]
    extra = sorted(secondary["points"], key=lambda point: point["time"])
    times = [point["time"] for point in extra]
    points = []
    for i, point in enumerate(original):
        start = point["time"]
        if point["hours"] != 1:
            end = original[i + 1]["time"] if i + 1 < len(original) else start + HOUR * (point["hours"] or 1)
            run = extra[bisect_left(times, start):bisect_left(times, end)]
            # Replace a complete interval so gaps keep the first provider's forecast.
            if (0 < end - start <= 6 * HOUR and run and run[0]["time"] == start and _tiles(run, end)
                    and all((entry["hours"] or 1) < (point["hours"] or 6) for entry in run)):
                points.extend(run)
                continue
        points.append(point)
    last = points[-1]
    end = last["time"] + HOUR * (last["hours"] or 1)
    index = bisect_left(times, end)
    if index and extra[index - 1]["time"] + HOUR * (extra[index - 1]["hours"] or 1) > end:
        # A coarse interval already running at the join: keep the part after it.
        covering = extra[index - 1]
        left = (covering["time"] + HOUR * (covering["hours"] or 1) - end) // HOUR
        points.append({**covering, "time": end, "hours": left})
        end += HOUR * left
    while index < len(extra) and extra[index]["time"] == end:
        points.append(extra[index])
        end += HOUR * (extra[index]["hours"] or 1)
        index += 1
    return {**primary, "points": points}


class _Unavailable(Exception):
    def __init__(self, lifetime=120, pause=False):
        self.lifetime, self.pause = lifetime, pause


def _retry_after(response, limit):
    retry = response.headers.get("retry-after", "")
    return min(int(retry), limit) if retry.isdecimal() else 120


def _humidity(entry):
    """Bright Sky often leaves relative humidity empty for MOSMIX forecasts but gives the dew point, so derive it (Magnus formula)."""
    value = entry.get("relative_humidity")
    if value is not None:
        return value
    temperature, dew = entry.get("temperature"), entry.get("dew_point")
    if temperature is None or dew is None:
        return None
    ratio = exp(17.62 * dew / (243.12 + dew) - 17.62 * temperature / (243.12 + temperature))
    return round(min(100.0, max(1.0, ratio * 100)), 1)


async def _fetch_dwd(key):
    start = int(time.time()) // HOUR * HOUR
    async with httpx.AsyncClient(timeout=6) as client:
        response = await client.get(BRIGHT_SKY_URL, headers={"User-Agent": WEATHER_USER_AGENT}, params={
            "lat": key[0], "lon": key[1],
            "date": datetime.fromtimestamp(start, timezone.utc).isoformat(),
            "last_date": (datetime.now(timezone.utc) + timedelta(days=10, hours=1)).isoformat(),
            "max_dist": MAX_STATION_DISTANCE, "tz": "UTC", "units": "dwd",
        })
    if response.status_code == 429:
        raise _Unavailable(_retry_after(response, 3600), pause=True)
    if response.status_code == 404:
        raise _Unavailable(1800)
    response.raise_for_status()
    points = _parse_hourly(response.json())
    if not points:
        raise _Unavailable(1800)
    return {"updated": int(time.time()), "points": [points[ts] for ts in sorted(points)]}


def _duration_hours(text):
    match = re.fullmatch(r"P(?:(\d+)D)?(?:T(?:(\d+)H)?)?", text)
    if not match:
        raise ValueError(text)
    return int(match[1] or 0) * 24 + int(match[2] or 0)


def _grid_series(parameter, spread=False):
    """Per-hour values of one NWS gridpoint parameter; `spread` divides amounts over their interval."""
    hours = {}
    for entry in parameter.get("values", []):
        value = entry["value"]
        if not isinstance(value, (int, float)):
            continue
        start, duration = entry["validTime"].split("/")
        first = int(datetime.fromisoformat(start).timestamp())
        length = _duration_hours(duration)
        for h in range(length):
            hours[first + h * HOUR] = value / length if spread else value
    return hours


def _nws_symbol(icon):
    match = re.search(r"/icons/\w+/(?:day|night)/([^?]*)", icon or "")
    if not match:
        return None
    tokens = [part.split(",")[0] for part in match[1].split("/")]
    has = lambda *names: any(token.startswith(names) for token in tokens)
    if has("tsra", "tornado", "hurricane", "tropical_storm"):
        return "rainandthunder"
    if has("fzra", "sleet", "rain_sleet", "snow_sleet", "rain_fzra", "snow_fzra", "rain_snow"):
        return "sleet"
    if has("snow", "blizzard"):
        return "snow"
    if has("rain"):
        return "rain"
    if has("fog", "dust", "smoke", "haze"):
        return "fog"
    sky = tokens[0].removeprefix("wind_")
    return {"skc": "clearsky", "hot": "clearsky", "cold": "clearsky", "few": "fair", "sct": "partlycloudy"}.get(sky, "cloudy")


async def _fetch_nws(key):
    headers = {"User-Agent": WEATHER_USER_AGENT, "Accept": "application/geo+json"}
    async with httpx.AsyncClient(timeout=8, headers=headers) as client:
        grid = _nws_grids.get(key)
        if not grid:
            response = await client.get(f"{NWS_URL}/points/{key[0]:.4f},{key[1]:.4f}")
            if response.status_code == 404:
                raise _Unavailable(3600)
            response.raise_for_status()
            properties = response.json()["properties"]
            grid = (properties["gridId"], properties["gridX"], properties["gridY"])
            _nws_grids[key] = grid
            while len(_nws_grids) > 512:
                _nws_grids.popitem(last=False)
        base = f"{NWS_URL}/gridpoints/{grid[0]}/{grid[1]},{grid[2]}"
        hourly, raw = await asyncio.gather(client.get(f"{base}/forecast/hourly", params={"units": "si"}), client.get(base))
    for response in (hourly, raw):
        if response.status_code == 429:
            raise _Unavailable(_retry_after(response, 600), pause=True)
        response.raise_for_status()
    grid_data = raw.json()["properties"]
    series = {name: _grid_series(grid_data.get(name, {}), spread=name == "quantitativePrecipitation")
              for name in ("temperature", "apparentTemperature", "relativeHumidity", "skyCover", "windSpeed",
                           "windDirection", "windGust", "quantitativePrecipitation")}
    periods = hourly.json()["properties"]["periods"]
    points = []
    for period in periods:
        ts = int(datetime.fromisoformat(period["startTime"]).timestamp())
        speed, gust = series["windSpeed"].get(ts), series["windGust"].get(ts)
        points.append({
            "time": ts,
            "temperature": series["temperature"].get(ts, period["temperature"]),
            "feels": series["apparentTemperature"].get(ts),
            "wind": speed / 3.6 if speed is not None else None,
            "direction": series["windDirection"].get(ts),
            "gust": gust / 3.6 if gust is not None else None,
            "humidity": series["relativeHumidity"].get(ts, (period.get("relativeHumidity") or {}).get("value")),
            "pressure": None,
            "clouds": series["skyCover"].get(ts),
            "symbol": _nws_symbol(period.get("icon")),
            "precipitation": series["quantitativePrecipitation"].get(ts),
            "hours": 1,
            "provider": "nws",
        })
    if not points:
        raise _Unavailable(1800)
    updated = raw.json()["properties"].get("updateTime") or periods[0].get("startTime")
    return {"updated": int(datetime.fromisoformat(updated).timestamp()), "points": points}


async def _fetch_smhi(key):
    async with httpx.AsyncClient(timeout=8) as client:
        response = await client.get(SMHI_URL.format(lat=f"{key[0]:.4f}", lon=f"{key[1]:.4f}"),
                                    headers={"User-Agent": WEATHER_USER_AGENT})
    if response.status_code in (400, 404):
        raise _Unavailable(3600)
    response.raise_for_status()
    payload = response.json()
    series = payload["timeSeries"]
    stamps = [int(datetime.fromisoformat(item["time"]).timestamp()) for item in series]
    points = []
    for i, item in enumerate(series):
        data = item["data"]
        following = series[i + 1] if i + 1 < len(series) else None
        hours = max(1, min(12, round((stamps[i + 1] - stamps[i]) / HOUR))) if following else 1
        precipitation = None
        if following:
            began = int(datetime.fromisoformat(following["intervalParametersStartTime"]).timestamp())
            if began == stamps[i]:
                precipitation = following["data"].get("precipitation_amount_mean")
        points.append({
            "time": stamps[i], "temperature": data["air_temperature"],
            "feels": None, "wind": data.get("wind_speed"), "direction": data.get("wind_from_direction"),
            "gust": data.get("wind_speed_of_gust"), "humidity": data.get("relative_humidity"),
            "pressure": data.get("air_pressure_at_mean_sea_level"), "clouds": data.get("cloud_area_fraction"),
            "symbol": SMHI_SYMBOLS.get(data.get("symbol_code")), "precipitation": precipitation,
            "hours": hours, "provider": "smhi",
        })
    if not points:
        raise _Unavailable(1800)
    return {"updated": int(datetime.fromisoformat(payload["createdTime"]).timestamp()), "points": points}


FETCHERS = {"dwd": _fetch_dwd, "nws": _fetch_nws, "smhi": _fetch_smhi}


async def _load_provider(pid, key):
    payload, lifetime = None, 1800
    try:
        async with _provider_slots:
            payload = await FETCHERS[pid](key)
    except _Unavailable as exc:
        lifetime = exc.lifetime
        if exc.pause:
            _provider_paused[pid] = max(_provider_paused.get(pid, 0), time.monotonic() + exc.lifetime)
    except (httpx.HTTPError, ValueError, TypeError, KeyError, AttributeError, IndexError) as exc:
        logger.warning("Weather forecast unavailable from %s: %s", pid, exc)
        lifetime = 120
    finally:
        _provider_inflight.pop((pid, key), None)
    _provider_cache[(pid, key)] = (time.monotonic() + lifetime, payload)
    _provider_cache.move_to_end((pid, key))
    while len(_provider_cache) > 512:
        _provider_cache.popitem(last=False)
    return payload


async def _provider(pid, key):
    """A provider's forecast for a place, or None when it has none there."""
    if pid == "met":
        try:
            return await _met(key)
        except HTTPException:
            return None
    cached = _provider_cache.get((pid, key))
    if cached and cached[0] > time.monotonic():
        _provider_cache.move_to_end((pid, key))
        return cached[1]
    if time.monotonic() < _provider_paused.get(pid, 0):
        return None
    if (pid, key) not in _provider_inflight:
        if len(_provider_inflight) >= 16:
            return None
        _provider_inflight[(pid, key)] = asyncio.create_task(_load_provider(pid, key))
    return await asyncio.shield(_provider_inflight[(pid, key)])


def _resolve(primary, secondary, country):
    if primary == "auto":
        primary = "nws" if country in US_COUNTRIES else "met"
    if secondary == "auto":
        secondary = "dwd" if primary == "met" else "met"
    return primary, None if secondary in ("none", primary) else secondary


def _expiry(response):
    try:
        return max(time.time() + 60, parsedate_to_datetime(response.headers["expires"]).timestamp())
    except (KeyError, ValueError, TypeError):
        return time.time() + 600


async def _refresh(key, previous):
    global _next_request, _upstream_paused_until
    try:
        headers = {"User-Agent": WEATHER_USER_AGENT}
        if previous and previous[2]:
            headers["If-Modified-Since"] = previous[2]
        async with _upstream_slots, httpx.AsyncClient(timeout=10) as client:
            async with _upstream_pacing:
                await asyncio.sleep(max(0, _next_request - time.monotonic()))
                if _upstream_paused_until > time.monotonic():
                    raise httpx.RequestError("MET Norway rate limit cooldown")
                _next_request = time.monotonic() + 0.12
            response = await client.get(MET_URL, params={"lat": key[0], "lon": key[1]}, headers=headers)
            if response.status_code == 429:
                retry = response.headers.get("retry-after", "")
                delay = min(int(retry), 600) if retry.isdecimal() else 60
                _upstream_paused_until = max(_upstream_paused_until, time.monotonic() + delay)
        if response.status_code == 304 and previous:
            payload = previous[0]
        else:
            response.raise_for_status()
            if response.status_code == 203:
                logger.warning("MET Norway Locationforecast version is deprecated")
            payload = _parse_forecast(response.json())
        modified = response.headers.get("last-modified") or (previous[2] if previous else None)
        _forecasts[key] = (payload, _expiry(response), modified)
        _forecasts.move_to_end(key)
        while len(_forecasts) > 256:
            _forecasts.popitem(last=False)
        return payload
    except (httpx.HTTPError, ValueError, KeyError, TypeError) as exc:
        logger.warning("Weather forecast unavailable from MET Norway: %s", exc)
        last_expiry = previous[-1] if previous else 0
        if previous and time.time() - last_expiry < 21600:
            _forecasts[key] = (previous[0], time.time() + 120, previous[2], last_expiry)
            return {**previous[0], "stale": True}
        raise HTTPException(502, "forecast_unavailable") from exc
    finally:
        _inflight.pop(key, None)


async def _met(key):
    previous = _forecasts.get(key)
    if previous and previous[1] > time.time():
        _forecasts.move_to_end(key)
        return {**previous[0], "stale": True} if len(previous) == 4 else previous[0]
    if key not in _inflight:
        if len(_inflight) >= 16:
            raise HTTPException(503, "forecast_unavailable")
        _inflight[key] = asyncio.create_task(_refresh(key, previous))
    return await asyncio.shield(_inflight[key])


# Visibility is not given by MET Norway, so it is added from Open-Meteo for every provider that leaves it out.
VISIBILITY_URL = "https://api.open-meteo.com/v1/forecast"
_visibility = OrderedDict()


async def _visibility_series(key):
    cached = _visibility.get(key)
    if cached and cached[0] > time.time():
        return cached[1]
    series = {}
    try:
        async with httpx.AsyncClient(timeout=6) as client:
            response = await client.get(VISIBILITY_URL, params={
                "latitude": key[0], "longitude": key[1], "hourly": "visibility",
                "timezone": "UTC", "timeformat": "unixtime", "forecast_days": 10}, headers={"User-Agent": WEATHER_USER_AGENT})
            response.raise_for_status()
            hourly = response.json()["hourly"]
            series = {int(at): float(value) for at, value in zip(hourly["time"], hourly["visibility"]) if value is not None}
    except (httpx.HTTPError, ValueError, KeyError, TypeError) as exc:
        logger.warning("Weather visibility unavailable: %s", exc)
    _visibility[key] = (time.time() + (3600 if series else 300), series)
    _visibility.move_to_end(key)
    while len(_visibility) > 256:
        _visibility.popitem(last=False)
    return series


async def _add_visibility(result, key):
    series = await _visibility_series(key)
    if not series:
        return result
    points = []
    for point in result["points"]:
        if point.get("visibility") is None:
            value = series.get(point["time"] // 3600 * 3600)
            if value is not None:
                point = {**point, "visibility": value}
        points.append(point)
    return {**result, "points": points}


@router.get("/forecast/{city_id}")
@desktop_router.get("/forecast/{city_id}")
async def forecast(city_id: int, user_id: str = Depends(_profile)):
    return await _forecast_for(city_id, user_id)


async def _forecast_for(city_id: int, user_id: str):
    place = await asyncio.to_thread(_place, city_id)
    if not place:
        raise HTTPException(404, "location_not_found")
    key = (place["lat"], place["lon"])
    choice = await asyncio.to_thread(_provider_choice, user_id)
    first, second = _resolve(*choice, place["country"])
    results = await asyncio.gather(_provider(first, key), _provider(second, key) if second else asyncio.sleep(0))
    primary, secondary = results[0], results[1] if second else None
    if primary is None:
        # The chosen provider has nothing here: use the second one, then MET Norway, which covers the world.
        for fallback in dict.fromkeys(pid for pid in (second, "met") if pid and pid != first):
            primary = secondary if fallback == second and secondary else await _provider(fallback, key)
            if primary is not None:
                second = second if second != fallback else None
                break
        if primary is None:
            raise HTTPException(502, "forecast_unavailable")
    result = _merge(primary, secondary) if secondary and second else primary
    result = await _add_visibility(result, key)
    result = {**result, "providers": list(dict.fromkeys(point.get("provider") for point in result["points"] if point.get("provider")))}
    try:
        await asyncio.to_thread(_remember_place, user_id, city_id, result)
    except Exception:
        logger.warning("Weather could not remember the last place", exc_info=True)
    return result


# ── Keeping the Apps Hub icon current ────────────────────────────
# Opening Apps Hub counts as opening the app for the icon: when the saved forecast
# for a profile's last place is old, app_api.py asks for it to be brought up to date
# here, through the same provider cache every other request uses.
_icon_jobs = {}
_icon_failed = {}


def refresh_last_place(user_id, city_id):
    """Starts (once per profile) a refresh of the profile's last place and returns the task,
    or None while a recent attempt failed. Must be called on the server's event loop."""
    job = _icon_jobs.get(user_id)
    if job and not job.done():
        return job
    if time.monotonic() - _icon_failed.get(user_id, -1e9) < 120:
        return None

    async def run():
        try:
            await _forecast_for(city_id, user_id)
        except Exception:
            _icon_failed[user_id] = time.monotonic()
            logger.info("Weather could not refresh the icon forecast", exc_info=True)
        finally:
            _icon_jobs.pop(user_id, None)

    job = _icon_jobs[user_id] = asyncio.create_task(run())
    return job
