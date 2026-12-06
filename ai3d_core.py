"""Small helpers shared by the AI UI and local integration checks."""
import hashlib,json,os,subprocess,sys,time,uuid
from pathlib import Path
from PIL import Image,ImageOps
BASE=Path(__file__).resolve().parent
RUNTIME=BASE/'ai3d_runtime'
JOBS=BASE/'exports'/'ai3d_jobs'


def read_json(path,default=None):
    try:return json.loads(Path(path).read_text(encoding='utf-8'))
    except (OSError,ValueError):return default


def runtime_python():
    return RUNTIME/'.venv'/('Scripts/python.exe' if os.name=='nt' else 'bin/python')


def runtime_ready():
    required=[runtime_python(),RUNTIME/'ready.json',RUNTIME/'models/TripoSR/config.yaml',RUNTIME/'models/TripoSR/model.ckpt',RUNTIME/'models/dino/config.json']
    return all(p.is_file() for p in required)


def crop_image(path,box):
    with Image.open(path) as im:image=ImageOps.exif_transpose(im).convert('RGBA')
    x1,y1,x2,y2=box
    if not (0<=x1<x2<=100 and 0<=y1<y2<=100):raise ValueError('The crop must have positive width and height.')
    rect=(int(image.width*x1/100),int(image.height*y1/100),max(1,round(image.width*x2/100)),max(1,round(image.height*y2/100)))
    if rect[2]-rect[0]<8 or rect[3]-rect[1]<8:raise ValueError('Select a larger object region (at least 8 pixels per side).')
    image=image.crop(rect);image.thumbnail((1024,1024))
    return image


def make_job(item,box,resolution,remove_background,input_path=None):
    if resolution not in (96,128,192):raise ValueError('Unsupported reconstruction resolution.')
    image=crop_image(input_path or item['path'],box)
    job=JOBS/(time.strftime('%Y%m%d-%H%M%S')+'-'+uuid.uuid4().hex[:12]);job.mkdir(parents=True)
    image.save(job/'input.png')
    request=dict(source=item,input_source=str(input_path or item['path']),input=str((job/'input.png').resolve()),crop=list(box),resolution=int(resolution),remove_background=bool(remove_background),method='TripoSR')
    (job/'request.json').write_text(json.dumps(request,indent=2),encoding='utf-8')
    (job/'status.json').write_text(json.dumps(dict(stage='starting',message='Starting the AI worker',updated=time.time())),encoding='utf-8')
    return job


def launch_job(job):
    if not runtime_ready():raise RuntimeError('Run SETUP_AI.bat before generating AI models.')
    kwargs=dict(cwd=str(RUNTIME),stdin=subprocess.DEVNULL)
    if os.name=='nt':kwargs['creationflags']=subprocess.CREATE_NO_WINDOW
    else:kwargs['start_new_session']=True
    with (Path(job)/'worker.log').open('ab') as log:
        child=subprocess.Popen([str(runtime_python()),'-u',str(RUNTIME/'worker.py'),'--job',str(Path(job).resolve())],stdout=log,stderr=subprocess.STDOUT,**kwargs)
    (Path(job)/'process.json').write_text(json.dumps(dict(pid=child.pid,started=time.time())))
    return child.pid


def build_import_code(job,height=3.,x=0.,y=0.,z=0.,rz=0.):
    if not all(isinstance(v,(float,int)) and __import__('math').isfinite(v) for v in (height,x,y,z,rz)) or not 0<height<=100:
        raise ValueError('Invalid model transform.')
    job=Path(job).resolve();request=read_json(job/'request.json')
    if read_json(job/'status.json',{}).get('stage')!='complete' or not (job/'geometry.json').is_file():
        raise ValueError('Generate a complete AI model before importing it.')
    source=request['source'];identifier=hashlib.sha256(str(source['path']).encode()).hexdigest()[:20]
    cfg=dict(geometry_path=str(job/'geometry.json'),source_id=identifier,source_path=source['path'],job_path=str(job),height=height,x=x,y=y,z=z,rz=rz)
    payload=json.dumps(dict(config=cfg,script=(BASE/'ai3d_import_blender.py').read_text(encoding='utf-8')),allow_nan=False).encode()
    path=job/('import-'+uuid.uuid4().hex+'.json');path.write_bytes(payload)
    digest=hashlib.sha256(payload).hexdigest()
    return ('import json,hashlib\nfrom pathlib import Path\n'
        +'_p=Path('+repr(str(path))+')\n_b=_p.read_bytes()\n'
        +'if hashlib.sha256(_b).hexdigest()!='+repr(digest)+': raise RuntimeError("Model import snapshot changed. Retry sending.")\n'
        +'_r=json.loads(_b)\nconfig=_r["config"]\nexec(compile(_r["script"],"AtlasAIImport","exec"),globals())\n')
