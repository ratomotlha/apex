# APEX DRIVE — hand-tracked 3D car builder + endless highway racer

A browser game in the spirit of Subway Surfers, but you drive a car you configure yourself and you steer
it **with your hands** using MediaPipe's `HandLandmarker` running entirely in the page.
No server, no build step, no uploads — it is plain static files, so it drops straight onto GitHub Pages.

```
Configurator (turntable showroom)  ->  Race (endless dusk highway)  ->  Crash / score
        ^                                     ^
        +------ MediaPipe hands / keyboard / pointer / WebSocket ---+
```

---

## Quick start

**Locally** (a static server is required — ES modules + WASM do not run from `file://`):

```bash
python3 -m http.server 8080
# open http://localhost:8080
```

Camera access works on `http://localhost` and on any `https://` origin.

**GitHub Pages**

```bash
git init && git add . && git commit -m "APEX DRIVE"
git branch -M main
git remote add origin https://github.com/<you>/<repo>.git
git push -u origin main
```

Then: **Settings → Pages → Build and deployment → Source: GitHub Actions**.
The included workflow (`.github/workflows/pages.yml`) publishes the repo root on every push to `main`.
(If you prefer the classic route, choose *Deploy from a branch → main → /(root)*; the `.nojekyll` file
stops Jekyll from eating the `vendor/` folder.)

Because all paths are relative, the game works from a project page (`https://you.github.io/repo/`) or a
user page (`https://you.github.io/`) with no edits.

---

## Controls

| Action | Hand (MediaPipe) | Keyboard | Pointer / touch |
| --- | --- | --- | --- |
| Steer | Move your palm left / right across the frame | `←` `→` / `A` `D` | Move the pointer (or drag) across the window; horizontal scroll nudges too |
| Boost | **Open palm** (4+ fingers extended) | `↑` / `W` / `Space` | Hold pointer in the far right third |
| Brake | **Closed fist** | `↓` / `S` | Hold pointer in the far left third |
| Pause / quit | — | `Esc`, or the in-game buttons | buttons |

Steering is mirrored (your right hand moving right turns the car right, like a selfie camera), has a dead
zone plus a power curve for fine control at the centre, and is critically damped so a shaky pose never
yanks the car.

**When hand tracking drops** you get, in order:
1. the camera preview badge flips to amber and blinks,
2. a pulsing amber frame glow around the screen,
3. a `HAND LOST` banner ("steering with keyboard / pointer"),
4. the steer signal decays smoothly to centre so the car stops turning on stale data,
5. keyboard / pointer / remote input keeps driving — no dead game.

When the hand is re-acquired the frame flashes mint and a `Hand locked` toast appears.

---

## The car

`src/car.js` builds everything from primitives — there are no model files:

* body / cabin / widebody haunches are **extruded side profiles** (welded + smooth-shaded after extrusion),
* wheels are generated per rim design (5-spoke, mesh, turbofan, dish) with tyre, barrel, lip, disc, caliper,
* paint is a `MeshPhysicalMaterial` with clearcoat, metal-flake normal map, roughness map, sheen,
  iridescence (pearl) and an additive fresnel shell that approximates **subsurface scattering**.

Configurable: body colour, finish (gloss/metallic/pearl/satin/matte/chrome), metal flake, trim colour,
rim design, rim size (17"–23"), rim colour, caliper colour, ride height, camber, spoiler
(none/ducktail/GT wing), window tint, underglow on/off + colour. Builds persist in `localStorage`
and are used in the race.

---

## Rendering features → where they live

| Requested feature | Implementation |
| --- | --- |
| **Procedural noise** | `src/noise.js` — tileable value-noise lattice + fbm/ridged; simplex for the mountain silhouettes |
| **Normal maps** | Sobel height→normal (`heightToNormal`) for asphalt, concrete, terrain, carbon weave, metal flake |
| **Roughness maps** | Generated alongside every height field (wet patches on asphalt, polish on showroom concrete) |
| **Ambient occlusion** | Procedural cavity AO maps on the road / showroom floor (`aoMap`, uv2) + contact-shadow blobs under every car |
| **HDRI sky** | `Sky` shader → `PMREMGenerator.fromScene` for the highway; a *painted studio HDRI* (equirect canvas → PMREM) for the showroom. Both feed `scene.environment`. |
| **Soft shadows** | `PCFSoftShadowMap`, 2048² sun/spot shadow, tightened frustum around the player each frame, radius blur, normal bias |
| **Planar reflection** | `THREE.Reflector` under the showroom floor (1024²), blended beneath a semi-transparent concrete layer so it reads as polished slab |
| **Subsurface scattering** | Additive fresnel "scattering shell" on the body + `transmission`/`thickness`/`attenuationColor` glass |
| **Particles** | `src/particles.js` — pooled point sprites (metres-sized, camera-scaled) for exhaust, tyre smoke, sparks, coin bursts, crash debris; plus camera-space speed streaks |
| **Volumetric light** | Screen-space god rays from the HDR sun (`uHorizon`-gated so the road stays clean) + additive cone light shafts on the lamp posts and the studio strips |
| **Motion blur** | Radial/zoom blur pass whose strength follows speed + crash shake, with per-pixel jitter |
| **Colour grade** | Final pass: lift/gain, contrast, saturation, chromatic aberration, vignette, film grain, damage flash |

Post chain: `RenderPass → GodRays → RadialMotionBlur → UnrealBloom → ColorGrade → OutputPass (ACES + sRGB)`,
all in a half-float target so bloom/rays sample values above 1.0.

---

## Architecture

```
index.html          markup + import map (three -> ./vendor/three/three.module.js)
styles.css          UI (no webfonts, no external assets)
src/main.js         bootstrap, mode machine (menu/garage/race/over), frame loop
src/world.js        highway + showroom environments, sky/HDRI, lights, scrolling props, reflector
src/car.js          procedural car, config application, wheel/spoiler rebuilds
src/game.js         endless-runner: pools, spawning, collisions, combo, chase camera
src/vision.js       MediaPipe HandLandmarker, gesture mapping, skeleton overlay, status
src/input.js        controller bridge (hand > websocket > keyboard > pointer) + smoothing
src/postfx.js       EffectComposer, custom ray/blur/grade shaders
src/particles.js    particle pools + speed streaks
src/audio.js        procedural WebAudio engine/pickup/whoosh/crash
src/ui.js           DOM wiring, configurator generated from a schema
src/config.js       config model, presets, schema
src/noise.js        noise + texture factory
vendor/three        three r160 + the addons used (MIT)
vendor/mediapipe    tasks-vision WASM + bundle (Apache-2.0)
assets/             hand_landmarker.task (Apache-2.0 model)
```

### On the original brief

* **"MediaPipe + WebSockets"** — a WebSocket transport *is* implemented
  (`window.CarController.connectWebSocket('wss://…')`, messages `{steer, brake, boost}`), because a
  phone-as-controller is a nice fit. It is **optional**: GitHub Pages cannot host a socket server, so
  the default path is fully client-side — the hand tracker posts directly into the same input bridge.
* **"WebSocket controller → React DOM scroll events"** — kept dependency-free instead: the bridge has a
  vanilla DOM adapter (pointer move / drag / wheel / touch) *and* a public `window.CarController` API, so
  a React UI can mount it in an effect without the repo needing a bundler or `node_modules` on Pages.

---

## Troubleshooting: stuck on the loading screen (GitHub Pages)

The page is designed to be served from the **repository root**. If the spinner never clears, 99% of the
time the files are one folder too deep:

* `https://<user>.github.io/<repo>/` → expects `index.html`, `src/`, `vendor/`, `assets/` at the repo root.
* If you uploaded the unzipped `apex-drive/` folder, the working URL is
  `https://<user>.github.io/<repo>/apex-drive/` (and the root URL will look empty).
* Fix either way in 10 seconds: open `https://<user>.github.io/<repo>/src/main.js` — **404** means the
  level is wrong, **JavaScript text** means the paths are fine (check DevTools → Console for a WebGL error).
* Do not commit the `.zip` itself — Pages can't serve from inside an archive.
* Check **Settings → Pages** says *"Your site is live at …"*; a first deploy takes a minute or two.
* `.nojekyll` must be present at the served root (it is in the zip) so Jekyll leaves `vendor/` alone.

Since v1.1 the loading screen self-diagnoses: if a required file 404s it lists the missing paths and the
likely cause instead of spinning forever. It also detects when the page is embedded in a frame that
blocks modules/camera and tells you to open it in its own tab.

## Troubleshooting: "it isn't picking up my hand"

1. **Are you inside an embedded preview pane?** A sandboxed iframe cannot load ES modules/WASM and cannot
   get camera permission, so the game will not even boot there. Open the page in its own browser tab
   (the preview's ↗ *open in new tab*, `http://localhost:8080`, or your GitHub Pages URL). The app detects
   this and shows a banner, and the boot watchdog explains it if the engine never starts.
2. **Hand control is off by default** — it costs a 7.5 MB model download and a camera prompt, so it is
   opt-in. Turn it on with **Enable hand control** (menu), the **✋** button in the in-game bar, or the
   button under the camera preview. The button turns cyan/labelled "Hand control on" when live.
3. **Camera permission** — allow it in the address bar. The status badge now reports the real cause:
   *permission denied*, *no camera found*, *camera busy in another app*, *needs HTTPS/localhost*, or
   *blocked in this embedded pane*.
4. **Lighting and framing** — the model needs a front-lit hand. Don't sit with a bright window behind you.
   Keep the whole hand inside the preview box, palm toward the camera, 50–80 cm away, one hand only.
   The camera panel shows coaching tips until it locks on.
5. **Still nothing?** Fallbacks always work: `←` `→` (or `A`/`D`) to steer, `↑` boost, `↓` brake, or just
   move the pointer left/right. The controls legend is shown when a run starts and via the **?** button.

## Controls cheat-sheet

```
STEER   ← →  / A D        or move your palm across the frame   or move the pointer / drag / scroll
BOOST   ↑ / W / Space     or open palm (4+ fingers)            or pointer held in the right third
BRAKE   ↓ / S             or closed fist                       or pointer held in the left third
PAUSE   Esc               (in-game buttons: ✋ hands · ? controls · ❚❚ pause · ♪ mute · ⌂ quit)
```

## Performance notes

Presets adapt to the device: DPR is capped (1.5 mobile / 1.9 desktop), shadow map type drops to PCF on
coarse pointers, and the world is pooled (7 traffic cars, 15 barriers/cones, 40 coins, 2 particle systems).
Typical desktop GPUs run this comfortably; if you are on integrated graphics, lower `maxDPR` in
`src/main.js` or disable the bloom pass.

## Browser support

Chrome / Edge / Firefox / Safari 16+, WebGL2 required. Camera needs HTTPS (or localhost).
MediaPipe falls back from the GPU delegate to CPU automatically.

## Licenses

three.js (MIT) · @mediapipe/tasks-vision + `hand_landmarker.task` (Apache-2.0). See `THIRD_PARTY.md`.
