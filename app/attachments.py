"""Original project attachments and the layers that place them on a slide."""

import html
from pathlib import Path
import re
import tempfile
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

from .media import MediaStore


SOURCE_LIMIT = 150_000_000
FORMATS = (".png", ".gif", ".mp4")
ASSET_ID_PATTERN = r"[a-f0-9]{64}"
MEDIA_SLIDE_ID_PATTERN = r"media-[a-z0-9][a-z0-9-]{0,62}"
SLIDE_ID_PATTERN = rf"^(?:s\d{{3}}|{MEDIA_SLIDE_ID_PATTERN})$"
ARCHIVE_ENTRY = re.compile(rf"attachments/{ASSET_ID_PATTERN}\.(?:png|gif|mp4)")


class MediaLayer(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    id: str = Field(min_length=1, max_length=80)
    slideId: str = Field(pattern=SLIDE_ID_PATTERN)
    assetId: str = Field(pattern=rf"^{ASSET_ID_PATTERN}$")
    x: float = Field(ge=0, le=1)
    y: float = Field(ge=0, le=1)
    w: float = Field(gt=0, le=1)
    h: float = Field(gt=0, le=1)
    fit: Literal["contain", "cover"] = "contain"
    label: str = Field(default="", max_length=150)

    @model_validator(mode="after")
    def fits_slide(self):
        if self.x + self.w > 1.000001 or self.y + self.h > 1.000001:
            raise ValueError("Медиаслой выходит за пределы слайда.")
        return self


LayerList = Annotated[list[MediaLayer], Field(max_length=500)]


class MediaSlide(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, str_strip_whitespace=True)

    id: str = Field(pattern=rf"^{MEDIA_SLIDE_ID_PATTERN}$")
    assetId: str = Field(pattern=rf"^{ASSET_ID_PATTERN}$")
    title: str = Field(min_length=1, max_length=150)
    fit: Literal["contain", "cover"] = "contain"


MediaSlideList = Annotated[list[MediaSlide], Field(max_length=500)]


def original_entry(asset_id, name):
    if (not isinstance(name, str) or not name.strip() or len(name) > 200
            or re.search(r'[<>:"/\\|?*\x00-\x1f]', name)):
        raise ValueError("Некорректное имя вложения.")
    entry = f"attachments/{asset_id}{Path(name).suffix.lower()}"
    if not ARCHIVE_ENTRY.fullmatch(entry):
        raise ValueError("Поддерживаются вложения PNG, GIF и MP4.")
    return entry


def validate_media_slides(raw, project):
    if not isinstance(raw, list) or len(raw) > 500:
        raise ValueError("Некорректный список медиаслайдов.")
    slides = [MediaSlide.model_validate(slide) for slide in raw]
    if len({slide.id for slide in slides}) != len(slides):
        raise ValueError("Идентификаторы медиаслайдов должны быть уникальными.")
    assets = project.get("attachments", {})
    if any(slide.assetId not in assets for slide in slides):
        raise ValueError("Медиаслайд ссылается на отсутствующее вложение.")
    return [slide.model_dump() for slide in slides]


def project_slides(project, media_slides):
    slides = project["slides"]
    attachments = project.get("attachments", {})
    return slides + [
        {
            "id": slide["id"], "number": len(slides) + index, "title": slide["title"],
            "source": None, "text": "", "issues": [], "mediaAssetId": slide["assetId"], "mediaFit": slide["fit"],
            "mediaPreview": attachments[slide["assetId"]].get("poster") or attachments[slide["assetId"]].get("file"),
        }
        for index, slide in enumerate(media_slides, 1)
    ]


def media_slide_layer(slide):
    return {"id": slide["id"], "assetId": slide["mediaAssetId"], "fit": slide["mediaFit"],
            "label": slide["title"], "x": 0, "y": 0, "w": 1, "h": 1}


def media_slide_object(slide):
    return {"id": slide["id"], "kind": "media", "name": slide["title"], "text": "",
            "bounds": {"x": 0, "y": 0, "w": 1, "h": 1}, "parentId": None,
            "internalLinks": [], "animationCount": 0, "animationTrigger": False, "assetId": slide["mediaAssetId"]}


def validate_layers(raw, project, slides):
    if not isinstance(raw, list) or len(raw) > 500:
        raise ValueError("Некорректный список медиаслоёв.")
    assets = project.get("attachments", {})
    layers = [MediaLayer.model_validate(layer) for layer in raw]
    if len({layer.id for layer in layers}) != len(layers):
        raise ValueError("Идентификаторы медиаслоёв должны быть уникальными.")
    for layer in layers:
        if layer.assetId not in assets or layer.slideId not in slides:
            raise ValueError("Медиаслой ссылается на отсутствующее вложение или слайд.")
    return [layer.model_dump() for layer in layers]


def prepare_attachment(directory, asset_id, name):
    entry = original_entry(asset_id, name)
    source = directory / entry
    with tempfile.TemporaryDirectory(prefix="attachment-render-", dir=directory) as temporary:
        staging = Path(temporary)
        store = MediaStore(staging, None)
        record = store.add_bytes(source.name, source.read_bytes(), attachment=True)
        folder = directory / "assets" / "attachments" / asset_id
        folder.mkdir(parents=True, exist_ok=True)
        asset = {"id": asset_id, "name": name, "bytes": source.stat().st_size, "kind": record["kind"]}
        for key in ("file", "poster"):
            if resource := record.get(key):
                asset[key] = f"attachments/{asset_id}/{Path(resource).name}"
                (staging / "assets" / resource).replace(directory / "assets" / asset[key])
    return asset


def layer_markup(layers, attachments, asset_base, resources, width, height):
    elements = []
    for layer in layers:
        asset = attachments[layer["assetId"]]
        filename = asset["file"]
        resources.add(filename)
        label = html.escape(layer["label"] or asset["name"], quote=True)
        identifier = html.escape(layer["id"], quote=True)
        rect = ";".join(f"{key}:{layer[field] * 100:.9g}%" for key, field in (
            ("left", "x"), ("top", "y"), ("width", "w"), ("height", "h"),
        ))
        wrapper = f'<div class="clm-attachment" data-layer-id="{identifier}" style="{rect}">'
        url = html.escape(asset_base + filename, quote=True)
        fit = layer["fit"]
        if asset["kind"] == "video":
            poster = asset.get("poster")
            if poster:
                resources.add(poster)
            poster_attr = f' data-poster="{html.escape(asset_base + poster, quote=True)}"' if poster else ""
            loop = int(asset["name"].lower().endswith(".gif"))
            size = f"width:{layer['w'] * width}px;height:{layer['h'] * height}px"
            child = (f'<canvas data-video="{url}"{poster_attr} data-loop="{loop}" data-fit="{fit}"'
                     f' aria-label="{label}" role="img" style="{size}"></canvas>')
        else:
            child = f'<img src="{url}" alt="{label}" style="object-fit:{fit}">'
        elements.append(wrapper + child + "</div>")
    return "".join(elements)
