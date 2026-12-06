# Stage Atlas / Color Blocks + Paint to 3D

This update adds two independent English panels to your existing Streamlit app. It preserves the archive, search, selection, optional SAM cutouts and original collage controls. Neither new workflow requires background removal or another ML checkpoint. Existing dependencies are sufficient.

## Install on your Windows laptop

1. Stop the existing Stage Atlas server using Ctrl+C in its terminal. Keep Blender open if you wish.
2. Extract the ZIP into a **separate folder**, such as Downloads/Stage_Atlas_3D_Update. Do not run it inside the ZIP viewer.
3. Double-click INSTALL_UPDATE.bat. It targets `D:\Software\JN\week4\Stage_Atlas` and uses that project's existing Python environment. It backs up replaced files under `backups/spatial-update-<timestamp>` before copying the update.
4. Start `D:\Software\JN\week4\Stage_Atlas\START.bat` and refresh http://localhost:8501. Keep the server terminal open. If port 8501 is occupied, stop the earlier Stage Atlas process first.
5. There should now be five tabs, including **04 / Color Blocks** and **05 / Paint to 3D**.

The installer does not copy or remove datasets, original pictures, model weights, exports, cutouts or Blender scenes. The update ZIP contains no model downloads or image originals. The code is based on the source files you uploaded on 12 November 2026.

For a different project location, run the installer with your project's Python:

```powershell
& 'YOUR_PROJECT\.venv\Scripts\python.exe' '.\install_update.py' --target 'YOUR_PROJECT'
```

## 04 / Color Blocks

1. Select original images in **01 / Explore**.
2. Open **04 / Color Blocks**, choose palette colors, cubes per image, initial size and gap.
3. Click **Extract colors / Generate blocks**. The palette uses Pillow median-cut quantization of visible pixels. It includes stage/background colors; it does not classify artistic traditions.
4. The canvas is a **top view**: X/Y are the floor plane and Z is height. Click to select a cube, drag to move it, or Shift-click to add/remove cubes from the selection. Use Select all to edit a group.
5. Edit X, Y, Z, Cube size and rotation fields under the canvas. For multiple cubes, position edits translate the group; size and rotation set the same values for each selected cube. The top view shows Z rotation; X/Y rotations are visible in Blender.
6. Changes save after a completed drag or field change. Click outside an edited field before sending. The JSON auto-saves in `exports/color_blocks_scene.json`, and is restored on restart. Download JSON for a separate copy. Generating again replaces the webpage composition; changing archive selection alone does not.
7. Keep Blender in Object Mode, with its official MCP add-on **Server is running**, then click **Send / Update Color Blocks in Blender**.

Each selected image gets its own palette. Cubes begin at equal size. Color proportions determine their counts using largest-remainder rounding, so rare colors can receive zero cubes when the cube count is small. Maximum total: 600 cubes. The canvas provides position/size editing; it is not a full perspective 3D viewport.

Blender uses `Stage_Atlas_Color_Blocks`. Repeated sends reuse stable cube IDs. Cubes removed by regeneration are hidden, not deleted. Other scene collections are left alone.

## 05 / Paint to 3D

1. Select original images in Explore and open **05 / Paint to 3D**.
2. Choose the image. Paint over **the entire region** you want to turn into a model, not just its outline. Adjust brush size, use Erase for holes, Undo for the last stroke, or Clear to restart.
3. Choose Model height, Extrusion thickness and Mesh resolution. Use image texture is optional. Height refers to the full image frame, so a partial painted region occupies the corresponding fraction of that height.
4. Click **Generate 3D preview**. Adjust Preview angle to inspect thickness. The preview shows geometry; the image texture is applied in Blender.
5. After changing paint strokes or geometry settings, generate the preview again. Sending a stale preview is disabled.
6. Click **Send / Update Painted Model in Blender**. The model is a real closed mesh in `Stage_Atlas_Painted_Models`, upright in the X/Z plane with depth along Y. One model per source image is updated on repeated sends. Models for other images are retained.

Painting selects exactly what you brush. It does **not** automatically identify a whole person or reconstruct the unseen back of an object. This implementation makes a closed silhouette/relief by extruding a raster mask. Holes and disconnected islands are preserved. Edges follow the selected grid resolution; thin details smaller than one cell can disappear. Raise resolution for finer edges (up to 192 on the longest image side).

Brush drawings auto-save by image content in `exports/paint_*.json`; geometry settings must be chosen again after a restart. Prepared texture PNGs and model recipes are saved separately in exports. Original images are not edited.

## Blender connection and model editing

The existing `blender_controls.py` official MCP stdio connection is reused. The configured server remains `D:\Software\JN\week4\tools\blender_mcp\mcp`. No custom socket bridge is added.

The webpage changes Blender only when a Send / Update button is pressed. A running server on your laptop is required; the downloadable update has not been installed on your laptop by this chat.

Sending is one-way: webpage edits update Blender, but manual Blender edits do not sync back. Duplicate generated objects outside the managed collection before further manual modelling. To prevent accidental overwrite of custom behaviour, updates stop if a managed object has added modifiers, animation, constraints, parenting or external collection links. Do not move original scene objects into these managed collections.

Save your Blender scene normally after checking the result. The app does not overwrite `.blend` files.

## Restore the previous app

Stop Streamlit. Copy replaced files from the timestamped backup folder back into the project, preserving their relative paths. The backup's install_manifest.json lists added files; they can be kept unused or removed. Your data and scenes are unaffected.
