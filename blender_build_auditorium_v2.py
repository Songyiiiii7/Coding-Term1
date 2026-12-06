"""Build the photo-matched IMMERSIVE THEATRE auditorium without touching asset collections."""
import bpy
import math
from pathlib import Path
from mathutils import Vector

ROOT = Path(r"D:\Software\JN\week4\Stage_Atlas")
OUT = ROOT / "exports" / "blender"
OUT.mkdir(parents=True, exist_ok=True)
COLLECTION = "IMMERSIVE_THEATRE_ARCHITECTURE"


def remove_collection(name):
    old = bpy.data.collections.get(name)
    if not old:
        return
    for obj in list(old.all_objects):
        bpy.data.objects.remove(obj, do_unlink=True)
    bpy.data.collections.remove(old)


remove_collection(COLLECTION)
collection = bpy.data.collections.new(COLLECTION)
bpy.context.scene.collection.children.link(collection)


def material(name, color, metallic=0.0, roughness=0.48, emission=None):
    mat = bpy.data.materials.get(name) or bpy.data.materials.new(name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = (*color, 1)
    bsdf.inputs["Metallic"].default_value = metallic
    bsdf.inputs["Roughness"].default_value = roughness
    if emission:
        bsdf.inputs["Emission Color"].default_value = (*emission, 1)
        bsdf.inputs["Emission Strength"].default_value = 4.0
    return mat


MAT = {
    "burgundy": material("IT Burgundy Lacquer", (0.17, 0.018, 0.025), 0.0, 0.34),
    "wood": material("IT Warm Walnut", (0.24, 0.055, 0.028), 0.0, 0.30),
    "wood_dark": material("IT Dark Walnut", (0.075, 0.018, 0.012), 0.0, 0.38),
    "velvet": material("IT Seat Velvet", (0.20, 0.012, 0.025), 0.0, 0.68),
    "stone": material("IT Balcony Stone", (0.44, 0.37, 0.30), 0.0, 0.62),
    "gold": material("IT Aged Brass", (0.46, 0.25, 0.07), 0.72, 0.24),
    "black": material("IT Matte Black", (0.012, 0.012, 0.014), 0.0, 0.72),
    "stage": material("IT Stage Maple", (0.44, 0.20, 0.075), 0.0, 0.32),
    "ceiling": material("IT Ceiling Plaster", (0.28, 0.20, 0.16), 0.0, 0.72),
    "light": material("IT Warm Lamp", (1.0, 0.62, 0.28), 0.0, 0.18, (1.0, 0.48, 0.12)),
}


def link_only(obj):
    for c in list(obj.users_collection):
        c.objects.unlink(obj)
    collection.objects.link(obj)
    return obj


def box(name, loc, scale, mat, bevel=0.0):
    bpy.ops.mesh.primitive_cube_add(location=loc)
    obj = link_only(bpy.context.object)
    obj.name = name
    obj.scale = (scale[0] / 2, scale[1] / 2, scale[2] / 2)
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    obj.data.materials.append(mat)
    if bevel:
        mod = obj.modifiers.new("Soft architectural edge", "BEVEL")
        mod.width = bevel
        mod.segments = 2
    return obj


def cylinder(name, loc, radius, depth, mat, vertices=24, rotation=(0, 0, 0)):
    bpy.ops.mesh.primitive_cylinder_add(vertices=vertices, radius=radius, depth=depth, location=loc, rotation=rotation)
    obj = link_only(bpy.context.object)
    obj.name = name
    obj.data.materials.append(mat)
    return obj


def empty(name):
    obj = bpy.data.objects.new(name, None)
    collection.objects.link(obj)
    return obj


root = empty("IT_Auditorium_Root")
root["reference"] = "auditorium-reference.png"
root["assumptions"] = (
    "Single 1200x499 photograph; dimensions inferred from auditorium conventions. "
    "No foreground spectator. Symmetry is assumed where the reference is occluded."
)

# Shell, raked stalls floor, stage, and rear wall.
box("Stalls_Raked_Floor", (0, -6.0, -0.15), (24.0, 23.0, 0.35), MAT["wood_dark"])
box("Stage_Deck", (0, 9.0, 0.65), (18.0, 10.0, 0.55), MAT["stage"], 0.08)
box("Stage_Apron", (0, 3.8, 0.42), (19.5, 1.35, 0.60), MAT["stage"], 0.10)
box("Rear_Stage_Wall", (0, 14.25, 5.8), (18.0, 0.45, 11.2), MAT["burgundy"])
box("Rear_Auditorium_Wall", (0, -18.0, 5.4), (30.0, 0.5, 10.8), MAT["wood_dark"])
for side in (-1, 1):
    box(f"Side_Wall_{side:+d}", (side * 15.0, -1.5, 5.6), (0.5, 33.0, 11.2), MAT["wood_dark"])
    for y in (-13.5, -8.5, -3.5, 1.5, 6.5, 11.5):
        box(f"Wall_Pilaster_{side:+d}_{y:+.1f}", (side * 14.72, y, 4.8), (0.42, 0.60, 9.4), MAT["wood"], 0.06)
        box(f"Wall_Panel_{side:+d}_{y:+.1f}", (side * 14.70, y + 1.9, 4.5), (0.18, 3.1, 6.7), MAT["burgundy"], 0.04)

# Broad central aisle, two narrower side aisles, and visible stair nosings.
for row in range(14):
    y = -14.8 + row * 1.22
    z = 0.03 + row * 0.185
    box(f"Riser_{row:02d}", (0, y + 0.48, z - 0.10), (23.0, 1.18, 0.20), MAT["wood_dark"])
    for x in (-5.0, 5.0):
        box(f"Aisle_Nosing_{row:02d}_{x:+.1f}", (x, y - 0.12, z + 0.07), (1.25, 0.10, 0.10), MAT["gold"])

# One combined seat mesh, then linked-data instances for laptop-friendly detail.
def combined_boxes(name, boxes):
    verts, faces = [], []
    for cx, cy, cz, sx, sy, sz in boxes:
        base = len(verts)
        verts += [(cx + x * sx / 2, cy + y * sy / 2, cz + z * sz / 2)
                  for x, y, z in [(-1,-1,-1),(1,-1,-1),(1,1,-1),(-1,1,-1),(-1,-1,1),(1,-1,1),(1,1,1),(-1,1,1)]]
        faces += [[base+i for i in f] for f in [(0,3,2,1),(4,5,6,7),(0,1,5,4),(1,2,6,5),(2,3,7,6),(3,0,4,7)]]
    mesh = bpy.data.meshes.new(name + "_Mesh")
    mesh.from_pydata(verts, [], faces)
    mesh.materials.append(MAT["velvet"])
    mesh.update()
    return mesh


seat_mesh = combined_boxes("Auditorium_Seat", [
    (0, 0.06, 0.58, 0.78, 0.66, 0.16),
    (0, 0.34, 1.18, 0.78, 0.15, 1.05),
    (-0.46, 0.05, 0.78, 0.10, 0.72, 0.17),
    (0.46, 0.05, 0.78, 0.10, 0.72, 0.17),
    (-0.34, 0.27, 0.28, 0.08, 0.08, 0.56),
    (0.34, 0.27, 0.28, 0.08, 0.08, 0.56),
])
for row in range(14):
    y = -14.8 + row * 1.22
    z = 0.20 + row * 0.185
    xs = [-10.7 + i * 1.08 for i in range(20)]
    for col, x in enumerate(xs):
        if abs(x) < 0.9 or 4.35 < abs(x) < 5.55:
            continue
        obj = bpy.data.objects.new(f"Seat_R{row:02d}_C{col:02d}", seat_mesh)
        collection.objects.link(obj)
        obj.location = (x, y, z)
        obj.rotation_euler[2] = -x * 0.0028

# Two stacked side balcony tiers with floors, fronts, rails, supports, and compact seating.
for tier, z in enumerate((4.25, 7.15), 1):
    for side in (-1, 1):
        x = side * 11.9
        box(f"Balcony_{tier}_Slab_{side:+d}", (x, -2.0, z), (5.6, 19.0, 0.42), MAT["stone"], 0.10)
        box(f"Balcony_{tier}_Front_{side:+d}", (side * 9.35, -2.0, z + 0.82), (0.45, 19.0, 1.35), MAT["stone"], 0.10)
        box(f"Balcony_{tier}_Burgundy_Inlay_{side:+d}", (side * 9.10, -2.0, z + 0.82), (0.12, 17.8, 0.72), MAT["burgundy"], 0.03)
        box(f"Balcony_{tier}_Brass_Rail_{side:+d}", (side * 9.05, -2.0, z + 1.58), (0.09, 18.0, 0.09), MAT["gold"])
        for y in (-9.8, -4.6, 0.6, 5.8):
            box(f"Balcony_{tier}_Pier_{side:+d}_{y:+.1f}", (side * 13.4, y, z - 1.55), (0.62, 0.62, 3.1), MAT["stone"], 0.06)
        # Balcony chairs face the stage and remain clear of the front balustrade.
        for ridx, y in enumerate((-7.8, -5.2, -2.6, 0.0, 2.6, 5.2)):
            for cidx in range(3):
                sx = side * (10.35 + cidx * 0.82)
                obj = bpy.data.objects.new(f"BalconySeat_T{tier}_{side:+d}_{ridx}_{cidx}", seat_mesh)
                collection.objects.link(obj)
                obj.location = (sx, y, z + 0.36 + cidx * 0.08)
                obj.scale = (0.70, 0.70, 0.70)

# Proscenium frame, reveals, stage opening, and decorative banding.
for side in (-1, 1):
    box(f"Proscenium_Pier_{side:+d}", (side * 9.25, 5.6, 6.0), (1.55, 2.15, 11.5), MAT["wood"], 0.16)
    box(f"Proscenium_Inner_{side:+d}", (side * 8.25, 5.25, 6.0), (0.42, 1.35, 10.2), MAT["gold"], 0.06)
    for z in (1.3, 3.3, 5.3, 7.3, 9.3):
        box(f"Pier_Block_{side:+d}_{z:.1f}", (side * 9.25, 4.45, z), (1.82, 0.36, 0.30), MAT["gold"], 0.04)
box("Proscenium_Header", (0, 5.65, 11.15), (20.0, 2.15, 1.55), MAT["wood"], 0.18)
box("Proscenium_Gold_Band", (0, 4.48, 10.35), (17.0, 0.34, 0.30), MAT["gold"], 0.05)
# The opening stays physically empty so the stage and organ remain visible from
# both the reference and oblique cameras; dark wing panels frame it at the sides.
for side in (-1, 1):
    box(f"Stage_Wing_{side:+d}", (side * 7.65, 8.1, 5.5), (0.55, 4.0, 8.2), MAT["black"], 0.04)
box("Stage_Rear_Burgundy", (0, 13.95, 5.3), (15.2, 0.25, 8.6), MAT["burgundy"])

# Rear organ facade with casework, pipes, consoles and side towers.
box("Organ_Case", (0, 13.55, 5.65), (10.2, 0.72, 7.2), MAT["wood"], 0.12)
box("Organ_Base", (0, 13.10, 2.25), (11.2, 1.18, 1.2), MAT["wood_dark"], 0.08)
for i in range(19):
    x = (i - 9) * 0.48
    height = 2.3 + (1 - abs(i - 9) / 10) * 3.0
    cylinder(f"Organ_Pipe_{i:02d}", (x, 12.98, 5.2 + height / 2), 0.115, height, MAT["gold"], 20)
for side in (-1, 1):
    box(f"Organ_Tower_{side:+d}", (side * 5.1, 13.2, 6.0), (1.1, 1.05, 7.6), MAT["wood"], 0.09)

# Coffered ceiling and warm practical lights.
box("Ceiling_Plane", (0, -1.8, 11.75), (29.0, 31.0, 0.32), MAT["ceiling"])
for x in (-12, -8, -4, 0, 4, 8, 12):
    box(f"Ceiling_Beam_X_{x:+d}", (x, -2.0, 11.35), (0.28, 29.0, 0.50), MAT["wood"], 0.04)
for y in (-14, -9.5, -5, -0.5, 4, 8.5):
    box(f"Ceiling_Beam_Y_{y:+.1f}", (0, y, 11.35), (28.0, 0.28, 0.50), MAT["wood"], 0.04)
for x in (-10, -5, 0, 5, 10):
    for y in (-12, -7.5, -3, 1.5, 6):
        cylinder(f"Ceiling_Lamp_{x:+d}_{y:+.1f}", (x, y, 11.02), 0.13, 0.22, MAT["light"], 20)

# Doors, wall sconces, and stage stairs provide scale cues visible in oblique views.
for side in (-1, 1):
    for y in (-13.0, -3.0, 7.0):
        box(f"Door_{side:+d}_{y:+.1f}", (side * 14.72, y, 1.45), (0.16, 2.0, 2.9), MAT["black"], 0.04)
        cylinder(f"Sconce_{side:+d}_{y:+.1f}", (side * 14.45, y, 5.6), 0.18, 0.35, MAT["light"], 20, (0, math.pi/2, 0))
for side in (-1, 1):
    for i in range(4):
        box(f"Stage_Step_{side:+d}_{i}", (side * 7.7, 3.0 - i * 0.32, 0.10 + i * 0.13), (3.0, 0.75, 0.22), MAT["stage"], 0.03)

# Camera and lighting.
def point_camera(obj, target):
    obj.rotation_euler = (Vector(target) - obj.location).to_track_quat('-Z', 'Y').to_euler()


for name in ("IT_Reference_Camera", "IT_Oblique_Camera"):
    old = bpy.data.objects.get(name)
    if old:
        bpy.data.objects.remove(old, do_unlink=True)

cam_data = bpy.data.cameras.new("IT_Reference_Camera_Data")
cam = bpy.data.objects.new("IT_Reference_Camera", cam_data)
collection.objects.link(cam)
cam.location = (0, -16.8, 6.4)
cam.data.lens = 27
point_camera(cam, (0, 5.5, 4.9))

oblique_data = bpy.data.cameras.new("IT_Oblique_Camera_Data")
oblique = bpy.data.objects.new("IT_Oblique_Camera", oblique_data)
collection.objects.link(oblique)
oblique.location = (-5.8, -13.8, 8.8)
oblique.data.lens = 34
point_camera(oblique, (0, 2.0, 4.5))

for obj in list(bpy.data.objects):
    if obj.name.startswith("IT_Key_") or obj.name.startswith("IT_Fill_"):
        bpy.data.objects.remove(obj, do_unlink=True)

def area_light(name, loc, energy, size, color, target):
    data = bpy.data.lights.new(name + "_Data", "AREA")
    data.energy, data.shape, data.size, data.color = energy, "DISK", size, color
    obj = bpy.data.objects.new(name, data)
    collection.objects.link(obj)
    obj.location = loc
    point_camera(obj, target)
    return obj


area_light("IT_Key_Stage", (0, 1.0, 10.8), 5200, 8.0, (1.0, 0.74, 0.52), (0, 9, 1.5))
area_light("IT_Fill_Stalls", (0, -11.0, 10.5), 3600, 10.0, (0.88, 0.72, 0.58), (0, -3, 1.0))
area_light("IT_Fill_Left", (-11.0, -1.0, 8.0), 2400, 6.0, (0.72, 0.76, 0.86), (0, 3, 3.5))
area_light("IT_Fill_Right", (11.0, -1.0, 8.0), 2400, 6.0, (0.72, 0.76, 0.86), (0, 3, 3.5))

scene = bpy.context.scene
scene.render.engine = "BLENDER_EEVEE"
scene.render.resolution_x = 1200
scene.render.resolution_y = 600
scene.render.resolution_percentage = 100
scene.render.image_settings.file_format = "PNG"
scene.render.film_transparent = False
scene.world.color = (0.025, 0.020, 0.018)
for look in ("AgX - Medium High Contrast", "AgX - Medium High Contrast"):
    try:
        scene.view_settings.look = look
        break
    except TypeError:
        pass

# Architecture evidence renders exclude preserved user/asset collections, then
# restore every visibility flag before the versioned .blend is saved.
visibility = {c.name: c.hide_render for c in bpy.data.collections if c != collection}
for c in bpy.data.collections:
    if c != collection:
        c.hide_render = True
scene.camera = cam
scene.render.filepath = str(OUT / "immersive_theatre_auditorium_v2_reference.png")
bpy.ops.render.render(write_still=True)
scene.camera = oblique
scene.render.filepath = str(OUT / "immersive_theatre_auditorium_v2_oblique.png")
bpy.ops.render.render(write_still=True)
scene.camera = cam
for name, hidden in visibility.items():
    if bpy.data.collections.get(name):
        bpy.data.collections[name].hide_render = hidden

blend_path = OUT / "immersive_theatre_auditorium_v2.blend"
bpy.ops.wm.save_as_mainfile(filepath=str(blend_path))

result = {
    "blend": str(blend_path),
    "reference_render": str(OUT / "immersive_theatre_auditorium_v2_reference.png"),
    "oblique_render": str(OUT / "immersive_theatre_auditorium_v2_oblique.png"),
    "architecture_objects": len(collection.all_objects),
    "seat_instances": len([o for o in collection.all_objects if o.name.startswith("Seat_") or o.name.startswith("BalconySeat_")]),
    "preserved_collections": [c.name for c in bpy.data.collections if c.name != COLLECTION],
}
