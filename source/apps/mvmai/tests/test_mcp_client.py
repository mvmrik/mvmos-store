"""mvmAI MCP connectors against small fake servers of every transport.

Run from /var/www/mvmos.mvmrik.com:
    venv/bin/python -m unittest apps.mvmai.tests.test_mcp_client
"""
import json
import os
import queue
import sqlite3
import sys
import tempfile
import textwrap
import threading
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from apps.mvmai import mcp_client as mc

TOOLS = [
    {"name": "get_status", "description": "Read the status. Second sentence.",
     "inputSchema": {"type": "object", "properties": {}}, "annotations": {"readOnlyHint": True}},
    {"name": "set_level", "description": "Set the level.",
     "inputSchema": {"type": "object", "properties": {"level": {"type": "integer", "title": "Level"},
                                                      "mode": {"type": "string", "enum": ["a", "b"]},
                                                      "on": {"type": "boolean"}},
                     "required": ["level"]}},
    {"name": "snap", "description": "A picture.", "inputSchema": {"type": "object", "properties": {}},
     "annotations": {"readOnlyHint": True}},
]
PNG = "iVBORw0KGgo="


def answer(msg, state):
    method, mid = msg.get("method"), msg.get("id")
    if mid is None:
        return None
    if method == "initialize":
        return {"jsonrpc": "2.0", "id": mid, "result": {
            "protocolVersion": "2025-06-18", "capabilities": {"tools": {}},
            "serverInfo": {"name": "Fake", "version": "1"}, "instructions": "Use get_status first."}}
    if method == "tools/list":
        return {"jsonrpc": "2.0", "id": mid, "result": {"tools": TOOLS}}
    if method == "tools/call":
        p = msg["params"]
        state.setdefault("calls", []).append(p)
        if p["name"] == "snap":
            return {"jsonrpc": "2.0", "id": mid, "result": {"content": [
                {"type": "text", "text": "here"}, {"type": "image", "mimeType": "image/png", "data": PNG}]}}
        if p["name"] == "set_level" and p["arguments"].get("level") == 99:
            return {"jsonrpc": "2.0", "id": mid, "result": {"isError": True,
                                                            "content": [{"type": "text", "text": "too high"}]}}
        return {"jsonrpc": "2.0", "id": mid, "result": {"content": [{"type": "text", "text": "ok " + json.dumps(p["arguments"])}]}}
    return {"jsonrpc": "2.0", "id": mid, "error": {"code": -32601, "message": "no such method"}}


class Http(BaseHTTPRequestHandler):
    state = {}
    sse_replies = False
    token = "tok-9f3"

    def log_message(self, *a):
        pass

    def do_POST(self):
        if self.headers.get("Authorization") != "Bearer " + self.token:
            self.send_response(401); self.end_headers(); return
        msg = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        reply = answer(msg, self.state)
        if reply is None:
            self.send_response(202); self.end_headers(); return
        body = json.dumps(reply)
        self.send_response(200)
        self.send_header("Mcp-Session-Id", "s1")
        if self.sse_replies:
            data = "event: message\ndata: " + body + "\n\n"
            self.send_header("Content-Type", "text/event-stream")
        else:
            data = body
            self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data.encode())))
        self.end_headers()
        self.wfile.write(data.encode())


class Legacy(BaseHTTPRequestHandler):
    """The older transport: GET /sse is the stream, POST /messages sends."""
    outbox = queue.Queue()
    state = {}

    def log_message(self, *a):
        pass

    def do_GET(self):
        if self.path != "/sse":
            self.send_response(404); self.end_headers(); return
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.end_headers()
        self.wfile.write(b"event: endpoint\ndata: /messages\n\n"); self.wfile.flush()
        while True:
            item = self.outbox.get()
            if item is None:
                return
            self.wfile.write(("event: message\ndata: " + json.dumps(item) + "\n\n").encode()); self.wfile.flush()

    def do_POST(self):
        if self.path == "/sse":   # Streamable HTTP is not known here
            self.send_response(405); self.end_headers(); return
        msg = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        reply = answer(msg, self.state)
        self.send_response(202); self.send_header("Content-Length", "0"); self.end_headers()
        if reply:
            self.outbox.put(reply)


STDIO = textwrap.dedent('''
    import json, sys
    sys.path.insert(0, %r)
    from apps.mvmai.tests.test_mcp_client import answer
    state = {}
    for line in sys.stdin:
        r = answer(json.loads(line), state)
        if r:
            print(json.dumps(r), flush=True)
''')


def serve(handler):
    srv = ThreadingHTTPServer(("127.0.0.1", 0), handler)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv


class McpClientTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.mkdtemp()
        path = os.path.join(cls.tmp, "t.db")

        def sdb():
            c = sqlite3.connect(path)
            c.row_factory = sqlite3.Row
            return c
        with sdb() as c:
            c.execute("CREATE TABLE pub_sessions (id TEXT PRIMARY KEY, user_id TEXT)")
        mc.init(sdb)

    def setUp(self):
        with mc._sdb() as c:
            c.execute("DELETE FROM mcp_connectors")
        mc.shutdown()
        Http.state.clear()

    def test_streamable_http_json_and_sse_replies(self):
        for sse in (False, True):
            Http.sse_replies = sse
            srv = serve(Http)
            try:
                url = f"http://127.0.0.1:{srv.server_port}/mcp"
                item = mc.create("u1", True, {"name": "Cam", "url": url, "auth_type": "bearer", "secret": "tok-9f3"})
                self.assertEqual(item["last_error"], "", item)
                self.assertEqual([t["name"] for t in item["tools"]], ["get_status", "set_level", "snap"])
                self.assertEqual(item["instructions"], "Use get_status first.")
                self.assertTrue(item["has_secret"])
                self.assertNotIn("tok-9f3", json.dumps(item))
                self.assertEqual(item["tools"][0]["exposed"], "mcp__cam__get_status")
                self.assertEqual(mc.call("u1", True, "mcp__cam__get_status", {})["content"], "ok {}")
                mc.delete("u1", item["id"])
            finally:
                srv.shutdown()

    def test_wrong_token_is_reported(self):
        Http.sse_replies = False
        srv = serve(Http)
        try:
            item = mc.create("u1", True, {"name": "Cam", "url": f"http://127.0.0.1:{srv.server_port}/", "auth_type": "bearer", "secret": "bad"})
            self.assertEqual(item["last_error"], "unauthorized")
        finally:
            srv.shutdown()

    def test_older_sse_transport(self):
        Legacy.outbox = queue.Queue()
        srv = serve(Legacy)
        try:
            item = mc.create("u1", True, {"name": "Old", "url": f"http://127.0.0.1:{srv.server_port}/sse"})
            self.assertEqual(item["last_error"], "", item)
            self.assertEqual(len(item["tools"]), 3)
            self.assertEqual(mc.call("u1", True, "mcp__old__get_status", {})["content"], "ok {}")
        finally:
            mc.shutdown()
            Legacy.outbox.put(None)
            srv.shutdown()

    def test_stdio_is_admin_only_and_works(self):
        root = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", ".."))
        script = os.path.join(self.tmp, "srv.py")
        open(script, "w").write(STDIO % root)
        cmd = f"{sys.executable} {script}"
        with self.assertRaises(mc.McpError):
            mc.create("u2", False, {"name": "Local", "transport": "stdio", "command": cmd})
        item = mc.create("u1", True, {"name": "Local", "transport": "stdio", "command": cmd, "env": "A=1"})
        self.assertEqual(item["last_error"], "", item)
        self.assertEqual(item["env_keys"], ["A"])
        self.assertEqual(len(item["tools"]), 3)
        self.assertEqual(mc.call("u1", True, "mcp__local__get_status", {})["content"], "ok {}")
        # An administrator who is no longer one cannot use it.
        with self.assertRaises(mc.McpError):
            mc.call("u1", False, "mcp__local__get_status", {})

    def test_private_addresses_are_refused_for_everyone_but_administrators(self):
        with self.assertRaises(mc.McpError) as ctx:
            mc.create("u2", False, {"name": "Lan", "url": "http://127.0.0.1:9/mcp"})
        self.assertEqual(str(ctx.exception), "private_address")
        with self.assertRaises(mc.McpError):
            mc.create("u2", False, {"name": "Meta", "url": "http://169.254.169.254/"})
        with self.assertRaises(mc.McpError):
            mc.create("u2", False, {"name": "Bad", "url": "file:///etc/passwd"})

    def test_changes_need_review_unless_read_only_or_trusted(self):
        Http.sse_replies = False
        srv = serve(Http)
        try:
            url = f"http://127.0.0.1:{srv.server_port}/"
            item = mc.create("u1", True, {"name": "Cam", "url": url, "auth_type": "bearer", "secret": "tok-9f3"})
            self.assertFalse(mc.preview("u1", "mcp__cam__get_status", {})["write"])
            form = mc.preview("u1", "mcp__cam__set_level", {"level": 3, "extra": "x"})
            self.assertTrue(form["write"])
            ids = {f["id"]: f for f in form["fields"]}
            self.assertEqual(set(ids), {"level", "mode", "on", "extra"})
            self.assertEqual((ids["level"]["type"], ids["level"]["required"], ids["level"]["value"]), ("number", True, 3))
            self.assertEqual(ids["mode"]["options"][0]["value"], "a")
            self.assertEqual(ids["on"]["type"], "bool")
            with self.assertRaises(mc.McpError) as ctx:
                mc.call("u1", True, "mcp__cam__set_level", {"level": 3})
            self.assertEqual(str(ctx.exception), "needs_confirmation")
            # Values from the review form arrive as text.
            out = mc.call("u1", True, "mcp__cam__set_level", {"level": "3", "on": "true", "mode": ""}, confirmed=True)
            self.assertEqual(json.loads(out["content"][3:]), {"level": 3, "on": True})
            with self.assertRaises(mc.McpError) as ctx:
                mc.call("u1", True, "mcp__cam__set_level", {"level": 99}, confirmed=True)
            self.assertEqual(str(ctx.exception), "too high")
            mc.update("u1", True, item["id"], {"confirm": "never"})
            self.assertFalse(mc.preview("u1", "mcp__cam__set_level", {"level": 3})["write"])
            self.assertEqual(mc.call("u1", True, "mcp__cam__set_level", {"level": 4})["content"][:2], "ok")
        finally:
            srv.shutdown()

    def test_pictures_come_back_and_each_profile_sees_only_its_own(self):
        Http.sse_replies = False
        srv = serve(Http)
        try:
            url = f"http://127.0.0.1:{srv.server_port}/"
            item = mc.create("u1", True, {"name": "Cam", "url": url, "auth_type": "bearer", "secret": "tok-9f3"})
            out = mc.call("u1", True, "mcp__cam__snap", {})
            self.assertEqual(out["images"], ["data:image/png;base64," + PNG])
            self.assertEqual(mc.list_public("u2", True), [])
            with self.assertRaises(mc.McpError):
                mc.call("u2", True, "mcp__cam__get_status", {})
            with self.assertRaises(mc.McpError):
                mc.update("u2", True, item["id"], {"name": "x"})
            with self.assertRaises(mc.McpError):
                mc.delete("u2", item["id"])
        finally:
            srv.shutdown()

    def test_chat_tools_follow_the_switches(self):
        Http.sse_replies = False
        srv = serve(Http)
        try:
            url = f"http://127.0.0.1:{srv.server_port}/"
            item = mc.create("u1", True, {"name": "Cam", "url": url, "auth_type": "bearer", "secret": "tok-9f3"})
            tools, prompt = mc.chat_tools("u1")
            self.assertEqual([t["function"]["name"] for t in tools],
                             ["mcp__cam__get_status", "mcp__cam__set_level", "mcp__cam__snap"])
            self.assertIn("Use get_status first.", prompt)
            self.assertIn("third party", prompt)
            mc.update("u1", True, item["id"], {"disabled_tools": ["snap"]})
            self.assertEqual(len(mc.chat_tools("u1")[0]), 2)
            with self.assertRaises(mc.McpError):
                mc.call("u1", True, "mcp__cam__snap", {})
            mc.update("u1", True, item["id"], {"enabled": False})
            self.assertEqual(mc.chat_tools("u1"), ([], ""))
            self.assertEqual(mc.chat_tools("u2"), ([], ""))
        finally:
            srv.shutdown()

    def test_pinned_connectors_come_first_and_are_remembered_per_chat(self):
        Http.sse_replies = False
        srv = serve(Http)
        try:
            url = f"http://127.0.0.1:{srv.server_port}/"
            auth = {"auth_type": "bearer", "secret": "tok-9f3"}
            first = mc.create("u1", True, {"name": "Aaa", "url": url, **auth})
            second = mc.create("u1", True, {"name": "Bbb", "url": url, **auth})
            other = mc.create("u2", True, {"name": "Ccc", "url": url, **auth})
            chat, chat2 = "a" * 32, "b" * 32
            self.assertEqual(mc.chat_tools("u1", chat)[1].count("pinned"), 0)
            before = mc.state_signature("u1", chat)
            # Someone else's connector, an unknown one and a bad chat id never get through.
            self.assertEqual(mc.set_pins("u1", chat, [second["id"], other["id"], "nope", 5]), [second["id"]])
            with self.assertRaises(mc.McpError):
                mc.set_pins("u1", "not-an-id", [second["id"]])
            tools, prompt = mc.chat_tools("u1", chat)
            self.assertEqual(tools[0]["function"]["name"].split("__")[1], "bbb")
            self.assertIn("pinned this connector to this chat", prompt)
            self.assertIn("mcp__bbb__*", prompt.split("pinned this connector to this chat")[1])
            # Another chat of the same profile is not affected.
            self.assertEqual(mc.chat_tools("u1", chat2)[0][0]["function"]["name"].split("__")[1], "aaa")
            self.assertNotEqual(before, mc.state_signature("u1", chat))
            self.assertEqual(mc.state_signature("u1", chat2), before)
            self.assertEqual(mc.all_pins("u1"), {chat: [second["id"]]})
            self.assertEqual(mc.all_pins("u2"), {})
            # A saved chat of someone else cannot be pinned.
            with mc._sdb() as c:
                c.execute("INSERT INTO pub_sessions (id, user_id) VALUES (?, 'u2')", ("c" * 32,))
            with self.assertRaises(mc.McpError):
                mc.set_pins("u1", "c" * 32, [first["id"]])
            # A connector that is switched off is not pinned in effect; removing it removes the pin.
            mc.update("u1", True, second["id"], {"enabled": False})
            self.assertNotIn("pinned", mc.chat_tools("u1", chat)[1])
            mc.delete("u1", second["id"])
            self.assertEqual(mc.all_pins("u1"), {})
            self.assertEqual(mc.set_pins("u1", chat, []), [])
        finally:
            srv.shutdown()

    def test_names_fit_the_model_limits(self):
        name = mc.exposed_name("a" * 20, "x" * 120)
        self.assertLessEqual(len(name), 64)
        self.assertRegex(name, r"^[A-Za-z0-9_-]+$")
        self.assertEqual(mc.exposed_name("cam", "do it!"), "mcp__cam__do_it_")


if __name__ == "__main__":
    unittest.main()
