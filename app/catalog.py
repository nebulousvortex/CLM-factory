"""Metadata for authoring from the same object tree used for slide playback."""

from collections import Counter
import math


def frame(bounds, width, height):
    """Clip an axis-aligned box to the slide, using its width and height as units."""
    xs, ys = zip(*bounds)
    left, top = max(0, min(xs)), max(0, min(ys))
    right, bottom = min(width, max(xs)), min(height, max(ys))
    if right <= left or bottom <= top:
        return None
    return {
        "x": round(left / width, 6), "y": round(top / height, 6),
        "w": round((right - left) / width, 6), "h": round((bottom - top) / height, 6),
    }


def object_catalog(root, metadata, timeline, width, height):
    animations = timeline["animations"]
    targets = Counter(event["target"] for event in animations)
    triggers = {event["trigger"] for event in animations if event.get("trigger")}
    objects = []

    def visit(node, parent_id, transform):
        if node in metadata:
            info, angle, flip_x, flip_y, original_height = metadata[node]
            identifier = node.get("data-shape-id")
            x, y, w, h = (float(node.get("data-" + axis)) for axis in ("x", "y", "w", "h"))
            cx, cy = w / 2, original_height / 2
            cosine, sine = math.cos(angle), math.sin(angle)
            parent_transform = transform

            def transform(px, py):
                dx, dy = flip_x * (px - cx), flip_y * (py - cy)
                return parent_transform(x + cx + cosine * dx - sine * dy, y + cy + sine * dx + cosine * dy)

            paragraphs, actions = object_content(node)
            points = [transform(px, py) for px, py in ((0, 0), (w, 0), (w, h), (0, h))]
            objects.append({
                **info, "id": identifier, "parentId": parent_id,
                "bounds": frame(points, width, height),
                "text": "\n".join(paragraphs), "internalLinks": actions,
                "animationCount": targets[identifier], "animationTrigger": identifier in triggers,
            })
            parent_id = identifier
        for child in node:
            visit(child, parent_id, transform)

    visit(root, None, lambda x, y: (x, y))
    return objects


def object_content(node):
    paragraphs, actions = [], []

    def visit(element):
        for child in element:
            if child.get("data-shape-id") is not None:
                continue
            if child.tag in ("p", "text"):
                pieces = ["\n" if part.tag == "br" else part.text or "" for part in child.iter()]
                if text := "".join(pieces).strip():
                    paragraphs.append(text)
            if source := child.get("data-slide-source"):
                actions.append({"sourcePart": source, "text": "".join(child.itertext())})
            visit(child)

    visit(node)
    return paragraphs, actions
