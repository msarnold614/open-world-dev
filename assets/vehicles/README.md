# Off-road vehicle asset

## Recommended model: Desert Buggy

Source: https://vinish.dev/free-3d-models/premium-off-road-racers

Download the **Desert Buggy** GLB from the source page's 3D viewer. The source lists it at approximately 144,226 triangles and 12.4 MB.

### Included game features

- Animated GLB with ready-made clips, including driving, steering, rough-ground and jump/landing motions.
- Individually articulated wheel, steering and suspension nodes.
- Full, LOD1 and LOD2 scenes.
- Convex collision-shape scene.
- PBR materials/textures embedded in the GLB.
- Metre units, +Y up, vehicle facing +Z, ground at y=0.

### Important rigging note

This vehicle uses independently animated rigid parts and node pivots. It does **not** contain a skeletal armature, skinning or bones. For a physics-driven simulator, use the named wheel/steering/suspension nodes with the game's vehicle controller rather than relying on the supplied demo drive clips.

### License and required attribution

Creative Commons Attribution 4.0 International (CC BY 4.0). Commercial use and modification are permitted with attribution.

Credit line:

> "Desert Buggy" by vinish.dev (https://vinish.dev/free-3d-models/), CC BY 4.0

If modified, state the changes in the credit.

License: https://creativecommons.org/licenses/by/4.0/

### Integration checklist

1. Download the Desert Buggy GLB from the source page.
2. Place the downloaded file in this directory as `desert-buggy.glb`.
3. Keep this attribution and source record alongside the asset.
4. Import the GLB into the target engine and inspect its extra LOD and Collision scenes.
5. Validate material import, node names, scale, wheel pivots and collision hulls before connecting the vehicle physics controller.

Source model collection and specifications: https://vinish.dev/free-3d-models/premium-off-road-racers
