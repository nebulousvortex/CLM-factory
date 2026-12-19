"""Small same-origin API for one authenticated, shared workspace."""

import asyncio
import base64
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from functools import lru_cache
import hashlib
import importlib.util
import json
import secrets
from pathlib import Path
import re
import tempfile
from urllib.parse import urlparse
import uuid

from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import FileResponse, JSONResponse
from pydantic import BaseModel, ConfigDict, Field
from starlette.background import BackgroundTask
from app.converter import validate_settings
from app.attachments import LayerList, MediaSlideList, SOURCE_LIMIT, media_slide_object, original_entry, project_slides
from app.scenario_plan import ScenarioPlan, validate_plan
from .config import Config, ROOT
from .database import Conflict, Repository
from .project_archive import ARCHIVE_LIMIT


class ProjectCreate(BaseModel):
    name: str = Field(default="Новая презентация", max_length=150)


class SettingsInput(BaseModel):
    model_config = ConfigDict(strict=True, extra="forbid")
    title: str = Field(default="", max_length=150)
    transition: str = "slide"
    order: list[str] | None = None
    analytics: bool = True
    allowPartial: bool = False
    navigation: dict | None = None
    layers: LayerList = Field(default_factory=list)
    mediaSlides: MediaSlideList = Field(default_factory=list)


def create_app(config=None):
    config = config or Config.environment()
    if bool(config.auth_user) != bool(config.auth_password):
        raise ValueError("Укажите и CLM_AUTH_USER, и CLM_AUTH_PASSWORD.")
    repo = Repository(config)
    repo.import_legacy()

    @asynccontextmanager
    async def lifespan(_):
        yield
        repo.engine.dispose()

    app = FastAPI(title="CLM Studio API", version="0.5.0", lifespan=lifespan, max_body_size=2_000_000)
    app.state.repo = repo

    @app.middleware("http")
    async def workspace_boundary(request, call_next):
        if config.auth_user:
            try:
                scheme, encoded = request.headers.get("authorization", "").split(" ", 1)
                username, password = base64.b64decode(encoded, validate=True).decode().split(":", 1)
                valid = (
                    scheme.lower() == "basic"
                    and secrets.compare_digest(username.encode(), config.auth_user.encode())
                    and secrets.compare_digest(password.encode(), config.auth_password.encode())
                )
            except (ValueError, UnicodeError):
                valid = False
            if not valid:
                return JSONResponse(
                    {"error": "Требуется вход в рабочую область."},
                    401,
                    headers={"WWW-Authenticate": 'Basic realm="CLM Studio", charset="UTF-8"'},
                )
        if request.method not in ("GET", "HEAD", "OPTIONS"):
            origin = request.headers.get("origin")
            if origin and urlparse(origin).netloc != request.headers.get("host"):
                return JSONResponse({"error": "Запрос с другого сайта отклонён."}, 403)
            try:
                length = int(request.headers.get("content-length", "0"))
                if length < 0:
                    raise ValueError()
            except ValueError:
                return JSONResponse({"error": "Некорректный Content-Length."}, 400)
            if request.method != "PUT" and length > 2_000_000:
                return JSONResponse({"error": "JSON превышает 2 МБ."}, 413)
        response = await call_next(request)
        response.headers["X-Content-Type-Options"] = "nosniff"
        if request.url.path.startswith("/api/"):
            response.headers["Cache-Control"] = "no-store"
        return response

    @app.exception_handler(ValueError)
    async def bad_request(_, error):
        return JSONResponse({"error": str(error)}, 409 if isinstance(error, Conflict) else 400)

    from fastapi.exceptions import RequestValidationError

    @app.exception_handler(RequestValidationError)
    async def invalid_body(_, error):
        return JSONResponse(
            {
                "error": "Некорректные данные запроса.",
                "details": [{"loc": item["loc"], "msg": item["msg"], "type": item["type"]} for item in error.errors()],
            },
            422,
        )

    @app.get("/api/health")
    def health():
        with repo.engine.connect() as connection:
            connection.exec_driver_sql("SELECT 1")
        return {
            "status": "ok",
            "engine": "native-pptx",
            "version": "0.5.0",
            "pdf": importlib.util.find_spec("fitz") is not None,
        }

    def public_project(doc):
        definitions = (doc.get("settings") or {}).get("mediaSlides")
        return {**doc, "slides": project_slides(doc, definitions)} if definitions else doc

    @app.get("/api/projects")
    def list_projects():
        return [public_project(doc) for doc in repo.all()]

    @app.put("/api/project-file", status_code=201, max_body_size=ARCHIVE_LIMIT)
    async def open_project_file(request: Request):
        from .project_archive import import_project

        target = config.data / ("project-upload-" + uuid.uuid4().hex + ".upload")
        total = 0
        try:
            with target.open("wb") as output:
                async for chunk in request.stream():
                    total += len(chunk)
                    if total > ARCHIVE_LIMIT:
                        raise ValueError("Файл проекта превышает лимит загрузки.")
                    await asyncio.to_thread(output.write, chunk)
            return await asyncio.to_thread(import_project, repo, target)
        finally:
            target.unlink(missing_ok=True)

    @app.get("/api/projects/{pid}/archive")
    def save_project_file(pid: str):
        from .project_archive import export_project

        doc = repo.get(pid)
        with tempfile.NamedTemporaryFile(suffix=".clmproj", dir=config.data, delete=False) as temporary:
            target = Path(temporary.name)
        try:
            export_project(doc, config.directory(pid), target)
            name = re.sub(r'[<>:"/\\|?*\x00-\x1f]', "_", doc["name"]).strip(" .") or "project"
            return FileResponse(target, filename=name + ".clmproj", media_type="application/zip",
                                background=BackgroundTask(target.unlink, missing_ok=True))
        except Exception:
            target.unlink(missing_ok=True)
            raise

    @app.post("/api/projects", status_code=201)
    def create_project(body: ProjectCreate):
        return repo.create(
            {
                "id": uuid.uuid4().hex,
                "name": body.name.strip() or "Новая презентация",
                "created": datetime.now(timezone.utc).isoformat(),
                "status": "uploading",
                "progress": 0,
                "slides": [],
                "message": "Загрузка исходников",
            }
        )

    @app.get("/api/projects/{pid}")
    def project(pid: str):
        return public_project(repo.get(pid))

    @app.delete("/api/projects/{pid}")
    def delete_project(pid: str):
        repo.delete(pid)
        return {"deleted": True}

    @app.put("/api/projects/{pid}/attachments", status_code=202, max_body_size=SOURCE_LIMIT)
    async def upload_attachment(pid: str, name: str, request: Request):
        project = repo.get(pid)
        if project["status"] != "ready":
            raise Conflict("Дождитесь завершения обработки проекта.")
        original_entry("0" * 64, name)
        upload_id = uuid.uuid4().hex
        staged = config.directory(pid) / f".attachment-{upload_id}.upload"
        digest = hashlib.sha256()
        size = 0
        accepted = False
        try:
            with staged.open("xb") as output:
                async for chunk in request.stream():
                    size += len(chunk)
                    if size > SOURCE_LIMIT:
                        raise ValueError("Вложение превышает 150 МБ.")
                    digest.update(chunk)
                    await asyncio.to_thread(output.write, chunk)
            if not size:
                raise ValueError("Вложение пустое.")
            asset_id = digest.hexdigest()
            job = repo.enqueue(pid, "attachment", {"assetId": asset_id, "name": name, "uploadId": upload_id})
            accepted = True
            return {"jobId": job["id"], "assetId": asset_id, "status": job["status"]}
        finally:
            if not accepted:
                staged.unlink(missing_ok=True)

    @app.put("/api/projects/{pid}/{kind}", max_body_size=config.upload_limit)
    async def upload(pid: str, kind: str, request: Request):
        if kind not in ("pptx", "pdf"):
            raise HTTPException(404)
        directory = config.directory(pid)
        with repo.write() as connection:
            from .database import projects

            doc = repo.get(pid, connection)
            doc.pop("revision")
            if doc["status"] not in ("uploading", "error"):
                raise Conflict("Загрузка в этот проект уже завершена или выполняется.")
            doc["status"] = "uploading_file"
            connection.execute(projects.update().where(projects.c.id == pid).values(document=doc))
        target = directory / ("source." + kind)
        temporary = target.with_suffix(".upload")
        total = 0
        try:
            with temporary.open("wb") as output:
                async for chunk in request.stream():
                    total += len(chunk)
                    if total > config.upload_limit:
                        raise ValueError("Файл превышает лимит загрузки.")
                    await asyncio.to_thread(output.write, chunk)
            with temporary.open("rb") as source:
                signature = source.read(5)
            if (
                not total
                or (kind == "pptx" and not signature.startswith(b"PK"))
                or (kind == "pdf" and not signature.startswith(b"%PDF"))
            ):
                raise ValueError("Формат файла не соответствует расширению.")
            temporary.replace(target)
        finally:
            temporary.unlink(missing_ok=True)
            repo.patch(pid, status="uploading")
        return {"uploaded": kind}

    @app.post("/api/projects/{pid}/process", status_code=202)
    def process(pid: str):
        doc = repo.get(pid)
        if doc["status"] not in ("uploading", "error", "ready"):
            raise Conflict("Проект уже обрабатывается.")
        if not (config.directory(pid) / "source.pptx").is_file():
            raise ValueError("Сначала загрузите PPTX.")
        job = repo.enqueue(pid, "import", {})
        return {"status": "queued", "jobId": job["id"]}

    def settings_values(body):
        value = body.model_dump(exclude_unset=True)
        if value.get("order") is None:
            value.pop("order", None)
        return value

    def expected_revision(request):
        value = request.headers.get("if-match")
        return int(value.strip('"')) if value else None

    def imported_project(pid):
        project = repo.get(pid)
        if project["status"] not in ("ready", "building") or not project.get("importId"):
            raise Conflict("Каталог пока недоступен. Дождитесь импорта или обновите импорт проекта.")
        return project

    def catalog_objects(pid, project, slide):
        path = config.directory(pid) / "assets" / f"{slide['number']:03}.objects.json"
        try:
            catalog = json.loads(path.read_text(encoding="utf-8"))
        except (FileNotFoundError, json.JSONDecodeError):
            raise Conflict("Каталог недоступен. Обновите импорт проекта.") from None
        if catalog["importId"] != project["importId"]:
            raise Conflict("Каталог изменился. Повторите запрос после импорта.")
        return catalog["objects"]

    def check_catalog_snapshot(pid, project):
        current = imported_project(pid)
        if (current["revision"], current["importId"]) != (project["revision"], project["importId"]):
            raise Conflict("Проект изменился. Получите актуальный каталог.")

    @app.get("/api/projects/{pid}/catalog")
    def slide_catalog(pid: str, slideId: str | None = None):
        project = imported_project(pid)
        slides = []
        for slide in public_project(project)["slides"]:
            if slideId is not None and slide["id"] != slideId:
                continue
            stem = f"{slide['number']:03}"
            entry = {key: slide[key] for key in ("id", "number", "source", "title", "text", "issues")}
            if "mediaAssetId" in slide:
                entry.update(mediaAssetId=slide["mediaAssetId"], mediaFit=slide["mediaFit"],
                             preview=f"/files/{pid}/assets/{slide['mediaPreview']}")
                if slideId is not None:
                    entry["objects"] = [media_slide_object(slide)]
            else:
                entry["preview"] = f"/files/{pid}/assets/{stem}.html?static=1"
                if project.get("hasReference"):
                    entry["reference"] = f"/files/{pid}/reference/assets/{stem}.html"
                if slideId is not None:
                    entry["objects"] = catalog_objects(pid, project, slide)
            slides.append(entry)
        if not slides:
            raise HTTPException(404, "Слайд не найден.")
        check_catalog_snapshot(pid, project)
        return {
            "schemaVersion": 1, "projectId": pid, "importId": project["importId"], "revision": project["revision"],
            "width": project["width"] / 9525, "height": project["height"] / 9525, "slides": slides,
            "attachments": list(project.get("attachments", {}).values()),
        }

    @app.post("/api/projects/{pid}/scenario-plan/validate")
    def validate_scenario_plan(pid: str, body: ScenarioPlan):
        project = imported_project(pid)
        if (body.revision, body.importId) != (project["revision"], project["importId"]):
            raise Conflict("Проект изменился. Создайте план по актуальному каталогу.")
        slides = {slide["id"]: slide for slide in project["slides"]}

        @lru_cache(maxsize=32)
        def objects_for(slide_id):
            return catalog_objects(pid, project, slides[slide_id])

        report = validate_plan(project, body, objects_for)
        check_catalog_snapshot(pid, project)
        return {"projectId": pid, "revision": body.revision, "importId": body.importId, **report}

    @app.post("/api/projects/{pid}/settings")
    def save_settings(pid: str, body: SettingsInput, request: Request):
        settings = validate_settings(settings_values(body), repo.get(pid))
        doc = repo.settings(pid, settings, expected_revision(request))
        return {"saved": True, "settings": doc["settings"], "revision": doc["revision"]}

    def enqueue_build(pid, body, request):
        settings = settings_values(body) if body is not None else None
        return repo.enqueue(
            pid, "build", {}, build_settings=settings, expected=expected_revision(request),
            expected_import=request.headers.get("x-clm-import-id"),
        )

    @app.post("/api/projects/{pid}/builds", status_code=202)
    def build_async(pid: str, request: Request, body: SettingsInput | None = None):
        job = enqueue_build(pid, body, request)
        return {"jobId": job["id"], "status": job["status"], "revision": job["payload"]["revision"]}

    @app.post("/api/projects/{pid}/preview")
    def preview(pid: str, body: SettingsInput):
        from app.converter import preview_document

        doc = repo.get(pid)
        if doc["status"] not in ("ready", "building"):
            raise Conflict("Дождитесь обработки проекта.")
        return {"html": preview_document(doc, config.directory(pid), settings_values(body))}

    @app.get("/runtime/{path:path}", include_in_schema=False)
    def player_runtime(path: str):
        allowed = {"player.css", "player.js", "navigation.js", "scene-runtime.js",
                   "vendor/reset.css", "vendor/reveal.css", "vendor/reveal.js"}
        if path not in allowed:
            raise HTTPException(404)
        source = ROOT / ("vendor/reveal" if path.startswith("vendor/") else "app/player") / path.split("/")[-1]
        return FileResponse(source)

    @app.post("/api/projects/{pid}/build", deprecated=True)
    async def legacy_build(pid: str, body: SettingsInput, request: Request):
        # Compatibility for integrations; the UI uses /builds and a durable job ID.
        job = enqueue_build(pid, body, request)
        while True:
            value = repo.job(job["id"])
            if value["status"] == "done":
                return value["result"]
            if value["status"] == "error":
                raise ValueError(value["error"])
            await asyncio.sleep(0.2)

    @app.get("/api/jobs/{jid}")
    def job(jid: str):
        result = repo.job(jid)
        repo.get(result["project_id"])
        return {key: result[key] for key in ("id", "project_id", "kind", "status", "result", "error", "created")}

    @app.get("/files/{pid}/{area}/{path:path}")
    def project_file(pid: str, area: str, path: str):
        repo.get(pid)
        if area not in ("assets", "builds", "reference"):
            raise HTTPException(404)
        root = config.directory(pid) / area
        file = (root / path).resolve()
        if not file.is_relative_to(root.resolve()) or not file.is_file():
            raise HTTPException(404)
        return FileResponse(file, filename="presentation.zip" if file.suffix == ".zip" else None)

    @app.get("/navigation.js", include_in_schema=False)
    def navigation():
        return FileResponse(ROOT / "app/player/navigation.js", media_type="application/javascript")

    @app.get("/{path:path}", include_in_schema=False)
    def frontend(path: str):
        root = ROOT / "dist"
        if not root.is_dir():
            return JSONResponse({"error": "Сначала выполните npm ci и npm run build."}, 503)
        file = (root / (path or "index.html")).resolve()
        if not file.is_relative_to(root.resolve()) or not file.is_file():
            raise HTTPException(404)
        return FileResponse(file)

    return app
