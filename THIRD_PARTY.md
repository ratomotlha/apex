# Third-party assets

All bundled locally so the game runs offline / on GitHub Pages with no CDN calls.

| Asset | Version | License | Location |
| --- | --- | --- | --- |
| three.js (+ addons: OrbitControls, EffectComposer, RenderPass, ShaderPass, UnrealBloomPass, OutputPass, MaskPass, Sky, Reflector, RoundedBoxGeometry, BufferGeometryUtils, RectAreaLightUniformsLib, shaders) | r160.1 | MIT | `vendor/three/` |
| @mediapipe/tasks-vision (WASM runtime + `vision_bundle.mjs`) | 0.10.14 | Apache-2.0 | `vendor/mediapipe/` |
| MediaPipe `hand_landmarker` model (float16, lite/full v1) | 1 | Apache-2.0 | `assets/hand_landmarker.task` |

Everything else (textures, geometry, audio, UI) is generated procedurally at runtime in `src/`.
