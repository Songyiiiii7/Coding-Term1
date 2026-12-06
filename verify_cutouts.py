"""Run real SAM and optional Blender MCP checks using the saved selection."""
import argparse
import asyncio
import json
from pathlib import Path
from PIL import Image
from core import BASE, load_data
from cutouts import find_checkpoint, generate_cutout
from blender_controls import send_to_blender, _send


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--blender', action='store_true')
    args = parser.parse_args()
    records = json.loads((BASE/'exports/stage_selection.json').read_text(encoding='utf-8'))['items']
    _, _, detections, _ = load_data()
    item = next(r for r in records if not detections[(detections.image_id==r['id']) & (detections.class_name=='person') & (detections.confidence>=0.25)].empty)
    people = detections[(detections.image_id==item['id']) & (detections.class_name=='person') & (detections.confidence>=0.25)]
    boxes = people[['x1','y1','x2','y2']].to_numpy().tolist()
    checkpoint = find_checkpoint()
    if not checkpoint:
        raise RuntimeError('Download SAM checkpoint in the app first.')
    cutout = generate_cutout(item['path'], boxes, checkpoint, lambda m: print(m, flush=True))
    with Image.open(cutout) as image, Image.open(item['path']) as original:
        assert image.mode=='RGBA' and image.size==original.size
        assert image.getchannel('A').getextrema()==(0,255)
    mtime = cutout.stat().st_mtime_ns
    assert generate_cutout(item['path'],boxes,checkpoint)==cutout
    assert cutout.stat().st_mtime_ns==mtime
    try:
        generate_cutout(item['path'],[],checkpoint)
    except ValueError:
        pass
    else:
        raise AssertionError('Empty prompts must fail')
    report = dict(source=item['path'],cutout=str(cutout),checkpoint=str(checkpoint),
                  rgba=True,cache_reused=True,empty_prompt_rejected=True)
    if args.blender:
        # Back up the live scene before exercising the existing collage update.
        backup = BASE/'backups'/'blender-before-cutout-test.blend'
        preflight = "import bpy\nresult={'scene':bpy.context.scene.name,'objects':[{'name':o.name,'source':o.get('source_path')} for o in bpy.data.objects], 'version':bpy.app.version_string}"
        report['before'] = asyncio.run(_send(preflight,print))
        backup_code = f"import bpy\nbpy.ops.wm.save_as_mainfile(filepath={str(backup)!r},copy=True)\nresult={{'backup':{str(backup)!r}}}"
        report['backup'] = asyncio.run(_send(backup_code,print))
        items = [dict(path=str(cutout) if r['id']==item['id'] else r['path'], source_path=r['path']) for r in records]
        report['updates'] = {}
        for layout in ('Row','Grid','Arc'):
            report['updates'][layout] = send_to_blender(items,layout=layout,progress=print)
        report['repeat'] = send_to_blender(items,layout='Grid',progress=print)
        assert report['repeat']['created']==0
        inspect = """import bpy
objects=[o for o in bpy.data.collections['Stage_Atlas_Collage'].objects if not o.hide_render and o.get('source_path')]
checks=[]
for o in objects:
    mat=o.data.materials[0]
    links=mat.node_tree.links
    alpha=any(l.from_node.type=='TEX_IMAGE' and l.from_socket.name=='Alpha' and l.to_node.type=='MIX_SHADER' for l in links)
    checks.append({'name':o.name,'source':o['source_path'],'original':o['original_source_path'],'alpha_link':alpha,'width':o.dimensions.x,'height':o.dimensions.z})
result={'objects':checks,'count':len(objects)}
"""
        report['scene'] = asyncio.run(_send(inspect,print))
        assert report['scene']['count']==len(items)
        assert all(o['alpha_link'] for o in report['scene']['objects'])
        # Original -> cutout switches must also reuse every plane.
        report['originals'] = send_to_blender([dict(path=r['path']) for r in records],layout='Grid',progress=print)
        assert report['originals']['created']==0
        report['restored_cutouts'] = send_to_blender(items,layout='Grid',progress=print)
        assert report['restored_cutouts']['created']==0
    (BASE/'cutouts'/'verification.json').write_text(json.dumps(report,indent=2),encoding='utf-8')
    print(json.dumps(report,indent=2),flush=True)


if __name__=='__main__':
    main()
