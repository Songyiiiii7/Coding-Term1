import json
from pathlib import Path
import numpy as np
import pandas as pd

MODEL = 'openai/clip-vit-base-patch32'
BASE = Path(__file__).resolve().parent

def load_data():
    frames, matrices, detections, presets = [], [], [], {}
    for folder in sorted((BASE / 'data').iterdir()):
        summary = json.loads((folder/'analysis_summary.json').read_text(encoding='utf-8-sig'))
        if summary['clip_model'] != MODEL:
            raise ValueError('Incompatible CLIP model: '+summary['clip_model'])
        frame = pd.read_csv(folder/'manifest_enriched.csv').fillna('')
        ids = json.loads((folder/'embedding_ids.json').read_text(encoding='utf-8-sig'))
        matrix = np.load(folder/'clip_image_embeddings.npy', allow_pickle=False)
        if matrix.shape != (len(ids),512) or not np.isfinite(matrix).all() or len(set(ids)) != len(ids):
            raise ValueError('Invalid embedding data: '+folder.name)
        frame = frame.set_index('id').loc[ids].reset_index()
        frame['group'] = 'Chinese Opera' if 'Chinese' in summary['dataset'] else 'Theater'
        frame['asset_root'] = folder.name
        frames.append(frame)
        matrices.append(matrix / np.maximum(np.linalg.norm(matrix,axis=1,keepdims=True),1e-12))
        detections.append(pd.read_csv(folder/'detections.csv'))
        scores = pd.read_csv(folder/'clip_query_scores.csv').set_index('id')
        for q in pd.read_csv(folder/'clip_queries.csv').to_dict('records'):
            presets[q['description']] = scores[q['query_id']+'_similarity'].to_dict()
    frame = pd.concat(frames,ignore_index=True)
    if frame.id.duplicated().any(): raise ValueError('Duplicate image IDs')
    return frame, np.concatenate(matrices), pd.concat(detections,ignore_index=True), presets

def add_counts(frame, detections, confidence):
    result = frame.copy()
    valid = detections[detections.confidence >= confidence]
    result['people'] = result.id.map(valid[valid.class_name=='person'].groupby('image_id').size()).fillna(0).astype(int)
    return result, valid

def image_path(row, roots):
    root = roots.get(row['group'],'').strip()
    if root:
        return Path(root)/row['filename']
    return Path(row['local_path'])

def export_payload(rows, roots, query):
    return json.dumps({'project':'Stage Atlas','query':query,'clip_model':MODEL,
      'items':[{'id':r['id'],'dataset':r['group'],'path':str(image_path(r,roots)),
                'people':int(r['people']),'similarity':float(r['score']) if pd.notna(r['score']) else None}
               for r in rows]},ensure_ascii=False,indent=2)
