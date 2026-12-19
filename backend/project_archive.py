"""Portable editable projects contain inputs and settings, never executable previews."""

from datetime import datetime, timezone
import hashlib
import json
import re
from pathlib import Path
import shutil
import stat
import tempfile
import uuid
import zipfile

from app.converter import validate_settings
from app.attachments import ARCHIVE_ENTRY, SOURCE_LIMIT, original_entry

FORMAT = "clm-factory-project"
VERSION = 3
ARCHIVE_LIMIT = 2_000_000_000
FILES = {"project.json", "source.pptx", "source.pdf", "font.woff2", "font-license.txt"}


def export_project(project, directory: Path, target: Path):
    if project["status"] != "ready" or not (directory / "source.pptx").is_file():
        raise ValueError("Дождитесь импорта презентации перед сохранением проекта.")
    settings = validate_settings(project.get("settings", {}), project)
    attachments = {key: asset["name"] for key, asset in project.get("attachments", {}).items()}
    version = VERSION if settings.get("mediaSlides") else 2 if attachments else 1
    document = {"format": FORMAT, "version": version, "name": project["name"], "settings": settings,
                "slideIds": [slide["id"] for slide in project["slides"]]}
    if attachments:
        document["attachments"] = attachments
    with zipfile.ZipFile(target, "w", zipfile.ZIP_DEFLATED) as archive:
        archive.writestr("project.json", json.dumps(document, ensure_ascii=False))
        for name in ("source.pptx", "source.pdf"):
            if (directory / name).is_file():
                archive.write(directory / name, name)
        for asset_id, name in attachments.items():
            entry = original_entry(asset_id, name)
            archive.write(directory / entry, entry, compress_type=zipfile.ZIP_STORED)
        fonts = directory / "assets/fonts"
        font = fonts / "clm-default.woff2"
        if not font.is_file():
            font = fonts / "GothamPro.woff2"
        if font.is_file():
            archive.write(font, "font.woff2")
        if (fonts / "OFL-Liberation.txt").is_file():
            archive.write(fonts / "OFL-Liberation.txt", "font-license.txt")
        if sum(entry.file_size for entry in archive.infolist()) > ARCHIVE_LIMIT:
            raise ValueError("Файл проекта превышает допустимый размер.")


def import_project(repo, source: Path):
    config = repo.config
    pid = uuid.uuid4().hex
    directory = config.directory(pid)
    created = False
    try:
        with tempfile.TemporaryDirectory(prefix="project-import-", dir=config.data) as temporary:
            staging = Path(temporary)
            try:
                with zipfile.ZipFile(source) as archive:
                    entries = archive.infolist()
                    names = [entry.filename for entry in entries]
                    if (len(names) > 500 + len(FILES) or len(names) != len(set(names))
                            or any(name not in FILES and not ARCHIVE_ENTRY.fullmatch(name) for name in names)
                            or not {"project.json", "source.pptx"} <= set(names)
                            or sum(entry.file_size for entry in entries) > ARCHIVE_LIMIT):
                        raise ValueError("Некорректный состав файла проекта.")
                    for entry in entries:
                        if entry.flag_bits & 1 or stat.S_ISLNK(entry.external_attr >> 16):
                            raise ValueError("Зашифрованные файлы и ссылки в проекте не поддерживаются.")
                        limit = 2_000_000 if entry.filename == "project.json" else 25_000_000 if entry.filename.startswith("font") else config.upload_limit
                        if ARCHIVE_ENTRY.fullmatch(entry.filename):
                            limit = SOURCE_LIMIT
                        if entry.file_size > limit:
                            raise ValueError("Файл внутри проекта превышает допустимый размер.")
                        target = staging / entry.filename
                        target.parent.mkdir(exist_ok=True)
                        with archive.open(entry) as incoming, target.open("wb") as output:
                            shutil.copyfileobj(incoming, output)
            except (zipfile.BadZipFile, RuntimeError) as error:
                raise ValueError("Файл проекта повреждён или имеет неподдерживаемый формат.") from error
            try:
                document = json.loads((staging / "project.json").read_text(encoding="utf-8"))
            except (ValueError, UnicodeError) as error:
                raise ValueError("Не удалось прочитать описание проекта.") from error
            if (not isinstance(document, dict) or document.get("format") != FORMAT
                    or type(document.get("version")) is not int or document["version"] not in (1, 2, VERSION)):
                raise ValueError("Эта версия файла проекта не поддерживается.")
            name = document.get("name")
            if not isinstance(name, str) or not name.strip() or len(name) > 150:
                raise ValueError("Некорректное название проекта.")
            ids = document.get("slideIds")
            if (not isinstance(ids, list) or not 1 <= len(ids) <= 500
                    or any(not isinstance(value, str) or not re.fullmatch(r"s\d{3}", value) for value in ids)
                    or len(ids) != len(set(ids))):
                raise ValueError("Некорректный список слайдов проекта.")
            with (staging / "source.pptx").open("rb") as incoming:
                if incoming.read(2) != b"PK":
                    raise ValueError("В проекте повреждён исходный PPTX.")
            project = {"id": pid, "name": name, "created": datetime.now(timezone.utc).isoformat(),
                       "status": "uploading", "progress": 0, "message": "Восстанавливаем проект",
                       "restoredProject": True, "slides": [{"id": value} for value in ids]}
            attachments = document.get("attachments", {})
            if not isinstance(attachments, dict) or (document["version"] == 1 and attachments):
                raise ValueError("Некорректный список вложений проекта.")
            paths = {original_entry(asset_id, name): asset_id for asset_id, name in attachments.items()}
            if set(paths) != set(names) - FILES:
                raise ValueError("Состав вложений не совпадает с описанием проекта.")
            if paths:
                for entry, asset_id in paths.items():
                    with (staging / entry).open("rb") as media:
                        if hashlib.file_digest(media, "sha256").hexdigest() != asset_id:
                            raise ValueError("Контрольная сумма вложения не совпадает с описанием проекта.")
                project["attachments"] = {key: {"id": key, "name": name} for key, name in attachments.items()}
            if not isinstance(document.get("settings"), dict):
                raise ValueError("В проекте отсутствуют настройки.")
            if document["version"] < 3 and document["settings"].get("mediaSlides"):
                raise ValueError("Медиаслайды требуют версию 3 файла проекта.")
            project["settings"] = validate_settings(document["settings"], project)
            pdf = staging / "source.pdf"
            if pdf.exists():
                with pdf.open("rb") as incoming:
                    if not incoming.read(5).startswith(b"%PDF"):
                        raise ValueError("Некорректный PDF в проекте.")
            font = staging / "font.woff2"
            if font.exists():
                from fontTools.ttLib import TTFont

                try:
                    with font.open("rb") as incoming:
                        header = incoming.read(48)
                    if header[:4] != b"wOF2" or len(header) < 48 or int.from_bytes(header[16:20], "big") > 50_000_000:
                        raise ValueError("Некорректный размер шрифта.")
                    with TTFont(font) as parsed:
                        parsed.flavor = None
                        parsed.save(staging / "import-font.ttf")
                except Exception as error:
                    raise ValueError("Не удалось прочитать шрифт проекта.") from error
            repo.create(project)
            created = True
            for entry in staging.iterdir():
                if entry.name != "project.json":
                    shutil.move(str(entry), directory / entry.name)
            if (directory / "font.woff2").exists():
                (directory / "font.woff2").rename(directory / "import-font.woff2")
            repo.enqueue(pid, "import", {})
            return repo.get(pid)
    except Exception:
        if created:
            repo.delete(pid)
            # Config.directory validates the resolved directory against the workspace.
            shutil.rmtree(config.directory(pid), ignore_errors=True)
        raise
