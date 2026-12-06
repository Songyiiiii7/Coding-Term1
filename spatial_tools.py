"""Two independent editors added to the existing Stage Atlas app."""
import asyncio
import hashlib
import json
import math
import uuid
from pathlib import Path
import numpy as np
from PIL import Image, ImageDraw
import streamlit as st
import streamlit.components.v1 as components
from spatial_core import read_image, image_url, make_blocks, paint_mask, extrude_mask, validate_blocks

BASE=Path(__file__).resolve().parent
EXPORT=BASE/'exports'
_editor=components.declare_component('atlas_spatial_editor',path=str(BASE/'atlas_editor'))


def _save(name,data):
    EXPORT.mkdir(exist_ok=True)
    path=EXPORT/name
    temp=path.with_suffix(path.suffix+'.tmp')
    temp.write_text(json.dumps(data,ensure_ascii=False,allow_nan=False),encoding='utf-8')
    temp.replace(path)
    return path


def _load(name,default):
    try: return json.loads((EXPORT/name).read_text(encoding='utf-8'))
    except (OSError,ValueError): return default


def _canvas(mode,key,state_key,revision,**kwargs):
    value=_editor(mode=mode,state=st.session_state[state_key],revision=revision,key=key,default=None,**kwargs)
    if value and value.get('revision')==revision and value.get('event_id')!=st.session_state.get(key+'_event'):
        state=value.get('state',{})
        if mode=='blocks':
            validate_blocks(state['blocks'])
            # Keep identities and provenance from the generated composition.
            original={b['id']:b for b in st.session_state[state_key]['blocks']}
            if set(original)!={b['id'] for b in state['blocks']}:
                raise ValueError('The editor returned an unexpected block set.')
            for b in state['blocks']:
                for field in ('source_id','source_path','rgb','fraction'):
                    b[field]=original[b['id']][field]
        st.session_state[state_key]=state
        st.session_state[key+'_event']=value['event_id']
        if mode=='blocks': _save('color_blocks_scene.json',state)
        else: _save(key+'.json',state)
        st.rerun()


def build_spatial_code(config):
    """Keep the MCP request small; Blender reads geometry from this same computer.

    The add-on receives only 4096 bytes per timer tick and expires an incomplete
    request after 10 seconds. Inline meshes can hit that receive deadline.
    A unique immutable request snapshot avoids collisions between sends/sessions.
    """
    if config['kind']=='blocks': validate_blocks(config['blocks'])
    source=(BASE/'blender_spatial.py').read_text(encoding='utf-8')
    payload=json.dumps(dict(config=config,script=source),allow_nan=False,separators=(',',':')).encode('utf-8')
    folder=EXPORT/'spatial_requests'
    folder.mkdir(parents=True,exist_ok=True)
    path=folder/(uuid.uuid4().hex+'.json')
    partial=path.with_suffix('.tmp')
    partial.write_bytes(payload)
    partial.replace(path)
    digest=hashlib.sha256(payload).hexdigest()
    code=('import json, hashlib\nfrom pathlib import Path\n'
          +'_atlas_request_path=Path('+repr(str(path.resolve()))+')\n'
          +'if not _atlas_request_path.is_file():\n'
          +'    raise RuntimeError("Prepared model data was not found on the Blender machine. Keep the app and Blender on the same computer.")\n'
          +'_atlas_request_bytes=_atlas_request_path.read_bytes()\n'
          +'if hashlib.sha256(_atlas_request_bytes).hexdigest() != '+repr(digest)+':\n'
          +'    raise RuntimeError("Prepared model data changed. Send the model again.")\n'
          +'_atlas_request=json.loads(_atlas_request_bytes)\n'
          +'config=_atlas_request["config"]\n'
          +'exec(compile(_atlas_request["script"],"StageAtlasSpatial","exec"),globals())\n')
    # One receive chunk even with long Windows paths and JSON escaping.
    if len(json.dumps(dict(type='execute',code=code,strict_json=False)).encode('utf-8'))>=4000:
        raise ValueError('The project path is too long for a short Blender request. Move Stage Atlas to a shorter folder path.')
    return code


def _send(config,key):
    if st.button('Send / Update '+('Color Blocks' if config['kind']=='blocks' else 'Painted Model')+' in Blender',key=key,type='primary'):
        with st.status('Connecting to Blender...',expanded=True) as status:
            try:
                from blender_controls import _send as official_send
                code=build_spatial_code(config)
                st.write('Prepared model data locally. Sending a compact instruction to Blender...')
                result=asyncio.run(official_send(code,st.write))
                status.update(label='Blender update complete',state='complete')
                st.success(f"{result['count']} objects updated ({result['created']} created, {result['reused']} reused).")
                for message in result.get('warnings',[]): st.warning(message)
            except Exception as exc:
                status.update(label='Blender update failed',state='error')
                def detail(e):
                    return '; '.join(detail(c) for c in e.exceptions) if getattr(e,'exceptions',None) else str(e)
                st.error(detail(exc))
                st.info('Keep Blender in Object Mode with its MCP server running. If the log says Connected to Blender scene, the connection succeeded; the error happened while updating. Check Blender before retrying, because timed-out requests can sometimes finish. Repeating the send reuses the same objects.')


def render_color_blocks(items):
    st.subheader('Color Blocks')
    st.write('Extract an image palette, arrange colored cubes, then send the composition to Blender.')
    st.caption('Uses the original selected images. No cutouts or model downloads are required. Palette fractions control the number of cubes.')
    cols=st.columns(4)
    n=cols[0].slider('Palette colors',3,12,6,key='cb_colors')
    count=cols[1].slider('Cubes per image',6,80,24,key='cb_count')
    size=cols[2].number_input('Initial cube size',.05,10.,.45,.05,key='cb_size')
    gap=cols[3].number_input('Initial gap',0.,10.,.15,.05,key='cb_gap')
    if not items: st.info('Select images in Explore first. You can still edit a previously saved cube composition below.')
    if st.button('Extract colors / Generate blocks',disabled=not items,key='cb_generate'):
        try:
            blocks,palettes=make_blocks(items,n,count,size,gap)
            st.session_state.cb_state=dict(blocks=blocks,selected=[],palettes=palettes)
            st.session_state.cb_revision=str(uuid.uuid4())
            _save('color_blocks_scene.json',st.session_state.cb_state)
        except Exception as exc: st.error(str(exc))
    if 'cb_state' not in st.session_state:
        saved=_load('color_blocks_scene.json',{})
        if saved.get('blocks'):
            try:
                validate_blocks(saved['blocks']);st.session_state.cb_state=saved
            except Exception: st.warning('The saved color composition could not be restored. Generate a new one.')
    if not st.session_state.get('cb_state',{}).get('blocks'): return
    if 'cb_revision' not in st.session_state: st.session_state.cb_revision=str(uuid.uuid4())
    state=st.session_state.cb_state
    st.caption(f"{len(state['blocks'])} cubes. Each cube has a stable ID; sending again updates its existing Blender object. Regenerating replaces this webpage composition.")
    _canvas('blocks','blocks_canvas','cb_state',st.session_state.cb_revision)
    state=st.session_state.cb_state
    st.download_button('Download cube composition JSON',json.dumps(state,indent=2),file_name='color_blocks_scene.json',mime='application/json')
    st.caption('Edits are saved automatically in exports/color_blocks_scene.json. Changing the archive selection does not regenerate the cubes until you click Generate.')
    with st.expander('Source palettes'):
        for p in state.get('palettes',[]):
            st.write(p['source']['id'])
            st.write(' / '.join('#'+''.join(f'{v:02X}' for v in c['rgb'])+f" ({c['fraction']:.1%})" for c in p['colors']))
    _send(dict(kind='blocks',blocks=validate_blocks(state['blocks'])),'send_blocks')


def mesh_preview(mesh,azimuth=30):
    vertices=np.array(mesh['vertices'],dtype=float)
    # Isometric-style projection with controllable azimuth; image Y remains vertical.
    a=math.radians(azimuth)
    px=vertices[:,0]*math.cos(a)+vertices[:,2]*math.sin(a)
    py=vertices[:,1]+.25*(vertices[:,0]*math.sin(a)-vertices[:,2]*math.cos(a))
    depth=vertices[:,0]*math.sin(a)-vertices[:,2]*math.cos(a)
    pts=np.stack([px,-py],axis=1);lo=pts.min(0);hi=pts.max(0)
    scale=min(620/max(hi[0]-lo[0],.001),420/max(hi[1]-lo[1],.001))
    pts=(pts-(lo+hi)/2)*scale+np.array([350,240])
    im=Image.new('RGB',(700,480),'#f6f6f4');d=ImageDraw.Draw(im)
    order=sorted(range(len(mesh['faces'])),key=lambda i:float(depth[mesh['faces'][i]].mean()))
    for i in order:
        face=mesh['faces'][i]
        color='#b6a897' if mesh['materials'][i] else '#e6ddd0'
        d.polygon([tuple(p) for p in pts[face]],fill=color)
    return im


def render_paint_3d(items):
    st.subheader('Paint to 3D')
    st.write('Paint a region of an image and turn it into a closed, extruded mesh in Blender.')
    st.caption('This produces a relief / silhouette solid from your exact painted region. It does not reconstruct the unseen back of a photographed object. Larger mesh resolution gives finer edges.')
    if not items:
        st.info('Select at least one image in Explore, then return here.');return
    index=st.selectbox('Image to paint',range(len(items)),format_func=lambda i:items[i]['id'],key='paint_image')
    item=items[index];identifier=hashlib.sha256(str(item['path']).encode()).hexdigest()[:20]
    try: image=read_image(item['path'],900)
    except Exception as exc:
        st.error('Cannot open source image: '+str(exc));return
    # Include file content in the drawing identity so overwritten files cannot reuse a stale mask.
    content_id=hashlib.sha256(image.tobytes()).hexdigest()[:12]
    editor_key='paint_'+identifier+'_'+content_id
    state_key=editor_key+'_state'
    if state_key not in st.session_state:
        st.session_state[state_key]=_load(editor_key+'.json',dict(strokes=[],erase=False))
    _canvas('paint',editor_key,state_key,editor_key,image=image_url(image))
    settings=st.columns(4)
    height=settings[0].number_input('Model height',.1,100.,3.,.1,key='paint_height')
    thick=settings[1].number_input('Extrusion thickness',.02,20.,.3,.05,key='paint_depth')
    resolution=settings[2].select_slider('Mesh resolution',options=[32,48,64,96,128,192],value=96,key='paint_res')
    texture=settings[3].checkbox('Use image texture',value=True,key='paint_texture')
    strokes=st.session_state[state_key].get('strokes',[])
    signature=hashlib.sha256(json.dumps([strokes,height,thick,resolution,content_id]).encode()).hexdigest()
    preview_key=editor_key+'_preview'
    if st.button('Generate 3D preview',disabled=not strokes,key='generate_paint'):
        try:
            mask=paint_mask(strokes,image.size)
            mesh=extrude_mask(mask,height,thick,resolution)
            st.session_state[preview_key]=dict(signature=signature,mesh=mesh)
        except Exception as exc: st.error(str(exc))
    ready=st.session_state.get(preview_key)
    if not ready:return
    if ready['signature']!=signature:
        st.info('The drawing or geometry settings changed. Generate the preview again before sending.');return
    angle=st.slider('Preview angle',-75,75,30,key='paint_view')
    st.image(mesh_preview(ready['mesh'],angle),caption='Geometry preview. The original image texture is applied in Blender when enabled.',width='stretch')
    st.caption(f"{len(ready['mesh']['vertices']):,} vertices / {len(ready['mesh']['faces']):,} faces. Edges follow the selected mesh resolution; holes and disconnected painted regions are retained.")
    EXPORT.mkdir(exist_ok=True)
    texture_path=EXPORT/('paint_texture_'+identifier+'_'+content_id+'.png')
    if not texture_path.exists():image.save(texture_path)
    config=dict(kind='paint',id=identifier,source_path=item['path'],image_path=str(texture_path),texture=texture,mesh=ready['mesh'])
    _save('painted_model_'+identifier+'.json',dict(source=item,strokes=strokes,height=height,thickness=thick,resolution=resolution,texture=texture))
    st.download_button('Download painted model recipe',json.dumps(dict(source=item,strokes=strokes,height=height,thickness=thick,resolution=resolution),indent=2),file_name='painted_model_recipe.json',mime='application/json')
    _send(config,'send_painted_model')
