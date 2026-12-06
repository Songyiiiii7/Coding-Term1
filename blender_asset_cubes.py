"""Executed inside Blender through the official MCP connection."""
import bpy

if bpy.context.mode != 'OBJECT':
    raise RuntimeError('Switch Blender to Object Mode first.')

collection_name = 'IMMERSIVE_THEATRE_ASSETS'
collection = bpy.data.collections.get(collection_name)
if collection and (collection.library or collection.name not in bpy.context.scene.collection.children):
    raise RuntimeError(collection_name + ' must be a local collection linked to the active scene.')
if collection is None:
    collection = bpy.data.collections.new(collection_name)
    bpy.context.scene.collection.children.link(collection)

asset_id = config['asset_id']
root = next((obj for obj in collection.objects if obj.get('immersive_asset_id') == asset_id), None)
created_root = root is None
if root is None:
    root = bpy.data.objects.new('IT_Color_Sculpture_' + asset_id[:8], None)
    collection.objects.link(root)
    root['immersive_asset_id'] = asset_id
    root['source_id'] = config.get('source_id', '')
    root['generation_method'] = 'Stage Atlas deterministic color composition'

mesh = bpy.data.meshes.get('IT_Unit_Cube')
if mesh is None:
    verts = [(-.5,-.5,-.5),(.5,-.5,-.5),(.5,.5,-.5),(-.5,.5,-.5),
             (-.5,-.5,.5),(.5,-.5,.5),(.5,.5,.5),(-.5,.5,.5)]
    faces = [(3,2,1,0),(4,5,6,7),(0,1,5,4),(1,2,6,5),(2,3,7,6),(3,0,4,7)]
    mesh = bpy.data.meshes.new('IT_Unit_Cube')
    mesh.from_pydata(verts, [], faces)
    mesh.update()

def linear(value):
    value /= 255.0
    return value / 12.92 if value <= .04045 else ((value + .055) / 1.055) ** 2.4

def material(hex_color):
    name = 'IT_Color_' + hex_color.lstrip('#').upper()
    mat = bpy.data.materials.get(name)
    if mat is None:
        rgb = tuple(int(hex_color[index:index+2], 16) for index in (1, 3, 5))
        color = tuple(linear(value) for value in rgb) + (1.0,)
        mat = bpy.data.materials.new(name)
        mat.use_nodes = True
        mat.diffuse_color = color
        shader = mat.node_tree.nodes.get('Principled BSDF')
        shader.inputs['Base Color'].default_value = color
        shader.inputs['Roughness'].default_value = .58
    return mat

existing = {obj.get('immersive_cube_id'): obj for obj in collection.objects
            if obj.parent == root and obj.get('immersive_cube_id')}
created = reused = 0
live = set()
for cube in config['cubes']:
    cube_id = cube['id']
    live.add(cube_id)
    obj = existing.get(cube_id)
    if obj is None:
        obj = bpy.data.objects.new('IT_Cube_' + cube_id[-10:], mesh)
        collection.objects.link(obj)
        obj.parent = root
        obj['immersive_cube_id'] = cube_id
        created += 1
    else:
        obj.data = mesh
        reused += 1
    obj.location = cube['position']
    obj.scale = (cube['edge'],) * 3
    obj.rotation_euler = (0, 0, 0)
    obj.data = mesh
    cube_material = material(cube['color'])
    if not mesh.materials:
        mesh.materials.append(cube_material)
    obj.material_slots[0].link = 'OBJECT'
    obj.material_slots[0].material = cube_material
    obj.hide_set(False)
    obj.hide_render = False

for cube_id, obj in existing.items():
    if cube_id not in live:
        bpy.data.objects.remove(obj, do_unlink=True)

for obj in bpy.context.selected_objects:
    obj.select_set(False)
root.select_set(True)
bpy.context.view_layer.objects.active = root
result = dict(collection=collection_name, asset=asset_id, cubes=len(live),
              created=created, reused=reused, created_root=created_root,
              placement_preserved=not created_root)
