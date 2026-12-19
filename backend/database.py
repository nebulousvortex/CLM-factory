from contextlib import contextmanager
import json
import time
import uuid
from pathlib import Path

from alembic import command
from alembic.config import Config as AlembicConfig
from sqlalchemy import (
    JSON,
    Boolean,
    Column,
    Float,
    Index,
    Integer,
    MetaData,
    String,
    Table,
    create_engine,
    event,
    select,
    update,
)
from sqlalchemy.exc import IntegrityError
from app.converter import validate_settings

metadata = MetaData()
projects = Table(
    "projects",
    metadata,
    Column("id", String(32), primary_key=True),
    Column("document", JSON, nullable=False),
    Column("revision", Integer, nullable=False, default=0),
    Column("deleted", Boolean, nullable=False, default=False),
)
jobs = Table(
    "jobs",
    metadata,
    Column("id", String(32), primary_key=True),
    Column("project_id", String(32), nullable=False, index=True),
    Column("kind", String(16), nullable=False),
    Column("status", String(16), nullable=False),
    Column("payload", JSON, nullable=False),
    Column("result", JSON),
    Column("error", String),
    Column("created", Float, nullable=False),
    Column("heartbeat", Float),
    Column("owner", String(32)),
)
Index(
    "one_active_job_per_project",
    jobs.c.project_id,
    unique=True,
    sqlite_where=jobs.c.status.in_(["queued", "running"]),
    postgresql_where=jobs.c.status.in_(["queued", "running"]),
)


class Conflict(ValueError):
    pass


class Repository:
    def __init__(self, config, migrate=True):
        self.config = config
        config.data.mkdir(parents=True, exist_ok=True)
        self.engine = create_engine(
            config.database_url, connect_args={"timeout": 30} if config.database_url.startswith("sqlite:") else {}
        )
        if config.database_url.startswith("sqlite:"):

            @event.listens_for(self.engine, "connect")
            def sqlite_settings(connection, _):
                connection.execute("PRAGMA journal_mode=WAL")
                connection.execute("PRAGMA busy_timeout=30000")

        if migrate:
            settings = AlembicConfig()
            settings.set_main_option("script_location", str(Path(__file__).parent / "migrations"))
            with self.write() as connection:
                settings.attributes["connection"] = connection
                command.upgrade(settings, "head")

    def get(self, pid, connection=None):
        self.config.directory(pid)
        if connection is None:
            with self.engine.connect() as connection:
                return self.get(pid, connection)
        row = (
            connection.execute(select(projects).where(projects.c.id == pid, projects.c.deleted.is_(False)))
            .mappings()
            .first()
        )
        if row is None:
            raise ValueError("Проект не найден.")
        return {**row["document"], "revision": row["revision"]}

    def all(self):
        with self.engine.connect() as connection:
            return sorted(
                [
                    {**r["document"], "revision": r["revision"]}
                    for r in connection.execute(select(projects).where(projects.c.deleted.is_(False))).mappings()
                ],
                key=lambda p: p["created"],
                reverse=True,
            )

    def create(self, document):
        with self.write() as connection:
            connection.execute(
                projects.insert().values(id=document["id"], document=document, revision=0, deleted=False)
            )
        self.config.directory(document["id"]).mkdir(exist_ok=True)
        return {**document, "revision": 0}

    @contextmanager
    def write(self):
        # Short database transactions, never held during uploads or conversion.
        with self.engine.connect() as connection:
            if self.config.database_url.startswith("sqlite:"):
                connection.exec_driver_sql("BEGIN IMMEDIATE")
            else:
                connection.begin()
            try:
                yield connection
                connection.commit()
            except BaseException:
                connection.rollback()
                raise

    def patch(self, pid, **values):
        with self.write() as connection:
            doc = self.get(pid, connection)
            revision = doc.pop("revision")
            doc.update(values)
            connection.execute(update(projects).where(projects.c.id == pid).values(document=doc))
            return {**doc, "revision": revision}

    def patch_owned(self, jid, owner, pid, expected_revision=None, **values):
        with self.write() as connection:
            if not connection.scalar(
                select(jobs.c.id).where(jobs.c.id == jid, jobs.c.owner == owner, jobs.c.status == "running")
            ):
                raise Conflict("Задание передано другому worker.")
            doc = self.get(pid, connection)
            revision = doc.pop("revision")
            if expected_revision is not None and revision != expected_revision:
                values.pop("lastBuild", None)
            doc.update(values)
            connection.execute(update(projects).where(projects.c.id == pid).values(document=doc))
            return {**doc, "revision": revision}

    def settings(self, pid, settings, expected=None):
        with self.write() as connection:
            doc = self.get(pid, connection)
            revision = doc.pop("revision")
            if expected is not None and revision != expected:
                raise Conflict("Проект изменён в другой вкладке. Откройте его заново.")
            if doc["status"] not in ("ready", "building"):
                raise Conflict("Дождитесь обработки проекта.")
            if doc.get("settings") == settings:
                return {**doc, "revision": revision}
            doc["settings"] = settings
            doc.pop("lastBuild", None)
            result = connection.execute(
                update(projects)
                .where(projects.c.id == pid, projects.c.revision == revision)
                .values(document=doc, revision=revision + 1)
            )
            if not result.rowcount:
                raise Conflict("Проект изменён другим запросом.")
            return {**doc, "revision": revision + 1}

    def delete(self, pid):
        with self.write() as connection:
            doc = self.get(pid, connection)
            if doc["status"] not in ("ready", "error", "uploading") or connection.scalar(
                select(jobs.c.id).where(jobs.c.project_id == pid, jobs.c.status.in_(["queued", "running"]))
            ):
                raise Conflict("Дождитесь завершения обработки перед удалением.")
            connection.execute(update(projects).where(projects.c.id == pid).values(deleted=True))

    def import_legacy(self):
        for path in self.config.data.glob("*/project.json"):
            try:
                pid = path.parent.name
                self.config.directory(pid)
                with self.write() as connection:
                    if connection.scalar(select(projects.c.id).where(projects.c.id == pid)):
                        continue
                    doc = json.loads(path.read_text(encoding="utf-8"))
                    if doc.get("id") != pid:
                        raise ValueError("ID в project.json не совпадает с каталогом.")
                    if doc["status"] in ("queued", "analyzing", "rendering", "building"):
                        doc.update(status="error", message="Старая обработка прервана. Повторите импорт.")
                    connection.execute(projects.insert().values(id=pid, document=doc, revision=0, deleted=False))
            except (ValueError, KeyError) as error:
                raise ValueError(f"Не удалось перенести {path}: {error}") from error

    def enqueue(self, pid, kind, payload, *, build_settings=None, expected=None, expected_import=None):
        job = {
            "id": uuid.uuid4().hex,
            "project_id": pid,
            "kind": kind,
            "status": "queued",
            "payload": payload,
            "created": time.time(),
        }
        try:
            with self.write() as connection:
                doc = self.get(pid, connection)
                revision = doc.pop("revision")
                if expected is not None and revision != expected:
                    raise Conflict("Проект изменён в другой вкладке. Откройте его заново.")
                if expected_import is not None and doc.get("importId") != expected_import:
                    raise Conflict("Импорт проекта изменился. Получите актуальный каталог.")
                if doc["status"] not in (("uploading", "error", "ready") if kind == "import" else ("ready",)):
                    raise Conflict("Проект уже обрабатывается.")
                if kind == "attachment":
                    attachments = doc.get("attachments", {})
                    if len(attachments) >= 500 and payload["assetId"] not in attachments:
                        raise ValueError("В проекте допускается до 500 вложений.")
                if kind == "import":
                    doc.pop("lastBuild", None)
                elif kind == "build":
                    raw = doc.get("settings", {}) if build_settings is None else build_settings
                    settings = validate_settings(raw, doc)
                    if build_settings is not None and doc.get("settings") != settings:
                        doc["settings"] = settings
                        doc.pop("lastBuild", None)
                        revision += 1
                    job["payload"] = {"snapshot": {**doc, "revision": revision}, "settings": settings, "revision": revision}
                connection.execute(jobs.insert().values(**job))
                statuses = {"import": "queued", "build": "building", "attachment": "attaching"}
                doc.update(status=statuses[kind], message="Ожидает обработки")
                connection.execute(update(projects).where(projects.c.id == pid).values(document=doc, revision=revision))
        except IntegrityError as error:
            raise Conflict("Для проекта уже выполняется задание.") from error
        return self.job(job["id"])

    def job(self, jid):
        with self.engine.connect() as connection:
            row = connection.execute(select(jobs).where(jobs.c.id == jid)).mappings().first()
            if row is None:
                raise ValueError("Задание не найдено.")
            return dict(row)

    def claim(self, owner):
        with self.write() as connection:
            connection.execute(
                update(jobs)
                .where(jobs.c.status == "running", jobs.c.heartbeat < time.time() - 90)
                .values(status="queued", owner=None)
            )
            jid = connection.scalar(
                select(jobs.c.id).where(jobs.c.status == "queued").order_by(jobs.c.created).limit(1)
            )
            if not jid:
                return None
            result = connection.execute(
                update(jobs)
                .where(jobs.c.id == jid, jobs.c.status == "queued")
                .values(status="running", owner=owner, heartbeat=time.time())
            )
            if not result.rowcount:
                return None
        return self.job(jid)

    def heartbeat(self, jid, owner):
        with self.write() as connection:
            return bool(
                connection.execute(
                    update(jobs)
                    .where(jobs.c.id == jid, jobs.c.owner == owner, jobs.c.status == "running")
                    .values(heartbeat=time.time())
                ).rowcount
            )

    def finish(self, jid, owner, result=None, error=None):
        with self.write() as connection:
            changed = connection.execute(
                update(jobs)
                .where(jobs.c.id == jid, jobs.c.owner == owner, jobs.c.status == "running")
                .values(status="error" if error else "done", result=result, error=error)
            )
            return bool(changed.rowcount)
