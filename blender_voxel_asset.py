"""Create or update an editable voxel asset from the local verified payload."""
import math
import bpy
from mathutils import Euler, Vector

asset_id = str(config['asset_id'])
safe_id = ''.join(ch if ch.isalnum() or ch in '_-' else '_' for ch in asset_id)[:64]
root_name = 'IMMERSIVE_THEATRE_ASSETS'
root = bpy.data.collections.get(root_name)
if root is None:
    root = bpy.data.collections.new(root_name)
    bpy.context.scene.collection.children.link(root)

collection_name = 'IT_Voxel_' + safe_id
old = bpy.data.collections.get(collection_name)
if old:
    for obj in list(old.objects):
        bpy.data.objects.remove(obj, do_unlink=True)
    bpy.data.collections.remove(old)
collection = bpy.data.collections.new(collection_name)
root.children.link(collection)

mesh_name = collection_name + '_SharedCube'
mesh = bpy.data.meshes.get(mesh_name) or bpy.data.meshes.new(mesh_name)
if not mesh.vertices:
    vertices = [(-.5,-.5,-.5),(.5,-.5,-.5),(.5,.5,-.5),(-.5,.5,-.5),
                (-.5,-.5,.5),(.5,-.5,.5),(.5,.5,.5),(-.5,.5,.5)]
    faces = [(0,3,2,1),(4,5,6,7),(0,1,5,4),(1,2,6,5),(2,3,7,6),(3,0,4,7)]
    mesh.from_pydata(vertices, [], faces)
    mesh.update()

materials = {}
colored_meshes = {}
def material_for(hex_color, roughness=.62, metallic=0.0, opacity=1.0):
    key = (hex_color.upper(), round(roughness,3), round(metallic,3), round(opacity,3))
    if key in materials:
        return materials[key]
    name = 'IT_' + key[0][1:] + '_' + str(abs(hash(key)) % 10000)
    material = bpy.data.materials.get(name) or bpy.data.materials.new(name)
    rgb = tuple(int(key[0][i:i+2],16)/255 for i in (1,3,5))
    material.diffuse_color = (*rgb, opacity)
    material.use_nodes = True
    bsdf = material.node_tree.nodes.get('Principled BSDF')
    bsdf.inputs['Base Color'].default_value = (*rgb, 1)
    bsdf.inputs['Roughness'].default_value = roughness
    bsdf.inputs['Metallic'].default_value = metallic
    bsdf.inputs['Alpha'].default_value = opacity
    if opacity < .999:
        material.surface_render_method = 'DITHERED'
    materials[key] = material
    return material

def mesh_for(material):
    if material.name not in colored_meshes:
        colored = mesh.copy()
        colored.name = mesh_name + '_' + material.name
        colored.materials.append(material)
        colored_meshes[material.name] = colored
    return colored_meshes[material.name]

asset_root = bpy.data.objects.new(str(config.get('name') or 'Voxel Asset'), None)
asset_root['stage_atlas_asset_id'] = asset_id
asset_root['stage_atlas_asset_type'] = str(config.get('type') or 'block_panel')
collection.objects.link(asset_root)

created = 0
panels = config.get('panels') or []
if not panels and config.get('cubes'):
    panels = [dict(id='reconstructed', name='Reconstructed Voxel Object', blocks=config['cubes'],
                   thickness=1, roughness=.62, metallic=0, opacity=1,
                   transform=dict(position=[0,0,0], rotation=[0,0,0], scale=1))]

for panel_index, panel in enumerate(panels):
    panel_root = bpy.data.objects.new(str(panel.get('name') or f'Panel {panel_index+1}'), None)
    panel_root.parent = asset_root
    transform = panel.get('transform') or {}
    panel_root.location = transform.get('position', [0,0,0])
    panel_root.rotation_euler = [math.radians(v) for v in transform.get('rotation', [0,0,0])]
    panel_root.scale = [float(transform.get('scale', 1))] * 3
    panel_root['panel_id'] = str(panel.get('id') or panel_index)
    panel_root['material_preset'] = str(panel.get('material') or 'Glazed Ceramic')
    collection.objects.link(panel_root)
    block_size = max(.001, float(panel.get('blockSize', 1)))
    thickness = max(.02, float(panel.get('thickness', block_size)))
    depth_ratio = thickness / block_size
    for block_index, block in enumerate(panel.get('blocks') or []):
        x, y, z, edge, color = block
        material = material_for(color, float(panel.get('roughness',.62)),
                                float(panel.get('metallic',0)), float(panel.get('opacity',1)))
        obj = bpy.data.objects.new(f'Block_{panel_index:02d}_{block_index:05d}', mesh_for(material))
        obj.location = (x, y, z)
        obj.scale = (edge, edge * depth_ratio, edge)
        obj.parent = panel_root
        obj['block_index'] = block_index
        collection.objects.link(obj)
        created += 1

bpy.context.view_layer.update()
result = dict(collection=collection_name, created=created, reused=0,
              asset_id=asset_id, editable_blocks=True, panel_count=len(panels))
