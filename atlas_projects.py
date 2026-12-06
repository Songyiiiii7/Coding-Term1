"""Versioned, atomic storage for the virtual theatre application."""
import json
import os
import re
import tempfile
from copy import deepcopy
from datetime import datetime
from uuid import uuid4

from core import BASE

DIRECTORY = BASE / 'exports' / 'compositions-v1'
PROJECT_ID = re.compile(r'[0-9a-f]{32}')
ACTIVE_PROJECT = DIRECTORY / 'active-project.txt'
ENVIRONMENT_IDS = ('grand-theatre', 'chinese-opera-house')


def environment_state(environment_id='grand-theatre'):
    """Independent mutable scene state for one architectural environment."""
    opera = environment_id == 'chinese-opera-house'
    return dict(instances=[], active=None, camera=None, editor_camera=None,
                revision=0,
                mode='explore', voxel_version=5, snap=True,
                curtains=dict(left=1 if opera else 0, right=1 if opera else 0),
                last_floor='stalls')


def world_state():
    """Shared inventory settings plus two independent theatre environments."""
    return dict(active_environment='grand-theatre', revision=0,
                environments={key: environment_state(key) for key in ENVIRONMENT_IDS},
                album=[], recordings=[], tray_open=True,
                hand=dict(sensitivity=1.0, depth_sensitivity=1.0,
                          invert_depth=False, preview=False))


def normalize_world(world):
    """Migrate the former single-theatre state without moving its placements."""
    if not isinstance(world, dict):
        world = {}
    if not isinstance(world.get('environments'), dict):
        legacy_keys = ('instances', 'active', 'camera', 'editor_camera', 'mode',
                       'voxel_version', 'snap', 'curtains', 'last_floor')
        grand = environment_state('grand-theatre')
        for key in legacy_keys:
            if key in world:
                grand[key] = world[key]
        world['environments'] = {
            'grand-theatre': grand,
            'chinese-opera-house': environment_state('chinese-opera-house'),
        }
    for environment_id in ENVIRONMENT_IDS:
        current = world['environments'].setdefault(
            environment_id, environment_state(environment_id))
        defaults = environment_state(environment_id)
        for key, value in defaults.items():
            current.setdefault(key, value)
        current.setdefault('curtains', defaults['curtains'])
        current['revision'] = max(0, int(current.get('revision', 0) or 0))
        current['voxel_version'] = max(5, current.get('voxel_version', 1))
    if world.get('active_environment') not in ENVIRONMENT_IDS:
        world['active_environment'] = 'grand-theatre'
    shared = world_state()
    for key in ('album', 'recordings', 'tray_open', 'hand'):
        world.setdefault(key, shared[key])
    world.setdefault('hand', {})
    for key, value in shared['hand'].items():
        world['hand'].setdefault(key, value)
    world['revision'] = max(0, int(world.get('revision', 0) or 0))
    return world


def merge_world(previous, incoming, updated_environment=None):
    """Merge a browser scene without allowing an older view to win.

    Perspective and first-person theatre are mounted in separate browser
    components. Each commit carries one environment revision; the server keeps
    the newest revision for each theatre independently.
    """
    current = normalize_world(deepcopy(previous))
    candidate = normalize_world(deepcopy(incoming))
    merged = deepcopy(current)
    for environment_id in ENVIRONMENT_IDS:
        old = current['environments'][environment_id]
        new = candidate['environments'][environment_id]
        old_revision = int(old.get('revision', 0) or 0)
        new_revision = int(new.get('revision', 0) or 0)
        explicit = updated_environment == environment_id
        legacy_initial = updated_environment is None and old_revision == new_revision == 0
        if new_revision > old_revision or (explicit and new_revision == old_revision == 0) or legacy_initial:
            merged['environments'][environment_id] = deepcopy(new)
    old_root_revision = int(current.get('revision', 0) or 0)
    new_root_revision = int(candidate.get('revision', 0) or 0)
    if new_root_revision >= old_root_revision:
        if candidate.get('active_environment') in ENVIRONMENT_IDS:
            merged['active_environment'] = candidate['active_environment']
        for key in ('tray_open', 'hand'):
            if key in candidate:
                merged[key] = deepcopy(candidate[key])
    merged['revision'] = max(old_root_revision, new_root_revision)
    return normalize_world(merged)


def new_project():
    return dict(version=5, id=uuid4().hex,
                name=datetime.now().strftime('Project %Y-%m-%d %H:%M') ,
                selected=[], active_image=None, color_source=None, material_source=None,
                color_settings=dict(count=8, contrast=8, depth=.16), color_camera=None,
                collage=dict(masks={}, objects=[], active=None, camera=None, snap=False,
                             hidden_showcase_assets=[], object_theatre_snap=False,
                             board=dict(pan=[0, 0], zoom=1),
                             blockify=dict(resolution=28, thickness=.22, spacing=.04, density=1,
                                           limit=1600, form='flat', palette=8,
                                           colorMode='sampled', color='#a63b35',
                                           material='Glazed Ceramic', roughness=.62,
                                           metallic=0, opacity=1, block=None),
                             panels=[], active_panel=None, saved_asset=None),
                assets=[], world=world_state())


def remove_selected_source(project, image_id, valid_ids):
    """Remove one library selection without touching derived or source media."""
    selected = project.get('selected', [])
    if image_id not in valid_ids or image_id not in selected:
        return False
    project['selected'] = [item for item in selected if item != image_id]
    project.setdefault('collage', {}).setdefault('masks', {}).pop(image_id, None)
    if project.get('material_source') == image_id:
        project['material_source'] = project['selected'][0] if project['selected'] else None
    return True


def project_path(project_id):
    if not PROJECT_ID.fullmatch(project_id):
        raise ValueError('Invalid project ID')
    return DIRECTORY / (project_id + '.json')


def save_project(project):
    DIRECTORY.mkdir(parents=True, exist_ok=True)
    target = project_path(project['id'])
    with tempfile.NamedTemporaryFile(mode='w', encoding='utf-8', dir=DIRECTORY,
                                     suffix='.tmp', delete=False) as stream:
        temporary = stream.name
        try:
            json.dump(project, stream, separators=(',', ':'), allow_nan=False)
            stream.flush()
            os.fsync(stream.fileno())
        except Exception:
            stream.close()
            os.unlink(temporary)
            raise
    try:
        os.replace(temporary, target)
    finally:
        if os.path.exists(temporary):
            os.unlink(temporary)


def set_active_project(project_id):
    """Atomically remember the last open local project for browser reconnects."""
    if not PROJECT_ID.fullmatch(project_id):
        raise ValueError('Invalid project ID')
    DIRECTORY.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(mode='w', encoding='ascii', dir=DIRECTORY,
                                     suffix='.tmp', delete=False) as stream:
        temporary = stream.name
        stream.write(project_id)
        stream.flush()
        os.fsync(stream.fileno())
    try:
        os.replace(temporary, ACTIVE_PROJECT)
    finally:
        if os.path.exists(temporary):
            os.unlink(temporary)


def open_active_project():
    project_id = ACTIVE_PROJECT.read_text(encoding='ascii').strip()
    return open_project(project_id)


def open_project(project_id):
    with project_path(project_id).open(encoding='utf-8') as stream:
        project = json.load(stream)
    if project.get('version') not in (1, 2, 3, 4, 5) or project.get('id') != project_id:
        raise ValueError('Unsupported project')
    if project['version'] == 1:
        old = project['color_settings']['contrast']
        project['color_settings']['contrast'] = (2, 4, 8, 12)[min(3, max(0, round(old*3)))]
        project['version'] = 2
    if project['version'] == 2:
        project.setdefault('active_image', project.get('color_source') or project.get('material_source'))
        project.setdefault('assets', [])
        project.setdefault('world', dict(instances=[], active=None, camera=None, mode='look', zoom=1,
                                         photo_version=1, album=[], tray_open=True))
        project['version'] = 3
    if project['version'] == 3:
        project.setdefault('collage', {})
        project['collage'].setdefault('blockify', new_project()['collage']['blockify'])
        project['collage'].setdefault('panels', [])
        project['collage'].setdefault('active_panel', None)
        project['collage'].setdefault('saved_asset', None)
        project.setdefault('world', {})
        project['world'].setdefault('voxel_version', 1)
        project['world'].setdefault('snap', True)
        project['version'] = 4
    if project['version'] == 4:
        project['world'] = normalize_world(project.get('world', {}))
        project['version'] = 5
    # Additive defaults keep older/newer partial saves recoverable without replacing
    # them with an empty project.
    project.setdefault('selected', [])
    project.setdefault('active_image', None)
    project.setdefault('assets', [])
    project.setdefault('collage', {})
    for key, value in new_project()['collage'].items():
        project['collage'].setdefault(key, value)
    project['world'] = normalize_world(project.get('world', {}))
    return project
