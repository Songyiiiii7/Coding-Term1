# Stage Atlas / AI Object to 3D

## What this update adds

A sixth independent English tab: **06 / AI Object to 3D**. It runs real TripoSR single-image neural reconstruction in an independent Python process. The original five tabs, Color Blocks, painted-mask extrusion and official Blender MCP connection stay in place. No cloud image upload or API key is needed for this local workflow.

This is not a promise of accurate reverse engineering: the model infers unseen surfaces. Simple, complete props work best. Thin headdress wires, beads, fine textures and heavy occlusion can be simplified, fused or invented. It processes one selected object image at a time; it does not automatically split an entire headdress into semantically labelled parts. A perfect mathematical sphere is better made with a Blender primitive if exact geometry is required.

## Install / Windows RTX 4060 Laptop 8GB

1. Stop the existing Streamlit server with Ctrl+C.
2. Extract this ZIP into a separate folder, such as `D:\Software\JN\week4\Stage_Atlas_AI3D_Update`.
3. Double-click **INSTALL_AI_UPDATE.bat** in that extracted folder. It backs up the app, adds the AI code and patches the current five-tab app. Look for **AI PAGE INSTALLED**.
4. Open your ORIGINAL `D:\Software\JN\week4\Stage_Atlas` folder and double-click **SETUP_AI.bat**. This first-time setup downloads Python 3.10 if needed, CUDA-enabled PyTorch and model files. Downloads total several GB; keep the window open. Look for **AI SETUP COMPLETE**. Setup can be rerun after a failed download; completed model downloads are reused.
5. Restart your original Streamlit app on port 8502, and open http://localhost:8502:

```powershell
cd "D:\Software\JN\week4\Stage_Atlas"
.\.venv\Scripts\python.exe -m streamlit run app.py --server.address 127.0.0.1 --server.port 8502
```

The original app Python environment is not changed. The AI environment is `ai3d_runtime/.venv`. SETUP_AI.bat must be run in the original project folder **after installing the update**; the copy in the extracted update folder is not a standalone app launcher.

If your Windows association opens Python files in VS Code, use the `.bat` launcher rather than double-clicking a `.py` file. Alternatively run:

```powershell
& "D:\Software\JN\week4\Stage_Atlas\.venv\Scripts\python.exe" "D:\Software\JN\week4\Stage_Atlas_AI3D_Update\install_ai_update.py" --target "D:\Software\JN\week4\Stage_Atlas"
```

## Use the new tab

1. In **01 / Explore**, select one image with a complete visible object.
2. In **06 / AI Object to 3D**, choose that image.
3. Adjust the horizontal and vertical crop sliders so the full object is visible. If you already approved a SAM cutout in tab 02, you can select **Use approved cutout from tab 02** instead.
4. Enable **Automatically remove the crop background** if needed. This uses rembg/U2Net in the AI environment. It can select the wrong foreground in a busy photograph; use your existing SAM cutout controls for precise selection.
5. Start at AI mesh resolution **128** (or **96** when memory is tight). Close other GPU-heavy applications; you can open Blender once generation has finished.
6. Click **Generate AI 3D Model**. Progress updates every 3 seconds. Model loading, background removal and mesh extraction can take time. The worker log is available below.
7. Inspect the generated model by dragging to rotate and scrolling to zoom. Inspect the side and back; they are inferred, not observed. Preview colors come from the model's vertex-color prediction. Large previews may sample triangles; full downloaded geometry is retained.
8. Download the GLB, or set height/position/rotation and click **Send / Update AI Model in Blender**. Keep Blender in Object Mode, with its official MCP add-on server running.

Generation and import are separate actions. No object is sent to Blender until you click Send. All images and model outputs stay on your computer after setup. The app does not silently substitute a silhouette, sphere or example mesh if AI generation fails.

## Files and traceability

Each job is saved under `exports/ai3d_jobs/<timestamp-id>/`:

- input.png: your selected region;
- prepared_input.png: the centered foreground actually used by the network;
- request.json and provenance.json: source and model/settings;
- model.glb: complete mesh with vertex colors, in glTF coordinates;
- geometry.json: complete Z-up geometry for direct Blender import;
- preview.json: lightweight browser preview;
- status.json and worker.log: processing progress/errors.

Recent jobs can be reopened from the dropdown after app restart. Failed jobs remain available for troubleshooting. Keep the app running during generation. A filesystem lock prevents two workers from loading the neural model onto the GPU at the same time.

Blender imports into **Stage_Atlas_AI_Models**. The stable source-image ID is reused for repeated imports, so a newer reconstruction of the same source updates that model. Other sources and scene objects are left alone. The importer uses local files and a compact MCP instruction to avoid the large-request timeout fixed earlier.

Before further manual modelling, duplicate generated objects outside the managed collection. The importer stops if a managed object has modifiers, constraints, animation, a parent or extra collection links. Save `.blend` scenes normally; the app does not overwrite them.

## Implementation and reproducibility

- Official TripoSR source: https://github.com/VAST-AI-Research/TripoSR
- Vendored source commit: `107cefdc244c39106fa830359024f6a2f1c78871` (MIT; license bundled).
- Model: https://huggingface.co/stabilityai/TripoSR
- Model revision: `5b521936b01fbe1890f6f9baed0254ab6351c04a`.
- DINO config revision: `f205d5d8e640a89a2b8ef0369670dfc37cc07fc2`.
- AI runtime: Python 3.10; PyTorch 2.6.0 / torchvision 0.21.0, CUDA 12.4 wheels; separate pinned Python requirements.
- TripoSR performs neural volume inference on the NVIDIA GPU. A CPU scikit-image marching-cubes adapter extracts the surface, avoiding a Windows CUDA/C++ compiler extension. This changes only surface extraction, not the neural reconstruction model.
- Version-specific PyTorch installation instructions: https://pytorch.org/get-started/previous-versions/

Your NVIDIA driver 560.94 / 8GB GPU is a reasonable target for a low-resolution trial, but the Windows CUDA environment and actual inference must still be verified on your computer. Your 16GB system RAM is also shared with the app and other programs. Use the worker log if loading fails.

## Troubleshooting

- **AI runtime not ready:** run SETUP_AI.bat in the original project. The UI deliberately disables generation until dependencies, local files and a CUDA smoke check have completed.
- **CUDA unavailable:** setup must install cu124 PyTorch into the AI environment. Do not change the original app environment. Inspect the setup output.
- **GPU out of memory:** close other GPU programs and choose resolution 96. Start a new generation after the previous one has failed or completed.
- **No update for a long time:** inspect worker.log. Do not repeatedly start jobs. A killed process can leave its status file incomplete; restarting the app does not fabricate a result.
- **Wrong foreground:** use a tighter crop, turn off automatic removal, or use an approved SAM cutout.
- **Bad 3D geometry:** use a more complete, less occluded object image. A new seed is not offered because TripoSR here uses deterministic feed-forward reconstruction.
- **Blender error:** expand the error and verify Object Mode and Server is running. The neural model does not need to remain loaded for import.

## Restore

Stop Streamlit. Restore app.py and any replaced AI files from the timestamped `backups/ai3d-update-*` folder. The backup manifest lists added files. Datasets, originals, existing exports and Blender scenes are not touched by the installer.
