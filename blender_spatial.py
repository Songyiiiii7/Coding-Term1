# Executed by the existing official Blender MCP connection.
import bpy
import math
import os

kind = config['kind']
collection_name = 'Stage_Atlas_Color_Blocks' if kind == 'blocks' else 'Stage_Atlas_Painted_Models'
if bpy.context.mode != 'OBJECT':
    raise RuntimeError('Switch Blender to Object Mode first.')
collection = bpy.data.collections.get(collection_name)
if collection and (collection.library or collection.name not in bpy.context.scene.collection.children):
    raise RuntimeError(collection_name + ' must be a local collection in the active scene.')
existing = {}
if collection:
    for obj in collection.objects:
        if obj.get('atlas_spatial_kind') == kind:
            if obj.library or len(obj.users_collection) != 1 or obj.parent or obj.constraints or obj.modifiers or obj.animation_data:
                raise RuntimeError('Generated object has custom behavior. Duplicate it outside the generated collection before editing: '+obj.name)
            existing[obj['atlas_spatial_id']] = obj
# All image paths are checked before any mutation.
if kind == 'paint' and config.get('texture') and not os.path.isfile(config['image_path']):
    raise RuntimeError('The prepared texture is missing: '+config['image_path'])
if collection is None:
    collection = bpy.data.collections.new(collection_name)
    bpy.context.scene.collection.children.link(collection)

def linear(v):
    x=v/255
    return x/12.92 if x<=0.04045 else ((x+0.055)/1.055)**2.4

def material(rgb):
    name='Atlas3D_Color_' + ''.join(f'{v:02x}' for v in rgb)
    mat=bpy.data.materials.get(name)
    if mat is None:
        mat=bpy.data.materials.new(name); mat.use_nodes=True
        color=tuple(linear(v) for v in rgb)+(1.,)
        mat.diffuse_color=color
        mat.node_tree.nodes.get('Principled BSDF').inputs['Base Color'].default_value=color
        mat.node_tree.nodes.get('Principled BSDF').inputs['Roughness'].default_value=.7
    return mat

created=reused=0
updated=[]
if kind=='blocks':
    verts=[(-.5,-.5,-.5),(.5,-.5,-.5),(.5,.5,-.5),(-.5,.5,-.5),(-.5,-.5,.5),(.5,-.5,.5),(.5,.5,.5),(-.5,.5,.5)]
    faces=[(3,2,1,0),(4,5,6,7),(0,1,5,4),(1,2,6,5),(2,3,7,6),(3,0,4,7)]
    cube=bpy.data.meshes.get('Atlas3D_Unit_Cube')
    if cube is None:
        cube=bpy.data.meshes.new('Atlas3D_Unit_Cube');cube.from_pydata(verts,[],faces);cube.update()
    for b in config['blocks']:
        obj=existing.get(b['id'])
        if obj is None:
            obj=bpy.data.objects.new('Color_Block_'+b['id'],cube);collection.objects.link(obj);created+=1
        else:
            obj.data=cube;reused+=1
        if not cube.materials:
            cube.materials.append(material(b['rgb']))
        obj.material_slots[0].link='OBJECT';obj.material_slots[0].material=material(b['rgb'])
        obj.location=(b['x'],b['y'],b['z']);obj.scale=(b['size'],)*3
        obj.rotation_euler=tuple(math.radians(b[k]) for k in ('rx','ry','rz'))
        obj['atlas_spatial_kind']=kind;obj['atlas_spatial_id']=b['id']
        obj['source_path']=b['source_path'];obj['source_id']=b['source_id'];obj['color_fraction']=b['fraction']
        obj.hide_set(False);obj.hide_render=False;updated.append(obj)
    live={b['id'] for b in config['blocks']}
    for identifier,obj in existing.items():
        if identifier not in live:
            obj.hide_set(True);obj.hide_render=True
else:
    mesh_data=config['mesh']
    mesh=bpy.data.meshes.new('Atlas3D_Painted_Mesh')
    mesh.from_pydata(mesh_data['vertices'],[],mesh_data['faces']);mesh.update()
    mesh.materials.append(material([210,205,195]));mesh.materials.append(material([80,80,80]))
    if config.get('texture'):
        mat=bpy.data.materials.get('Atlas3D_Paint_Texture_'+config['id'])
        if mat is None:
            mat=bpy.data.materials.new('Atlas3D_Paint_Texture_'+config['id']);mat.use_nodes=True
        nodes=mat.node_tree.nodes
        tex=next((n for n in nodes if n.type=='TEX_IMAGE'),None)
        if tex is None: tex=nodes.new('ShaderNodeTexImage')
        tex.image=bpy.data.images.load(config['image_path'],check_existing=True)
        mat.node_tree.links.new(tex.outputs['Color'],nodes.get('Principled BSDF').inputs['Base Color'])
        mesh.materials[0]=mat
    uv=mesh.uv_layers.new(name='Image UV')
    for poly,slot in zip(mesh.polygons,mesh_data['materials']):
        poly.material_index=slot
        for loop_index in poly.loop_indices:
            uv.data[loop_index].uv=mesh_data['uvs'][mesh.loops[loop_index].vertex_index]
    obj=existing.get(config['id']);old_mesh=None
    if obj is None:
        obj=bpy.data.objects.new('Painted_'+config['id'],mesh);collection.objects.link(obj);created+=1
    else:
        old_mesh=obj.data;obj.data=mesh;reused+=1
    # Image plane XY becomes upright XZ; extrusion becomes stage depth Y.
    obj.rotation_euler=(math.pi/2,0,0)
    obj['atlas_spatial_kind']=kind;obj['atlas_spatial_id']=config['id'];obj['source_path']=config['source_path']
    obj['generation_method']='Painted mask extrusion';obj.hide_set(False);obj.hide_render=False
    if old_mesh and old_mesh.users==0: bpy.data.meshes.remove(old_mesh)
    updated.append(obj)
for obj in bpy.context.selected_objects: obj.select_set(False)
for obj in updated: obj.select_set(True)
if updated: bpy.context.view_layer.objects.active=updated[0]
warnings=[]
for screen in bpy.data.screens:
    for area in screen.areas:
        if area.type=='VIEW_3D':
            area.spaces.active.shading.type='MATERIAL'
            try:
                window=next((w for w in bpy.context.window_manager.windows if w.screen==screen),None)
                region=next(r for r in area.regions if r.type=='WINDOW')
                if window:
                    with bpy.context.temp_override(window=window,area=area,region=region):
                        bpy.ops.view3d.view_selected(use_all_regions=False)
            except Exception as exc: warnings.append('Could not frame view: '+str(exc))
result=dict(count=len(updated),created=created,reused=reused,collection=collection_name,warnings=warnings)
