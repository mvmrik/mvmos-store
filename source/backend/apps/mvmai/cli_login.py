"""Signing in to a CLI model (Codex, Claude) without a terminal.

mvmAI runs a CLI as a real Linux account, and that account holds the login in
its own home folder. This module starts the CLI's own sign-in as that account,
reads the address (and the one-time code, where there is one) from what the CLI
prints, and shows them to the person in the browser. They open the address on
their own device; Codex then finishes by itself, Claude asks for the code the
page shows, which is passed to the CLI as typed input. The credential files are
never read or copied: whether someone is signed in is asked of the CLI itself.

Everything about the account, the CLI and the environment comes from the
caller (mvmAI's backend module), the same helpers a chat turn uses.
"""

import os
import re
import signal
import subprocess
import threading
import time

# The command that starts a sign-in, and the one that signs out, per CLI.
LOGIN = {"codex-cli": ["login", "--device-auth"], "claude-cli": ["auth", "login"]}
LOGOUT = {"codex-cli": ["logout"], "claude-cli": ["auth", "logout"]}
SUPPORTED = tuple(LOGIN)
# CLIs shown with their state but signed in with their own terminal command.
STATUS_ONLY = ("gemini-cli",)
# What is installed for an account that has no copy of its own yet.
PACKAGES = {"codex-cli": "@openai/codex", "claude-cli": "@anthropic-ai/claude-code",
            "gemini-cli": "@google/gemini-cli"}
INSTALL_SECONDS = 15 * 60

LOGIN_SECONDS = 15 * 60          # Codex's one-time code lasts 15 minutes too
_ANSI = re.compile(r"\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07]*\x07")
_URL = re.compile(r"https://[^\s\"'<>]+")
_CODE = re.compile(r"\b[A-Z0-9]{4}-[A-Z0-9]{4,6}\b")
_PASTED = re.compile(r"[A-Za-z0-9_#.~/+=-]{6,600}")

_lock = threading.Lock()
_jobs: dict = {}                 # (linux account, provider) -> _Job


class _Job:
    def __init__(self, proc, provider):
        self.proc = proc
        self.provider = provider
        self.started = time.time()
        self.text = ""
        self.url = ""
        self.code = ""
        self.needs_code = False
        self.finished = False
        self.returncode = None
        self.submitted = False

    def feed(self, chunk: str):
        self.text = (self.text + _ANSI.sub("", chunk))[-6000:]
        if not self.url:
            found = _URL.search(self.text)
            if found:
                self.url = found.group(0).rstrip(".,)")
        if self.provider == "codex-cli" and not self.code:
            found = _CODE.search(self.text)
            if found:
                self.code = found.group(0)
        if self.provider == "claude-cli" and re.search(r"paste code", self.text, re.I):
            self.needs_code = True


def _pump(job: _Job):
    try:
        fd = job.proc.stdout.fileno()
        while True:
            data = os.read(fd, 4096)
            if not data:
                break
            job.feed(data.decode("utf-8", "replace"))
    except OSError:
        pass
    job.returncode = job.proc.wait()
    job.finished = True


def _watchdog(job: _Job):
    deadline = job.started + LOGIN_SECONDS
    while not job.finished and time.time() < deadline:
        time.sleep(2)
    if not job.finished:
        _kill(job.proc)


def _kill(proc):
    try:
        os.killpg(proc.pid, signal.SIGKILL)
    except (ProcessLookupError, PermissionError, OSError):
        pass


def _current(key):
    job = _jobs.get(key)
    if job and job.finished and time.time() - job.started > LOGIN_SECONDS + 60:
        _jobs.pop(key, None)
        return None
    return job


def start(desk, provider: dict, eu: str, home: str, cmd_bin: str, personal: bool) -> None:
    """Begin a sign-in as `eu`, replacing one that is still waiting."""
    key = (eu, provider["id"])
    with _lock:
        old = _jobs.pop(key, None)
        if old and not old.finished:
            _kill(old.proc)
        proc = subprocess.Popen(
            desk._wrap_as_user([cmd_bin] + LOGIN[provider["id"]], eu),
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
            env=desk._cli_environment(eu, home, personal=personal),
            cwd=home if os.path.isdir(home) else "/", start_new_session=True,
        )
        job = _Job(proc, provider["id"])
        _jobs[key] = job
    threading.Thread(target=_pump, args=(job,), daemon=True).start()
    threading.Thread(target=_watchdog, args=(job,), daemon=True).start()


def submit_code(eu: str, provider_id: str, code: str) -> bool:
    """Pass the code the Claude page shows to the waiting CLI."""
    code = (code or "").strip()
    job = _jobs.get((eu, provider_id))
    if not job or job.finished or provider_id != "claude-cli" or not _PASTED.fullmatch(code):
        return False
    try:
        job.proc.stdin.write((code + "\n").encode())
        job.proc.stdin.flush()
        job.submitted = True
        return True
    except (BrokenPipeError, OSError, ValueError):
        return False


def cancel(eu: str, provider_id: str) -> None:
    with _lock:
        job = _jobs.pop((eu, provider_id), None)
    if job and not job.finished:
        _kill(job.proc)


def pending(eu: str, provider_id: str) -> dict | None:
    """What the person must do now, or how the last attempt ended."""
    job = _current((eu, provider_id))
    if not job:
        return None
    if job.finished:
        return {"running": False, "ok": job.returncode == 0}
    return {"running": True, "url": job.url, "code": job.code, "needs_code": job.needs_code,
            "submitted": job.submitted,
            "expires_in": max(0, int(job.started + LOGIN_SECONDS - time.time()))}


def logout(desk, provider: dict, eu: str, home: str, cmd_bin: str, personal: bool) -> bool:
    cancel(eu, provider["id"])
    try:
        proc = subprocess.run(
            desk._wrap_as_user([cmd_bin] + LOGOUT[provider["id"]], eu), capture_output=True, text=True,
            timeout=20, stdin=subprocess.DEVNULL, env=desk._cli_environment(eu, home, personal=personal),
            cwd=home if os.path.isdir(home) else "/",
        )
        return proc.returncode == 0
    except Exception:
        return False


class _Install:
    def __init__(self):
        self.finished = False
        self.ok = False


_installs: dict = {}             # (linux account, provider) -> _Install


def own_binary(desk, provider: dict, eu: str, home: str):
    """The CLI this account can really run from its own places (its home or a
    system-wide install), or None. Another account's private copy does not
    count: it is found on the search path but the account cannot start it."""
    found = desk._which(provider["cmd"], home)
    if not found:
        return None
    if eu and eu != "root":
        try:
            probe = subprocess.run(desk._wrap_as_user(["test", "-x", found], eu), timeout=10,
                                   stdin=subprocess.DEVNULL, capture_output=True)
        except Exception:
            return None
        if probe.returncode != 0:
            return None
    return found


def install(desk, provider: dict, eu: str, home: str, personal: bool) -> bool:
    """Install the CLI into the account's own ~/.local (as that account), in the
    background. False if the account has no home folder to put it in."""
    if not os.path.isdir(home):
        return False
    key = (eu, provider["id"])
    with _lock:
        current = _installs.get(key)
        if current and not current.finished:
            return True
        job = _Install()
        _installs[key] = job

    def run():
        try:
            npm = desk._which("npm", home) or "npm"
            proc = subprocess.run(
                desk._wrap_as_user([npm, "install", "-g", "--prefix", os.path.join(home, ".local"),
                                    "--no-audit", "--no-fund", PACKAGES[provider["id"]]], eu),
                capture_output=True, text=True, timeout=INSTALL_SECONDS, stdin=subprocess.DEVNULL,
                env=desk._cli_environment(eu, home, personal=personal), cwd=home,
            )
            job.ok = proc.returncode == 0
        except Exception:
            job.ok = False
        job.finished = True

    threading.Thread(target=run, daemon=True).start()
    return True


def install_state(eu: str, provider_id: str) -> dict | None:
    job = _installs.get((eu, provider_id))
    if not job:
        return None
    return {"running": not job.finished, "ok": job.ok if job.finished else None}
