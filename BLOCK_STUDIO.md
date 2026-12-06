# Block Studio

Start from this directory with the existing application Python:

```powershell
.\.venv\Scripts\python.exe -m streamlit run app.py --server.address 127.0.0.1 --server.port 8502 --browser.gatherUsageStats false
```

`START_BLOCK_STUDIO.bat` runs the same command without installing anything. An occupied port produces an error; no other process is stopped.

1. Select an archive image in **01 / Explore**, then open **07 / Block Studio**.
2. Expand **Paint a new object**. Paint the complete object; use Erase, brush size, Undo, Redo and Clear as needed. Inspect the separate RGBA preview. Masks are keyed by the source's resolved path and displayed image contents; changing images cannot reuse another image's mask.
3. Choose 4–16 colors (default 8), then **Create project / Extract selected palette**. Each selected, nontransparent pixel counts once, without compositing transparency against a background. A source with fewer distinct colors has fewer swatches. C01 etc. are stable project IDs, not official LEGO numbers.
4. Click **Infer 3D mesh / Retry inference**. This uses the installed isolated TripoSR runtime at mesh resolution 96. It never substitutes fixture geometry or an extruded mask. Wait for completion, then **Voxelize cached mesh**. Resolution, Y depth scale and interior policy affect this CPU step only. Reducing resolution lowers detail and block count. Block Size affects physical scale only.
5. Drag to orbit, right-drag or Shift-drag to pan, scroll to zoom, and click to pick. Z is up. Select Block, Row X, Column Z or Depth Y. Segments stop at gaps. Resize with the integer slider or number box. Start means negative axis, End positive axis; Both splits changes and gives the odd extra to End. Extension stops at collisions and limits. Added blocks inherit endpoint colors. Coordinate addition permits restarting an empty model.
6. Apply palette colors; add, delete or move blocks by integer steps. Slider motion previews immediately and commits one undo action at release. Undo/Redo, Reset View and undoable Reset to Generated Model are local controls. The numeric count accepts the full remaining budget; the slider uses a practical range around the current segment size.
7. Edits and camera gestures save automatically to `exports/block_studio/<project-id>/project.json`. Download final JSON or open a saved/uploaded JSON. Keep the project folder: PNG input/mask, stroke recipe, AI mesh, voxel results and immutable Blender transfer snapshots are referenced, not embedded in JSON. Existing model weights and environments are never copied into projects.
8. Expand **Send / Update in Blender**. With size override off, Blender uses Block Size exactly; an explicit size override uniformly rescales all cubes. Set base-center placement, keep Blender in Object Mode with its official MCP server started, then send. Each project owns one combined mesh in `Stage_Atlas_Block_Studio`. Cubes retain separate vertices/faces, palette materials and relative coordinates. Repeated sends update that project's object; different IDs coexist. Browser state survives transfer failures.

## Geometry and safety limits

The same Z-up integer cube centers are used in the viewport and JSON. Blender applies a uniform scale, centers X/Y, places the bottom at the configured Z, then applies placement. Each cube has eight disconnected vertices and six quad faces so it can be selected as linked geometry in Edit Mode.

Voxelization transforms mesh Y by Depth Scale and chooses pitch from its longest dimension / Resolution. The subdivided triangle surface is rasterized onto a regular grid. Enclosed volume fills fully enclosed cavities. For non-watertight meshes, open regions remain shells and a warning explicitly reports this; no automatic gap sealing or silhouette extrusion is used. Surface-only mode does not fill interiors. Voxel colors use the nearest inferred vertex followed by nearest palette RGB. Hidden surfaces and interior colors are inferred approximations.

Limits: 12–64 voxels along the longest mesh dimension; 400,000 grid cells checked before raster/fill allocation; bounded surface subdivision estimate; 500,000 mesh vertices/triangles; 150 MB mesh JSON; 20,000 output/edit blocks; integer coordinates within ±4096; 12 MB project/generated JSON. Oversized output fails rather than truncating the shape. CPU voxelization and GPU inference run in separate processes. Inference uses the existing runtime lock to prevent concurrent GPU jobs. Exited workers without terminal status become retryable failures; unrelated processes are never terminated.

The perspective viewport uses local WebGL instancing and ray/AABB picking, without CDN assets. A project epoch and monotonically increasing client sequence synchronize complete edited state; stale acknowledgments cannot replace newer frontend edits. Camera drags use a four-pixel threshold and do not act as picks. Undo history holds up to 30 modeling actions during the editor session; reopening restores final geometry and camera, not the undo history.

## Verification

See `verification/BLOCK_STUDIO_RESULTS.md` and the JSON reports for executed checks and the distinction between fixture tests and real inference. Re-run individual scripts with the Python environments indicated there. Generated verification projects are explicitly labeled fixtures or real archive inference; fixture geometry is never an AI fallback.
