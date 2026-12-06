# Verification / 25 November 2026

Passed:
- `START.bat` runtime check: the existing `.venv\Scripts\python.exe` is present and the health endpoint at `http://127.0.0.1:8502/_stcore/health` returns HTTP 200.
- Python compilation: `app.py`, `atlas_projects.py`, `blender_voxel_asset.py`, and `blender_voxel_scene.py`.
- JavaScript syntax: `studio/editor.js`, `studio/stage.js`, and `studio/renderer.js`.
- Browser smoke test: entrance, Search Gallery, Object Creation, and Voxel Theatre load without visible errors.
- Search Gallery: 600 existing archive results remain available across Chinese Opera and Theater; three cross-search selections remained selected.
- Object Creation: persisted extraction reopened; deterministic blockify produced 301 occupied cubes; a duplicated and rotated second panel produced a 602-block assembly with reported dimensions of 5.00 × 0.22 × 2.43 m.
- Asset persistence: Save to Chest created stable asset `34710ff0c53c47ea937fe0e20211dc3f`, type `panel_assembly`, with 2 panels, 602 blocks, and a PNG preview. The shared Chest refreshed to 12 assets.
- Voxel Theatre: the saved assembly appeared under Assemblies as theatre-ready, produced a placement ghost, confirmed onto the floor, and became a selectable sixth placed instance with persistent transform values.
- Project persistence: project schema version 4 reopened with 12 assets, 2 editable panels, 6 placed instances, and 1 Project Album capture.
- Actual Blender 5.2 transfer: `IMMERSIVE_THEATRE_ASSETS` contains 602 editable block objects and 2 panel roots.
- Actual Blender 5.2 theatre export: `IMMERSIVE_VOXEL_THEATRE` was rebuilt as a managed collection with 6 placed instances, 2,113 placed asset blocks, neutral lights, a managed preview camera, a saved `.blend`, and a rendered PNG.
- No datasets, original images, older projects, model weights, virtual environments, or unrelated Blender collections were deleted.

Generated verification outputs:
- Web capture: `exports/virtual-theatre-v1/15217135ca5a48a69bde82652a52a936/album/8956f6ba96534cd1a49c0208e46f8f95.png`
- Asset preview: `exports/virtual-theatre-v1/15217135ca5a48a69bde82652a52a936/asset-previews/34710ff0c53c47ea937fe0e20211dc3f.png`
- Blender scene: `exports/blender/immersive_voxel_theatre_15217135_20261125-160717.blend`
- Blender preview: `exports/blender/immersive_voxel_theatre_15217135_20261125-160717.png`

Manual verification still recommended:
- Pointer-lock mouse look and sustained WASD walking should be judged by a person for comfort and motion sensitivity; automation confirmed the controls and entry action but cannot evaluate subjective movement feel.
- Test the responsive layout on the exact external display and browser zoom level that will be used for presentation.
