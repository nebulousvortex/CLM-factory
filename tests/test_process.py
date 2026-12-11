"""Exercise the installed launcher and persisted queue across an API restart."""

import json
import os
from pathlib import Path
import socket
import subprocess
import sys
import tempfile
import time
import unittest
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from make_fixture import make_fixture
from backend.processes import spawn, terminate


class ProcessTests(unittest.TestCase):
    def test_queued_import_survives_restart_and_build_runs_outside_api(self):
        with tempfile.TemporaryDirectory() as temporary:
            data = Path(temporary)
            source = make_fixture(data / "input.pptx")
            with socket.socket() as sock:
                sock.bind(("127.0.0.1", 0))
                port = sock.getsockname()[1]
            base = f"http://127.0.0.1:{port}"
            env = {
                **os.environ,
                "CLM_DATA_DIR": str(data / "storage"),
                "CLM_DATABASE_URL": "sqlite:///" + (data / "studio.sqlite3").as_posix(),
                "CLM_AUTH_USER": "",
                "CLM_AUTH_PASSWORD": "",
            }

            def request(path, method="GET", body=None):
                value = json.dumps(body).encode() if isinstance(body, dict) else body
                with urlopen(
                    Request(base + path, data=value, method=method, headers={"Content-Type": "application/json"}),
                    timeout=10,
                ) as response:
                    return json.load(response)

            def wait_for(predicate):
                deadline = time.monotonic() + 20
                while time.monotonic() < deadline:
                    try:
                        if predicate():
                            return
                    except (OSError, ValueError):
                        pass
                    time.sleep(0.1)
                self.fail("Launcher or queue did not become ready")

            def stop(process):
                terminate(process)

            with (data / "server.log").open("w", encoding="utf-8") as log:
                api = spawn(
                    [sys.executable, str(ROOT / "server.py"), "api", "--port", str(port)],
                    cwd=ROOT,
                    env=env,
                    stdout=log,
                    stderr=log,
                )
                try:
                    wait_for(lambda: request("/api/health")["status"] == "ok")
                    project = request("/api/projects", "POST", {"name": "Restart fixture"})
                    pid = project["id"]
                    request(f"/api/projects/{pid}/pptx", "PUT", source.read_bytes())
                    job = request(f"/api/projects/{pid}/process", "POST", {})["jobId"]
                    self.assertEqual(request("/api/jobs/" + job)["status"], "queued")
                finally:
                    stop(api)
                server = spawn(
                    [sys.executable, str(ROOT / "server.py"), "serve", "--port", str(port)],
                    cwd=ROOT,
                    env=env,
                    stdout=log,
                    stderr=log,
                )
                try:
                    wait_for(lambda: request("/api/jobs/" + job)["status"] == "done")
                    self.assertEqual(request("/api/projects/" + pid)["status"], "ready")
                    build = request(f"/api/projects/{pid}/builds", "POST", {})["jobId"]
                    self.assertEqual(request("/api/health")["status"], "ok")
                    wait_for(lambda: request("/api/jobs/" + build)["status"] == "done")
                    self.assertTrue(request("/api/jobs/" + build)["result"]["portal"]["staticValidated"])
                finally:
                    stop(server)


if __name__ == "__main__":
    unittest.main()
