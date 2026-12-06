"""Local, deterministic color and painted-mask geometry. No model downloads."""
import base64
import hashlib
import io
import math
import numpy as np
from PIL import Image, ImageDraw, ImageOps


def read_image(path, limit=1024):
    with Image.open(path) as im:
        result = ImageOps.exif_transpose(im).convert('RGBA')
    result.thumbnail((limit, limit))
    return result


def image_url(image):
    buf = io.BytesIO()
    image.save(buf, format='PNG')
    return 'data:image/png;base64,' + base64.b64encode(buf.getvalue()).decode('ascii')


def extract_palette(path, count=6):
    im = read_image(path, 256)
    pixels = np.asarray(im)
    visible = pixels[:, :, 3] >= 128
    if not visible.any():
        raise ValueError('The image is fully transparent.')
    colors = pixels[:, :, :3][visible]
    # Quantization on visible pixels only; no transparency blended against black.
    strip = Image.fromarray(colors.reshape(1, -1, 3)).quantize(colors=count, method=Image.Quantize.MEDIANCUT)
    palette = strip.getpalette()
    bins = sorted(strip.getcolors(), reverse=True)
    return [dict(rgb=palette[index*3:index*3+3], fraction=n/len(colors)) for n, index in bins]


def make_blocks(items, colors=6, per_image=24, size=0.45, spacing=0.15):
    if not items or len(items)*per_image > 600:
        raise ValueError('Select images first; use at most 600 blocks in one composition.')
    blocks, palettes = [], []
    for group, item in enumerate(items):
        palette = extract_palette(item['path'], colors)
        palettes.append(dict(source=item, colors=palette))
        exact = np.array([p['fraction']*per_image for p in palette])
        counts = np.floor(exact).astype(int)
        for i in np.argsort(-(exact-counts))[:per_image-int(counts.sum())]:
            counts[i] += 1
        column_count = math.ceil(math.sqrt(per_image))
        index = 0
        for color, number in zip(palette, counts):
            for _ in range(int(number)):
                identifier = hashlib.sha256((str(item['path'])+'|'+str(index)).encode()).hexdigest()[:20]
                blocks.append(dict(id=identifier, source_id=str(item['id']), source_path=str(item['path']),
                    rgb=color['rgb'], fraction=color['fraction'], size=float(size),
                    x=float((index%column_count)*(size+spacing)+group*(column_count*(size+spacing)+1)),
                    y=float((index//column_count)*(size+spacing)), z=float(size/2), rx=0., ry=0., rz=0.))
                index += 1
    return blocks, palettes


def paint_mask(strokes, size):
    w, h = size
    mask = Image.new('L', size, 0)
    draw = ImageDraw.Draw(mask)
    if len(strokes) > 1000:
        raise ValueError('Too many strokes. Clear the canvas or use fewer strokes.')
    total = 0
    for stroke in strokes:
        points = stroke.get('points', [])
        total += len(points)
        if total > 150000:
            raise ValueError('Too many brush points.')
        width = float(stroke['width'])
        if not math.isfinite(width) or not 0.001 <= width <= 0.5:
            raise ValueError('Invalid brush width.')
        radius = max(0.5, width*w/2)
        value = 0 if stroke.get('erase') else 255
        xy = []
        for p in points:
            if len(p) != 2 or not all(math.isfinite(v) and 0 <= v <= 1 for v in p):
                raise ValueError('Brush points must lie inside the image.')
            xy.append((p[0]*(w-1), p[1]*(h-1)))
        if len(xy) > 1:
            draw.line(xy, fill=value, width=max(1, round(radius*2)), joint='curve')
        for x,y in xy:
            draw.ellipse((x-radius,y-radius,x+radius,y+radius), fill=value)
    return mask


def extrude_mask(mask, height=3., thickness=0.3, resolution=96):
    """Closed quad mesh. Local corner fans split diagonal-only pixel contacts.
    Holes and disconnected islands remain; coordinates are X,Y image plane and Z depth.
    """
    if not (0 < height <= 100 and 0 < thickness <= 20 and 32 <= resolution <= 192):
        raise ValueError('Invalid mesh size or resolution.')
    small = mask.copy()
    small.thumbnail((resolution,resolution), Image.Resampling.BOX)
    filled = np.asarray(small) >= 128
    if not filled.any():
        raise ValueError('Paint a larger filled region before generating the model.')
    h, w = filled.shape
    # Use square cells in image space, preserving the image aspect ratio.
    step_y = height/h
    step_x = height*(mask.width/mask.height)/w
    verts, uvs, faces, kinds, vertex_map = [], [], [], [], {}
    def occupied(x,y):
        return 0 <= x < w and 0 <= y < h and bool(filled[y,x])
    def corner(x,y,cx,cy,layer):
        adjacent={(a,b) for a,b in ((x-1,y-1),(x,y-1),(x-1,y),(x,y)) if occupied(a,b)}
        fan={(cx,cy)}; todo=[(cx,cy)]
        while todo:
            a,b=todo.pop()
            for q in ((a-1,b),(a+1,b),(a,b-1),(a,b+1)):
                if q in adjacent and q not in fan:
                    fan.add(q); todo.append(q)
        key=(x,y,layer,min(fan))
        if key not in vertex_map:
            vertex_map[key]=len(verts)
            verts.append([(x-w/2)*step_x, (h-y)*step_y, (layer-0.5)*thickness])
            uvs.append([x/w, 1-y/h])
        return vertex_map[key]
    for y,x in zip(*np.nonzero(filled)):
        # A,B,C,D counterclockwise in Blender image plane.
        points=((int(x),int(y+1)),(int(x+1),int(y+1)),(int(x+1),int(y)),(int(x),int(y)))
        low=[corner(a,b,int(x),int(y),0) for a,b in points]
        high=[corner(a,b,int(x),int(y),1) for a,b in points]
        faces.extend([low[::-1], high]); kinds.extend([0,0])
        for j,(nx,ny) in enumerate(((x,y+1),(x+1,y),(x,y-1),(x-1,y))):
            if not occupied(nx,ny):
                k=(j+1)%4
                faces.append([low[j],low[k],high[k],high[j]]); kinds.append(1)
    return dict(vertices=verts, faces=faces, uvs=uvs, materials=kinds,
                cells=int(filled.sum()), resolution=[w,h])


def validate_blocks(blocks):
    if not blocks or len(blocks)>600:
        raise ValueError('Use between 1 and 600 blocks.')
    ids=set()
    for b in blocks:
        if b['id'] in ids:
            raise ValueError('Duplicate block ID.')
        ids.add(b['id'])
        for field in ('x','y','z','size','rx','ry','rz'):
            if not isinstance(b[field],(int,float)) or not math.isfinite(b[field]) or abs(b[field])>10000:
                raise ValueError('Invalid block transform.')
        if b['size']<=0 or b['size']>100:
            raise ValueError('Block size must be positive and at most 100.')
        if len(b['rgb'])!=3 or not all(isinstance(v,int) and 0<=v<=255 for v in b['rgb']):
            raise ValueError('Invalid block color.')
    return blocks
