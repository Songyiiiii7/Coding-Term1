"""Prompted SAM cutouts. Originals are never modified; model loads are local only."""
import hashlib
import json
import os
from functools import lru_cache
from pathlib import Path
import urllib.request

import numpy as np
from PIL import Image, ImageDraw

BASE = Path(__file__).resolve().parent
MODEL_ID = 'facebook/sam-vit-base'
REVISION = '70c1a07f894ebb5b307fd9eaaee97b9dfc16068f'
MODEL_DIR = BASE / 'models' / 'sam-vit-base'
OUTPUT = BASE / 'cutouts'
FILES = ('config.json', 'preprocessor_config.json', 'model.safetensors')


def find_checkpoint():
    candidates = [MODEL_DIR]
    for root in (Path(os.environ.get('HF_HUB_CACHE', Path.home()/'.cache/huggingface/hub')),
                 BASE/'.cache/huggingface/hub'):
        candidates.extend((root/'models--facebook--sam-vit-base'/'snapshots').glob('*'))
    for path in candidates:
        if all((path/name).is_file() for name in FILES):
            return path
    return None


def download_checkpoint(progress=lambda fraction, message: None):
    MODEL_DIR.mkdir(parents=True, exist_ok=True)
    for index, name in enumerate(FILES):
        target = MODEL_DIR/name
        if target.is_file():
            continue
        partial = target.with_suffix(target.suffix+'.part')
        url = f'https://huggingface.co/{MODEL_ID}/resolve/{REVISION}/{name}'
        try:
            with urllib.request.urlopen(url, timeout=60) as response, partial.open('wb') as out:
                total = int(response.headers.get('Content-Length', 0))
                received = 0
                while chunk := response.read(1024*1024):
                    out.write(chunk)
                    received += len(chunk)
                    progress((index + (received/total if total else 0))/len(FILES),
                             f'Downloading {name}: {received/1048576:.1f} MB' +
                             (f' / {total/1048576:.1f} MB' if total else ''))
            partial.replace(target)
        except Exception as exc:
            raise RuntimeError(f'Download failed for {name}. Check your connection and retry: {exc}') from exc
    (MODEL_DIR/'checkpoint.json').write_text(json.dumps(dict(model=MODEL_ID, revision=REVISION)), encoding='utf-8')
    progress(1.0, 'SAM checkpoint ready')
    return MODEL_DIR


@lru_cache(maxsize=2)
def load_sam(checkpoint):
    import torch
    from transformers import SamModel, SamProcessor
    processor = SamProcessor.from_pretrained(checkpoint, local_files_only=True)
    model = SamModel.from_pretrained(checkpoint, local_files_only=True).eval()
    device = 'cuda' if torch.cuda.is_available() else 'cpu'
    return processor, model.to(device), device


def generate_cutout(source, boxes, checkpoint, progress=lambda message: None):
    import torch
    source, checkpoint = Path(source).resolve(strict=True), Path(checkpoint).resolve(strict=True)
    with Image.open(source) as original:
        image = original.convert('RGB')
    w, h = image.size
    boxes = [[float(v) for v in box] for box in boxes]
    if not boxes:
        raise ValueError('Choose at least one detected person or enter a manual box.')
    for x1, y1, x2, y2 in boxes:
        if not all(np.isfinite([x1,y1,x2,y2])) or not (0 <= x1 < x2 <= w and 0 <= y1 < y2 <= h):
            raise ValueError(f'Box must be inside the {w} × {h} image with left < right and top < bottom.')
    weights = checkpoint/'model.safetensors'
    identity = dict(source=str(source), source_sha256=hashlib.sha256(source.read_bytes()).hexdigest(),
                    boxes=boxes, checkpoint=str(checkpoint), model=MODEL_ID,
                    weights_size=weights.stat().st_size, weights_mtime=weights.stat().st_mtime_ns,
                    pipeline_version=1)
    key = hashlib.sha256(json.dumps(identity, sort_keys=True).encode()).hexdigest()
    OUTPUT.mkdir(exist_ok=True)
    target, metadata = OUTPUT/(key+'.png'), OUTPUT/(key+'.json')
    if target.is_file() and metadata.is_file():
        progress('Reusing cached cutout')
        return target
    progress('Loading SAM checkpoint (first use may take a minute)...')
    processor, model, device = load_sam(str(checkpoint))
    progress(f'Segmenting {len(boxes)} subject(s) on {device}...')
    inputs = processor(images=image, input_boxes=[boxes], return_tensors='pt')
    with torch.inference_mode():
        outputs = model(**{k:v.to(device) for k,v in inputs.items()
                           if k not in ('original_sizes','reshaped_input_sizes')}, multimask_output=True)
    masks = processor.post_process_masks(outputs.pred_masks.cpu(), inputs['original_sizes'],
                                         inputs['reshaped_input_sizes'])[0].numpy()
    scores = outputs.iou_scores[0].cpu().numpy()
    selected = [masks[i, int(np.argmax(scores[i]))] for i in range(len(boxes))]
    mask = np.logical_or.reduce(selected)
    if not mask.any() or mask.all():
        raise RuntimeError('SAM returned an empty or full-image mask. Refine the boxes or keep the original.')
    rgba = image.convert('RGBA')
    rgba.putalpha(Image.fromarray(mask.astype('uint8')*255))
    temporary = target.with_suffix('.tmp.png')
    rgba.save(temporary)
    temporary.replace(target)
    identity['scores'] = scores.tolist()
    identity['foreground_fraction'] = float(mask.mean())
    identity['checkpoint_revision'] = (checkpoint/'checkpoint.json').read_text() if (checkpoint/'checkpoint.json').exists() else checkpoint.name
    metadata.write_text(json.dumps(identity, indent=2), encoding='utf-8')
    return target


def checkerboard(path):
    with Image.open(path) as source:
        image = source.convert('RGBA')
    image.thumbnail((900, 700))
    board = Image.new('RGBA', image.size, '#dddddd')
    draw = ImageDraw.Draw(board)
    for y in range(0, image.height, 20):
        for x in range(0, image.width, 20):
            if (x//20+y//20)%2:
                draw.rectangle((x,y,x+19,y+19), fill='#ffffff')
    return Image.alpha_composite(board, image).convert('RGB')


def render_cutouts(rows, roots, detections):
    import streamlit as st
    from core import image_path
    for image_id in st.session_state.pop('reset_cutout_choices', []):
        st.session_state['use_cutout_'+image_id] = False
    items = []
    with st.expander('Remove background (selected images only)', expanded=False):
        st.caption('Select images → Generate cutouts → Preview and choose cutouts → Send / Update in Blender. Originals are kept. Only checked cutouts are sent.')
        checkpoint = find_checkpoint()
        custom = st.text_input('Local SAM checkpoint folder (optional)', value='',
                               help='Transformers SAM folder containing config.json, preprocessor_config.json and model.safetensors.')
        if custom.strip():
            checkpoint = Path(custom.strip())
            if not all((checkpoint/name).is_file() for name in FILES):
                st.error('Checkpoint folder is incomplete. Choose a compatible Transformers SAM checkpoint or clear this field to download SAM ViT-B.')
                checkpoint = None
        if checkpoint:
            st.caption('Checkpoint: '+str(checkpoint))
        elif st.button('Download SAM ViT-B checkpoint (375 MB)'):
            bar = st.progress(0.0, text='Starting download...')
            try:
                download_checkpoint(lambda fraction, message: bar.progress(min(fraction,1.0), text=message))
                st.rerun()
            except Exception as exc:
                st.error(str(exc))
        jobs = []
        for row in rows:
            source = image_path(row, roots)
            image_id = row['id']
            with st.container(border=True):
                st.write(row['filename'])
                try:
                    with Image.open(source) as original:
                        preview = original.convert('RGB')
                    w,h = preview.size
                except Exception as exc:
                    st.error(f'Cannot open {source}. Check the image folder: {exc}')
                    items.append(dict(id=image_id, source_path=str(source), path=str(source)))
                    continue
                people = detections[(detections.image_id==image_id)&(detections.class_name=='person')]
                boxes = people[['x1','y1','x2','y2']].to_numpy().tolist()
                boxes = [[max(0,min(w,b[0])),max(0,min(h,b[1])),max(0,min(w,b[2])),max(0,min(h,b[3]))] for b in boxes]
                draw = ImageDraw.Draw(preview)
                for i,box in enumerate(boxes):
                    draw.rectangle(box, outline='#ffffff', width=3)
                    draw.text((box[0],box[1]), f'Person {i+1}', fill='#ffffff', stroke_width=1, stroke_fill='#111111')
                st.image(preview, width=450)
                choices = st.multiselect('People to retain', range(len(boxes)),
                                         format_func=lambda i:f'Person {i+1}', key='subjects_'+image_id)
                manual = st.checkbox('Add a manual box', key='manual_'+image_id)
                prompts = [boxes[i] for i in choices]
                if not boxes:
                    st.info('No suitable person boxes were detected. Add a manual box or keep the original.')
                if manual:
                    st.caption(f'Pixel coordinates, measured from the top-left. Image size: {w} × {h}. Enter a tight box around your subject.')
                    cols = st.columns(4)
                    values = [cols[i].number_input(label, min_value=0, max_value=limit,
                              value=0, key=f'box_{image_id}_{i}')
                              for i,(label,limit) in enumerate(zip(['Left','Top','Right','Bottom'],[w,h,w,h]))]
                    prompts.append(values)
                prompt_key = json.dumps(prompts)
                jobs.append((image_id,source,prompts,prompt_key))
                result = st.session_state.get('cutout_'+image_id)
                usable = result and Path(result['path']).is_file() and result['source']==str(source) and result['prompts']==prompt_key and result['checkpoint']==str(checkpoint)
                if usable:
                    st.image(checkerboard(result['path']), width=450, caption='Cutout preview on checkerboard')
                    use = st.checkbox('Use this cutout in Blender', key='use_cutout_'+image_id)
                    st.caption('Uncheck to keep the original. Refine subjects and generate again if needed.')
                else:
                    use = False
                    if result:
                        st.caption('Settings changed. Generate again to preview a matching cutout; Blender will use the original meanwhile.')
                items.append(dict(id=image_id, source_path=str(source), path=result['path'] if use else str(source)))
        if st.button('Generate cutouts', disabled=not rows or checkpoint is None):
            bar = st.progress(0.0)
            messages = []
            for index,(image_id,source,prompts,prompt_key) in enumerate(jobs):
                if not prompts:
                    messages.append(f'{source.name}: skipped — choose people or add a manual box.')
                    continue
                try:
                    path = generate_cutout(source,prompts,checkpoint,
                           lambda message: bar.progress(index/max(len(jobs),1), text=source.name+': '+message))
                    st.session_state['cutout_'+image_id] = dict(path=str(path),source=str(source),prompts=prompt_key,checkpoint=str(checkpoint))
                    st.session_state.setdefault('reset_cutout_choices', []).append(image_id)
                    messages.append(f'{source.name}: ready for preview. Check Use this cutout in Blender to accept.')
                except Exception as exc:
                    messages.append(f'{source.name}: failed — {exc}. Refine the box, verify the checkpoint, or keep the original.')
                bar.progress((index+1)/max(len(jobs),1))
            st.session_state.cutout_messages = messages
            st.rerun()
        for message in st.session_state.get('cutout_messages', []):
            st.info(message)
    return items
