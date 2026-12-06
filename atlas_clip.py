"""Shared offline CLIP matching for archive images and painted cutouts."""
import base64
from io import BytesIO
from threading import RLock

import numpy as np
import streamlit as st
from PIL import Image

from core import BASE, MODEL

CACHE = BASE.parent.parent / 'week3' / '_models' / 'huggingface'
OBJECT_TYPES = [
    'costume or garment', 'embroidered headdress', 'stage curtain or drapery',
    'chair or furniture', 'stage floor or platform', 'scenic wall or backdrop',
    'handheld stage prop', 'mask or painted face', 'decorative ornament',
]


@st.cache_resource
def encoder():
    import torch
    from transformers import CLIPModel, CLIPProcessor

    model = CLIPModel.from_pretrained(MODEL, local_files_only=True, cache_dir=CACHE).eval()
    processor = CLIPProcessor.from_pretrained(MODEL, local_files_only=True, cache_dir=CACHE)
    return torch, model, processor, RLock()


def projected(features):
    # Newer transformers return the projected features on the output object.
    if hasattr(features, 'pooler_output'):
        features = features.pooler_output
    vectors = features.float().cpu().numpy()
    return vectors / np.maximum(np.linalg.norm(vectors, axis=1, keepdims=True), 1e-12)


@st.cache_data(max_entries=96, show_spinner=False)
def text_vectors(prompts):
    torch, model, processor, lock = encoder()
    with lock, torch.inference_mode():
        encoded = processor(text=list(prompts), return_tensors='pt', padding=True, truncation=True)
        return projected(model.get_text_features(**encoded))


@st.cache_data(max_entries=64, show_spinner=False)
def suggest(image_url, mask_url, material_names):
    torch, model, processor, lock = encoder()
    def decode(url):
        with Image.open(BytesIO(base64.b64decode(url.split(',', 1)[1]))) as image:
            return image.convert('RGBA')

    source, mask = decode(image_url), decode(mask_url)
    from PIL import ImageChops
    opacity = ImageChops.multiply(source.getchannel('A'), mask.getchannel('A'))
    bounds = opacity.getbbox()
    if not bounds:
        return None
    source.putalpha(opacity)
    cutout = source.crop(bounds)
    cutout.thumbnail((224, 224), Image.Resampling.LANCZOS)
    preview = Image.new('RGB', (224, 224), '#b5b5b5')
    preview.paste(cutout, ((224-cutout.width)//2, (224-cutout.height)//2), cutout)
    with lock, torch.inference_mode():
        image_vector = projected(model.get_image_features(**processor(images=preview, return_tensors='pt')))[0]
    types = text_vectors(tuple('a photo of a theatrical '+name for name in OBJECT_TYPES))
    swatches = text_vectors(tuple('a close-up photo of a stage object made of '+name for name in material_names))
    ranked = np.argsort(-(swatches @ image_vector), kind='stable')[:4]
    return dict(object_type=OBJECT_TYPES[int(np.argmax(types @ image_vector))],
                materials=[material_names[i] for i in ranked])
