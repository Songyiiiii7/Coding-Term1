# Stage Atlas interface

The current Streamlit app has been redesigned in place. The reference URL could not be accessed, so the supplied exhibition-page direction was used: white, near-black typography, restrained gray labels, a large responsive title, an asymmetric project introduction, thin dividers, and a proportion-preserving image grid. No institutional branding or reference-project text was copied.

The three tabs are **01 / Explore**, **02 / Select & Cut Out**, and **03 / Compose in Blender**. Filters stay in the sidebar; use the top-left sidebar toggle on phones. Image rows wrap to two columns on tablets and one on phones. Detection overlays are white with dark label outlines. All application-authored interface text is English; filenames, source images, paths, IDs and export schemas retain their original values.

## Restart exactly

1. In the terminal running Stage Atlas, press **Ctrl+C**. Wait until the server stops. Stop any other Stage Atlas instance using port 8501 as well.
2. Open PowerShell and run:

```powershell
Set-Location 'D:\Software\JN\week4\Stage_Atlas'
.\START.bat
```

3. Open **http://localhost:8501**. Refresh the browser with **Ctrl+F5**. A full server restart applies the new theme and reloads the imported cutout/Blender interface modules.
4. Keep Blender open in Object Mode with the official MCP add-on server started when sending compositions. Search and select under Explore, approve cutouts under Select & Cut Out, then use Send / Update in Blender under Compose in Blender.

The existing `.venv` and framework are retained. No new dependencies were installed. Existing session selections may be lost when the server restarts; cached PNGs and saved exports remain available.

## Backups and verification

Pre-edit files: `backups/interface-20261103-123152/`.

Presentation changes: `app.py`, `styles.css`, `.streamlit/config.toml`, the detection-overlay colors in `cutouts.py`, and Blender control headings/help presentation in `blender_controls.py`. The cutout UI regression test was updated for the English Clear selection button. Search models, segmentation, cache identity, file paths, export schemas, official MCP transport and Blender scene-generation logic were preserved.

Verified:

- Python compilation and Streamlit rendering without application exceptions.
- Real Chromium rendering at 1440 px, 768 px, 390 px and 320 px. No horizontal page overflow; desktop image previews are 255 px high with `object-fit: contain`. Phone previews are 300 px high. Screenshots and measurements are in `verification/desktop.png`, `mobile.png`, `mobile-compose.png`, and `browser-report.json`.
- Saved CLIP queries, the CLIP embedding ranking branch, cross-search selection, YOLO preview controls, custom count filters, empty results, English table headings, and JSON/CSV download controls (`python -m verification.workflow_check`).
- Cached SAM generation, checkerboard preview, explicit cutout approval, approval invalidation after prompt changes, invalid manual-box errors, exports and clearing selection (`python verify_cutout_ui.py`).
- Live official Blender MCP updates for Row, Grid and Arc, repeated updates, original/cutout switching, alpha links and duplicate prevention (`python verify_cutouts.py --blender`). Four selected planes were reused on repeat updates. The test leaves the saved selection in Grid layout; its report is `cutouts/verification.json`.

Limits: fresh CLIP model inference/download and fresh SAM inference were not repeated for this presentation change. Cached cutout generation and the existing ranking path were exercised; actual CPU SAM segmentation had passed during the earlier cutout implementation. CUDA and physical touch-device testing were not performed. Mobile checks used browser viewport emulation. Original image content can contain non-English text and remains unchanged.
