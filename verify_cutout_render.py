"""Render the real cutout in a temporary Blender scene through official MCP."""
import asyncio
import json
from PIL import Image
from core import BASE
from blender_controls import _send

output = BASE/'cutouts'/'blender-alpha-test.png'
code = '''import bpy, math
source = next(o for o in bpy.data.collections['Stage_Atlas_Collage'].objects if str(o.get('source_path','')).endswith('.png') and not o.hide_render)
scene = bpy.data.scenes.new('Stage_Atlas_Alpha_Verification')
plane = source.copy()
scene.collection.objects.link(plane)
plane.location = (0,0,0)
camera_data = bpy.data.cameras.new('Stage_Atlas_Test_Camera')
camera = bpy.data.objects.new('Stage_Atlas_Test_Camera', camera_data)
scene.collection.objects.link(camera)
camera.location = (0,-10,0)
camera.rotation_euler = (math.pi/2,0,0)
camera_data.type='ORTHO'
camera_data.ortho_scale=2.5
scene.camera=camera
scene.render.engine='CYCLES'
scene.cycles.device='CPU'
scene.cycles.samples=4
scene.render.resolution_x=128
scene.render.resolution_y=224
scene.render.resolution_percentage=100
scene.render.film_transparent=True
scene.render.image_settings.file_format='PNG'
scene.render.image_settings.color_mode='RGBA'
scene.render.filepath=OUTPUT_PATH
try:
    bpy.ops.render.render(write_still=True,scene=scene.name)
    result={'render':scene.render.filepath,'engine':scene.render.engine}
finally:
    bpy.data.objects.remove(plane,do_unlink=True)
    bpy.data.objects.remove(camera,do_unlink=True)
    bpy.data.cameras.remove(camera_data)
    bpy.data.scenes.remove(scene)
'''.replace('OUTPUT_PATH',repr(str(output)))
reply = asyncio.run(_send(code,print))
with Image.open(output) as image:
    assert image.mode=='RGBA'
    alpha=image.getchannel('A')
    assert alpha.getextrema()==(0,255)
    # Inside the plane's silhouette bounds: background must also be transparent.
    assert alpha.getpixel((10,100))==0
reply['alpha_extrema']=[0,255]
reply['transparent_inside_plane']=True
(BASE/'cutouts/render-verification.json').write_text(json.dumps(reply,indent=2))
print(reply)
