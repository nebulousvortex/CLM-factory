"""Durable local queue. A separate child process runs each bounded conversion."""

import json
import logging
import os
import signal
import subprocess
import sys
import threading
import time
import uuid

from .config import Config, ROOT
from .database import Repository
from .processes import spawn, terminate

log = logging.getLogger(__name__)


def execute(repo, job):
    from app.converter import inspect_pptx, render_pdf, build
    from app.attachments import original_entry, prepare_attachment
    from app.native import render_pptx

    pid = job["project_id"]
    directory = repo.config.directory(pid)

    def publish(**values):
        return repo.patch_owned(job["id"], job["owner"], pid, **values)

    if job["kind"] == "import":
        publish(status="analyzing", progress=5, message="Читаем структуру PPTX")
        project = repo.get(pid)
        project.update(inspect_pptx(directory / "source.pptx"))
        if project.pop("restoredProject", False):
            from app.converter import validate_settings

            project["settings"] = validate_settings(project["settings"], project)
        project.update(
            mode="native", warning="Объектный импорт PPTX. Проверьте отчёт совместимости и внешний вид перед экспортом."
        )
        project.pop("lastBuild", None)

        def progress(done, total):
            publish(
                status="rendering", progress=10 + round(done / total * 85), message=f"Готовим слайд {done} из {total}"
            )

        from app.fonts import project_font

        font = directory / "import-font.ttf"
        with project_font(font if font.is_file() else None):
            render_pptx(directory / "source.pptx", directory, project, progress)
        if project.get("attachments"):
            project["attachments"] = {
                asset_id: prepare_attachment(directory, asset_id, asset["name"])
                for asset_id, asset in project["attachments"].items()
            }
        notice = directory / "font-license.txt"
        if notice.is_file():
            import shutil

            shutil.copy2(notice, directory / "assets/fonts/OFL-Liberation.txt")
        if (directory / "source.pdf").exists():
            reference = directory / "reference"
            reference.mkdir(exist_ok=True)
            render_pdf(directory / "source.pdf", reference, len(project["slides"]), lambda n, t: None)
            for slide in project["slides"]:
                stem = f"{slide['number']:03}"
                (reference / "assets" / (stem + ".html")).write_text(
                    f'<!doctype html><meta charset="utf-8"><style>html,body{{margin:0;height:100%}}img{{width:100%;height:100%;object-fit:contain}}</style><img src="{stem}.svg" alt="PDF">',
                    encoding="utf-8",
                )
            project["hasReference"] = True
        project.pop("revision", None)
        publish(
            **{k: v for k, v in project.items() if k not in ("status", "message", "progress")},
            status="ready",
            progress=100,
            message="Готово",
        )
        return {"projectId": pid}
    if job["kind"] == "attachment":
        payload = job["payload"]
        asset_id, name = payload["assetId"], payload["name"]
        attachments = repo.get(pid).get("attachments", {})
        staged = directory / f".attachment-{payload['uploadId']}.upload"
        if asset_id not in attachments:
            original = directory / original_entry(asset_id, name)
            original.parent.mkdir(exist_ok=True)
            if staged.exists():
                staged.replace(original)
            try:
                attachments[asset_id] = prepare_attachment(directory, asset_id, name)
            except Exception:
                original.unlink(missing_ok=True)
                raise
        else:
            staged.unlink(missing_ok=True)
            if original_entry(asset_id, attachments[asset_id]["name"]) != original_entry(asset_id, name):
                raise ValueError("Это вложение уже загружено с другим расширением.")
        publish(status="ready", message="Вложение добавлено", attachments=attachments)
        return {"projectId": pid, "attachment": attachments[asset_id]}
    if job["kind"] == "build":
        payload = job["payload"]
        destination = build(payload["snapshot"], directory, payload["settings"])
        report = json.loads((destination / "build-report.json").read_text(encoding="utf-8"))
        url = f"/files/{pid}/builds/{destination.name}"
        result = {"preview": url + "/presentation/index.html", "download": url + "/presentation.zip", **report}
        publish(status="ready", message="CLM собрана", lastBuild=result, expected_revision=payload["revision"])
        return result
    raise ValueError("Неизвестный тип задания.")


def run_child(repo, jid, owner):
    job = repo.job(jid)
    if job["owner"] != owner or job["status"] != "running":
        return
    stop = threading.Event()

    def renew():
        while not stop.wait(10):
            if not repo.heartbeat(jid, owner):
                os._exit(2)  # Lost ownership: an obsolete worker must not publish results.

    threading.Thread(target=renew, daemon=True).start()
    try:
        result = execute(repo, job)
        repo.finish(jid, owner, result=result)
    except Exception as error:
        log.exception("Job %s failed", jid)
        if not repo.heartbeat(jid, owner):
            return
        if job["kind"] == "import":
            repo.patch_owned(jid, owner, job["project_id"], status="error", progress=0, message=str(error)[:500])
        else:
            repo.patch_owned(
                jid, owner, job["project_id"], status="ready",
                message=("Ошибка сборки: " if job["kind"] == "build" else "Ошибка вложения: ") + str(error)[:500]
            )
        repo.finish(jid, owner, error=str(error)[:1000])
    finally:
        stop.set()


def kill_child(child):
    terminate(child)


def serve(config):
    repo = Repository(config, migrate=False)
    owner = uuid.uuid4().hex
    if os.name != "nt":

        def shutdown(*_):
            raise SystemExit(0)

        signal.signal(signal.SIGTERM, shutdown)
    while True:
        job = repo.claim(owner)
        if not job:
            time.sleep(0.25)
            continue
        child = spawn([sys.executable, str(ROOT / "server.py"), "job", job["id"], owner], env=os.environ.copy())
        try:
            child.wait(timeout=config.job_timeout)
            if repo.job(job["id"])["status"] == "running":
                repo.patch_owned(
                    job["id"],
                    owner,
                    job["project_id"],
                    status="error" if job["kind"] == "import" else "ready",
                    message="Рабочий процесс завершился с ошибкой",
                )
                repo.finish(job["id"], owner, error="Рабочий процесс завершился с ошибкой")
        except subprocess.TimeoutExpired:
            kill_child(child)
            repo.patch_owned(
                job["id"],
                owner,
                job["project_id"],
                status="error" if job["kind"] == "import" else "ready",
                message="Превышено время обработки",
            )
            repo.finish(job["id"], owner, error="Превышено время обработки")
        except (KeyboardInterrupt, SystemExit):
            kill_child(child)
            raise
        finally:
            if hasattr(child, "_studio_job"):
                child._studio_job.close()


def main(args):
    config = Config.environment()
    if args and args[0] == "job":
        run_child(Repository(config, migrate=False), args[1], args[2])
    else:
        serve(config)
