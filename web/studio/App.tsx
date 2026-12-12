import { useEffect, useRef, useState } from "react";
import { Feedback, FeedbackContext } from "./Feedback";
import { ProjectLibrary } from "./ProjectLibrary";
import { ThemePicker } from "./Theme";
import { Dialog } from "./Dialog";
import { Workspace } from "./Workspace";
import { api, delay, message, post, SaveQueue, upload } from "./api";
import { fileSize } from "./format";
import type { Project } from "./model";

export function App() {
  const [projects, setProjects] = useState<Project[]>([]),
    [project, setProject] = useState<Project | null>(null);
  const [view, setView] = useState<"upload" | "processing" | "editor">(
    "upload",
  );
  const [pptx, setPptx] = useState<File | null>(null),
    [pdf, setPdf] = useState<File | null>(null),
    [drag, setDrag] = useState(false);
  const [libraryState, setLibraryState] = useState<
    "loading" | "ready" | "error"
  >("loading");
  const [engineOnline, setEngineOnline] = useState(false);
  const [pdfSupported, setPdfSupported] = useState(false);
  const [engine, setEngine] = useState("Проверяем подключение…");
  const [processing, setProcessing] = useState({
    title: "Обрабатываем презентацию",
    message: "",
    progress: 0,
    failed: false,
  });
  const [deleting, setDeleting] = useState<Project | null>(null),
    [deleteBusy, setDeleteBusy] = useState(false);
  const [toast, setToast] = useState(""),
    [uploadKey, setUploadKey] = useState(0);
  const token = useRef(0),
    saves = useRef(new SaveQueue()).current;
  const projectFile = useRef<HTMLInputElement>(null);
  const [openingFile, setOpeningFile] = useState(false);
  async function openProjectFile(file: File | undefined) {
    if (!file) return;
    if (
      !file.name.toLowerCase().endsWith(".clmproj") ||
      !file.size ||
      file.size > 600 * 1024 * 1024
    )
      return error("Выберите файл .clmproj размером до 600 МБ.");
    const generation = ++token.current;
    setOpeningFile(true);
    setView("processing");
    setProject(null);
    setProcessing({
      title: "Открываем проект",
      message: file.name,
      progress: 0,
      failed: false,
    });
    try {
      const response = await fetch("/api/project-file", {
        method: "PUT",
        body: file,
      });
      const value = await response.json();
      if (!response.ok)
        throw new Error(value.error || "Не удалось открыть проект.");
      await refresh();
      if (generation === token.current) await open(value.id);
    } catch (e) {
      if (generation === token.current) {
        error(message(e));
        setProcessing((p) => ({ ...p, failed: true, message: message(e) }));
      }
    } finally {
      setOpeningFile(false);
    }
  }
  const error = (text: string) => setToast(text);
  useEffect(() => {
    document.body.classList.toggle("editor-mode", view === "editor");
  }, [view]);
  async function refresh() {
    setLibraryState("loading");
    try {
      setProjects(await api<Project[]>("/api/projects"));
      setLibraryState("ready");
    } catch (error) {
      setLibraryState("error");
      throw error;
    }
  }
  useEffect(() => {
    void api<{ pdf: boolean }>("/api/health")
      .then((h) => {
        setEngineOnline(true);
        setPdfSupported(h.pdf);
        setEngine(
          h.pdf ? "PPTX + PDF · сервер доступен" : "PPTX · сервер доступен",
        );
      })
      .catch(() => {
        setEngineOnline(false);
        setEngine("Сервер недоступен");
        error("Не удалось подключиться к серверу.");
      });
    void refresh().catch((e) => error(message(e)));
    return () => {
      token.current++;
    };
  }, []);
  function reset() {
    token.current++;
    setProject(null);
    setPptx(null);
    setPdf(null);
    setUploadKey((k) => k + 1);
    setView("upload");
  }
  function choose(file: File | undefined, kind: "pdf" | "pptx") {
    if (!file) return;
    if (!file.name.toLowerCase().endsWith("." + kind))
      return error(`Выберите файл ${kind.toUpperCase()}.`);
    if (!file.size || file.size > 600 * 1024 * 1024)
      return error("Размер файла должен быть от 1 байта до 600 МБ.");
    if (kind === "pdf" && !pdfSupported)
      return error("Сравнение с PDF недоступно на этом сервере.");
    if (kind === "pptx") setPptx(file);
    else setPdf(file);
  }
  async function open(id: string) {
    const generation = ++token.current;
    setView("processing");
    setProject(null);
    setProcessing({
      title: "Обрабатываем презентацию",
      message: "",
      progress: 0,
      failed: false,
    });
    try {
      await saves.wait(id).catch(() => {});
      while (generation === token.current) {
        const p = await api<Project>(`/api/projects/${id}`);
        if (generation !== token.current) return;
        setProcessing({
          title: "Обрабатываем презентацию",
          message: p.message || "",
          progress: p.progress || 0,
          failed: false,
        });
        if (p.status === "ready") {
          setProject(p);
          setView("editor");
          void refresh().catch((e) => error(message(e)));
          return;
        }
        if (p.status === "error" || p.status === "uploading") {
          setProcessing({
            title:
              p.status === "error"
                ? "Не удалось обработать проект"
                : "Загрузка не завершена",
            message: p.message || "",
            progress: p.progress || 0,
            failed: true,
          });
          return;
        }
        await delay(700);
      }
    } catch (e) {
      if (generation === token.current) {
        error(message(e));
        setProcessing((p) => ({ ...p, failed: true, message: message(e) }));
      }
    }
  }
  async function importProject() {
    if (!pptx) return;
    const generation = ++token.current;
    setView("processing");
    setProcessing({
      title: "Загружаем исходные материалы",
      message: "",
      progress: 0,
      failed: false,
    });
    try {
      const p = await post<Project>("/api/projects", {
        name: pptx.name.replace(/\.pptx$/i, ""),
      });
      const progress = (value: number, text: string) => {
        if (generation === token.current)
          setProcessing((s) => ({ ...s, progress: value, message: text }));
      };
      await upload(p.id, pptx, "pptx", progress);
      if (pdf) await upload(p.id, pdf, "pdf", progress);
      await post(`/api/projects/${p.id}/process`, {});
      await refresh();
      if (generation === token.current) await open(p.id);
    } catch (e) {
      if (generation === token.current) {
        error(message(e));
        setProcessing({
          title: "Импорт не завершён",
          message: message(e),
          progress: 0,
          failed: true,
        });
      }
    }
  }
  async function remove() {
    if (!deleting) return;
    setDeleteBusy(true);
    try {
      await api(`/api/projects/${deleting.id}`, { method: "DELETE" });
      if (project?.id === deleting.id) reset();
      setDeleting(null);
      await refresh();
    } catch (e) {
      error(message(e));
    } finally {
      setDeleteBusy(false);
    }
  }
  async function reimport() {
    if (!project) return;
    try {
      await saves.wait(project.id);
      await post(`/api/projects/${project.id}/process`, {});
      await open(project.id);
    } catch (e) {
      error(message(e));
    }
  }
  return (
    <FeedbackContext.Provider
      value={{ text: toast, dismiss: () => setToast("") }}
    >
      <aside className={`sidebar ${view !== "editor" ? "library-header" : ""}`}>
        <a
          className="brand"
          href="/"
          aria-label="CLM Studio"
          onClick={(event) => {
            event.preventDefault();
            reset();
          }}
        >
          <span className="brandmark" aria-hidden="true">
            C
          </span>
          <span>
            CLM Studio<small>Редактор презентаций</small>
          </span>
        </a>
        {view === "editor" && (
          <>
            <div className="workspace-label">Библиотека</div>
            <button
              className="side-link selected"
              id="projects-nav"
              onClick={reset}
            >
              Презентации{" "}
              <span className="count" id="project-count">
                {projects.length}
              </span>
            </button>
            <div className="project-list" id="project-list">
              {projects.map((p) => (
                <div key={p.id} className="project-row">
                  <button
                    className={`project-item ${project?.id === p.id ? "active" : ""}`}
                    title={p.name}
                    onClick={() => void open(p.id)}
                  >
                    {p.name}
                  </button>
                  <button
                    className="project-delete"
                    title={`Удалить проект «${p.name}»`}
                    aria-label={`Удалить проект «${p.name}»`}
                    disabled={
                      !["ready", "error", "uploading"].includes(p.status)
                    }
                    onClick={() => setDeleting(p)}
                  >
                    ×
                  </button>
                </div>
              ))}
            </div>
          </>
        )}
        {view !== "editor" && <ThemePicker />}
        <div className="sidebar-bottom">
          <span className="online-dot" data-online={engineOnline} />
          <div>
            Состояние сервера<small id="engine-state">{engine}</small>
          </div>
          <span className="version">v0.5</span>
        </div>
      </aside>
      <main>
        <div className="content">
          <div className="page-heading">
            <div>
              <h1>Презентации</h1>
              <p>Откройте проект или загрузите PPTX.</p>
            </div>
            {view === "upload" && (
              <>
                <input
                  ref={projectFile}
                  type="file"
                  accept=".clmproj"
                  hidden
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    event.target.value = "";
                    void openProjectFile(file);
                  }}
                />
                <button
                  id="open-project-file"
                  className="button secondary"
                  disabled={openingFile}
                  onClick={() => projectFile.current?.click()}
                >
                  Открыть проект
                </button>
              </>
            )}
          </div>
          {view === "upload" && (
            <section
              id="upload-view"
              className="upload-grid"
              data-has-projects={projects.length > 0}
            >
              <div className="panel upload-panel">
                <div className="panel-heading">
                  <h2>Новая презентация</h2>
                </div>
                <label
                  className={`dropzone ${drag ? "drag" : ""}`}
                  id="dropzone"
                  htmlFor="pptx"
                  onDragOver={(event) => {
                    event.preventDefault();
                    setDrag(true);
                  }}
                  onDragLeave={() => setDrag(false)}
                  onDrop={(event) => {
                    event.preventDefault();
                    setDrag(false);
                    for (const file of event.dataTransfer.files)
                      choose(
                        file,
                        file.name.toLowerCase().endsWith(".pdf")
                          ? "pdf"
                          : "pptx",
                      );
                  }}
                >
                  <input
                    key={"pptx" + uploadKey}
                    type="file"
                    id="pptx"
                    accept=".pptx"
                    onChange={(event) =>
                      choose(event.target.files?.[0], "pptx")
                    }
                  />
                  <strong id="file-label">
                    {pptx
                      ? `${pptx.name} · ${fileSize(pptx.size)}`
                      : "Перетащите презентацию сюда"}
                  </strong>
                  <span>
                    или <em>выберите файл</em> на компьютере
                  </span>
                  <small>PPTX · до 600 МБ · до 500 слайдов</small>
                </label>
                {pptx && (
                  <button
                    className="file-remove"
                    aria-label="Убрать выбранный PPTX"
                    onClick={() => {
                      setPptx(null);
                      setUploadKey((k) => k + 1);
                    }}
                  >
                    Убрать файл
                  </button>
                )}
                {pdfSupported && (
                  <div className="pdf-row">
                    <div>
                      <strong>
                        PDF для сравнения{" "}
                        <span className="subtle">необязательно</span>
                      </strong>
                      <p>
                        PDF из той же версии PPTX. Используется для визуального
                        сравнения.
                      </p>
                    </div>
                    <label
                      className="button secondary small"
                      htmlFor="pdf"
                      id="pdf-label"
                    >
                      {pdf?.name || "＋ Добавить PDF"}
                    </label>
                    {pdf && (
                      <button
                        className="file-remove"
                        aria-label="Убрать выбранный PDF"
                        onClick={() => {
                          setPdf(null);
                          setUploadKey((k) => k + 1);
                        }}
                      >
                        Убрать
                      </button>
                    )}
                    <input
                      key={"pdf" + uploadKey}
                      type="file"
                      id="pdf"
                      accept=".pdf"
                      hidden
                      onChange={(event) =>
                        choose(event.target.files?.[0], "pdf")
                      }
                    />
                  </div>
                )}
                <div className="import-footer">
                  <span>Файлы сохраняются на сервере этой студии.</span>
                  <button
                    className="button primary"
                    id="import"
                    disabled={!pptx}
                    onClick={() => void importProject()}
                  >
                    Создать проект
                  </button>
                </div>
              </div>
              <ProjectLibrary
                projects={projects}
                state={libraryState}
                onOpen={(id) => void open(id)}
                onDelete={setDeleting}
                onRetry={() =>
                  void refresh().catch((error) => setToast(message(error)))
                }
              />
            </section>
          )}
          {view === "processing" && (
            <section id="processing-view" className="panel processing">
              {!processing.failed && <div className="spinner" />}
              <h2 id="processing-title">{processing.title}</h2>
              <p id="processing-message" role="status">
                {processing.message}
              </p>
              {!processing.failed && (
                <progress
                  id="progress"
                  aria-label="Обработка презентации"
                  max={100}
                  value={processing.progress}
                />
              )}
              {processing.failed && (
                <button
                  id="back-upload"
                  className="button secondary"
                  onClick={reset}
                >
                  Вернуться к загрузке
                </button>
              )}
            </section>
          )}
          {view === "editor" && project && (
            <Workspace
              key={project.id}
              project={project}
              saves={saves}
              onBack={reset}
              onReimport={() => void reimport()}
              onError={error}
            />
          )}
        </div>
      </main>
      {deleting && (
        <Dialog
          id="delete-dialog"
          title="Удалить проект?"
          onClose={() => {
            if (!deleteBusy) setDeleting(null);
          }}
        >
          <div className="editor-panel-body">
            <p id="delete-name">{deleting.name}</p>
            <p>
              Проект исчезнет из студии. Его исходники и сборки останутся в
              корзине сервера; файлы вне студии не затрагиваются.
            </p>
            <div className="dialog-actions">
              <button
                className="button secondary"
                id="cancel-delete"
                disabled={deleteBusy}
                onClick={() => setDeleting(null)}
              >
                Отмена
              </button>
              <button
                className="button danger"
                id="confirm-delete"
                disabled={deleteBusy}
                onClick={() => void remove()}
              >
                Удалить проект
              </button>
            </div>
          </div>
        </Dialog>
      )}
      {view !== "editor" && <Feedback />}
    </FeedbackContext.Provider>
  );
}
