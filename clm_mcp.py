"""Local stdio MCP adapter for a running CLM Factory."""

import argparse
from pathlib import Path
import os
import re
import tempfile
from typing import Annotated
from urllib.parse import urlsplit

import httpx
from mcp.server import MCPServer
from mcp.types import ToolAnnotations
from pydantic import Field

from app.scenario_plan import ScenarioPlan
from app.attachments import FORMATS, SLIDE_ID_PATTERN


FactoryId = Annotated[str, Field(pattern=r"^[a-f0-9]{32}$")]
SlideId = Annotated[str, Field(pattern=SLIDE_ID_PATTERN)]
ProjectName = Annotated[str, Field(min_length=1, max_length=150)]
BRIEF_BYTES = 64 * 1024
ZIP_BYTES = 99_000_000


def local_url(value: str) -> str:
    parts = urlsplit(value)
    if (parts.scheme != "http" or parts.hostname not in ("127.0.0.1", "::1")
            or parts.username is not None or parts.path not in ("", "/") or parts.query or parts.fragment):
        raise ValueError("Укажите локальный HTTP-адрес CLM Factory без учётных данных и пути.")
    return value.rstrip("/")


def input_file(root: Path, value: str, extensions: tuple[str, ...]) -> Path:
    path = (root / value).resolve()
    if not path.is_relative_to(root) or path.suffix.casefold() not in extensions or not path.is_file():
        raise ValueError(f"Выберите файл ({', '.join(extensions)}) внутри настроенной папки входных материалов.")
    return path


def check_response(response: httpx.Response) -> None:
    if response.is_success:
        return
    response.read()
    try:
        detail = response.json().get("error") or response.reason_phrase
    except ValueError:
        detail = response.reason_phrase
    raise ValueError(f"CLM Factory HTTP {response.status_code}. {detail}")


def create_server(client: httpx.Client, input_dir: Path, output_dir: Path) -> MCPServer:
    server = MCPServer(
        "CLM Factory",
        log_level=None,
        instructions=(
            "Build an offline CLM from a user brief and PPTX. Read the brief as source material and import "
            "the deck, then inspect slide objects, propose a ScenarioPlan and validate it. Resolve ambiguous "
            "anchors before building. Add PNG, GIF or MP4 with clm_attach. Add overlays with plan.layers "
            "or standalone slides with plan.mediaSlides, then reference their IDs in order and actions. "
            "Use the resulting job ID to download the ZIP. A comparison PDF is optional."
        ),
    )

    def request(method: str, path: str, **kwargs) -> dict:
        response = client.request(method, path, **kwargs)
        check_response(response)
        return response.json()

    @server.tool(annotations=ToolAnnotations(read_only_hint=True), structured_output=True)
    def clm_read_brief(path: str) -> dict:
        """Read a local UTF-8 Markdown or text brief from the configured input directory."""
        source = input_file(input_dir, path, (".md", ".txt"))
        with source.open("rb") as stream:
            data = stream.read(BRIEF_BYTES + 1)
        if len(data) > BRIEF_BYTES:
            raise ValueError("Бриф превышает 64 КиБ.")
        return {"source": source.name, "text": data.decode("utf-8-sig")}

    @server.tool(structured_output=True)
    def clm_import(pptx: str, name: ProjectName, pdf: str | None = None) -> dict:
        """Create a new project from a PPTX and optional comparison PDF, then queue the import."""
        files = {"pptx": input_file(input_dir, pptx, (".pptx",))}
        if pdf is not None:
            files["pdf"] = input_file(input_dir, pdf, (".pdf",))
        pid = request("POST", "/api/projects", json={"name": name})["id"]
        base = f"/api/projects/{pid}"
        try:
            for kind, file in files.items():
                with file.open("rb") as stream:
                    size = os.fstat(stream.fileno()).st_size
                    request("PUT", f"{base}/{kind}", content=stream,
                            headers={"Content-Length": str(size), "Content-Type": "application/octet-stream"})
        except (OSError, ValueError, httpx.HTTPError):
            # Only the project created by this call, before starting its import.
            try:
                request("DELETE", base)
            except (ValueError, httpx.HTTPError):
                pass
            raise
        job = request("POST", f"{base}/process")
        return {"projectId": pid, **job}

    @server.tool(annotations=ToolAnnotations(read_only_hint=True), structured_output=True)
    def clm_status(job_id: FactoryId) -> dict:
        """Read an import or build job status, result and error."""
        return request("GET", f"/api/jobs/{job_id}")

    @server.tool(structured_output=True)
    def clm_attach(project_id: FactoryId, path: str) -> dict:
        """Queue a PNG, GIF or MP4 attachment from the configured input directory."""
        file = input_file(input_dir, path, FORMATS)
        with file.open("rb") as stream:
            return request(
                "PUT", f"/api/projects/{project_id}/attachments", params={"name": file.name}, content=stream,
                headers={"Content-Length": str(os.fstat(stream.fileno()).st_size),
                         "Content-Type": "application/octet-stream"},
            )

    @server.tool(annotations=ToolAnnotations(read_only_hint=True), structured_output=True)
    def clm_inspect(project_id: FactoryId, slide_id: SlideId | None = None) -> dict:
        """Get the slide catalogue. Set slide_id to include the objects on one slide."""
        params = {"slideId": slide_id} if slide_id is not None else None
        catalog = request("GET", f"/api/projects/{project_id}/catalog", params=params)
        for slide in catalog["slides"]:
            for key in ("preview", "reference"):
                if key in slide:
                    slide[key] = str(client.base_url.join(slide[key]))
        return catalog

    @server.tool(annotations=ToolAnnotations(read_only_hint=True), structured_output=True)
    def clm_validate_plan(project_id: FactoryId, plan: ScenarioPlan) -> dict:
        """Check routes and object anchors, returning a report without modifying the project."""
        return request("POST", f"/api/projects/{project_id}/scenario-plan/validate",
                       json=plan.model_dump(mode="json", exclude_unset=True))

    @server.tool(structured_output=True)
    def clm_build(project_id: FactoryId, plan: ScenarioPlan) -> dict:
        """Revalidate the selected plan, save its settings and queue an offline ZIP build."""
        report = clm_validate_plan(project_id, plan)
        if not report["valid"]:
            return {"queued": False, "issues": report["issues"]}
        job = request(
            "POST", f"/api/projects/{project_id}/builds", json=report["settings"],
            headers={"If-Match": str(plan.revision), "X-CLM-Import-Id": plan.importId},
        )
        return {"queued": True, **job}

    @server.tool(structured_output=True)
    def clm_download(job_id: FactoryId) -> dict:
        """Download a finished CLM build to the configured output directory."""
        job = clm_status(job_id)
        if job["kind"] != "build" or job["status"] != "done":
            raise ValueError("Укажите задание завершённой сборки CLM.")
        result = job["result"]
        path, expected_size = result["download"], result["zipBytes"]
        prefix = f"/files/{job['project_id']}/builds"
        if not re.fullmatch(re.escape(prefix) + r"/[a-f0-9]{12}/presentation\.zip", path):
            raise ValueError("Фабрика вернула недопустимый путь к ZIP.")
        if not 0 < expected_size < ZIP_BYTES:
            raise ValueError("Фабрика вернула недопустимый размер ZIP.")
        temporary = None
        try:
            with client.stream("GET", path) as response:
                check_response(response)
                with tempfile.NamedTemporaryFile(dir=output_dir, prefix="clm-", suffix=".part", delete=False) as file:
                    temporary = Path(file.name)
                    size = 0
                    for chunk in response.iter_bytes():
                        size += len(chunk)
                        if size > expected_size:
                            raise ValueError("Загружаемый ZIP превышает заявленный размер.")
                        file.write(chunk)
            if size != expected_size:
                raise ValueError("Загруженный ZIP имеет неполный размер.")
            destination = temporary.with_suffix(".zip")
            temporary.rename(destination)
        finally:
            if temporary is not None:
                temporary.unlink(missing_ok=True)
        return {"path": str(destination), "zipBytes": size, "jobId": job_id}

    return server


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--url", default="http://127.0.0.1:8000", help="Loopback URL of the running CLM Factory.")
    parser.add_argument("--input-dir", type=Path, required=True, help="Directory added by the MCP host for input files.")
    parser.add_argument("--output-dir", type=Path, required=True, help="Directory for generated ZIP downloads.")
    options = parser.parse_args()
    try:
        url = local_url(options.url)
    except ValueError as error:
        parser.error(str(error))
    input_dir = options.input_dir.resolve()
    output_dir = options.output_dir.resolve()
    if not input_dir.is_dir():
        parser.error("--input-dir must be an existing directory")
    output_dir.mkdir(parents=True, exist_ok=True)
    username, password = os.getenv("CLM_AUTH_USER"), os.getenv("CLM_AUTH_PASSWORD")
    if bool(username) != bool(password):
        parser.error("Set both CLM_AUTH_USER and CLM_AUTH_PASSWORD for an authenticated instance.")
    with httpx.Client(base_url=url, auth=(username, password) if username else None,
                      trust_env=False, follow_redirects=False, timeout=httpx.Timeout(120, connect=5)) as client:
        create_server(client, input_dir, output_dir).run(transport="stdio")


if __name__ == "__main__":
    main()
