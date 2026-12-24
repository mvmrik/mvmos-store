"""
mvmAI backend — OpenAI-compatible chat proxy + policy-gated shell execution.

All known providers (Gemini, OpenAI, Groq, OpenRouter, Qwen, DeepSeek, Mistral,
Ollama) expose an OpenAI-compatible /chat/completions endpoint, so a single
adapter serves them all. The provider config and API key live in the app's own
SQLite DB (apps/mvmai/data.db, cfg table) — the key is read server-side and is
never sent back to the browser.
"""

import asyncio
import base64
import contextvars
import grp
import hashlib
import json
import logging
import os
import pwd
import re
import shlex
import shutil
import signal
import sqlite3
import subprocess
import sys
import tempfile
import time
import threading
import uuid
from glob import glob

import httpx
from fastapi import APIRouter, Depends, Header, HTTPException
from fastapi.responses import JSONResponse
from pydantic import BaseModel

from backend.auth import get_current_session, require_admin, user_can_sudo

router = APIRouter(prefix="/api/mvmai", tags=["mvmai"])

# Path to this app's own SQLite DB (shared with the frontend mvmOS.db('mvmai'))
_DB_PATH = os.path.join(os.path.dirname(__file__), "..", "..", "..", "apps", "mvmai", "data.db")

# ── Known providers — all OpenAI-compatible ─────────────────────────────────────
PROVIDERS = {
    "gemini":     {"name": "Google Gemini", "base_url": "https://generativelanguage.googleapis.com/v1beta/openai/", "needs_key": True,  "default_model": "gemini-2.0-flash"},
    "openai":     {"name": "OpenAI",         "base_url": "https://api.openai.com/v1/",                              "needs_key": True,  "default_model": "gpt-4o-mini"},
    "groq":       {"name": "Groq",           "base_url": "https://api.groq.com/openai/v1/",                         "needs_key": True,  "default_model": "llama-3.3-70b-versatile"},
    "openrouter": {"name": "OpenRouter",     "base_url": "https://openrouter.ai/api/v1/",                           "needs_key": True,  "default_model": "openai/gpt-4o-mini"},
    "deepseek":   {"name": "DeepSeek",       "base_url": "https://api.deepseek.com/",                               "needs_key": True,  "default_model": "deepseek-chat"},
    "qwen":       {"name": "Qwen (DashScope)","base_url": "https://dashscope-intl.aliyuncs.com/compatible-mode/v1/", "needs_key": True, "default_model": "qwen-plus"},
    "mistral":    {"name": "Mistral",        "base_url": "https://api.mistral.ai/v1/",                              "needs_key": True,  "default_model": "mistral-small-latest"},
    "ollama":     {"name": "Ollama (local)", "base_url": "http://localhost:11434/v1/",                              "needs_key": False, "default_model": "llama3.1"},
    "custom":     {"name": "Custom",         "base_url": "",                                                        "needs_key": True,  "default_model": ""},
}

# ── Dangerous command patterns ──────────────────────────────────────────────────
_DANGER = [
    r"\brm\s+-[a-z]*[rf]",          # rm -rf / rm -fr / rm -r
    r"\bmkfs\b", r"\bwipefs\b", r"\bfdisk\b", r"\bparted\b", r"\bsgdisk\b",
    r"\bdd\s+.*\bof=/dev/",          # dd to a device
    r">\s*/dev/sd", r">\s*/dev/nvme", r">\s*/dev/vd",
    r"\bshutdown\b", r"\breboot\b", r"\bpoweroff\b", r"\bhalt\b", r"\binit\s+[06]\b",
    r":\(\)\s*\{",                   # fork bomb
    r"\bchmod\s+-R\s+777\s+/(\s|$)", r"\bchown\s+-R\s+.*\s+/(\s|$)",
    r"\buserdel\b", r"\bdeluser\b",
    r"\brm\s+-[a-z]*\s+/(\s|$)", r"\brm\s+-[a-z]*\s+/\*",
    r">\s*/etc/", r"\bmv\b.*\s+/etc/",
]


def _is_dangerous(cmd: str) -> bool:
    c = cmd.strip()
    return any(re.search(p, c) for p in _DANGER)


# ── cfg helpers (read/write the app's own data.db) ──────────────────────────────
def _read_cfg() -> dict:
    cfg = {}
    if not os.path.isfile(_DB_PATH):
        return cfg
    try:
        conn = sqlite3.connect(_DB_PATH)
        for key, value in conn.execute("SELECT key, value FROM cfg"):
            try:
                import json as _json
                cfg[key] = _json.loads(value)
            except Exception:
                cfg[key] = value
        conn.close()
    except Exception:
        pass
    return cfg


def _write_cfg(key: str, value) -> None:
    """Used by the public-page router (apps/mvmai/api.py) to persist the
    admin-only pub_exec_* toggle — the desktop app writes its own exec_* keys
    directly via mvmOS.db('mvmai') from the frontend, bypassing this backend
    entirely, same as every other desktop setting."""
    conn = sqlite3.connect(_DB_PATH)
    conn.execute("CREATE TABLE IF NOT EXISTS cfg (key TEXT PRIMARY KEY, value TEXT)")
    conn.execute("INSERT OR REPLACE INTO cfg (key, value) VALUES (?, ?)", (key, json.dumps(value)))
    conn.commit()
    conn.close()


def resolve_public_config(cfg: dict) -> dict:
    """Apply the public provider and model, including an explicit tool default."""
    out = dict(cfg)
    if cfg.get("pub_provider"):
        out["provider"] = cfg["pub_provider"]
    if "pub_model" in cfg:
        out["model"] = cfg["pub_model"] or ""
    return out


def _read_connections():
    path = os.path.join(os.path.dirname(_DB_PATH), ".runtime", "connections.db")
    if not os.path.isfile(path):
        return []
    with sqlite3.connect(path) as conn:
        has_table = conn.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='connections'").fetchone()
        row = conn.execute("SELECT value FROM connections WHERE id=1").fetchone() if has_table else None
        return json.loads(row[0]) if row else []


@router.get("/connections")
def get_connections(session=Depends(get_current_session)):
    # Reading needs no password, so opening the settings never asks for one;
    # changing connections or accounts does (PUT and POST below). Only an
    # administrator-capable user (root or sudo) may see who uses which account.
    if session.get("effective_user") != "root" and not user_can_sudo(session["effective_user"]):
        raise HTTPException(403, "forbidden")
    premium = sys.modules.get("backend.premium")
    module = premium.load_premium_backend("mvmai") if premium else None
    enabled = bool(module and hasattr(module, "resolve_connection") and module.is_available())
    return JSONResponse({"enabled": enabled, "connections": _read_connections() if enabled else []},
                        headers={"Cache-Control": "private, no-store"})


@router.put("/connections")
def put_connections(entries: list[dict], session=Depends(require_admin)):
    premium = sys.modules.get("backend.premium")
    module = premium.load_premium_backend("mvmai") if premium else None
    if not module or not hasattr(module, "validate_connections") or not module.is_available():
        raise HTTPException(403, "premium_required")
    hub = sys.modules["backend.apphub"]
    try:
        user_ids = {u["id"] for u in hub.get_users_by_ids(list({
            uid for entry in entries for uid in entry.get("users", []) if isinstance(uid, str)
        }))}
        validated = module.validate_connections(entries, set(PROVIDERS) | {p["id"] for p in CLI_PROVIDERS},
                                                set(_linux_accounts()) - {"root"}, user_ids)
    except (ValueError, KeyError, TypeError) as exc:
        raise HTTPException(400, "invalid_connections") from exc
    path = os.path.join(os.path.dirname(_DB_PATH), ".runtime", "connections.db")
    os.makedirs(os.path.dirname(path), exist_ok=True)
    fd = os.open(path, os.O_CREAT | os.O_WRONLY, 0o600)
    os.close(fd)
    with sqlite3.connect(path) as conn:
        conn.execute("CREATE TABLE IF NOT EXISTS connections (id INTEGER PRIMARY KEY, value TEXT NOT NULL)")
        conn.execute("INSERT OR REPLACE INTO connections VALUES (1, ?)", (json.dumps(validated),))
    return {"ok": True}


class NewLinuxUser(BaseModel):
    name: str


@router.post("/linux-users")
def create_linux_user(body: NewLinuxUser, session=Depends(require_admin)):
    """Make a plain Linux account for a personal connection: no password, no
    sudo or other groups, a private home, only enough to run its own CLI."""
    premium = sys.modules.get("backend.premium")
    module = premium.load_premium_backend("mvmai") if premium else None
    if not module or not hasattr(module, "validate_connections") or not module.is_available():
        raise HTTPException(403, "premium_required")
    name = body.name.strip()
    if not re.fullmatch(r"[a-z][a-z0-9_-]{0,31}", name):
        raise HTTPException(400, "invalid_name")
    try:
        pwd.getpwnam(name)
        raise HTTPException(409, "user_exists")
    except KeyError:
        pass
    try:
        grp.getgrnam(name)
        raise HTTPException(409, "user_exists")
    except KeyError:
        pass
    cmd = ["useradd", "--create-home", "--user-group", "--shell", "/bin/bash", "--", name]
    if os.geteuid() != 0:
        cmd = ["sudo", "-n"] + cmd
    try:
        proc = subprocess.run(cmd, capture_output=True, text=True, timeout=30, stdin=subprocess.DEVNULL)
    except (OSError, subprocess.SubprocessError) as exc:
        raise HTTPException(500, "create_failed") from exc
    if proc.returncode != 0:
        raise HTTPException(500, "create_failed")
    try:
        os.chmod(pwd.getpwnam(name).pw_dir, 0o700)
    except (KeyError, OSError):
        pass
    return {"ok": True, "name": name, "users": _linux_accounts()}


def resolve_connection(user_id=None, *, public=False, cfg=None) -> dict:
    """Resolve the settings once for the authenticated Apps Hub profile."""
    cfg = _read_cfg() if cfg is None else cfg
    if user_id:
        premium = sys.modules.get("backend.premium")
        module = premium.load_premium_backend("mvmai") if premium else None
        if module and hasattr(module, "resolve_connection") and module.is_available():
            default = cfg
            cfg = module.resolve_connection(cfg, user_id, _read_connections())
            if cfg.get("_personal_connection"):
                cfg = _apply_own_account(cfg, default, user_id)
    return resolve_public_config(cfg) if public else cfg


# ── A profile with its own Linux account ─────────────────────────────────────
# Chats run on that account's CLI and cost no credits. Pictures are the profile's
# choice: through its own Codex (free, no daily limit) or, when it chose nothing,
# through the server's default generator with the default's rules and price.

_LOGIN_CACHE: dict = {}
_OWN_CHAT_ORDER = ("claude-cli", "codex-cli")


def _login_cache_set(provider_id: str, eu: str, value) -> None:
    _LOGIN_CACHE[(provider_id, eu)] = (time.time(), value)


def _cli_login_state(provider: dict, cmd_bin: str, eu: str, home: str, personal: bool = False):
    """Signed in (True/False) for a CLI that can say so, else whether its login
    folder exists; None only for a CLI with neither."""
    state = _cli_is_logged_in(provider, cmd_bin, eu, home, personal)
    marker = _CLI_HOME_MARKER.get(provider["id"])
    if state is None and marker:
        state = os.path.isdir(os.path.join(home, marker))
    return state


def _own_login_state(provider_id: str, eu: str) -> bool:
    hit = _LOGIN_CACHE.get((provider_id, eu))
    if hit and time.time() - hit[0] < 60:
        return bool(hit[1])
    provider = next((p for p in CLI_PROVIDERS if p["id"] == provider_id), None)
    home = _home_for(eu)
    cmd_bin = _which(provider["cmd"], home) if provider else None
    state = bool(cmd_bin and _cli_login_state(provider, cmd_bin, eu, home, True))
    _login_cache_set(provider_id, eu, state)
    return state


def _profile_db():
    conn = sqlite3.connect(_DB_PATH)
    conn.execute("CREATE TABLE IF NOT EXISTS profile_ai (user_id TEXT PRIMARY KEY, images TEXT NOT NULL DEFAULT '')")
    return conn


_PICTURE_CLIS = ("codex-cli", "claude-cli", "gemini-cli")


def profile_images_choice(user_id: str) -> str:
    """The CLI the profile chose to make its pictures ("codex-cli", ...), or ""
    for the server's default generator."""
    try:
        with _profile_db() as conn:
            row = conn.execute("SELECT images FROM profile_ai WHERE user_id=?", (user_id,)).fetchone()
    except sqlite3.Error:
        return ""
    value = row[0] if row else ""
    return "codex-cli" if value == "own" else value if value in _PICTURE_CLIS else ""


def set_profile_images_choice(user_id: str, choice: str) -> None:
    with _profile_db() as conn:
        conn.execute("INSERT OR REPLACE INTO profile_ai (user_id, images) VALUES (?, ?)",
                     (user_id, choice if choice in _PICTURE_CLIS else ""))


def _apply_own_account(cfg: dict, default: dict, user_id: str) -> dict:
    eu = cfg["linux_user"]
    out = dict(cfg)
    for provider in CLI_PROVIDERS:
        out["cli_user_" + provider["id"]] = eu
    # The CLI that is signed in for the account; Claude first when both are.
    out["provider"] = next((pid for pid in _OWN_CHAT_ORDER if _own_login_state(pid, eu)), _OWN_CHAT_ORDER[0])
    out["model"] = ""
    chosen = profile_images_choice(user_id)
    if chosen:
        out["_own_images"] = True
        out["pub_images_enabled"] = True
        out["pub_images_daily"] = 0
        out["_image_cfg"] = {"image_backend": chosen, "cli_user_" + chosen: eu,
                             "_personal_connection": cfg["_personal_connection"]}
    else:
        for key in ("pub_images_enabled", "pub_images_daily", "use_image_credits"):
            if key in default:
                out[key] = default[key]
        out["_image_cfg"] = dict(default)
    return out


# ── AI Projects (admin-only; never exposed through the generic, un-gated
#    /api/plugins/mvmai/db proxy — a project's `path` is exactly what /exec
#    scopes shell access to, so it gets its own admin-gated table) ─────────────

def _projects_db():
    conn = sqlite3.connect(_DB_PATH)
    conn.row_factory = sqlite3.Row
    conn.execute(
        "CREATE TABLE IF NOT EXISTS ai_projects ("
        "id TEXT PRIMARY KEY, name TEXT NOT NULL, path TEXT NOT NULL, created_at INTEGER NOT NULL)"
    )
    # additive migration — same reasoning as pub_sessions.project_id in api.py
    cols = {row[1] for row in conn.execute("PRAGMA table_info(ai_projects)")}
    if "instructions" not in cols:
        conn.execute("ALTER TABLE ai_projects ADD COLUMN instructions TEXT NOT NULL DEFAULT ''")
    if "instructions_file" not in cols:
        conn.execute("ALTER TABLE ai_projects ADD COLUMN instructions_file TEXT NOT NULL DEFAULT ''")
    if "last_used_at" not in cols:
        conn.execute("ALTER TABLE ai_projects ADD COLUMN last_used_at REAL")
    if "main_name" not in cols:
        conn.execute("ALTER TABLE ai_projects ADD COLUMN main_name TEXT NOT NULL DEFAULT ''")
    if "main_locked_branch" not in cols:
        conn.execute("ALTER TABLE ai_projects ADD COLUMN main_locked_branch TEXT NOT NULL DEFAULT ''")
    if "remote" not in cols:
        conn.execute("ALTER TABLE ai_projects ADD COLUMN remote TEXT NOT NULL DEFAULT ''")
    # Sections: one project, several folders — each with its own description and instructions.
    conn.execute(
        "CREATE TABLE IF NOT EXISTS ai_project_sections ("
        "id TEXT PRIMARY KEY, project_id TEXT NOT NULL, name TEXT NOT NULL, path TEXT NOT NULL DEFAULT '', "
        "description TEXT NOT NULL DEFAULT '', instructions TEXT NOT NULL DEFAULT '', "
        "instructions_file TEXT NOT NULL DEFAULT '', is_default INTEGER NOT NULL DEFAULT 0, position INTEGER NOT NULL DEFAULT 0, "
        "locked_branch TEXT NOT NULL DEFAULT '')"
    )
    if "locked_branch" not in {row[1] for row in conn.execute("PRAGMA table_info(ai_project_sections)")}:
        conn.execute("ALTER TABLE ai_project_sections ADD COLUMN locked_branch TEXT NOT NULL DEFAULT ''")
    conn.execute("CREATE INDEX IF NOT EXISTS idx_ai_project_sections_project ON ai_project_sections(project_id)")
    return conn


_PROJECT_COLUMNS = "id, name, path, instructions, instructions_file, created_at, last_used_at, main_name, remote, main_locked_branch"


def _load_remote(raw) -> dict | None:
    try:
        data = json.loads(raw) if raw else None
    except ValueError:
        return None
    return data if isinstance(data, dict) and data.get("connection_id") else None


def _clean_remote(remote, owner: str | None) -> str:
    """A project folder that lives on another server, chosen in the shared folder picker as an
    SSH connection plus a path inside it. Stored as JSON; '' means the project is local."""
    if not remote:
        return ""
    if not isinstance(remote, dict):
        raise ValueError("Invalid SSH folder")
    from backend import ssh_connections
    connection_id = str(remote.get("connection_id") or "")
    if remote.get("shared_id"):
        with ssh_connections.get_conn() as conn:
            share = conn.execute(
                "SELECT grant_id FROM file_remote_folders WHERE id=? AND owner=? AND origin=?",
                (str(remote["shared_id"]), owner, ssh_connections.SELF_ORIGIN),
            ).fetchone()
        connection_id = share["grant_id"] if share else ""
    row = ssh_connections._load(connection_id)
    if not row or row["owner"] != owner:
        raise ValueError("The SSH connection was not found")
    folder = "/".join(ssh_connections.relative_parts(str(remote.get("folder") or "")))
    return json.dumps({"connection_id": row["id"], "folder": folder, "name": row["name"]})


def _remote_dir(remote: dict) -> tuple[list | None, str, dict | None]:
    from backend import ssh_connections
    row = ssh_connections._load(remote["connection_id"])
    if not row or not ssh_connections.allowed_now(row):
        return None, "", row
    # An empty start folder is the home directory of the SSH user, so the path stays relative to it.
    base_path = row["base_path"]
    folder = remote.get("folder") or ""
    directory = os.path.join(base_path, folder) or "~"
    return ssh_connections._ssh_base(row), directory, row


_SECTION_COLUMNS = "id, name, path, description, instructions, instructions_file, is_default, locked_branch"


def _sections_of(conn, project_id: str) -> list:
    rows = conn.execute(
        f"SELECT {_SECTION_COLUMNS} FROM ai_project_sections WHERE project_id = ? ORDER BY position, rowid", (project_id,)
    ).fetchall()
    return [dict(r, is_default=bool(r["is_default"])) for r in rows]


def list_projects() -> list:
    with _projects_db() as conn:
        rows = conn.execute(
            f"SELECT {_PROJECT_COLUMNS} FROM ai_projects ORDER BY COALESCE(last_used_at,created_at) DESC, name COLLATE NOCASE"
        ).fetchall()
        out = []
        for row in rows:
            item = dict(row)
            item["remote"] = _load_remote(item.get("remote"))
            item["sections"] = _sections_of(conn, item["id"])
            out.append(item)
    return out


def _get_project(project_id: str):
    if not project_id:
        return None
    with _projects_db() as conn:
        row = conn.execute(
            f"SELECT {_PROJECT_COLUMNS} FROM ai_projects WHERE id = ?", (project_id,)
        ).fetchone()
        if not row:
            return None
        project = dict(row)
        project["remote"] = _load_remote(project.get("remote"))
        project["sections"] = _sections_of(conn, project_id)
    return project


def _clean_locked_branch(value) -> str:
    if value is None:
        return ""
    if not isinstance(value, str):
        raise ValueError("invalid_locked_branch")
    branch = value.strip()
    if branch and (
        len(branch) > 250 or branch.startswith("-") or branch == "HEAD" or "\x00" in branch
        or subprocess.run(["git", "check-ref-format", "refs/heads/" + branch], capture_output=True).returncode
    ):
        raise ValueError("invalid_locked_branch")
    return branch


def _clean_sections(sections) -> list:
    """Validate the sections sent by the editor; the list replaces the stored one."""
    cleaned = []
    for position, raw in enumerate(sections or []):
        if not isinstance(raw, dict):
            raise ValueError("Invalid section")
        name = str(raw.get("name") or "").strip()
        if not name:
            raise ValueError("Section name is required")
        path = str(raw.get("path") or "").strip()
        if path:
            path = os.path.realpath(path)
            if not os.path.isdir(path):
                raise ValueError(f"Not a directory: {path}")
        raw_id = str(raw.get("id") or "")
        cleaned.append({
            "id": raw_id if re.fullmatch(r"[0-9a-f]{32}", raw_id) else uuid.uuid4().hex,
            "name": name[:80],
            "path": path,
            "description": str(raw.get("description") or "").strip()[:2000],
            "instructions": str(raw.get("instructions") or "").strip(),
            "instructions_file": _project_rules_file(raw.get("instructions_file"), path),
            "locked_branch": _clean_locked_branch(raw.get("locked_branch")),
            "is_default": False,  # the project itself is the main section; no section is "the default"
            "position": position,
        })
    return cleaned


def _save_sections(conn, project_id: str, sections: list) -> None:
    conn.execute("DELETE FROM ai_project_sections WHERE project_id = ?", (project_id,))
    for x in sections:
        conn.execute(
            "INSERT INTO ai_project_sections (id, project_id, name, path, description, instructions, instructions_file, "
            "is_default, position, locked_branch) VALUES (?,?,?,?,?,?,?,?,?,?)",
            (x["id"], project_id, x["name"], x["path"], x["description"], x["instructions"],
             x["instructions_file"], int(x["is_default"]), x["position"], x["locked_branch"]),
        )


def pick_section(project: dict, section_id: str | None):
    """The requested section of a project, or None for the main one (the project itself)."""
    for x in (project or {}).get("sections") or []:
        if section_id and x["id"] == section_id:
            return x
    return None


def apply_section(project: dict | None, section_id: str | None = None) -> dict | None:
    """The project as one chat sees it: the chosen section's folder replaces the project folder
    (when it has one) and its text is added to the project context."""
    if not project:
        return project
    section = pick_section(project, section_id)
    if not section:
        return project
    merged = dict(project)
    merged["base_path"] = project.get("path") or ""
    merged["active_section"] = section
    if section.get("path"):
        merged["path"] = section["path"]
    return merged


def locked_project_branch(project: dict) -> str:
    section = project.get("active_section")
    return (section.get("locked_branch") if section else project.get("main_locked_branch")) or ""


def create_project(name: str, path: str = "", instructions: str = "", instructions_file: str = "",
                   sections: list | None = None, main_name: str = "", remote: dict | None = None,
                   remote_owner: str | None = None, *, main_locked_branch: str = "") -> dict:
    """A project's folder is optional — without one it's just a named group of
    chats sharing the same instructions, no file tree / git status / shell cwd."""
    name = (name or "").strip()
    if not name:
        raise ValueError("Project name is required")
    path = (path or "").strip()
    if path:
        path = os.path.realpath(path)
        if not os.path.isdir(path):
            raise ValueError(f"Not a directory: {path}")
    instructions_file = _project_rules_file(instructions_file, path)
    cleaned = _clean_sections(sections)
    main_locked_branch = _clean_locked_branch(main_locked_branch)
    remote_json = _clean_remote(remote, remote_owner)
    if remote_json:
        path = ""
    project_id = uuid.uuid4().hex
    used_at = time.time()
    now = int(used_at)
    with _projects_db() as conn:
        conn.execute(
            "INSERT INTO ai_projects (id, name, path, created_at, instructions, instructions_file, last_used_at, main_name, remote, main_locked_branch) "
            "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            (project_id, name, path, now, (instructions or "").strip(), instructions_file, used_at,
             (main_name or "").strip()[:80], remote_json, main_locked_branch),
        )
        _save_sections(conn, project_id, cleaned)
    return _get_project(project_id)


def _project_rules_file(path, project_path=""):
    path = (path or "").strip()
    if not path:
        return ""
    if not os.path.isabs(path) and project_path:
        path = os.path.join(project_path, path)
    path = os.path.realpath(path)
    if not os.path.isfile(path):
        raise ValueError(f"File not found: {path}")
    return path


def touch_project(project_id: str):
    with _projects_db() as conn:
        conn.execute("UPDATE ai_projects SET last_used_at=? WHERE id=?", (time.time(), project_id))


def update_project(project_id: str, name: str = None, path: str = None,
                    instructions: str = None, instructions_file: str = None, sections: list | None = None,
                    main_name: str | None = None, remote: dict | None = None,
                    remote_owner: str | None = None, *, main_locked_branch: str | None = None) -> dict:
    """PATCH semantics: a field left as None is untouched; an empty string clears it."""
    project = _get_project(project_id)
    if not project:
        raise ValueError("Project not found")
    fields = {}
    if name is not None:
        name = name.strip()
        if not name:
            raise ValueError("Project name is required")
        fields["name"] = name
    if path is not None:
        path = path.strip()
        if path:
            path = os.path.realpath(path)
            if not os.path.isdir(path):
                raise ValueError(f"Not a directory: {path}")
        fields["path"] = path
    if remote is not None:
        fields["remote"] = _clean_remote(remote, remote_owner)
        if fields["remote"]:
            fields["path"] = ""
    elif fields.get("path"):
        fields["remote"] = ""
    if main_name is not None:
        fields["main_name"] = main_name.strip()[:80]
    if main_locked_branch is not None:
        fields["main_locked_branch"] = _clean_locked_branch(main_locked_branch)
    if instructions is not None:
        fields["instructions"] = instructions.strip()
    if instructions_file is not None:
        fields["instructions_file"] = _project_rules_file(instructions_file, fields.get("path", project["path"]))
    cleaned = _clean_sections(sections) if sections is not None else None
    if fields or cleaned is not None:
        with _projects_db() as conn:
            if fields:
                conn.execute(
                    "UPDATE ai_projects SET " + ", ".join(f"{k} = ?" for k in fields) + " WHERE id = ?",
                    (*fields.values(), project_id),
                )
            if cleaned is not None:
                _save_sections(conn, project_id, cleaned)
    return _get_project(project_id)


def delete_project(project_id: str) -> None:
    with _projects_db() as conn:
        conn.execute("DELETE FROM ai_projects WHERE id = ?", (project_id,))
        conn.execute("DELETE FROM ai_project_sections WHERE project_id = ?", (project_id,))


def resolve_project_cwd(project_id: str | None, section_id: str | None = None) -> str | None:
    """Turn a client-sent project_id (and section id) into a trusted cwd — never trust a raw
    path from the client, only ids the admin already registered server-side."""
    project = apply_section(_get_project(project_id), section_id)
    return project["path"] if project and project.get("path") else None


def _read_rules_file(parts: list, label: str, instr_file: str) -> None:
    instr_file = (instr_file or "").strip()
    if not instr_file:
        return
    try:
        with open(instr_file, "r", encoding="utf-8", errors="replace") as fh:
            content = fh.read()
        parts.append(f"{label} instructions file ({instr_file}):\n{content}")
    except Exception as exc:
        parts.append(f"(Could not read {label.lower()} instructions file {instr_file}: {exc})")


def _section_notes_path(project_id: str, section_id: str, text: str) -> str:
    """Write a section's own instructions text to a small file the AI can read on demand
    (nothing is sent to the model until it opens the file). Returns the path or ''."""
    try:
        folder = os.path.join(os.path.dirname(os.path.abspath(_DB_PATH)), "section-notes")
        os.makedirs(folder, exist_ok=True)
        safe = re.sub(r"[^A-Za-z0-9_-]", "_", f"{project_id}_{section_id}")
        path = os.path.join(folder, safe + ".md")
        old = ""
        try:
            with open(path, "r", encoding="utf-8") as fh:
                old = fh.read()
        except OSError:
            pass
        if old != text:
            with open(path, "w", encoding="utf-8") as fh:
                fh.write(text)
        return path
    except Exception:
        return ""


def project_context_block(project: dict) -> str:
    """Text describing a project's working directory + custom instructions,
    inserted into the system prompt ahead of anything the admin asked this turn."""
    active = project.get("active_section")
    if project.get("path"):
        parts = [
            f"You are currently working inside project '{project['name']}' at {project['path']}. "
            "Shell commands, file reads and file edits should target this directory unless the "
            "user clearly asks otherwise."
        ]
    elif project.get("remote"):
        base, directory, row = _remote_dir(project["remote"])
        if base:
            ssh_cmd = shlex.join(base)
            target = shlex.quote(directory) if directory.startswith("/") else (
                '"$HOME"/' + shlex.quote(directory) if directory != "~" else '"$HOME"'
            )
            remote_command = shlex.quote(f"cd {target} && COMMAND")
            parts = [
                f"You are currently working inside project '{project['name']}'. Its folder is {directory} on another server "
                f"(SSH connection '{row['name']}', {row['username']}@{row['host']}), not on this computer. "
                "Run every shell command for this project on that server with this ssh command, replacing COMMAND "
                f"(use it for reading and editing files too, for example with cat, sed or a here-document): {ssh_cmd} "
                f"{remote_command}. Pass the entire remote command as one shell argument. "
                "Never look for the project's files on this computer. "
                "The private key of this connection is readable only by root on this computer. First run the ssh command exactly as given. "
                "If it fails with 'Permission denied' for the key file (not for the remote login), run the same command once with 'sudo -n' in front of ssh. "
                "If that also fails, do not try other ways: stop and tell the user in their own language that this chat's Linux user cannot read the key "
                "of the SSH connection and has no passwordless sudo, and that they can either choose another Linux user for this chat "
                "or give the current user sudo rights, and then try again. "
                "Do not use a previous SSH command or the local filesystem instead."
            ]
        else:
            reason = "is disabled or outside its allowed hours" if row else "no longer exists"
            parts = [
                f"You are currently assisting within project '{project['name']}'. Its SSH connection {reason}. "
                "Tell the user its remote folder cannot be reached. Do not use a previous SSH command or try the local filesystem."
            ]
    else:
        parts = [f"You are currently assisting within project '{project['name']}' (it has no working directory set)."]
    locked_branch = locked_project_branch(project)
    chat_branch = (project.get("chat_branch") or "").strip()
    if locked_branch:
        parts.append(f"The active section is locked to the git branch '{locked_branch}'. It is the branch for work in this section.")
    elif chat_branch:
        line = (f"This chat is assigned to the git branch '{chat_branch}'. If that branch exists in the project, "
                "it is the main branch of this chat and the work here belongs to it.")
        current = (project.get("current_branch") or "").strip()
        if current and current != chat_branch:
            line += (f" The folder is currently on branch '{current}', which is not the chat's branch; "
                     "warn the user about it before changing anything.")
        parts.append(line)
    _read_rules_file(parts, "Project", project.get("instructions_file"))
    instr_text = (project.get("instructions") or "").strip()
    if instr_text:
        parts.append(f"Project-specific instructions from the admin:\n{instr_text}")
    sections = project.get("sections") or []
    if sections:
        main = f"- {(project.get('main_name') or 'Main').strip()} (the main section, the project itself)" + (f": {project['base_path']}" if project.get("base_path") else (f": {project['path']}" if project.get("path") and not active else ""))
        if project.get("main_locked_branch"):
            main += f" (locked git branch: {project['main_locked_branch']})"
        if not active:
            main += " [ACTIVE in this chat]"
        lines = [main]
        for x in sections:
            line = f"- {x['name']}"
            if x.get("path"):
                line += f": {x['path']}"
            if x.get("description"):
                line += f" — {x['description']}"
            if x.get("locked_branch"):
                line += f" (locked git branch: {x['locked_branch']})"
            if active and x["id"] == active["id"]:
                line += " [ACTIVE in this chat]"
            else:
                notes = []
                if (x.get("instructions_file") or "").strip():
                    notes.append(x["instructions_file"].strip())
                if (x.get("instructions") or "").strip():
                    np_ = _section_notes_path(project.get("id") or "", x["id"], x["instructions"].strip() + "\n")
                    if np_:
                        notes.append(np_)
                if notes:
                    line += " (its own instructions, not loaded: " + "; ".join(notes) + ")"
            lines.append(line)
        parts.append(
            "This project has a main section (the project itself) and further sections, each with its own folder. "
            "The ACTIVE one is the default place to look and to make changes; use another section's folder only when the user clearly "
            "asks for it (for example to compare or move something between sections). Before you start working in a section that is not "
            "the ACTIVE one, first read the instructions files listed for it (if any) and follow them there:\n" + "\n".join(lines)
        )
    if active:
        parts.append(
            "Your own process may have been started in a different folder of this project. That is only a "
            "technical detail: work in the ACTIVE section's folder given above and use absolute paths."
        )
        label = f"Section '{active['name']}'"
        _read_rules_file(parts, label, active.get("instructions_file"))
        if (active.get("instructions") or "").strip():
            parts.append(f"{label} instructions from the admin:\n{active['instructions'].strip()}")
    return "\n\n".join(parts)


def project_git_status(path: str) -> dict:
    if not path or not os.path.isdir(path):
        return {"is_repo": False}
    path = os.path.realpath(path)
    repo_root = path
    while not os.path.exists(os.path.join(repo_root, ".git")):
        parent = os.path.dirname(repo_root)
        if parent == repo_root:
            return {"is_repo": False}
        repo_root = parent

    def _git(args):
        # Trust only this explicitly selected project, never all repositories.
        return subprocess.run(["git", "-c", "safe.directory=" + repo_root, "-C", path] + args,
                              capture_output=True, text=True, timeout=15,
                              env={**os.environ, "GIT_OPTIONAL_LOCKS": "0"})

    try:
        repo = _git(["rev-parse", "--show-toplevel"])
        if repo.returncode:
            return {"is_repo": False, "error": repo.stderr.strip()}
        branch_r = _git(["symbolic-ref", "--quiet", "--short", "HEAD"])
        if branch_r.returncode:
            branch_r = _git(["rev-parse", "--short", "HEAD"])
        status_r = _git(["status", "--porcelain=v1", "-z", "--untracked-files=all", "--", "."])
        if branch_r.returncode or status_r.returncode:
            return {"is_repo": True, "branch": branch_r.stdout.strip(),
                    "error": (branch_r.stderr + status_r.stderr).strip()}
        result = {"is_repo": True, "branch": branch_r.stdout.strip(),
                  "added": [], "modified": [], "deleted": [], "untracked": []}
        prefix = os.path.relpath(path, repo.stdout.strip())
        entries = iter(status_r.stdout.split("\0"))
        for entry in entries:
            if len(entry) < 4:
                continue
            code, name = entry[:2], entry[3:]
            if "R" in code or "C" in code:
                next(entries, None)  # The following NUL field is the old name.
            if prefix != ".":
                name = os.path.relpath(name, prefix)
            key = "untracked" if code == "??" else "deleted" if "D" in code else "added" if "A" in code else "modified"
            result[key].append(name)
        return result
    except (OSError, subprocess.TimeoutExpired) as exc:
        return {"is_repo": False, "error": str(exc)}


def _git_repo_root(path: str):
    if not path or not os.path.isdir(path):
        return None
    root = os.path.realpath(path)
    while not os.path.exists(os.path.join(root, ".git")):
        parent = os.path.dirname(root)
        if parent == root:
            return None
        root = parent
    return root


def _git_run(path: str, repo_root: str, args: list):
    return subprocess.run(["git", "-c", "safe.directory=" + repo_root, "-C", path] + args,
                          capture_output=True, text=True, timeout=30,
                          env={**os.environ, "GIT_OPTIONAL_LOCKS": "0"})


_GIT_LIST_BRANCHES = ["for-each-ref", "--format=%(refname:lstrip=2)", "--sort=-committerdate", "refs/heads"]


def project_git_branches(path: str) -> dict:
    """Local branches of the repository holding this folder, for the chat's branch picker."""
    root = _git_repo_root(path)
    if not root:
        return {"is_repo": False}
    try:
        cur = _git_run(path, root, ["symbolic-ref", "--quiet", "HEAD"])
        listing = _git_run(path, root, _GIT_LIST_BRANCHES)
        if listing.returncode:
            return {"is_repo": False, "error": listing.stderr.strip()}
        return {"is_repo": True, "current": cur.stdout.strip().removeprefix("refs/heads/"),
                "branches": [b for b in listing.stdout.splitlines() if b.strip()]}
    except (OSError, subprocess.TimeoutExpired) as exc:
        return {"is_repo": False, "error": str(exc)}


def remote_project_git_branches(remote: dict) -> dict:
    try:
        base, directory, _ = _remote_dir(remote)
        if not base:
            return {"is_repo": False}
        target = shlex.quote(directory) if directory.startswith("/") else (
            '"$HOME"/' + shlex.quote(directory) if directory != "~" else '"$HOME"'
        )
        command = f"cd {target} && GIT_OPTIONAL_LOCKS=0 git {shlex.join(_GIT_LIST_BRANCHES)}"
        result = subprocess.run(base + [command], capture_output=True, text=True, timeout=15)
        if result.returncode == 0:
            return {"is_repo": True, "branches": result.stdout.splitlines()}
    except (OSError, subprocess.TimeoutExpired):
        pass
    return {"is_repo": False}


def project_git_checkout(path: str, branch: str) -> dict:
    """Switch the folder to an existing local branch the admin picked in the chat. Never creates
    or deletes anything; git itself refuses when local changes would be overwritten."""
    info = project_git_branches(path)
    if not info.get("is_repo") or info.get("error"):
        return {"error": info.get("error") or "not_a_repo"}
    if branch not in info.get("branches", []):
        return {"error": "unknown_branch"}
    if info.get("current") == branch:
        return {"ok": True, "branch": branch}
    root = _git_repo_root(path)
    try:
        res = _git_run(path, root, ["checkout", branch, "--"])
    except (OSError, subprocess.TimeoutExpired) as exc:
        return {"error": str(exc)}
    if res.returncode:
        return {"error": (res.stderr or res.stdout).strip()[:500] or "checkout_failed"}
    return {"ok": True, "branch": branch}


def _resolve_provider(cfg: dict):
    """Return (base_url, api_key, model) from saved config."""
    pid = cfg.get("provider", "gemini")
    meta = PROVIDERS.get(pid, PROVIDERS["custom"])
    base_url = cfg.get("base_url") or meta["base_url"]
    if base_url and not base_url.endswith("/"):
        base_url += "/"
    # per-provider key (api_key_gemini, api_key_groq…) takes priority over legacy api_key
    api_key = cfg.get(f"api_key_{pid}") or cfg.get("api_key", "")
    model = cfg.get("model") or meta["default_model"]
    return pid, base_url, api_key, model


# ── Tool definition exposed to the model ────────────────────────────────────────
_TOOLS = [{
    "type": "function",
    "function": {
        "name": "run_command",
        "description": "Execute a shell command on the Linux server and return its stdout, stderr and exit code. Use this whenever you need to inspect, configure or modify the system. Commands run with the privileges of the logged-in mvmOS user.",
        "parameters": {
            "type": "object",
            "properties": {
                "command": {"type": "string", "description": "The shell command to run."},
                "reason": {"type": "string", "description": "A short, human-readable explanation of why you are running this command."},
            },
            "required": ["command"],
        },
    },
}]

_SERVER_TOOL_NAMES = {"run_command", "inspect_server"}
# CLIs that can continue one session of their own from turn to turn.
_RESUMABLE_CLIS = {"claude-cli", "gemini-cli", "codex-cli"}
_CHAT_ID_RE = re.compile(r"[0-9a-f]{32}")
_SESSION_ID_RE = re.compile(r"[0-9a-fA-F-]{8,64}")
# What the CLIs say when the session they are asked to continue does not exist.
_SESSION_LOST_RE = re.compile(
    r"no conversation found|no rollout found|session .{0,60}not found|not found.{0,40}session|"
    r"invalid session identifier|error resuming session|no sessions found", re.I)
# CLI chat folders and the sessions the CLIs keep about them.
_CHATS_DIR = os.path.join(os.path.realpath(os.path.dirname(_DB_PATH)), ".runtime", "chats")


def forget_cli_chat(chat_id: str, user: str | None = None) -> None:
    """Remove what a deleted chat left behind: its working folder and the
    Claude session files kept for that folder."""
    if not _CHAT_ID_RE.fullmatch(str(chat_id or "")):
        return
    folder = os.path.join(_CHATS_DIR, chat_id)
    if user:
        projects = os.path.join(_home_for(user), ".claude", "projects", re.sub(r"[^a-zA-Z0-9]", "-", folder))
        shutil.rmtree(projects, ignore_errors=True)
    shutil.rmtree(folder, ignore_errors=True)

_IMAGE_CLIS = {"claude-cli", "codex-cli"}
# CLIs that carry their own shell/file/web tools and can use them in full access.
_NATIVE_TOOL_CLIS = {"claude-cli", "gemini-cli", "codex-cli"}

_INSPECT_TOOL = {
    "type": "function",
    "function": {
        "name": "inspect_server",
        "description": "Run any shell command needed to inspect the server. Read-only rule: never use it to change server state.",
        "parameters": {
            "type": "object",
            "properties": {
                "command": {"type": "string", "description": "Any command that only reads or inspects server state."},
                "reason": {"type": "string", "description": "A short explanation of what is being inspected."},
            },
            "required": ["command"],
        },
    },
}


def _apps_hub_user(token: str | None):
    hub = sys.modules.get("backend.apphub")
    return hub.get_pub_session(token) if hub and token else None


def _is_apps_hub_admin(token: str | None) -> bool:
    user = _apps_hub_user(token)
    return bool(user and user.get("is_admin"))


def _server_tools(is_admin: bool, exec_enabled: bool) -> list:
    if not is_admin:
        return []
    return list(_TOOLS) if exec_enabled else [_INSPECT_TOOL]


def _managed_ssh_prompt() -> str:
    command = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "..", "bin", "mvmssh"))
    if not os.access(command, os.X_OK):
        return ""
    return (
        "A reference like 'mvmssh VPS 2' identifies an outgoing SSH connection in mvmOS. "
        "When asked to inspect or perform a task on that connection, use the existing server command channel with "
        f"{shlex.quote(command)} 'VPS 2' -- 'REMOTE_COMMAND'. Replace 'VPS 2' with the requested name or ID, "
        "and quote each as one shell argument. The helper resolves the connection for the Linux account running "
        "the command and applies the saved access schedule. If it reports an error, relay it without trying another "
        "SSH destination or Linux account."
    )


def _access_prompt(is_admin: bool, exec_enabled: bool, project: dict = None) -> str:
    if not is_admin:
        return (
            "You are a general AI assistant. You have no access to this server, its files, "
            "shell, environment, configuration, databases, services, or private data. Never "
            "claim that you inspected or can inspect them. Only use explicitly provided app "
            "API tools, if any; those are scoped to the current user's own data."
        )
    if exec_enabled:
        prompt = (
            "You are mvmAI assisting an Apps Hub administrator. You may inspect the server with "
            "inspect_server and may request shell execution with run_command. Use tools when a "
            "server fact is needed; do not invent server state."
        )
        if ssh_prompt := _managed_ssh_prompt():
            prompt += "\n\n" + ssh_prompt
    else:
        prompt = (
            "You are mvmAI assisting a trusted Apps Hub administrator with server access. READ-ONLY "
            "RULE: use inspect_server and commands only to inspect the server. Do not create, edit, "
            "delete, install, restart, stop, or otherwise change anything. Do not invent server state."
        )
    if project:
        prompt += "\n\n" + project_context_block(project)
    return prompt


def _trusted_messages(messages: list, access_prompt: str) -> list:
    """Discard caller-supplied system roles and install the access policy here."""
    out = [{"role": "system", "content": access_prompt}]
    for message in messages:
        role = message.get("role")
        if role == "summary" and message.get("content"):
            out.append({"role": "user", "content": f"[Conversation summary]:\n{message['content']}"})
        elif role in ("user", "assistant", "tool"):
            clean = {key: message[key] for key in ("role", "content", "tool_calls", "tool_call_id", "name") if key in message}
            out.append(clean)
    return out


def _run_readonly_command(command: str, cwd: str | None = None) -> dict:
    cmd = command.strip()
    if not cmd:
        raise ValueError("Empty command")
    try:
        proc = subprocess.run(["/bin/bash", "-lc", cmd], capture_output=True, text=True, timeout=120, cwd=cwd)
        return {"stdout": proc.stdout[-20000:], "stderr": proc.stderr[-20000:], "code": proc.returncode}
    except subprocess.TimeoutExpired:
        return {"stdout": "", "stderr": "Read-only command timed out after 120s", "code": 124}


# ── Endpoints ───────────────────────────────────────────────────────────────────
@router.get("/providers")
async def list_providers(session=Depends(get_current_session)):
    out = [{"id": k, **{x: v[x] for x in ("name", "base_url", "needs_key", "default_model")}} for k, v in PROVIDERS.items()]
    return JSONResponse({"providers": out})


@router.get("/status")
async def status(session=Depends(get_current_session)):
    """Report current config without leaking the key."""
    cfg = _read_cfg()
    pid, base_url, api_key, model = _resolve_provider(cfg)
    return JSONResponse({
        "provider": pid,
        "model": model,
        "base_url": base_url,
        "has_key": bool(api_key) or not PROVIDERS.get(pid, {}).get("needs_key", True),
        "exec_enabled": bool(cfg.get("exec_enabled")),
        "exec_auto": bool(cfg.get("exec_auto")),
    })


@router.get("/access")
async def access(x_pub_token: str = Header(default=None), session=Depends(get_current_session)):
    user = _apps_hub_user(x_pub_token)
    return JSONResponse({"apps_hub_logged_in": bool(user), "is_admin": bool(user and user.get("is_admin"))})


@router.post("/migrate-history")
async def migrate_history(x_pub_token: str = Header(default=None), session=Depends(get_current_session)):
    """Move legacy shared desktop chats into the signed-in admin's Apps Hub history.

    Legacy chats have no owner field, so only an Apps Hub admin may claim them.
    Stable prefixed ids make the migration idempotent on every desktop launch.
    """
    user = _apps_hub_user(x_pub_token)
    if not user:
        return JSONResponse({"error": "apps_hub_login_required"}, status_code=401)
    if not user.get("is_admin"):
        return JSONResponse({"ok": True, "migrated": 0})
    migrated = 0
    with sqlite3.connect(_DB_PATH) as conn:
        conn.row_factory = sqlite3.Row
        tables = {row[0] for row in conn.execute("SELECT name FROM sqlite_master WHERE type='table'")}
        if not {"sessions", "messages", "pub_sessions", "pub_messages"}.issubset(tables):
            return JSONResponse({"ok": True, "migrated": 0})
        for legacy in conn.execute("SELECT id,title,created_at,updated_at FROM sessions ORDER BY created_at"):
            target_id = f"desktop-{legacy['id']}"
            existing = conn.execute("SELECT user_id FROM pub_sessions WHERE id=?", (target_id,)).fetchone()
            if existing:
                continue
            conn.execute(
                "INSERT INTO pub_sessions (id,user_id,title,created_at,updated_at) VALUES (?,?,?,?,?)",
                (target_id, user["id"], legacy["title"] or "New chat", legacy["created_at"] or 0, legacy["updated_at"] or 0),
            )
            rows = conn.execute("SELECT role,content FROM messages WHERE session_id=? ORDER BY id", (legacy["id"],)).fetchall()
            for seq, row in enumerate(rows):
                try:
                    message = json.loads(row["content"])
                except Exception:
                    message = {"role": row["role"], "content": row["content"]}
                conn.execute(
                    "INSERT INTO pub_messages (session_id,role,content,tool_call_id,tool_calls,seq) VALUES (?,?,?,?,?,?)",
                    (
                        target_id,
                        message.get("role") or row["role"],
                        message.get("content"),
                        message.get("tool_call_id"),
                        json.dumps(message.get("tool_calls")) if message.get("tool_calls") else None,
                        seq,
                    ),
                )
            migrated += 1
        conn.commit()
    return JSONResponse({"ok": True, "migrated": migrated})


class ModelsRequest(BaseModel):
    provider: str = ""
    api_key: str = ""
    base_url: str = ""


@router.post("/models")
async def list_models(body: ModelsRequest, session=Depends(get_current_session)):
    """Fetch available models from the configured (or provided) provider."""
    return await _list_provider_models(body, _read_cfg())


async def _list_provider_models(body: ModelsRequest, cfg: dict):
    pid = body.provider or cfg.get("provider", "gemini")
    meta = PROVIDERS.get(pid, PROVIDERS["custom"])
    base_url = body.base_url or cfg.get("base_url") or meta["base_url"]
    if base_url and not base_url.endswith("/"):
        base_url += "/"
    api_key = body.api_key or cfg.get(f"api_key_{pid}") or cfg.get("api_key", "")

    if not base_url:
        return JSONResponse({"error": "No base URL — pick a provider first."}, status_code=400)

    headers = {}
    if api_key:
        headers["Authorization"] = f"Bearer {api_key}"

    url = base_url + "models"
    try:
        async with httpx.AsyncClient(timeout=15) as client:
            r = await client.get(url, headers=headers)
        if r.status_code >= 400:
            try:
                detail = r.json().get("error", {}).get("message") or r.text[:300]
            except Exception:
                detail = r.text[:300]
            return JSONResponse({"error": f"Provider error ({r.status_code}): {detail}"}, status_code=r.status_code)
        data = r.json()
        # Standard OpenAI format: {"data": [{"id": "model-name", ...}]}
        models = sorted([m["id"] for m in data.get("data", []) if m.get("id")])
        return JSONResponse({"models": models})
    except httpx.ConnectError:
        return JSONResponse({"error": f"Cannot reach {base_url}"}, status_code=502)
    except Exception as e:
        return JSONResponse({"error": str(e)}, status_code=502)


class ChatRequest(BaseModel):
    messages: list
    tools_enabled: bool = True
    project_id: str | None = None
    section_id: str | None = None


@router.post("/chat")
async def chat(body: ChatRequest, x_pub_token: str = Header(default=None), session=Depends(get_current_session)):
    cfg = _read_cfg()
    pid, base_url, api_key, model = _resolve_provider(cfg)
    if not base_url:
        return JSONResponse({"error": "No provider configured. Open settings and pick a provider."}, status_code=400)
    if PROVIDERS.get(pid, {}).get("needs_key", True) and not api_key:
        return JSONResponse({"error": "No API key set. Open settings and enter your API key."}, status_code=400)

    headers = {"Content-Type": "application/json"}
    if api_key:
        headers["Authorization"] = f"Bearer {api_key}"

    url = base_url + "chat/completions"

    exec_enabled = bool(cfg.get("exec_enabled"))
    is_admin = _is_apps_hub_admin(x_pub_token)
    project = apply_section(_get_project(body.project_id), body.section_id) if is_admin else None
    tools = _server_tools(is_admin, exec_enabled) if body.tools_enabled else []
    messages = _trusted_messages(body.messages, _access_prompt(is_admin, exec_enabled, project))

    async def _post(with_tools: bool):
        p = {"model": model, "messages": messages}
        if with_tools:
            p["tools"] = tools
            p["tool_choice"] = "auto"
        async with httpx.AsyncClient(timeout=120) as client:
            return await client.post(url, headers=headers, json=p)

    try:
        r = await _post(bool(tools))
        # some models/providers don't support tool use — retry without tools
        if r.status_code == 404 and tools and "tool" in r.text.lower():
            r = await _post(False)
    except httpx.ConnectError:
        return JSONResponse({"error": f"Cannot reach provider at {base_url}"}, status_code=502)
    except Exception as e:
        return JSONResponse({"error": str(e)}, status_code=502)

    if r.status_code >= 400:
        detail = r.text
        try:
            j = r.json()
            detail = j.get("error", {}).get("message") or j.get("error") or detail
        except Exception:
            pass
        return JSONResponse({"error": f"Provider error ({r.status_code}): {detail}"}, status_code=r.status_code)

    try:
        data = r.json()
        msg = data["choices"][0]["message"]
    except Exception:
        return JSONResponse({"error": "Unexpected provider response"}, status_code=502)
    return JSONResponse({"message": msg})


class ExecRequest(BaseModel):
    command: str
    confirmed: bool = False
    project_id: str | None = None
    section_id: str | None = None


@router.post("/exec")
async def exec_command(body: ExecRequest, x_pub_token: str = Header(default=None), session=Depends(get_current_session)):
    if not _is_apps_hub_admin(x_pub_token):
        return JSONResponse({"error": "forbidden"}, status_code=403)
    cfg = _read_cfg()
    exec_enabled = bool(cfg.get("exec_enabled"))
    exec_auto = bool(cfg.get("exec_auto"))
    cmd = body.command.strip()
    if not cmd:
        return JSONResponse({"error": "Empty command"}, status_code=400)

    if not exec_enabled:
        return JSONResponse({
            "blocked": True,
            "is_dangerous": False,
            "reason": "Command execution is turned off. Turn it on from the exec toggle in the chat sidebar.",
        })

    danger = _is_dangerous(cmd)
    needs_confirm = not exec_auto
    if needs_confirm and not body.confirmed:
        return JSONResponse({"pending": True, "is_dangerous": danger})

    # Run with the privileges of the logged-in mvmOS user, exactly like the core
    # terminal (backend/terminal.py): uvicorn is root so it can drop down to the
    # session's effective_user via runuser. Never run app commands as root unless
    # the user actually logged in as root.
    eu = (session or {}).get("effective_user", "root")
    needs_sudo = os.geteuid() != 0

    project_cwd = resolve_project_cwd(body.project_id, body.section_id)
    # `runuser -l`/`sudo runuser -l` simulate a fresh login and land in the
    # target user's home regardless of subprocess's own cwd — a plain cwd=
    # override is silently ignored for those two branches, so the only
    # reliable way to scope the command to a project is to cd inside it.
    run_cmd = f"cd {shlex.quote(project_cwd)} && {cmd}" if project_cwd else cmd

    if needs_sudo:
        wrapped = ["sudo", "runuser", "-l", eu, "-c", run_cmd]
    elif eu and eu != "root":
        wrapped = ["runuser", "-l", eu, "-c", run_cmd]
    else:
        wrapped = ["/bin/bash", "-lc", run_cmd]
    try:
        home = pwd.getpwnam(eu).pw_dir
    except KeyError:
        home = "/root"

    try:
        proc = await asyncio.to_thread(
            subprocess.run,
            wrapped, capture_output=True, text=True, timeout=120,
            cwd=project_cwd or home, env={**os.environ, "HOME": home, "USER": eu, "LOGNAME": eu},
        )
        return JSONResponse({
            "stdout": proc.stdout[-20000:],
            "stderr": proc.stderr[-20000:],
            "code": proc.returncode,
            "is_dangerous": danger,
        })
    except subprocess.TimeoutExpired:
        return JSONResponse({"stdout": "", "stderr": "Command timed out after 120s", "code": 124, "is_dangerous": danger})
    except Exception as e:
        return JSONResponse({"stdout": "", "stderr": str(e), "code": 1, "is_dangerous": danger})


class InspectRequest(BaseModel):
    command: str
    reason: str = ""
    project_id: str | None = None
    section_id: str | None = None


@router.post("/inspect")
async def inspect_server(body: InspectRequest, x_pub_token: str = Header(default=None), session=Depends(get_current_session)):
    if not _is_apps_hub_admin(x_pub_token):
        return JSONResponse({"error": "forbidden"}, status_code=403)
    try:
        result = await asyncio.to_thread(_run_readonly_command, body.command, resolve_project_cwd(body.project_id))
        return JSONResponse({"result": result})
    except Exception as exc:
        return JSONResponse({"error": str(exc)}, status_code=400)


# ── Projects (admin-only) ────────────────────────────────────────────────────

class ProjectCreateBody(BaseModel):
    name: str
    path: str = ""
    instructions: str = ""
    instructions_file: str = ""
    sections: list | None = None
    main_name: str = ""
    main_locked_branch: str = ""
    remote: dict | None = None


class ProjectUpdateBody(BaseModel):
    name: str | None = None
    path: str | None = None
    instructions: str | None = None
    instructions_file: str | None = None
    sections: list | None = None
    main_name: str | None = None
    main_locked_branch: str | None = None
    remote: dict | None = None


@router.get("/projects")
async def projects_list(x_pub_token: str = Header(default=None), session=Depends(get_current_session)):
    if not _is_apps_hub_admin(x_pub_token):
        return JSONResponse({"error": "forbidden"}, status_code=403)
    return JSONResponse({"projects": list_projects()})


@router.post("/projects")
async def projects_create(body: ProjectCreateBody, x_pub_token: str = Header(default=None), session=Depends(get_current_session)):
    if not _is_apps_hub_admin(x_pub_token):
        return JSONResponse({"error": "forbidden"}, status_code=403)
    try:
        project = create_project(body.name, body.path, body.instructions, body.instructions_file, body.sections, body.main_name,
                                 body.remote, remote_owner=session.get("effective_user"), main_locked_branch=body.main_locked_branch)
    except ValueError as exc:
        return JSONResponse({"error": str(exc)}, status_code=400)
    return JSONResponse({"project": project})


@router.patch("/projects/{project_id}")
async def projects_update(project_id: str, body: ProjectUpdateBody, x_pub_token: str = Header(default=None), session=Depends(get_current_session)):
    if not _is_apps_hub_admin(x_pub_token):
        return JSONResponse({"error": "forbidden"}, status_code=403)
    try:
        project = update_project(project_id, body.name, body.path, body.instructions, body.instructions_file, body.sections, body.main_name,
                                 body.remote, remote_owner=session.get("effective_user"), main_locked_branch=body.main_locked_branch)
    except ValueError as exc:
        return JSONResponse({"error": str(exc)}, status_code=400)
    return JSONResponse({"project": project})


@router.delete("/projects/{project_id}")
async def projects_delete(project_id: str, x_pub_token: str = Header(default=None), session=Depends(get_current_session)):
    if not _is_apps_hub_admin(x_pub_token):
        return JSONResponse({"error": "forbidden"}, status_code=403)
    delete_project(project_id)
    return JSONResponse({"ok": True})


@router.get("/projects/{project_id}/git-status")
async def projects_git_status(project_id: str, section_id: str | None = None, x_pub_token: str = Header(default=None), session=Depends(get_current_session)):
    if not _is_apps_hub_admin(x_pub_token):
        return JSONResponse({"error": "forbidden"}, status_code=403)
    project = apply_section(_get_project(project_id), section_id)
    if not project:
        return JSONResponse({"error": "Project not found"}, status_code=404)
    return JSONResponse(await asyncio.to_thread(project_git_status, project["path"]))


@router.get("/browse")
async def browse_dirs(path: str = "/", x_pub_token: str = Header(default=None), session=Depends(get_current_session)):
    if not _is_apps_hub_admin(x_pub_token):
        return JSONResponse({"error": "forbidden"}, status_code=403)
    target = os.path.realpath(path or "/")
    if not os.path.isdir(target):
        return JSONResponse({"error": "Not a directory"}, status_code=400)
    try:
        dirs, files = [], []
        for name in sorted(os.listdir(target)):
            if name.startswith("."):
                continue
            full = os.path.join(target, name)
            if os.path.isdir(full):
                dirs.append(name)
            elif os.path.isfile(full):
                files.append(name)
    except PermissionError:
        return JSONResponse({"error": "Permission denied"}, status_code=403)
    parent = os.path.dirname(target.rstrip("/")) or "/"
    return JSONResponse({"path": target, "parent": parent if target != "/" else None, "dirs": dirs, "files": files})


# ── CLI providers ────────────────────────────────────────────────────────────────
CLI_PROVIDERS = [
    {"id": "claude-cli",  "name": "Claude CLI",  "cmd": "claude",  "args": ["--print"], "supports_model": True,  "model_choices": ["fable", "opus", "sonnet", "haiku"], "model_discovery": "claude", "reasoning_efforts": ["low", "medium", "high", "xhigh", "max"]},
    {"id": "gemini-cli",  "name": "Gemini CLI",  "cmd": "gemini",  "args": ["--prompt"], "supports_model": True,  "model_choices": []},
    {"id": "ollama-cli",  "name": "Ollama CLI",  "cmd": "ollama",  "args": ["run"],      "supports_model": True,  "model_choices": [], "model_discovery": "ollama"},
    {"id": "sgpt-cli",    "name": "shell-gpt",   "cmd": "sgpt",    "args": [],           "supports_model": False, "model_hint": "", "model_choices": []},
    {"id": "aichat-cli",  "name": "aichat",      "cmd": "aichat",  "args": [],           "supports_model": False, "model_hint": "", "model_choices": []},
    {"id": "llm-cli",     "name": "llm",         "cmd": "llm",     "args": [],           "supports_model": False, "model_hint": "", "model_choices": []},
    {"id": "gpt4all-cli", "name": "GPT4All CLI", "cmd": "gpt4all", "args": [],           "supports_model": False, "model_hint": "", "model_choices": []},
    {"id": "codex-cli",   "name": "Codex CLI",   "cmd": "codex",   "args": [],           "supports_model": True,  "model_choices": [], "model_discovery": "codex", "reasoning_efforts": ["none", "minimal", "low", "medium", "high", "xhigh", "max", "ultra"]},
    {"id": "mods-cli",    "name": "mods",        "cmd": "mods",    "args": [],           "supports_model": False, "model_hint": "", "model_choices": []},
    {"id": "tgpt-cli",    "name": "tgpt",        "cmd": "tgpt",    "args": [],           "supports_model": False, "model_hint": "", "model_choices": []},
]


# CLI providers only understand plain text, so the centrally authorized tool
# list is described in the prompt and a fenced reply block is translated back
# into the same tool-call shape used by HTTP providers.
_CLI_TOOL_CALL_RE = re.compile(r"```mvmai_tool_call\s*\n(.*?)```", re.DOTALL)


def _cli_tool_instructions(tools: list) -> str:
    lines = ["You can call the following tools:"]
    for spec in tools:
        fn = spec["function"]
        props = (fn.get("parameters") or {}).get("properties") or {}
        args_desc = ", ".join(f"{k} ({v.get('type', 'string')})" for k, v in props.items())
        lines.append(f"- {fn['name']}: {fn['description']} Arguments: {args_desc}.")
    lines.append(
        "To call it, output ONLY a fenced code block labeled mvmai_tool_call containing a JSON "
        "object with \"name\" and \"arguments\" keys, e.g.:\n"
        "```mvmai_tool_call\n{\"name\": \"tool_name\", \"arguments\": {}}\n```\n"
        "When the request needs several calls that do not depend on each other's results, such as "
        "adding several entries, put one such block per call in the same reply, so the user reviews "
        "and saves them together instead of one reply at a time. "
        "Only include those blocks when you actually want to call a tool. Otherwise just answer normally in plain text."
    )
    return "\n".join(lines)


def _resolve_os_user(explicit: str | None) -> str:
    """Return the OS username whose home/PATH/credentials CLI providers
    should run with. The backend service runs as root, but the authenticated
    mvmOS session can explicitly belong to root or to a non-root OS user. Its
    user must always win so CLI discovery, credentials and execution all use
    the same account that logged into the desktop.

    Prefers an explicit OS session (the caller's own mvmOS desktop login,
    passed in as `session["effective_user"]`); falls back to the machine's
    primary human login only when no OS session is available, since
    installations are typically single-user.
    """
    if explicit:
        return explicit
    try:
        candidates = sorted(
            (u for u in pwd.getpwall() if u.pw_uid >= 1000 and u.pw_shell not in ("/usr/sbin/nologin", "/bin/false", "")),
            key=lambda u: u.pw_uid,
        )
        if candidates:
            return candidates[0].pw_name
    except Exception:
        pass
    return "root"


def _home_for(eu: str) -> str:
    try:
        return pwd.getpwnam(eu).pw_dir
    except KeyError:
        return "/root"


# The chat turn a CLI process belongs to, so the user's Stop can kill it:
# a dict {"procs": [...], "stopped": bool} set by the caller of the turn.
CHAT_TURN = contextvars.ContextVar("mvmai_chat_turn", default=None)
# Set while another app asks a question which needs current facts: the CLI may
# then search the web and nothing else (no shell, no files).
WEB_SEARCH = contextvars.ContextVar("mvmai_web_search", default=False)


def kill_process(proc) -> None:
    """Kill a CLI process together with everything it started."""
    try:
        os.killpg(proc.pid, signal.SIGKILL)
    except (ProcessLookupError, PermissionError, OSError):
        pass


def _record_turn_event(turn, line):
    """Expose public messages/tool activity only, never reasoning or raw CLI metadata."""
    try:
        event = json.loads(line)
    except (ValueError, TypeError):
        return
    if not isinstance(event, dict):
        return
    kind = event.get("type")
    item = event.get("item") or {}
    public = None
    if kind in ("item.started", "item.updated", "item.completed") and isinstance(item, dict):
        item_type = item.get("type")
        key = str(item.get("id") or "message")[:120]
        if item_type == "agent_message":
            public = {"key": key, "kind": "message", "text": str(item.get("text") or "")[:12000]}
        elif item_type in ("command_execution", "file_change", "mcp_tool_call", "web_search"):
            label = item.get("command") or item.get("tool") or item.get("query") or ""
            if item_type == "file_change":
                label = ", ".join(str(change.get("path") or "") for change in (item.get("changes") or []) if isinstance(change, dict))
            public = {"key": key, "kind": "tool", "text": str(label)[:2000],
                      "status": "done" if kind == "item.completed" else "running",
                      "output": str(item.get("aggregated_output") or "")[-4000:]}
    elif kind in ("assistant", "user", "stream_event"):
        _record_claude_event(turn, event)
        return
    if public and public.get("text"):
        _append_turn_event(turn, public)


def _claude_tool_progress(turn, block):
    tools = turn.setdefault("claude_tools", {})
    key = str(block.get("id") or "")[:120]
    if not key:
        return
    previous = tools.get(key, {})
    arguments = block.get("input") or {}
    if not isinstance(arguments, dict):
        return
    command = arguments.get("command")
    text = (command if isinstance(command, str) and command else
            json.dumps(arguments, ensure_ascii=False, indent=2) if arguments else str(block.get("name") or "Tool"))
    progress = {"key": key, "kind": "tool", "text": text[:12000],
                "language": "bash" if command else "json" if arguments else "text",
                "status": previous.get("status", "running"), "output": previous.get("output", "")}
    tools[key] = progress
    while len(tools) > 100:
        del tools[next(iter(tools))]
    _append_turn_event(turn, progress)


def _record_claude_event(turn, event):
    """Claude streams public text and tool JSON separately from reasoning."""
    kind = event.get("type")
    if kind == "stream_event":
        frame = event.get("event") or {}
        if not isinstance(frame, dict):
            return
        frame_type = frame.get("type")
        if frame_type == "message_start":
            turn["claude_stream"] = {"id": str((frame.get("message") or {}).get("id") or "assistant"), "blocks": {}}
            return
        stream = turn.setdefault("claude_stream", {"id": "assistant", "blocks": {}})
        index = frame.get("index")
        if not isinstance(index, int) or not 0 <= index < 100:
            return
        if frame_type == "content_block_start":
            block = frame.get("content_block") or {}
            if block.get("type") in ("text", "tool_use"):
                stream["blocks"][index] = dict(block)
            return
        block = stream["blocks"].get(index)
        if not block:
            return
        delta = frame.get("delta") or {}
        if frame_type == "content_block_delta" and block.get("type") == "text" and delta.get("type") == "text_delta":
            block["text"] = (block.get("text", "") + str(delta.get("text") or ""))[:12000]
            if block["text"]:
                _append_turn_event(turn, {"key": stream["id"] + ":" + str(index), "kind": "message", "text": block["text"]})
        elif frame_type == "content_block_delta" and block.get("type") == "tool_use" and delta.get("type") == "input_json_delta":
            # Do not publish incomplete JSON or retain arbitrarily large inputs.
            block["partial"] = (block.get("partial", "") + str(delta.get("partial_json") or ""))[:64000]
        elif frame_type == "content_block_stop" and block.get("type") == "tool_use":
            if block.get("partial"):
                try:
                    block["input"] = json.loads(block["partial"])
                except ValueError:
                    return
            _claude_tool_progress(turn, block)
        return
    message = event.get("message") or {}
    blocks = message.get("content") or []
    if not isinstance(blocks, list):
        return
    for index, block in enumerate(blocks):
        if not isinstance(block, dict):
            continue
        block_type = block.get("type")
        if kind == "assistant" and block_type == "text" and block.get("text"):
            _append_turn_event(turn, {"key": str(message.get("id") or "assistant") + ":" + str(index),
                                      "kind": "message", "text": str(block["text"])[:12000]})
        elif kind == "assistant" and block_type == "tool_use":
            _claude_tool_progress(turn, block)
        elif kind == "user" and block_type == "tool_result":
            key = str(block.get("tool_use_id") or "")[:120]
            previous = turn.get("claude_tools", {}).get(key)
            if not previous:
                continue
            content = block.get("content") or ""
            if isinstance(content, list):
                content = "\n".join(str(b.get("text") or "") for b in content if isinstance(b, dict) and b.get("type") == "text")
            if not isinstance(content, str):
                continue
            progress = {**previous, "status": "done", "output": content[-4000:]}
            turn["claude_tools"][key] = progress
            _append_turn_event(turn, progress)


def _append_turn_event(turn, event):
    lock = turn.setdefault("events_lock", threading.Lock())
    with lock:
        turn["event_seq"] = turn.get("event_seq", 0) + 1
        event = {**event, "seq": turn["event_seq"]}
        events = turn.setdefault("events", [])
        events.append(event)
        # Bounded per-turn storage; repeated polls never grow it.
        del events[:-100]


def _run_turn_process(cmd, input=None, timeout=None, output_callback=None, **kw):
    """subprocess.run for a chat turn's CLI, in its own process group and
    registered with the turn, so Stop ends it instead of letting it finish."""
    kw.pop("capture_output", None)
    turn = CHAT_TURN.get()
    with subprocess.Popen(cmd, stdin=subprocess.PIPE if input is not None else subprocess.DEVNULL,
                          stdout=subprocess.PIPE, stderr=subprocess.PIPE, start_new_session=True, **kw) as proc:
        if turn is not None:
            turn["procs"].append(proc)
            if turn.get("stopped"):
                kill_process(proc)
        if output_callback is None and turn is None:
            try:
                out, err = proc.communicate(input, timeout=timeout)
            except subprocess.TimeoutExpired:
                kill_process(proc)
                proc.communicate()
                raise
        else:
            # Drain both pipes concurrently, retaining the complete output for
            # the existing reply parser while an optional observer sees lines.
            chunks = {"stdout": [], "stderr": []}
            def read_pipe(stream, name):
                for line in iter(stream.readline, "" if kw.get("text") else b""):
                    chunks[name].append(line)
                    if turn is not None and name == "stdout":
                        turn["activity_seq"] = turn.get("activity_seq", 0) + 1
                        turn["last_activity"] = time.monotonic()
                        try:
                            _record_turn_event(turn, line)
                        except Exception:
                            logging.getLogger(__name__).exception("mvmAI live activity observer failed")
                    if output_callback is None:
                        continue
                    try:
                        output_callback({"type": "output", "stream": name, "text": line})
                    except Exception:
                        logging.getLogger(__name__).exception("mvmAI output observer failed")
            readers = [threading.Thread(target=read_pipe, args=(getattr(proc, name), name), daemon=True)
                       for name in ("stdout", "stderr")]
            for reader in readers:
                reader.start()
            try:
                if input is not None:
                    try:
                        proc.stdin.write(input)
                        proc.stdin.close()
                    except BrokenPipeError:
                        pass
                proc.wait(timeout=timeout)
            except subprocess.TimeoutExpired:
                kill_process(proc)
                proc.wait()
                raise
            finally:
                for reader in readers:
                    reader.join()
            empty = "" if kw.get("text") else b""
            out, err = (empty.join(chunks[name]) for name in ("stdout", "stderr"))
        return subprocess.CompletedProcess(cmd, proc.returncode, out, err)


def _wrap_as_user(argv: list[str], eu: str) -> list[str]:
    """Prefix argv to run as OS user `eu`, dropping root the same way /exec
    does — `runuser` needs root itself, hence the `sudo` branch when this
    process isn't already root. Uses direct argv (no `-l`, no shell `-c`)
    so an arbitrary chat prompt in argv never passes through a shell."""
    if not eu or eu == "root":
        return argv
    try:
        if pwd.getpwuid(os.geteuid()).pw_name == eu:
            return argv      # already that account, nothing to switch to
    except KeyError:
        pass
    if os.geteuid() == 0:
        return ["runuser", "-u", eu, "--"] + argv
    return ["sudo", "runuser", "-u", eu, "--"] + argv


def _cli_search_path(home: str) -> str:
    """Return PATH plus common per-user CLI install locations.

    Services do not load interactive shell startup files, so tools installed by
    Codex, npm, nvm, pnpm, Bun, Volta, asdf, or mise may be available in a
    terminal but absent from the service's PATH.
    """
    env_paths = [
        os.environ.get("NVM_BIN"),
        os.environ.get("PNPM_HOME"),
        os.path.join(os.environ["BUN_INSTALL"], "bin") if os.environ.get("BUN_INSTALL") else None,
        os.path.join(os.environ["VOLTA_HOME"], "bin") if os.environ.get("VOLTA_HOME") else None,
        os.path.join(os.environ["NPM_CONFIG_PREFIX"], "bin") if os.environ.get("NPM_CONFIG_PREFIX") else None,
    ]
    user_paths = [
        os.path.join(home, ".local", "bin"),
        os.path.join(home, "bin"),
        os.path.join(home, ".npm-global", "bin"),
        os.path.join(home, ".local", "share", "pnpm"),
        os.path.join(home, ".bun", "bin"),
        os.path.join(home, ".volta", "bin"),
        os.path.join(home, ".asdf", "shims"),
        os.path.join(home, ".local", "share", "mise", "shims"),
    ]
    nvm_paths = sorted(glob(os.path.join(home, ".nvm", "versions", "node", "*", "bin")), reverse=True)
    system_paths = os.environ.get("PATH", "").split(os.pathsep)

    # Keep the first occurrence so an explicitly configured PATH still wins.
    return os.pathsep.join(dict.fromkeys(p for p in system_paths + env_paths + user_paths + nvm_paths if p))


def _cli_environment(eu, home, *, personal=False):
    if personal:
        # A service-level API key or config-directory override would select
        # another account even when the child runs under the right Linux UID.
        env = {key: value for key, value in os.environ.items()
               if key in {"LANG", "TERM", "TZ"} or key.startswith("LC_")}
    else:
        env = dict(os.environ)
    return {**env, "HOME": home, "USER": eu, "LOGNAME": eu, "PATH": _cli_search_path(home)}


def _which(cmd: str, home: str) -> str | None:
    try:
        path = _cli_search_path(home)
        if home != "/root":
            # An account runs its own copy first and cannot start the private
            # folder of another one (root's, or a different user's).
            own = home.rstrip("/") + "/"
            entries = path.split(os.pathsep)
            path = os.pathsep.join(
                [e for e in entries if e.startswith(own)] +
                [e for e in entries if not e.startswith(own) and not e.startswith(("/root", "/home/"))])
        return shutil.which(cmd, path=path)
    except Exception:
        return None


def _linux_accounts() -> list[str]:
    """Real OS accounts a CLI chat may run as: root plus the login users."""
    names = ["root"]
    try:
        names.extend(
            u.pw_name for u in sorted(pwd.getpwall(), key=lambda item: item.pw_uid)
            if 1000 <= u.pw_uid < 60000 and not u.pw_shell.endswith(("nologin", "false")) and u.pw_shell
        )
    except Exception:
        pass
    return list(dict.fromkeys(names))


def _cli_user_candidates(explicit: str | None = None, configured: str | None = None) -> list[str]:
    """Return real OS accounts that may own a shared CLI login."""
    names = [configured, "root", explicit] + _linux_accounts()
    return list(dict.fromkeys(name for name in names if name))


def _cli_is_logged_in(provider: dict, cmd_bin: str, eu: str, home: str, personal: bool = False) -> bool | None:
    """Check login state without reading or copying credential files."""
    auth_args = {
        "claude-cli": ["auth", "status"],
        "codex-cli": ["login", "status"],
    }.get(provider["id"])
    if auth_args is None:
        return None
    try:
        proc = subprocess.run(
            _wrap_as_user([cmd_bin] + auth_args, eu), capture_output=True, text=True, timeout=10,
            env=_cli_environment(eu, home, personal=personal), stdin=subprocess.DEVNULL,
        )
        return proc.returncode == 0
    except Exception:
        return False


def _resolve_cli_runtime(provider: dict, explicit: str | None = None, persist: bool = False, cfg: dict | None = None):
    """Resolve the executable and account for the selected connection."""
    cfg = _read_cfg() if cfg is None else cfg
    configured = cfg.get(f"cli_user_{provider['id']}")
    if not (isinstance(configured, str) and configured in _linux_accounts()):
        if cfg.get("_personal_connection"):
            return None
        configured = None
    eu = configured or explicit or "root"
    users = _cli_user_candidates(eu)
    own_bins = {u: _which(provider["cmd"], _home_for(u)) for u in users}
    any_bin = next((cmd for cmd in own_bins.values() if cmd), None)
    if not any_bin:
        return None
    return (eu, _home_for(eu), own_bins.get(eu) or any_bin)


def generate_image(prompt: str, aspect: str = "portrait", timeout: int = 240, cfg=None) -> dict:
    """A picture for another app (see images.py): {"data", "mime", "backend"}.
    Raises images.ImageError. Runs outside public-app isolation, because the
    generator may start a CLI as the Linux account that is signed in to it."""
    from backend.app_isolation import release
    with release():
        from backend.apps.mvmai import images
        return images.generate(sys.modules[__name__], prompt, aspect, timeout, cfg=cfg)


def image_listing() -> dict:
    from backend.app_isolation import release
    with release():
        from backend.apps.mvmai import images
        return images.listing(sys.modules[__name__])


def image_status(cfg=None) -> dict:
    """{"available": bool, "backend": id or None} — whether a generator is ready."""
    from backend.app_isolation import release
    with release():
        from backend.apps.mvmai import images
        return images.status(sys.modules[__name__], cfg=cfg)


def _read_cli_usage(provider: str, user: str, home: str, cmd_bin: str,
                    force: bool = False, model: str = ""):
    """Read the selected Linux account's limits outside public-app isolation."""
    from backend.app_isolation import release
    with release():
        from backend.apps.mvmai.usage import read_usage
        return read_usage(sys.modules[__name__], provider, user, home, cmd_bin, force, model)


def _discover_cli_models(provider: dict, cmd_bin: str, eu: str, home: str,
                         reasoning_by_model: dict[str, list[str]] | None = None,
                         model_aliases: dict[str, str] | None = None, *, require_catalog: bool = False) -> list[str] | None:
    discovery = provider.get("model_discovery")
    env = {**os.environ, "HOME": home, "USER": eu, "LOGNAME": eu, "PATH": _cli_search_path(home)}
    try:
        if discovery == "claude":
            # The SDK initialization handshake returns its model picker without a prompt.
            request_id = "mvmai-models"
            request = {"type": "control_request", "request_id": request_id, "request": {"subtype": "initialize"}}
            proc = subprocess.run(
                _wrap_as_user([cmd_bin, "--print", "--verbose", "--input-format", "stream-json",
                               "--output-format", "stream-json", "--no-session-persistence", "--safe-mode",
                               "--setting-sources", "user", "--settings", '{"disableAllHooks":true}',
                               "--strict-mcp-config", "--mcp-config", '{"mcpServers":{}}'], eu),
                input=json.dumps(request) + "\n", capture_output=True, text=True, timeout=8, env=env, cwd=home,
            )
            if proc.returncode == 0:
                options = []
                for line in proc.stdout.splitlines():
                    event = json.loads(line)
                    response = event.get("response") or {}
                    if event.get("type") == "control_response" and response.get("request_id") == request_id:
                        options = (response.get("response") or {}).get("models") or []
                        break
                choices = {}
                for option in options:
                    value = option.get("value")
                    if not isinstance(value, str) or not value:
                        continue
                    alias = "" if value == "default" else value
                    resolved = option.get("resolvedModel")
                    if not isinstance(resolved, str) or not resolved:
                        resolved = value
                    model = value if value.endswith("[1m]") else resolved
                    if model_aliases is not None and model != value:
                        model_aliases[alias] = model
                    if alias:
                        choices[model] = None
                    if reasoning_by_model is not None and "supportsEffort" in option:
                        levels = option.get("supportedEffortLevels") or []
                        if option["supportsEffort"] and not levels:
                            continue
                        supported = [level for level in levels if level in provider["reasoning_efforts"]]
                        reasoning_by_model[alias] = supported
                        reasoning_by_model[model] = supported
                if choices:
                    return list(choices)
        if discovery == "codex":
            proc = subprocess.run(
                _wrap_as_user([cmd_bin, "debug", "models"], eu),
                capture_output=True, text=True, timeout=15, env=env,
            )
            if proc.returncode != 0:
                return None if require_catalog else []
            data = json.loads(proc.stdout)
            models = {
                model["slug"]: model for model in data.get("models", [])
                if model.get("slug") and model.get("visibility") != "hide"
            }
            if reasoning_by_model is not None:
                supported = provider["reasoning_efforts"]
                for slug, model in models.items():
                    if "supported_reasoning_levels" in model:
                        reasoning_by_model[slug] = [
                            level["effort"] for level in model["supported_reasoning_levels"] or []
                            if level.get("effort") in supported
                        ]
            return list(models)
        if discovery == "ollama":
            proc = subprocess.run(
                _wrap_as_user([cmd_bin, "list"], eu),
                capture_output=True, text=True, timeout=10, env=env,
            )
            if proc.returncode != 0:
                return None if require_catalog else []
            lines = [line.split() for line in proc.stdout.splitlines() if line.strip()]
            return list(dict.fromkeys(parts[0] for parts in lines if parts and parts[0].upper() != "NAME"))
    except Exception:
        pass
    return None if require_catalog else list(provider.get("model_choices") or [])


def _detected_cli_providers(eu: str):
    detected = []
    for provider in CLI_PROVIDERS:
        runtime = _resolve_cli_runtime(provider, eu)
        if not runtime:
            continue
        cli_user, home, cmd_bin = runtime
        item = dict(provider)
        aliases = {}
        item["model_choices"] = _discover_cli_models(provider, cmd_bin, cli_user, home, model_aliases=aliases)
        item["model_aliases"] = aliases
        item["models_dynamic"] = bool(provider.get("model_discovery"))
        item.pop("model_discovery", None)
        detected.append(item)
    return detected


# CLIs with no auth-status command keep their login in a folder of the
# account's home; only its presence is checked, never its contents.
_CLI_HOME_MARKER = {"gemini-cli": ".gemini"}


def _cli_usable_accounts() -> dict:
    """For each CLI provider, the OS accounts it can really run as: the CLI
    is installed for the account and, where the CLI can tell, logged in."""
    from concurrent.futures import ThreadPoolExecutor
    accounts = _linux_accounts()
    jobs = []
    for provider in CLI_PROVIDERS:
        for eu in accounts:
            home = _home_for(eu)
            cmd_bin = _which(provider["cmd"], home)
            if cmd_bin:
                jobs.append((provider, eu, home, cmd_bin))
    with ThreadPoolExecutor(max_workers=8) as pool:
        states = list(pool.map(lambda j: _cli_is_logged_in(j[0], j[3], j[1], j[2]), jobs))
    out = {provider["id"]: [] for provider in CLI_PROVIDERS}
    for (provider, eu, home, _bin), state in zip(jobs, states):
        if state is None and provider["id"] in _CLI_HOME_MARKER:
            state = os.path.isdir(os.path.join(home, _CLI_HOME_MARKER[provider["id"]]))
        if state is not False:
            out[provider["id"]].append(eu)
    return out


@router.get("/image-backends")
async def image_backends(session=Depends(get_current_session)):
    """Which picture generators this server has, for the settings."""
    try:
        return await asyncio.to_thread(image_listing)
    except Exception:
        return {"backends": [], "choice": "auto", "active": None}


@router.get("/cli-users")
async def cli_users(session=Depends(get_current_session)):
    return JSONResponse({"users": _linux_accounts(), "by_cli": await asyncio.to_thread(_cli_usable_accounts)})


@router.get("/cli-providers")
async def cli_providers(session=Depends(get_current_session)):
    eu = _resolve_os_user(session.get("effective_user"))
    return JSONResponse({"cli_providers": await asyncio.to_thread(_detected_cli_providers, eu)})


class CliChatRequest(BaseModel):
    provider_id: str
    messages: list
    # None = read the saved model from cfg (desktop chat, unchanged
    # behavior); an explicit value (including "") lets a caller like the
    # public-page chat pass an already-resolved model without it being
    # silently overwritten by the desktop's own saved model for a
    # different provider.
    model: str | None = None
    # Retained for compatibility with older frontends; access is resolved
    # exclusively from the Apps Hub token and this value is never trusted.
    offer_run_command: bool = False


def _claude_compaction_result(proc, session_id):
    events = []
    for line in proc.stdout.splitlines():
        try:
            event = json.loads(line)
            if isinstance(event, dict) and event.get("session_id") == session_id:
                events.append(event)
        except ValueError:
            continue
    boundary = any(e.get("type") == "system" and e.get("subtype") == "compact_boundary" for e in events)
    success = any(e.get("type") == "result" and e.get("subtype") == "success" and not e.get("is_error") for e in events)
    if proc.returncode or not boundary or not success:
        return JSONResponse({"error": "Claude context compaction was not confirmed."}, status_code=502)
    return JSONResponse({"compacted": True})


async def _run_cli_chat(
    body: CliChatRequest,
    tools: list,
    is_admin: bool,
    exec_enabled: bool,
    exec_auto: bool = False,
    identity_prompt: str = "",
    project: dict = None,
    session: dict | None = None,
    extra_prompt: str = "",
    images: list | None = None,
    cli_resume: dict | None = None,
    output_callback=None,
    native_compact: bool = False,
    cfg: dict | None = None,
    downloads=None,
):
    images = images or []
    provider = next((p for p in CLI_PROVIDERS if p["id"] == body.provider_id), None)
    if not provider:
        return JSONResponse({"error": f"Unknown CLI provider: {body.provider_id}"}, status_code=400)
    effort = (cfg or {}).get("reasoning_effort") or ""
    if effort and effort not in provider.get("reasoning_efforts", ()):
        return JSONResponse({"error": "invalid_reasoning_effort"}, status_code=400)
    runtime = await asyncio.to_thread(_resolve_cli_runtime, provider, (session or {}).get("effective_user"), persist=True, cfg=cfg)
    if not runtime:
        return JSONResponse({"error": f"'{provider['cmd']}' not found in PATH"}, status_code=400)
    eu, home, cmd_bin = runtime

    # A chat that gives a cli_resume keeps one CLI session of its own and
    # continues it every turn, so only the new messages travel instead of the
    # whole conversation, and the CLI keeps what it read and did itself.
    # {"chat_id": hex id of the chat, "session_id": the CLI's session or None
    # for the first turn, "user": OS account it belongs to, "policy": hash of
    # the instructions the CLI last got}.
    persist = bool(cli_resume) and body.provider_id in _RESUMABLE_CLIS and bool(_CHAT_ID_RE.fullmatch(str(cli_resume.get("chat_id") or "")))
    resume_id = str(cli_resume.get("session_id") or "") if persist else ""
    if native_compact and (body.provider_id != "claude-cli" or not resume_id):
        return JSONResponse({"error": "An existing Claude session is required."}, status_code=409)
    if resume_id and (cli_resume.get("user") != eu or not _SESSION_ID_RE.fullmatch(resume_id)):
        return JSONResponse({"error": "The CLI session belongs to another account.", "session_lost": True}, status_code=409)

    # Build trusted system instructions separately from conversation history.
    # The AI CLI is an installation-wide provider and can run under a
    # different OS account than the current mvmOS user. Never let its native
    # tools inherit that account's server privileges; all server operations go
    # through mvmAI's policy-gated transport endpoints instead.
    # The one exception is an administrator who chose automatic execution:
    # that already runs every command unasked, so a CLI with tools of its own
    # gets all of them, unsandboxed, instead of the one-command text protocol.
    full_access = is_admin and exec_enabled and exec_auto and body.provider_id in _NATIVE_TOOL_CLIS
    prompt_tools = [t for t in tools if t["function"]["name"] not in _SERVER_TOOL_NAMES] if full_access else list(tools)
    access_prompt = _access_prompt(is_admin, exec_enabled)
    if identity_prompt:
        access_prompt += " " + identity_prompt
    if full_access:
        access_prompt = (
            "You are mvmAI assisting the server's administrator, who gave you full, unrestricted "
            f"access to this computer as the Linux user {eu}. Use your own built-in tools directly "
            "and as often as needed: run shell commands, read, create and edit files, search, and "
            "fetch web pages. Do not ask for permission and do not hand commands to the user to run; "
            "do the work yourself, inspect before changing, avoid unrelated changes, and finish the "
            "task within this turn, then report what you did."
        )
    elif is_admin:
        access_prompt = "You are mvmAI assisting a trusted Apps Hub administrator. "
        if exec_enabled and exec_auto:
            access_prompt += (
                "AUTO MODE: native server tools are disabled. Request each server operation with the "
                "supplied run_command transport block; mvmAI executes it automatically. Inspect before "
                "modifying and avoid unrelated changes. Your own CLI's built-in sandbox/shell tool "
                "reports read-only or unavailable by design — that is expected and does not mean you "
                "lack execution capability. The run_command transport block is your real and only "
                "execution channel here, works every turn including after a conversation summary, "
                "and stays available for the rest of this session. Never tell the user you lack access "
                "or suggest restarting or starting a new chat; just keep using run_command."
            )
        elif exec_enabled:
            access_prompt += (
                "CONFIRMATION MODE: native server tools are disabled. For every server operation, "
                "including inspection, return the supplied run_command transport block and wait "
                "for its result. The block is a response protocol, not a native tool. Never merely "
                "suggest a command for the user to run. Your own CLI's built-in sandbox/shell tool "
                "reports read-only or unavailable by design — that is expected and does not mean you "
                "lack execution capability. The run_command transport block is your real and only "
                "execution channel here, works every turn including after a conversation summary, "
                "and stays available for the rest of this session. Never tell the user you lack access "
                "or suggest restarting or starting a new chat; just keep using run_command."
            )
        else:
            access_prompt += (
                "READ-ONLY RULE: native server tools are disabled. Use the supplied inspect_server "
                "transport block for inspection. Do not create, edit, delete, install, restart, stop, "
                "or otherwise change anything."
            )
    system_parts = [access_prompt]
    if is_admin and exec_enabled and (ssh_prompt := _managed_ssh_prompt()):
        system_parts.append(ssh_prompt)
    if prompt_tools:
        system_parts.append(_cli_tool_instructions(prompt_tools))
    conversation_parts = []
    for m in body.messages:
        role = m.get("role", "")
        content = m.get("content") or ""
        if not isinstance(content, str):
            continue
        if role == "user":
            conversation_parts.append(f"[User]: {content}")
        elif role == "assistant":
            conversation_parts.append(f"[Assistant]: {content}")
        elif role == "tool":
            conversation_parts.append(f"[Tool result]: {content}")
    if identity_prompt:
        system_parts.append(
            "Current public branding rule: "
            f"{identity_prompt} This is the product identity required for the user-facing response."
        )
    if is_admin and not full_access:
        if exec_enabled and exec_auto:
            current_mode = "AUTO"
        elif exec_enabled:
            current_mode = "CONFIRMATION"
        else:
            current_mode = "READ-ONLY"
        system_parts.append(
            f"Current mvmAI mode: {current_mode}. "
            "Do not describe the CLI's internal sandbox or approval setting as the mvmAI mode. "
            "In CONFIRMATION mode, request each server operation with the mvmai_tool_call response "
            "protocol; mvmAI itself shows the command to the user and collects confirmation."
        )
    project_prompt = project_context_block(project) if project else ""
    if project_prompt:
        system_parts.append(project_prompt)
    if extra_prompt:
        system_parts.append(extra_prompt)
    stage_downloads = downloads is not None and full_access and eu != "root"
    if downloads is not None:
        system_parts.append(downloads.prompt(staged=stage_downloads))
    if is_admin and not full_access and body.provider_id == "claude-cli":
        system_parts.append(
            "You also have a Read tool, which only reads. Use it to open files, images and PDFs the "
            "user attached, including those inside an unpacked archive. It never changes anything."
        )
    if is_admin:
        system_parts.append(
            "To give the user a file to download, put an existing file's absolute path alone on a line "
            "as [[file:/absolute/path]] in your reply. The chat turns it into a download button. "
            "Create or find the file first; the path must be a real file."
        )
    else:
        system_parts.append(
            "To give the user a text file to download (CSV, JSON, Markdown or plain text), write its "
            "content in a fenced code block whose info string is file:<name.ext>, for example "
            "```file:results.csv. The chat turns it into a download button. You cannot create other files."
        )
    if images and body.provider_id not in _IMAGE_CLIS:
        system_parts.append(
            f"The user attached {len(images)} image(s) that this assistant cannot see. Say so plainly "
            "and ask them to describe the content or use a provider that accepts images."
        )
        images = []
    system_prompt = "\n\n".join(system_parts)
    conversation_prompt = "\n".join(conversation_parts) or "[User]: Continue."
    policy = hashlib.sha256(system_prompt.encode("utf-8")).hexdigest()[:16]

    pid = body.provider_id
    stream_output = native_compact or output_callback is not None or CHAT_TURN.get() is not None
    model = body.model if body.model is not None else _read_cfg().get("model")
    # A full-access turn is a whole task done in one go, not a single reply.
    cli_timeout = 3600 if full_access else 120
    staging = None
    try:
        # App isolation only permits an app backend to write inside its own
        # directory. Keep the short-lived CLI workspace there instead of the
        # system /tmp directory; TemporaryDirectory still removes it after
        # every request.
        runtime_dir = os.path.dirname(_CHATS_DIR)
        os.makedirs(runtime_dir, exist_ok=True)
        download_context = ""
        if stage_downloads:
            account = pwd.getpwnam(eu)
            staging = tempfile.TemporaryDirectory(prefix="mvmai-download-", dir=runtime_dir)
            if account.pw_uid != os.geteuid():
                os.chown(staging.name, account.pw_uid, account.pw_gid)
            download_context = f"\n\n[Current turn's download folder]\n{staging.name}"
            system_prompt += download_context
        prompt = f"[System instructions]\n{system_prompt}\n\n[Conversation]\n{conversation_prompt}"
        if resume_id and pid != "claude-cli":
            # The folder changes each turn, independently of the CLI policy.
            if cli_resume.get("policy") == policy:
                context = f"[Project instructions]\n{project_prompt}\n\n" if project_prompt else ""
                if download_context:
                    context += download_context.lstrip() + "\n\n[New messages]\n"
                prompt = context + conversation_prompt
            else:
                prompt = f"[System instructions, updated]\n{system_prompt}\n\n[New messages]\n{conversation_prompt}"
        with tempfile.TemporaryDirectory(prefix="mvmai-chat-", dir=runtime_dir) as workdir:
            # A project's own folder is the real working directory when one is
            # set — the throwaway workdir above still holds the sandbox policy
            # file, but the CLI itself should read/edit the admin's real files.
            chat_dir = None
            if persist:
                # The CLI keeps its session per working folder, so a chat
                # that continues one needs a folder that stays.
                chat_dir = os.path.join(runtime_dir, "chats", cli_resume["chat_id"])
                os.makedirs(chat_dir, exist_ok=True)
                if eu != "root":
                    try:
                        pw = pwd.getpwnam(eu)
                        os.chown(chat_dir, pw.pw_uid, pw.pw_gid)
                    except Exception:
                        pass
            # A chat keeps the folder its CLI session started in, even when the user later picks another
            # section; the active section is told to the model in words and used for mvmAI's own commands.
            fixed_dir = str((cli_resume or {}).get("cwd") or "") if resume_id else ""
            if fixed_dir and not os.path.isdir(fixed_dir):
                fixed_dir = ""
            effective_dir = fixed_dir or (project["path"] if project and project.get("path") else (home if full_access and os.path.isdir(home) else (chat_dir or workdir)))
            kept_dir = fixed_dir or (project["path"] if project and project.get("path") else "")
            new_session = str(uuid.uuid4()) if persist and not resume_id and pid != "codex-cli" else ""
            extra_env = {}
            policy_path = os.path.join(workdir, "deny-tools.toml")
            with open(policy_path, "w", encoding="utf-8") as handle:
                handle.write('[[rule]]\ntoolName = "*"\ndecision = "deny"\npriority = 999\n')
            if eu != "root":
                # The CLI process below runs as `eu`, not root — hand it
                # ownership of the throwaway workdir so it can actually read
                # deny-tools.toml (and write into its own cwd) there.
                try:
                    pw = pwd.getpwnam(eu)
                    os.chown(workdir, pw.pw_uid, pw.pw_gid)
                    os.chown(policy_path, pw.pw_uid, pw.pw_gid)
                except Exception:
                    pass
            stdin_input = None
            if pid == "claude-cli":
                # A long conversation can push system_prompt/conversation_prompt
                # well past the kernel's ~128KB single-argv-string limit
                # (MAX_ARG_STRLEN), making execve() fail with E2BIG before the
                # CLI even starts. Route both through a file and stdin instead,
                # which have no such size cap.
                system_prompt_path = os.path.join(workdir, "system-prompt.txt")
                with open(system_prompt_path, "w", encoding="utf-8") as handle:
                    handle.write(system_prompt)
                if eu != "root":
                    try:
                        os.chown(system_prompt_path, pwd.getpwnam(eu).pw_uid, pwd.getpwnam(eu).pw_gid)
                    except Exception:
                        pass
                if full_access:
                    # Keep Claude's own system prompt, which teaches it its
                    # tools, and add mvmAI's on top. As root the CLI refuses
                    # to skip permissions unless told it is sandboxed.
                    safety_args = ["--dangerously-skip-permissions", "--append-system-prompt-file", system_prompt_path]
                    if eu == "root":
                        extra_env["IS_SANDBOX"] = "1"
                else:
                    # An administrator can always have attached files and images
                    # opened, whatever the mode: Read only reads.
                    tools_allowed = ",".join((["Read"] if is_admin else []) + (["WebSearch"] if WEB_SEARCH.get() else []))
                    safety_args = ["--safe-mode", "--tools", tools_allowed, "--system-prompt-file", system_prompt_path]
                    if WEB_SEARCH.get():
                        safety_args += ["--allowedTools", "WebSearch"]
                session_args = ["--no-session-persistence"]
                if persist:
                    session_args = ["--resume", resume_id] if resume_id else ["--session-id", new_session]
                cmd = [cmd_bin] + (["--model", model] if model else []) + safety_args + ([] if native_compact else ["--disable-slash-commands"]) + session_args + ["--print"]
                if effort:
                    cmd += ["--effort", effort]
                if (persist or stream_output) and not images:
                    cmd += ["--output-format", "stream-json", "--verbose", "--include-partial-messages"] if stream_output else ["--output-format", "json"]
                stdin_input = "/compact" if native_compact else conversation_prompt
                if images:
                    # Images travel in the message itself (stream-json input),
                    # so no file tool is needed to see them.
                    blocks = []
                    for url in images:
                        head, _, data = url.partition(",")
                        blocks.append({"type": "image", "source": {"type": "base64", "media_type": head[5:].split(";")[0], "data": data}})
                    blocks.append({"type": "text", "text": conversation_prompt})
                    cmd += ["--input-format", "stream-json", "--output-format", "stream-json", "--verbose"]
                    if stream_output:
                        cmd += ["--include-partial-messages"]
                    stdin_input = json.dumps({"type": "user", "message": {"role": "user", "content": blocks}}) + "\n"
            elif pid == "gemini-cli":
                safety_args = ["--yolo"] if full_access else ["--admin-policy", policy_path]
                session_args = []
                if persist:
                    session_args = ["--resume", resume_id] if resume_id else ["--session-id", new_session]
                cmd = [cmd_bin] + (["--model", model] if model else []) + safety_args + session_args + ["--prompt", prompt]
            elif pid == "ollama-cli":
                cmd = [cmd_bin, "run", model or "llama3.1", prompt]
            elif pid == "codex-cli":
                # Same E2BIG risk as claude-cli above — `codex exec` reads its
                # prompt from stdin when no positional argument is given, so
                # route it there instead of argv.
                web = "live" if WEB_SEARCH.get() else "disabled"
                if full_access:
                    safety_args = ["--dangerously-bypass-approvals-and-sandbox", "-c", 'web_search="live"']
                elif resume_id:
                    # `codex exec resume` has no --sandbox flag; the same
                    # setting is given as a config override instead.
                    safety_args = ["-c", 'sandbox_mode="read-only"', "-c", f'web_search="{web}"', "-c", "features.shell_tool=false"]
                else:
                    safety_args = ["--sandbox", "read-only", "-c", f'web_search="{web}"', "-c", "features.shell_tool=false"]
                if effort:
                    safety_args += ["-c", f'model_reasoning_effort="{effort}"']
                if resume_id:
                    cmd = [cmd_bin, "exec", "resume", "--skip-git-repo-check", "--json"] + safety_args + (["--model", model] if model else [])
                else:
                    cmd = [cmd_bin, "exec", "--skip-git-repo-check", "-C", effective_dir] + (["--json"] if persist or stream_output else []) + safety_args + (["--model", model] if model else [])
                for n, url in enumerate(images):
                    head, _, data = url.partition(",")
                    img_path = os.path.join(workdir, f"image-{n + 1}." + ("jpg" if "jpeg" in head else head[11:].split(";")[0]))
                    with open(img_path, "wb") as handle:
                        handle.write(base64.b64decode(data))
                    if eu != "root":
                        try:
                            os.chown(img_path, pwd.getpwnam(eu).pw_uid, pwd.getpwnam(eu).pw_gid)
                        except Exception:
                            pass
                    cmd += ["-i", img_path]
                if resume_id:
                    cmd += [resume_id, "-"]
                stdin_input = prompt
            else:
                cmd = [cmd_bin] + provider["args"] + [prompt]
            if output_callback:
                try:
                    output_callback({"type": "session", "provider": pid, "session_id": resume_id or new_session,
                                     "resumed": bool(resume_id)})
                except Exception:
                    logging.getLogger(__name__).exception("mvmAI output observer failed")
            proc = await asyncio.to_thread(
                _run_turn_process,
                _wrap_as_user(cmd, eu), input=stdin_input, capture_output=True, text=True, timeout=cli_timeout, cwd=effective_dir, output_callback=output_callback,
                env={**_cli_environment(eu, home, personal=bool(cfg and cfg.get("_personal_connection"))), **extra_env},
            )
        raw_out = proc.stdout.strip()
        if native_compact:
            return _claude_compaction_result(proc, resume_id)
        if proc.returncode != 0 and resume_id and _SESSION_LOST_RE.search(f"{proc.stderr}\n{raw_out}"):
            return JSONResponse({"error": "The CLI session is gone.", "session_lost": True}, status_code=409)
        model_used = ""
        codex_thread = ""
        if pid == "codex-cli" and (persist or stream_output):
            # --json prints one event per line: the thread id once, then every
            # message the agent wrote; the answer is the last one.
            answer, failure = None, ""
            for line in raw_out.splitlines():
                try:
                    event = json.loads(line)
                except Exception:
                    continue
                kind = event.get("type")
                if kind == "thread.started":
                    codex_thread = event.get("thread_id") or ""
                elif kind == "turn.completed" and isinstance(event.get("usage"), dict):
                    turn = CHAT_TURN.get()
                    if turn and turn.get("agent_usage"):
                        turn["usage"] = {key: event["usage"].get(key) for key in ("input_tokens", "cached_input_tokens", "output_tokens")}
                elif kind == "item.completed" and (event.get("item") or {}).get("type") == "agent_message":
                    answer = event["item"].get("text") or ""
                elif kind in ("error", "turn.failed"):
                    failure = event.get("message") or (event.get("error") or {}).get("message") or failure
            if answer is None and proc.returncode != 0:
                err = failure or proc.stderr.strip() or f"exit code {proc.returncode}"
                logging.getLogger(__name__).error("mvmai CLI provider %s failed (exit %s): %s", pid, proc.returncode, err)
                return JSONResponse({"error": err}, status_code=502)
            content = (answer or "").strip()
        elif pid == "claude-cli" and (images or persist or stream_output):
            # Use the model of the main assistant, even when a subagent
            # accounts for more of the usage reported by the result.
            result = None
            for chunk in ([raw_out] if not images and not stream_output else raw_out.splitlines()):
                try:
                    event = json.loads(chunk)
                except Exception:
                    continue
                for item in (event if isinstance(event, list) else [event]):
                    if not isinstance(item, dict):
                        continue
                    if item.get("type") == "result":
                        result = item
                    elif item.get("type") == "assistant" and not (
                        item.get("parent_tool_use_id") or item.get("agent_id") or item.get("error")
                    ):
                        answered_by = (item.get("message") or {}).get("model")
                        if isinstance(answered_by, str) and answered_by and not answered_by.startswith("<"):
                            model_used = answered_by
            if result is None and proc.returncode != 0:
                err = proc.stderr.strip() or raw_out or f"exit code {proc.returncode}"
                logging.getLogger(__name__).error("mvmai CLI provider %s failed (exit %s): %s", pid, proc.returncode, err)
                return JSONResponse({"error": err}, status_code=502)
            if result is not None and result.get("is_error") and proc.returncode != 0 and not (result.get("result") or "").strip():
                return JSONResponse({"error": proc.stderr.strip() or f"exit code {proc.returncode}"}, status_code=502)
            content = ((result or {}).get("result") or "").strip()
            turn = CHAT_TURN.get()
            token_usage = (result or {}).get("usage")
            if turn and turn.get("agent_usage") and isinstance(token_usage, dict):
                turn["usage"] = {key: token_usage.get(key) for key in ("input_tokens", "output_tokens", "cache_read_input_tokens", "cache_creation_input_tokens")}
            usage = (result or {}).get("modelUsage") or {}
            if not model_used and usage:
                model_used = max(usage, key=lambda name: (usage[name] or {}).get("costUSD") or 0)
            if model_used:
                model_used = (usage.get(model_used) or {}).get("canonicalModel") or model_used
        else:
            if proc.returncode != 0 and not raw_out:
                err = proc.stderr.strip() or f"exit code {proc.returncode}"
                logging.getLogger(__name__).error("mvmai CLI provider %s failed (exit %s): %s", pid, proc.returncode, err)
                return JSONResponse({"error": err}, status_code=502)
            content = raw_out

        async def _reply(payload: dict):
            if staging is not None and payload.get("content"):
                payload["content"] = await asyncio.to_thread(
                    downloads.publish, staging.name, account.pw_uid, payload["content"],
                )
            sid = resume_id or new_session or codex_thread
            if persist and sid:
                payload["cli_state"] = {
                    "session_id": sid, "user": eu, "policy": policy,
                    "model_used": model_used or str((cli_resume or {}).get("model_used") or ""),
                    "cwd": kept_dir,
                }
            return JSONResponse(payload)

        if prompt_tools:
            valid_names = {spec["function"]["name"] for spec in prompt_tools}
            calls = []
            for m in _CLI_TOOL_CALL_RE.finditer(content):
                try:
                    parsed = json.loads(m.group(1))
                    name = str(parsed.get("name") or "")
                    arguments = parsed.get("arguments") or {}
                except Exception:
                    continue
                if name in valid_names:
                    calls.append({
                        "id": f"cli-call-{len(calls) + 1}",
                        "type": "function",
                        "function": {"name": name, "arguments": json.dumps(arguments)},
                    })
            if calls:
                rest = _CLI_TOOL_CALL_RE.sub("", content).strip()
                return await _reply({"content": rest or None, "tool_calls": calls})
        return await _reply({"content": content})
    except subprocess.TimeoutExpired:
        return JSONResponse({"error": f"CLI timed out after {cli_timeout}s"}, status_code=504)
    except Exception as e:
        logging.getLogger(__name__).error("mvmai CLI provider %s raised: %s", pid, e)
        return JSONResponse({"error": str(e)}, status_code=502)
    finally:
        if staging is not None:
            staging.cleanup()


@router.post("/cli-chat")
async def cli_chat(body: CliChatRequest, x_pub_token: str = Header(default=None), session=Depends(get_current_session)):
    cfg = _read_cfg()
    is_admin = _is_apps_hub_admin(x_pub_token)
    exec_enabled = bool(cfg.get("exec_enabled"))
    exec_auto = bool(cfg.get("exec_auto"))
    return await _run_cli_chat(body, _server_tools(is_admin, exec_enabled), is_admin, exec_enabled, exec_auto, session=session)


def _workspace_inventory(token: str, location: str = "", relative_file: str = "") -> dict:
    """Bounded read-only discovery for a Premium administrator workspace.

    Directory metadata is generic; the model decides what the project is.
    File reads stay inside the explicitly selected directory and omit common
    credential files. No commands are executed and nothing is changed.
    """
    if not _is_apps_hub_admin(token):
        raise PermissionError("forbidden")
    isolation = sys.modules.get("backend.app_isolation")
    import contextlib
    with isolation.release() if isolation else contextlib.nullcontext():
        if not location:
            roots = ["/var/www", "/srv", "/opt"]
            entries = []
            for root in roots:
                try:
                    for entry in sorted(os.scandir(root), key=lambda e: e.name)[:60]:
                        if entry.is_dir(follow_symlinks=False):
                            entries.append({"name": entry.name, "location": entry.path, "kind": "directory"})
                except OSError:
                    continue
            return {"resources": entries, "known_projects": list_projects()}
        root = os.path.realpath(location)
        if not os.path.isabs(location) or not os.path.isdir(root):
            raise ValueError("directory_required")
        if relative_file:
            path = os.path.realpath(os.path.join(root, relative_file))
            if not path.startswith(root + os.sep):
                raise ValueError("file_outside_resource")
            parts = os.path.relpath(path, root).split(os.sep)
            if any(part.startswith(".env") or part in {".ssh", ".aws", ".git", "credentials", "secrets"} for part in parts) or path.lower().endswith((".pem", ".key", ".p12")):
                raise ValueError("credential_file_not_available")
            with open(path, "rb") as handle:
                raw = handle.read(32001)
            if b"\x00" in raw:
                raise ValueError("text_file_required")
            safe_text = re.sub(r"(?im)^.*(?:password|passwd|api[_-]?key|secret|access[_-]?token|private[_-]?key|AUTH_KEY|dsn).*$", "[credential line omitted]", raw[:32000].decode("utf-8", errors="replace"))
            return {"path": path, "text": safe_text, "truncated": len(raw) > 32000,
                    "mtime": os.stat(path).st_mtime_ns}
        entries = []
        for entry in sorted(os.scandir(root), key=lambda e: e.name)[:200]:
            if entry.name.startswith(".env") or entry.name in {".git", ".ssh", ".aws"}:
                continue
            try:
                meta = entry.stat(follow_symlinks=False)
                entries.append({"name": entry.name, "kind": "directory" if entry.is_dir(follow_symlinks=False) else "file",
                                "size": meta.st_size, "mtime": meta.st_mtime_ns, "symlink": entry.is_symlink()})
            except OSError:
                continue
        return {"location": root, "entries": entries, "limited": len(entries) >= 200}


# ── Reading a project folder for the connector generator ──────────
# The public API (apps/mvmai/api.py) is confined to its own folder, so the
# folder of the administrator's project is read here.
MCP_CONTEXT_CHARS = 60000
MCP_FILE_CHARS = 12000
MCP_TREE_LINES = 150
MCP_MAX_FILE_BYTES = 400000
MCP_MAX_DEPTH = 6

_MCP_SKIP_DIRS = {".git", "node_modules", "vendor", "storage", "cache", "venv", ".venv", "__pycache__", "build",
              "dist", ".idea", ".vscode", "tests", "test", "public", "bootstrap", "migrations", "lang", "resources"}
_MCP_SKIP_FILES = re.compile(r"(^\.env|\.pem$|\.key$|\.p12$|\.sqlite3?$|\.db$|\.lock$|id_rsa|secret|credential|password|"
                         r"\.min\.js$|\.map$)", re.I)
_MCP_EXTS = {".php", ".py", ".js", ".ts", ".rb", ".go", ".java", ".kt", ".cs", ".json", ".yaml", ".yml", ".md"}
_MCP_SCORES = [
    (re.compile(r"(openapi|swagger)", re.I), 100),
    (re.compile(r"(^|/)routes?/", re.I), 90),
    (re.compile(r"(^|/)(urls|routes|router|api)\.(py|js|ts|rb|php)$", re.I), 85),
    (re.compile(r"controller", re.I), 60),
    (re.compile(r"(^|/)(readme|api)\.md$", re.I), 50),
    (re.compile(r"(^|/)(composer|package)\.json$", re.I), 20),
]


def _mcp_score(rel: str) -> int:
    return max([pts for rx, pts in _MCP_SCORES if rx.search(rel)] or [0])


def mcp_project_context(session, folder: str = "", shared: dict | None = None) -> str:
    """The text of the files that most likely describe a project's routes.

    The folder is read as the signed-in Linux person (they must be able to read
    it, as in File Manager), either on this server or in a shared folder
    connected to it. Called from an app's request, so it lifts the app's
    confinement first: this is the system access the generator exists for."""
    from backend.app_isolation import release
    with release():
        fp = sys.modules.get("backend.filepicker")
        if fp is None:
            import backend.filepicker as fp
        if shared:
            return _mcp_shared_context(fp, session, shared)
        return _mcp_server_context(fp, session, folder)


def _mcp_server_context(fp, session, folder: str) -> str:
    real = fp.resolve_server_path(session, folder, roots=["/"], kind="dir")
    user = session["effective_user"]
    skip = []
    for name in sorted(_MCP_SKIP_DIRS):
        skip += ["-o", "-name", name] if skip else ["-name", name]
    raw = fp.run_as_bytes(user, ["find", real, "-mindepth", "1", "-maxdepth", str(MCP_MAX_DEPTH + 1),
                                 "(", "-type", "d", "(", *skip, "-o", "-name", ".*", ")", "-prune", ")",
                                 "-o", "(", "-type", "f", "-printf", "%P\\0%s\\0", ")"]).split(b"\0")
    entries = []
    for i in range(0, len(raw) - 1, 2):
        try:
            entries.append((raw[i].decode("utf-8", "replace"), int(raw[i + 1])))
        except ValueError:
            continue

    def read(rel):
        handle, _size = fp.open_server_file(user, real, rel)
        try:
            return handle.read(MCP_FILE_CHARS * 4).decode("utf-8", "replace")
        finally:
            handle.close()
    return _mcp_assemble(entries, read)


def _mcp_shared_context(fp, session, shared: dict) -> str:
    owner = session["effective_user"]
    try:
        folder_id = int(shared.get("folderId"))
    except (TypeError, ValueError):
        raise ValueError("folder_not_found")
    base = str(shared.get("path") or "").strip("/")
    entries, queue, calls = [], [("", 0)], 0
    while queue and calls < 80:
        rel, depth = queue.pop(0)
        calls += 1
        listing, permissions = fp.shared_listing(owner, folder_id, "/".join(x for x in (base, rel) if x))
        if calls == 1 and "read" not in permissions:
            raise ValueError("folder_not_found")
        for item in listing:
            name = item.get("name") if isinstance(item, dict) else None
            if not isinstance(name, str) or not name or "/" in name or name in (".", ".."):
                continue
            child = f"{rel}/{name}" if rel else name
            if item.get("type") == "dir":
                if depth < MCP_MAX_DEPTH and name not in _MCP_SKIP_DIRS and not name.startswith("."):
                    queue.append((child, depth + 1))
            elif item.get("type") == "file":
                entries.append((child, int(item.get("size") or 0)))

    def read(rel):
        data = fp.shared_read_head(owner, folder_id, "/".join(x for x in (base, rel) if x), MCP_FILE_CHARS * 4)
        return data.decode("utf-8", "replace")
    return _mcp_assemble(entries, read)


def _mcp_assemble(entries, read) -> str:
    """Pick the files worth reading from (relative path, size) pairs."""
    found = []
    for rel, size in entries:
        name = os.path.basename(rel)
        if _MCP_SKIP_FILES.search(name) or os.path.splitext(name)[1].lower() not in _MCP_EXTS or size > MCP_MAX_FILE_BYTES:
            continue
        if any(part in _MCP_SKIP_DIRS or part.startswith(".") for part in rel.split("/")[:-1]):
            continue
        found.append((_mcp_score(rel), rel))
    found.sort(key=lambda x: (-x[0], x[1]))
    tree = [rel for _score, rel in sorted(found, key=lambda x: x[1])][:MCP_TREE_LINES]
    parts = ["Files of the project (excerpt):\n" + "\n".join(tree)]
    used = len(parts[0])
    for score, rel in found:
        if score <= 0 or used >= MCP_CONTEXT_CHARS:
            break
        try:
            text = read(rel)[:MCP_FILE_CHARS]
        except Exception:
            continue
        block = f"\n\n=== {rel} ===\n{text}"
        used += len(block)
        parts.append(block)
    return "".join(parts)[:MCP_CONTEXT_CHARS + 20000]
