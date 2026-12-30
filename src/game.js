/**
 * game.js — endless-runner logic for the hand-driven car.
 *
 * The player car is pinned at z = 0 and the world flows toward it, so nothing
 * ever drifts far enough from the origin to break float precision (this is what
 * lets a run go on indefinitely).
 */
import * as THREE from 'three';
import { createCar } from './car.js';
import { Particles } from './particles.js';
import { radialTexture } from './noise.js';
import { ROAD } from './world.js';

const LANES = ROAD.lanes;
const SPAWN_Z = -235;
const DESPAWN_Z = 30;

const rand = (a, b) => a + Math.random() * (b - a);
const pick = (arr) => arr[(Math.random() * arr.length) | 0];

export class Race {
  constructor({ scene, car, world, controller, audio, onEvent = () => {}, onHud = () => {} }) {
    this.scene = scene;
    this.car = car;
    this.world = world;
    this.controller = controller;
    this.audio = audio;
    this.onEvent = onEvent;
    this.onHud = onHud;

    this.group = new THREE.Group();
    scene.add(this.group);

    this.smoke = new Particles(500, { additive: false });
    this.sparks = new Particles(500, { additive: true });
    this.group.add(this.smoke.points, this.sparks.points);

    this.traffic = [];
    this.barriers = [];
    this.coins = [];
    this.buildPools();

    this.state = this.freshState();
    this.flash = 0;
    this.shake = 0;
    this.hudTick = 0;
  }

  freshState() {
    return {
      running: false, over: false,
      speed: 0, targetSpeed: 0, distance: 0, score: 0, coins: 0,
      combo: 1, comboTimer: 0, boost: 0.45, boosting: false,
      best: Number(localStorage.getItem('apex.handdrive.best') || 0),
      time: 0, crashTime: 0,
    };
  }

  /* ------------------------------------------------------------------ pools */
  buildPools() {
    // traffic: reuse the same procedural car builder, low detail
    const palettes = ['#d92b3a', '#2f6df6', '#e8e9ee', '#1b1f27', '#f5a623', '#2ecc9a', '#8b5cf6'];
    for (let i = 0; i < 7; i++) {
      const cfg = {
        paint: palettes[i % palettes.length], finish: Math.random() > 0.5 ? 'gloss' : 'metallic',
        flake: 0.25, rimStyle: 'spoke5', rimSize: 18 + ((Math.random() * 3) | 0),
        rimColor: '#20242c', caliper: '#333', spoiler: pick(['none', 'ducktail']),
        rideHeight: 0, camber: 0, tint: 0.5, underglowOn: false, underglow: '#000000', accent: '#0b0d12',
      };
      const c = createCar(cfg, { detail: 'low', envIntensity: 1.0 });
      c.root.visible = false;
      c.root.scale.setScalar(0.98);
      this.group.add(c.root);
      this.traffic.push({ obj: c.root, car: c, active: false, lane: 0, speedFactor: 0.55, halfW: 1.0, halfL: 2.2 });
    }

    // barriers (block a whole lane)
    const barMat = new THREE.MeshStandardMaterial({ color: '#1a1d24', metalness: 0.6, roughness: 0.5 });
    const stripeMat = new THREE.MeshStandardMaterial({
      color: '#ff8a00', emissive: new THREE.Color('#ff6a00'), emissiveIntensity: 1.2, roughness: 0.5,
    });
    for (let i = 0; i < 5; i++) {
      const g = new THREE.Group();
      const board = new THREE.Mesh(new THREE.BoxGeometry(2.7, 0.55, 0.22), barMat);
      board.position.y = 0.95; board.castShadow = true;
      g.add(board);
      for (let s = 0; s < 5; s++) {
        const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.5, 0.06), stripeMat);
        stripe.position.set(-1.05 + s * 0.52, 0.95, 0.13);
        stripe.rotation.z = 0.35;
        g.add(stripe);
      }
      for (const sx of [-1, 1]) {
        const leg = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.9, 0.5), barMat);
        leg.position.set(sx * 1.05, 0.45, 0);
        leg.castShadow = true;
        g.add(leg);
      }
      g.visible = false;
      this.group.add(g);
      this.barriers.push({ obj: g, active: false, lane: 0, halfW: 1.4, halfL: 0.6 });
    }

    // cones
    const coneMat = new THREE.MeshStandardMaterial({ color: '#ff6a00', roughness: 0.6, emissive: new THREE.Color('#401600'), emissiveIntensity: 1 });
    const bandMat = new THREE.MeshStandardMaterial({ color: '#f2f4f8', roughness: 0.6 });
    for (let i = 0; i < 10; i++) {
      const g = new THREE.Group();
      const cone = new THREE.Mesh(new THREE.ConeGeometry(0.26, 0.78, 12), coneMat);
      cone.position.y = 0.39; cone.castShadow = true;
      g.add(cone);
      const band = new THREE.Mesh(new THREE.CylinderGeometry(0.19, 0.22, 0.12, 12), bandMat);
      band.position.y = 0.42;
      g.add(band);
      const base = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.05, 0.5), coneMat);
      g.add(base);
      g.visible = false;
      this.group.add(g);
      this.barriers.push({ obj: g, active: false, lane: 0, halfW: 0.45, halfL: 0.45 });
    }

    // coins
    const coinMat = new THREE.MeshStandardMaterial({
      color: '#ffcf47', metalness: 1, roughness: 0.22,
      emissive: new THREE.Color('#ff9d00'), emissiveIntensity: 1.3,
    });
    const glow = radialTexture(64, 2.0);
    for (let i = 0; i < 40; i++) {
      const g = new THREE.Group();
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.34, 0.10, 8, 20), coinMat);
      g.add(ring);
      const inner = new THREE.Mesh(new THREE.CircleGeometry(0.30, 18), coinMat);
      inner.rotation.y = Math.PI / 2;
      g.add(inner);
      const halo = new THREE.Sprite(new THREE.SpriteMaterial({
        map: glow, color: new THREE.Color('#ffcc55'), transparent: true,
        blending: THREE.AdditiveBlending, depthWrite: false, opacity: 0.55,
      }));
      halo.scale.setScalar(1.8);
      g.add(halo);
      g.visible = false;
      this.group.add(g);
      this.coins.push({ obj: g, active: false, spin: rand(0, 6), bob: rand(0, 6) });
    }
  }

  /* --------------------------------------------------------------- lifecycle */
  reset() {
    this.state = this.freshState();
    this.flash = 0; this.shake = 0;
    for (const o of [...this.traffic, ...this.barriers, ...this.coins]) {
      o.active = false; o.obj.visible = false;
    }
    this.smoke.reset(); this.sparks.reset();
    this.spawnTimer = 0;
    this.coinTimer = 0.6;
    this.state.speed = 22;
    this.state.running = true;
    this.car.root.position.set(0, 0, 0);
    this.car.root.rotation.set(0, 0, 0);
    this.car.root.visible = true;
  }

  crash() {
    if (this.state.over) return;
    const s = this.state;
    s.over = true;
    s.running = false;
    s.crashTime = 0;
    this.shake = 1.0;
    this.flash = 1.0;
    const p = this.car.root.position;
    this.sparks.burst({ x: p.x, y: 0.9, z: p.z - 1.4, n: 90, speed: 12, life: 1.1, size: 0.11, color: '#ffb547', gravity: -12 });
    this.sparks.burst({ x: p.x, y: 0.7, z: p.z - 1.2, n: 50, speed: 7, life: 1.4, size: 0.2, color: '#ff3b30', gravity: -4 });
    this.smoke.burst({ x: p.x, y: 0.6, z: p.z - 1.0, n: 40, speed: 3.4, life: 2.4, size: 0.55, color: '#8892a0', gravity: 1.2, spread: 1.4 });
    this.audio?.crash?.();

    if (s.score > s.best) {
      s.best = Math.round(s.score);
      try { localStorage.setItem('apex.handdrive.best', String(s.best)); } catch { /* ignore */ }
    }
    this.onEvent('crash', { ...s, score: Math.round(s.score), best: s.best });
  }

  /* ----------------------------------------------------------------- update */
  update(dt, camera) {
    const s = this.state;
    const ctrl = this.controller.update(Math.min(dt, 0.05));
    this.world.update(dt, { speed: s.speed });

    if (s.over) {
      s.crashTime += dt;
      // slow-mo aftermath
      const k = Math.max(0, dt * (s.crashTime < 0.8 ? 0.35 : 1.6));
      s.speed += (0 - s.speed) * Math.min(1, k);
      this.car.update(dt, { speed: s.speed * 0.2, steer: 0, brake: true });
      this.world.update(dt * 0.2, { speed: s.speed * 0.4 });
      this.smoke.update(dt);
      this.sparks.update(dt);
      this.updateCamera(dt, camera, ctrl);
      this.flash *= 0.90;
      return;
    }

    s.time += dt;

    /* ---------------------------------------------------------- speed model */
    const base = 24 + Math.min(44, s.distance / 42);
    s.boosting = ctrl.boost && s.boost > 0.02;
    let target = base;
    if (s.boosting) target *= 1.32;
    if (ctrl.brake) target *= 0.58;
    s.targetSpeed = target;
    const accel = target > s.speed ? 9 + (s.boosting ? 16 : 0) : 26;
    s.speed += (target - s.speed) * Math.min(1, dt * accel * 0.12);
    s.speed = Math.max(6, s.speed);

    s.boost = THREE.MathUtils.clamp(s.boost + (s.boosting ? -dt * 0.26 : dt * 0.055), 0, 1);

    /* ------------------------------------------------------------- steering */
    const steer = ctrl.steer;
    const p = this.car.root.position;
    const grip = ctrl.brake ? 1.15 : 1.0;
    p.x += steer * dt * (11.5 * grip);
    const limit = ROAD.limit;
    if (Math.abs(p.x) > limit) {
      p.x = Math.sign(p.x) * limit;
      // scraping the rail
      this.sparks.spawn({
        x: p.x + Math.sign(p.x) * 0.9, y: 0.55, z: -1.2,
        vx: -Math.sign(p.x) * rand(1, 4), vy: rand(1, 4), vz: rand(2, 8),
        life: 0.5, size: 0.09, color: '#ffd27a', gravity: -10,
      });
      s.score *= 0.999;
      this.shake = Math.max(this.shake, 0.25);
    }
    // a touch of auto-centre feels better on a hand controller
    if (Math.abs(steer) < 0.05) p.x *= 1 - dt * 0.35;

    s.distance += s.speed * dt;
    s.score += s.speed * dt * 0.9 * s.combo;

    /* --------------------------------------------------------- combo timer */
    if (s.comboTimer > 0) {
      s.comboTimer -= dt;
      if (s.comboTimer <= 0) s.combo = 1;
    }

    /* -------------------------------------------------------- obstacle flow */
    this.spawnTimer -= dt;
    if (this.spawnTimer <= 0) {
      this.spawnWave();
      const difficulty = Math.min(1, s.distance / 4200);
      this.spawnTimer = rand(0.85, 1.5) * (1 - difficulty * 0.45);
    }
    this.coinTimer -= dt;
    if (this.coinTimer <= 0) {
      this.spawnCoinRow();
      this.coinTimer = rand(1.6, 3.2);
    }

    for (const o of this.traffic) {
      if (!o.active) continue;
      o.obj.position.z += (s.speed - s.speed * o.speedFactor) * dt;
      // gentle lane weaving
      o.obj.position.x += Math.sin((s.time + o.lane) * 0.9) * dt * 0.6;
      if (o.obj.position.z > DESPAWN_Z) { o.active = false; o.obj.visible = false; continue; }
      if (this.hit(o)) { this.crash(); return; }
      this.nearMiss(o);
    }

    for (const o of this.barriers) {
      if (!o.active) continue;
      o.obj.position.z += s.speed * dt;
      if (o.obj.position.z > DESPAWN_Z) { o.active = false; o.obj.visible = false; continue; }
      if (this.hit(o)) { this.crash(); return; }
      this.nearMiss(o);
    }

    for (const o of this.coins) {
      if (!o.active) continue;
      o.obj.position.z += s.speed * dt;
      o.spin += dt * 3.4;
      o.obj.rotation.y = o.spin;
      o.obj.position.y = 1.05 + Math.sin((s.time + o.bob) * 2.2) * 0.12;
      if (o.obj.position.z > DESPAWN_Z) { o.active = false; o.obj.visible = false; continue; }
      const dz = o.obj.position.z - p.z, dx = o.obj.position.x - p.x;
      if (Math.abs(dz) < 2.2 && Math.abs(dx) < 1.5) {
        o.active = false; o.obj.visible = false;
        s.coins++;
        s.score += 25 * s.combo;
        s.boost = Math.min(1, s.boost + 0.16);
        s.combo = Math.min(8, s.combo + 0.15);
        s.comboTimer = 3.2;
        this.sparks.burst({ x: o.obj.position.x, y: 1.0, z: o.obj.position.z, n: 16, speed: 5, life: 0.6, size: 0.1, color: '#ffd45e', gravity: -3 });
        this.audio?.coin?.(s.coins);
      }
    }

    /* ------------------------------------------------------------- the car */
    this.car.update(dt, {
      speed: s.speed, steer, brake: ctrl.brake, boost: s.boosting,
      lean: THREE.MathUtils.clamp(steer * 0.6, -1, 1),
    });

    /* --------------------------------------------------------- particles fx */
    const rearZ = 2.1;
    const exhaustY = 0.34;
    if (Math.random() < (s.boosting ? 0.95 : 0.22)) {
      for (const sx of [-0.42, 0.42]) {
        this.smoke.spawn({
          x: p.x + sx, y: exhaustY, z: rearZ + 0.3,
          vx: rand(-0.5, 0.5), vy: rand(0.4, 1.6), vz: s.speed * 0.55 + rand(2, 6),
          life: rand(0.25, 0.6), size: s.boosting ? rand(0.16, 0.28) : rand(0.09, 0.16),
          color: s.boosting ? '#ffb46a' : '#6e7683', gravity: 0.6, drag: 1.6, grow: 0.28,
        });
      }
    }
    if (Math.abs(steer) > 0.65 && s.speed > 26 && Math.random() < 0.5) {
      const sx = -Math.sign(steer) * 0.95;
      this.sparks.spawn({
        x: p.x + sx, y: 0.2, z: rearZ - rand(0, 1.6),
        vx: rand(-2, 2), vy: rand(0.6, 2.4), vz: rand(4, 10),
        life: rand(0.3, 0.6), size: rand(0.07, 0.16), color: '#cfd8e4', gravity: -1, drag: 1.2,
      });
    }

    this.smoke.update(dt);
    this.sparks.update(dt);
    this.updateCamera(dt, camera, ctrl);

    this.flash *= 0.90;
    this.shake *= 0.90;

    // HUD ~15 fps
    this.hudTick += dt;
    if (this.hudTick > 0.066) {
      this.hudTick = 0;
      this.onHud({
        score: Math.round(s.score), coins: s.coins, speed: s.speed,
        distance: s.distance, boost: s.boost, combo: s.combo, best: s.best,
        boosting: s.boosting, braking: ctrl.brake, source: ctrl.source,
      });
    }
  }

  /* ---------------------------------------------------------------- helpers */
  updateCamera(dt, camera, ctrl) {
    const p = this.car.root.position;
    const s = this.state;
    const speedN = THREE.MathUtils.clamp((s.speed - 20) / 50, 0, 1);

    const shakeX = (Math.random() - 0.5) * this.shake * 0.9;
    const shakeY = (Math.random() - 0.5) * this.shake * 0.7;

    // portrait phones see a much narrower horizontal FOV -> pull back and up
    const portrait = camera.aspect < 0.95;
    const back = portrait ? 2.6 : 0;
    const lift = portrait ? 0.95 : 0;

    const tx = p.x * 0.44 + shakeX;
    const ty = 2.35 + lift + speedN * 0.4 + shakeY;
    const tz = 6.2 + back - speedN * 0.4;

    const k = 1 - Math.exp(-dt * 6);
    camera.position.x += (tx - camera.position.x) * k;
    camera.position.y += (ty - camera.position.y) * k;
    camera.position.z += (tz - camera.position.z) * k;

    const look = new THREE.Vector3(p.x * 0.6, 0.95 + speedN * 0.2, portrait ? -20 : -13);
    camera.lookAt(look);

    // roll the camera slightly into the turn + boost FOV punch
    camera.rotation.z = THREE.MathUtils.lerp(camera.rotation.z, -ctrl.steer * 0.045, Math.min(1, dt * 5));
    const targetFov = 60 + speedN * 9 + (s.boosting ? 7 : 0);
    camera.fov += (targetFov - camera.fov) * Math.min(1, dt * 3);
    camera.updateProjectionMatrix();
  }

  hit(o) {
    const p = this.car.root.position;
    const dz = o.obj.position.z - p.z;
    const dx = o.obj.position.x - p.x;
    return Math.abs(dz) < 2.15 + o.halfL && Math.abs(dx) < 0.95 + o.halfW - 0.25;
  }

  nearMiss(o) {
    if (o._nearChecked) return;
    const p = this.car.root.position;
    const dz = o.obj.position.z - p.z;
    if (dz > 1.6 && dz < 6 && Math.abs(o.obj.position.x - p.x) < 3.2) {
      o._nearChecked = true;
      const s = this.state;
      s.score += 40 * s.combo;
      s.combo = Math.min(8, s.combo + 0.2);
      s.comboTimer = 3.0;
      s.boost = Math.min(1, s.boost + 0.1);
      this.onEvent('nearmiss', { x: o.obj.position.x, z: o.obj.position.z });
      this.audio?.whoosh?.();
      this.sparks.burst({
        x: p.x, y: 0.7, z: p.z - 1.6, n: 10, speed: 6, life: 0.5,
        size: 0.09, color: '#9fe8ff', gravity: -2, spread: 0.6,
      });
    }
  }

  spawnWave() {
    const s = this.state;
    const blockCount = s.distance > 1200 && Math.random() > 0.55 ? 2 : 1;
    const lanes = [0, 1, 2].sort(() => Math.random() - 0.5).slice(0, blockCount);
    for (const lane of lanes) {
      const roll = Math.random();
      if (roll < 0.5) this.spawnTraffic(lane);
      else if (roll < 0.8) this.spawnBarrier(lane);
      else this.spawnCones(lane);
    }
  }

  spawnTraffic(lane) {
    const o = this.traffic.find((t) => !t.active);
    if (!o) return;
    o.active = true;
    o._nearChecked = false;
    o.lane = lane;
    o.obj.visible = true;
    o.obj.position.set(LANES[lane] + rand(-0.5, 0.5), 0, SPAWN_Z + rand(-14, 14));
    o.obj.rotation.y = 0; // traffic drives the same way — you see tail lights
    o.speedFactor = rand(0.45, 0.7);
  }

  spawnBarrier(lane) {
    const o = this.barriers.filter((b) => !b.active && b.halfW > 1).at(0);
    if (!o) return;
    o.active = true;
    o._nearChecked = false;
    o.obj.visible = true;
    o.obj.position.set(LANES[lane], 0, SPAWN_Z);
    o.obj.rotation.y = rand(-0.06, 0.06);
  }

  spawnCones(lane) {
    const free = this.barriers.filter((b) => !b.active && b.halfW < 1);
    for (let i = 0; i < 3 && free[i]; i++) {
      const o = free[i];
      o.active = true;
      o._nearChecked = false;
      o.obj.visible = true;
      o.obj.position.set(LANES[lane] + rand(-0.9, 0.9), 0, SPAWN_Z - i * 4.5);
    }
  }

  spawnCoinRow() {
    const lane = (Math.random() * 3) | 0;
    const free = this.coins.filter((c) => !c.active).slice(0, 5);
    for (let i = 0; i < free.length; i++) {
      const c = free[i];
      c.active = true;
      c.obj.visible = true;
      c.obj.position.set(LANES[lane], 1.05, SPAWN_Z - i * 3.4);
    }
  }
}
