"""Single-image reconstruction embedded in the Object to 3D workflow."""
import json,time
from pathlib import Path
import streamlit as st
import streamlit.components.v1 as components
from ai3d_core import BASE,JOBS,read_json,runtime_ready,make_job,launch_job,crop_image
_viewer=components.declare_component('atlas_ai_mesh_viewer',path=str(BASE/'atlas_ai_viewer'))


def _recent_jobs():
    if not JOBS.is_dir():return []
    return sorted((p for p in JOBS.iterdir() if p.is_dir() and (p/'request.json').is_file()),reverse=True)


def _job_result(job_string):
    job=Path(job_string)
    status=read_json(job/'status.json',{})
    stage=status.get('stage','starting')
    polling_key='ai_polling_'+job.name
    if stage in ('complete','failed') and st.session_state.get(polling_key):
        st.session_state[polling_key]=False
        st.rerun(scope='app')
    if stage not in ('complete','failed'):
        st.info(status.get('message','Starting the AI worker...'))
        st.caption('Progress refreshes every 3 seconds. Generation runs in a separate process; keep the app running.')
        if time.time()-status.get('updated',time.time())>900:
            st.warning('This stage has not updated for over 15 minutes. Select another completed job or return later before starting a new one.')
        if (job/'prepared_input.png').is_file():st.image(str(job/'prepared_input.png'),caption='Input sent to the 3D model',width=300)
    elif stage=='failed':
        st.error(status.get('message','AI generation failed.'))
        st.caption('No substitute mesh is generated when the AI worker fails.')
    else:
        st.success(f"AI model ready / {status.get('vertices',0):,} vertices / {status.get('faces',0):,} triangles")
        preview=read_json(job/'preview.json')
        if preview:
            _viewer(mesh=preview,job=str(job),key='viewer_'+job.name,default=None)
            if len(preview['faces'])<preview['total_faces']:st.caption('The interactive preview samples triangles; the saved theatre asset keeps the complete generated mesh.')
        if (job/'prepared_input.png').is_file():
            with st.expander('Object input used for generation'):st.image(str(job/'prepared_input.png'),width=350)
        st.caption('The side and back are inferred by TripoSR. Fine ornaments and thin structures may be simplified or joined.')
        st.caption('Completed reconstructions are added automatically to the Shared Asset Tray in Virtual Theatre. Placement and transforms stay inside this application.')


def job_result(job_string):
    job=Path(job_string)
    running=read_json(job/'status.json',{}).get('stage') not in ('complete','failed')
    st.session_state['ai_polling_'+job.name]=running
    st.fragment(run_every='3s' if running else None)(_job_result)(job_string)


def render_ai3d(items,collage_items):
    st.subheader('Object to Full 3D')
    st.write('Review an extracted object, then infer a reusable three-dimensional form with the installed TripoSR runtime.')
    st.caption('This is neural single-image reconstruction, not silhouette extrusion. Unseen surfaces are inferred rather than measured.')
    ready=runtime_ready()
    if ready:
        st.success('Full 3D runtime ready')
    else:
        st.info('The optional local TripoSR runtime is not available. Search, palette composition, painting, materials, and the virtual theatre remain available; this app will not download a model automatically.')
    if not items:st.info('Paint and add an extracted object above, or choose a source in Search Gallery.')
    else:
        index=st.selectbox('Reconstruction input',range(len(items)),
            format_func=lambda i:items[i].get('title') or items[i]['id'],key='ai_source')
        item=items[index]
        prepared=bool(item.get('prepared'))
        approved=next((c for c in collage_items if c['id']==item['id'] and c['path']!=c.get('source_path',c['path'])),None)
        modes=(['Use extracted transparent object'] if prepared else ['Crop source image'])+(
            ['Use prepared cutout'] if approved else [])
        mode=st.radio('Object input',modes,key='ai_input_mode')
        path=approved['path'] if mode=='Use prepared cutout' else item['path']
        cutout=prepared or mode=='Use prepared cutout'
        key='ai_'+str(item['id'])+('_cutout' if cutout else '_crop')
        st.caption('Keep the complete object, including its top and bottom, inside the crop.')
        left,right=st.columns(2)
        x1,x2=left.slider('Horizontal crop / %',0,100,(0,100),key=key+'_x')
        y1,y2=right.slider('Vertical crop / %',0,100,(0,100),key=key+'_y')
        crop=None
        try:
            crop=crop_image(path,[x1,y1,x2,y2]);st.image(crop,caption='Selected object region',width=380)
        except Exception as exc:st.error(str(exc))
        remove=st.checkbox('Refine the crop background automatically',value=not cutout,key=key+'_bg')
        st.caption('Background refinement is optional for painted transparent objects and may remove fine details.')
        res=st.select_slider('AI mesh resolution',options=[96,128,192],value=128,key='ai_resolution')
        st.caption('Start at 128, or use 96 when memory is tight. Generation runs in a separate process.')
        current=Path(st.session_state['ai_current_job']) if st.session_state.get('ai_current_job') else None
        running=current and read_json(current/'status.json',{}).get('stage') not in ('complete','failed')
        if st.button('Generate AI 3D Model',disabled=not ready or crop is None or bool(running),key='ai_generate',type='primary'):
            job=None
            try:
                job=make_job(item,[x1,y1,x2,y2],res,remove,input_path=path)
                launch_job(job)
                st.session_state.ai_current_job=str(job)
                st.session_state.ai_job_picker=str(job)
                st.rerun()
            except Exception as exc:
                if job:(job/'status.json').write_text(json.dumps(dict(stage='failed',message=str(exc),updated=time.time())))
                st.error(str(exc))
    recent=_recent_jobs()
    if recent:
        names=[str(p) for p in recent]
        current=st.session_state.get('ai_current_job')
        if current not in names:current=names[0]
        selected=st.selectbox('Generated models / recent jobs',names,index=names.index(current),format_func=lambda s:Path(s).name,key='ai_job_picker')
        # Picker selection is separate from the worker tracked as active.
        job_result(selected)
