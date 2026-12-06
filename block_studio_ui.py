"""Seventh Stage Atlas panel. Uses the existing brush, archive and AI worker."""
import asyncio
import hashlib
import json
import time
import uuid
from pathlib import Path
import streamlit as st
import streamlit.components.v1 as components
from spatial_core import read_image, image_url
from spatial_tools import _editor as paint_editor
from ai3d_core import runtime_ready, read_json
from block_studio_core import (BASE, ROOT, LIMIT, atomic_json, new_project, selected_input,
    save_project, validate_project, load_project, missing_assets, start_inference, start_voxelization, blender_code, job_status)

viewport=components.declare_component('atlas_block_studio',path=str(BASE/'block_studio_editor'))


def activate(p):
    validate_project(p)
    st.session_state.bs_project=p
    st.session_state.bs_epoch=uuid.uuid4().hex
    st.session_state.bs_seq=0


def accept_editor(value,p):
    if value and value.get('epoch')==st.session_state.get('bs_epoch') and type(value.get('seq')) is int and value['seq']>st.session_state.get('bs_seq',0):
        incoming=value['state']
        candidate=dict(p,blocks=incoming['blocks'],editor={k:incoming.get(k) for k in ('camera','selected','mode')})
        validate_project(candidate);save_project(candidate)
        st.session_state.bs_project=candidate;st.session_state.bs_seq=value['seq']
        return True
    return False


@st.fragment(run_every='3s')
def progress_panel():
    p=st.session_state.get('bs_project')
    if not p: return
    for kind in ('ai','voxel'):
        job=p.get(kind+'_job')
        if not job: continue
        path=Path(job);status=job_status(path)
        stage=status.get('stage','starting')
        if stage=='complete' and p.get(kind+'_applied')!=job:
            if kind=='ai':
                p['mesh_ref']=str(path/'geometry.json')
            else:
                result=read_json(path/'generated.json')
                if not result:
                    st.error('Voxel output is missing. Retry voxelization from the cached mesh.');continue
                p['blocks']=result['blocks'];p['generated_ref']=str(path/'generated.json')
                p['voxel_mesh_ref']=read_json(path/'request.json',{}).get('mesh')
                p['editor']=dict(camera=None,selected=[],mode='Block');p['voxel_warning']=result.get('warning')
                p['settings']=read_json(path/'request.json')
                p['settings']={k:p['settings'][k] for k in ('resolution','depth_scale','max_blocks','fill')}
                st.session_state.bs_epoch=uuid.uuid4().hex;st.session_state.bs_seq=0
            p[kind+'_applied']=job;save_project(p)
            st.rerun(scope='app')
        if stage=='failed': st.error(kind.upper()+' failed: '+status.get('message','See the log below.'))
        elif stage=='complete': st.success(kind.upper()+': '+status.get('message','Complete'))
        else:
            st.info(kind.upper()+': '+status.get('message','Starting worker...'))
            if time.time()-status.get('updated',time.time())>600:
                st.warning('No progress update for over 10 minutes. Inspect the log before retrying. No replacement geometry will be substituted.')
        with st.expander(kind.upper()+' worker log'):
            log=path/'worker.log'
            st.code(log.read_text(encoding='utf-8',errors='replace')[-10000:] if log.exists() else 'No output yet.')


def busy(p):
    return any(p.get(k+'_job') and job_status(p[k+'_job']).get('stage') not in ('complete','failed') for k in ('ai','voxel'))


def paint_selection(items):
    # Consume pending values from the previous image before switching component keys.
    # Streamlit removes widgets that are no longer rendered at the end of a rerun.
    from spatial_core import paint_mask
    for known,metadata in st.session_state.get('bs_mask_registry',{}).items():
        key='bs_mask_'+known
        pending=st.session_state.get(key+'_canvas')
        previous_state=st.session_state.get(key,{})
        if isinstance(pending,dict) and pending.get('revision')==known and pending.get('state',{}).get('_seq',0)>previous_state.get('_seq',0):
            incoming=pending['state'];paint_mask(incoming.get('strokes',[]),tuple(metadata['size']))
            st.session_state[key]=incoming;st.session_state[key+'_event']=pending.get('event_id')
            atomic_json(ROOT/'masks'/(known+'.json'),incoming)
    if not items:
        st.info('Select an archive image in 01 / Explore to paint a new object. Saved projects remain editable below.');return
    index=st.selectbox('Block Studio source image',range(len(items)),format_func=lambda i:items[i]['id'],key='bs_source')
    def cycle_source(step):
        st.session_state.bs_source=(int(st.session_state.get('bs_source',0))+step)%len(items)
    previous,following=st.columns(2)
    previous.button('Previous source image',on_click=cycle_source,args=(-1,),disabled=len(items)<2,key='bs_previous_source')
    following.button('Next source image',on_click=cycle_source,args=(1,),disabled=len(items)<2,key='bs_next_source')
    item=items[index]
    try: image=read_image(item['path'],900)
    except Exception as exc:
        st.error('Cannot open source image: '+str(exc));return
    identity=hashlib.sha256(str(Path(item['path']).resolve()).encode()+image.tobytes()).hexdigest()[:24]
    st.session_state.setdefault('bs_mask_registry',{})[identity]=dict(size=list(image.size),path=item['path'])
    state_key='bs_mask_'+identity
    mask_file=ROOT/'masks'/(identity+'.json')
    if state_key not in st.session_state:
        st.session_state[state_key]=read_json(mask_file,dict(strokes=[],erase=False,redo=[]))
    value=paint_editor(mode='paint',state=st.session_state[state_key],revision=identity,key=state_key+'_canvas',image=image_url(image),default=None)
    if value and value.get('revision')==identity and value.get('event_id')!=st.session_state.get(state_key+'_event') and value.get('state',{}).get('_seq',0)>st.session_state[state_key].get('_seq',0):
        incoming=value['state']
        selected_input_safe(image,incoming.get('strokes',[]))
        st.session_state[state_key]=incoming;st.session_state[state_key+'_event']=value['event_id']
        atomic_json(mask_file,incoming);st.rerun()
    strokes=st.session_state[state_key].get('strokes',[])
    cropped=None
    try:
        cropped,_,_=selected_input(image,strokes)
        st.image(cropped,caption='Selected region / cropped RGBA / unselected pixels excluded',width=260)
    except ValueError: st.caption('Paint a region to see its separate preview. Empty or fully erased selections cannot generate a model.')
    st.subheader('02 Extract Palette')
    count=st.slider('Extracted palette colors',4,16,8,key='bs_palette_count')
    st.caption('Palette colors are extracted only from selected, nontransparent pixels. C01–C16 are project color IDs, not official LEGO color numbers. A source with fewer distinct colors produces fewer swatches.')
    if st.button('Create project / Extract selected palette',disabled=cropped is None,key='bs_create'):
        try:
            p=new_project(item,image,strokes,count);activate(p);st.rerun()
        except Exception as exc: st.error(str(exc))


def selected_input_safe(image,strokes):
    # Validate all stroke coordinates even when the result is fully erased.
    from spatial_core import paint_mask
    paint_mask(strokes,image.size)


def render_block_studio(items):
    previous_project=st.session_state.get('bs_project')
    if previous_project:
        try: accept_editor(st.session_state.get('bs_editor_'+previous_project['id']),previous_project)
        except Exception as exc: st.error('Editor update rejected; the last valid saved model is preserved: '+str(exc))
    st.subheader('Block Studio')
    st.write('Paint an object, infer its 3D shape, then build and edit a colored cube model.')
    st.caption('Unseen geometry is inferred from a single image and may differ from the real object. This is a block modeling tool; physical LEGO compatibility and studs are not implied.')
    with st.expander('01 Select & Paint',expanded=not bool(st.session_state.get('bs_project'))):
        try: paint_selection(items)
        except Exception as exc: st.error('Selection could not be updated: '+str(exc))
    with st.expander('Open a project',expanded=not bool(st.session_state.get('bs_project'))):
        projects=sorted(ROOT.glob('*/project.json'),key=lambda x:x.stat().st_mtime,reverse=True) if ROOT.exists() else []
        if projects:
            choice=st.selectbox('Saved Block Studio projects',projects,format_func=lambda x:x.parent.name,key='bs_saved_choice')
            if st.button('Open saved project',key='bs_open'):
                try: activate(load_project(choice.read_bytes()));st.rerun()
                except Exception as exc: st.error('Cannot open project: '+str(exc))
        upload=st.file_uploader('Load Block Studio project JSON',type=['json'],key='bs_upload')
        if upload is not None and st.button('Open uploaded project',key='bs_upload_open'):
            try:
                p=load_project(upload.getvalue());save_project(p);activate(p);st.rerun()
            except Exception as exc: st.error('Invalid project: '+str(exc))
        st.caption('JSON stores relative cube positions and asset references. Keep each local project folder with its input, mask and cached mesh; JSON alone does not embed those assets.')
    p=st.session_state.get('bs_project')
    if not p: return
    st.caption('Project ID: '+p['id']+' / Source: '+p['source']['path'])
    for message in missing_assets(p): st.warning(message)
    with st.expander('Saved selection used for this project'):
        input_path=ROOT/p['id']/'input.png'
        if input_path.is_file(): st.image(str(input_path),caption='Cropped RGBA input used by TripoSR',width=280)
        else: st.info('The cropped input is missing. Existing blocks can still be edited; create a new painted project to run inference again.')
    st.subheader('02 Extract Palette')
    cols=st.columns(min(8,len(p['palette'])))
    for i,c in enumerate(p['palette']):
        color='#'+''.join(f'{x:02X}' for x in c['rgb'])
        with cols[i%len(cols)]:
            st.markdown(f'<div style="height:30px;background:{color};border:1px solid #888"></div>',unsafe_allow_html=True)
            st.caption(f"{c['id']} {color}\n\nRGB {tuple(c['rgb'])}\n\n{c['percentage']:.2f}%")
    st.subheader('03 Generate Form')
    progress_panel()
    running=busy(p)
    ready=runtime_ready()
    if not ready:
        st.warning('TripoSR is unavailable. Check ai3d_runtime/.venv and the existing TripoSR and DINO model files. Use SETUP_AI.bat manually only if repair is needed; this panel never installs packages or downloads weights.')
    st.caption('AI mesh resolution is fixed at 96 for conservative GPU use. Inference runs in a separate process that exits and releases its GPU resources on completion or failure.')
    if st.button('Infer 3D mesh / Retry inference',disabled=not ready or running,key='bs_infer',type='primary'):
        try:
            p['ai_job']=start_inference(p);save_project(p);st.rerun()
        except Exception as exc: st.error('Cannot start inference: '+str(exc))
    controls=st.columns(4)
    resolution=controls[0].slider('Resolution / longest side',12,64,int(p['settings']['resolution']),key='bs_resolution_'+p['id'])
    depth=controls[1].number_input('Depth Scale / Y',.25,3.,float(p['settings']['depth_scale']),.05,key='bs_depth_'+p['id'])
    maximum=controls[2].number_input('Maximum block count',100,LIMIT,int(p['settings']['max_blocks']),100,key='bs_limit_'+p['id'])
    fill=controls[3].selectbox('Interior policy',['Enclosed volume','Surface only'],index=0 if p['settings']['fill']=='Enclosed volume' else 1,key='bs_fill_'+p['id'])
    if int(maximum)!=p['settings']['max_blocks'] and not running:
        if maximum>=len(p['blocks']):
            p['settings']['max_blocks']=int(maximum);save_project(p)
        else: st.warning('The edited model exceeds this requested limit. Delete blocks first; the previous editor limit remains active.')
    st.caption('Resolution changes detail and block count. Depth Scale changes inferred Y depth before voxelization. Enclosed volume fills closed cavities; open meshes may remain shells. Hard limits bound grid memory and total cubes before output.')
    if st.button('Voxelize cached mesh / Retry voxelization',disabled=not p.get('mesh_ref') or running,key='bs_voxel'):
        try:
            if maximum<len(p['blocks']): raise ValueError('The new limit is below the edited block count. Delete blocks first or keep a higher limit.')
            p['settings']=dict(resolution=resolution,depth_scale=depth,max_blocks=int(maximum),fill=fill)
            p['voxel_job']=start_voxelization(p);save_project(p);st.rerun()
        except Exception as exc: st.error('Cannot voxelize mesh: '+str(exc))
    if p.get('voxel_warning'): st.warning(p['voxel_warning'])
    if p.get('generated_ref'):
        used_mesh=p.get('voxel_mesh_ref') or read_json(Path(p['generated_ref']).parent/'request.json',{}).get('mesh')
        if used_mesh and used_mesh!=p.get('mesh_ref'):
            st.info('A newer AI mesh is cached. The viewport still shows your existing edited blocks. Voxelize the cached mesh to replace them.')
    st.caption('Block colors use the nearest inferred mesh vertex, mapped to the closest extracted palette RGB. Hidden surfaces and interior cubes inherit the nearest inferred surface color; these are approximations.')
    st.subheader('04 Edit Blocks')
    spacing=st.number_input('Block Size / physical units per cube',.001,10.,float(p['grid_spacing']),.01,format='%.3f',key='bs_spacing_'+p['id'])
    if spacing!=p['grid_spacing']:
        p['grid_spacing']=spacing;save_project(p)
    st.caption('Block Size changes physical scale only; it does not rerun inference or change detail. The editor uses the same integer Z-up grid as the saved project and Blender.')
    generated=[]
    if p.get('generated_ref'):
        try:
            asset=read_json(p['generated_ref'],{})
            if not isinstance(asset,dict): raise ValueError('Expected a generated block object.')
            generated=asset.get('blocks',[])
            validate_project(dict(p,blocks=generated))
        except Exception as exc:
            generated=[];st.warning('Generated reset asset is invalid; your edited model is preserved: '+str(exc))
    # The component keeps its identity for this project. Epoch changes only on server replacement.
    value=viewport(state=dict(blocks=p['blocks'],**p['editor']),generated=generated,palette=p['palette'],
                   limit=p['settings']['max_blocks'],spacing=p['grid_spacing'],epoch=st.session_state.bs_epoch,
                   seq=st.session_state.bs_seq,key='bs_editor_'+p['id'],default=None)
    try:
        if accept_editor(value,p): st.rerun()
    except Exception as exc: st.error('Editor update rejected; the last saved model is preserved: '+str(exc))
    st.caption('Every completed edit and camera gesture is saved automatically. Slider previews update immediately; releasing the slider creates one undo step. Revoxelization replaces edits; Reset to Generated Model is undoable.')
    st.download_button('Download final project JSON',json.dumps(p,indent=2,allow_nan=False),file_name='block_studio_'+p['id']+'.json',mime='application/json',key='bs_download')
    with st.expander('05 Send to Blender'):
        dims=[max(b[i] for b in p['blocks'])-min(b[i] for b in p['blocks'])+1 for i in range(3)] if p['blocks'] else [0,0,0]
        st.caption('One combined mesh with disconnected cubes and palette materials. Repeated sends update this project only. Different project IDs coexist. Placement is the base center in Z-up Blender units.')
        st.caption('Current physical dimensions: '+' × '.join(f'{d*p["grid_spacing"]:.3f}' for d in dims)+' units (X × Y × Z).')
        config=p.get('blender',{})
        override=st.checkbox('Override physical model size',value=bool(config.get('override',False)),key='bs_blender_override_'+p['id'])
        c=st.columns(4)
        physical=max(.001,max(dims)*p['grid_spacing'])
        if override:
            size=c[0].number_input('Overall longest dimension',.001,100000.,float(config.get('size',physical)),.1,format='%.3f',key='bs_blender_size_'+p['id'])
        else:
            size=physical;c[0].metric('Overall longest dimension',f'{size:.3f}')
        xyz=[c[i+1].number_input('Placement '+axis,-1000.,1000.,float(config.get('placement',[0.,0.,0.])[i]),.1,key='bs_blender_'+axis+'_'+p['id']) for i,axis in enumerate('XYZ')]
        st.caption('With the override off, Blender uses Block Size exactly. The override uniformly rescales every cube to the requested overall size; it does not change voxel detail.')
        settings=dict(override=override,size=size,placement=xyz)
        if config!=settings: p['blender']=settings;save_project(p)
        if st.button('Send / Update Block Studio in Blender',disabled=not p['blocks'],key='bs_send'):
            st.session_state.pop('bs_transfer_feedback',None)
            status=None
            try:
                from blender_controls import _send
                save_project(p)
                with st.status('Sending final edited geometry to Blender...',expanded=True) as status:
                    result=asyncio.run(_send(blender_code(p,size,xyz),st.write))
                    status.update(label='Block Studio updated in Blender',state='complete')
                    st.session_state.bs_transfer_feedback=dict(project=p['id'],ok=True,message=f"{result['blocks']:,} blocks / {result['collection']} / {result['created']} created, {result['reused']} reused")
            except Exception as exc:
                def detail(e): return '; '.join(detail(x) for x in e.exceptions) if getattr(e,'exceptions',None) else str(e)
                if status: status.update(label='Blender transfer failed',state='error')
                st.session_state.bs_transfer_feedback=dict(project=p['id'],ok=False,message='Blender transfer failed: '+detail(exc))
        feedback=st.session_state.get('bs_transfer_feedback',{})
        if feedback.get('project')==p['id']:
            (st.success if feedback['ok'] else st.error)(feedback['message'])
            if not feedback['ok']: st.info('Browser edits and the saved project are preserved. Keep Blender in Object Mode with the official MCP server running, then retry.')
