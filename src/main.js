/**
 * main.js — app bootstrap and the frame loop.
 *
 * Modes:  menu -> garage (configurator) -> race -> over
 *         menu/garage share the showroom environment, race swaps in the highway.
 */
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { World } from './world.js';
import { createCar } from './car.js';
import { PostFX } from './postfx.js';
import { Race } from './game.js';
import { Controller } from './input.js';
import { Audio } from './audio.js';
import { UI } from './ui.js';
import { loadConfig, saveConfig, randomConfig, PRESETS } from './config.js';

const nextFrame = () => new Promise((r) => requestAnimationFrame(() => r()));

/* --------------------------------------------------------------- renderer */
const canvas = document.getElementById('scene');
let renderer;
try {
  renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance', stencil: false });
} catch (e) {
  document.getElementById('loading-text').textContent = 'WebGL is unavailable — try a different browser.';
  throw e;
}

const isMobile = matchMedia('(pointer: coarse)').matches || innerWidth < 760;
const maxDPR = isMobile ? 1.5 : 1.9;
renderer.setPixelRatio(Math.min(devicePixelRatio || 1, maxDPR));
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = isMobile ? THREE.PCFShadowMap : THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping; // applied by OutputPass
renderer.toneMappingExposure = 1.0;
renderer.outputColorSpace = THREE.SRGBColorSpace;

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(62, innerWidth / innerHeight, 0.1, 3000);
camera.position.set(6.2, 2.6, 7.4);

/* ------------------------------------------------------------------- state */
const config = loadConfig();
const controller = new Controller();
const audio = new Audio();

const state = {
  mode: 'menu',
  paused: false,
  time: 0,
  camAngle: 0.85,
  orbitBlend: 0,
};

/* ------------------------------------------------------------------- world */
const loadingText = document.getElementById('loading-text');

async function boot() {
  loadingText.textContent = 'Generating procedural textures…';
  await nextFrame();

  const world = new World(renderer, scene);
  const car = createCar(config, { envIntensity: 1.15 });
  scene.add(car.root);

  loadingText.textContent = 'Compiling shaders…';
  await nextFrame();

  const postfx = new PostFX(renderer, scene, camera);
  postfx.applyMode('garage');

  const race = new Race({
    scene, car, world, controller, audio,
    onEvent: handleRaceEvent,
    onHud: (s) => ui?.hud(s),
  });

  const orbit = new OrbitControls(camera, renderer.domElement);
  orbit.enableDamping = true;
  orbit.dampingFactor = 0.075;
  orbit.minDistance = 4.2;
  orbit.maxDistance = 16;
  orbit.minPolarAngle = 0.18;
  orbit.maxPolarAngle = Math.PI / 2 - 0.03;
  orbit.target.set(0, 0.85, 0);
  orbit.enabled = false;

  /* --------------------------------------------------------------- vision */
  let vision = null;
  let lastStatus = 'off';

  async function enableHands() {
    const { HandTracker } = await import('./vision.js');
    if (!vision) {
      vision = new HandTracker({
        video: document.getElementById('cam'),
        overlay: document.getElementById('hand-canvas'),
        onState: (p) => {
          ui.handState(p);
          if (p.status === 'tracking' && lastStatus !== 'tracking') {
            ui.flashLocked();
            ui.toast('Hand locked — steer with your palm', 'good');
          }
          if (p.status === 'lost' && lastStatus === 'tracking') {
            ui.toast('Hand lost — keyboard / pointer control', 'warn');
          }
          if (p.status === 'error') ui.toast(p.message, 'bad');
          lastStatus = p.status;
        },
      });
    }
    try {
      ui.toast('Requesting camera…');
      await vision.start();
      ui.setHandButton(true, 'Hand control on');
      ui.toast('Hand tracking active. Palm X = steering · open hand = boost · fist = brake', 'good');
      audio.init();
      audio.setEnabled(true);
    } catch (e) {
      ui.setHandButton(false, 'Retry camera');
      const embedded = (() => { try { return window.self !== window.top; } catch { return true; } })();
      if (embedded || vision?.cameraError === 'NotAllowedError') ui.showEmbedWarning();
      const why = vision?.message || 'Camera unavailable';
      ui.toast(`${why} — keyboard, pointer and touch still drive.`, 'warn');
      console.warn('[APEX] hand control failed:', e?.name, e?.message);
    }
  }

  /* ------------------------------------------------------------------- ui */
  const ui = new UI({
    config,
    onRace: () => setMode('race'),
    onGarage: () => setMode('garage'),
    onMenu: () => setMode('menu'),
    onRetry: () => setMode('race'),
    onPause: () => {
      state.paused = !state.paused;
      document.getElementById('btn-pause').textContent = state.paused ? '▶' : '❚❚';
      ui.toast(state.paused ? 'Paused' : 'Resumed');
    },
    onMute: (on) => { audio.init(); audio.setEnabled(on); },
    onToggleHand: () => (vision?.running ? (vision.stop(), ui.setHandButton(false, 'Enable hand control')) : enableHands()),
    onConfigChange: (key, value) => {
      config[key] = value;
      car.setConfig(config);
      saveConfig(config);
      ui.setActivePreset('');
    },
    onPreset: (name) => {
      Object.assign(config, PRESETS[name]);
      car.setConfig(config);
      saveConfig(config);
      ui.syncConfig(config);
    },
    onRandom: () => {
      Object.assign(config, randomConfig());
      car.setConfig(config);
      saveConfig(config);
      ui.syncConfig(config);
      ui.setActivePreset('');
      ui.toast('Randomised build');
    },
    onReset: () => {
      Object.assign(config, PRESETS.Factory);
      car.setConfig(config);
      saveConfig(config);
      ui.syncConfig(config);
      ui.setActivePreset('Factory');
    },
  });

  /* ---------------------------------------------------------- mode control */
  function setMode(mode) {
    state.mode = mode;
    const showroom = mode === 'menu' || mode === 'garage';

    if (showroom) {
      world.setMode('garage');
      postfx.applyMode('garage');
      car.root.position.set(0, 0, 0);
      car.root.rotation.set(0, 0, 0);
      car.root.visible = true;
      orbit.enabled = mode === 'garage';
      if (mode === 'garage') {
        const portrait = innerWidth / innerHeight < 0.95;
        if (portrait) {
          // panel owns the bottom half -> fit the car into the top half
          camera.position.set(7.6, 3.2, 8.8);
          orbit.target.set(0, -2.6, 0);
          orbit.minDistance = 6;
          orbit.maxDistance = 22;
        } else {
          // aim right of the car so the config panel doesn't cover it
          camera.position.set(6.2, 2.5, 7.4);
          orbit.target.set(1.5, 0.85, -1.26);
        }
        orbit.update();
      }
      ui.setMode(mode);
      audio.stopEngine();
    } else if (mode === 'race') {
      world.setMode('run');
      postfx.applyMode('run');
      orbit.enabled = false;
      camera.position.set(0, 4.2, 10);
      camera.fov = 62; camera.updateProjectionMatrix();
      controller.reset();
      race.reset();
      state.paused = false;
      document.getElementById('btn-pause').textContent = '❚❚';
      ui.setMode('race');
      audio.init();
      audio.setEnabled(!ui.muted);
    } else if (mode === 'over') {
      ui.setMode('over');
      audio.stopEngine();
    }
  }

  function handleRaceEvent(type, payload) {
    if (type === 'crash') {
      ui.toast(`Crashed at ${Math.round(payload.distance)} m · ${Math.round(payload.score)} pts`, 'bad');
      audio.stopEngine();
      setTimeout(() => { if (state.mode === 'race') setMode('over'); ui.crash(payload); }, 1150);
    }
  }

  /* ------------------------------------------------------------- first run */
  setMode('menu');
  ui.setHandButton(false, 'Enable hand control');
  ui.setLoading(true, 'Ready');
  await nextFrame();
  ui.finishLoad();
  ui.setActivePreset('Factory');
  ui.toast('Tip: enable hand control, then drive with your palm', 'good');

  /* ----------------------------------------------------------- frame loop */
  const clock = new THREE.Clock();
  let wasTracking = false;

  function frame() {
    requestAnimationFrame(frame);
    const dt = Math.min(0.05, clock.getDelta());
    state.time += dt;

    // particles are sized in world metres -> convert to pixels for this frame
    const buf = renderer.getDrawingBufferSize(new THREE.Vector2());
    const pxPerMetre = buf.y / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov * 0.5)));
    race.smoke.setScale(pxPerMetre);
    race.sparks.setScale(pxPerMetre);

    // feed hand data into the controller every frame (it self-decays on loss)
    if (vision?.running) {
      controller.setHand({
        steer: vision.steer,
        brake: vision.brake,
        boost: vision.boost,
        detected: vision.detected,
        confidence: vision.confidence,
      });
      // keep the overlay canvas matched to the camera resolution
      const v = vision.video;
      const cv = document.getElementById('hand-canvas');
      if (v.videoWidth && cv.width !== v.videoWidth) { cv.width = v.videoWidth; cv.height = v.videoHeight; }
      if (vision.detected && !wasTracking) ui.flashLocked();
      wasTracking = vision.detected;
    }

    if (state.mode === 'menu' || state.mode === 'garage') {
      car.root.rotation.y += dt * 0.18;
      car.update(dt, { speed: 0, steer: 0 });
      if (state.mode === 'menu') {
        // fixed hero angle, car held to the right of frame for the title block
        const bob = Math.sin(state.time * 0.5) * 0.06;
        camera.position.set(5.4 + bob * 0.4, 2.35 + bob, 6.8);
        camera.lookAt(-1.58, 0.9, 1.24);
      } else {
        orbit.update();
      }
      world.update(dt, { speed: 0 });
      postfx.render(dt, { sunUV: world.sunScreen(camera), camera, speedNorm: 0, flash: 0 });
    } else {
      if (!state.paused) {
        race.update(dt, camera);
        audio.engine({
          speed: race.state.speed,
          boost: race.state.boosting,
          brake: controller.state.brake,
        });
      }
      const sun = world.sunScreen(camera);
      const speedNorm = THREE.MathUtils.clamp((race.state.speed - 20) / 50, 0, 1);
      postfx.render(dt, {
        sunUV: sun,
        camera,
        speedNorm,
        shakeJitter: race.shake,
        flash: race.flash * 0.85,
      });
      ui.setFlash(race.flash);
    }
  }
  frame();

  /* --------------------------------------------------------------- resize */
  function onResize() {
    const w = innerWidth, h = innerHeight;
    orbit.enabled = state.mode === 'garage';
    const dpr = Math.min(devicePixelRatio || 1, maxDPR);
    renderer.setPixelRatio(dpr);
    renderer.setSize(w, h);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    postfx.setSize(w, h, dpr);
  }
  window.addEventListener('resize', onResize);
  window.addEventListener('orientationchange', () => setTimeout(onResize, 120));

  // pause the sim when the tab is hidden
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && state.mode === 'race') {
      state.paused = true;
      document.getElementById('btn-pause').textContent = '▶';
    }
  });

  // first gesture unlocks audio
  const unlock = () => { audio.init(); audio.resume(); window.removeEventListener('pointerdown', unlock); };
  window.addEventListener('pointerdown', unlock);

  // expose for debugging / React hosts
  window.APEX = { state, config, car, race, world, postfx, controller, camera, setMode, orbit, get vision() { return vision; } };
}

boot().catch((err) => {
  console.error(err);
  loadingText.textContent = `Failed to start: ${err.message}`;
});
