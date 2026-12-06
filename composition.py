"""Deterministic palette analysis and spatial cube placement."""
import math

import numpy as np
from PIL import Image


def analyze(image, count):
    image = image.convert('RGBA')
    # Stratified image-plane sampling preserves the aspect and never mixes in hidden RGB.
    width, height = image.size
    factor = min(1, 320 / max(width, height))
    sample = np.asarray(image.resize(
        (max(1, round(width * factor)), max(1, round(height * factor))), Image.Resampling.NEAREST))
    visible = sample[:, :, 3] != 0
    if not visible.any() and image.getbbox():
        # Preserve an isolated visible accent that falls between sample points.
        z, x = np.nonzero(np.asarray(image.getchannel('A')))
        sample = sample.copy()
        sy, sx = min(sample.shape[0]-1, z[0]*sample.shape[0]//height), min(sample.shape[1]-1, x[0]*sample.shape[1]//width)
        sample[sy, sx] = image.getpixel((int(x[0]), int(z[0])))
        visible[sy, sx] = True
    pixels = sample[visible, :3]
    if not len(pixels):
        return [], np.full(visible.shape, -1), (width, height)
    strip = Image.fromarray(pixels.reshape(len(pixels), 1, 3))
    quantized = strip.quantize(colors=count, method=Image.Quantize.MEDIANCUT)
    proposals = np.unique(np.asarray(quantized.getpalette(), dtype=np.uint8).reshape(-1, 3)[np.unique(np.asarray(quantized))], axis=0)
    rgb = pixels.astype(np.float32)
    weights = np.array([.30, .54, .16], dtype=np.float32)
    labels = np.argmin(((rgb[:, None] - proposals) ** 2 * weights).sum(axis=2), axis=1)
    totals = np.bincount(labels, minlength=len(proposals))
    palette = []
    for i in np.argsort(-totals, kind='stable'):
        if totals[i]:
            values = proposals[i].tolist()
            hex_color = '#%02X%02X%02X' % tuple(values)
            palette.append(dict(index=int(i), id='C-'+hex_color[1:], rgb=values, hex=hex_color,
                                fraction=float(totals[i] / len(pixels))))
    regions = np.full(visible.shape, -1, dtype=np.int16)
    regions[visible] = labels
    return palette, regions, (width, height)


def spatial_samples(xs, zs, count):
    """Split occupied pixels along their longest axis, preserving disconnected areas."""
    groups = [(np.arange(len(xs)), count)]
    while groups:
        indices, quota = groups.pop()
        x_values, z_values = xs[indices], zs[indices]
        if quota == 1:
            center = (x_values - x_values.mean()) ** 2 + (z_values - z_values.mean()) ** 2
            yield int(indices[np.argmin(center)])
        else:
            axis = x_values if np.ptp(x_values) >= np.ptp(z_values) else z_values
            indices = indices[np.argsort(axis, kind='stable')]
            left = quota // 2
            split = len(indices) * left // quota
            groups.extend(((indices[split:], quota-left), (indices[:split], left)))


CUBE_LIMIT = 400
CONTRASTS = (2, 4, 8, 12)


def compose(analysis, contrast, depth):
    palette, regions, (width, height) = analysis
    rows, cols = regions.shape
    scale = 4 / max(width, height)  # The longest image axis spans four stage meters.
    span_x, span_z = width * scale, height * scale
    ratio = float(np.clip(contrast, 2, 12))
    amounts = [math.log(max(.000001, color['fraction'])) for color in palette]
    spread = max(amounts, default=0) - min(amounts, default=0)
    boxes = []
    entries = []
    # Accent cubes are laid down first, so they keep the frontmost available depth.
    for color in reversed(palette):
        fraction = color['fraction']
        relative = (max(amounts) - math.log(max(fraction, .000001))) / spread if spread else .5
        size = .145 * ratio ** (relative ** .72 - .5)
        zs, xs = np.where(regions == color['index'])
        count = min(len(xs), 1 + math.ceil(365 * fraction))
        entries.append({**color, 'size': size, 'count': count})
        for index in spatial_samples(xs, zs, count):
            x = ((xs[index] + .5) / cols - .5) * span_x
            z = (.5 - (zs[index] + .5) / rows) * span_z
            y = depth * (.5 + .5 * math.sin(1.9*x + 2.2*z + 5*fraction))
            for bx, by, bz, bs, _ in sorted(boxes, key=lambda box: box[1]):
                limit = (size + bs) / 2 + .006
                if abs(x - bx) < limit and abs(z - bz) < limit and abs(y - by) < limit:
                    y = by + limit
            boxes.append([float(x), float(y), float(z), size, color['hex']])
    return dict(palette=list(reversed(entries)), cubes=boxes, span=[span_x, span_z], limit=CUBE_LIMIT)
