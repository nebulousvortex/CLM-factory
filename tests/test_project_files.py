import io
import importlib.util
import json
from pathlib import Path
import re
import tempfile
import unittest
import uuid
import zipfile

from fastapi.testclient import TestClient
from app.converter import build, inspect_pptx
from app.native import render_pptx
from backend.api import create_app
from backend.config import Config
from backend.worker import execute
from make_fixture import make_fixture


class ProjectFilesTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        self.root = Path(self.temporary.name)
        self.config = Config(self.root, "sqlite:///" + (self.root / "studio.sqlite3").as_posix())
        self.app = create_app(self.config)
        self.repo = self.app.state.repo
        self.addCleanup(self.repo.engine.dispose)
        self.client = TestClient(self.app)
        self.addCleanup(self.client.close)
        self.pid = uuid.uuid4().hex
        self.directory = self.root / self.pid
        self.directory.mkdir()
        make_fixture(self.directory / "source.pptx")
        project = {"id": self.pid, "name": "Transfer test", "created": "2026-01-01", "status": "ready",
                   "mode": "native", "warning": "", **inspect_pptx(self.directory / "source.pptx")}
        render_pptx(self.directory / "source.pptx", self.directory, project, lambda *args: None)
        project["settings"] = {"title": "Portable", "transition": "none", "order": ["s001", "s003", "s002"],
                               "analytics": True, "allowPartial": False, "navigation": {"enabled": True,
                               "schemaVersion": 2, "mode": "graph", "slides": {
                                   "s001": {"links": [{"id": "next", "target": "s003", "label": ""}],
                                            "defaultLink": "next", "next": "s003", "hotspots": []},
                                   "s003": {"links": [{"id": "last", "target": "s002", "label": ""}],
                                            "defaultLink": "last", "next": "s002", "hotspots": []},
                                   "s002": {"links": [], "defaultLink": None, "next": None, "hotspots": []}},
                               "canvas": {"mode": "manual", "positions": {"s003": {"x": -320, "y": 700}}},
                               "main": ["s001", "s003", "s002"], "branches": []}}
        from app.converter import validate_settings
        project["settings"] = validate_settings(project["settings"], project)
        self.project = self.repo.create(project)

    def test_preview_uses_exported_slides_without_building_or_copying(self):
        response = self.client.post(f"/api/projects/{self.pid}/preview", json=self.project["settings"])
        self.assertEqual(response.status_code, 200, response.text)
        html = response.json()["html"]
        config = json.loads(re.search(r"window.CLM_CONFIG=(.*?);</script>", html).group(1))
        self.assertFalse((self.directory / "builds").exists())
        self.assertEqual(self.repo.get(self.pid)["revision"], 0)
        self.assertEqual(self.repo.get(self.pid)["status"], "ready")
        destination = build(self.project, self.directory, self.project["settings"])
        exported = json.loads((destination / "presentation/manifest.json").read_text(encoding="utf-8"))
        self.assertFalse(config.pop("analytics"))
        self.assertTrue(config.pop("studioPreview"))
        self.assertTrue(exported.pop("analytics"))
        self.assertEqual(config, exported)
        exported_html = (destination / "presentation/index.html").read_text(encoding="utf-8")
        sections = lambda value: value.split('<div class="slides">', 1)[1].split('</div></main>', 1)[0]
        self.assertEqual(sections(html).replace(f"/files/{self.pid}/assets/", "assets/"), sections(exported_html))
        for name in ("player.js", "vendor/reveal.js", "scene-runtime.js"):
            self.assertEqual(self.client.get("/runtime/" + name).status_code, 200)
        self.assertEqual(self.client.get("/runtime/LICENSE").status_code, 404)

    def test_archive_roundtrip_restores_settings_and_font_under_new_id(self):
        self.roundtrip()

    @unittest.skipUnless(importlib.util.find_spec("fitz"), "PDF support is optional")
    def test_archive_roundtrip_with_optional_pdf(self):
        import fitz

        with fitz.open() as document:
            for _ in range(3):
                document.new_page()
            document.save(self.directory / "source.pdf")
        self.roundtrip()

    def roundtrip(self):
        response = self.client.get(f"/api/projects/{self.pid}/archive")
        self.assertEqual(response.status_code, 200)
        with zipfile.ZipFile(io.BytesIO(response.content)) as archive:
            self.assertIn("source.pptx", archive.namelist())
            self.assertIn("font.woff2", archive.namelist())
            self.assertFalse(any(name.startswith(("assets/", "builds/")) for name in archive.namelist()))
        restored = self.client.put("/api/project-file", content=response.content)
        self.assertEqual(restored.status_code, 201, restored.text)
        pid = restored.json()["id"]
        self.assertNotEqual(pid, self.pid)
        job = self.repo.claim("test")
        result = execute(self.repo, job)
        self.repo.finish(job["id"], "test", result=result)
        project = self.repo.get(pid)
        self.assertEqual(project["status"], "ready")
        if (self.directory / "source.pdf").is_file():
            self.assertTrue(project["hasReference"])
        self.assertEqual(project["settings"], self.project["settings"])
        self.assertEqual((self.root / pid / "assets/fonts/clm-default.woff2").read_bytes(),
                         (self.directory / "assets/fonts/clm-default.woff2").read_bytes())
        self.assertEqual(self.repo.get(self.pid)["revision"], 0)

    def test_invalid_archives_do_not_create_projects_or_extract_files(self):
        source = (self.directory / "source.pptx").read_bytes()
        cases = [
            {"format": "wrong", "version": 1},
            {"format": "clm-factory-project", "version": 200},
            [],
        ]
        for document in cases:
            data = io.BytesIO()
            with zipfile.ZipFile(data, "w") as archive:
                archive.writestr("project.json", json.dumps(document))
                archive.writestr("source.pptx", source)
            self.assertEqual(self.client.put("/api/project-file", content=data.getvalue()).status_code, 400)
        for name in ("../escaped.txt", "assets/untrusted.html", "C:/escaped.txt", "source.PPTX"):
            data = io.BytesIO()
            with zipfile.ZipFile(data, "w") as archive:
                archive.writestr("project.json", "{}")
                archive.writestr("source.pptx", source)
                archive.writestr(name, "unsafe")
            self.assertEqual(self.client.put("/api/project-file", content=data.getvalue()).status_code, 400)
        self.assertEqual(len(self.repo.all()), 1)
        self.assertFalse((self.root / "escaped.txt").exists())
        self.assertEqual(list(self.root.glob("project-upload-*")), [])
        self.assertEqual(list(self.root.glob("project-import-*")), [])


if __name__ == "__main__":
    unittest.main()
