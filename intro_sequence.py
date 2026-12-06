"""Build the lightweight, data-backed assets used by the opening installation."""

from __future__ import annotations

import json
from collections import Counter
from pathlib import Path

import numpy as np
from PIL import Image, ImageOps

from core import BASE, image_path


INTRO_VERSION = 6
INTRO_ROOT = BASE / "static" / "intro"
THUMB_ROOT = INTRO_ROOT / "thumbs"
MANIFEST_PATH = INTRO_ROOT / "manifest.json"

SEMANTIC_GROUPS = (
    ("Elaborate Costume", "a Chinese opera costume with an ornate headdress"),
    ("Ornate Headdress", "a close-up of a Chinese opera performer with elaborate makeup"),
    ("Group Performance", "a group of performers on stage"),
    ("Red Lighting", "a stage with red lighting"),
    ("Blue Lighting", "a stage with blue lighting"),
    ("Elaborate Stage Set", "an elaborate theatrical stage set"),
)


def _safe_thumbnail(row: dict, destination: Path) -> None:
    if destination.is_file():
        return
    with Image.open(image_path(row, {})) as original:
        image = ImageOps.exif_transpose(original).convert("RGB")
        image.thumbnail((176, 176), Image.Resampling.LANCZOS)
        destination.parent.mkdir(parents=True, exist_ok=True)
        image.save(destination, "WEBP", quality=58, method=4)


def _palette(records: list[dict], colors: int = 10) -> list[dict]:
    samples: list[np.ndarray] = []
    for row in records:
        try:
            with Image.open(image_path(row, {})) as original:
                image = ImageOps.exif_transpose(original).convert("RGB")
                image.thumbnail((88, 88), Image.Resampling.BILINEAR)
                samples.append(np.asarray(image).reshape(-1, 3))
        except OSError:
            continue
    if not samples:
        return [{"hex": "#d9d9d9", "weight": 1.0}]
    pixels = np.concatenate(samples, axis=0)
    strip = Image.fromarray(pixels.reshape(-1, 1, 3).astype(np.uint8), "RGB")
    quantized = strip.quantize(colors=colors, method=Image.Quantize.MEDIANCUT)
    counts = Counter(quantized.getdata())
    palette = quantized.getpalette() or []
    total = max(1, sum(counts.values()))
    result = []
    for index, count in counts.most_common(colors):
        rgb = palette[index * 3:index * 3 + 3]
        if len(rgb) != 3:
            continue
        result.append({
            "hex": "#" + "".join(f"{value:02x}" for value in rgb),
            "weight": round(count / total, 5),
        })
    return result


def _particle_map(row: dict) -> dict | None:
    """Return a compact, spatially ordered RGB sample of one source image."""
    try:
        with Image.open(image_path(row, {})) as original:
            image = ImageOps.exif_transpose(original).convert("RGB")
            image.thumbnail((48, 56), Image.Resampling.LANCZOS)
            width, height = image.size
            if width < 2 or height < 2:
                return None
            return {
                "source_id": row["id"],
                "width": width,
                "height": height,
                "rgb": image.tobytes().hex(),
            }
    except (OSError, KeyError):
        return None


def _representative_record(records: list[dict], label: str) -> dict | None:
    """Choose a visibly chromatic source while keeping semantic ranking bounded."""
    best: tuple[float, dict] | None = None
    for row in records:
        try:
            with Image.open(image_path(row, {})) as original:
                image = ImageOps.exif_transpose(original).convert("RGB")
                image.thumbnail((64, 64), Image.Resampling.BILINEAR)
                pixels = np.asarray(image, dtype=np.float32) / 255.0
        except OSError:
            continue
        red, green, blue = (pixels[..., channel].mean() for channel in range(3))
        chroma = np.ptp(pixels, axis=2).mean()
        if label == "Red Lighting":
            score = float(red - (green + blue) * 0.5 + chroma * 0.45)
        elif label == "Blue Lighting":
            score = float(blue - (red + green) * 0.5 + chroma * 0.45)
        else:
            score = float(chroma)
        if best is None or score > best[0]:
            best = (score, row)
    return best[1] if best else (records[0] if records else None)


def _semantic_records(frame, presets: dict, query: str, count: int = 7) -> list[dict]:
    scores = presets.get(query, {})
    ranked = frame.copy()
    ranked["_intro_score"] = ranked["id"].map(scores).fillna(-1.0)
    return ranked.nlargest(count, "_intro_score").drop(columns=["_intro_score"]).to_dict("records")


def ensure_intro_assets(frame, presets: dict) -> dict:
    """Create bounded thumbnails once and return a browser-ready manifest."""
    try:
        existing = json.loads(MANIFEST_PATH.read_text(encoding="utf-8"))
        if existing.get("version") == INTRO_VERSION and len(existing.get("images", ())) == len(frame):
            return existing
    except (OSError, ValueError, TypeError):
        pass

    INTRO_ROOT.mkdir(parents=True, exist_ok=True)
    THUMB_ROOT.mkdir(parents=True, exist_ok=True)
    records = frame.to_dict("records")
    images = []
    for row in records:
        destination = THUMB_ROOT / f"{row['id']}.webp"
        try:
            _safe_thumbnail(row, destination)
        except OSError:
            continue
        images.append({
            "id": row["id"],
            "dataset": row["group"],
            "src": f"/app/static/intro/thumbs/{row['id']}.webp",
            "width": int(row.get("width") or 1),
            "height": int(row.get("height") or 1),
            "x": round(float(row.get("clip_x") or 0.0), 6),
            "y": round(float(row.get("clip_y") or 0.0), 6),
        })

    semantic = []
    for label, query in SEMANTIC_GROUPS:
        chosen = _semantic_records(frame, presets, query)
        representative = _representative_record(chosen, label)
        ordered = ([representative] if representative else []) + [row for row in chosen if representative is None or row["id"] != representative["id"]]
        semantic.append({
            "label": label,
            "query": query,
            "images": [f"/app/static/intro/thumbs/{row['id']}.webp" for row in ordered],
            "palette": _palette(chosen),
            "particle_map": _particle_map(representative) if representative else None,
        })

    manifest = {
        "version": INTRO_VERSION,
        "counts": {
            "Chinese Opera": int((frame["group"] == "Chinese Opera").sum()),
            "Theater": int((frame["group"] == "Theater").sum()),
        },
        "images": images,
        "semantic": semantic,
    }
    temporary = MANIFEST_PATH.with_suffix(".tmp")
    temporary.write_text(json.dumps(manifest, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    temporary.replace(MANIFEST_PATH)
    return manifest
