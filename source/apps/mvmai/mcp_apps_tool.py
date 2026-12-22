"""Chat tools that let an administrator manage the "own apps" of the External
APIs module (apps described as MCP tools, such as a Laravel project) just by
asking mvmAI. They call the premium module in the running process, with the
caller's own Apps Hub identity, so nothing is written to files and the model
needs no access to the mvmOS installation."""

import json
import sys

LIST = "mvmos_mcp_apps_list"
SAVE = "mvmos_mcp_app_save"
DELETE = "mvmos_mcp_app_delete"
NAMES = (LIST, SAVE, DELETE)
WRITES = (SAVE, DELETE)

PROMPT = (
    "You can manage the user's own MCP apps (apps that mvmAI offers to outside AI clients such as Claude Code) with "
    f"{LIST}, {SAVE} and {DELETE}. When the user asks for an MCP for a project, first read the project yourself with "
    "your other tools (structure, routes, models, database tables, .env only to learn the database NAME, never to "
    "copy a password), then call " + SAVE + " with a complete set of tools. Prefer tools of kind \"command\" with a "
    "fixed argv (no shell) and read=true, with {param} placeholders for values the outside AI supplies; use kind "
    "\"http\" only when the app has a real JSON API. Do not offer tools that write or delete unless the user asked "
    "for them. Give the app clear instructions text. To change an app pass its id from " + LIST + "; fields you "
    "leave out are kept. If the user has already created the app and only gave its address and folder, call " + LIST + " first, find it by name, keep its name, address and folder, and fill everything else with " + SAVE + " and its id: read the project, write the instructions, the wants text and all the tools, set run_as to the account you yourself run as (check with whoami, never root) when it is empty, and set limits when needed. Do not ask the user to fill anything by hand and do not list manual steps; the user only confirms the review card. If a command needs longer or an answer is cut off, raise the matching limit with limits_set (for example "
    "command_seconds_max or result_chars). Report the final address (/mcp/c/<slug>) to the user."
)

_TOOL_SCHEMA = {
    "type": "object",
    "properties": {
        "name": {"type": "string", "description": "Tool name, lowercase letters, digits and underscore, up to 30."},
        "description": {"type": "string", "description": "What the tool does, for the outside AI."},
        "kind": {"type": "string", "enum": ["command", "http"]},
        "argv": {"type": "array", "items": {"type": "string"},
                 "description": "For command: program and arguments, one per item. {param} is replaced by a value."},
        "cwd": {"type": "string", "description": "For command: working folder."},
        "read": {"type": "boolean", "description": "True when the tool only reads."},
        "timeout": {"type": "integer"},
        "method": {"type": "string", "description": "For http: GET, POST, PUT, PATCH or DELETE."},
        "path": {"type": "string", "description": "For http: path starting with /, may hold {param}."},
        "params": {"type": "array", "items": {"type": "object", "properties": {
            "name": {"type": "string"}, "type": {"type": "string"}, "required": {"type": "boolean"},
            "description": {"type": "string"}}, "required": ["name"]}},
    },
    "required": ["name", "description", "kind"],
}

TOOLS = [
    {"type": "function", "function": {
        "name": LIST,
        "description": "List the user's own MCP apps with their tools and addresses.",
        "parameters": {"type": "object", "properties": {}}}},
    {"type": "function", "function": {
        "name": SAVE,
        "description": "Create an own MCP app, or change one when id is given. The user reviews it before it is saved.",
        "parameters": {"type": "object", "properties": {
            "id": {"type": "integer", "description": "Id from the list, to change an existing app."},
            "name": {"type": "string"},
            "base_url": {"type": "string", "description": "Only for http tools: the address of the app."},
            "project_path": {"type": "string", "description": "Project folder on the server."},
            "run_as": {"type": "string", "description": "Linux account the commands run as (never root)."},
            "instructions": {"type": "string", "description": "Notes for the outside AI on how to use the tools."},
            "wants": {"type": "string", "description": "What the app should be able to do, in words."},
            "limits_set": {"type": "object", "description": (
                "Advanced limits of the app; give only the ones to change, others keep their value. Keys: "
                "command_seconds_max (1-900), http_seconds (1-300), result_chars (1000-2000000), "
                "description_chars (100-2000), instructions_chars (500-20000), tools_max (1-200), "
                "params_max (1-50), arg_chars (100-200000)."),
                "additionalProperties": {"type": "integer"}},
            "tools": {"type": "array", "items": _TOOL_SCHEMA},
        }, "required": ["name"]}}},
    {"type": "function", "function": {
        "name": DELETE,
        "description": "Delete an own MCP app by id. The user confirms first.",
        "parameters": {"type": "object", "properties": {"id": {"type": "integer"}}, "required": ["id"]}}},
]


class AppsToolError(Exception):
    pass


def _module():
    prem = sys.modules.get("backend.premium")
    mod = prem.load_core_premium("extapi") if prem else None
    if not mod or not mod.is_available():
        raise AppsToolError("The External APIs Premium module is not available on this server.")
    return mod


def available(is_admin) -> bool:
    if not is_admin:
        return False
    try:
        _module()
        return True
    except Exception:
        return False


def is_apps_tool(name) -> bool:
    return name in NAMES


def needs_review(name) -> bool:
    return name in WRITES


def _json(value):
    if isinstance(value, str):
        try:
            return json.loads(value)
        except ValueError:
            raise AppsToolError("A value is not valid JSON.")
    return value


def _summary(d):
    return {"id": d["id"], "name": d["name"], "address": d["address"], "project_path": d.get("project_path", ""),
            "run_as": d.get("run_as", ""), "base_url": d.get("base_url", ""), "instructions": d.get("instructions", ""),
            "limits": d.get("limits", {}), "limits_set": d.get("limits_set", {}), "tools": d["tools"]}


def _find(mod, uid, cid):
    for d in mod.custom_list(uid):
        if d["id"] == cid:
            return d
    raise AppsToolError(f"No own app with id {cid}.")


def _int(value):
    try:
        return int(value)
    except (TypeError, ValueError):
        raise AppsToolError("id must be a number.")


def preview(name, arguments):
    arguments = arguments if isinstance(arguments, dict) else {}
    fields = []
    for key, value in arguments.items():
        kind = "json" if isinstance(value, (list, dict)) else "text"
        fields.append({"id": key, "label": key, "type": kind, "required": False,
                       "value": json.dumps(value, ensure_ascii=False, indent=1) if kind == "json" else value,
                       "options": []})
    action = "Delete own MCP app" if name == DELETE else (
        "Change own MCP app" if arguments.get("id") else "Create own MCP app")
    return {"write": True, "app": {"id": "mcp_apps", "name": "Own MCP apps", "icon": "🔌"},
            "action": action, "summary": "Own apps of the External APIs module.", "fields": fields}


def call(user_id, name, arguments, confirmed=False):
    if name in WRITES and not confirmed:
        raise AppsToolError("needs_confirmation")
    mod = _module()
    args = arguments if isinstance(arguments, dict) else {}
    uid = str(user_id)
    try:
        if name == LIST:
            return json.dumps({"apps": [_summary(d) for d in mod.custom_list(uid)]}, ensure_ascii=False)
        if name == DELETE:
            cid = _int(args.get("id"))
            _find(mod, uid, cid)
            mod.custom_delete(uid, cid)
            return json.dumps({"ok": True})
        if name == SAVE:
            data = {k: v for k, v in args.items() if v not in (None, "")}
            if "tools" in data:
                data["tools"] = _json(data["tools"])
            if "limits_set" in data:
                data["limits_set"] = _json(data["limits_set"])
            cid = _int(data.pop("id")) if data.get("id") not in (None, "") else None
            if cid is not None:
                old = _find(mod, uid, cid)
                merged = {k: old.get(k) for k in ("name", "base_url", "project_path", "run_as", "instructions",
                                                  "wants", "tools", "auth_type", "auth_name")}
                merged["limits_set"] = dict(old.get("limits_set", {}))
                new_limits = _json(data.pop("limits_set", None)) if "limits_set" in data else None
                merged.update(data)
                if isinstance(new_limits, dict):
                    merged["limits_set"].update({k: v for k, v in new_limits.items() if v not in (None, "")})
                data = merged
            else:
                data.pop("id", None)
            saved = mod.custom_save(uid, data, cid)
            return json.dumps({"ok": True, "app": _summary(saved),
                               "note": "Create a token under External APIs, My addresses, to use it."},
                              ensure_ascii=False)
    except AppsToolError:
        raise
    except LookupError:
        raise AppsToolError("Not found.")
    except (ValueError, PermissionError) as e:
        raise AppsToolError(f"Not saved: {e}")
    raise AppsToolError("unknown_tool")
