# Executed through the existing official Blender MCP tool, using local files.
import bpy,json,math,os
from mathutils import Vector
if bpy.context.mode!='OBJECT':raise RuntimeError('Switch Blender to Object Mode first.')
path=config['geometry_path']
if not os.path.isfile(path):raise RuntimeError('Generated model file is missing: '+path)
with open(path,encoding='utf-8') as f:data=json.load(f)
vertices=data['vertices'];faces=data['faces'];colors=data['colors']
if len(vertices)<4 or len(faces)<4:raise RuntimeError('No valid model geometry.')
if len(colors)!=len(vertices):raise RuntimeError('Vertex color count does not match geometry.')
name='Stage_Atlas_AI_Models'
collection=bpy.data.collections.get(name)
if collection and (collection.library or collection.name not in bpy.context.scene.collection.children):
    raise RuntimeError(name+' must be a local collection directly linked to this scene.')
obj=next((o for o in collection.objects if o.get('atlas_ai_id')==config['source_id']),None) if collection else None
if obj and (obj.library or obj.parent or obj.modifiers or obj.constraints or obj.animation_data or len(obj.users_collection)!=1):
    raise RuntimeError('The generated model has custom behaviour. Duplicate it outside the managed collection before updating.')
if collection is None:
    collection=bpy.data.collections.new(name);bpy.context.scene.collection.children.link(collection)
mesh=bpy.data.meshes.new('Atlas_AI_Mesh');mesh.from_pydata(vertices,[],faces);mesh.update()
attribute=mesh.color_attributes.new(name='AtlasAIColor',type='FLOAT_COLOR',domain='POINT')
def linear(v):
    x=v/255.;return x/12.92 if x<=.04045 else ((x+.055)/1.055)**2.4
flat=[]
for color in colors:flat.extend((linear(color[0]),linear(color[1]),linear(color[2]),1.))
attribute.data.foreach_set('color',flat)
mat=bpy.data.materials.get('Atlas_AI_Vertex_Color')
if mat is None:
    mat=bpy.data.materials.new('Atlas_AI_Vertex_Color');mat.use_nodes=True
    node=mat.node_tree.nodes.new('ShaderNodeVertexColor');node.layer_name='AtlasAIColor'
    mat.node_tree.links.new(node.outputs['Color'],mat.node_tree.nodes.get('Principled BSDF').inputs['Base Color'])
mesh.materials.append(mat)
for face in mesh.polygons:face.use_smooth=True
created=obj is None;old_mesh=None
if obj is None:
    obj=bpy.data.objects.new('AI_Model_'+config['source_id'],mesh);collection.objects.link(obj)
else:old_mesh=obj.data;obj.data=mesh
bounds=[(min(v[i] for v in vertices),max(v[i] for v in vertices)) for i in range(3)]
scale=config['height']/max(bounds[2][1]-bounds[2][0],1e-6)
# Center X/Y and place the bottom on the stage at the requested Z.
center=((bounds[0][0]+bounds[0][1])/2,(bounds[1][0]+bounds[1][1])/2,bounds[2][0])
for v in mesh.vertices:v.co=(v.co-Vector(center))*scale
obj.scale=(1,1,1);obj.location=(config['x'],config['y'],config['z'])
obj.rotation_euler=(0,0,math.radians(config['rz']))
obj['atlas_ai_id']=config['source_id'];obj['source_path']=config['source_path'];obj['generation_method']='TripoSR single-image neural reconstruction'
obj['job_path']=config['job_path'];obj.hide_set(False);obj.hide_render=False
if old_mesh and old_mesh.users==0:bpy.data.meshes.remove(old_mesh)
for o in bpy.context.selected_objects:o.select_set(False)
obj.select_set(True);bpy.context.view_layer.objects.active=obj
for screen in bpy.data.screens:
 for area in screen.areas:
    if area.type=='VIEW_3D':
        area.spaces.active.shading.type='MATERIAL'
        window=next((w for w in bpy.context.window_manager.windows if w.screen==screen),None)
        region=next((r for r in area.regions if r.type=='WINDOW'),None)
        if window and region:
            try:
                with bpy.context.temp_override(window=window,area=area,region=region):bpy.ops.view3d.view_selected(use_all_regions=False)
            except Exception:pass
result=dict(count=1,created=int(created),reused=int(not created),collection=name,vertices=len(vertices),faces=len(faces))
