"""Block Studio data contracts. No GPU or geometry packages in the app process."""
import hashlib
import json
import math
import os
import re
import subprocess
import time
import uuid
from pathlib import Path
import numpy as np
from PIL import Image
from spatial_core import paint_mask
from ai3d_core import BASE, RUNTIME, runtime_python, launch_job, read_json

ROOT = BASE / 'exports' / 'block_studio'
LIMIT = 20000
VERSION = 1


def atomic_json(path, data):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    temp = path.with_name(path.name + '.' + uuid.uuid4().hex + '.tmp')
    try:
        temp.write_text(json.dumps(data, allow_nan=False, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
        os.replace(temp, path)
    finally:
        if temp.exists(): temp.unlink()
    return path


def selected_input(image, strokes):
    mask = paint_mask(strokes, image.size)
    rgba = np.asarray(image.convert('RGBA')).copy()
    rgba[:, :, 3] = np.minimum(rgba[:, :, 3], np.asarray(mask))
    out = Image.fromarray(rgba)
    box = out.getchannel('A').getbbox()
    if box is None: raise ValueError('Paint a nontransparent selection first.')
    return out.crop(box), mask, out


def masked_palette(image, strokes, count=8):
    if type(count) is not int or not 4 <= count <= 16: raise ValueError('Choose 4 to 16 palette colors.')
    _, _, selected = selected_input(image, strokes)
    data = np.asarray(selected)
    pixels = data[:, :, :3][data[:, :, 3] > 0]
    quantized = Image.fromarray(pixels.reshape(1, -1, 3)).quantize(colors=count, method=Image.Quantize.MEDIANCUT)
    table = quantized.getpalette()
    bins = [(n, tuple(table[i*3:i*3+3])) for n, i in quantized.getcolors()]
    bins.sort(key=lambda p: (-p[0], p[1]))
    return [dict(id=f'C{i+1:02}', rgb=list(rgb), hex='#'+''.join(f'{c:02X}' for c in rgb), percentage=n/len(pixels)*100) for i, (n, rgb) in enumerate(bins)]


def new_project(item, image, strokes, count=8):
    cropped, mask, _ = selected_input(image, strokes)
    palette = masked_palette(image, strokes, count)
    identifier = uuid.uuid4().hex
    folder = ROOT / identifier
    folder.mkdir(parents=True)
    cropped.save(folder/'input.png')
    mask.save(folder/'mask.png')
    atomic_json(folder/'mask.json', dict(strokes=strokes, size=list(image.size), source=item))
    project = dict(format='StageAtlasBlockStudio', version=VERSION, id=identifier, source=item,
                   mask_ref=str(folder/'mask.png'), mesh_ref=None, palette=palette, grid_spacing=.1,
                   blocks=[], generated_ref=None, settings=dict(resolution=24, depth_scale=1., max_blocks=12000, fill='Enclosed volume'),
                   editor=dict(camera=None, selected=[], mode='Block'), created=time.time())
    save_project(project)
    return project


def validate_project(p):
    if not isinstance(p, dict) or p.get('format') != 'StageAtlasBlockStudio' or p.get('version') != VERSION:
        raise ValueError('Unsupported Block Studio project format or version.')
    if not re.fullmatch('[0-9a-f]{32}', p.get('id', '')): raise ValueError('Invalid project ID.')
    if not isinstance(p.get('source'), dict) or not isinstance(p['source'].get('path'), str) or not p['source']['path']: raise ValueError('Missing source image reference.')
    if not isinstance(p.get('mask_ref'),str) or not p['mask_ref']: raise ValueError('Missing mask reference.')
    palette = p.get('palette', [])
    if not isinstance(palette, list) or not 1 <= len(palette) <= 16: raise ValueError('Invalid palette.')
    ids = set()
    for c in palette:
        if not re.fullmatch('C[0-9]{2}', c.get('id','')) or c['id'] in ids: raise ValueError('Invalid or duplicate palette ID.')
        ids.add(c['id'])
        if len(c.get('rgb',[])) != 3 or any(type(v) is not int or not 0 <= v <= 255 for v in c['rgb']): raise ValueError('Invalid palette RGB.')
        if c.get('hex')!='#'+''.join(f'{x:02X}' for x in c['rgb']): raise ValueError('Palette HEX does not match RGB.')
        if not isinstance(c.get('percentage'), (float,int)) or not math.isfinite(c['percentage']) or not 0 <= c['percentage'] <= 100: raise ValueError('Invalid palette percentage.')
    if abs(sum(c['percentage'] for c in palette)-100) > .1: raise ValueError('Palette percentages must sum to 100%.')
    if not isinstance(p.get('grid_spacing'), (float,int)) or not math.isfinite(p['grid_spacing']) or not .001 <= p['grid_spacing'] <= 10: raise ValueError('Invalid grid spacing.')
    blocks = p.get('blocks')
    if not isinstance(blocks,list) or len(blocks) > LIMIT: raise ValueError('The project exceeds the 20,000 block safety limit.')
    coords = set()
    for b in blocks:
        if not isinstance(b,list) or len(b)!=4 or any(type(v) is not int or abs(v)>4096 for v in b[:3]) or b[3] not in ids: raise ValueError('Invalid grid coordinate or color ID.')
        key=tuple(b[:3])
        if key in coords: raise ValueError('Duplicate occupied grid coordinate.')
        coords.add(key)
    settings=p.get('settings',{})
    if type(settings.get('resolution')) is not int or not 12<=settings['resolution']<=64: raise ValueError('Invalid voxel resolution.')
    if not isinstance(settings.get('depth_scale'),(int,float)) or not math.isfinite(settings['depth_scale']) or not .25<=settings['depth_scale']<=3: raise ValueError('Invalid depth scale.')
    if type(settings.get('max_blocks')) is not int or not 100<=settings['max_blocks']<=LIMIT or len(blocks)>settings['max_blocks']: raise ValueError('Invalid maximum block count.')
    if settings.get('fill') not in ('Enclosed volume','Surface only'): raise ValueError('Invalid fill policy.')
    for field in ('mask_ref','mesh_ref','generated_ref'):
        if p.get(field) is not None and not isinstance(p[field],str): raise ValueError('Invalid asset reference: '+field)
    editor=p.get('editor')
    if not isinstance(editor,dict) or editor.get('mode') not in ('Block','Row · X','Column · Z','Depth · Y'): raise ValueError('Invalid editor mode.')
    cam=editor.get('camera')
    if cam is not None:
        if not isinstance(cam,dict) or any(not isinstance(cam.get(k),(int,float)) or not math.isfinite(cam[k]) for k in ('yaw','pitch','distance')): raise ValueError('Invalid camera.')
        if not .05<=cam['distance']<=10000 or abs(cam['pitch'])>1.56: raise ValueError('Invalid camera range.')
        if len(cam.get('target',[]))!=3 or any(not isinstance(x,(int,float)) or not math.isfinite(x) or abs(x)>10000 for x in cam['target']): raise ValueError('Invalid camera target.')
    selected=editor.get('selected',[])
    if not isinstance(selected,list) or len(selected)>LIMIT or any(not isinstance(x,str) or len(x)>40 for x in selected): raise ValueError('Invalid editor selection.')
    if len(set(selected))!=len(selected): raise ValueError('Duplicate editor selection.')
    for field in ('mesh_ref','generated_ref'):
        if p.get(field) and Path(p[field]).suffix.lower()!='.json': raise ValueError('Expected a JSON asset reference: '+field)
    if p.get('generated_ref') and Path(p['generated_ref']).is_file() and Path(p['generated_ref']).stat().st_size>12_000_000:
        raise ValueError('Generated block asset exceeds 12 MB.')
    for kind in ('ai','voxel'):
        job=p.get(kind+'_job')
        if job is not None and (not isinstance(job,str) or not Path(job).resolve().is_relative_to((ROOT/p['id']).resolve())):
            raise ValueError('Worker job reference is outside this project folder.')
    if 'blender' in p:
        cfg=p['blender']
        if not isinstance(cfg,dict) or type(cfg.get('override')) is not bool: raise ValueError('Invalid Blender size settings.')
        if not isinstance(cfg.get('size'),(float,int)) or not math.isfinite(cfg['size']) or not .001<=cfg['size']<=100000: raise ValueError('Invalid Blender size.')
        if not isinstance(cfg.get('placement'),list) or len(cfg['placement'])!=3 or any(not isinstance(v,(float,int)) or not math.isfinite(v) or abs(v)>1000 for v in cfg['placement']): raise ValueError('Invalid Blender placement.')
    try: json.dumps(p,allow_nan=False)
    except (ValueError,TypeError) as exc: raise ValueError('Project contains nonfinite or unsupported data.') from exc
    return p


def save_project(p):
    validate_project(p)
    return atomic_json(ROOT/p['id']/'project.json', p)


def load_project(raw):
    if len(raw)>12_000_000: raise ValueError('Project JSON exceeds 12 MB.')
    p=validate_project(json.loads(raw))
    # Asset references are data only: never execute programs from uploaded projects.
    return p


def missing_assets(p):
    refs=[('Source image',p['source']['path'])]+[(k,p.get(k)) for k in ('mask_ref','mesh_ref','generated_ref')]
    return [f'{label} is missing: {path}' for label,path in refs if path and not Path(path).is_file()]


def start_inference(p):
    folder=ROOT/p['id']; input_path=folder/'input.png'
    if not input_path.is_file(): raise ValueError('Cropped input.png is missing. Paint the source and create a new project.')
    job=folder/'ai'/uuid.uuid4().hex
    job.mkdir(parents=True)
    atomic_json(job/'request.json',dict(source=p['source'],input=str(input_path.resolve()),resolution=96,remove_background=False,method='TripoSR'))
    atomic_json(job/'status.json',dict(stage='starting',message='Starting isolated TripoSR process',updated=time.time()))
    try: launch_job(job)
    except Exception as exc:
        atomic_json(job/'status.json',dict(stage='failed',message=str(exc),updated=time.time())); raise
    return str(job)


def start_voxelization(p):
    validate_project(p)
    if not p.get('mesh_ref') or not Path(p['mesh_ref']).is_file(): raise ValueError('Generate or restore the cached AI mesh first.')
    job=ROOT/p['id']/'voxel'/uuid.uuid4().hex;job.mkdir(parents=True)
    atomic_json(job/'request.json',dict(mesh=p['mesh_ref'],palette=p['palette'],**p['settings']))
    atomic_json(job/'status.json',dict(stage='starting',message='Starting bounded voxelization',updated=time.time()))
    kwargs=dict(cwd=str(BASE),stdin=subprocess.DEVNULL)
    if os.name=='nt': kwargs['creationflags']=subprocess.CREATE_NO_WINDOW
    with (job/'worker.log').open('ab') as log:
        child=subprocess.Popen([str(runtime_python()),str(BASE/'block_studio_voxel.py'),'--job',str(job)],stdout=log,stderr=subprocess.STDOUT,**kwargs)
    atomic_json(job/'process.json',dict(pid=child.pid,started=time.time()))
    return str(job)


def job_status(job):
    """Detect a worker that exited without writing its failure status; never kill it."""
    path=Path(job)
    status=read_json(path/'status.json',{})
    if status.get('stage') in ('complete','failed'): return status
    process=read_json(path/'process.json',{})
    if not process.get('pid') or time.time()-process.get('started',time.time())<15: return status
    alive=True
    try:
        if os.name=='nt':
            import ctypes
            from ctypes import wintypes
            kernel=ctypes.WinDLL('kernel32',use_last_error=True)
            kernel.OpenProcess.restype=wintypes.HANDLE
            handle=kernel.OpenProcess(0x1000,False,int(process['pid']))
            if handle:
                code=wintypes.DWORD()
                kernel.GetExitCodeProcess.argtypes=[wintypes.HANDLE,ctypes.POINTER(wintypes.DWORD)]
                kernel.CloseHandle.argtypes=[wintypes.HANDLE]
                if kernel.GetExitCodeProcess(handle,ctypes.byref(code)): alive=code.value==259
                kernel.CloseHandle(handle)
            elif ctypes.get_last_error()==87: alive=False
        else:
            os.kill(int(process['pid']),0)
    except ProcessLookupError: alive=False
    except (PermissionError,OSError): pass
    if not alive:
        status=dict(stage='failed',message='The isolated worker exited before completing. Inspect worker.log, then retry. The existing mesh and edits are preserved.',updated=time.time())
        atomic_json(path/'status.json',status)
    return status


def blender_code(p, size=3., placement=(0.,0.,0.)):
    validate_project(p)
    if not p['blocks']: raise ValueError('The model is empty.')
    if not math.isfinite(size) or not .001<=size<=100000 or not all(math.isfinite(v) and abs(v)<=1000 for v in placement): raise ValueError('Invalid Blender size or placement.')
    cfg=dict(project=p, size=size, placement=placement)
    payload=dict(config=cfg,script=(BASE/'block_studio_blender.py').read_text(encoding='utf-8'))
    path=ROOT/p['id']/'transfers'/(uuid.uuid4().hex+'.json');atomic_json(path,payload)
    digest=hashlib.sha256(path.read_bytes()).hexdigest()
    code=('import json,hashlib\nfrom pathlib import Path\n_p=Path('+repr(str(path.resolve()))+')\n_b=_p.read_bytes()\n'
          +'if hashlib.sha256(_b).hexdigest()!='+repr(digest)+': raise RuntimeError("Transfer snapshot changed. Retry sending.")\n'
          +'_r=json.loads(_b)\nconfig=_r["config"]\nexec(compile(_r["script"],"BlockStudioImport","exec"),globals())\n')
    if len(code.encode())>3000: raise ValueError('Transfer path is too long.')
    return code
