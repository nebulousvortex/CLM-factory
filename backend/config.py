from dataclasses import dataclass
import os
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


@dataclass(frozen=True)
class Config:
    data: Path
    database_url: str
    auth_user: str = ""
    auth_password: str = ""
    upload_limit: int = 600 * 1024 * 1024
    job_timeout: int = 1800

    @classmethod
    def environment(cls):
        data = Path(os.environ.get("CLM_DATA_DIR", ROOT / "storage")).resolve()
        return cls(
            data,
            os.environ.get("CLM_DATABASE_URL", "sqlite:///" + (data / "studio.sqlite3").as_posix()),
            os.environ.get("CLM_AUTH_USER", ""),
            os.environ.get("CLM_AUTH_PASSWORD", ""),
            job_timeout=int(os.environ.get("CLM_JOB_TIMEOUT", "1800")),
        )

    def directory(self, project_id: str) -> Path:
        import re

        if not re.fullmatch("[a-f0-9]{32}", project_id):
            raise ValueError("Некорректный ID проекта.")
        path = self.data / project_id
        if path.is_symlink() or path.resolve().parent != self.data:
            raise ValueError("Недопустимый каталог проекта.")
        return path
