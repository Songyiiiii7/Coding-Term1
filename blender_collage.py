# Executed inside Blender by the official execute_blender_code MCP tool.
import bpy
import math
import os
from mathutils import Quaternion

if bpy.context.mode != 'OBJECT':
    raise RuntimeError('Switch Blender to Object Mode before updating the collage.')
normalize = lambda p: os.path.normcase(os.path.realpath(bpy.path.abspath(p)))
loaded = []
for path in config['paths']:
    if not os.path.isfile(path):
        raise RuntimeError('Image is missing on the Blender machine: ' + path)
    image = bpy.data.images.load(path, check_existing=True)
    w, h = image.size
    if not w or not h:
        raise RuntimeError('Cannot read image: ' + path)
    loaded.append((path, image, config['height'] * w / h))

collection = bpy.data.collections.get('Stage_Atlas_Collage')
if collection and (collection.library or collection.name not in bpy.context.scene.collection.children):
    raise RuntimeError('Stage_Atlas_Collage must be a local collection directly linked to the active scene.')
if collection is None:
    collection = bpy.data.collections.new('Stage_Atlas_Collage')
    bpy.context.scene.collection.children.link(collection)

# Only source-tagged planes in this collection belong to the collage.
existing = {}
for obj in collection.objects:
    if obj.type == 'MESH' and obj.get('source_path'):
        existing.setdefault(normalize(obj.get('original_source_path', obj['source_path'])), []).append(obj)
for group in existing.values():
    for obj in group:
        if len(obj.users_collection) != 1 or obj.library or obj.parent or obj.modifiers or obj.constraints or obj.animation_data:
            raise RuntimeError('Collage plane has external links or custom behavior: ' + obj.name)

height, gap, depth = config['height'], config['spacing'], config['depth']
count = len(loaded)
widths = [entry[2] for entry in loaded]
positions = []
if config['layout'] == 'Grid':
    columns = math.ceil(math.sqrt(count))
    rows = math.ceil(count / columns)
    for start in range(0, count, columns):
        row_widths = widths[start:start + columns]
        x = -(sum(row_widths) + gap * (len(row_widths) - 1)) / 2
        for width in row_widths:
            positions.append((x + width / 2, (rows - 1 - start // columns) * (height + gap) + height / 2))
            x += width + gap
else:
    x = -(sum(widths) + gap * (count - 1)) / 2
    for width in widths:
        positions.append((x + width / 2, height / 2))
        x += width + gap

created, reused, active = 0, 0, []
half_span = max((sum(widths) + gap * (count - 1)) / 2, 0.001)
for index, ((path, image, width), (x, z)) in enumerate(zip(loaded, positions)):
    source = config.get('sources', {}).get(path, path)
    matches = existing.get(normalize(source), [])
    if matches:
        obj = matches[0]
        reused += 1
        if obj.data.users > 1:
            obj.data = obj.data.copy()
        mesh = obj.data
        mesh.clear_geometry()
    else:
        mesh = bpy.data.meshes.new('Stage_Atlas_Plane')
        obj = bpy.data.objects.new('Stage_Atlas_' + os.path.splitext(os.path.basename(path))[0], mesh)
        collection.objects.link(obj)
        created += 1
    mesh.from_pydata([(-width/2,0,-height/2),(width/2,0,-height/2),(width/2,0,height/2),(-width/2,0,height/2)], [], [(0,1,2,3)])
    mesh.update()
    uv = mesh.uv_layers.active or mesh.uv_layers.new(name='UVMap')
    for loop, coord in zip(uv.data, [(0,0),(1,0),(1,1),(0,1)]):
        loop.uv = coord
    mat = next((m for m in mesh.materials if m and m.get('stage_atlas_material')), None)
    if mat is None:
        mat = bpy.data.materials.new('Stage_Atlas_Image')
    elif mat.users > 1:
        mat = mat.copy()
    mat['stage_atlas_material'] = True
    mat.use_nodes = True
    nodes = mat.node_tree.nodes
    nodes.clear()
    texture = nodes.new('ShaderNodeTexImage')
    texture.image = image
    emission = nodes.new('ShaderNodeEmission')
    transparent = nodes.new('ShaderNodeBsdfTransparent')
    mix = nodes.new('ShaderNodeMixShader')
    output = nodes.new('ShaderNodeOutputMaterial')
    mat.node_tree.links.new(texture.outputs['Color'], emission.inputs['Color'])
    mat.node_tree.links.new(texture.outputs['Alpha'], mix.inputs[0])
    mat.node_tree.links.new(transparent.outputs[0], mix.inputs[1])
    mat.node_tree.links.new(emission.outputs[0], mix.inputs[2])
    mat.node_tree.links.new(mix.outputs[0], output.inputs['Surface'])
    if hasattr(mat, 'surface_render_method'):
        mat.surface_render_method = 'DITHERED'
    elif hasattr(mat, 'blend_method'):
        mat.blend_method = 'HASHED'
    image.alpha_mode = 'STRAIGHT'
    mesh.materials.clear()
    mesh.materials.append(mat)
    obj['source_path'] = path
    obj['original_source_path'] = source
    obj.rotation_mode = 'XYZ'
    obj.rotation_euler = (0,0,0)
    obj.scale = (1,1,1)
    # Arc curves in depth while keeping upright parallel images separated in X.
    arc = half_span * 0.35 * (1 - math.sqrt(max(0, 1 - (x / half_span)**2))) if config['layout'] == 'Arc' else 0
    obj.location = (x, arc + (depth if index % 2 else -depth), z)
    obj.hide_viewport = False
    obj.hide_render = False
    obj.hide_set(False)
    active.append(obj)

hidden = 0
for group in existing.values():
    for obj in group:
        if obj not in active:
            obj.hide_set(True)
            obj.hide_render = True
            hidden += 1
bpy.context.view_layer.update()
for obj in bpy.context.selected_objects:
    obj.select_set(False)
for obj in active:
    obj.select_set(True)
bpy.context.view_layer.objects.active = active[0]
framed = 0
for window in bpy.context.window_manager.windows:
    for area in window.screen.areas:
        if area.type == 'VIEW_3D':
            space = area.spaces.active
            space.shading.type = 'MATERIAL'
            region = next(r for r in area.regions if r.type == 'WINDOW')
            with bpy.context.temp_override(window=window, area=area, region=region):
                if space.local_view:
                    bpy.ops.view3d.localview(frame_selected=False)
                space.region_3d.view_rotation = Quaternion((1,0,0), math.pi/2)
                space.region_3d.view_perspective = 'ORTHO'
                bpy.ops.view3d.view_selected(use_all_regions=False)
                space.region_3d.view_distance *= 1.15
            framed += 1
result = dict(collection=collection.name, count=count, created=created, reused=reused, hidden=hidden,
              layout=config['layout'], warnings=[] if framed else ['No 3D viewport was available to frame.'])
