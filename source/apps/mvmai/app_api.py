"""App API bridge: lets another app's server code put one question to the AI
that mvmAI uses for its public page, without opening a chat.

Nothing is stored and no tools are offered; the answer is plain text. The
administrator switches this on under Apps Hub, like every app API."""

import asyncio
import concurrent.futures
import contextvars
import sys

INTERNAL_ONLY = {"ask", "image", "image_status", "start_chat", "credit_quote", "credit_check", "credit_charge", "credit_refund"}


def ask(user_id: str, prompt: str, lang: str = None, timeout: int = 60, max_chars: int = 20000,
        app: str = None, intro: str = "", image: str = None, web: bool = False):
    """Ask the public-page AI one question on behalf of an Apps Hub user.

    max_chars is how much of the prompt is used (20000 by default, at most
    200000): an app that sends a whole chapter asks for more.

    app: the asking app's id. With it the AI keeps one session per user and app,
    like a chat: requests within an hour continue it and send only the new text,
    after an hour a new session starts. intro is the app's standing instructions;
    it is sent only when a session starts. Without app every question stands alone.

    image: optional image data URL for a stateless question.

    web: let the AI search the web for a stateless question. Honoured by the
    Codex and Claude CLI providers; others answer from what they know.

    Returns {"text": "..."} or {"error": "..."} (unknown_user, empty_prompt,
    mvmai_unavailable, timeout, or the provider's own message).
    """
    api = sys.modules.get("app_public_mvmai")
    if api is None:
        return {"error": "mvmai_unavailable"}

    def run():
        return asyncio.run(asyncio.wait_for(api.ask_once(user_id, prompt, lang, max_chars, app, intro, image=image, web=web), timeout))

    # Always in a worker thread: the caller may already be inside an event loop.
    with concurrent.futures.ThreadPoolExecutor(max_workers=1) as pool:
        try:
            return pool.submit(contextvars.copy_context().run, run).result(timeout + 5)
        except (asyncio.TimeoutError, concurrent.futures.TimeoutError):
            return {"error": "timeout"}
        except Exception as exc:
            return {"error": str(exc) or "mvmai_failed"}


def start_chat(user_id: str, title: str, messages: list):
    """Start a saved mvmAI chat for an Apps Hub user, already holding a conversation.

    messages is a list of {"role": "user"|"assistant", "content": "..."}; the user
    continues it in mvmAI like any chat of their own. Nothing is sent to the AI
    here and no credits are charged.

    Returns {"session_id": "..."} or {"error": "..."}: unknown_user,
    empty_messages or mvmai_unavailable.
    """
    api = sys.modules.get("app_public_mvmai")
    if api is None:
        return {"error": "mvmai_unavailable"}
    hub = api._hub()
    try:
        if not hub or not hub.get_users_by_ids([user_id]):
            return {"error": "unknown_user"}
    except Exception:
        return {"error": "unknown_user"}
    clean = []
    for m in (messages if isinstance(messages, list) else [])[:60]:
        if not isinstance(m, dict) or m.get("role") not in ("user", "assistant"):
            continue
        content = str(m.get("content") or "").replace("\x00", "").strip()[:20000]
        if content:
            clean.append({"role": m["role"], "content": content})
    if not clean:
        return {"error": "empty_messages"}
    import uuid
    sid = uuid.uuid4().hex
    try:
        api._persist_turn(user_id, None, clean, None, new_id=sid)
        title = " ".join(str(title or "").split())[:80]
        if title:
            with api._sdb() as conn:
                conn.execute("UPDATE pub_sessions SET title=?, title_kind='manual' WHERE id=? AND user_id=?",
                             (title, sid, user_id))
    except Exception as exc:
        return {"error": str(exc) or "mvmai_failed"}
    return {"session_id": sid}


def image_status(user_id=None):
    """Whether mvmAI can make a picture right now: {"available": bool}.

    Which generator does it (an image API with a key mvmAI holds, or Codex) is
    mvmAI's business; the asker only learns whether one is ready."""
    desk = sys.modules.get("app_backend_mvmai")
    if desk is None:
        return {"available": False}
    try:
        return {"available": bool(desk.image_status(cfg=desk.resolve_connection(user_id)).get("available"))}
    except Exception:
        return {"available": False}


def image(user_id: str, prompt: str, aspect: str = "portrait", timeout: int = 240):
    """Make one picture on behalf of an Apps Hub user.

    aspect is "portrait", "landscape" or "square". Returns {"data": base64,
    "mime": "image/png", "backend": id} or {"error": "..."}: unknown_user,
    empty_prompt, mvmai_unavailable, image_unavailable (no generator is ready),
    image_timeout, image_refused (the generator declined the description) or
    image_failed. Nothing is stored and no chat credits are charged here; the
    asker decides what a picture costs."""
    api = sys.modules.get("app_public_mvmai")
    desk = sys.modules.get("app_backend_mvmai")
    if api is None or desk is None:
        return {"error": "mvmai_unavailable"}
    hub = api._hub()
    try:
        if not hub or not hub.get_users_by_ids([user_id]):
            return {"error": "unknown_user"}
    except Exception:
        return {"error": "unknown_user"}
    prompt = str(prompt or "").strip()
    if not prompt:
        return {"error": "empty_prompt"}
    try:
        timeout = max(30, min(600, int(timeout)))
    except (TypeError, ValueError):
        timeout = 240

    def run():
        try:
            return desk.generate_image(prompt, aspect, timeout, cfg=desk.resolve_connection(user_id))
        except Exception as exc:
            return {"error": getattr(exc, "code", None) or str(exc) or "image_failed"}

    with concurrent.futures.ThreadPoolExecutor(max_workers=1) as pool:
        try:
            return pool.submit(contextvars.copy_context().run, run).result(timeout + 15)
        except concurrent.futures.TimeoutError:
            return {"error": "image_timeout"}


def credit_quote(user_id: str, app_id: str, feature: str, image: bool = False, units: int = 1):
    """Get the effective Apps Hub price for the named AI service and user."""
    api = sys.modules["app_public_mvmai"]
    return api._credit_quote(user_id, app_id, feature, image=image, units=units)


def credit_charge(user_id: str, app_id: str, feature: str, reason: str, key: str,
                  image: bool = False, units: int = 1, confirmed: int | None = None):
    """Require confirmation and sufficient balance, then debit once."""
    api = sys.modules["app_public_mvmai"]
    payment = api._credit_check(user_id, app_id, feature, reason, image=image, units=units,
                               confirmed=confirmed)
    return api._credit_spend(payment, key)


def credit_refund(user_id: str, app_id: str, price: int, reason: str, key: str):
    """Refund a failed AI operation under the original app and request key."""
    sys.modules["app_public_mvmai"]._credit_refund(user_id, app_id, price, reason, key)

def credit_check(user_id: str, app_id: str, feature: str, reason: str,
                 image: bool = False, units: int = 1):
    """Check balance and confirmation before allocating work."""
    sys.modules["app_public_mvmai"]._credit_check(user_id, app_id, feature, reason, image=image, units=units)
