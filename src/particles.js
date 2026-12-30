/**
 * particles.js — CPU-simulated, GPU-drawn particle pools.
 *
 *  - Particles   : pooled point sprites w/ per-particle colour, size, life,
 *                  drag + gravity. Used for exhaust, tyre smoke, sparks,
 *                  coin bursts and crash debris.
 *  - SpeedStreaks: camera-space line segments that stretch with velocity,
 *                  the classic "warp" cue at high speed.
 */
import * as THREE from 'three';
import { radialTexture } from './noise.js';

const sprite = radialTexture(64, 1.7);

const VERT = /* glsl */`
  attribute float aSize;
  attribute float aAlpha;
  attribute vec3 aColor;
  varying float vAlpha;
  varying vec3 vColor;
  uniform float uScale;
  void main() {
    vAlpha = aAlpha;
    vColor = aColor;
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_PointSize = aSize * uScale * (1.0 / max(0.001, -mv.z)); // aSize is metres
    gl_Position = projectionMatrix * mv;
  }`;

const FRAG = /* glsl */`
  uniform sampler2D uMap;
  varying float vAlpha;
  varying vec3 vColor;
  void main() {
    vec4 t = texture2D(uMap, gl_PointCoord);
    float a = t.a * vAlpha;
    if (a < 0.004) discard;
    gl_FragColor = vec4(vColor, a);
  }`;

export class Particles {
  constructor(max = 600, { additive = true, depthWrite = false } = {}) {
    this.max = max;
    this.count = 0;
    this.cursor = 0;

    this.pos = new Float32Array(max * 3);
    this.col = new Float32Array(max * 3);
    this.size = new Float32Array(max);
    this.alpha = new Float32Array(max);
    this.vel = new Float32Array(max * 3);
    this.life = new Float32Array(max);
    this.maxLife = new Float32Array(max);
    this.grav = new Float32Array(max);
    this.drag = new Float32Array(max);
    this.grow = new Float32Array(max);

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    geo.setAttribute('aColor', new THREE.BufferAttribute(this.col, 3));
    geo.setAttribute('aSize', new THREE.BufferAttribute(this.size, 1));
    geo.setAttribute('aAlpha', new THREE.BufferAttribute(this.alpha, 1));

    this.material = new THREE.ShaderMaterial({
      uniforms: { uMap: { value: sprite }, uScale: { value: 560 } },
      vertexShader: VERT, fragmentShader: FRAG,
      transparent: true, depthWrite, depthTest: true,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    });

    this.points = new THREE.Points(geo, this.material);
    this.points.frustumCulled = false;
    this.geo = geo;
  }

  spawn({ x = 0, y = 0, z = 0, vx = 0, vy = 0, vz = 0, life = 1, size = 1, color = 0xffffff, gravity = 0, drag = 0, grow = 0 }) {
    const i = this.cursor;
    this.cursor = (this.cursor + 1) % this.max;
    this.count = Math.min(this.count + 1, this.max);

    this.pos[i * 3] = x; this.pos[i * 3 + 1] = y; this.pos[i * 3 + 2] = z;
    this.vel[i * 3] = vx; this.vel[i * 3 + 1] = vy; this.vel[i * 3 + 2] = vz;
    const c = color instanceof THREE.Color ? color : new THREE.Color(color);
    this.col[i * 3] = c.r; this.col[i * 3 + 1] = c.g; this.col[i * 3 + 2] = c.b;
    this.size[i] = size;
    this.life[i] = life;
    this.maxLife[i] = life;
    this.alpha[i] = 1;
    this.grav[i] = gravity;
    this.drag[i] = drag;
    this.grow[i] = grow;
    return i;
  }

  /** @param size particle diameter in world metres */
  burst({ x = 0, y = 0, z = 0, n = 20, speed = 4, life = 0.8, size = 1, color = 0xffffff, gravity = -6, spread = 1 }) {
    for (let k = 0; k < n; k++) {
      const a = Math.random() * Math.PI * 2;
      const b = Math.random() * Math.PI - Math.PI / 2;
      const s = speed * (0.35 + Math.random() * 0.65);
      this.spawn({
        x, y, z,
        vx: Math.cos(b) * Math.cos(a) * s * spread,
        vy: Math.sin(b) * s + speed * 0.25,
        vz: Math.sin(b) * Math.cos(a) * s,
        life: life * (0.6 + Math.random() * 0.7),
        size: size * (0.5 + Math.random()),
        color, gravity, drag: 1.2,
      });
    }
  }

  update(dt) {
    const { pos, vel, life, maxLife, alpha, size, grav, drag, grow, count } = this;
    for (let i = 0; i < this.max; i++) {
      if (life[i] <= 0) { alpha[i] = 0; continue; }
      life[i] -= dt;
      if (life[i] <= 0) { alpha[i] = 0; continue; }
      const d = Math.max(0, 1 - drag[i] * dt);
      vel[i * 3] *= d; vel[i * 3 + 1] = vel[i * 3 + 1] * d + grav[i] * dt; vel[i * 3 + 2] *= d;
      pos[i * 3] += vel[i * 3] * dt;
      pos[i * 3 + 1] += vel[i * 3 + 1] * dt;
      pos[i * 3 + 2] += vel[i * 3 + 2] * dt;
      if (pos[i * 3 + 1] < 0.02) { pos[i * 3 + 1] = 0.02; vel[i * 3 + 1] *= -0.28; vel[i * 3] *= 0.7; vel[i * 3 + 2] *= 0.7; }
      const t = life[i] / Math.max(0.0001, maxLife[i]);
      alpha[i] = t * t;
      size[i] += grow[i] * dt;
    }
    this.geo.attributes.position.needsUpdate = true;
    this.geo.attributes.aAlpha.needsUpdate = true;
    this.geo.attributes.aSize.needsUpdate = true;
    this.geo.attributes.aColor.needsUpdate = true;
  }

  /** Pixels-per-metre at 1m depth: kept in sync with the camera each frame. */
  setScale(pxPerMetre) { this.material.uniforms.uScale.value = pxPerMetre; }

  reset() {
    this.life.fill(0);
    this.alpha.fill(0);
    this.geo.attributes.aAlpha.needsUpdate = true;
  }
}

/** Velocity-stretched streaks around the camera. */
export class SpeedStreaks {
  constructor(count = 90) {
    this.count = count;
    this.data = [];
    const positions = new Float32Array(count * 2 * 3);
    const colors = new Float32Array(count * 2 * 3);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    this.geo = geo;
    this.mesh = new THREE.LineSegments(geo, new THREE.LineBasicMaterial({
      vertexColors: true, transparent: true, opacity: 0.0,
      blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false,
    }));
    this.mesh.frustumCulled = false;
    for (let i = 0; i < count; i++) this.data.push(this.reset1({}, true));
  }

  reset1(p, initial = false) {
    const ang = Math.random() * Math.PI * 2;
    const rad = 2.6 + Math.random() * 7;
    p.x = Math.cos(ang) * rad;
    p.y = 0.4 + Math.random() * 5.5 + Math.sin(ang) * rad * 0.12;
    p.z = initial ? -60 + Math.random() * 80 : -70 - Math.random() * 25;
    p.len = 2 + Math.random() * 10;
    p.bright = 0.35 + Math.random() * 0.65;
    return p;
  }

  update(dt, speed, intensity) {
    const pos = this.geo.attributes.position.array;
    const col = this.geo.attributes.color.array;
    const stretch = 0.08 + Math.min(0.5, speed * 0.006);
    for (let i = 0; i < this.count; i++) {
      const p = this.data[i];
      p.z += speed * dt * 1.15;
      if (p.z > 12) this.reset1(p);
      const o = i * 6;
      pos[o] = p.x; pos[o + 1] = p.y; pos[o + 2] = p.z;
      pos[o + 3] = p.x; pos[o + 4] = p.y; pos[o + 5] = p.z + p.len * stretch * 12;
      const b = p.bright * intensity;
      col[o] = b * 0.72; col[o + 1] = b * 0.9; col[o + 2] = b;
      col[o + 3] = 0; col[o + 4] = 0; col[o + 5] = 0;
    }
    this.geo.attributes.position.needsUpdate = true;
    this.geo.attributes.color.needsUpdate = true;
    this.mesh.material.opacity = Math.min(1, intensity);
  }
}
