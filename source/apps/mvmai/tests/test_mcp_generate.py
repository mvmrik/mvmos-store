import json
import unittest

from apps.mvmai import mcp_generate as g


class DraftTests(unittest.TestCase):
    def test_draft_is_read_from_text_around_json(self):
        answer = 'Here you go:\n{"tools":[{"name":"list_orders","description":"List","method":"get",' \
                 '"path":"/api/orders","read":true,"params":[{"name":"status","type":"weird"}]}],' \
                 '"instructions":"Statuses: new, paid."}\nDone.'
        draft = g.parse_draft(answer)
        tool = draft["tools"][0]
        self.assertEqual(tool["method"], "GET")
        self.assertEqual(tool["kind"], "http")
        self.assertEqual(tool["params"][0]["type"], "string")
        self.assertEqual(draft["instructions"], "Statuses: new, paid.")

    def test_no_tools_or_no_json_is_refused(self):
        for bad in ("", "no json here", '{"tools":[]}', '{"tools":"x"}', "{broken"):
            with self.assertRaises(ValueError):
                g.parse_draft(bad)

    def test_unknown_method_falls_back_and_sizes_are_capped(self):
        answer = json.dumps({"tools": [{"name": "x" * 90, "description": "d" * 900, "method": "TRACE", "path": "/a",
                                        "params": [{"name": "p%d" % i} for i in range(50)]}]})
        tool = g.parse_draft(answer)["tools"][0]
        self.assertEqual(tool["method"], "GET")
        self.assertEqual(len(tool["name"]), 30)
        self.assertEqual(len(tool["description"]), 500)
        self.assertEqual(len(tool["params"]), 20)

    def test_prompt_carries_wishes_address_and_material(self):
        prompt = g.build_prompt("only reading", "http://127.0.0.1:8000", "=== routes/api.php ===")
        for part in ("only reading", "http://127.0.0.1:8000", "routes/api.php", "ONE JSON object"):
            self.assertIn(part, prompt)


class ProjectContextTests(unittest.TestCase):
    def test_routes_are_read_and_secrets_and_vendor_are_not(self):
        import importlib
        import os
        import tempfile
        if os.geteuid() != 0:
            self.skipTest("reads the folder as another Linux user, which needs root")
        desk = importlib.import_module("backend.apps.mvmai.backend")
        root = tempfile.mkdtemp()
        for sub in ("routes", "vendor/x", "app/Http/Controllers"):
            os.makedirs(os.path.join(root, sub))
        files = {"routes/api.php": "<?php Route::get('/a', fn() => 1);", ".env": "APP_KEY=TOPSECRET",
                 "vendor/x/lib.php": "<?php // VENDORCODE", "config.json": '{"password":"x"}',
                 "app/Http/Controllers/OrderController.php": "<?php class OrderController {}"}
        for rel, text in files.items():
            with open(os.path.join(root, rel), "w") as fh:
                fh.write(text)
        session = {"effective_user": "root"}
        text = desk.mcp_project_context(session, root)
        self.assertIn("Route::get", text)
        self.assertIn("OrderController", text)
        for hidden in ("TOPSECRET", "VENDORCODE", '"password"'):
            self.assertNotIn(hidden, text)
        with self.assertRaises(Exception):
            desk.mcp_project_context(session, os.path.join(root, "missing"))

    def test_shared_folder_is_read_through_the_sharing_helpers(self):
        import importlib
        desk = importlib.import_module("backend.apps.mvmai.backend")
        tree = {
            "proj": [{"name": "routes", "type": "dir"}, {"name": "vendor", "type": "dir"}, {"name": ".env", "type": "file", "size": 9}],
            "proj/routes": [{"name": "api.php", "type": "file", "size": 30}],
            "proj/vendor": [{"name": "x.php", "type": "file", "size": 5}],
        }
        files = {"proj/routes/api.php": b"<?php Route::get('/orders');"}

        class Fake:
            calls = []

            @staticmethod
            def shared_listing(owner, folder_id, path):
                Fake.calls.append(path)
                return tree[path], ["read"]

            @staticmethod
            def shared_read_head(owner, folder_id, path, max_bytes):
                return files[path]

        text = desk._mcp_shared_context(Fake, {"effective_user": "me"}, {"folderId": 3, "path": "proj"})
        self.assertIn("Route::get('/orders')", text)
        self.assertNotIn("proj/vendor", Fake.calls)
        with self.assertRaises(ValueError):
            desk._mcp_shared_context(Fake, {"effective_user": "me"}, {"folderId": "x", "path": "proj"})


if __name__ == "__main__":
    unittest.main()
