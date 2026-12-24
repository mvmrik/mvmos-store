import json, os, re, secrets, sqlite3, sys
from datetime import datetime, timezone, timedelta
from fastapi import APIRouter, Depends, HTTPException, Header, Request
from fastapi.responses import JSONResponse, FileResponse
from pydantic import BaseModel, Field
from typing import Optional

from backend.app_isolation import release

get_current_session = sys.modules["backend.auth"].get_current_session


def _apphub():
    return sys.modules.get("backend.apphub")


def _gate_public(request: Request):
    """Game Hub's public surface respects the Apps Hub 'Public Access' toggle.
    When the app is public, anyone may reach these routes. When it is set to
    Private, they are reachable only locally — i.e. from an authenticated mvmOS
    desktop session (the `session` cookie). Public web requests get 403.
    Note: most routes still require a valid X-GH-Token on top of this gate."""
    hub = _apphub()
    if hub and hub.is_app_public("gamehub"):
        return
    token = request.cookies.get("session")
    if token:
        try:
            auth = sys.modules["backend.auth"]
            with auth.get_conn() as conn:
                if conn.execute("SELECT 1 FROM sessions WHERE token=?", (token,)).fetchone():
                    return
        except Exception:
            pass
    raise HTTPException(403, detail="Game Hub is private")

_admin = APIRouter(prefix="/api/gamehub",     tags=["gamehub"])
_pub   = APIRouter(prefix="/api/pub/gamehub", tags=["gamehub-pub"])

# Combined router exposed to the loader
router = APIRouter()

DB_PATH = os.path.join(os.path.dirname(__file__), "..", "..", "apps", "gamehub", "data.db")
APP_DIR = os.path.join(os.path.dirname(__file__), "..", "..", "..", "apps", "gamehub")
TOKEN_DAYS = 30
AVATAR_COLORS = ['#89b4fa','#a6e3a1','#f38ba8','#fab387','#f9e2af','#cba6f7','#94e2d5','#f5c2e7','#74c7ec','#eba0ac']

def _db():
    os.makedirs(os.path.dirname(DB_PATH), exist_ok=True)
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL")
    conn.execute("PRAGMA busy_timeout=5000")
    conn.execute("PRAGMA foreign_keys=ON")
    conn.executescript("""
        CREATE TABLE IF NOT EXISTS players (
            id            TEXT PRIMARY KEY,
            username      TEXT UNIQUE NOT NULL,
            display_name  TEXT NOT NULL,
            avatar_color  TEXT NOT NULL DEFAULT '#89b4fa',
            password_hash TEXT,
            created_at    TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS gh_tokens (
            token      TEXT PRIMARY KEY,
            player_id  TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
            created_at TEXT NOT NULL,
            expires_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS game_sessions (
            id               INTEGER PRIMARY KEY AUTOINCREMENT,
            game_id          TEXT NOT NULL,
            mode             TEXT NOT NULL DEFAULT 'multiplayer',
            played_at        TEXT NOT NULL,
            duration_seconds INTEGER,
            metadata         TEXT NOT NULL DEFAULT '{}'
        );
        CREATE TABLE IF NOT EXISTS session_players (
            id         INTEGER PRIMARY KEY AUTOINCREMENT,
            session_id INTEGER NOT NULL REFERENCES game_sessions(id) ON DELETE CASCADE,
            player_id  TEXT REFERENCES players(id) ON DELETE SET NULL,
            guest_name TEXT,
            score      REAL,
            rank       INTEGER,
            is_winner  INTEGER NOT NULL DEFAULT 0
        );
        CREATE TABLE IF NOT EXISTS hub_settings (
            key   TEXT PRIMARY KEY,
            value TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS invites (
            id         INTEGER PRIMARY KEY AUTOINCREMENT,
            from_id    TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
            to_id      TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
            game_id    TEXT NOT NULL,
            room_url   TEXT NOT NULL,
            created_at TEXT NOT NULL,
            expires_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS player_favourites (
            player_id    TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
            favourite_id TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
            created_at   TEXT NOT NULL,
            PRIMARY KEY (player_id, favourite_id)
        );
        CREATE TABLE IF NOT EXISTS session_metrics (
            session_id INTEGER NOT NULL REFERENCES game_sessions(id) ON DELETE CASCADE,
            player_id  TEXT,
            key        TEXT NOT NULL,
            value      REAL NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_sm_session ON session_metrics(session_id);
        CREATE INDEX IF NOT EXISTS idx_sp_player  ON session_players(player_id);
        CREATE INDEX IF NOT EXISTS idx_sp_session ON session_players(session_id);
        CREATE INDEX IF NOT EXISTS idx_gs_game    ON game_sessions(game_id, played_at);
        CREATE INDEX IF NOT EXISTS idx_tok_player ON gh_tokens(player_id);
        CREATE INDEX IF NOT EXISTS idx_inv_to     ON invites(to_id, expires_at);
    """)
    conn.execute("INSERT OR IGNORE INTO hub_settings(key,value) VALUES('allow_registrations','true')")
    conn.commit()
    # migrations
    pcols = {r[1] for r in conn.execute("PRAGMA table_info(players)").fetchall()}
    if "password_hash" not in pcols:
        conn.execute("ALTER TABLE players ADD COLUMN password_hash TEXT")
    if "avatar_data" not in pcols:
        conn.execute("ALTER TABLE players ADD COLUMN avatar_data TEXT")
    if "avatar_svg" not in pcols:
        conn.execute("ALTER TABLE players ADD COLUMN avatar_svg TEXT")
    gcols = {r[1] for r in conn.execute("PRAGMA table_info(game_sessions)").fetchall()}
    if "mode" not in gcols:
        conn.execute("ALTER TABLE game_sessions ADD COLUMN mode TEXT NOT NULL DEFAULT 'multiplayer'")
    conn.commit()
    return conn

# NOTE: Game Hub used to hold its own copy of the profiles and, on every
# import, push that copy back into Apps Hub (the old _migrate_*_to_apphub
# calls). That resurrected profiles deleted in Apps Hub on each backend
# restart. Apps Hub is now the single source of truth; Game Hub never writes
# the user list back, so those one-time migrations have been removed.

# ── Token / identity helpers ──────────────────────────────────
# Profiles are managed only in Apps Hub. Game Hub keeps the local `players`
# row purely as a game-history join cache, refreshed from Apps Hub on use.

def _resolve_token(x_gh_token: Optional[str]) -> Optional[dict]:
    hub = _apphub()
    if not hub or not x_gh_token:
        return None
    u = hub.get_pub_session(x_gh_token)
    if not u:
        return None
    # Apps Hub owns the current profile. Keep this local row only as the
    # relational/game-history cache, and refresh it on every authenticated use.
    with _db() as conn:
        # username is UNIQUE but isn't the conflict target below (id is), so a
        # rename in Apps Hub — or a stale cache row left behind by an id that
        # no longer resolves — can collide on username against a *different*
        # local id. Clear that stale row first so the upsert never 500s here
        # and strands the whole page in a login/redirect loop.
        conn.execute(
            "DELETE FROM players WHERE username=? AND id<>?",
            (u["username"], u["id"]))
        conn.execute(
            "INSERT INTO players(id,username,display_name,avatar_color,avatar_data,avatar_svg,created_at) VALUES(?,?,?,?,?,?,?) "
            "ON CONFLICT(id) DO UPDATE SET username=excluded.username,display_name=excluded.display_name,avatar_color=excluded.avatar_color,avatar_data=excluded.avatar_data,avatar_svg=excluded.avatar_svg",
            (u["id"], u["username"], u["display_name"], u.get("avatar_color","#89b4fa"),
             u.get("avatar_data"), u.get("avatar_svg"), u.get("created_at", "")))
        conn.commit()
    return u

def _issue_token(player_id: str) -> str:
    hub = _apphub()
    if hub:
        return hub.issue_pub_token(player_id)
    # fallback: issue local gh_token (should not happen normally)
    token = secrets.token_urlsafe(32)
    now   = datetime.now(timezone.utc)
    exp   = (now + timedelta(days=TOKEN_DAYS)).isoformat()
    with _db() as conn:
        conn.execute("INSERT INTO gh_tokens(token,player_id,created_at,expires_at) VALUES(?,?,?,?)",
                     (token, player_id, now.isoformat(), exp))
        conn.commit()
    return token

# ── Public auth endpoints ─────────────────────────────────────
# Game Hub has no login of its own. Identity comes entirely from Apps Hub:
# the frontend logs in through the central Apps Hub page and the resulting
# token is validated here via _resolve_token() / hub.get_pub_session().
# There are deliberately no /register or /login endpoints.

@_pub.post("/logout")
async def logout(x_gh_token: Optional[str] = Header(default=None)):
    if x_gh_token:
        hub = _apphub()
        if hub:
            hub.revoke_token(x_gh_token)
        else:
            with _db() as conn:
                conn.execute("DELETE FROM gh_tokens WHERE token=?", (x_gh_token,))
                conn.commit()
    return JSONResponse({"ok": True})

@_pub.get("/voice/names/{slug}.ogg")
async def voice_name(slug: str):
    """The spoken surname of the name catalogue, by the slug of its Latin spelling (see tools/make-name-voice.py).
    Any game can ask for it; a surname that is not in the catalogue has no clip."""
    if not re.fullmatch(r"[a-z0-9-]{1,60}", slug):
        raise HTTPException(404)
    root = os.path.join(APP_DIR, "public", "voice", "names")
    path = os.path.join(root, slug + ".ogg")
    if not os.path.isfile(path):
        raise HTTPException(404)
    return FileResponse(path, media_type="audio/ogg", headers={"Cache-Control": "public, max-age=86400"})

@_pub.get("/me")
async def me(x_gh_token: Optional[str] = Header(default=None)):
    p = _resolve_token(x_gh_token)
    if not p:
        raise HTTPException(401)
    return JSONResponse({"id": p["id"], "username": p["username"],
                         "display_name": p["display_name"], "avatar_color": p["avatar_color"],
                         "avatar_data": p["avatar_data"], "avatar_svg": p["avatar_svg"]})

@_pub.get("/favourites")
async def get_favourites(x_gh_token: Optional[str] = Header(default=None)):
    # Favourites are now stored centrally in Apps Hub, shared with Chat and
    # any other app — this route just proxies so Game Hub's own UI is unchanged.
    p = _resolve_token(x_gh_token)
    if not p:
        raise HTTPException(401)
    hub = _apphub()
    if not hub:
        return JSONResponse([])
    return JSONResponse(hub.get_favourites(p["id"]))

@_pub.get("/players")
async def players_public():
    with _db() as conn:
        rows = conn.execute("SELECT id,username,display_name,avatar_color,avatar_data,avatar_svg FROM players ORDER BY display_name").fetchall()
    cached = {r["id"]: dict(r) for r in rows}
    hub = _apphub()
    if hub:
        # Current profile visuals always come from Apps Hub, not this cache.
        for profile in hub.get_users_by_ids(list(cached)):
            cached[profile["id"]].update(profile)
    return JSONResponse(sorted(cached.values(), key=lambda p: p["display_name"].lower()))

@_pub.get("/stats")
async def stats_public():
    return await _build_stats()

# ── Public session recording ──────────────────────────────────

class SessionPlayer(BaseModel):
    player_id:  Optional[str] = None
    guest_name: Optional[str] = None
    score:      Optional[float] = None
    rank:       Optional[int] = None
    is_winner:  bool = False
    stats:      dict = {}

class SessionBody(BaseModel):
    game_id:          str
    mode:             str = 'multiplayer'
    players:          list[SessionPlayer]
    duration_seconds: Optional[int] = None
    metadata:         dict = {}
    stats:            dict = {}

@_pub.post("/session")
async def record_session(body: SessionBody):
    now = datetime.now(timezone.utc).isoformat()
    with _db() as conn:
        cur = conn.execute(
            "INSERT INTO game_sessions(game_id,mode,played_at,duration_seconds,metadata) VALUES(?,?,?,?,?)",
            (body.game_id, body.mode, now, body.duration_seconds, json.dumps(body.metadata))
        )
        sid = cur.lastrowid
        for p in body.players:
            if not p.player_id and not p.guest_name:
                continue
            conn.execute(
                "INSERT INTO session_players(session_id,player_id,guest_name,score,rank,is_winner) VALUES(?,?,?,?,?,?)",
                (sid, p.player_id or None, p.guest_name or None, p.score, p.rank, 1 if p.is_winner else 0)
            )
            if p.player_id:
                _stats.write_metrics(conn, sid, p.player_id, p.stats)
        _stats.write_metrics(conn, sid, None, body.stats)
        conn.commit()
    return JSONResponse({"ok": True, "session_id": sid})

# ── Admin read-only views (mvmOS session required) ──────────
# Profiles are created/edited/deleted only in Apps Hub; Game Hub just displays.

@_admin.get("/players")
async def list_players(session=Depends(get_current_session)):
    with _db() as conn:
        rows = conn.execute("SELECT id,username,display_name,avatar_color,avatar_data,avatar_svg,created_at FROM players ORDER BY display_name").fetchall()
    return JSONResponse([dict(r) for r in rows])

@_admin.get("/stats")
async def get_stats(session=Depends(get_current_session)):
    return await _build_stats()

# ── Stats builder ─────────────────────────────────────────────

def _plugin_meta():
    # Fetch plugin metadata (name, icon) from main DB
    import sqlite3 as _sqlite3
    _main_db = os.path.join(os.path.dirname(__file__), "..", "..", "..", "data.db")
    meta = {}
    try:
        _pc = _sqlite3.connect(_main_db)
        _pc.row_factory = _sqlite3.Row
        for r in _pc.execute("SELECT id,name,icon FROM plugins").fetchall():
            meta[r["id"]] = {"name": r["name"], "icon": r["icon"], "icon_image": None}
        _pc.close()
        # A game's own picture icon, when its manifest declares one.
        from backend.assets import icon_image as _icon_image
        _apps = os.path.join(os.path.dirname(__file__), "..", "..", "..", "apps")
        for gid in meta:
            try:
                with open(os.path.join(_apps, gid, "manifest.json")) as f:
                    meta[gid]["icon_image"] = _icon_image(gid, json.load(f))
            except Exception:
                pass
    except Exception:
        pass
    return meta


async def _build_stats():
    _plugin_meta_ = _plugin_meta()

    with _db() as conn:
        games   = [r["game_id"] for r in conn.execute("SELECT DISTINCT game_id FROM game_sessions ORDER BY game_id").fetchall()]
        players = {r["id"]: dict(r) for r in conn.execute("SELECT id,username,display_name,avatar_color,avatar_data,avatar_svg FROM players").fetchall()}

        leaderboard = {}
        for game_id in games:
            rows = conn.execute("""
                SELECT sp.player_id, p.display_name, p.avatar_color,
                       COUNT(*) as played, SUM(sp.is_winner) as wins,
                       MAX(sp.score) as best_score, AVG(sp.score) as avg_score
                FROM session_players sp JOIN players p ON sp.player_id=p.id
                WHERE sp.player_id IS NOT NULL
                  AND sp.session_id IN (SELECT id FROM game_sessions WHERE game_id=? AND mode='multiplayer')
                GROUP BY sp.player_id ORDER BY wins DESC, avg_score DESC
            """, (game_id,)).fetchall()
            leaderboard[game_id] = [dict(r) for r in rows]

        recent = conn.execute("""
            SELECT id,game_id,mode,played_at,duration_seconds,metadata FROM game_sessions
            ORDER BY played_at DESC LIMIT 50
        """).fetchall()
        recent_out = []
        for gs in recent:
            sp = conn.execute("""
                SELECT sp.player_id,sp.guest_name,sp.score,sp.is_winner,p.display_name,p.avatar_color
                FROM session_players sp LEFT JOIN players p ON sp.player_id=p.id
                WHERE sp.session_id=? ORDER BY sp.rank,sp.score DESC
            """, (gs["id"],)).fetchall()
            recent_out.append({**dict(gs), "players": [dict(p) for p in sp]})

        h2h_rows = conn.execute("""
            SELECT a.player_id as p1, b.player_id as p2,
                   SUM(CASE WHEN a.is_winner=1 THEN 1 ELSE 0 END) as p1_wins,
                   SUM(CASE WHEN b.is_winner=1 THEN 1 ELSE 0 END) as p2_wins,
                   COUNT(*) as total
            FROM session_players a
            JOIN session_players b ON a.session_id=b.session_id AND a.player_id < b.player_id
            WHERE a.player_id IS NOT NULL AND b.player_id IS NOT NULL
            GROUP BY a.player_id, b.player_id
        """).fetchall()

    # App Hub is authoritative for all current profile visuals. The Game Hub
    # rows above exist only for game/session foreign-key relationships.
    hub = _apphub()
    if hub:
        profiles = {p["id"]: p for p in hub.get_users_by_ids(list(players))}
        for player_id, player in players.items():
            if player_id in profiles:
                player.update(profiles[player_id])
        for entries in leaderboard.values():
            for entry in entries:
                if entry["player_id"] in profiles:
                    entry.update(profiles[entry["player_id"]])
        for session in recent_out:
            for player in session["players"]:
                if player.get("player_id") in profiles:
                    player.update(profiles[player["player_id"]])

    return JSONResponse({
        "games": games,
        "game_meta": _plugin_meta_,
        "leaderboard": leaderboard,
        "recent": recent_out,
        "head2head": [dict(r) for r in h2h_rows],
        "players": list(players.values()),
    })


# ── Statistics (declared by each game, computed generically) ─────────────────
# stats.py reads what a game says it measures from that game's manifest and
# turns it into boards, ratings and charts. This file never names a game.

import importlib.util as _ilu0
_sspec = _ilu0.spec_from_file_location("gamehub_stats", os.path.join(os.path.dirname(__file__), "stats.py"))
_stats = _ilu0.module_from_spec(_sspec)
sys.modules["gamehub_stats"] = _stats
_sspec.loader.exec_module(_stats)


def _viewer_id(x_gh_token):
    """The signed-in player, or None - these pages also work for a visitor
    who only wants to look."""
    hub = _apphub()
    if not hub or not x_gh_token:
        return None
    u = hub.get_pub_session(x_gh_token)
    return u["id"] if u else None


def _with_profiles(rows):
    """Names and avatars, always taken from Apps Hub where it is available."""
    ids = list({r["player_id"] for r in rows})
    if not ids:
        return
    with _db() as conn:
        marks = ",".join("?" for _ in ids)
        local = {r["id"]: dict(r) for r in conn.execute(
            f"SELECT id,username,display_name,avatar_color,avatar_data,avatar_svg FROM players WHERE id IN ({marks})", ids)}
    hub = _apphub()
    if hub:
        for prof in hub.get_users_by_ids(ids):
            local.setdefault(prof["id"], {}).update(prof)
    for r in rows:
        p = local.get(r["player_id"], {})
        r["display_name"] = p.get("display_name") or p.get("username") or "?"
        r["username"] = p.get("username")
        r["avatar_color"] = p.get("avatar_color")
        r["avatar_data"] = p.get("avatar_data")
        r["avatar_svg"] = p.get("avatar_svg")


@_pub.get("/stage-records/{game_id}")
async def stage_records(game_id: str, stage: str,
                        x_gh_token: Optional[str] = Header(default=None)):
    # Only the server game engine writes records. The token selects one's own best.
    if not stage or len(stage) > 100:
        raise HTTPException(status_code=400, detail="Invalid stage")
    with _db() as conn:
        data = _stats.stage_records(conn, game_id, stage, _viewer_id(x_gh_token))
    return JSONResponse(data, headers={"Cache-Control": "private, no-store"})


@_pub.get("/insights/{game_id}")
async def game_insights(game_id: str, mode: str = "all", period: str = "all",
                        x_gh_token: Optional[str] = Header(default=None)):
    me_id = _viewer_id(x_gh_token)
    with _db() as conn:
        data = _stats.game_insights(conn, game_id, mode, period, me_id)
    rows = list(data["players"])
    for rec in data["records"].values():
        rows += rec
    for v in (data["me"] or {}).get("versus", []):
        rows.append(v)
    _with_profiles(rows)
    return JSONResponse(data)


@_pub.get("/overall")
async def overall_ranking(period: str = "all", x_gh_token: Optional[str] = Header(default=None)):
    me_id = _viewer_id(x_gh_token)
    meta = _plugin_meta()
    with _db() as conn:
        games = [r[0] for r in conn.execute("SELECT DISTINCT game_id FROM game_sessions ORDER BY game_id")]
        data = _stats.overall(conn, period, games, me_id)
    _with_profiles(data["players"])
    data["game_meta"] = {g: meta.get(g, {"name": g, "icon": "🎮"}) for g in games}
    data["me_id"] = me_id
    return JSONResponse(data)


# ── Player summary (profile pages) ───────────────────────────────────────────
# Totals are counted from the whole history. Only multiplayer sessions have
# winners worth counting - a solo run has nobody to beat - so wins and win
# rate are multiplayer figures and are labelled as such.

@_pub.get("/summary/{player_id}")
async def player_summary(player_id: str, game: str = "", x_gh_token: Optional[str] = Header(default=None)):
    viewer = _viewer_id(x_gh_token)
    with _db() as conn:
        per_game = {}
        for r in conn.execute("""
            SELECT s.game_id, s.mode, COUNT(*) AS n,
                   SUM(CASE WHEN s.mode='multiplayer' THEN sp.is_winner ELSE 0 END) AS wins,
                   COALESCE(SUM(s.duration_seconds),0) AS secs, MAX(s.played_at) AS last
            FROM session_players sp JOIN game_sessions s ON s.id=sp.session_id
            WHERE sp.player_id=? GROUP BY s.game_id, s.mode""", (player_id,)):
            g = per_game.setdefault(r["game_id"], {"game_id": r["game_id"], "solo": 0, "multi": 0, "wins": 0, "seconds": 0, "last": None})
            g["solo" if r["mode"] == "singleplayer" else "multi"] += r["n"]
            g["wins"] += r["wins"] or 0
            g["seconds"] += r["secs"] or 0
            g["last"] = max(g["last"] or "", r["last"] or "") or None
        games = sorted(per_game.values(), key=lambda g: -(g["solo"] + g["multi"]))
        for g in games:
            g["win_rate"] = round(100.0 * g["wins"] / g["multi"], 1) if g["multi"] else None
        solo = sum(g["solo"] for g in games)
        multi = sum(g["multi"] for g in games)
        wins = sum(g["wins"] for g in games)

    return JSONResponse({
        "player_id": player_id, "played": solo + multi, "solo": solo, "multi": multi, "wins": wins,
        "win_rate": round(100.0 * wins / multi, 1) if multi else None,
        "seconds": sum(g["seconds"] for g in games), "games": games,
    })


@_pub.get("/history/{player_id}")
async def player_history(player_id: str, game: str = "", shared: int = 0,
                         x_gh_token: Optional[str] = Header(default=None)):
    """A player's recent games, newest first. Loaded only when somebody asks for
    it - `shared` keeps just the ones the viewer was in as well."""
    viewer = _viewer_id(x_gh_token)
    if shared and not viewer:
        raise HTTPException(401)
    where, args = "sp.player_id=?", [player_id]
    if game:
        where += " AND s.game_id=?"
        args.append(game)
    if shared:
        where += " AND EXISTS(SELECT 1 FROM session_players v WHERE v.session_id=s.id AND v.player_id=?)"
        args.append(viewer)
    with _db() as conn:
        rows = conn.execute(f"""
            SELECT s.id,s.game_id,s.mode,s.played_at,s.duration_seconds,s.metadata
            FROM game_sessions s JOIN session_players sp ON sp.session_id=s.id
            WHERE {where} ORDER BY s.played_at DESC LIMIT 40""", args).fetchall()
        recent = []
        for gs in rows:
            plist = conn.execute("""
                SELECT sp.player_id,sp.guest_name,sp.score,sp.is_winner,p.display_name,p.avatar_color
                FROM session_players sp LEFT JOIN players p ON sp.player_id=p.id
                WHERE sp.session_id=? ORDER BY sp.rank,sp.score DESC""", (gs["id"],)).fetchall()
            recent.append({**dict(gs), "players": [dict(x) for x in plist]})
    _with_profiles([x for s in recent for x in s["players"] if x.get("player_id")])
    return JSONResponse(recent)


@_pub.get("/versus/{other_id}")
async def versus(other_id: str, game: str = "", x_gh_token: Optional[str] = Header(default=None)):
    me_id = _viewer_id(x_gh_token)
    if not me_id:
        raise HTTPException(401)
    with _db() as conn:
        data = _stats.versus(conn, me_id, other_id, game)
    return JSONResponse(data)

# ── Hub settings ─────────────────────────────────────────────

def _get_hub_settings(conn) -> dict:
    rows = conn.execute("SELECT key,value FROM hub_settings").fetchall()
    s = {r["key"]: r["value"] for r in rows}
    return {
        "public":               s.get("public", "true") == "true",
        "allow_registrations":  s.get("allow_registrations", "true") == "true",
    }

@_pub.get("/config")
async def hub_config():
    with _db() as conn:
        return JSONResponse(_get_hub_settings(conn))

class HubSettingsBody(BaseModel):
    allow_registrations: bool

@_admin.get("/settings")
async def get_hub_settings_admin(session=Depends(get_current_session)):
    with _db() as conn:
        return JSONResponse(_get_hub_settings(conn))

@_admin.put("/settings")
async def update_hub_settings(body: HubSettingsBody, session=Depends(get_current_session)):
    with _db() as conn:
        conn.execute("INSERT OR REPLACE INTO hub_settings(key,value) VALUES('allow_registrations',?)",
                     ("true" if body.allow_registrations else "false",))
        conn.commit()
    return JSONResponse({"ok": True})

# ── Invites ───────────────────────────────────────────────────

class InviteBody(BaseModel):
    to_ids:   list[str] = Field(max_length=100)
    game_id:  str
    room_url: str


def _invite_room(url: str):
    match = re.fullmatch(r"/api/pub/gamehub/mp/play/([a-z0-9]{10})", url)
    if not match or not globals().get("_mp"):
        return None
    _mp._cleanup()
    room = _mp._rooms.get(match[1])
    return room if room and room["status"] == "lobby" else None


def _finish_invite_cards(ids, state):
    cards = sys.modules.get("backend.community_cards")
    if cards and ids:
        cards.finish("gamehub", (str(ident) for ident in ids), state)


def _remove_invites(where, args, state):
    with _db() as conn:
        rows = conn.execute(f"DELETE FROM invites WHERE {where} RETURNING id", args).fetchall()
    _finish_invite_cards([row["id"] for row in rows], state)


def _community_available(user_id, keys):
    # Game Hub predates app isolation and keeps its database beside backend.py.
    with release(), sqlite3.connect(DB_PATH) as conn:
        rows = conn.execute("""
            SELECT id, room_url FROM invites WHERE to_id=? AND expires_at>?
        """, (user_id, datetime.now(timezone.utc).isoformat())).fetchall()
    wanted = set(keys)
    rows = [(str(ident), url) for ident, url in rows if str(ident) in wanted]
    room_urls = {url for _, url in rows}
    available = {url for url in room_urls if _invite_room(url)}
    return {ident for ident, url in rows if url in available}


def _community_action(user_id, key, action, values, operation_id):
    with release(), _db() as conn:
        row = conn.execute("""
            SELECT room_url FROM invites WHERE id=? AND to_id=? AND expires_at>?
        """, (key, user_id, datetime.now(timezone.utc).isoformat())).fetchone()
        if action == "decline":
            # Replaying a successful decline after an interrupted response is safe.
            conn.execute("DELETE FROM invites WHERE id=? AND to_id=?", (key, user_id))
            return {"state": "declined"}
    if action == "open" and row and _invite_room(row["room_url"]):
        return {"state": "pending", "url": row["room_url"]}
    return {"state": "cancelled"}


@_pub.post("/invite")
async def send_invite(body: InviteBody, x_gh_token: Optional[str] = Header(default=None)):
    p = _resolve_token(x_gh_token)
    if not p:
        raise HTTPException(401)
    room = _invite_room(body.room_url)
    if not room or room["host_id"] != p["id"] or room["game_id"] != body.game_id:
        raise HTTPException(409)
    now = datetime.now(timezone.utc)
    expires = now + timedelta(hours=2)
    exp = expires.isoformat()
    now_s = now.isoformat()
    targets = [uid for uid in dict.fromkeys(body.to_ids) if uid != p["id"] and uid not in room["players"]]
    recipients = _apphub().get_users_by_ids(targets)
    old_ids, invites = [], []
    with _db() as conn:
        # delete old pending invites from this sender only for the specific recipients being (re-)invited
        for recipient in recipients:
            to_id = recipient["id"]
            conn.execute(
                "DELETE FROM players WHERE username=? AND id<>?",
                (recipient["username"], to_id))
            conn.execute(
                "INSERT INTO players(id,username,display_name,avatar_color,created_at) VALUES(?,?,?,?,?) "
                "ON CONFLICT(id) DO UPDATE SET username=excluded.username",
                (to_id, recipient["username"], recipient["display_name"], recipient["avatar_color"], now_s))
            old_ids.extend(row["id"] for row in conn.execute(
                "DELETE FROM invites WHERE from_id=? AND room_url=? AND to_id=? RETURNING id",
                (p["id"], body.room_url, to_id)).fetchall())
            invite = conn.execute(
                "INSERT INTO invites(from_id,to_id,game_id,room_url,created_at,expires_at) VALUES(?,?,?,?,?,?)",
                (p["id"], to_id, body.game_id, body.room_url, now_s, exp)
            )
            invites.append((invite.lastrowid, to_id))
    _finish_invite_cards(old_ids, "cancelled")
    cards = sys.modules.get("backend.community_cards")
    if cards and invites:
        with open(os.path.join(APP_DIR, "manifest.json"), encoding="utf-8") as file:
            source = json.load(file)["name_i18n"]
        with open(os.path.join(APP_DIR, "public", "i18n.js"), encoding="utf-8") as file:
            data = file.read().split("var COMMUNITY_STRINGS = ", 1)[1]
            labels, _ = json.JSONDecoder().raw_decode(data)
        for ident, to_id in invites:
            cards.publish("gamehub", str(ident), to_id, author_id=p["id"], text=labels["invite"],
                          source=source, important=True, expires_at=expires, actions=[
                              {"id": "open", "label": labels["open"], "primary": True, "opens_page": True},
                              {"id": "decline", "label": labels["decline"]},
                          ])
    return JSONResponse({"ok": True})

@_pub.get("/invites")
async def get_invites(x_gh_token: Optional[str] = Header(default=None)):
    p = _resolve_token(x_gh_token)
    if not p:
        raise HTTPException(401)
    now = datetime.now(timezone.utc).isoformat()
    with _db() as conn:
        rows = conn.execute("""
            SELECT i.id, i.game_id, i.room_url, i.created_at,
                   pl.display_name as from_name, pl.avatar_color as from_color
            FROM invites i JOIN players pl ON pl.id = i.from_id
            WHERE i.to_id=? AND i.expires_at>?
            ORDER BY i.created_at DESC
        """, (p["id"], now)).fetchall()
    return JSONResponse([dict(r) for r in rows])

@_pub.delete("/invites/{invite_id}")
async def dismiss_invite(invite_id: int, x_gh_token: Optional[str] = Header(default=None)):
    p = _resolve_token(x_gh_token)
    if not p:
        raise HTTPException(401)
    _remove_invites("id=? AND to_id=?", (invite_id, p["id"]), "declined")
    return JSONResponse({"ok": True})

@_pub.delete("/invites")
async def cancel_my_invites(room_url: str, x_gh_token: Optional[str] = Header(default=None)):
    p = _resolve_token(x_gh_token)
    if not p:
        raise HTTPException(401)
    _remove_invites("from_id=? AND room_url=?", (p["id"], room_url), "cancelled")
    return JSONResponse({"ok": True})

# Combine into single router for the loader.
# _admin (/api/gamehub) is already local-only via the global auth middleware.
# The public surface (_pub and the multiplayer router) is gated by _gate_public,
# so that setting Game Hub to Private in Apps Hub makes it reachable only locally.
router.include_router(_admin)
router.include_router(_pub, dependencies=[Depends(_gate_public)])

# Desktop name catalogue, kept in Game Hub alongside its other shared services.
import importlib.util as _names_ilu
_names_spec = _names_ilu.spec_from_file_location("gamehub_names", os.path.join(os.path.dirname(__file__), "names.py"))
_names = _names_ilu.module_from_spec(_names_spec)
_names_spec.loader.exec_module(_names)
router.include_router(_names.make_router(_db, get_current_session))


def generate_names(*, country='', gender='mixed', count=1, rng=None):
    """Public in-process service: return identities without knowing the caller.

    Game Hub owns its catalogue. Its trusted backend reads it on behalf of a
    confined consumer, which never receives filesystem access to Game Hub.
    """
    from backend.app_isolation import release
    with release(), _db() as conn:
        return _names.generate(conn, country=country, gender=gender, count=count, rng=rng)


def name_display_rules():
    from backend.app_isolation import release
    with release():
        # Callers receive a copy, so they cannot modify the shared cached policy.
        return json.loads(json.dumps(_names.display_rules()))


def name_country(language='en'):
    from backend.app_isolation import release
    with release():
        return _names.country_for_language(language)


def name_catalogue():
    from backend.app_isolation import release
    with release(), _db() as conn:
        return _names.catalogue(conn)


# ── Multiplayer framework ─────────────────────────────────────
# Generic, game-agnostic multiplayer host lives in mp.py (sibling file).
# Loaded here because the app loader only execs backend.py per app.
try:
    import importlib.util as _ilu
    _mp_path = os.path.join(os.path.dirname(__file__), "mp.py")
    if os.path.isfile(_mp_path):
        _spec = _ilu.spec_from_file_location("gamehub_mp", _mp_path)
        _mp = _ilu.module_from_spec(_spec)
        _spec.loader.exec_module(_mp)
        router.include_router(_mp.router)
        print("[gamehub] multiplayer framework loaded")
except Exception as _e:
    print(f"[gamehub] failed to load multiplayer framework: {_e}")
