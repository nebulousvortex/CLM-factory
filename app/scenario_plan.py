"""Compile a versioned authoring plan without storing settings or starting jobs."""

from collections import defaultdict, deque
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field

from .converter import validate_settings
from .attachments import LayerList, MediaSlideList, media_slide_object, project_slides, validate_media_slides


Ref = Annotated[str, Field(min_length=1, max_length=80)]
Quote = Annotated[str, Field(min_length=1, max_length=500)]


class PlanModel(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)


class Area(PlanModel):
    x: float = Field(ge=0, le=1)
    y: float = Field(ge=0, le=1)
    w: float = Field(ge=.005, le=1)
    h: float = Field(ge=.005, le=1)


class Action(PlanModel):
    id: Ref
    source: Ref
    target: Ref | None
    trigger: Literal["next", "hotspot", "back"]
    objectId: str | None = Field(default=None, min_length=1, max_length=256)
    text: Quote | None = None
    area: Area | None = None
    label: str = Field(default="", max_length=120)
    visible: bool = False


class ScenarioPlan(PlanModel):
    schemaVersion: Literal[1]
    revision: int = Field(ge=0)
    importId: str = Field(pattern=r"^[a-f0-9]{32}$")
    order: list[Ref] | None = Field(default=None, min_length=1, max_length=500)
    mainRoute: list[Ref] = Field(min_length=1, max_length=500)
    terminalSlides: list[Ref] = Field(default_factory=list, max_length=500)
    actions: list[Action] = Field(max_length=2500)
    layers: LayerList | None = None
    mediaSlides: MediaSlideList | None = None


def normalized(text):
    return " ".join(text.casefold().split())


def intersects(first, second):
    return (
        first["x"] < second["x"] + second["w"] and second["x"] < first["x"] + first["w"]
        and first["y"] < second["y"] + second["h"] and second["y"] < first["y"] + first["h"]
    )


def reachable(starts, edges):
    visited = set(starts)
    pending = deque(starts)
    while pending:
        for target in edges.get(pending.popleft(), ()):
            if target not in visited:
                visited.add(target)
                pending.append(target)
    return visited


def validate_plan(project, plan, objects_for):
    issues, resolved = [], []

    def issue(code, detail, *, slide=None, action=None, warning=False, **extra):
        issues.append({
            "severity": "warning" if warning else "error", "code": code, "detail": detail,
            "slideId": slide, "actionId": action, **extra,
        })

    saved = project.get("settings") or {}
    draft_media = saved.get("mediaSlides", []) if plan.mediaSlides is None else [
        slide.model_dump() for slide in plan.mediaSlides
    ]
    try:
        media_slides = validate_media_slides(draft_media, project)
    except ValueError as error:
        issue("invalid_media_slides", str(error))
        return {"valid": False, "issues": issues, "settings": None, "resolvedHotspots": [],
                "reachable": [], "contents": plan.order or []}
    slides = {slide["id"]: slide for slide in project_slides(project, media_slides)}
    order = plan.order if plan.order is not None else list(slides)
    available = set(slides)
    selected = set(order)
    terminals = {plan.mainRoute[-1], *plan.terminalSlides}

    if not 1 <= len(order) <= 500 or len(selected) != len(order) or selected - available:
        issue("invalid_order", "Порядок должен содержать до 500 доступных слайдов без повторов.")
    if (not order or order[0] != plan.mainRoute[0] or len(set(plan.mainRoute)) != len(plan.mainRoute)
            or set(plan.mainRoute) - selected or terminals - selected):
        issue("invalid_main_route", "Основной маршрут должен начинаться с первого слайда и содержать только включённые слайды без повторов.")
    if issues:
        return {"valid": False, "issues": issues, "settings": None, "resolvedHotspots": [],
                "reachable": [], "contents": order}

    rules = {slide: {"links": [], "hotspots": [], "defaultLink": None} for slide in order}
    next_targets, forward, reverse = {}, defaultdict(set), defaultdict(set)
    action_ids = set()
    for action in plan.actions:
        def action_issue(code, detail, **extra):
            issue(code, detail, slide=action.source, action=action.id, **extra)

        if action.id in action_ids:
            action_issue("duplicate_action", "Идентификаторы действий должны быть уникальными.")
            continue
        action_ids.add(action.id)
        if (action.source not in selected or action.target == action.source
                or (action.target not in selected and not (action.trigger == "back" and action.target is None))):
            action_issue("invalid_target", "Действие должно связывать разные включённые слайды.")
            continue
        rule = rules[action.source]
        if action.trigger != "hotspot" and (action.objectId or action.text or action.area or action.visible):
            action_issue("unexpected_anchor", "Область допускается только для перехода по нажатию.")
            continue
        if action.trigger == "back":
            if "back" in rule:
                action_issue("duplicate_back", "Для слайда допускается одно правило «Назад».")
            else:
                rule["back"] = action.target
            continue
        if action.trigger == "next":
            if action.source in next_targets:
                action_issue("duplicate_next", "Для слайда допускается один переход «Далее».")
                continue
            next_targets[action.source] = action.target
            rule["defaultLink"] = action.id
        else:
            source = slides[action.source]
            objects = [media_slide_object(source)] if "mediaAssetId" in source else objects_for(action.source)
            quote = normalized(action.text or "")
            if action.text is not None and not quote:
                action_issue("empty_text", "Укажите текст якоря.")
                continue
            candidates = [
                obj for obj in objects
                if (action.objectId is None or obj["id"] == action.objectId)
                and (not quote or quote in normalized(obj["text"]))
            ] if action.objectId or quote else []
            if action.objectId or quote:
                if len(candidates) != 1:
                    action_issue(
                        "ambiguous_anchor" if candidates else "missing_anchor",
                        "Выберите объект явно." if candidates else "Объект или текст не найден на слайде.",
                        candidates=[{key: obj[key] for key in ("id", "text", "bounds")} for obj in candidates[:20]],
                    )
                    continue
            obj = candidates[0] if candidates else None
            area = action.area.model_dump() if action.area is not None else obj["bounds"] if obj else None
            if not area or min(area["w"], area["h"]) < .005 or any(
                area[start] + area[size] > 1.000001 for start, size in (("x", "w"), ("y", "h"))
            ):
                action_issue("invalid_area", "Укажите видимую область в пределах слайда.")
                continue
            for other in rule["hotspots"]:
                if intersects(other, area) and other["target"] != action.target:
                    action_issue("overlapping_hotspots", "Области ведут на разные слайды и пересекаются.",
                                 warning=True, otherActionId=other["id"])
            for item in objects:
                if item["bounds"] and intersects(item["bounds"], area) and (
                    item["internalLinks"] or item["animationTrigger"]
                ):
                    action_issue("overlapping_authored_action", "Область перекрывает ссылку или триггер анимации PPTX.",
                                 warning=True, objectId=item["id"])
            rule["hotspots"].append({
                **area, "id": action.id, "linkId": action.id, "target": action.target,
                "label": action.label or action.text or "Открыть слайд", "visible": action.visible,
            })
            resolved.append({"actionId": action.id, "objectId": obj["id"] if obj else None, "area": area})
        rule["links"].append({"id": action.id, "target": action.target, "label": action.label})
        forward[action.source].add(action.target)
        reverse[action.target].add(action.source)

    for source, target in zip(plan.mainRoute, plan.mainRoute[1:]):
        if next_targets.get(source) != target:
            issue("main_route_mismatch", "Действие «Далее» не соответствует основному маршруту.", slide=source, target=target)
    visited = reachable([order[0]], forward)
    finishable = reachable(terminals, reverse)
    for slide in order:
        if slide not in visited:
            issue("unreachable", "Слайд доступен из содержания, но до него нет пути по действиям плана.", slide=slide)
        if slide in terminals and rules[slide]["links"]:
            issue("terminal_has_exit", "У финального слайда есть исходящий переход.", slide=slide)
        if slide in visited and slide not in terminals and slide not in next_targets:
            issue("missing_next", "У слайда без отметки о завершении нет действия «Далее».", slide=slide)
        if slide in visited and slide not in finishable:
            issue("no_path_to_terminal", "Из слайда нет пути к финалу по действиям плана.", slide=slide)

    settings = None
    if not any(item["severity"] == "error" for item in issues):
        try:
            raw_settings = {
                **saved, "order": order, "mediaSlides": media_slides,
                "navigation": {"enabled": True, "mode": "graph", "schemaVersion": 2, "slides": rules},
            }
            if plan.layers is not None:
                raw_settings["layers"] = [layer.model_dump() for layer in plan.layers]
            settings = validate_settings(raw_settings, project)
        except ValueError as error:
            issue("invalid_navigation", str(error))
    return {
        "valid": settings is not None, "issues": issues, "settings": settings,
        "resolvedHotspots": resolved, "reachable": [slide for slide in order if slide in visited],
        "contents": order,
    }
