# Model credits and licences

Every file under `public/models/` must be listed here with its source and licence before it is committed.

## megakit/ — Stylized Nature MegaKit (Standard, free version) by Quaternius

- Source: https://quaternius.com/packs/stylizednaturemegakit.html (also https://opengameart.org/content/stylized-nature-megakit)
- Licence: **CC0 1.0 Universal** (public domain), per `License_Standard.txt` in the download. Credit not required; given anyway.
- Files: `Pine_1`–`Pine_5`, `Rock_Medium_1`–`Rock_Medium_3`, `Fern_1` (`.glb`).
- Changes: converted from glTF to GLB with gltf-transform 4.5.1 (`weld`, `simplify --ratio 0.25 --error 0.02` on trees,
  textures resized to 512 px and converted to WebP q80, `prune`). Geometry otherwise unchanged.
