IMMERSIVE THEATRE

OPEN
Double-click START.bat in this folder, then use:
http://127.0.0.1:8502

The launcher uses the existing .venv and never downloads a model. If the app is
already running, START.bat opens the same address. Use Projects in the top-right
corner to create or reopen a project. New work saves automatically.

WORKFLOW
1. Search Gallery
   Search the Chinese Opera and Theater archives with English keywords. Select
   one or more framed images. Choose Create Color Composition or Open Object Creation,
   or process the current selection as a bounded batch. Selection is preserved
   when the search changes and failures are reported per image.

2. Color Composition
   Review the normalized palette, stable color IDs, area percentages, cube size,
   and actual cube counts. Dominant colors produce more, smaller cubes; accents
   produce fewer, larger cubes. Adjust Color Count, Size Contrast, and Composition
   Depth. Orbit, pan, zoom, and edit a color group. Save the result as a Sculpture
   or Poster for the shared Asset Chest. The chest stays available while working.

3. Object Creation
   Paint or erase without changing the source image. Undo, Redo, Clear, and the
   live checkerboard preview work beside the painting canvas. Keep multiple named
   extractions. Blockify converts the active transparent cutout into a shallow cube
   panel using sampled source colors. Geometry updates only when Apply Geometry is
   selected. Physical Scale changes dimensions without changing block count. Click
   blocks in the front view to select them; Shift-click extends the selection.
   Assemble supports multiple panels, exact transforms, grid snapping, view presets,
   undo/redo, and block metrics. Alt-drag moves the selected panel in X/Z while an
   ordinary drag orbits the camera. Save or update the result in the
   shared Asset Chest. A compatible cached reconstruction can be voxelized through
   the explicitly separate Reconstructed Voxel Object control; no AI run starts
   automatically.

4. Voxel Theatre
   Enter a real-time block-built environment containing a foyer, display galleries,
   auditorium, stage and proscenium, two balcony tiers, raked seating, stairs, organ,
   plinths, and ceiling lights. Explore uses pointer-lock mouse look plus WASD; Escape
   releases the pointer. Arrange keeps camera control separate while placed assets can
   be selected, moved, rotated, scaled, duplicated, or removed. Carry an Assembly,
   Block Panel, Reconstructed Voxel Object, or Color Sculpture from the Asset Chest,
   preview it as a ghost on the floor, stage, plinth, or wall, and confirm placement.
   Capture saves the current view to the Project Album.

BLENDER
Send an asset from Object Creation or the Asset Chest to create editable individual
blocks in the managed IMMERSIVE_THEATRE_ASSETS collection. Send Theatre Scene to
Blender to create the managed IMMERSIVE_VOXEL_THEATRE collection and a versioned
scene file under exports\blender.
Repeated asset transfers reuse stable IDs and managed collections instead of
duplicating the same asset. Existing user scenes are not cleared.

STORAGE
Projects: exports\compositions-v1
New workflow media: exports\virtual-theatre-v1
Existing archive images, older projects, exports, Blender files, model weights,
datasets, and virtual environments are left in place.
