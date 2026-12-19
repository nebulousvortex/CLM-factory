import importlib.util
import json
from pathlib import Path
import tempfile
import unittest

import httpx


@unittest.skipUnless(importlib.util.find_spec("mcp"), "optional mcp extra is not installed")
class MCPTests(unittest.IsolatedAsyncioTestCase):
    async def test_build_revalidates_plan_and_preserves_import_identity(self):
        from mcp import Client
        from clm_mcp import create_server

        calls = []

        def factory(request):
            payload = json.loads(request.content)
            calls.append(request)
            if request.url.path.endswith("/scenario-plan/validate"):
                return httpx.Response(200, json={
                    "valid": bool(payload["actions"]), "issues": [],
                    "settings": {"title": "Compiled plan"} if payload["actions"] else None,
                })
            self.assertTrue(request.url.path.endswith("/builds"))
            self.assertEqual(payload, {"title": "Compiled plan"})
            self.assertEqual(request.headers["If-Match"], "2")
            self.assertEqual(request.headers["X-CLM-Import-Id"], "1" * 32)
            return httpx.Response(202, json={"jobId": "2" * 32, "revision": 3, "status": "queued"})

        plan = {"schemaVersion": 1, "revision": 2, "importId": "1" * 32, "mainRoute": ["s001"], "actions": []}
        with tempfile.TemporaryDirectory() as temporary, httpx.Client(
            base_url="http://127.0.0.1:8000", transport=httpx.MockTransport(factory)
        ) as api:
            root = Path(temporary)
            server = create_server(api, root, root)
            async with Client(server) as client:
                args = {"project_id": "0" * 32, "plan": plan}
                rejected = await client.call_tool("clm_build", args)
                self.assertFalse(rejected.is_error)
                self.assertFalse(rejected.structured_content["queued"])
                self.assertEqual(len(calls), 1)

                plan["actions"] = [{"id": "end-back", "source": "s001", "target": None, "trigger": "back"}]
                accepted = await client.call_tool("clm_build", args)
                self.assertFalse(accepted.is_error)
                self.assertTrue(accepted.structured_content["queued"])
                self.assertEqual(accepted.structured_content["jobId"], "2" * 32)
                self.assertEqual(len(calls), 3)
