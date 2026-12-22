import importlib.util
import json
import os
import sqlite3
import sys
import tempfile
import types
import unittest

from apps.mvmai import mcp_apps_tool as t

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))
BACKEND = os.path.join(ROOT, "backend", "premium", "extapi", "backend.py")


class Conn(sqlite3.Connection):
    pass


class AppsToolTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp()
        path = os.path.join(self.tmp, "t.db")

        def get_conn():
            c = sqlite3.connect(path)
            c.row_factory = sqlite3.Row
            return c

        def hub_db():
            c = sqlite3.connect(path)
            return c

        boot = get_conn()
        boot.execute("CREATE TABLE public_users (id TEXT, is_admin INTEGER)")
        boot.execute("INSERT INTO public_users VALUES ('a1', 1), ('u2', 0)")
        boot.commit()
        self.saved = {k: sys.modules.get(k) for k in
                      ("backend.premium", "backend.db", "backend.extapi", "backend.apphub", "extapi_under_test")}
        sys.modules["backend.db"] = types.SimpleNamespace(get_conn=get_conn)
        sys.modules["backend.extapi"] = types.SimpleNamespace(
            catalog=lambda kind: [], ApiError=type("ApiError", (Exception,), {}))
        sys.modules["backend.apphub"] = types.SimpleNamespace(_db=hub_db)
        spec = importlib.util.spec_from_file_location("extapi_under_test", BACKEND)
        mod = importlib.util.module_from_spec(spec)
        sys.modules["extapi_under_test"] = mod
        spec.loader.exec_module(mod)
        mod.ensure_schema()
        mod.is_available = lambda: True
        sys.modules["backend.premium"] = types.SimpleNamespace(load_core_premium=lambda name: mod)

    def tearDown(self):
        for k, v in self.saved.items():
            if v is None:
                sys.modules.pop(k, None)
            else:
                sys.modules[k] = v

    def test_only_admin_gets_the_tools(self):
        self.assertTrue(t.available(True))
        self.assertFalse(t.available(False))

    def test_create_change_list_delete(self):
        tool = {"name": "list_files", "description": "List files", "kind": "command",
                "argv": ["ls", "-la", "{path}"], "cwd": "/tmp", "read": True,
                "params": [{"name": "path", "type": "string", "required": True}]}
        with self.assertRaises(t.AppsToolError):
            t.call("a1", t.SAVE, {"name": "Porto", "tools": [tool]})
        out = json.loads(t.call("a1", t.SAVE, {"name": "Porto", "project_path": "/tmp", "tools": [tool]}, True))
        cid = out["app"]["id"]
        self.assertEqual(out["app"]["address"], "/mcp/c/porto")
        out = json.loads(t.call("a1", t.SAVE, {"id": cid, "instructions": "Read only."}, True))
        self.assertEqual(out["app"]["instructions"], "Read only.")
        self.assertEqual(out["app"]["tools"][0]["name"], "list_files")
        self.assertEqual(len(json.loads(t.call("a1", t.LIST, {}))["apps"]), 1)
        t.call("a1", t.SAVE, {"id": cid, "tools": json.dumps([tool, dict(tool, name="more")])}, True)
        self.assertEqual(len(json.loads(t.call("a1", t.LIST, {}))["apps"][0]["tools"]), 2)
        t.call("a1", t.DELETE, {"id": cid}, True)
        self.assertEqual(json.loads(t.call("a1", t.LIST, {}))["apps"], [])

    def test_limits_can_be_set_and_merged(self):
        tool = {"name": "ls", "description": "List", "kind": "command", "argv": ["ls"], "read": True}
        out = json.loads(t.call("a1", t.SAVE, {"name": "Lim", "project_path": "/tmp", "tools": [tool],
                                               "limits_set": {"command_seconds_max": 300}}, True))
        cid = out["app"]["id"]
        self.assertEqual(out["app"]["limits"]["command_seconds_max"], 300)
        out = json.loads(t.call("a1", t.SAVE, {"id": cid, "limits_set": {"result_chars": 500000}}, True))
        self.assertEqual(out["app"]["limits"]["command_seconds_max"], 300)
        self.assertEqual(out["app"]["limits"]["result_chars"], 500000)
        with self.assertRaises(t.AppsToolError):
            t.call("a1", t.SAVE, {"id": cid, "limits_set": {"tools_max": 9999}}, True)
        t.call("a1", t.DELETE, {"id": cid}, True)

    def test_token_follows_the_app(self):
        mod = sys.modules["extapi_under_test"]
        tool = {"name": "ls", "description": "List", "kind": "command", "argv": ["ls"], "read": True}
        out = json.loads(t.call("a1", t.SAVE, {"name": "Follow", "project_path": "/tmp", "tools": [tool]}, True))
        cid, key = out["app"]["id"], "c:follow"
        everything = mod.create_token("hub", "a1", "all", {key: "*"})
        reads = mod.create_token("hub", "a1", "reads", {key: "read"})
        snapshot = mod.create_token("hub", "a1", "snap", {key: ["ls"]})
        self.assertEqual(everything["scopes"][key], "*")
        self.assertEqual(reads["scopes"][key], "read")
        self.assertEqual(snapshot["scopes"][key], ["ls"])
        with self.assertRaises(ValueError):
            mod.create_token("hub", "a1", "bad", {key: "everything"})
        # What an older editor sends back after opening a token that follows the app.
        self.assertEqual(mod.update_token("hub", "a1", everything["id"], None, {key: ["*"]})["scopes"][key], "*")
        self.assertEqual(mod.update_token("hub", "a1", reads["id"], None, {key: list("read")})["scopes"][key], "read")
        write = {"name": "rm", "description": "Remove", "kind": "command", "argv": ["rm"], "read": False}
        t.call("a1", t.SAVE, {"id": cid, "tools": json.dumps([tool, write])}, True)

        def names(token):
            with mod._conn() as conn:
                row = conn.execute("SELECT * FROM extapi_tokens WHERE id = ?", (token["id"],)).fetchone()
            return sorted(x["name"] for x in mod._granted_custom(dict(row)).get("follow", {}).get("tools", []))
        self.assertEqual(names(everything), ["ls", "rm"])
        self.assertEqual(names(reads), ["ls"])
        self.assertEqual(names(snapshot), ["ls"])

    def test_non_admin_and_bad_input_are_refused(self):
        with self.assertRaises(t.AppsToolError):
            t.call("u2", t.LIST, {})
        with self.assertRaises(t.AppsToolError):
            t.call("a1", t.SAVE, {"name": "X", "tools": [{"name": "Bad Name", "description": "d", "kind": "command",
                                                            "argv": ["ls"]}]}, True)
        with self.assertRaises(t.AppsToolError):
            t.call("a1", t.DELETE, {"id": 999}, True)


if __name__ == "__main__":
    unittest.main()
