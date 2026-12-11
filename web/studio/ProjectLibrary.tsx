import { useState } from "react";
import { slideCount } from "./format";
import type { Project } from "./model";

const statusLabel = (project: Project) =>
  ({
    ready: slideCount(project.slides.length),
    error: "Ошибка импорта",
    uploading: "Загрузка не завершена",
    queued: "В очереди",
    analyzing: "Чтение PPTX",
    rendering: "Подготовка слайдов",
  })[project.status] || "Обработка";

export function ProjectLibrary({
  projects,
  state,
  onOpen,
  onDelete,
  onRetry,
}: {
  projects: Project[];
  state: "loading" | "ready" | "error";
  onOpen: (id: string) => void;
  onDelete: (project: Project) => void;
  onRetry: () => void;
}) {
  const [query, setQuery] = useState("");
  const matches = projects.filter((project) =>
    project.name
      .toLocaleLowerCase("ru")
      .includes(query.trim().toLocaleLowerCase("ru")),
  );
  return (
    <section className="project-library" aria-labelledby="library-title">
      <div className="library-heading">
        <h2 id="library-title">
          Проекты <span>{projects.length}</span>
        </h2>
        {projects.length > 0 && (
          <label className="project-search">
            <span className="sr-only">Найти презентацию</span>
            <input
              type="search"
              placeholder="Найти презентацию"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          </label>
        )}
      </div>
      {state === "loading" && (
        <p className="library-empty" role="status">
          Загружаем проекты…
        </p>
      )}
      {state === "error" && (
        <div className="library-empty" role="alert">
          <p>Не удалось загрузить список проектов.</p>
          <button className="button secondary small" onClick={onRetry}>
            Повторить
          </button>
        </div>
      )}
      {state === "ready" && !projects.length && (
        <div className="library-empty">
          <h3>Здесь появятся ваши презентации</h3>
          <p>
            Загрузите PPTX. После импорта можно настроить переходы и скачать
            CLM.
          </p>
        </div>
      )}
      {state === "ready" && projects.length > 0 && !matches.length && (
        <div className="library-empty" role="status">
          <p>По запросу «{query}» ничего не найдено.</p>
          <button
            className="button secondary small"
            onClick={() => setQuery("")}
          >
            Сбросить поиск
          </button>
        </div>
      )}
      {state === "ready" && matches.length > 0 && (
        <ul className="library-list">
          {matches.map((project) => (
            <li key={project.id}>
              <button
                className="library-project"
                aria-label={project.name}
                onClick={() => onOpen(project.id)}
              >
                <span className="project-file" aria-hidden="true">
                  PPTX
                </span>
                <span className="library-name">
                  {project.name}
                  <small
                    className={project.status === "error" ? "status-error" : ""}
                  >
                    {statusLabel(project)}
                  </small>
                </span>
                <span className="library-open" aria-hidden="true">
                  Открыть →
                </span>
              </button>
              <button
                className="project-delete"
                title="Удалить проект"
                aria-label={`Удалить проект «${project.name}»`}
                disabled={
                  !["ready", "error", "uploading"].includes(project.status)
                }
                onClick={() => onDelete(project)}
              >
                ×
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
