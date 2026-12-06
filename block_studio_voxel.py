"""Isolated CPU voxelizer, executed with the installed TripoSR Python."""
import argparse
import json
import time
import traceback
from pathlib import Path
import numpy as np


def voxelize(data, palette, resolution=24, depth_scale=1., max_blocks=12000, fill='Enclosed volume'):
    import trimesh
    from scipy.ndimage import binary_fill_holes
    from scipy.spatial import cKDTree
    if not 12<=resolution<=64 or not .25<=depth_scale<=3 or not 100<=max_blocks<=20000: raise ValueError('Voxel settings exceed safety limits.')
    v=np.asarray(data['vertices'],dtype=np.float64);f=np.asarray(data['faces'],dtype=np.int64)
    if v.ndim!=2 or v.shape[1]!=3 or len(v)>500000 or f.ndim!=2 or f.shape[1]!=3 or len(f)>500000 or not np.isfinite(v).all(): raise ValueError('Invalid or oversized mesh (500,000 vertices / triangles maximum).')
    if len(v)<4 or len(f)<4 or f.min()<0 or f.max()>=len(v): raise ValueError('Mesh contains invalid triangles.')
    v=v.copy();v[:,1]*=depth_scale
    extent=np.ptp(v,axis=0);pitch=float(extent.max()/resolution)
    if pitch<=1e-9: raise ValueError('Mesh has no volume.')
    shape=np.ceil(extent/pitch).astype(int)+5
    # Check BEFORE surface subdivision, matrix creation, or interior fill.
    if np.prod(shape)>400000 or np.any(shape>70): raise ValueError('Requested grid exceeds the memory budget. Reduce resolution.')
    mesh=trimesh.Trimesh(v,f,process=False)
    estimate=float(mesh.area/pitch**2)*24+len(f)*4
    if estimate>5000000: raise ValueError('Mesh subdivision would exceed the memory budget. Reduce resolution or simplify the mesh.')
    watertight=bool(mesh.is_watertight)
    surface=mesh.voxelized(pitch,method='subdivide',max_iter=8)
    matrix=surface.matrix
    if matrix.size>400000: raise ValueError('Surface grid exceeded the allocation budget.')
    if fill=='Enclosed volume':
        matrix=binary_fill_holes(matrix)
    elif fill!='Surface only': raise ValueError('Unknown fill policy.')
    count=int(np.count_nonzero(matrix))
    if count>max_blocks: raise ValueError(f'Voxelization needs {count:,} blocks; the limit is {max_blocks:,}. Reduce resolution or raise the block limit, then retry. The cached mesh is preserved.')
    if count==0: raise ValueError('No occupied voxels were produced.')
    indices=np.argwhere(matrix)
    points=surface.indices_to_points(indices)
    # Integer coordinates, origin centered in X/Y and bottom cube on Z=0.
    coords=np.rint(points/pitch).astype(int)
    coords[:,:2]-=np.rint((coords[:,:2].max(0)+coords[:,:2].min(0))/2).astype(int)
    coords[:,2]-=coords[:,2].min()
    colors=np.asarray(data.get('colors',[]),dtype=float)
    if colors.ndim!=2 or len(colors)!=len(v) or colors.shape[1]<3 or not np.isfinite(colors).all(): raise ValueError('Cached mesh has no valid vertex colors.')
    colors=colors[:,:3]
    if colors.max()<=1: colors*=255
    nearest=cKDTree(v).query(points,workers=1)[1]
    rgb=colors[nearest]
    pal=np.asarray([c['rgb'] for c in palette],dtype=float)
    mapped=np.argmin(np.sum((rgb[:,None,:]-pal[None,:,:])**2,axis=2),axis=1)
    blocks=[[*map(int,q),palette[int(c)]['id']] for q,c in zip(coords,mapped)]
    if len({tuple(b[:3]) for b in blocks})!=len(blocks): raise ValueError('Voxelizer produced duplicate coordinates.')
    warning=None if watertight else 'The inferred mesh is not watertight. Only fully enclosed cavities are filled; open regions remain a voxel shell. No gap-closing or silhouette extrusion is applied.'
    return dict(blocks=blocks,watertight=watertight,warning=warning,pitch=pitch,dimensions=(np.ptp(coords,axis=0)+1).tolist(),color_method='Nearest inferred mesh vertex, then nearest palette RGB; hidden surfaces and interior blocks inherit their nearest inferred surface color.')


def main(job):
    def status(stage,message,**extra):
        temp=job/'status.tmp';temp.write_text(json.dumps(dict(stage=stage,message=message,updated=time.time(),**extra)));temp.replace(job/'status.json')
    try:
        request=json.loads((job/'request.json').read_text())
        path=Path(request.pop('mesh'))
        if path.stat().st_size>150_000_000: raise ValueError('Mesh JSON exceeds the 150 MB input limit.')
        status('voxelizing','Rasterizing inferred mesh and filling enclosed volume')
        result=voxelize(json.loads(path.read_text()),**request)
        temp=job/'generated.tmp';temp.write_text(json.dumps(result));temp.replace(job/'generated.json')
        status('complete',f"{len(result['blocks']):,} colored blocks ready",warning=result['warning'])
    except Exception as exc:
        traceback.print_exc();status('failed',str(exc))


if __name__=='__main__':
    parser=argparse.ArgumentParser();parser.add_argument('--job',required=True)
    main(Path(parser.parse_args().job).resolve())
