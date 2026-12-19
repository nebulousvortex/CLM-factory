import json
from pathlib import Path
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from fastapi.testclient import TestClient
from backend.api import create_app
from backend.config import Config
from backend.database import Conflict, Repository, jobs


class BackendTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        self.data = Path(self.temporary.name)
        self.config = Config(self.data, "sqlite:///" + (self.data / "studio.sqlite3").as_posix())
        self.app = create_app(self.config)
        self.repo = self.app.state.repo
        self.client = TestClient(self.app)
        self.addCleanup(self.client.close)
        self.addCleanup(self.repo.engine.dispose)

    def project(self):
        response = self.client.post("/api/projects", json={"name": "Test"})
        self.assertEqual(response.status_code, 201)
        doc = response.json()
        self.repo.patch(doc["id"], status="ready", slides=[{"id": i} for i in ["a", "b", "c"]])
        return doc["id"]

    def test_api_settings_optimistic_lock_and_origin(self):
        pid = self.project()
        url = f"/api/projects/{pid}/settings"
        first = self.client.post(url, json={"title": "First"}, headers={"If-Match": "0"})
        self.assertEqual(first.status_code, 200)
        self.assertEqual(first.json()["revision"], 1)
        self.assertEqual(self.client.post(url, json={"title": "Old tab"}, headers={"If-Match": "0"}).status_code, 409)
        self.repo.patch(pid, progress=80, message="background progress")
        self.assertEqual(self.client.post(url, json={"title": "Second"}, headers={"If-Match": "1"}).status_code, 200)
        self.assertEqual(self.repo.get(pid)["settings"]["title"], "Second")
        self.assertEqual(
            self.client.post(url, json={}, headers={"Origin": "https://elsewhere.invalid"}).status_code, 403
        )
        self.assertEqual(self.client.post(url, json={"analytics": "false"}).status_code, 422)

    def test_queue_survives_repository_restart_and_reclaims_expired_lease(self):
        pid = self.project()
        job = self.repo.enqueue(pid, "import", {})
        with self.assertRaises(Conflict):
            self.repo.enqueue(pid, "import", {})
        restarted = Repository(self.config, migrate=False)
        self.addCleanup(restarted.engine.dispose)
        self.assertEqual(restarted.job(job["id"])["status"], "queued")
        self.assertEqual(restarted.claim("old")["id"], job["id"])
        self.assertIsNone(self.repo.claim("new"))
        with self.repo.write() as connection:
            connection.execute(jobs.update().where(jobs.c.id == job["id"]).values(heartbeat=0))
        self.assertEqual(self.repo.claim("new")["owner"], "new")
        self.assertFalse(restarted.finish(job["id"], "old", result={"obsolete": True}))
        with self.assertRaises(Conflict):
            restarted.patch_owned(job["id"], "old", pid, message="obsolete progress")
        self.assertTrue(self.repo.finish(job["id"], "new", result={"ok": True}))
        self.assertEqual(restarted.job(job["id"])["result"], {"ok": True})

    def test_new_build_endpoint_is_asynchronous(self):
        pid = self.project()
        response = self.client.post(f"/api/projects/{pid}/builds", json={})
        self.assertEqual(response.status_code, 202)
        jid = response.json()["jobId"]
        self.assertEqual(self.client.get("/api/jobs/" + jid).json()["status"], "queued")
        self.assertEqual(self.client.get("/api/health").status_code, 200)

    def test_build_conflicts_leave_project_unchanged(self):
        pid = self.project()
        base = f"/api/projects/{pid}"
        self.assertEqual(self.client.post(base + "/settings", json={"title": "Saved"}).status_code, 200)
        saved = self.repo.get(pid)
        for endpoint in ("/builds", "/build"):
            stale = self.client.post(base + endpoint, json={"title": "Stale"}, headers={"If-Match": '"0"'})
            self.assertEqual(stale.status_code, 409)
            self.assertEqual(self.repo.get(pid), saved)

        queued = self.client.post(base + "/builds", headers={"If-Match": "1"})
        self.assertEqual(queued.status_code, 202)
        self.assertEqual(queued.json()["revision"], 1)
        snapshot = self.repo.job(queued.json()["jobId"])["payload"]
        self.assertEqual(snapshot["snapshot"], saved)
        self.assertEqual(snapshot["settings"], saved["settings"])
        building = self.repo.get(pid)
        for endpoint in ("/builds", "/build"):
            busy = self.client.post(base + endpoint, json={"title": "Busy"}, headers={"If-Match": "1"})
            self.assertEqual(busy.status_code, 409)
            self.assertEqual(self.repo.get(pid), building)

    def test_build_with_settings_atomically_saves_and_queues_revision(self):
        pid = self.project()
        response = self.client.post(
            f"/api/projects/{pid}/builds", json={"title": "New"}, headers={"If-Match": "0"}
        )
        self.assertEqual(response.status_code, 202)
        job = self.repo.job(response.json()["jobId"])["payload"]
        project = self.repo.get(pid)
        self.assertEqual(response.json()["revision"], 1)
        self.assertEqual(job["snapshot"]["revision"], project["revision"])
        self.assertEqual(job["settings"], project["settings"])
        self.assertEqual(project["settings"]["title"], "New")

    def test_build_rejects_replaced_import_at_same_revision(self):
        pid = self.project()
        base = f"/api/projects/{pid}"
        self.repo.patch(pid, importId="1" * 32)
        project = self.repo.get(pid)
        headers = {"If-Match": str(project["revision"]), "X-CLM-Import-Id": "0" * 32}
        response = self.client.post(base + "/builds", json={"title": "Stale plan"}, headers=headers)
        self.assertEqual(response.status_code, 409)
        self.assertEqual(self.repo.get(pid), project)
        headers["X-CLM-Import-Id"] = project["importId"]
        self.assertEqual(self.client.post(base + "/builds", headers=headers).status_code, 202)

    def test_build_snapshot_cannot_become_current_after_new_edits(self):
        pid = self.project()
        job = self.repo.enqueue(pid, "build", {})
        self.repo.claim("worker")
        self.repo.settings(pid, {"title": "New revision"})
        self.repo.patch_owned(job["id"], "worker", pid, expected_revision=0, lastBuild={"old": True}, status="ready")
        self.assertNotIn("lastBuild", self.repo.get(pid))

    def test_soft_delete_preserves_files_and_hides_downloads(self):
        pid = self.project()
        directory = self.config.directory(pid)
        (directory / "assets").mkdir()
        file = directory / "assets/example.svg"
        file.write_text("original")
        self.assertEqual(self.client.get(f"/files/{pid}/assets/example.svg").status_code, 200)
        self.assertEqual(self.client.delete("/api/projects/" + pid).status_code, 200)
        self.assertEqual(self.client.get("/api/projects").json(), [])
        self.assertNotEqual(self.client.get(f"/files/{pid}/assets/example.svg").status_code, 200)
        self.assertEqual(file.read_text(), "original")

    def test_upload_and_path_boundaries(self):
        doc = self.client.post("/api/projects", json={}).json()
        pid = doc["id"]
        self.assertEqual(self.client.put(f"/api/projects/{pid}/pptx", content=b"PKsource").status_code, 200)
        self.assertEqual(self.client.put(f"/api/projects/{pid}/pptx", content=b"invalid").status_code, 400)
        self.assertEqual((self.config.directory(pid) / "source.pptx").read_bytes(), b"PKsource")
        self.assertFalse((self.config.directory(pid) / "source.upload").exists())
        self.assertNotEqual(self.client.get(f"/files/{pid}/builds/../../studio.sqlite3").status_code, 200)

    def test_auth_protects_api_and_files(self):
        config = Config(self.data, self.config.database_url, "colleague", "private")
        app = create_app(config)
        self.addCleanup(app.state.repo.engine.dispose)
        with TestClient(app) as client:
            self.assertEqual(client.get("/api/projects").status_code, 401)
            self.assertEqual(client.get("/api/projects", auth=("colleague", "wrong")).status_code, 401)
            self.assertEqual(client.get("/api/projects", auth=("colleague", "private")).status_code, 200)

    def test_legacy_import_preserves_original_json_and_resources(self):
        pid = "f" * 32
        directory = self.config.directory(pid)
        directory.mkdir()
        path = directory / "project.json"
        raw = json.dumps(
            {
                "id": pid,
                "name": "Legacy",
                "created": "now",
                "status": "ready",
                "slides": [],
                "settings": {"title": "Unchanged"},
            }
        )
        path.write_text(raw, encoding="utf-8")
        (directory / "source.pptx").write_bytes(b"original")
        self.repo.import_legacy()
        self.repo.import_legacy()
        self.assertEqual(len(self.repo.all()), 1)
        self.assertEqual(self.repo.get(pid)["settings"]["title"], "Unchanged")
        self.assertEqual(path.read_text(encoding="utf-8"), raw)
        self.assertEqual((directory / "source.pptx").read_bytes(), b"original")


if __name__ == "__main__":
    unittest.main()
