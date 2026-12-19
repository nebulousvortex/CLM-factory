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

    def test_catalog_and_plan_compile_without_modifying_project(self):
        base = f"/api/projects/{self.pid}"
        catalog = self.client.get(base + "/catalog").json()
        self.assertEqual(len(catalog["slides"]), 3)
        self.assertNotIn("objects", catalog["slides"][0])
        slide = self.client.get(base + "/catalog", params={"slideId": "s001"}).json()["slides"][0]
        obj = next(obj for obj in slide["objects"] if obj["text"] and obj["bounds"]
                   and min(obj["bounds"]["w"], obj["bounds"]["h"]) >= .005)
        self.assertTrue(obj["id"])
        self.assertTrue(obj["bounds"]["w"] > 0)
        for item in slide["objects"]:
            if box := item["bounds"]:
                self.assertLessEqual(box["x"] + box["w"], 1.000001)
                self.assertLessEqual(box["y"] + box["h"], 1.000001)
        self.assertEqual(self.client.get(base + "/catalog", params={"slideId": "unknown"}).status_code, 404)
        plan = {
            "schemaVersion": 1, "revision": catalog["revision"], "importId": catalog["importId"],
            "mainRoute": ["s001", "s003"],
            "actions": [
                {"id": "next", "source": "s001", "target": "s003", "trigger": "next"},
                {"id": "detail", "source": "s001", "target": "s002", "trigger": "hotspot", "objectId": obj["id"]},
                {"id": "continue", "source": "s002", "target": "s003", "trigger": "next"},
                {"id": "return", "source": "s002", "target": "s001", "trigger": "back"},
            ],
        }
        validator = base + "/scenario-plan/validate"
        report = self.client.post(validator, json=plan).json()
        self.assertTrue(report["valid"], report["issues"])
        self.assertEqual(report["resolvedHotspots"][0]["area"], obj["bounds"])
        self.assertEqual(report["settings"]["navigation"]["slides"]["s002"]["back"], "s001")
        self.assertEqual(report["reachable"], ["s001", "s002", "s003"])
        self.assertEqual(self.client.post(base + "/preview", json=report["settings"]).status_code, 200)
        self.assertEqual(self.repo.get(self.pid), self.project)

        plan["actions"][1]["objectId"] = "missing"
        report = self.client.post(validator, json=plan).json()
        self.assertFalse(report["valid"])
        self.assertIsNone(report["settings"])
        self.assertIn("missing_anchor", {issue["code"] for issue in report["issues"]})
        self.assertNotIn("s002", report["reachable"])
        self.assertIn("s002", report["contents"])
        self.assertEqual(self.client.post(validator, json={**plan, "revision": 1}).status_code, 409)
        self.assertEqual(self.client.post(validator, json={**plan, "importId": "0" * 32}).status_code, 409)
        self.assertEqual(self.repo.get(self.pid), self.project)

    def test_plan_requires_disambiguation_and_a_path_to_a_terminal(self):
        from app.scenario_plan import ScenarioPlan, validate_plan

        plan = ScenarioPlan.model_validate({
            "schemaVersion": 1, "revision": 0, "importId": self.project["importId"],
            "mainRoute": ["s001", "s003"],
            "actions": [
                {"id": "next", "source": "s001", "target": "s003", "trigger": "next"},
                {"id": "branch", "source": "s001", "target": "s002", "trigger": "hotspot", "text": "same"},
            ],
        })
        area = {"x": .1, "y": .1, "w": .2, "h": .2}
        objects = [{"id": name, "text": "Same", "bounds": area, "internalLinks": [], "animationTrigger": False}
                   for name in ("left", "right")]
        report = validate_plan(self.project, plan, lambda slide: objects)
        ambiguous = next(issue for issue in report["issues"] if issue["code"] == "ambiguous_anchor")
        self.assertEqual([obj["id"] for obj in ambiguous["candidates"]], ["left", "right"])
        self.assertNotIn("s002", report["reachable"])

        plan.actions[1].objectId = "right"
        report = validate_plan(self.project, plan, lambda slide: objects)
        self.assertIn("s002", report["reachable"])
        self.assertIn("no_path_to_terminal", {issue["code"] for issue in report["issues"]})
        self.assertIsNone(report["settings"])

    def attach_png(self):
        from PIL import Image

        source = io.BytesIO()
        Image.new("RGBA", (30, 20), (200, 15, 80, 140)).save(source, "PNG")
        original = source.getvalue()
        base = f"/api/projects/{self.pid}"
        response = self.client.put(base + "/attachments", params={"name": "Иллюстрация.png"}, content=original)
        self.assertEqual(response.status_code, 202, response.text)
        asset_id = response.json()["assetId"]
        queued = self.repo.claim("test")
        self.repo.finish(queued["id"], "test", result=execute(self.repo, queued))
        return asset_id, original

    def test_attachment_layer_roundtrip_preserves_original_and_builds_offline(self):
        asset_id, original = self.attach_png()
        base = f"/api/projects/{self.pid}"
        layer = {"id": "illustration", "slideId": "s001", "assetId": asset_id,
                 "x": .65, "y": .7, "w": .3, "h": .2}
        settings = {**self.project["settings"], "layers": [layer]}
        saved = self.client.post(base + "/settings", json=settings)
        self.assertEqual(saved.status_code, 200, saved.text)
        response = self.client.get(base + "/archive")
        with zipfile.ZipFile(io.BytesIO(response.content)) as archive:
            manifest = json.loads(archive.read("project.json"))
            self.assertEqual(manifest["version"], 2)
            self.assertEqual(archive.read(f"attachments/{asset_id}.png"), original)
            self.assertFalse(any(name.startswith("assets/") for name in archive.namelist()))
        restored = self.client.put("/api/project-file", content=response.content)
        self.assertEqual(restored.status_code, 201, restored.text)
        import_job = self.repo.claim("test")
        self.repo.finish(import_job["id"], "test", result=execute(self.repo, import_job))
        project = self.repo.get(restored.json()["id"])
        self.assertEqual(project["settings"], saved.json()["settings"])
        asset = project["attachments"][asset_id]
        preview = self.client.post(f'/api/projects/{project["id"]}/preview', json=project["settings"]).json()["html"]
        self.assertIn(f'/assets/{asset["file"]}', preview)
        destination = build(project, self.root / project["id"], project["settings"])
        with zipfile.ZipFile(destination / "presentation.zip") as archive:
            self.assertIn(f'presentation/assets/{asset["file"]}', archive.namelist())
            self.assertIn(b'data-layer-id="illustration"', archive.read("presentation/index.html"))
            self.assertNotIn(f"attachments/{asset_id}.png", archive.namelist())

    def test_standalone_media_slide_roundtrip_and_navigation(self):
        asset_id, original = self.attach_png()
        base = f"/api/projects/{self.pid}"
        media = {"id": "media-illustration", "assetId": asset_id, "title": "Иллюстрация", "fit": "cover"}
        order = ["s001", media["id"], "s002", "s003"]
        plan = {
            "schemaVersion": 1, "revision": 0, "importId": self.project["importId"],
            "mediaSlides": [media], "order": order, "mainRoute": ["s001", media["id"], "s003"],
            "actions": [
                {"id": "open", "source": "s001", "target": media["id"], "trigger": "next"},
                {"id": "continue", "source": media["id"], "target": "s003", "trigger": "next"},
                {"id": "more", "source": media["id"], "target": "s002", "trigger": "hotspot",
                 "objectId": media["id"]},
                {"id": "close", "source": media["id"], "target": "s001", "trigger": "back"},
                {"id": "end", "source": "s002", "target": "s003", "trigger": "next"},
            ],
        }
        validator = base + "/scenario-plan/validate"
        invalid = self.client.post(validator, json={
            **plan, "mediaSlides": [{**media, "assetId": "0" * 64}],
        }).json()
        self.assertIn("invalid_media_slides", [issue["code"] for issue in invalid["issues"]])
        report = self.client.post(validator, json=plan).json()
        self.assertTrue(report["valid"], report["issues"])
        self.assertEqual(report["reachable"], order)
        settings = report["settings"]
        self.assertEqual(self.client.post(base + "/settings", json=settings).status_code, 200)
        catalog = self.client.get(base + "/catalog", params={"slideId": media["id"]}).json()["slides"][0]
        self.assertEqual(catalog["objects"][0]["assetId"], asset_id)
        self.assertIsNone(catalog["source"])
        self.assertNotIn("reference", catalog)

        archive_response = self.client.get(base + "/archive")
        with zipfile.ZipFile(io.BytesIO(archive_response.content)) as archive:
            project = json.loads(archive.read("project.json"))
            self.assertEqual(project["version"], 3)
            self.assertEqual(project["slideIds"], ["s001", "s002", "s003"])
            self.assertEqual(project["settings"]["mediaSlides"], [media])
            self.assertEqual(archive.read(f"attachments/{asset_id}.png"), original)
        restored = self.client.put("/api/project-file", content=archive_response.content)
        self.assertEqual(restored.status_code, 201, restored.text)
        job = self.repo.claim("test")
        self.repo.finish(job["id"], "test", result=execute(self.repo, job))
        pid = restored.json()["id"]
        project = self.repo.get(pid)
        public = self.client.get(f"/api/projects/{pid}").json()
        self.assertEqual([slide["id"] for slide in public["slides"]], ["s001", "s002", "s003", media["id"]])
        self.assertEqual(project["settings"], settings)
        destination = build(project, self.root / pid, settings)
        with zipfile.ZipFile(destination / "presentation.zip") as archive:
            manifest = json.loads(archive.read("presentation/manifest.json"))
            self.assertEqual([slide["id"] for slide in manifest["slides"]], order)
            self.assertIsNone(manifest["slides"][1]["sourceNumber"])
            self.assertIn(b'data-slide-id="media-illustration"', archive.read("presentation/index.html"))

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
