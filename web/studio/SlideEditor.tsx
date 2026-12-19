import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
} from "react";
import type {
  Connection,
  Hotspot,
  Link,
  Navigation,
  Slide,
} from "../graph/types";
import { Dialog } from "./Dialog";
import { preview, type Project } from "./model";

type Rect = Pick<Hotspot, "x" | "y" | "w" | "h">;
type Gesture = {
  kind: "draw" | "move" | "resize" | "place";
  pointer: number;
  x: number;
  y: number;
  link?: string;
  zone?: Hotspot;
  rect?: Rect;
  moved?: boolean;
};
const clamp = (value: number, max = 1) => Math.max(0, Math.min(max, value));
const boxStyle = (rect: Rect): CSSProperties => ({
  left: `${rect.x * 100}%`,
  top: `${rect.y * 100}%`,
  width: `${rect.w * 100}%`,
  height: `${rect.h * 100}%`,
});

export function SlideEditor({
  project,
  slides,
  slide,
  navigation,
  edit,
  connect,
  onClose,
  saveState,
  onSave,
}: {
  project: Project;
  slides: Slide[];
  slide: Slide;
  navigation: Navigation;
  edit: (action: (nav: Navigation) => void) => void;
  connect: (
    edge: Connection,
    action: "assign" | "delete" | "default",
    target?: string,
  ) => void;
  onClose: () => void;
  saveState: string;
  onSave: () => void;
}) {
  const layer = useRef<HTMLDivElement>(null),
    popover = useRef<HTMLDivElement>(null);
  const boxes = useRef(new Map<string, HTMLButtonElement>());
  const gesture = useRef<Gesture | null>(null);
  const [areaLink, setAreaLink] = useState<string | null>(null);
  const [drawing, setDrawing] = useState<string | null>(null),
    [selected, setSelected] = useState<string | null>(null);
  const [showZones, setShowZones] = useState(true),
    [reference, setReference] = useState(false);
  const [draftRect, setDraftRect] = useState<Rect | null>(null),
    [moving, setMoving] = useState<Hotspot | null>(null);
  const [placement, setPlacement] = useState<{
    x: number;
    y: number;
    link: string;
    rect?: Rect;
  } | null>(null);
  const [target, setTarget] = useState(
    slides.find((s) => s.id !== slide.id)?.id || "",
  );
  const [query, setQuery] = useState(""),
    [limit, setLimit] = useState(12);
  const rule = navigation.slides?.[slide.id],
    links = rule?.links || [],
    zones = rule?.hotspots || [];
  const availableTargets = slides.filter(
    (s) => s.id !== slide.id && !links.some((link) => link.target === s.id),
  );
  const newTarget = availableTargets.some((s) => s.id === target)
    ? target
    : availableTargets[0]?.id || "";
  const choices = links.filter((l) => l.id !== rule?.defaultLink);
  const chosenLink = choices.find((link) => link.id === areaLink) || choices[0];
  const currentZone = zones.find((z) => z.id === selected);
  const title = (id: string) => {
    const s = project.slides.find((s) => s.id === id);
    return s ? `${s.number}. ${s.title}` : id;
  };
  const short = (id: string) => {
    const s = project.slides.find((s) => s.id === id);
    return s ? `Слайд ${s.number}` : id;
  };
  function dismiss() {
    setSelected(null);
    setDrawing(null);
    setPlacement(null);
    setDraftRect(null);
    setMoving(null);
    gesture.current = null;
  }
  function cancel() {
    if (drawing || selected || gesture.current || placement) {
      dismiss();
      return true;
    }
    return false;
  }
  function select(id: string) {
    setDrawing(null);
    setSelected(id);
    setQuery("");
    setLimit(12);
  }
  function begin(link: string) {
    if (!choices.some((l) => l.id === link)) return;
    setAreaLink(link);
    setDrawing(link);
    setSelected(null);
    setShowZones(true);
  }
  function addArea(rect: Rect, linkId: string) {
    const link = choices.find((l) => l.id === linkId);
    if (!link) return;
    const zone: Hotspot = {
      id: "zone-" + crypto.randomUUID(),
      linkId,
      target: link.target,
      label: "Переход на " + short(link.target),
      visible: false,
      ...rect,
    };
    edit((nav) => {
      (nav.slides![slide.id].hotspots ??= []).push(zone);
    });
    setDrawing(null);
    setDraftRect(null);
    select(zone.id);
  }
  function updateZone(id: string, values: Partial<Hotspot>) {
    edit((nav) => {
      const zone = nav.slides![slide.id].hotspots?.find((z) => z.id === id);
      if (zone) Object.assign(zone, values);
    });
  }
  function removeZone(id: string) {
    setSelected(null);
    edit((nav) => {
      const r = nav.slides![slide.id];
      r.hotspots = (r.hotspots || []).filter((z) => z.id !== id);
    });
  }
  function point(event: { clientX: number; clientY: number }) {
    const r = layer.current!.getBoundingClientRect();
    return {
      x: clamp((event.clientX - r.left) / r.width),
      y: clamp((event.clientY - r.top) / r.height),
    };
  }
  function capture(event: ReactPointerEvent, value: Gesture) {
    event.preventDefault();
    event.stopPropagation();
    gesture.current = value;
    event.currentTarget.setPointerCapture(event.pointerId);
  }
  function placeMove(event: ReactPointerEvent) {
    const g = gesture.current;
    if (!g || g.kind !== "place" || g.pointer !== event.pointerId) return;
    if (Math.hypot(event.clientX - g.x, event.clientY - g.y) > 5)
      g.moved = true;
    if (!g.moved) return;
    const r = layer.current!.getBoundingClientRect();
    const inside =
      event.clientX >= r.left &&
      event.clientX <= r.right &&
      event.clientY >= r.top &&
      event.clientY <= r.bottom;
    const p = point(event);
    g.rect = inside
      ? {
          x: clamp(p.x - 0.1, 0.8),
          y: clamp(p.y - 0.06, 0.88),
          w: 0.2,
          h: 0.12,
        }
      : undefined;
    setPlacement({
      x: event.clientX + 12,
      y: event.clientY + 12,
      link: g.link!,
      rect: g.rect,
    });
  }
  function placeEnd(event: ReactPointerEvent) {
    const g = gesture.current;
    if (!g || g.kind !== "place" || g.pointer !== event.pointerId) return;
    gesture.current = null;
    setPlacement(null);
    if (g.rect) addArea(g.rect, g.link!);
    else if (!g.moved) begin(g.link!);
  }
  function areaMove(event: ReactPointerEvent) {
    const g = gesture.current;
    if (!g || g.pointer !== event.pointerId || g.kind === "place") return;
    if (g.kind === "draw") {
      const p = point(event);
      g.rect = {
        x: Math.min(p.x, g.x),
        y: Math.min(p.y, g.y),
        w: Math.abs(p.x - g.x),
        h: Math.abs(p.y - g.y),
      };
      setDraftRect(g.rect);
    } else if (g.zone) {
      const r = layer.current!.getBoundingClientRect(),
        dx = (event.clientX - g.x) / r.width,
        dy = (event.clientY - g.y) / r.height,
        z = g.zone;
      g.rect =
        g.kind === "resize"
          ? {
              x: z.x,
              y: z.y,
              w: Math.max(0.005, Math.min(1 - z.x, z.w + dx)),
              h: Math.max(0.005, Math.min(1 - z.y, z.h + dy)),
            }
          : {
              x: clamp(z.x + dx, 1 - z.w),
              y: clamp(z.y + dy, 1 - z.h),
              w: z.w,
              h: z.h,
            };
      g.moved =
        Math.abs(event.clientX - g.x) + Math.abs(event.clientY - g.y) > 2;
      setMoving({ ...z, ...g.rect });
    }
  }
  function areaEnd(event: ReactPointerEvent) {
    const g = gesture.current;
    if (!g || g.pointer !== event.pointerId || g.kind === "place") return;
    gesture.current = null;
    setDraftRect(null);
    setMoving(null);
    if (g.kind === "draw") {
      if (g.rect && g.rect.w >= 0.005 && g.rect.h >= 0.005)
        addArea(g.rect, g.link!);
    } else if (g.zone) {
      if (g.moved && g.rect) updateZone(g.zone.id, g.rect);
      else select(g.zone.id);
    }
  }
  function cancelGesture() {
    gesture.current = null;
    setDraftRect(null);
    setMoving(null);
    setPlacement(null);
  }
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (event.key === "Escape" && gesture.current?.kind === "place") {
        event.preventDefault();
        cancelGesture();
      }
    };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, []);
  useLayoutEffect(() => {
    if (!currentZone || !popover.current) return;
    const position = () => {
      const element = boxes.current.get(currentZone.id),
        panel = popover.current;
      if (!element || !panel) return;
      const r = element.getBoundingClientRect(),
        width = Math.min(320, innerWidth - 24),
        height = Math.min(520, innerHeight - 24);
      let left = r.right + 12;
      if (left + width > innerWidth - 12) left = r.left - width - 12;
      Object.assign(panel.style, {
        width: `${width}px`,
        maxHeight: `${height}px`,
        left: `${clamp(left - 12, innerWidth - width - 24) + 12}px`,
        top: `${clamp(r.top - 12, innerHeight - height - 24) + 12}px`,
      });
    };
    position();
    addEventListener("resize", position);
    addEventListener("scroll", position, true);
    return () => {
      removeEventListener("resize", position);
      removeEventListener("scroll", position, true);
    };
  }, [currentZone, moving]);
  const matching = choices.filter((link) =>
    title(link.target)
      .toLocaleLowerCase("ru")
      .includes(query.trim().toLocaleLowerCase("ru")),
  );
  const src = reference
    ? `/files/${project.id}/reference/assets/${String(slide.number).padStart(3, "0")}.html`
    : preview(project, slide).src;
  return (
    <Dialog
      id="graph-slide-dialog"
      className=""
      title={`${short(slide.id)} · переходы и области`}
      onClose={onClose}
      onCancel={cancel}
    >
      <div className="graph-dialog-body">
        <div id="graph-dialog-preview">
          <div className="panel preview-panel">
            <div className="panel-heading">
              <h2 id="slide-title">{slide.title}</h2>
              {project.hasReference && !slide.mediaPreview && (
                <button
                  id="reference-preview"
                  className="button secondary small"
                  onClick={() => {
                    dismiss();
                    setReference(!reference);
                  }}
                >
                  {reference ? "Показать CLM" : "Сравнить с PDF"}
                </button>
              )}
              <span id="slide-number" className="subtle">
                {slide.mediaPreview ? "медиаслайд" : "исходный слайд"} {slide.number}
              </span>
            </div>
            <div className="zone-toolbar">
              <div className="zone-tools">
                <span className="zone-tool-title">Переходы на слайде</span>
                <span id="zone-tools-buttons">
                  {choices.length > 1 && (
                    <label className="area-link-picker">
                      Область для перехода
                      <select
                        aria-label="Переход для новой области"
                        disabled={reference}
                        value={chosenLink?.id || ""}
                        onChange={(event) => {
                          setAreaLink(event.target.value);
                          if (drawing) setDrawing(event.target.value);
                        }}
                      >
                        {choices.map((link) => (
                          <option key={link.id} value={link.id}>
                            {title(link.target)}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                  <button
                    id="draw-zone"
                    className="button primary small"
                    disabled={
                      reference ||
                      !choices.length ||
                      !slides.some((s) => s.id === slide.id)
                    }
                    aria-pressed={!!drawing}
                    onClick={() => (drawing ? dismiss() : begin(chosenLink.id))}
                  >
                    {drawing ? "Отменить выделение" : "＋ Выделить область"}
                  </button>
                  <button
                    id="toggle-zones"
                    className="button secondary small"
                    disabled={!navigation.enabled || reference}
                    onClick={() => {
                      dismiss();
                      setShowZones(!showZones);
                    }}
                  >
                    {showZones ? "Скрыть зоны" : "Показать зоны"}
                  </button>
                </span>
              </div>
              <p id="zone-help" role="status">
                {drawing
                  ? `Обведите область → ${short(links.find((link) => link.id === drawing)?.target || "")}. Esc — отмена.`
                  : choices.length
                    ? "Перетащите готовый переход на слайд или выберите его в списке и обведите область."
                    : "Переход по умолчанию работает без области. Дополнительные переходы добавляются в списке или линиями на карте."}
              </p>
              <div className="zone-save">
                <span id="route-save-state" role="status">
                  {saveState}
                </span>
                {saveState.startsWith("Не сохранено") && (
                  <button
                    id="save-settings"
                    className="button secondary"
                    onClick={onSave}
                  >
                    Повторить сохранение
                  </button>
                )}
              </div>
            </div>
            <div className="slide-canvas">
              <div
                className="slide-stage"
                id="slide-stage"
                style={{ aspectRatio: `${project.width} / ${project.height}` }}
              >
                {slide.mediaPreview ? (
                  <img
                    id="slide-preview"
                    alt={slide.title}
                    src={src}
                    style={{ objectFit: slide.mediaFit, background: "black" }}
                  />
                ) : (
                  <iframe
                    id="slide-preview"
                    title="Предпросмотр выбранного слайда"
                    src={src}
                  />
                )}
                <div
                  id="zone-layer"
                  ref={layer}
                  hidden={
                    reference || !showZones || (!navigation.enabled && !drawing)
                  }
                  aria-label="Кликабельные зоны слайда"
                  className={drawing ? "drawing" : ""}
                  onPointerDown={(event) => {
                    if (!drawing || event.button !== 0) return;
                    const p = point(event);
                    capture(event, {
                      kind: "draw",
                      pointer: event.pointerId,
                      x: p.x,
                      y: p.y,
                      link: drawing,
                    });
                  }}
                  onPointerMove={areaMove}
                  onPointerUp={areaEnd}
                  onPointerCancel={cancelGesture}
                >
                  {zones.map((zone) => {
                    const z = moving?.id === zone.id ? moving : zone;
                    return (
                      <button
                        key={z.id}
                        type="button"
                        className={`edit-zone ${selected === z.id ? "selected" : ""}`}
                        data-zone-id={z.id}
                        style={boxStyle(z)}
                        ref={(element) => {
                          if (element) boxes.current.set(z.id, element);
                          else boxes.current.delete(z.id);
                        }}
                        title="Нажмите — изменить переход. Перетащите — переместить. Delete — удалить."
                        onClick={(event) => {
                          event.stopPropagation();
                          if (!drawing) select(z.id);
                        }}
                        onPointerDown={(event) => {
                          if (drawing || event.button !== 0) return;
                          setSelected(null);
                          capture(event, {
                            kind: (event.target as Element).closest(
                              ".zone-resize",
                            )
                              ? "resize"
                              : "move",
                            pointer: event.pointerId,
                            x: event.clientX,
                            y: event.clientY,
                            zone: structuredClone(zone),
                          });
                        }}
                        onKeyDown={(event) => {
                          if (event.key === "Delete") {
                            event.preventDefault();
                            removeZone(z.id);
                            return;
                          }
                          const delta = (
                            {
                              ArrowLeft: [-0.005, 0],
                              ArrowRight: [0.005, 0],
                              ArrowUp: [0, -0.005],
                              ArrowDown: [0, 0.005],
                            } as Record<string, number[]>
                          )[event.key];
                          if (delta) {
                            event.preventDefault();
                            updateZone(z.id, {
                              x: clamp(z.x + delta[0], 1 - z.w),
                              y: clamp(z.y + delta[1], 1 - z.h),
                            });
                          }
                        }}
                      >
                        ↗ {short(z.target)}
                        <span className="zone-resize" title="Изменить размер">
                          ◢
                        </span>
                      </button>
                    );
                  })}
                  {draftRect && (
                    <div
                      className="edit-zone draft"
                      style={boxStyle(draftRect)}
                    />
                  )}
                  {placement?.rect && (
                    <div
                      className="area-placement-preview"
                      style={boxStyle(placement.rect)}
                    />
                  )}
                </div>
              </div>
            </div>
            <div id="slide-details" className="slide-details">
              {!slide.mediaPreview && (slide.sceneVersion === 2
                ? `Операций анимации: ${slide.animationCount || 0}.`
                : "Старый статический импорт. Нажмите «Обновить импорт».")}{" "}
              {(slide.warnings || []).join(" ")}
            </div>
          </div>
        </div>
        <aside className="graph-dialog-settings">
          <h3>Готовые переходы</h3>
          <p className="link-list-help">
            Один переход — по умолчанию. Остальные перетащите на слайд для
            создания областей.
          </p>
          <div id="graph-dialog-links">
            {!links.length &&
              "Исходящих переходов нет. Добавьте первый — он станет переходом по умолчанию."}
            {links.map((link) => (
              <div
                key={link.id}
                data-outgoing-link={link.id}
                className={`dialog-link ${rule?.defaultLink === link.id ? "default-link" : ""}`}
              >
                <label>
                  <input
                    type="radio"
                    name="default-transition"
                    checked={rule?.defaultLink === link.id}
                    aria-label={`По умолчанию: ${short(link.target)}`}
                    onChange={() =>
                      connect({ source: slide.id, linkId: link.id }, "default")
                    }
                  />
                  По умолчанию
                </label>
                <select
                  aria-label={`Назначение: ${short(link.target)}`}
                  value={link.target}
                  onChange={(event) =>
                    connect(
                      { source: slide.id, linkId: link.id },
                      "assign",
                      event.target.value,
                    )
                  }
                >
                  {slides
                    .filter(
                      (s) =>
                        s.id !== slide.id &&
                        (s.id === link.target ||
                          !links.some((other) => other.target === s.id)),
                    )
                    .map((s) => (
                      <option key={s.id} value={s.id}>
                        {title(s.id)}
                      </option>
                    ))}
                </select>
                {rule?.defaultLink === link.id ? (
                  <p className="link-list-help">Переключение без области</p>
                ) : (
                  <button
                    className="dialog-link-drag"
                    data-drag-link={link.id}
                    disabled={reference}
                    onClick={(e) => e.preventDefault()}
                    onPointerDown={(event) => {
                      if (event.button !== 0) return;
                      capture(event, {
                        kind: "place",
                        pointer: event.pointerId,
                        x: event.clientX,
                        y: event.clientY,
                        link: link.id,
                      });
                      setShowZones(true);
                    }}
                    onPointerMove={placeMove}
                    onPointerUp={placeEnd}
                    onPointerCancel={cancelGesture}
                    onKeyDown={(event) => {
                      if (event.key === "Enter" || event.key === " ") {
                        event.preventDefault();
                        begin(link.id);
                      }
                    }}
                  >
                    {`⠿ Перетащите на слайд · областей: ${zones.filter((z) => z.linkId === link.id).length}`}
                  </button>
                )}
                <button
                  className="dialog-link-delete"
                  onClick={() =>
                    connect({ source: slide.id, linkId: link.id }, "delete")
                  }
                >
                  Удалить
                </button>
              </div>
            ))}
          </div>
          <div className="dialog-new-link">
            <select
              id="graph-link-target"
              aria-label="Цель нового перехода"
              value={newTarget}
              onChange={(event) => setTarget(event.target.value)}
            >
              {!availableTargets.length && (
                <option value="">Все слайды уже связаны</option>
              )}
              {availableTargets.map((s) => (
                <option key={s.id} value={s.id}>
                  {title(s.id)}
                </option>
              ))}
            </select>
            <button
              id="graph-link-add"
              className="button secondary small"
              disabled={!newTarget}
              onClick={() => connect({ source: slide.id }, "assign", newTarget)}
            >
              ＋ Добавить переход
            </button>
          </div>
          <p id="graph-dialog-message" role="status" />
          <div className="dialog-link">
            <label htmlFor="graph-back-target">Кнопка «Назад»</label>
            <select
              id="graph-back-target"
              value={rule?.back === null ? "disabled" : rule?.back ?? ""}
              onChange={(event) => {
                const target = event.target.value;
                edit((nav) => {
                  const rule = ((nav.slides ??= {})[slide.id] ??= {});
                  if (target) rule.back = target === "disabled" ? null : target;
                  else delete rule.back;
                });
              }}
            >
              <option value="">По истории просмотра</option>
              <option value="disabled">Отключена на этом слайде</option>
              {rule?.back && !slides.some((s) => s.id === rule.back) && (
                <option value={rule.back}>{title(rule.back)} (исключён)</option>
              )}
              {slides.filter((s) => s.id !== slide.id).map((s) => (
                <option key={s.id} value={s.id}>{title(s.id)}</option>
              ))}
            </select>
          </div>
          <h3>Области на слайде</h3>
          <div id="graph-dialog-zones">
            {zones.length
              ? zones.map((z) => (
                  <button
                    key={z.id}
                    className="graph-zone-item"
                    onClick={() => select(z.id)}
                  >
                    {z.label || "Область"} → {short(z.target)}
                  </button>
                ))
              : "Пока нет областей."}
          </div>
        </aside>
      </div>
      {placement && (
        <div
          className="area-placement-ghost"
          style={{ transform: `translate(${placement.x}px,${placement.y}px)` }}
        >
          {title(links.find((l) => l.id === placement.link)?.target || "")}
        </div>
      )}
      {currentZone && !drawing && (
        <div
          id="zone-popover"
          ref={popover}
          className="zone-popover"
          role="dialog"
          aria-label="Переход из выделенной области"
        >
          <div className="zone-popover-heading">
            <strong id="zone-destination">
              Переход → {short(currentZone.target)}
            </strong>
            <button
              className="zone-close"
              aria-label="Закрыть настройку перехода"
              onClick={dismiss}
            >
              ×
            </button>
          </div>
          <input
            id="zone-target-search"
            type="search"
            placeholder="Номер или название слайда"
            aria-label="Найти целевой слайд"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setLimit(12);
            }}
          />
          <div className="zone-targets">
            {matching.slice(0, limit).map((link: Link) => {
              const s = slides.find((s) => s.id === link.target);
              return (
                <button
                  key={link.id}
                  className={`zone-target ${link.target === currentZone.target ? "active" : ""}`}
                  data-target-id={link.target}
                  aria-label={`Перейти на ${short(link.target)}`}
                  aria-pressed={link.target === currentZone.target}
                  onClick={() =>
                    updateZone(currentZone.id, {
                      linkId: link.id,
                      target: link.target,
                    })
                  }
                >
                  {s &&
                    (s.sceneVersion === 2 ? (
                      <iframe
                        className="thumb"
                        src={preview(project, s).src}
                        title={short(s.id)}
                        tabIndex={-1}
                        aria-hidden
                      />
                    ) : (
                      <img
                        className="thumb"
                        alt=""
                        src={preview(project, s).src}
                      />
                    ))}
                  <span>{title(link.target)}</span>
                </button>
              );
            })}
            {!matching.length && (
              <p className="route-hint">
                Подходящих слайдов нет. Проверьте поиск и включённые слайды.
              </p>
            )}
            {matching.length > limit && (
              <button
                className="zone-more"
                onClick={() => setLimit(limit + 12)}
              >
                Показать ещё
              </button>
            )}
          </div>
          <details className="zone-options">
            <summary>Подпись и вид кнопки</summary>
            <input
              type="text"
              maxLength={120}
              aria-label="Название зоны"
              value={currentZone.label}
              onChange={(event) =>
                updateZone(currentZone.id, { label: event.target.value })
              }
            />
            <label>
              <input
                type="checkbox"
                checked={currentZone.visible}
                onChange={(event) =>
                  updateZone(currentZone.id, { visible: event.target.checked })
                }
              />
              Показывать кнопку в CLM
            </label>
          </details>
          <div className="zone-popover-footer">
            <button
              className="zone-remove"
              onClick={() => removeZone(currentZone.id)}
            >
              Удалить область
            </button>
            <button className="button primary small" onClick={dismiss}>
              Готово
            </button>
          </div>
        </div>
      )}
    </Dialog>
  );
}
