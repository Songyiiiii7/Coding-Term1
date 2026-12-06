"""Executed by official Blender MCP; config comes from an immutable local file."""
import bpy
from mathutils import Vector
p=config['project'];identifier=p['id'];name='Stage_Atlas_Block_Studio'
if bpy.context.mode!='OBJECT': raise RuntimeError('Switch Blender to Object Mode before sending.')
collection=bpy.data.collections.get(name)
if any(o.get('atlas_block_id')==identifier and (collection is None or o.name not in collection.objects) for o in bpy.data.objects):
    raise RuntimeError('A model with this project ID exists outside the managed collection. Keep custom copies untagged or restore the managed collection before updating.')
if collection and (collection.library or collection.name not in bpy.context.scene.collection.children): raise RuntimeError('The Block Studio collection must be local and directly linked to the current scene.')
if collection is None:
    collection=bpy.data.collections.new(name);bpy.context.scene.collection.children.link(collection)
matches=[o for o in collection.objects if o.get('atlas_block_id')==identifier]
if len(matches)>1: raise RuntimeError('Multiple managed objects share this project ID. Resolve the duplicate before updating.')
obj=matches[0] if matches else None
if obj and (obj.library or obj.parent or obj.modifiers or obj.constraints or obj.animation_data or len(obj.users_collection)!=1 or obj.type!='MESH'):
    raise RuntimeError('The managed result has custom behavior. Duplicate your custom work outside this collection before updating.')
blocks=p['blocks'];palette=p['palette'];spacing=p['grid_spacing']
lo=[min(b[i] for b in blocks)-.5 for i in range(3)];hi=[max(b[i] for b in blocks)+.5 for i in range(3)]
scale=config['size']/max(hi[i]-lo[i] for i in range(3))
center=[(lo[0]+hi[0])/2,(lo[1]+hi[1])/2,lo[2]]
corners=[(-.5,-.5,-.5),(.5,-.5,-.5),(.5,.5,-.5),(-.5,.5,-.5),(-.5,-.5,.5),(.5,-.5,.5),(.5,.5,.5),(-.5,.5,.5)]
quads=[(0,3,2,1),(4,5,6,7),(0,1,5,4),(1,2,6,5),(2,3,7,6),(3,0,4,7)]
vertices=[];faces=[];material_indices=[];color_map={c['id']:i for i,c in enumerate(palette)}
for b in blocks:
    offset=len(vertices)
    vertices.extend([tuple((b[i]+v[i]-center[i])*scale for i in range(3)) for v in corners])
    faces.extend([tuple(offset+i for i in face) for face in quads]);material_indices.extend([color_map[b[3]]]*6)
mesh=bpy.data.meshes.new('BlockStudio_'+identifier[:8]);mesh.from_pydata(vertices,[],faces);mesh.update()
def linear(v):
    v=v/255;return v/12.92 if v<=.04045 else ((v+.055)/1.055)**2.4
for c in palette:
    # Managed materials are project-specific; do not touch user materials by name.
    mat=next((m for m in bpy.data.materials if m.get('atlas_block_project')==identifier and m.get('atlas_block_color')==c['id']),None)
    if mat and any(o!=obj and o.type=='MESH' and any(slot.material==mat for slot in o.material_slots) for o in bpy.data.objects):
        # A user may have reused a managed material elsewhere. Leave that material alone.
        mat=mat.copy()
    if mat is None:
        mat=bpy.data.materials.new('BlockStudio_'+identifier[:8]+'_'+c['id']);mat['atlas_block_project']=identifier;mat['atlas_block_color']=c['id']
    rgba=(*[linear(v) for v in c['rgb']],1.)
    mat.diffuse_color=rgba;mat.use_nodes=True
    bsdf=mat.node_tree.nodes.get('Principled BSDF')
    if bsdf: bsdf.inputs['Base Color'].default_value=rgba;bsdf.inputs['Roughness'].default_value=.65
    mesh.materials.append(mat)
for face,mi in zip(mesh.polygons,material_indices): face.material_index=mi
created=obj is None
if obj is None:
    obj=bpy.data.objects.new('BlockStudio_'+identifier[:8],mesh);collection.objects.link(obj)
else:
    old=obj.data;obj.data=mesh
    if old.users==0: bpy.data.meshes.remove(old)
obj.location=Vector(config['placement']);obj.rotation_euler=(0,0,0);obj.scale=(1,1,1)
obj['atlas_block_id']=identifier;obj['atlas_block_count']=len(blocks);obj['atlas_grid_spacing']=spacing
obj['atlas_palette_ids']=','.join(c['id'] for c in palette);obj['atlas_coordinate_system']='Z-up, X right, Y depth; integer cube centers'
obj['atlas_block_source']=p['source']['path']
result=dict(count=1,created=int(created),reused=int(not created),collection=name,blocks=len(blocks),vertices=len(vertices),faces=len(faces),model_id=identifier)
