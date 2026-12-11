import { issueCount, animationCount } from "./format";
import { Dialog } from "./Dialog";
import type { Slide } from "../graph/types";
import type { Project, Settings } from "./model";

export function ProjectOptions({
  project,
  value,
  onSettings,
  onReimport,
  onClose,
}: {
  project: Project;
  value: Settings;
  onSettings: (value: Partial<Settings>) => void;
  onReimport: () => void;
  onClose: () => void;
}) {
  const issues = project.slides.flatMap((s) =>
    (s.issues || []).map((i) => ({ slide: s.number, ...i })),
  );
  return (
    <Dialog id="editor-options" title="Параметры проекта" onClose={onClose}>
      <div className="editor-panel-body">
        {project.warning && (
          <div id="warning" className="warning" role="note">
            {project.warning}
          </div>
        )}
        <button id="reimport" className="button secondary" onClick={onReimport}>
          Обновить импорт
        </button>
        <details className="panel compatibility" id="compatibility-report">
          <summary id="compatibility-summary">
            Совместимость:{" "}
            {issues.length
              ? issueCount(issues.length)
              : "неподдержанных элементов не обнаружено"}{" "}
            ·{" "}
            {animationCount(
              project.slides.reduce((n, s) => n + (s.animationCount || 0), 0),
            )}
          </summary>
          <div id="compatibility-list">
            {issues.map((item, i) => (
              <p key={i}>
                Слайд {item.slide} · {item.code}: {item.detail}
              </p>
            ))}
          </div>
        </details>
        <div className="panel settings">
          <h2>Параметры CLM</h2>
          <div className="settings-row">
            <label>
              Название в готовой CLM
              <input
                id="title"
                maxLength={150}
                value={value.title}
                onChange={(event) => onSettings({ title: event.target.value })}
              />
            </label>
            <label>
              Переход
              <select
                id="transition"
                value={value.transition}
                onChange={(event) =>
                  onSettings({ transition: event.target.value })
                }
              >
                {[
                  ["slide", "Сдвиг"],
                  ["fade", "Затухание"],
                  ["zoom", "Масштаб"],
                  ["convex", "Выпуклый"],
                  ["concave", "Вогнутый"],
                  ["none", "Без перехода"],
                ].map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <label className="toggle">
            <input
              id="analytics"
              type="checkbox"
              checked={value.analytics}
              onChange={(event) =>
                onSettings({ analytics: event.target.checked })
              }
            />
            <span>Включить события CLMEvents</span>
          </label>
          {issues.some((i) => i.severity === "error") && (
            <label className="toggle" id="partial-row">
              <input
                id="allow-partial"
                type="checkbox"
                checked={value.allowPartial}
                onChange={(event) =>
                  onSettings({ allowPartial: event.target.checked })
                }
              />
              <span>Разрешить экспорт с перечисленными потерями</span>
            </label>
          )}
        </div>
      </div>
    </Dialog>
  );
}

export function SlideComposition({
  allSlides,
  order,
  includedCount,
  getPreview,
  onSettings,
  onReorder,
  onOpen,
  onClose,
}: {
  allSlides: Slide[];
  order: string[];
  includedCount: number;
  getPreview: (slide: Slide) => { src: string; html: boolean };
  onSettings: (value: Partial<Settings>) => void;
  onReorder: (id: string, delta: number) => void;
  onOpen: (id: string) => void;
  onClose: () => void;
}) {
  return (
    <Dialog
      id="editor-slides"
      title="Состав и порядок слайдов"
      onClose={onClose}
    >
      <div className="editor-panel-body">
        <div className="panel slides-panel">
          <div className="panel-heading">
            <h2>Слайды</h2>
            <span id="selected-count" className="subtle">
              {includedCount} из {allSlides.length}
            </span>
          </div>
          <div id="slides" className="slide-list">
            {allSlides.map((s, i) => (
              <div
                key={s.id}
                data-id={s.id}
                className="slide-item"
                onClick={() => {
                  onOpen(s.id);
                }}
              >
                <input
                  type="checkbox"
                  aria-label={`Включить слайд ${s.number}`}
                  checked={order.includes(s.id)}
                  onClick={(e) => e.stopPropagation()}
                  onChange={(event) =>
                    onSettings({
                      order: event.target.checked
                        ? [...order, s.id]
                        : order.filter((id) => id !== s.id),
                    })
                  }
                />
                {s.sceneVersion === 2 ? (
                  <iframe
                    className="thumb"
                    src={getPreview(s).src}
                    title={`Слайд ${s.number}`}
                    loading="lazy"
                    tabIndex={-1}
                  />
                ) : (
                  <img
                    className="thumb"
                    src={getPreview(s).src}
                    alt=""
                    loading="lazy"
                  />
                )}
                <div className="slide-info">
                  <strong>
                    {s.number}. {s.title}
                  </strong>
                </div>
                <div className="slide-order">
                  <button
                    aria-label={`Выше: слайд ${s.number}`}
                    disabled={!i}
                    onClick={(e) => {
                      e.stopPropagation();
                      onReorder(s.id, -1);
                    }}
                  >
                    ↑
                  </button>
                  <button
                    aria-label={`Ниже: слайд ${s.number}`}
                    disabled={i === allSlides.length - 1}
                    onClick={(e) => {
                      e.stopPropagation();
                      onReorder(s.id, 1);
                    }}
                  >
                    ↓
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </Dialog>
  );
}
