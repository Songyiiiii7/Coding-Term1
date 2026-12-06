"""Build a versioned editable voxel theatre scene without touching unrelated objects."""
import math
from pathlib import Path
import bpy
from mathutils import Vector

ENVIRONMENT_ID = config.get('environment_id', 'grand-theatre')
ENVIRONMENT_LABEL = ('Chinese Opera House' if ENVIRONMENT_ID == 'chinese-opera-house'
                     else 'Grand Theatre')
ROOT = ('IMMERSIVE_VOXEL_THEATRE_CHINESE_OPERA_HOUSE'
        if ENVIRONMENT_ID == 'chinese-opera-house'
        else 'IMMERSIVE_VOXEL_THEATRE_GRAND')
old = bpy.data.collections.get(ROOT)
if old:
    for child in list(old.children):
        for obj in list(child.all_objects):
            bpy.data.objects.remove(obj, do_unlink=True)
        bpy.data.collections.remove(child)
    for obj in list(old.objects):
        bpy.data.objects.remove(obj, do_unlink=True)
    bpy.data.collections.remove(old)
root = bpy.data.collections.new(ROOT)
bpy.context.scene.collection.children.link(root)

architecture = bpy.data.collections.new(f'{ENVIRONMENT_LABEL} Architecture')
assets_collection = bpy.data.collections.new(f'{ENVIRONMENT_LABEL} Placed Voxel Assets')
root.children.link(architecture); root.children.link(assets_collection)

cube = bpy.data.meshes.new('IT_Voxel_UnitCube')
cube.from_pydata([(-.5,-.5,-.5),(.5,-.5,-.5),(.5,.5,-.5),(-.5,.5,-.5),(-.5,-.5,.5),(.5,-.5,.5),(.5,.5,.5),(-.5,.5,.5)],
                 [],[(0,3,2,1),(4,5,6,7),(0,1,5,4),(1,2,6,5),(2,3,7,6),(3,0,4,7)])
cube.update()
materials = {}; meshes = {}
def material(hex_color, roughness=.7, metallic=0):
    key=(hex_color.upper(),round(roughness,2),round(metallic,2))
    if key in materials:return materials[key]
    mat=bpy.data.materials.new('IT_'+key[0][1:]+'_'+str(len(materials)))
    rgb=tuple(int(key[0][i:i+2],16)/255 for i in (1,3,5));mat.diffuse_color=(*rgb,1);mat.use_nodes=True
    bsdf=mat.node_tree.nodes.get('Principled BSDF');bsdf.inputs['Base Color'].default_value=(*rgb,1);bsdf.inputs['Roughness'].default_value=roughness;bsdf.inputs['Metallic'].default_value=metallic
    materials[key]=mat;return mat
def colored_mesh(mat):
    if mat.name not in meshes:
        mesh=cube.copy();mesh.name='IT_Cube_'+mat.name;mesh.materials.append(mat);meshes[mat.name]=mesh
    return meshes[mat.name]
def block(name,location,dimensions,color,collection=architecture,parent=None,roughness=.7,metallic=0):
    obj=bpy.data.objects.new(name,colored_mesh(material(color,roughness,metallic)));obj.location=location;obj.scale=dimensions;obj.parent=parent;collection.objects.link(obj);return obj

stone='#34302F'; stone2='#4A4541'; timber='#5B332B'; red='#721F2A'; red2='#9B3038'; gold='#B58A4D'; seat='#641B25'; dark='#19191B'; light='#FFD69A'; glass='#648B91'
# Shell, foyer, gallery and stage.
block('Foyer Floor',(0,-15.5,-.25),(26,5,.5),stone)
block('Stage',(0,7.5,.75),(19,7,1.5),timber)
for side in (-1,1): block('Side Wall',(side*13.0,-3,4.1),(.5,30,8.4),stone)
block('Entrance Wall',(0,-18.15,4.1),(26,.5,8.4),stone);block('Rear Stage Wall',(0,11.7,4.1),(26,.5,8.4),stone)
for row in range(13):
    y=-11.5+row*1.18;z=1.32-row*.10
    block(f'Rake_{row:02d}',(0,y,z-.36),(22,1.08,.7),stone if row%2==0 else stone2)
    block(f'Center_Aisle_{row:02d}',(0,y,z+.02),(1.7,1.05,.12),timber)
# Proscenium, organ and stage opening.
for side in (-1,1):
    block('Proscenium Tower',(side*9.2,4.35,4.1),(1.5,1.5,8.2),red)
    block('Proscenium Gold',(side*8.25,4.0,4.2),(.45,1,8.4),gold,metallic=.35)
block('Proscenium Header',(0,4.25,7.65),(17.5,1.3,1.1),red2);block('Stage Darkness',(0,10.9,3.8),(17,.5,5.4),dark)
for i in range(-7,8):
    height=2.3+(7-abs(i))*.28
    block(f'Organ_Pipe_{i:+03d}',(i*.72,10.45,1.3+height/2),(.4,.6,height),gold if i%2 else timber,metallic=.25)
# Two balcony tiers and matching exterior-side stair routes.
for side in (-1,1):
    for tier,z in enumerate((3.05,5.85)):
        x=side*9.45
        block(f'Balcony_{side}_{tier}',(x,-3,z),(4.2,12,.45),timber)
        block(f'Balcony_Rail_{side}_{tier}',(x-side*2.15,-3,z+.65),(.35,12,1.25),gold,metallic=.25)
        for y in (-8,-5,-2,1):
            block(f'Balcony_Support_{side}_{tier}_{y}',(side*10.65,y,z/2),(.52,.52,z),stone2)
grand_stairs=[]
for side in (-1,1):
    grand_stairs.extend((
        dict(name='Ground_to_Balcony_1',side=side,x=side*11.92,width=1.28,y0=-13.35,y1=-8.65,z0=0,z1=3.05,steps=20),
        dict(name='Balcony_1_to_Balcony_2',side=side,x=side*11.92,width=1.28,y0=-7.95,y1=-3.45,z0=3.05,z1=5.85,steps=18),
    ))
for route in grand_stairs:
    run=(route['y1']-route['y0'])/route['steps']
    for step in range(route['steps']):
        t=(step+1)/route['steps']; y=route['y0']+(step+.5)*run; top=route['z0']+(route['z1']-route['z0'])*t; height=top-route['z0']+.16
        block(f"{route['name']}_{route['side']}_{step:02d}",(route['x'],y,route['z0']+height/2-.08),(route['width'],run+.035,height),timber)
        for rail_index,rail_x in enumerate((route['x']-route['width']/2-.08,route['x']+route['width']/2+.08)):
            if step%4==0:block(f"Grand Stair Post {route['side']} {rail_index}",(rail_x,y,top+.55),(.12,.12,1.08),gold,metallic=.25)
            block(f"Grand Stair Rail {route['side']} {rail_index}",(rail_x,y,top+1.08),(.12,run+.05,.12),gold,metallic=.25)
    landing_y=route['y1']+.18
    block(f"{route['name']} Landing {route['side']}",(route['x'],landing_y,route['z1']-.10),(route['width'],.72,.20),timber)
    outer_rail_x=route['x']+route['side']*(route['width']/2+.08)
    block(f"Grand Landing Rail {route['side']}",(outer_rail_x,landing_y,route['z1']+.55),(.12,.72,1.08),gold,metallic=.25)
# Seats face the stage and follow the rake.
for row in range(11):
    y=-10.8+row*1.18;z=1.42-row*.10
    for side in (-1,1):
        for col in range(7):
            x=side*(1.45+col*1.12)
            block(f'Seat_Base_{row:02d}_{side}_{col:02d}',(x,y,z+.42),(.72,.7,.48),seat)
            block(f'Seat_Back_{row:02d}_{side}_{col:02d}',(x,y-.27,z+.91),(.72,.24,.78),red2)
# Foyer plinths, ceiling coffers and lights.
for x in (-7,-3.5,3.5,7): block('Display_Plinth',(x,-15.2,.45),(1.5,1.5,.9),stone2)
# The same physical voxel Chest used by the web theatre. It is scene geometry,
# while the persistent project inventory remains data-driven.
chest_x, chest_y, chest_z = 6.7, -15.05, .92
edge = .28
for x in range(-3,4):
    for y in range(-2,3):
        for z in range(-1,2):
            if abs(x)==3 or abs(y)==2 or z==-1:
                block('Chest_Base',(chest_x+x*edge,chest_y+y*edge,chest_z+z*edge),
                      (edge*.96,edge*.96,edge*.96),'#7A4728' if (x+y+z)%3 else '#98603A')
for x in range(-3,4):
    for y in range(-2,3):
        for z in range(2):
            if abs(x)==3 or abs(y)==2 or z==1:
                block('Chest_Lid',(chest_x+x*edge,chest_y+y*edge,chest_z+.48+z*edge),
                      (edge*.96,edge*.96,edge*.96),'#8C542E' if (x+y)%3 else '#AD7344')
for x in range(-1,2):
    block('Chest_Latch',(chest_x+x*edge,chest_y-.58,chest_z+.62),
          (edge*.9,edge*.9,edge*.9),gold,metallic=.25)
for x in range(-10,11,3): block('Ceiling_Coffer_X',(x,-3,8.45),(.25,29,.35),timber)
for y in range(-15,10,3): block('Ceiling_Coffer_Y',(0,y,8.45),(22,.25,.35),timber)
for y in range(-14,9,4):
    for x in (-8,-4,0,4,8): block('Emissive_Block',(x,y,8.12),(.38,.38,.22),light,roughness=.25)

if ENVIRONMENT_ID == 'chinese-opera-house':
    # Replace the Grand Theatre shell with the reference-derived Chinese opera
    # house while retaining the same editable block/material pipeline.
    for obj in list(architecture.objects):
        bpy.data.objects.remove(obj, do_unlink=True)
    wood, wood2, wood3 = '#38231D', '#513127', '#6A3D2A'
    red, red2, gold, gold2 = '#7D1F25', '#A42B2E', '#C1954F', '#E0B968'
    dark, floor, warm, paper, green = '#16100E', '#2B211D', '#FFDCA1', '#F5D8A0', '#24352F'
    block('Timber Tea Hall Floor', (0,-2.25,-.18), (19.3,23.7,.36), floor)
    block('Raised Opera Stage', (0,6.75,.54), (14.2,5.0,1.08), wood)
    block('Red Stage Carpet', (0,6.55,1.13), (13.2,4.35,.18), red)
    for strip in range(6):
        t=strip/5; y=4.28-t*.88; width=13.0-t*4.1
        block(f'Curved Apron {strip:02d}', (0,y,.82), (width,.18,.52), wood3 if strip%2 else wood2)
        block(f'Apron Gold Edge {strip:02d}', (0,y,1.14), (width,.12,.15), gold, metallic=.25)
    for side in (-1,1):
        block('Opera Proscenium Column', (side*6.25,5.8,4.0), (.72,1.0,5.7), red2)
        block('Opera Proscenium Gold', (side*5.78,5.55,4.0), (.25,.82,5.9), gold, metallic=.3)
        block('Opera Proscenium Timber', (side*6.75,5.95,4.0), (.35,1.15,6.1), wood2)
    block('Opera Proscenium Lintel',(0,5.9,7.12),(14.2,1.18,.72),wood2)
    block('Opera Lintel Gold',(0,5.48,6.78),(12.0,.24,.25),gold,metallic=.25)
    block('Abstract Central Plaque',(0,5.15,7.72),(3.8,.30,.56),gold,metallic=.28)
    for index,x in enumerate((-1.3,-.65,0,.65,1.3)):
        block(f'Plaque Ornament {index}',(x,4.96,7.72),(.22,.12,.38),gold2,metallic=.2)
    block('Layered Red Lintel',(0,5.32,7.72),(13.0,.45,.32),red)
    block('Upper Gold Lintel',(0,5.08,8.02),(10.8,.22,.24),gold2,metallic=.22)
    for side in (-1,1):
        for tier in range(3):
            block('Bracket Timber',(side*(5.35+tier*.28),5.12-tier*.10,6.55+tier*.40),(1.55-tier*.18,.52,.24),red2)
            block('Bracket Gold',(side*(5.05+tier*.24),4.84-tier*.08,6.43+tier*.40),(.78,.24,.18),gold,metallic=.22)
        screen_x=side*5.2
        block('Lattice Frame',(screen_x,5.02,3.95),(1.18,.34,4.45),wood2)
        z=2.15
        while z<=5.75:
            block('Lattice Horizontal',(screen_x,4.82,z),(1.0,.18,.08),gold,metallic=.2); z+=.6
        for offset in (-.42,0,.42): block('Lattice Vertical',(screen_x+side*offset,4.82,3.95),(.08,.18,3.7),gold,metallic=.2)
        y=4.05
        while y<=5.15:
            block('Apron Baluster',(side*5.72,y,1.68),(.14,.14,.92),red2); y+=.36
        block('Apron Gold Rail',(side*5.72,4.60,2.12),(.16,1.35,.14),gold,metallic=.22)
    block('Permanent Red Backdrop',(0,8.68,3.95),(10.9,.28,5.05),red2)
    block('Backdrop Left Border',(-5.32,8.42,4.0),(.25,.18,5.0),gold,metallic=.2)
    block('Backdrop Right Border',(5.32,8.42,4.0),(.25,.18,5.0),gold,metallic=.2)
    block('Backdrop Header',(0,8.40,6.38),(10.7,.16,.22),gold,metallic=.2)
    for side in (-1,1):
        for index in range(12):
            angle=index/12*math.pi*2
            block('Backdrop Ornament',(side*2.6+math.cos(angle)*1.45,8.34,4.05+math.sin(angle)*1.25),(.26,.16,.26),gold if index%2 else gold2,metallic=.18)
    # Two stacked side galleries with real slab openings above both flights.
    for side in (-1,1):
        for tier,z in enumerate((3.25,6.1)):
            x_inner,x_outer,split=6.35,9.72,8.05
            inner_width=split-x_inner; outer_width=x_outer-split
            block(f'Gallery Inner Deck {side} {tier}',(side*(x_inner+inner_width/2),-2.9,z-.18),(inner_width,13.3,.38),wood)
            opening=(-9.65,-8.15) if tier==0 else (-8.22,-3.62)
            for segment_index,(start,end) in enumerate((( -9.65,opening[0]),(opening[1],3.85))):
                if end-start>.12:block(f'Gallery Outer Deck {side} {tier} {segment_index}',(side*(split+outer_width/2),(start+end)/2,z-.18),(outer_width,end-start,.38),wood)
            block(f'Gallery Inner Rail {side} {tier}',(side*6.35,-2.9,z+.28),(.34,13.3,.56),wood2)
            block(f'Gallery Gold Rail {side} {tier}',(side*6.35,-2.9,z+.78),(.18,13.3,.15),gold,metallic=.2)
            block(f'Stairwell Guard {side} {tier}',(side*split,(opening[0]+opening[1])/2,z+.52),(.14,opening[1]-opening[0],.92),wood3)
            block(f'Stairwell Gold Rail {side} {tier}',(side*split,(opening[0]+opening[1])/2,z+.98),(.16,opening[1]-opening[0],.14),gold,metallic=.2)
            rail_y=-9.3
            while rail_y<3.85:
                block('Gallery Baluster',(side*6.35,rail_y,z+.53),(.13,.13,.72),wood3)
                rail_y+=1.25
        # Keep the actual stair envelopes clear of structural columns.
        for y in (-13.8,0,3.6):
            block('Tall Timber Column',(side*9.35,y,4.45),(.68,.68,8.9),wood)
    # Tea tables and paired chairs with comfortable circulation.
    for row in range(4):
        for side in (-1,1):
            for col in range(3):
                x=side*(2.0+col*2.55); y=-8.5+row*3.0
                block('Tea Table Top',(x,y,.72),(1.05,1.05,.14),wood3)
                for dx in (-.4,.4):
                    for dy in (-.4,.4): block('Tea Table Leg',(x+dx,y+dy,.35),(.12,.12,.7),wood)
                block('Tea Service Accent',(x,y,.82),(.16,.16,.08),gold2)
                for facing in (-1,1):
                    sy=y+facing*1.0
                    block('Tea Chair Seat',(x,sy,.34),(.58,.56,.16),wood2)
                    block('Tea Chair Back',(x,sy+facing*.22,.72),(.58,.14,.68),red)
    # Rear stair routes connect ground, Gallery 1 and Gallery 2 through the
    # matching openings above. Solid risers align with the web collision ramp.
    opera_stairs=[]
    for side in (-1,1):
        opera_stairs.extend((
            dict(name='Ground_to_Gallery_1',side=side,x=side*8.82,width=1.18,y0=-12.55,y1=-8.55,z0=0,z1=3.25,steps=22),
            dict(name='Gallery_1_to_Gallery_2',side=side,x=side*8.82,width=1.18,y0=-7.85,y1=-4.05,z0=3.25,z1=6.1,steps=20),
        ))
    for route in opera_stairs:
        run=(route['y1']-route['y0'])/route['steps']
        for step in range(route['steps']):
            t=(step+1)/route['steps']; y=route['y0']+(step+.5)*run; top=route['z0']+(route['z1']-route['z0'])*t; height=top-route['z0']+.14
            block(f"{route['name']} Step {route['side']} {step:02d}",(route['x'],y,route['z0']+height/2-.07),(route['width'],run+.03,height),wood2)
            for rail_index,rail_x in enumerate((route['x']-route['width']/2-.07,route['x']+route['width']/2+.07)):
                if step%4==0:block(f"Opera Stair Post {route['side']} {rail_index}",(rail_x,y,top+.54),(.11,.11,1.04),red2)
                block(f"Opera Stair Rail {route['side']} {rail_index}",(rail_x,y,top+1.06),(.11,run+.04,.11),gold,metallic=.22)
        landing_y=route['y1']+.18
        block(f"{route['name']} Landing {route['side']}",(route['x'],landing_y,route['z1']-.09),(route['width'],.72,.18),wood3)
        outer_rail_x=route['x']+route['side']*(route['width']/2+.07)
        block(f"Opera Landing Rail {route['side']}",(outer_rail_x,landing_y,route['z1']+.52),(.11,.72,1.04),red2)
    # Lattice windows are actual bars, not flat labels or pseudo-writing.
    for side in (-1,1):
        for bay in range(5):
            y=-7.8+bay*2.45
            block('Upper Lattice Bay',(side*9.72,y,8.2),(.22,1.72,1.45),green)
            for dy in (-.55,0,.55): block('Lattice Vertical',(side*9.54,y+dy,8.2),(.08,.08,1.25),gold)
            for z in (7.75,8.2,8.65): block('Lattice Horizontal',(side*9.52,y,z),(.08,1.45,.08),gold)
    def lantern(name,x,y,z,scale=1):
        width=.9*scale; height=1.35*scale; edge=.14*scale
        block(name+' Paper',(x,y,z),(width*.78,width*.78,height*.72),paper,roughness=.22)
        for sx in (-1,1):
            for sy in (-1,1): block(name+' Frame',(x+sx*width*.45,y+sy*width*.45,z),(edge,edge,height),dark)
        block(name+' Top',(x,y,z+height*.5),(width,width,edge),red)
        block(name+' Base',(x,y,z-height*.5),(width,width,edge),red)
        for tx in (-.28,0,.28): block(name+' Tassel',(x+tx*scale,y,z-height*.82),(edge*.45,edge*.45,height*.45),red)
    for index,(x,y,z,scale) in enumerate(((-4.8,-4.8,7.25,.9),(4.8,-4.8,7.25,.9),(-4.8,.3,7.0,.88),(4.8,.3,7.0,.88),(0,-2.3,8.15,1.18))):
        lantern(f'Palace Lantern {index+1}',x,y,z,scale)
    for side in (-1,1):
        y=-8.5
        while y<=3.2:
            for z in (2.5,5.35): block('Gallery Warm Lamp',(side*6.18,y,z),(.24,.24,.32),warm,roughness=.2)
            y+=2.4
    for side in (-1,1): block('Opera House Side Wall',(side*10.05,-2.5,4.8),(.36,24.2,9.6),dark)
    block('Opera House Entrance Wall',(0,-14.25,4.8),(20.1,.36,9.6),dark)
    for x in range(-9,10,2): block('Opera Roof Beam',(x,-2.4,10.05),(.24,24,.32),wood)

# Placed assets retain a separate instance root and panel hierarchy.
assets={asset.get('id'):asset for asset in config.get('assets',[])}
placed_blocks=0
for instance_index,instance in enumerate(config.get('instances',[])):
    asset=assets.get(instance.get('asset'))
    if not asset: continue
    root_obj=bpy.data.objects.new(f'Instance_{instance_index:03d}_{asset.get("name","Asset")}',None);assets_collection.objects.link(root_obj)
    root_obj.location=instance.get('position',[0,0,0]);root_obj.rotation_euler=[math.radians(v) for v in instance.get('rotation',[0,0,0])];root_obj.scale=[float(instance.get('scale',1))]*3
    root_obj['asset_id']=str(asset.get('id'));root_obj['instance_id']=str(instance.get('id'))
    panels=asset.get('panels') or [dict(name='Voxel Object',blocks=asset.get('cubes',[]),transform=dict(position=[0,0,0],rotation=[0,0,0],scale=1),roughness=.62,metallic=0)]
    for panel_index,panel in enumerate(panels):
        panel_root=bpy.data.objects.new(str(panel.get('name') or f'Panel {panel_index+1}'),None);assets_collection.objects.link(panel_root);panel_root.parent=root_obj
        transform=panel.get('transform') or {};panel_root.location=transform.get('position',[0,0,0]);panel_root.rotation_euler=[math.radians(v) for v in transform.get('rotation',[0,0,0])];panel_root.scale=[float(transform.get('scale',1))]*3
        block_size=max(.001,float(panel.get('blockSize',1)));ratio=max(.02,float(panel.get('thickness',block_size)))/block_size
        for block_index,value in enumerate(panel.get('blocks',[])):
            x,y,z,edge,color=value
            obj=block(f'AssetBlock_{instance_index:03d}_{panel_index:02d}_{block_index:05d}',(x,y,z),(edge,edge*ratio,edge),color,assets_collection,panel_root,float(panel.get('roughness',.62)),float(panel.get('metallic',0)))
            obj['block_index']=block_index;placed_blocks+=1

# Neutral evaluation lighting and a useful camera; no red color cast.
world=bpy.context.scene.world
world.color=(.025,.025,.028)
bpy.ops.object.light_add(type='AREA', location=(0,-3,7.8));key=bpy.context.object;key.name='Neutral Key';key.data.energy=1700;key.data.color=(1.0,.96,.9);key.data.shape='RECTANGLE';key.data.size=8
for owner in list(key.users_collection): owner.objects.unlink(key)
root.objects.link(key);key['stage_atlas_voxel_theatre']=True
for location in ((-8,-8,5),(8,-8,5),(0,7,7)):
    bpy.ops.object.light_add(type='AREA', location=location);lamp=bpy.context.object;lamp.data.energy=650;lamp.data.color=(.92,.95,1.0);lamp.data.size=5
    for owner in list(lamp.users_collection): owner.objects.unlink(lamp)
    root.objects.link(lamp);lamp['stage_atlas_voxel_theatre']=True

camera_data=bpy.data.cameras.new('IT_Voxel_Theatre_Camera')
camera=bpy.data.objects.new('Voxel Theatre Camera',camera_data);root.objects.link(camera)
camera.location=((0,-13.3,4.35) if ENVIRONMENT_ID == 'chinese-opera-house' else (0,-16.2,4.6))
camera_target=(Vector((0,6.3,3.8)) if ENVIRONMENT_ID == 'chinese-opera-house' else Vector((0,5.0,3.1)))
camera.rotation_euler=(camera_target-camera.location).to_track_quat('-Z','Y').to_euler()
camera.data.lens=28;camera.data.sensor_width=36;bpy.context.scene.camera=camera
scene=bpy.context.scene
try: scene.render.engine='BLENDER_EEVEE_NEXT'
except (TypeError,ValueError): scene.render.engine='BLENDER_EEVEE'
scene.render.resolution_x=1280;scene.render.resolution_y=720;scene.render.resolution_percentage=100
scene.render.image_settings.file_format='PNG';scene.render.film_transparent=False

target=Path(config['blend_path']);target.parent.mkdir(parents=True,exist_ok=True)
preview=config.get('preview_path')
if preview:
    preview=Path(preview);preview.parent.mkdir(parents=True,exist_ok=True);scene.render.filepath=str(preview);bpy.ops.render.render(write_still=True)
bpy.ops.wm.save_as_mainfile(filepath=str(target))
result=dict(collection=ROOT,environment_id=ENVIRONMENT_ID,created=len(architecture.all_objects)+placed_blocks,reused=0,
            placed_instances=len(config.get('instances',[])),placed_blocks=placed_blocks,blend_path=str(target),
            preview_path=str(preview) if preview else None)
