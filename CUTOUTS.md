# Stage Atlas cutouts

Restart: stop the running app with Ctrl+C in its terminal, then run `START.bat` in this folder. Open http://localhost:8501. Keep Blender open, in Object Mode, with the official MCP add-on server started.

1. Search and select images as before. Open the selection/export tab.
2. Expand **Remove background (selected images only)**. Numbered orange boxes reuse the existing YOLO detections at the current confidence threshold.
3. Choose one or more **People to retain** for each selected image. Nothing is selected automatically. If detection missed a subject, enable **Add a manual box** and enter Left, Top, Right, Bottom pixel coordinates from the top-left. Multiple detected people are combined into one cutout for that source image.
4. Click **Generate cutouts**. Only selected images with explicit subject prompts are processed. CPU inference may take a minute per image on first use. Empty/full-image masks fail with guidance; failed images keep their originals.
5. Inspect the checkerboard preview, then check **Use this cutout in Blender** for satisfactory results. Leave it unchecked to keep the original. Changing prompts, image folder, or checkpoint invalidates that approval until a matching cutout is generated and accepted.
6. Set Row, Grid, or Arc, image height, spacing, and depth. Click **Send / Update in Blender**. Original/cutout switches reuse the same plane, preserve the original aspect ratio, and connect PNG alpha through a Transparent/Emission shader mix for Material Preview and rendering.

## Storage and checkpoint

Original files and original JSON/CSV export behavior are preserved. RGBA PNGs and provenance JSON files live in `cutouts/`, separate from the source folders. Cache identity includes source content, boxes, checkpoint file identity, and pipeline version. Repeating the same generation reuses the PNG. Approval choices belong to the current app session; regenerate from cache and approve after restarting.

SAM uses the installed Transformers `SamProcessor`, `SamModel`, `input_boxes=[boxes]`, predicted IoU selection, and `post_process_masks` to restore masks to original resolution. No substitute rectangle mask or full-image fallback is used. The API was inspected in the actual installed package and tested with real inference.

Checkpoint: `facebook/sam-vit-base`, pinned revision `70c1a07f894ebb5b307fd9eaaee97b9dfc16068f`, downloaded to `models/sam-vit-base` (approximately 375 MB). Provenance is recorded in `models/sam-vit-base/checkpoint.json` and each generated cutout's JSON. Existing complete Transformers SAM folders in the project or standard Hugging Face cache are reused; you can also enter a local compatible checkpoint folder. Raw Ultralytics/SAM `.pt` or `.pth` weights are not interchangeable with this implementation. If no compatible checkpoint is available, the interface offers an explicit download with byte progress and retry guidance. Inference never downloads implicitly.

All required packages were already present in `.venv`; no global installation was performed. `requirements.txt` now explicitly includes `safetensors`. `START.bat` checks that the SAM classes can import and installs missing packages into this same `.venv`.

## Verification

Run from this folder using `.venv\Scripts\python.exe`:

```
.venv\Scripts\python.exe verify_cutouts.py --blender
.venv\Scripts\python.exe verify_cutout_ui.py
.venv\Scripts\python.exe verify_cutout_render.py
```

The Blender test uses the saved `exports/stage_selection.json`, backs up the live scene, and updates its collage through the existing official MCP stdio client. It exercises all three layouts, repeated updates, original/cutout switches, and alpha connections. It leaves the selected collage in Grid layout. `cutouts/verification.json` records the results. The render test uses a temporary scene and Cycles CPU, removes that scene afterward, and saves `cutouts/blender-alpha-test.png` plus `render-verification.json`.

File backups from before editing are under `backups/20261103-113005/`. The live Blender scene backup is `backups/blender-before-cutout-test.blend`. Existing saved `.blend` project files were not overwritten.

Remaining limits: masks are binary SAM silhouettes; fine hair, veils and translucent fabric may need refinement in an external editor. CUDA inference and a visual Material Preview screenshot were not tested; real CPU inference, material shader links and Cycles rendered transparency were tested. Existing CLIP search code was preserved; a fresh remote CLIP model download was not tested.
