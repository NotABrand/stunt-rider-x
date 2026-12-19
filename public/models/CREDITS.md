# Model credits and licences

Every file under `public/models/` must be listed here with its source and licence before it is committed.

## megakit/ — Stylized Nature MegaKit (Standard, free version) by Quaternius

- Source: https://quaternius.com/packs/stylizednaturemegakit.html (also https://opengameart.org/content/stylized-nature-megakit)
- Licence: **CC0 1.0 Universal** (public domain), per `License_Standard.txt` in the download. Credit not required; given anyway.
- Files: `Pine_1`–`Pine_5`, `Rock_Medium_1`–`Rock_Medium_3`, `Fern_1` (`.glb`).
- Changes: converted from glTF to GLB with gltf-transform 4.5.1 (`weld`, `simplify --ratio 0.25 --error 0.02` on trees,
  textures resized to 512 px and converted to WebP q80, `prune`). Geometry otherwise unchanged.

## bike/naked-bike.glb — "Low-Poly Motorcycle #2" by Sidra

- Source: https://sketchfab.com/3d-models/low-poly-motorcycle-2-9e79295e99654e2a9fa930b5139a7d84 (author: https://sketchfab.com/Sidramax)
- Licence: **CC BY 4.0** (http://creativecommons.org/licenses/by/4.0/), per `license.txt` in the download.
  **Attribution is required** wherever the game is shared: it is shown on the title screen (`ui/Screens.ts`, `.credits`).
  Required credit text: This work is based on "Low-Poly Motorcycle # 2" by Sidra, licensed under CC-BY-4.0.
- Changes: converted from glTF to GLB with gltf-transform 4.5.1 (`dedup`, `prune`, `quantize`). In the game only one of the
  file's two bikes (`Group001`) is used; its body colour is changed (`BIKE_MODEL.bodyColor`), the kickstand is hidden, and
  the parts are refitted so wheels, swingarm and fork follow the physics (`motorcycle/ModelBike.ts`). The tank text is a
  generic "Motor Bike" label, not a brand logo.
