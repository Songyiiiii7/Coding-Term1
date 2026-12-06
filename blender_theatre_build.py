"""Build a reference-based approximate theatre in a managed Blender collection."""
import math
from pathlib import Path

import bpy
from mathutils import Vector

ROOT = Path(r'D:\Software\JN\week4\Stage_Atlas')
OUTPUT = ROOT / 'exports' / 'blender'
OUTPUT.mkdir(parents=True, exist_ok=True)
BLEND_PATH = OUTPUT / 'immersive_theatre_photo_reference_v1.blend'
PREVIEW_PATH = OUTPUT / 'immersive_theatre_photo_reference_v1.png'
COLLECTION = 'IMMERSIVE_THEATRE_ARCHITECTURE'

if bpy.context.mode != 'OBJECT':
    bpy.ops.object.mode_set(mode='OBJECT')

old = bpy.data.collections.get(COLLECTION)
if old:
    for obj in list(old.objects):
        bpy.data.objects.remove(obj, do_unlink=True)
    bpy.data.collections.remove(old)
collection = bpy.data.collections.new(COLLECTION)
bpy.context.scene.collection.children.link(collection)

def material(name, color, roughness=.55, metallic=0.0):
    full = 'IT_' + name
    mat = bpy.data.materials.get(full) or bpy.data.materials.new(full)
    mat.use_nodes = True
    mat.diffuse_color = (*color, 1)
    shader = mat.node_tree.nodes.get('Principled BSDF')
    shader.inputs['Base Color'].default_value = (*color, 1)
    shader.inputs['Roughness'].default_value = roughness
    shader.inputs['Metallic'].default_value = metallic
    return mat

MAT = {
    'timber': material('Warm_Timber', (.25,.075,.028), .38),
    'timber_light': material('Stage_Timber', (.46,.20,.075), .34),
    'burgundy': material('Burgundy_Fabric', (.24,.018,.035), .82),
    'plaster': material('Warm_Plaster', (.29,.20,.15), .76),
    'stone': material('Dark_Floor', (.055,.047,.043), .7),
    'brass': material('Brass', (.48,.25,.055), .28, .72),
    'black': material('Stage_Black', (.012,.010,.009), .9),
}

def box(name, location, scale, mat, bevel=.0):
    bpy.ops.mesh.primitive_cube_add(size=1, location=location)
    obj = bpy.context.object
    obj.name = 'IT_' + name
    obj.scale = scale
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    for owner in list(obj.users_collection):
        owner.objects.unlink(obj)
    collection.objects.link(obj)
    obj.data.materials.append(mat)
    if bevel:
        modifier = obj.modifiers.new('Soft architectural edges', 'BEVEL')
        modifier.width = bevel
        modifier.segments = 2
    obj['immersive_theatre_managed'] = True
    return obj

def combined_box_mesh(name, parts):
    verts=[]; faces=[]
    base=[(-.5,-.5,-.5),(.5,-.5,-.5),(.5,.5,-.5),(-.5,.5,-.5),
          (-.5,-.5,.5),(.5,-.5,.5),(.5,.5,.5),(-.5,.5,.5)]
    cube_faces=[(0,3,2,1),(4,5,6,7),(0,1,5,4),(1,2,6,5),(2,3,7,6),(3,0,4,7)]
    for center,size in parts:
        offset=len(verts)
        verts.extend([(center[0]+v[0]*size[0],center[1]+v[1]*size[1],center[2]+v[2]*size[2]) for v in base])
        faces.extend([tuple(offset+i for i in face) for face in cube_faces])
    mesh=bpy.data.meshes.new(name)
    mesh.from_pydata(verts,[],faces)
    mesh.update()
    return mesh

# Auditorium shell and stepped floor.
box('Floor', (0,2,-.25), (13,24,.25), MAT['stone'])
box('Left_Wall', (-13.2,2,6.5), (.35,24,6.5), MAT['burgundy'])
box('Right_Wall', (13.2,2,6.5), (.35,24,6.5), MAT['burgundy'])
box('Rear_Wall', (0,25.5,6.5), (13.5,.35,6.5), MAT['plaster'])
box('Ceiling', (0,2,13.2), (13.5,24,.3), MAT['plaster'])
for row in range(9):
    y=-14+row*2.05
    z=.22+row*.34
    box(f'Row_Platform_{row+1:02d}', (0,y,z-.18), (11.9,1.0,.18), MAT['timber'], .04)

# Deep stage and proscenium framing.
box('Stage_Floor', (0,18.7,1.0), (9.5,6.3,1.0), MAT['timber_light'], .08)
box('Stage_Back', (0,24.2,6.4), (8.9,.35,5.4), MAT['black'])
box('Proscenium_Left', (-9.8,19.5,6.4), (.7,6.8,6.2), MAT['timber'], .12)
box('Proscenium_Right', (9.8,19.5,6.4), (.7,6.8,6.2), MAT['timber'], .12)
box('Proscenium_Header', (0,15.0,11.7), (10.5,1.1,.85), MAT['timber'], .12)
box('Proscenium_Brass_Left', (-9.05,15.0,6.5), (.09,.25,5.1), MAT['brass'])
box('Proscenium_Brass_Right', (9.05,15.0,6.5), (.09,.25,5.1), MAT['brass'])
box('Proscenium_Brass_Top', (0,14.75,10.9), (9.15,.09,.09), MAT['brass'])

# Rear scenic organ/panel approximation.
for index,x in enumerate((-5.2,-3.7,-2.1,-.7,.7,2.1,3.7,5.2)):
    height=5.1-abs(x)*.18
    box(f'Rear_Pipe_{index:02d}', (x,23.75,4.0+height/2), (.22,.18,height/2), MAT['brass'], .05)
box('Rear_Panel', (0,23.95,3.4), (6.5,.18,2.25), MAT['timber_light'], .06)

# Side balconies and parapets at two levels.
for side,label in ((-1,'Left'),(1,'Right')):
    x=side*10.9
    for level,z in enumerate((4.2,7.6),1):
        box(f'{label}_Balcony_Floor_{level}', (x,0,z), (2.0,11.5,.28), MAT['plaster'], .08)
        box(f'{label}_Balcony_Parapet_{level}', (x-side*1.55,-.1,z+.7), (.28,11.3,.75), MAT['plaster'], .1)
        box(f'{label}_Balcony_Rail_{level}', (x-side*1.83,-.1,z+1.25), (.07,11.2,.07), MAT['brass'])
    for panel in range(6):
        box(f'{label}_Wall_Panel_{panel:02d}', (side*12.78,-9+panel*4.0,6.4), (.07,1.65,2.25), MAT['timber'])

# Linked seat geometry: all seat objects share one mesh and one material.
seat_mesh = combined_box_mesh('IT_Seat_Linked_Mesh', [((0,0,.42),(.82,.78,.24)),((0,.28,1.05),(.82,.18,1.0))])
seat_mesh.materials.append(MAT['burgundy'])
seat_count=0
for row in range(9):
    y=-14+row*2.05
    z=.58+row*.34
    for column in range(14):
        x=(column-6.5)*1.38 + (-.55 if column<7 else .55)
        if abs(x)<1.0:
            continue
        obj=bpy.data.objects.new(f'IT_Seat_R{row+1:02d}_C{column+1:02d}',seat_mesh)
        obj.location=(x,y,z)
        obj['immersive_theatre_managed']=True
        obj['instance_source']='IT_Seat_Linked_Mesh'
        collection.objects.link(obj)
        seat_count+=1

# Ceiling coffers and neutral-warm architectural lighting.
for index,y in enumerate((-12,-6,0,6,12,18)):
    box(f'Ceiling_Beam_{index:02d}', (0,y,12.75), (12.6,.18,.28), MAT['timber'])
    for x in (-7,-3.5,0,3.5,7):
        bpy.ops.object.light_add(type='AREA', location=(x,y,12.25))
        light=bpy.context.object
        light.name=f'IT_Warm_Light_{index:02d}_{x:+.1f}'
        light.data.energy=260
        light.data.color=(1.0,.64,.36)
        light.data.shape='DISK'
        light.data.size=1.4
        light.rotation_euler=(0,0,0)
        for owner in list(light.users_collection):owner.objects.unlink(light)
        collection.objects.link(light)

# Camera composition follows the supplied central audience viewpoint without the spectator.
bpy.ops.object.camera_add(location=(0,-23.5,7.4))
camera=bpy.context.object
camera.name='IT_Reference_Camera'
for owner in list(camera.users_collection):owner.objects.unlink(camera)
collection.objects.link(camera)
def look_at(obj,target):
    obj.rotation_euler=(Vector(target)-obj.location).to_track_quat('-Z','Y').to_euler()
look_at(camera,(0,13.8,4.6))
camera.data.lens=42
bpy.context.scene.camera=camera

scene=bpy.context.scene
scene.unit_settings.system='METRIC'
try:scene.render.engine='BLENDER_EEVEE_NEXT'
except Exception:
    try:scene.render.engine='BLENDER_EEVEE'
    except Exception:pass
scene.render.resolution_x=960
scene.render.resolution_y=540
scene.render.resolution_percentage=100
scene.render.image_settings.file_format='PNG'
scene.render.filepath=str(PREVIEW_PATH)
scene.world.color=(.008,.006,.005)
scene.render.film_transparent=False

bpy.ops.wm.save_as_mainfile(filepath=str(BLEND_PATH))
bpy.ops.render.render(write_still=True)
bpy.ops.wm.save_as_mainfile(filepath=str(BLEND_PATH))
result=dict(blend=str(BLEND_PATH),preview=str(PREVIEW_PATH),collection=COLLECTION,
            seats=seat_count,objects=len(collection.objects),camera=camera.name,
            note='Reference-based approximation; not dimensionally exact.')
