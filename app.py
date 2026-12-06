"""Stage Atlas entry point."""
import asyncio
import base64
import hashlib
import logging
import json
import math
import os
import tempfile
from datetime import datetime
from pathlib import Path
from io import BytesIO
from uuid import uuid4

import numpy as np
import streamlit as st
import streamlit.components.v1 as components
from PIL import Image, ImageOps

from atlas_clip import suggest, text_vectors
from atlas_projects import (DIRECTORY, merge_world, new_project, normalize_world, open_active_project,
                            open_project, remove_selected_source, save_project,
                            set_active_project)
from ai3d_core import JOBS, build_import_code, read_json as read_ai_json
from composition import CONTRASTS, analyze, compose
from core import BASE, image_path, load_data
from intro_sequence import ensure_intro_assets

APP_TITLE = 'IMMERSIVE THEATRE'
st.set_page_config(page_title=APP_TITLE, layout='wide')
st.html('<style>' + (BASE / 'styles.css').read_text(encoding='utf-8')
        + (BASE / 'static' / 'intro' / 'intro.css').read_text(encoding='utf-8') + '</style>')
# Version 13 invalidates cached component sessions so transaction IDs and
# revision-aware theatre synchronization start together.
editor = components.declare_component('immersive_theatre_editor_v15', path=str(BASE / 'studio'))
logger = logging.getLogger(__name__)


@st.cache_data(show_spinner=False)
def archive():
    frame, matrix, _, presets = load_data()
    return frame, matrix, presets


@st.cache_data(max_entries=160, show_spinner=False)
def preview(path, modified, limit):
    with Image.open(path) as original:
        image = ImageOps.exif_transpose(original).convert('RGBA')
        image.thumbnail((limit, limit), Image.Resampling.LANCZOS)
        stream = BytesIO()
        if image.getextrema()[3][0] == 255:
            image.convert('RGB').save(stream, 'JPEG', quality=88)
            return 'image/jpeg', stream.getvalue()
        image.save(stream, 'PNG')
        return 'image/png', stream.getvalue()


def source(row, limit, as_url=False):
    path = image_path(row, {})
    media, data = preview(str(path), path.stat().st_mtime_ns, limit)
    return f'data:{media};base64,' + base64.b64encode(data).decode() if as_url else data


@st.cache_data(max_entries=16, show_spinner=False)
def palette_analysis(path, modified, count):
    with Image.open(path) as image:
        return analyze(ImageOps.exif_transpose(image), count)


@st.cache_data(max_entries=24, show_spinner=False)
def color_scene(path, modified, count, contrast, depth):
    return compose(palette_analysis(path, modified, count), contrast, depth)


@st.cache_data(show_spinner=False, ttl=30)
def cached_meshes():
    exports = (BASE / 'exports').resolve()
    root = (exports / 'block_studio').resolve()
    found = {}
    for manifest in sorted(root.glob('*/project.json')):
        try:
            project = json.loads(manifest.read_bytes())
            mesh = Path(project.get('mesh_ref') or '').resolve()
            if not mesh.is_relative_to(root) or mesh.name != 'geometry.json':
                continue
            if mesh.stat().st_size <= 8_000_000:
                found['block_studio/' + mesh.relative_to(root).as_posix()] = dict(
                    source=project['source']['id'], kind='cached')
        except (OSError, ValueError, KeyError):
            continue
    for status_path in sorted((exports / 'ai3d_jobs').glob('*/status.json')):
        try:
            job = status_path.parent
            status = json.loads(status_path.read_text(encoding='utf-8'))
            request = json.loads((job / 'request.json').read_text(encoding='utf-8'))
            mesh = (job / 'geometry.json').resolve()
            if status.get('stage') != 'complete' or not mesh.is_relative_to(exports):
                continue
            if not mesh.is_file() or mesh.stat().st_size > 24_000_000:
                continue
            source_id = request.get('source', {}).get('id') or job.name
            found['ai3d_jobs/' + job.name + '/geometry.json'] = dict(
                source=source_id, kind='reconstruction', job=job.name)
        except (OSError, ValueError, TypeError, KeyError):
            continue
    return found


@st.cache_data(show_spinner=False, max_entries=8)
def read_mesh(ref):
    root = (BASE / 'exports').resolve()
    path = (root / ref).resolve()
    try:
        if not path.is_relative_to(root) or path.name != 'geometry.json' or path.stat().st_size > 24_000_000:
            return None
        data = json.loads(path.read_bytes())
        vertices = np.asarray(data['vertices'], dtype=np.float32)
        faces = np.asarray(data['faces'], dtype=np.int32)
    except (OSError, ValueError, TypeError, KeyError):
        return None
    if (vertices.ndim != 2 or vertices.shape[1] != 3 or not 0 < len(vertices) <= 45_000
        or faces.ndim != 2 or faces.shape[1] != 3 or not 0 < len(faces) <= 180_000
        or not np.isfinite(vertices).all() or faces.min() < 0 or faces.max() >= len(vertices)):
        return None
    return {key: data[key] for key in ('vertices', 'faces')}


def persist():
    st.session_state.dirty = True


def activate(project):
    st.session_state.project = project
    st.session_state.epoch = uuid4().hex
    st.session_state.dirty = False
    st.session_state.pop('save_error', None)
    for kind in ('gallery', 'color', 'object', 'world'):
        st.session_state[f'{kind}-received'] = 0
    try:
        set_active_project(project['id'])
    except (OSError, ValueError):
        pass


if 'project' not in st.session_state:
    try:
        activate(open_active_project())
    except (OSError, ValueError, KeyError, json.JSONDecodeError):
        activate(new_project())
project = st.session_state.project
epoch = st.session_state.epoch
frame, matrix, presets = archive()
rows = {row['id']: row for row in frame.to_dict('records')}
material_names = tuple((BASE / 'studio' / 'materials.txt').read_text(encoding='utf-8').splitlines())

# Gallery cards live in a stable browser component. Query parameters provide a
# same-origin fallback when Streamlit reconnects while a component event is in
# flight, so a deliberate workflow action never loses the chosen artwork.
query_active = st.query_params.get('gallery_active')
query_goto = st.query_params.get('goto')
# Query state is a reconnect fallback only. The project record remains the
# source of truth during normal rerenders, so a stale URL cannot resurrect a
# photo that was deliberately removed from Object Creation.
if query_goto:
    query_selected = str(st.query_params.get('gallery_selected', '')).split(',')
    query_selected = [key for key in dict.fromkeys(query_selected) if key in rows]
    if query_selected != project['selected']:
        project['selected'] = query_selected
        persist()
    if query_active in rows and query_active != project.get('active_image'):
        project['active_image'] = query_active
        persist()
if query_goto == 'Color Composition' and query_active in rows:
    project['color_source'] = query_active
    st.session_state.navigate_to = query_goto
    persist()
elif query_goto in ('Object to 3D', 'Object Creation') and query_active in rows:
    project['material_source'] = query_active
    st.session_state.navigate_to = 'Object Creation'
    persist()
elif query_goto in ('Search Gallery', 'Color Composition', 'Object Creation', 'Voxel Theatre'):
    # Direct links may open any retained section without requiring an image id.
    st.session_state.navigate_to = query_goto


def atomic_bytes(path, data):
    """Write generated project media without exposing partial files."""
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    handle, temporary = tempfile.mkstemp(dir=path.parent, suffix='.tmp')
    try:
        with os.fdopen(handle, 'wb') as stream:
            stream.write(data)
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(temporary, path)
    finally:
        if os.path.exists(temporary):
            os.unlink(temporary)


def save_data_url(data_url, path):
    if not isinstance(data_url, str) or not data_url.startswith('data:image/'):
        raise ValueError('Invalid image payload')
    header, encoded = data_url.split(',', 1)
    if ';base64' not in header:
        raise ValueError('Unsupported image payload')
    data = base64.b64decode(encoded, validate=True)
    if len(data) > 10_000_000:
        raise ValueError('Generated image is too large')
    atomic_bytes(path, data)


def save_webm_data_url(data_url, path):
    if not isinstance(data_url, str) or not data_url.startswith('data:video/webm'):
        raise ValueError('Invalid video payload')
    header, encoded = data_url.split(',', 1)
    if ';base64' not in header:
        raise ValueError('Unsupported video payload')
    data = base64.b64decode(encoded, validate=True)
    if not 0 < len(data) <= 32_000_000:
        raise ValueError('Recorded view is too large')
    atomic_bytes(path, data)


def project_media(*parts):
    return BASE / 'exports' / 'virtual-theatre-v1' / project['id'] / Path(*parts)


def media_url(path):
    path = Path(path)
    media = 'image/png' if path.suffix.casefold() == '.png' else 'image/jpeg'
    return f'data:{media};base64,' + base64.b64encode(path.read_bytes()).decode('ascii')


def shared_asset_payload():
    payload = []
    for asset in project.get('assets', []):
        item = dict(asset)
        if asset.get('source') in rows:
            item['source_name'] = f'{rows[asset["source"]]["group"]} archive image'
            try:
                item['fallback_image'] = source(rows[asset['source']], 320, True)
            except OSError:
                item['fallback_image'] = None
        if asset.get('image_ref'):
            try:
                item['image'] = media_url(BASE / asset['image_ref'])
            except OSError:
                item['image'] = None
        payload.append(item)
    return payload


def normalize_voxel_asset(payload):
    """Validate bounded browser-created voxel geometry before persistence/Blender."""
    if not isinstance(payload, dict):
        raise ValueError('Invalid voxel asset payload')
    panels = payload.get('panels')
    if not isinstance(panels, list) or not 0 < len(panels) <= 24:
        raise ValueError('A voxel asset requires 1–24 panels')
    clean_panels, total = [], 0
    for panel_index, panel in enumerate(panels):
        if not isinstance(panel, dict):
            raise ValueError('Invalid panel data')
        blocks = panel.get('blocks')
        if not isinstance(blocks, list) or not blocks:
            raise ValueError('Every panel must contain blocks')
        clean_blocks = []
        for block in blocks:
            if not isinstance(block, list) or len(block) != 5:
                raise ValueError('Invalid block record')
            values = [float(value) for value in block[:4]]
            if not all(math.isfinite(value) for value in values) or not .001 <= values[3] <= 4:
                raise ValueError('Invalid block dimensions')
            color = str(block[4])
            if len(color) != 7 or color[0] != '#' or any(c not in '0123456789abcdefABCDEF' for c in color[1:]):
                raise ValueError('Invalid block color')
            clean_blocks.append([round(value, 5) for value in values] + [color.upper()])
        total += len(clean_blocks)
        if total > 8_000:
            raise ValueError('Voxel asset exceeds the 8,000 block project limit')
        transform = panel.get('transform') or {}
        position = [float(v) for v in transform.get('position', [0, 0, 0])]
        rotation = [float(v) for v in transform.get('rotation', [0, 0, 0])]
        scale = float(transform.get('scale', 1))
        if len(position) != 3 or len(rotation) != 3 or not all(math.isfinite(v) for v in position + rotation + [scale]):
            raise ValueError('Invalid panel transform')
        clean_panels.append(dict(
            id=str(panel.get('id') or uuid4().hex), name=str(panel.get('name') or f'Panel {panel_index + 1}')[:80],
            blocks=clean_blocks, blockSize=max(.001, float(panel.get('blockSize', clean_blocks[0][3]))),
            thickness=max(.02, min(4, float(panel.get('thickness', .2)))),
            spacing=max(0, min(.8, float(panel.get('spacing', 0)))),
            material=str(panel.get('material') or 'Glazed Ceramic')[:80],
            roughness=max(0, min(1, float(panel.get('roughness', .62)))),
            metallic=max(0, min(1, float(panel.get('metallic', 0)))),
            opacity=max(.05, min(1, float(panel.get('opacity', 1)))),
            dimensions=[float(v) for v in panel.get('dimensions', [0, 0, 0])][:3],
            transform=dict(position=position, rotation=rotation, scale=max(.05, min(20, scale))),
        ))
    asset_type = ('reconstructed_voxel_object' if payload.get('type') == 'reconstructed_voxel_object'
                  else 'panel_assembly' if len(clean_panels) > 1 else 'block_panel')
    result = dict(type=asset_type, name=str(payload.get('name') or asset_type.replace('_', ' ').title())[:80],
                source=payload.get('source'), source_object=payload.get('source_object'),
                panels=clean_panels, block_count=total,
                dimensions=str(payload.get('dimensions') or ''), generation_status='ready')
    if asset_type == 'reconstructed_voxel_object':
        result['cubes'] = clean_panels[0]['blocks']
        result['mesh_ref'] = payload.get('mesh_ref')
        result['note'] = 'Voxelized from a cached reconstructed mesh; unseen surfaces remain inferred.'
    return result


def local_payload_code(payload, script_path, target):
    """Use a checked local payload so large scene data never enters an MCP request."""
    data = json.dumps(dict(config=payload, script=Path(script_path).read_text(encoding='utf-8')),
                      separators=(',', ':'), allow_nan=False).encode()
    atomic_bytes(target, data)
    digest = hashlib.sha256(data).hexdigest()
    return ('import json,hashlib\nfrom pathlib import Path\n'
            + '_p=Path(' + repr(str(target.resolve())) + ')\n_b=_p.read_bytes()\n'
            + 'if hashlib.sha256(_b).hexdigest()!=' + repr(digest)
            + ': raise RuntimeError("Asset transfer snapshot changed. Retry sending.")\n'
            + '_r=json.loads(_b)\nconfig=_r["config"]\n'
            + 'exec(compile(_r["script"],"ImmersiveTheatreAsset","exec"),globals())\n')


def blender_code_for_asset(asset):
    if asset.get('type') == 'reconstruction' and asset.get('mesh_ref'):
        job = BASE / 'exports' / Path(asset['mesh_ref']).parent
        return build_import_code(job)
    if asset.get('type') == 'color_sculpture' and asset.get('cubes'):
        cubes = [dict(id=f'{asset["id"]}_{index:04d}', position=cube[:3], edge=cube[3], color=cube[4])
                 for index, cube in enumerate(asset['cubes'])]
        payload = dict(asset_id=asset['id'], source_id=asset.get('source'), cubes=cubes)
        target = project_media('blender', asset['id'] + '-cubes.json')
        return local_payload_code(payload, BASE / 'blender_asset_cubes.py', target)
    if asset.get('type') in ('block_panel', 'panel_assembly', 'reconstructed_voxel_object'):
        payload = dict(asset_id=asset['id'], name=asset.get('name'), type=asset.get('type'),
                       panels=asset.get('panels', []), cubes=asset.get('cubes', []),
                       realize_instances=True)
        target = project_media('blender', asset['id'] + '-voxel.json')
        return local_payload_code(payload, BASE / 'blender_voxel_asset.py', target)
    if asset.get('type') in ('cutout', 'color_poster') and asset.get('image_ref'):
        from blender_controls import build_code
        path = BASE / asset['image_ref']
        return build_code([dict(path=str(path), source_path=str(path))], layout='Row', height=3,
                          spacing=0, depth=0)
    raise ValueError('This asset has no Blender-ready output yet.')


def transfer_asset_to_blender(asset):
    from blender_controls import _send
    return asyncio.run(_send(blender_code_for_asset(asset), lambda message: logger.info(message)))


def transfer_theatre_to_blender():
    timestamp = datetime.now().strftime('%Y%m%d-%H%M%S')
    world = project.get('world', {})
    environment_id = world.get('active_environment', 'grand-theatre')
    environment = world.get('environments', {}).get(environment_id, world)
    slug = 'chinese_opera_house' if environment_id == 'chinese-opera-house' else 'grand_theatre'
    target_scene = BASE / 'exports' / 'blender' / f'immersive_{slug}_{project["id"][:8]}_{timestamp}.blend'
    used = {item.get('asset') for item in environment.get('instances', [])}
    payload = dict(project_id=project['id'], environment_id=environment_id,
                   instances=environment.get('instances', []),
                   assets=[asset for asset in project.get('assets', []) if asset.get('id') in used],
                   blend_path=str(target_scene), preview_path=str(target_scene.with_suffix('.png')))
    snapshot = project_media('blender', f'theatre-{timestamp}.json')
    code = local_payload_code(payload, BASE / 'blender_voxel_scene.py', snapshot)
    from blender_controls import _send
    return asyncio.run(_send(code, lambda message: logger.info(message)))


def materialize_extracted_objects(force=False):
    """Create bounded transparent PNG inputs for the installed 3D runtime."""
    prepared = []
    for obj in project.get('collage', {}).get('objects', []):
        mask_url = obj.get('mask')
        source_id = obj.get('source')
        if not mask_url or source_id not in rows:
            continue
        target = project_media('inputs', obj['id'] + '.png')
        try:
            if force or not target.exists():
                header, encoded = mask_url.split(',', 1)
                if ';base64' not in header:
                    continue
                mask = Image.open(BytesIO(base64.b64decode(encoded))).convert('L')
                with Image.open(image_path(rows[source_id], {})) as original:
                    image = ImageOps.exif_transpose(original).convert('RGBA')
                if mask.size != image.size:
                    mask = mask.resize(image.size, Image.Resampling.NEAREST)
                image.putalpha(mask)
                bounds = image.getbbox()
                if not bounds:
                    continue
                image = image.crop(bounds)
                image.thumbnail((1024, 1024), Image.Resampling.LANCZOS)
                stream = BytesIO()
                image.save(stream, 'PNG', optimize=True)
                atomic_bytes(target, stream.getvalue())
            prepared.append(dict(id=obj['id'], path=str(target), title=obj.get('name', 'Extracted object'),
                                 source_id=source_id, prepared=True))
        except (OSError, ValueError, TypeError):
            continue
    return prepared


def sync_cutout_assets():
    """Persist web cutouts as stable assets, separate from optional full meshes."""
    prepared = materialize_extracted_objects(force=True)
    existing = {item.get('source_object'): item for item in project.get('assets', [])
                if item.get('type') == 'cutout' and item.get('source_object')}
    objects = {item.get('id'): item for item in project.get('collage', {}).get('objects', [])}
    for item in prepared:
        obj = objects.get(item['id'], {})
        target = Path(item['path'])
        asset = existing.get(item['id'])
        values = dict(name=obj.get('name') or item['title'], source=item['source_id'],
                      source_object=item['id'], type='cutout', generation_status='ready',
                      image_ref=str(target.relative_to(BASE).as_posix()))
        if asset:
            asset.update(values)
        else:
            project['assets'].append(dict(id='cutout_' + item['id'],
                                          created=datetime.now().isoformat(timespec='seconds'), **values))
    return prepared


def sync_reconstructed_assets():
    known = {asset.get('mesh_ref') for asset in project.get('assets', [])}
    changed = False
    for ref, info in cached_meshes().items():
        if info.get('kind') != 'reconstruction' or ref in known:
            continue
        job = BASE / 'exports' / Path(ref).parent
        request = read_ai_json(job / 'request.json', {})
        source = request.get('source', {})
        project['assets'].append(dict(
            id=uuid4().hex, type='reconstruction', name=source.get('title') or 'Reconstructed object',
            source=source.get('source_id') or source.get('id'), mesh_ref=ref,
            created=datetime.now().isoformat(timespec='seconds'),
            note='Full 3D form inferred by TripoSR; unseen surfaces are inferred, not measured.'))
        known.add(ref)
        changed = True
    if changed:
        persist()

def flush():
    if not st.session_state.dirty:
        return
    try:
        save_project(project)
        st.session_state.dirty = False
        st.session_state.pop('save_error', None)
    except (OSError, ValueError) as exc:
        if st.session_state.get('save_error') != str(exc):
            logger.warning('Project save failed: %s', exc)
        st.session_state.save_error = str(exc)


def consume(kind):
    """Consume each browser commit once. Pointer motion stays inside the editor."""
    event = st.session_state.get(f'{kind}-{epoch}')
    if not isinstance(event, dict) or event.get('epoch') != epoch:
        return None
    event_id = event.get('event_id')
    if event_id:
        seen_key = f'{kind}-received-events-{epoch}'
        seen = list(st.session_state.get(seen_key, []))
        if event_id in seen:
            return None
        seen.append(event_id)
        st.session_state[seen_key] = seen[-240:]
    else:
        if event.get('seq', 0) <= st.session_state.get(f'{kind}-received', 0):
            return None
        st.session_state[f'{kind}-received'] = event['seq']
    if kind == 'gallery':
        image_id = event.get('image')
        if isinstance(event.get('selected'), list):
            project['selected'] = [key for key in dict.fromkeys(event['selected']) if key in rows]
        selected_image = image_id if image_id in project['selected'] else (
            project['selected'][0] if project['selected'] else None)
        if selected_image in rows:
            project['active_image'] = selected_image
        if event.get('process_selected'):
            created = failed = 0
            settings = project['color_settings']
            existing = {item.get('batch_key') for item in project.get('assets', [])}
            for image_id in project['selected'][:12]:
                try:
                    path = image_path(rows[image_id], {})
                    modified = path.stat().st_mtime_ns
                    batch_key = f'{image_id}:{modified}:{settings["count"]}:{settings["contrast"]}:{settings["depth"]}'
                    if batch_key in existing:
                        continue
                    scene = color_scene(str(path), modified, **settings)
                    if not scene.get('cubes'):
                        failed += 1
                        continue
                    project['assets'].append(dict(
                        id=uuid4().hex, type='color_sculpture',
                        name=f'{rows[image_id]["group"]} Color Sculpture', source=image_id,
                        created=datetime.now().isoformat(timespec='seconds'),
                        generation_status='ready', batch_key=batch_key,
                        cubes=scene['cubes'], span=scene.get('span')))
                    existing.add(batch_key)
                    created += 1
                except (OSError, ValueError, TypeError):
                    failed += 1
            st.session_state.asset_notice = f'Batch complete: {created} new color assets, {failed} failed, {min(len(project["selected"]), 12)-created-failed} already available.'
        if event.get('goto') == 'Color Composition' and selected_image in rows:
            project['color_source'] = selected_image
            st.session_state.navigate_to = 'Color Composition'
        elif event.get('goto') in ('Object to 3D', 'Object Creation') and selected_image in rows:
            project['material_source'] = selected_image
            st.session_state.navigate_to = 'Object Creation'
    elif kind == 'color':
        selected_source = event.get('select_source')
        if selected_source in project.get('selected', []) and selected_source in rows:
            project['color_source'] = selected_source
        project['color_camera'] = event.get('camera')
        if event.get('scene', {}).get('cubes'):
            project.setdefault('color_snapshot', {})['scene'] = event['scene']
        action = event.get('save')
        scene = event.get('scene') or project.get('color_snapshot', {}).get('scene')
        if action in ('sculpture', 'poster') and scene and scene.get('cubes'):
            asset_id = uuid4().hex
            asset = dict(id=asset_id, type='color_' + action,
                         name=('Color Sculpture' if action == 'sculpture' else 'Color Poster'),
                         source=project['color_source'], created=datetime.now().isoformat(timespec='seconds'))
            if action == 'sculpture':
                asset['cubes'] = scene['cubes']
                asset['span'] = scene.get('span')
            else:
                target = project_media('posters', asset_id + '.png')
                save_data_url(event.get('poster'), target)
                asset['image_ref'] = str(target.relative_to(BASE).as_posix())
            project['assets'].append(asset)
            st.session_state.asset_notice = f'{asset["name"]} saved to the shared asset tray.'
    elif kind == 'object':
        project['collage'] = event['state']
        remove_source = event.get('remove_source')
        if remove_selected_source(project, remove_source, rows):
            st.session_state.object_notice = 'Photo removed from the selected workspace. Extracted and generated work was preserved.'
        incoming_world = event.get('world_state')
        if isinstance(incoming_world, dict) and (
                isinstance(incoming_world.get('environments'), dict)
                or isinstance(incoming_world.get('instances'), list)):
            # Object Creation and the final first-person theatre share the same
            # environment records; each environment keeps independent placement
            # and camera state while the Chest remains project-wide.
            previous_world = project.get('world', {})
            updated_environment = (event.get('world_update') or {}).get('environment_id')
            normalized = merge_world(previous_world, incoming_world, updated_environment)
            # Album media and recordings are server-owned. A browser frame can
            # briefly hold an older list after a capture, so never let that stale
            # client copy erase newly persisted media entries.
            normalized['album'] = list(previous_world.get('album', []))
            normalized['recordings'] = list(previous_world.get('recordings', []))
            project['world'] = normalized
        photo = event.get('photo')
        if photo:
            try:
                photo_id = uuid4().hex
                target = project_media('album', photo_id + '.png')
                save_data_url(photo.get('image'), target)
                project['world'].setdefault('album', []).append(dict(
                    id=photo_id, image_ref=str(target.relative_to(BASE).as_posix()),
                    timestamp=datetime.now().isoformat(timespec='seconds'),
                    zoom=photo.get('zoom', 1), camera=photo.get('camera')))
                st.session_state.pop('media_warning', None)
            except (OSError, ValueError, TypeError):
                st.session_state.media_warning = 'The open theatre view could not be saved. The project remains usable.'
        saved_asset = None
        payload = event.get('save_asset')
        if payload:
            try:
                values = normalize_voxel_asset(payload)
                requested = event.get('update_asset')
                saved_asset = next((item for item in project['assets']
                                    if item.get('id') == requested and item.get('type') in ('block_panel', 'panel_assembly', 'reconstructed_voxel_object')), None)
                if saved_asset is None:
                    asset_id = uuid4().hex
                    saved_asset = dict(id=asset_id, created=datetime.now().isoformat(timespec='seconds'))
                    project['assets'].append(saved_asset)
                else:
                    asset_id = saved_asset['id']
                preview_ref = saved_asset.get('image_ref')
                if payload.get('preview'):
                    target = project_media('asset-previews', asset_id + '.png')
                    save_data_url(payload['preview'], target)
                    preview_ref = str(target.relative_to(BASE).as_posix())
                saved_asset.update(values)
                if preview_ref:
                    saved_asset['image_ref'] = preview_ref
                saved_asset['updated'] = datetime.now().isoformat(timespec='seconds')
                project['collage']['saved_asset'] = asset_id
                source_object = saved_asset.get('source_object')
                generated_object = next((item for item in project['collage'].get('objects', [])
                                         if item.get('id') == source_object), None)
                if generated_object is not None:
                    generated_object['generated_asset'] = asset_id
                    generated_object['generation_status'] = 'ready'
                st.session_state.asset_notice = (f'{saved_asset["name"]} updated in the Asset Chest.' if requested
                                                  else f'{saved_asset["name"]} saved to the Asset Chest.')
            except (OSError, ValueError, TypeError) as exc:
                st.session_state.media_warning = f'Voxel asset could not be saved: {exc}'
        try:
            sync_cutout_assets()
        except (OSError, ValueError, TypeError) as exc:
            st.session_state.media_warning = f'Cutout asset update failed: {exc}'
        if event.get('send_after_save') and saved_asset:
            try:
                result = transfer_asset_to_blender(saved_asset)
                st.session_state.blender_notice = ('success',
                    f'{saved_asset["name"]} updated in {result.get("collection", "Blender")} '
                    f'({result.get("created", 0)} created, {result.get("reused", 0)} reused).')
            except Exception as exc:
                st.session_state.blender_notice = ('error', f'Blender transfer is pending: {exc}')
        direct_blender = event.get('send_blender')
        if direct_blender:
            asset = next((item for item in project.get('assets', []) if item.get('id') == direct_blender), None)
            try:
                if asset is None:
                    raise ValueError('The requested asset no longer exists.')
                result = transfer_asset_to_blender(asset)
                st.session_state.blender_notice = ('success',
                    f'{asset["name"]} updated in {result.get("collection", "Blender")} '
                    f'({result.get("created", 0)} created, {result.get("reused", 0)} reused).')
            except Exception as exc:
                st.session_state.blender_notice = ('error', f'Blender transfer is pending: {exc}')
    elif kind == 'world':
        previous_world = project.get('world', {})
        previous_album_items = list(previous_world.get('album', []))
        previous_recordings = list(previous_world.get('recordings', []))
        previous_album = {item.get('id'): item for item in previous_album_items}
        incoming_world = event['state']
        updated_environment = (event.get('world_update') or {}).get('environment_id')
        project['world'] = merge_world(previous_world, incoming_world, updated_environment)
        project['world']['album'] = previous_album_items
        project['world']['recordings'] = previous_recordings
        delete_photo = event.get('delete_photo')
        if delete_photo in previous_album:
            photo = previous_album[delete_photo]
            try:
                album_root = project_media('album').resolve()
                target = (BASE / photo['image_ref']).resolve()
                if target.parent != album_root or target.suffix.casefold() != '.png':
                    raise ValueError('The photograph is outside the managed album directory.')
                target.unlink(missing_ok=True)
                project['world']['album'] = [item for item in previous_album_items
                                             if item.get('id') != delete_photo]
                st.session_state.pop('media_warning', None)
                st.session_state.photo_notice = 'Photograph deleted from the project album.'
            except (OSError, KeyError, TypeError, ValueError) as exc:
                # Preserve the album entry when managed-file deletion fails.
                project['world']['album'] = previous_album_items
                st.session_state.media_warning = f'The photograph was not deleted: {exc}'
        photo = event.get('photo')
        if photo:
            try:
                photo_id = uuid4().hex
                target = project_media('album', photo_id + '.png')
                save_data_url(photo.get('image'), target)
                project['world']['album'].append(dict(
                    id=photo_id, image_ref=str(target.relative_to(BASE).as_posix()),
                    timestamp=datetime.now().isoformat(timespec='seconds'),
                    zoom=photo.get('zoom', 1), camera=photo.get('camera')))
                st.session_state.pop('media_warning', None)
            except (OSError, ValueError, TypeError):
                st.session_state.media_warning = 'The photograph could not be saved. The project remains usable.'
        recording = event.get('recording')
        if recording:
            try:
                recording_id = uuid4().hex
                target = project_media('recordings', recording_id + '.webm')
                save_webm_data_url(recording.get('data'), target)
                project['world'].setdefault('recordings', []).append(dict(
                    id=recording_id, media_ref=str(target.relative_to(BASE).as_posix()),
                    timestamp=datetime.now().isoformat(timespec='seconds')))
                st.session_state.pop('media_warning', None)
            except (OSError, ValueError, TypeError) as exc:
                logger.warning('View recording save failed: %s', exc)
                st.session_state.media_warning = f'The view recording could not be saved ({exc}). The project remains usable.'
        update = event.get('asset_update')
        if update:
            asset = next((item for item in project['assets'] if item['id'] == update.get('id')), None)
            if asset and update.get('name', '').strip():
                asset['name'] = update['name'].strip()[:80]
        delete_asset = event.get('delete_asset')
        if delete_asset:
            project['assets'] = [item for item in project.get('assets', [])
                                 if item.get('id') != delete_asset]
            for environment in project['world'].get('environments', {}).values():
                environment['instances'] = [item for item in environment.get('instances', [])
                                            if item.get('asset') != delete_asset]
                if not any(item.get('id') == environment.get('active')
                           for item in environment['instances']):
                    environment['active'] = None
        request = event.get('send_blender')
        if request:
            asset = next((item for item in project['assets'] if item.get('id') == request), None)
            try:
                if not asset:
                    raise ValueError('The requested asset no longer exists.')
                result = transfer_asset_to_blender(asset)
                st.session_state.blender_notice = ('success',
                    f'{asset["name"]} updated in {result.get("collection", "Blender")} '
                    f'({result.get("created", 0)} created, {result.get("reused", 0)} reused).')
            except Exception as exc:
                st.session_state.blender_notice = ('error', f'Blender transfer is pending: {exc}')
        if event.get('send_blender_scene'):
            try:
                result = transfer_theatre_to_blender()
                st.session_state.blender_notice = ('success',
                    f'Voxel theatre saved to {result.get("blend_path", "a versioned Blender scene")} '
                    f'with {result.get("placed_instances", 0)} placed instances.')
            except Exception as exc:
                st.session_state.blender_notice = ('error', f'Voxel theatre Blender export is pending: {exc}')
    persist()
    flush()
    return event

def warn_save():
    if 'save_error' in st.session_state:
        st.error('Project changes are waiting to be saved. Check access to the exports folder.')
        st.download_button(
            'Download Recovery Project',
            data=json.dumps(project, ensure_ascii=False, indent=2),
            file_name=f'{project["id"]}-recovery.json',
            mime='application/json',
            key=f'recovery-{project["id"]}',
        )
    if 'media_warning' in st.session_state:
        st.warning(st.session_state.media_warning)
    if 'photo_notice' in st.session_state:
        st.success(st.session_state.pop('photo_notice'))


flush()
sync_reconstructed_assets()
flush()

theatre_sections = ('Search Gallery', 'Color Composition', 'Object Creation', 'Voxel Theatre')
ensure_intro_assets(frame, presets)

st.html('''
<dialog id="theatre-opening" class="museum-opening" aria-labelledby="museum-title">
  <div class="intro-scene">
    <button class="intro-skip" type="button" data-skip-intro>Skip Intro</button>
    <div class="intro-chapter" aria-hidden="true">Archive becoming space</div>

    <section class="intro-stage intro-archive" aria-label="Monochromatic image archive">
      <div class="intro-archive-wall" data-archive-wall></div>
      <div class="intro-archive-copy"><strong>A living performance archive</strong><span data-archive-count>600 photographs</span></div>
      <div class="intro-semantic-label left">Chinese Opera<small>Independent CLIP / PCA distribution</small></div>
      <div class="intro-semantic-label right">Theater<small>Independent CLIP / PCA distribution</small></div>
    </section>

    <section class="intro-stage intro-chromatic" aria-label="Chromatic particle installation">
      <div class="intro-chromatic-left"><div class="intro-chromatic-images" data-chromatic-images></div><span class="intro-semantic-key" data-semantic-label>Elaborate Costume</span></div>
      <div class="intro-particle-side"><canvas class="intro-particle-canvas" data-particle-canvas></canvas></div>
    </section>

    <section class="intro-stage intro-gallery" aria-label="Immersive photographic gallery">
      <div class="intro-gallery-world" data-gallery-world></div><div class="intro-gallery-vignette"></div>
      <div class="intro-gallery-caption">From archive to atmosphere<small>A spatial exhibition of performance images</small></div>
    </section>

    <div class="intro-stage intro-black" aria-hidden="true"></div>
    <section class="intro-stage intro-enter">
      <div class="intro-enter-panel"><p>Archive · Composition · Spatial Exhibition</p><h1 id="museum-title">Immersive<br>Theatre</h1><button type="button" data-enter-site>Enter</button></div>
    </section>
  </div>
</dialog>
<script src="/app/static/intro/intro-v20.js"></script>
''', unsafe_allow_javascript=True)

nav_buttons = ''.join(f'<button type="button" data-theatre-go="{label}">{label}</button>' for label in theatre_sections)
pending_navigation = st.session_state.pop('navigate_to', None)
st.html(f'''
<script>
(() => {{
  const root=document.documentElement;
  const opening=document.getElementById('theatre-opening');
  const go=label=>{{
    const tabs=document.querySelectorAll('.st-key-theatre-workspace [role="tab"]');
    const tab=Array.from(tabs).find(item=>item.textContent.trim()===label);
    if(!tab) return false;
    tab.click(); root.dataset.theatreSection=label;
    document.querySelector('[data-testid="stMain"]')?.scrollTo(0,0);
    return true;
  }};
  if(!window.immersiveTheatreNavigation) {{
    window.immersiveTheatreNavigation=true;
    document.addEventListener('click',event=>{{
      const label=event.target.closest('[data-theatre-go]')?.dataset.theatreGo;
      if(label) go(label);
    }});
  }}
  const requested={json.dumps(pending_navigation)};
  const initialSection=requested||'Search Gallery';
  if(requested) {{
    let attempts=0;
    const timer=setInterval(()=>{{if(go(requested)||++attempts>400)clearInterval(timer)}},25);
  }}
  // Enter must reveal the destination carried by the atomic gallery action;
  // it previously forced Search Gallery and silently undid the first click.
  window.addEventListener('immersive-theatre-enter',()=>go(initialSection),{{once:true}});
  window.ImmersiveTheatreIntro?.mount?.();
}})();
</script>
''', unsafe_allow_javascript=True)

with st.container(key='theatre-workspace'):
    masthead, project_menu = st.columns([5, 1], vertical_alignment='center')
    with masthead:
        st.html(f'<header class="theatre-masthead"><div><span>Virtual exhibition</span><h1>{APP_TITLE}</h1></div>'
                f'<nav aria-label="Primary">{nav_buttons}</nav></header>')

    with project_menu.popover('Projects', width='stretch'):
        controls = st.columns([3, 1, 1])
        files = sorted(DIRECTORY.glob('*.json'), key=lambda p: p.stat().st_mtime, reverse=True)
        projects = {project['id']: project['name']}
        for file in files:
            try:
                projects.setdefault(file.stem, open_project(file.stem)['name'])
            except (OSError, ValueError, KeyError):
                continue
        chosen = controls[0].selectbox('Saved project', list(projects),
                                       format_func=lambda key: f'{projects[key]} · {key[:6]}', key=f'projects-{epoch}')
        if controls[1].button('Open Project', disabled=chosen == project['id'] or st.session_state.dirty):
            try:
                activate(open_project(chosen))
                st.rerun()
            except (OSError, ValueError):
                st.error('This project could not be opened.')
        if controls[2].button('New Project', disabled=st.session_state.dirty):
            activate(new_project())
            st.rerun()
        if st.session_state.dirty and st.button('Retry Save'):
            flush()
        name = st.text_input('Project name', project['name'], max_chars=80, key=f'name-{epoch}').strip()
        if name and name != project['name']:
            project['name'] = name
            persist()
        st.caption('Autosaved locally after edits.')
    warn_save()

    gallery_tab, color_tab, object_tab, world_tab = st.tabs(theatre_sections)

    @st.fragment
    def render_gallery():
        event = consume('gallery')
        if event and event.get('goto'):
            st.rerun(scope='app')
        if notice := st.session_state.pop('asset_notice', None):
            st.info(notice)
        st.html('<section class="gallery-heading"><p>Search Gallery</p><h2>Find an image.<br>Begin an exhibition.</h2></section>')
        prompts = st.pills('Suggested prompts', ['embroidered costume', 'stage curtain', 'opera headdress',
                                                  'scenic backdrop', 'ritual object'], key=f'prompts-{epoch}')
        with st.form('archive-search'):
            fields = st.columns([5, 2, 1])
            keyword = fields[0].text_input('Keyword', value=prompts or st.session_state.get('query', ''),
                                           placeholder='Search the performance archive')
            groups = fields[1].multiselect('Collections', ['Chinese Opera', 'Theater'],
                                           default=['Chinese Opera', 'Theater'])
            submit = fields[2].form_submit_button('Search', type='primary', width='stretch')
        if submit or (prompts and prompts != st.session_state.get('query')):
            query = (prompts or keyword).strip()
            st.session_state.pop('rank', None)
            st.session_state.query = query
            if query:
                try:
                    with st.spinner('Searching the archive…'):
                        st.session_state.rank = matrix @ text_vectors((query,))[0]
                except (OSError, RuntimeError, ValueError, ImportError):
                    saved = next((scores for term, scores in presets.items() if term.casefold() == query.casefold()), None)
                    if saved is not None:
                        st.session_state.rank = frame.id.map(saved).to_numpy()
        query = st.session_state.get('query', '')
        results = frame[frame.group.isin(groups)]
        if query:
            if 'rank' in st.session_state:
                results = results.assign(rank=st.session_state.rank[results.index]).dropna(subset=['rank'])
                results = results.sort_values('rank', ascending=False, kind='stable')
            else:
                phrase = query.casefold()
                results = results[results.filename.str.casefold().str.contains(phrase, regex=False)
                                  | results.title.str.casefold().str.contains(phrase, regex=False)]
        records = []
        for index, row in enumerate(results.head(30).to_dict('records'), 1):
            try:
                records.append(dict(id=row['id'], title=f'{row["group"]} Archive Work {index:02d}',
                                    source=row['group'], image=source(row, 520, True)))
            except OSError:
                continue
        st.caption(f'{len(results)} archive results · {len(project["selected"])} selected across searches')
        editor(kind='gallery', epoch=epoch, items=records, selected=project['selected'],
               active=project.get('active_image'), key=f'gallery-{epoch}')

    with gallery_tab:
        render_gallery()

    @st.fragment
    def render_colors():
        event = consume('color')
        if event and (event.get('save') or event.get('select_source')):
            st.rerun(scope='app')
        if notice := st.session_state.pop('asset_notice', None):
            st.info(notice)
        color_id = project['color_source']
        selected_sources = [key for key in project.get('selected', []) if key in rows]
        selected_images = []
        if selected_sources:
            for preview_id in selected_sources:
                try:
                    selected_images.append(dict(
                        id=preview_id,
                        name=f'{rows[preview_id]["group"]} · {rows[preview_id]["filename"]}',
                        image=source(rows[preview_id], 220, True),
                    ))
                except OSError as exc:
                    st.error(f'Could not load {preview_id}: {exc}')
            if color_id not in selected_sources:
                color_id = selected_sources[0]
            if color_id != project.get('color_source'):
                project['color_source'] = color_id
                persist()
        if not selected_sources:
            st.info('Select at least one image.')
        elif color_id not in rows:
            st.error(f'The selected image ID could not be resolved: {color_id}')
        else:
            old = project['color_settings']
            with st.form(f'color-settings-{epoch}'):
                settings = st.columns([1, 1, 1, 1])
                count = settings[0].slider('Color Count', 2, 16, old['count'])
                contrast = settings[1].select_slider('Size Contrast (Edge Length)', options=CONTRASTS,
                                                     value=old['contrast'] if old['contrast'] in CONTRASTS else 8, format_func=lambda x: f'{x}×')
                depth = settings[2].slider('Composition Depth', .0, .8, old['depth'], .02)
                settings[3].form_submit_button('Regenerate Composition', type='primary')
            new = dict(count=count, contrast=contrast, depth=depth)
            try:
                path = image_path(rows[color_id], {})
                modified = path.stat().st_mtime_ns
                generated = color_scene(str(path), modified, **new)
                snapshot = project.get('color_snapshot', {})
                if new != old or (snapshot.get('source'), snapshot.get('modified'), snapshot.get('layout_version')) != (color_id, modified, 3):
                    project['color_settings'] = new
                    project['color_snapshot'] = dict(source=color_id, modified=modified, layout_version=3, scene=generated)
                    snapshot = project['color_snapshot']
                    persist()
                scene = snapshot.get('scene', generated)
                editor(kind='color', epoch=epoch, source_id=color_id, scene=scene,
                       image=source(rows[color_id], 640, True), camera=project['color_camera'],
                       selected_images=selected_images, active_source=color_id,
                       assets=shared_asset_payload(), key=f'color-{epoch}')
            except OSError:
                st.warning('The source image is unavailable.')
                snapshot = project.get('color_snapshot', {})
                if snapshot.get('source') == color_id:
                    editor(kind='color', epoch=epoch, source_id=color_id, scene=snapshot['scene'],
                           image=None, camera=project['color_camera'], selected_images=selected_images,
                           active_source=color_id, assets=shared_asset_payload(), key=f'color-{epoch}')
        flush()
        warn_save()


    @st.fragment
    def render_objects():
        event = consume('object')
        if event and event.get('save_asset'):
            # Asset Chest data is shared by Object Creation and Voxel Theatre.
            # Refresh the full workspace so every mounted component receives the
            # new stable asset immediately instead of keeping a stale tab payload.
            st.rerun(scope='app')
        if notice := st.session_state.pop('asset_notice', None):
            st.success(notice)
        if notice := st.session_state.pop('blender_notice', None):
            (st.success if notice[0] == 'success' else st.warning)(notice[1])
        if notice := st.session_state.pop('object_notice', None):
            st.success(notice)
        collage = project['collage']
        material_id = project['material_source']
        selected_sources = [key for key in project.get('selected', []) if key in rows]
        if selected_sources:
            if material_id not in selected_sources:
                material_id = selected_sources[0]
            if material_id != project.get('material_source'):
                project['material_source'] = material_id
                persist()
        object_sources = {obj['source'] for obj in collage['objects']}
        needed = [key for key in dict.fromkeys([*selected_sources, *object_sources, material_id]) if key in rows]
        images = {}
        image_errors = []
        for key in needed:
            try:
                images[key] = source(rows[key], 640, True)
            except OSError as exc:
                image_errors.append(f'{key}: {exc}')
        if not selected_sources:
            st.info('Select at least one image.')
        for message in image_errors:
            st.error(f'Could not load source image {message}')
        suggestion = None
        if event and event.get('suggest'):
            obj = next((o for o in collage['objects'] if o['id'] == event['suggest']), None)
            if obj and obj.get('mask') and obj['source'] in images:
                suggestion = dict(id=obj['id'], mask=obj['mask'], seq=event['seq'])
                try:
                    suggestion['result'] = suggest(images[obj['source']], obj['mask'], material_names)
                except (OSError, RuntimeError, ValueError, ImportError):
                    suggestion['error'] = 'Visual suggestions are unavailable.'
        compatible_map = cached_meshes()
        compatible = [ref for ref, info in compatible_map.items()
                      if info.get('kind') == 'reconstruction' and info.get('source') in (material_id, *object_sources)]
        meshes = {ref: read_mesh(ref) for ref in compatible}
        source_names = {key: f'{rows[key]["group"]} · {rows[key]["filename"]}' for key in needed}
        editor(kind='object', epoch=epoch, source_id=material_id, selected_ids=selected_sources,
               source_names=source_names, images=images, state=collage, world=project['world'],
               meshes=meshes, compatible=compatible, suggestion=suggestion,
               assets=shared_asset_payload(), key=f'object-{epoch}')
        st.caption('Primary workflow: painted cutout → Block Panel → Panel Assembly. Cached full reconstructions remain separate and may be voxelized or sent to Blender without being mislabelled as panels.')
        flush()
        warn_save()

    @st.fragment
    def render_world():
        consume('world')
        if notice := st.session_state.pop('blender_notice', None):
            (st.success if notice[0] == 'success' else st.warning)(notice[1])
        compatible = cached_meshes()
        mesh_refs = {asset.get('mesh_ref') for asset in project['assets'] if asset.get('mesh_ref')}
        meshes = {ref: read_mesh(ref) for ref in mesh_refs if ref in compatible}
        asset_payload = shared_asset_payload()
        album = []
        for photo in project['world'].get('album', []):
            item = dict(photo)
            try:
                item['image'] = media_url(BASE / photo['image_ref'])
            except OSError:
                item['image'] = None
            album.append(item)
        editor(kind='world', epoch=epoch, state=project['world'], assets=asset_payload,
               meshes=meshes, album=album, key=f'world-{epoch}')
        flush()
        warn_save()


    with color_tab:
        render_colors()
    with object_tab:
        render_objects()
    with world_tab:
        render_world()
    flush()
