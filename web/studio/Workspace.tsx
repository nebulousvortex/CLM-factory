import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { GraphCanvas, type GraphHandle } from "../graph/canvas";
import type { Connection, Navigation } from "../graph/types";
import { ProjectOptions, SlideComposition } from "./ProjectPanels";
import { slideCount, fileSize } from "./format";
import { Feedback } from "./Feedback";
import { Dialog } from "./Dialog";
import { SlideEditor } from "./SlideEditor";
import { ThemePicker } from "./Theme";
import { ProjectMenu } from "./ProjectMenu";
import { Demonstration } from "./Demonstration";
import { ScenarioChecks } from "./ScenarioChecks";
import { checkScenario } from "./scenario";
import { api, delay, message, post, type SaveQueue } from "./api";
import {
  connectionAction,
  editNavigation,
  included,
  loadDraft,
  payload,
  preview,
  type Build,
  type Draft,
  type Project,
  type Settings,
} from "./model";

export function Workspace({
  project,
  saves,
  onBack,
  onReimport,
  onError,
}: {
  project: Project;
  saves: SaveQueue;
  onBack: () => void;
  onReimport: () => void;
  onError: (message: string) => void;
}) {
  const [draft, setDraft] = useState(() => loadDraft(project)),
    current = useRef(draft);
  const [active, setActive] = useState<string | null>(null);
  const [panel, setPanel] = useState<
    "options" | "slides" | "help" | "scenario" | null
  >(null);
  const [history, setHistory] = useState({
    past: [] as Navigation[],
    future: [] as Navigation[],
  });
  const historyRef = useRef(history),
    graph = useRef<GraphHandle>(null),
    editor = useRef<HTMLElement>(null);
  const [saveState, setSaveState] = useState(
    "Изменения сохраняются автоматически",
  );
  const [result, setResult] = useState<Build | null>(
    (project.engineVersion || 0) >= 2 ? project.lastBuild || null : null,
  );
  const [building, setBuilding] = useState(false),
    [demonstrating, setDemonstrating] = useState(false),
    [expanded, setExpanded] = useState(false),
    [fallback, setFallback] = useState(false);
  const mounted = useRef(true);
  const buildTask = useRef<Promise<Build> | null>(null);
  const previewCache = useRef<{ key: string; html: string } | null>(null);
  const previewTask = useRef<{ key: string; task: Promise<string> } | null>(
    null,
  );
  useEffect(() => {
    mounted.current = true;
    saves.initialize(project.id, project.revision);
    return () => {
      mounted.current = false;
      if (editor.current && document.fullscreenElement === editor.current)
        void document.exitFullscreen().catch(() => {});
      document.body.classList.remove("tree-full-mode");
    };
  }, []);
  const save = (next = current.current) =>
    saves.save(project.id, payload(next), (state, error) => {
      if (!mounted.current) return;
      setSaveState(state);
      if (error) onError("Не удалось сохранить изменения: " + message(error));
    });
  function commit(next: Draft, record = false) {
    if (JSON.stringify(next) === JSON.stringify(current.current)) return;
    if (record) {
      const nextHistory = {
        past: [
          ...historyRef.current.past,
          structuredClone(current.current.settings.navigation),
        ].slice(-80),
        future: [],
      };
      historyRef.current = nextHistory;
      setHistory(nextHistory);
    }
    current.current = next;
    setDraft(next);
    setResult(null);
    previewCache.current = null;
    void save(next).catch(() => {});
  }
  const edit = (action: (nav: Navigation) => void) =>
    commit(
      editNavigation(current.current, graph.current?.positions() || {}, action),
      true,
    );
  const connect = (
    edge: Connection,
    action: "assign" | "delete" | "default",
    target?: string,
  ) => edit((nav) => connectionAction(nav, edge, action, target));
  const undo = (redo = false) => {
    const h = historyRef.current,
      source = redo ? h.future : h.past;
    if (!source.length) return;
    const nav = source[source.length - 1],
      previous = structuredClone(current.current.settings.navigation);
    const next = redo
      ? { past: [...h.past, previous], future: source.slice(0, -1) }
      : { past: source.slice(0, -1), future: [...h.future, previous] };
    historyRef.current = next;
    setHistory(next);
    commit({
      ...current.current,
      settings: { ...current.current.settings, navigation: nav },
    });
  };
  const leaveFullscreen = () => {
    setFallback(false);
    if (editor.current && document.fullscreenElement === editor.current)
      void document.exitFullscreen().catch(() => {});
  };
  useEffect(() => {
    const sync = () =>
      setExpanded(fallback || document.fullscreenElement === editor.current);
    sync();
    document.addEventListener("fullscreenchange", sync);
    return () => document.removeEventListener("fullscreenchange", sync);
  }, [fallback]);
  useEffect(() => {
    document.body.classList.toggle("tree-full-mode", expanded);
    graph.current?.fit();
  }, [expanded]);
  // Use current action closures without reinstalling a global handler during pointer gestures.
  const actions = useRef({ undo, leaveFullscreen });
  actions.current = { undo, leaveFullscreen };
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (editor.current?.querySelector("#demonstration[open]")) return;
      if (
        event.key === "Escape" &&
        editor.current?.classList.contains("tree-expanded") &&
        !editor.current.querySelector("dialog[open]")
      ) {
        event.preventDefault();
        actions.current.leaveFullscreen();
      }
      if (
        !(event.ctrlKey || event.metaKey) ||
        event.altKey ||
        (event.target as Element).closest(
          "input,textarea,select,[contenteditable=true]",
        )
      )
        return;
      if (event.code === "KeyZ" || event.code === "KeyY") {
        event.preventDefault();
        actions.current.undo(event.code === "KeyY" || event.shiftKey);
      }
    };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, []);
  const slides = useMemo(() => included(draft), [draft]);
  const config = useMemo(
    () => ({ slides, navigation: draft.settings.navigation }),
    [slides, draft.settings.navigation],
  );
  const getPreview = useCallback(
    (slide: Project["slides"][number]) => preview(project, slide),
    [project.id],
  );
  const issues = project.slides.flatMap((s) =>
    (s.issues || []).map((i) => ({ slide: s.number, ...i })),
  );
  const scenarioIssues = useMemo(() => checkScenario(config), [config]);
  const [savingProject, setSavingProject] = useState(false);
  async function saveProjectFile() {
    setSavingProject(true);
    try {
      await saves.wait(project.id);
      const response = await fetch(`/api/projects/${project.id}/archive`);
      if (!response.ok) {
        const detail = await response.json().catch(() => ({}));
        if (response.status === 404 && !detail.error)
          throw new Error(
            "Скачивание проекта недоступно в запущенной версии сервера. Перезапустите студию и обновите страницу.",
          );
        throw new Error(
          detail.error ||
            `Не удалось скачать проект (код ${response.status}). Повторите попытку.`,
        );
      }
      const url = URL.createObjectURL(await response.blob()),
        link = document.createElement("a");
      link.href = url;
      link.download = project.name.replace(/[<>:"/\\|?*]/g, "_") + ".clmproj";
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (error) {
      onError(message(error));
    } finally {
      if (mounted.current) setSavingProject(false);
    }
  }
  function settings(value: Partial<Settings>) {
    commit({
      ...current.current,
      settings: { ...current.current.settings, ...value },
    });
  }
  function prepareBuild(): Promise<Build> {
    if (buildTask.current) return buildTask.current;
    if (!included(current.current).length)
      return Promise.reject(new Error("Выберите хотя бы один слайд."));
    const task = (async () => {
      setBuilding(true);
      try {
        await saves.wait(project.id);
        const value = payload(current.current),
          version = saves.version(project.id);
        const task = await post<{ jobId: string }>(
          `/api/projects/${project.id}/builds`,
          value,
        );
        let job: { status: string; error?: string; result: Build };
        do {
          await delay(300);
          job = await api(`/api/jobs/${task.jobId}`);
        } while (job.status === "queued" || job.status === "running");
        if (job.status === "error") throw new Error(job.error);
        if (saves.version(project.id) !== version)
          throw new Error(
            "Презентация изменилась во время сборки. Запустите показ ещё раз.",
          );
        if (mounted.current) setResult(job.result);
        return job.result;
      } finally {
        buildTask.current = null;
        if (mounted.current) setBuilding(false);
      }
    })();
    buildTask.current = task;
    return task;
  }
  async function preparePreview(force: boolean): Promise<string> {
    await saves.wait(project.id);
    const value = payload(current.current),
      key = JSON.stringify(value);
    if (!force && previewCache.current?.key === key)
      return previewCache.current.html;
    if (previewTask.current?.key === key) return previewTask.current.task;
    const task = post<{ html: string }>(
      `/api/projects/${project.id}/preview`,
      value,
    )
      .then(({ html }) => {
        if (JSON.stringify(payload(current.current)) === key)
          previewCache.current = { key, html };
        return html;
      })
      .finally(() => {
        if (previewTask.current?.task === task) previewTask.current = null;
      });
    previewTask.current = { key, task };
    return task;
  }
  async function build() {
    try {
      await prepareBuild();
    } catch (error) {
      if (mounted.current) onError(message(error));
    }
  }
  function reorder(id: string, delta: number) {
    const list = [...current.current.slides],
      i = list.findIndex((s) => s.id === id),
      j = i + delta;
    if (j < 0 || j >= list.length) return;
    [list[i], list[j]] = [list[j], list[i]];
    commit({ ...current.current, slides: list });
  }
  return (
    <section
      id="editor-view"
      ref={editor}
      className={fallback ? "tree-expanded" : ""}
    >
      <section className="panel path-tree-panel" id="tree-editor-pane">
        <div className="tree-project-bar">
          <button
            id="tree-projects"
            className="button secondary small"
            title="К презентациям"
            aria-label="К презентациям"
            onClick={onBack}
          >
            ←
          </button>
          <div className="tree-project-name">
            <h2 id="project-title">{project.name}</h2>
            <p id="project-meta" className="subtle">
              {slideCount(project.slides.length)} ·{" "}
              {project.mode === "pdf" ? "SVG из PDF" : "Прямой импорт PPTX"} ·{" "}
              {Math.round((project.width / project.height) * 900) / 100}:9
            </p>
          </div>
          <div className="mind-toolbar">
            <button
              id="tree-undo"
              aria-label="Отменить действие"
              title="Ctrl+Z · до 80 действий в текущем сеансе"
              className="button secondary small"
              disabled={!history.past.length}
              onClick={() => undo()}
            >
              ↶
            </button>
            <button
              id="tree-redo"
              aria-label="Повторить действие"
              title="Ctrl+Shift+Z / Ctrl+Y"
              className="button secondary small"
              disabled={!history.future.length}
              onClick={() => undo(true)}
            >
              ↷
            </button>
            {saveState.startsWith("Не сохранено") && (
              <button
                id="tree-save"
                aria-label="Сохранить сейчас"
                title="Изменения сохраняются автоматически. Повторить отправку."
                className="button secondary small"
                onClick={() => void save().catch(() => {})}
              >
                ↻
              </button>
            )}
            <button
              id="tree-demonstrate"
              className="button secondary small"
              disabled={!slides.length}
              onClick={() => setDemonstrating(true)}
            >
              Демонстрация
            </button>
            <button
              id="tree-build"
              className="button primary small"
              disabled={building}
              onClick={() => void build()}
            >
              {building ? "Собираем…" : "Собрать CLM"}
            </button>
            <ProjectMenu>
              <button
                id="tree-slides"
                className="button secondary small"
                onClick={() => setPanel("slides")}
              >
                Слайды
              </button>
              <button
                className="button secondary small"
                aria-label="Управление картой"
                onClick={() => setPanel("help")}
              >
                Управление картой
              </button>
              <button
                id="tree-options"
                title="Параметры CLM и отчёт совместимости"
                className="button secondary small"
                onClick={() => setPanel("options")}
              >
                Параметры{issues.length ? ` · ${issues.length}` : ""}
              </button>
              <button
                id="tree-check-scenario"
                className="button secondary small"
                onClick={() => setPanel("scenario")}
              >
                Сценарий
                {scenarioIssues.length ? ` · ${scenarioIssues.length}` : ""}
              </button>
              <button
                id="tree-project-file"
                className="button secondary small"
                disabled={savingProject || building}
                onClick={() => void saveProjectFile()}
              >
                {savingProject ? "Сохраняем…" : "Скачать проект"}
              </button>
              <button
                id="tree-fullscreen"
                aria-pressed={expanded}
                className="button secondary small"
                onClick={async () => {
                  if (expanded) leaveFullscreen();
                  else {
                    try {
                      await editor.current!.requestFullscreen();
                    } catch {
                      setFallback(true);
                    }
                  }
                }}
              >
                {expanded ? "Свернуть" : "Развернуть"}
              </button>
              <div className="project-menu-theme">
                <span>Тема</span>
                <ThemePicker />
              </div>
            </ProjectMenu>
          </div>
        </div>
        <div className="mind-status">
          <span id="tree-save-state" role="status">
            {saveState}
          </span>
          <span id="tree-message" role="status" />
        </div>
        <GraphCanvas
          ref={graph}
          config={config}
          active={active}
          getPreview={getPreview}
          onSelect={(id) => {
            graph.current?.cancel();
            setActive(id);
          }}
          onOpen={setActive}
          onMove={(_id, _point, positions) =>
            edit((nav) => {
              nav.canvas = { positions, mode: "manual" };
            })
          }
          onConnect={(edge, target) => connect(edge, "assign", target)}
          onDeleteConnection={(edge) => connect(edge, "delete")}
          onSetDefault={(edge) => connect(edge, "default")}
          onArrange={() =>
            edit((nav) => {
              nav.canvas = {
                mode: "auto",
                positions: window.CLMMap.arrange({
                  slides: included(current.current),
                  navigation: nav,
                }),
              };
            })
          }
        />
        <div id="tree-result" className="result" hidden={!result}>
          <span>
            ✓ Пакет собран
            {result?.zipBytes ? ` · ${fileSize(result.zipBytes)}` : ""}
          </span>
          <a
            id="tree-preview"
            href={result?.preview}
            className="button secondary small"
            target="_blank"
            rel="noopener"
          >
            Открыть показ
          </a>
          <a
            id="tree-download"
            href={result?.download}
            className="button primary small"
            download
          >
            Скачать ZIP
          </a>
        </div>
      </section>
      {demonstrating && (
        <Demonstration
          title={draft.settings.title || project.name}
          prepare={preparePreview}
          onClose={() => setDemonstrating(false)}
          onOptions={() => {
            setDemonstrating(false);
            setPanel("options");
          }}
        />
      )}
      {panel === "scenario" && (
        <ScenarioChecks
          issues={scenarioIssues}
          slides={slides}
          onClose={() => setPanel(null)}
          onLocate={(id) => {
            setPanel(null);
            graph.current?.focus(id);
          }}
        />
      )}
      {panel === "help" && (
        <Dialog
          id="map-help"
          title="Управление картой"
          onClose={() => setPanel(null)}
        >
          <div className="editor-panel-body">
            <ul>
              <li>
                Протяните линию из выходной точки слайда к другому слайду, чтобы
                добавить переход.
              </li>
              <li>
                Нажмите на линию, чтобы удалить или переназначить связь. Один из
                выходов всегда используется по умолчанию.
              </li>
              <li>
                Нажмите на слайд, чтобы разместить области для дополнительных
                переходов.
              </li>
              <li>
                Наведите на слайд, чтобы проследить его связи. В режиме «Связи
                слайда» выбирайте карточки на полотне: останутся только их входы
                и выходы, а «Вписать» приблизит выбранный участок. Двойное
                нажатие открывает редактор слайда, Escape возвращает общий вид
                связей.
              </li>
              <li>
                Обведите слайды рамкой или добавьте их к выделению через
                Shift/Ctrl. Перетаскивайте выделенные вместе. Первый слайд
                закреплён.
              </li>
              <li>
                «Рука» перемещает полотно. Авторасстановка возвращает
                расположение по текущим связям.
              </li>
              <li>
                Ctrl+Z — отмена; Ctrl+Shift+Z или Ctrl+Y — повтор. Доступны
                последние 80 действий текущего сеанса.
              </li>
            </ul>
          </div>
        </Dialog>
      )}
      {panel === "options" && (
        <ProjectOptions
          project={project}
          value={draft.settings}
          onSettings={settings}
          onReimport={onReimport}
          onClose={() => setPanel(null)}
        />
      )}
      {panel === "slides" && (
        <SlideComposition
          allSlides={draft.slides}
          order={draft.settings.order}
          includedCount={slides.length}
          getPreview={getPreview}
          onSettings={settings}
          onReorder={reorder}
          onOpen={(id) => {
            setPanel(null);
            setActive(id);
          }}
          onClose={() => setPanel(null)}
        />
      )}
      {active && (
        <SlideEditor
          key={active}
          project={project}
          slides={slides}
          slide={draft.slides.find((s) => s.id === active)!}
          navigation={draft.settings.navigation}
          edit={edit}
          connect={connect}
          onClose={() => setActive(null)}
          saveState={saveState}
          onSave={() => void save().catch(() => {})}
        />
      )}
      <Feedback />
    </section>
  );
}
