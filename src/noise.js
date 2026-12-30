/**
 * noise.js — procedural noise + texture factory
 * ----------------------------------------------------------------------------
 * Everything here is generated at runtime in the browser (no image downloads),
 * which keeps the GitHub Pages bundle 100% static and self-contained.
 *
 *  - TileNoise : tileable value-noise lattice + fbm (used for every texture)
 *  - Simplex   : 3D simplex noise (used for camera shake / organic variation)
 *  - heightToNormal() : sobel-derived normal maps from any height field
 *  - Textures  : asphalt (with baked lane markings), concrete, terrain,
 *                paint metal-flake normals, carbon weave, radial shadow blob
 *
 * Each texture set returns { map, normalMap, roughnessMap, aoMap } so the
 * materials downstream get real PBR inputs instead of flat colours.
 */
import * as THREE from 'three';

const TAU = Math.PI * 2;

/* ------------------------------------------------------------------ hashing */
function hash2(ix, iy, seed) {
  let h = Math.imul(ix, 374761393) ^ Math.imul(iy, 668265263) ^ Math.imul(seed, 1442695041);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}

const smooth = (t) => t * t * (3 - 2 * t);
const lerp = (a, b, t) => a + (b - a) * t;
const mix = lerp;

/** Tileable value noise. `period` is the lattice period in cells. */
export class TileNoise {
  constructor(seed = 1337) { this.seed = seed | 0; }

  noise(x, y, period = 16) {
    const p = Math.max(1, Math.round(period));
    const xf = Math.floor(x), yf = Math.floor(y);
    const x0 = ((xf % p) + p) % p, y0 = ((yf % p) + p) % p;
    const x1 = (x0 + 1) % p, y1 = (y0 + 1) % p;
    const tx = smooth(x - xf), ty = smooth(y - yf);
    const s = this.seed;
    const a = hash2(x0, y0, s), b = hash2(x1, y0, s);
    const c = hash2(x0, y1, s), d = hash2(x1, y1, s);
    return mix(mix(a, b, tx), mix(c, d, tx), ty);
  }

  /** Fractal brownian motion, stays tileable because every octave wraps. */
  fbm(x, y, period = 16, octaves = 4, gain = 0.5, lacunarity = 2) {
    let amp = 1, freq = 1, sum = 0, norm = 0;
    for (let o = 0; o < octaves; o++) {
      sum += amp * this.noise(x * freq, y * freq, period * freq);
      norm += amp;
      amp *= gain; freq *= lacunarity;
    }
    return sum / norm;
  }

  /** Ridged / billowed variant — good for rock + smoke shapes. */
  ridged(x, y, period = 8, octaves = 4) {
    let amp = 1, freq = 1, sum = 0, norm = 0;
    for (let o = 0; o < octaves; o++) {
      const n = 1 - Math.abs(this.noise(x * freq, y * freq, period * freq) * 2 - 1);
      sum += amp * n * n; norm += amp;
      amp *= 0.5; freq *= 2;
    }
    return sum / norm;
  }
}

/** Compact 3D simplex noise (Gustavson style), normalised to 0..1. */
export class Simplex {
  constructor(seed = 1) {
    const p = new Uint8Array(256);
    for (let i = 0; i < 256; i++) p[i] = i;
    let s = seed | 0;
    for (let i = 255; i > 0; i--) {
      s = (Math.imul(s, 16807) + 11) >>> 0;
      const j = s % (i + 1);
      const t = p[i]; p[i] = p[j]; p[j] = t;
    }
    this.perm = new Uint8Array(512);
    this.permMod12 = new Uint8Array(512);
    const g = [[1,1,0],[-1,1,0],[1,-1,0],[-1,-1,0],[1,0,1],[-1,0,1],[1,0,-1],[-1,0,-1],[0,1,1],[0,-1,1],[0,1,-1],[0,-1,-1]];
    this.grad3 = g;
    for (let i = 0; i < 512; i++) { this.perm[i] = p[i & 255]; this.permMod12[i] = this.perm[i] % 12; }
  }

  noise3(xin, yin, zin) {
    const F3 = 1 / 3, G3 = 1 / 6;
    const { perm, permMod12, grad3 } = this;
    const s = (xin + yin + zin) * F3;
    const i = Math.floor(xin + s), j = Math.floor(yin + s), k = Math.floor(zin + s);
    const t = (i + j + k) * G3;
    const x0 = xin - (i - t), y0 = yin - (j - t), z0 = zin - (k - t);
    let i1, j1, k1, i2, j2, k2;
    if (x0 >= y0) {
      if (y0 >= z0) { i1=1;j1=0;k1=0;i2=1;j2=1;k2=0; }
      else if (x0 >= z0) { i1=1;j1=0;k1=0;i2=1;j2=0;k2=1; }
      else { i1=0;j1=0;k1=1;i2=1;j2=0;k2=1; }
    } else {
      if (y0 < z0) { i1=0;j1=0;k1=1;i2=0;j2=1;k2=1; }
      else if (x0 < z0) { i1=0;j1=1;k1=0;i2=0;j2=1;k2=1; }
      else { i1=0;j1=1;k1=0;i2=1;j2=1;k2=0; }
    }
    const x1 = x0 - i1 + G3, y1 = y0 - j1 + G3, z1 = z0 - k1 + G3;
    const x2 = x0 - i2 + 2*G3, y2 = y0 - j2 + 2*G3, z2 = z0 - k2 + 2*G3;
    const x3 = x0 - 1 + 3*G3, y3 = y0 - 1 + 3*G3, z3 = z0 - 1 + 3*G3;
    const ii = i & 255, jj = j & 255, kk = k & 255;
    let n = 0;
    let t0 = 0.6 - x0*x0 - y0*y0 - z0*z0;
    if (t0 > 0) { const gi = permMod12[ii + perm[jj + perm[kk]]]; const g = grad3[gi]; t0 *= t0; n += t0*t0*(g[0]*x0+g[1]*y0+g[2]*z0); }
    let t1 = 0.6 - x1*x1 - y1*y1 - z1*z1;
    if (t1 > 0) { const gi = permMod12[ii+i1 + perm[jj+j1 + perm[kk+k1]]]; const g = grad3[gi]; t1 *= t1; n += t1*t1*(g[0]*x1+g[1]*y1+g[2]*z1); }
    let t2 = 0.6 - x2*x2 - y2*y2 - z2*z2;
    if (t2 > 0) { const gi = permMod12[ii+i2 + perm[jj+j2 + perm[kk+k2]]]; const g = grad3[gi]; t2 *= t2; n += t2*t2*(g[0]*x2+g[1]*y2+g[2]*z2); }
    let t3 = 0.6 - x3*x3 - y3*y3 - z3*z3;
    if (t3 > 0) { const gi = permMod12[ii+1 + perm[jj+1 + perm[kk+1]]]; const g = grad3[gi]; t3 *= t3; n += t3*t3*(g[0]*x3+g[1]*y3+g[2]*z3); }
    return 0.5 + 16 * n; // ~0..1
  }
}

/* ------------------------------------------------------------- normal maps */
/**
 * Sobel height -> tangent space normal map (tileable wrap).
 * @returns {Uint8Array} RGBA data, size*size*4
 */
export function heightToNormal(height, size, strength = 2.0) {
  const out = new Uint8Array(size * size * 4);
  const at = (x, y) => height[((y + size) % size) * size + ((x + size) % size)];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = (at(x + 1, y - 1) + 2 * at(x + 1, y) + at(x + 1, y + 1))
               - (at(x - 1, y - 1) + 2 * at(x - 1, y) + at(x - 1, y + 1));
      const dy = (at(x - 1, y + 1) + 2 * at(x, y + 1) + at(x + 1, y + 1))
               - (at(x - 1, y - 1) + 2 * at(x, y - 1) + at(x + 1, y - 1));
      let nx = -dx * strength, ny = -dy * strength, nz = 1;
      const len = Math.hypot(nx, ny, nz) || 1;
      nx /= len; ny /= len; nz /= len;
      const o = (y * size + x) * 4;
      out[o]     = (nx * 0.5 + 0.5) * 255;
      out[o + 1] = (ny * 0.5 + 0.5) * 255;
      out[o + 2] = (nz * 0.5 + 0.5) * 255;
      out[o + 3] = 255;
    }
  }
  return out;
}

/* ---------------------------------------------------------------- textures */
function dataTexture(data, size, { repeat = [1, 1], srgb = false, aniso = 8 } = {}) {
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeat[0], repeat[1]);
  tex.anisotropy = aniso;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  if (srgb) tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function rgba(size, fn) {
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const o = (y * size + x) * 4;
      const c = fn(x / size, y / size, x, y);
      data[o] = c[0]; data[o + 1] = c[1]; data[o + 2] = c[2]; data[o + 3] = c[3] ?? 255;
    }
  }
  return data;
}

const clamp255 = (v) => Math.max(0, Math.min(255, v * 255));

/**
 * Asphalt, complete with baked lane markings.
 * The road is a single plane UV'd 1x across, so dashes at u = 1/3, 2/3 line up
 * perfectly with the three driving lanes and the texture scrolls forever.
 */
export function asphaltMaps(size = 512) {
  const n = new TileNoise(7);
  const height = new Float32Array(size * size);
  const rough = new Uint8Array(size * size * 4);
  const ao = new Uint8Array(size * size * 4);

  const albedo = rgba(size, (u, v, x, y) => {
    // multi-scale aggregate grain
    const grain = n.fbm(u * 32, v * 32, 32, 4, 0.55);
    const coarse = n.fbm(u * 8, v * 8, 8, 3, 0.5);
    const speck = n.noise(u * 190, v * 190, 190);
    let l = 0.075 + grain * 0.115 + coarse * 0.035 + (speck > 0.86 ? 0.09 : 0);
    height[y * size + x] = grain * 0.55 + speck * 0.3 + coarse * 0.15;

    // wet sheen patches -> lowers roughness, darkens albedo
    const wet = n.fbm(u * 3 + 11, v * 3 + 5, 3, 3, 0.55);
    const wetAmt = Math.pow(Math.max(0, wet - 0.52) / 0.48, 1.6);
    l *= 1 - wetAmt * 0.35;

    // lane markings: two dashed interior lines + solid edges
    const dashV = (v * 8) % 1;
    const dashed = dashV < 0.55;
    const lane = (Math.abs(u - 1 / 3) < 0.011 || Math.abs(u - 2 / 3) < 0.011) && dashed;
    const edge = Math.abs(u - 0.035) < 0.012 || Math.abs(u - 0.965) < 0.012;
    let r = l, g = l, b = l;
    if (lane || edge) {
      const wear = 0.72 + n.fbm(u * 40, v * 40, 40, 3) * 0.4; // paint wear
      const m = Math.min(1, wear) * (edge ? 0.95 : 0.88);
      r = lerp(r, 0.86, m); g = lerp(g, 0.88, m); b = lerp(b, 0.84, m);
      height[y * size + x] += 0.25 * m;
    }
    const o = y * size + x;
    rough[o * 4] = rough[o * 4 + 1] = rough[o * 4 + 2] = clamp255(
      (0.88 + grain * 0.12) * (1 - wetAmt * 0.35) * (lane || edge ? 0.92 : 1)
    );
    rough[o * 4 + 3] = 255;
    const cav = 0.82 + n.fbm(u * 16, v * 16, 16, 3) * 0.18 - wetAmt * 0.05;
    ao[o * 4] = ao[o * 4 + 1] = ao[o * 4 + 2] = clamp255(cav);
    ao[o * 4 + 3] = 255;
    return [clamp255(r), clamp255(g), clamp255(b), 255];
  });

  return {
    map: dataTexture(albedo, size, { repeat: [1, 90], srgb: true, aniso: 16 }),
    normalMap: dataTexture(heightToNormal(height, size, 1.4), size, { repeat: [1, 90], aniso: 16 }),
    roughnessMap: dataTexture(rough, size, { repeat: [1, 90] }),
    aoMap: dataTexture(ao, size, { repeat: [1, 90] }),
  };
}

/** Polished showroom concrete: joints, stains, fine grain. */
export function concreteMaps(size = 512) {
  const n = new TileNoise(21);
  const height = new Float32Array(size * size);
  const rough = new Uint8Array(size * size * 4);
  const ao = new Uint8Array(size * size * 4);

  const albedo = rgba(size, (u, v, x, y) => {
    const grain = n.fbm(u * 60, v * 60, 60, 3, 0.5);
    const stain = n.fbm(u * 4 + 3, v * 4 + 7, 4, 4, 0.55);
    // expansion joints every 1/4 of the tile
    const jx = Math.min((u * 4) % 1, 1 - (u * 4) % 1);
    const jy = Math.min((v * 4) % 1, 1 - (v * 4) % 1);
    const joint = Math.min(jx, jy) < 0.006 ? 1 : 0;
    let l = 0.20 + grain * 0.09 + (stain - 0.5) * 0.14 - joint * 0.12;
    const o = y * size + x;
    height[o] = grain * 0.4 - joint * 0.9;
    rough[o * 4] = rough[o * 4 + 1] = rough[o * 4 + 2] = clamp255(0.16 + stain * 0.30 + grain * 0.1 + joint * 0.3);
    rough[o * 4 + 3] = 255;
    ao[o * 4] = ao[o * 4 + 1] = ao[o * 4 + 2] = clamp255(0.85 + grain * 0.15 - joint * 0.35);
    ao[o * 4 + 3] = 255;
    return [clamp255(l), clamp255(l * 1.01), clamp255(l * 1.04), 255];
  });

  return {
    map: dataTexture(albedo, size, { repeat: [6, 6], srgb: true }),
    normalMap: dataTexture(heightToNormal(height, size, 0.9), size, { repeat: [6, 6] }),
    roughnessMap: dataTexture(rough, size, { repeat: [6, 6] }),
    aoMap: dataTexture(ao, size, { repeat: [6, 6] }),
  };
}

/** Dry scrub / dirt either side of the highway. */
export function terrainMaps(size = 256) {
  const n = new TileNoise(99);
  const height = new Float32Array(size * size);
  const albedo = rgba(size, (u, v, x, y) => {
    const a = n.fbm(u * 10, v * 10, 10, 4, 0.55);
    const b = n.fbm(u * 40 + 9, v * 40 + 2, 40, 3, 0.5);
    const patch = n.fbm(u * 3 + 5, v * 3 + 1, 3, 3, 0.6);
    height[y * size + x] = a * 0.6 + b * 0.4;
    const green = Math.max(0, patch - 0.45) * 1.6;
    const r = 0.16 + a * 0.16 - green * 0.05;
    const g = 0.15 + a * 0.17 + green * 0.13;
    const bl = 0.12 + a * 0.1 - green * 0.02;
    return [clamp255(r), clamp255(g), clamp255(bl), 255];
  });
  return {
    map: dataTexture(albedo, size, { repeat: [40, 220], srgb: true }),
    normalMap: dataTexture(heightToNormal(height, size, 1.1), size, { repeat: [40, 220] }),
  };
}

/** Metal-flake normal map for car paint (subtle, tiled). */
export function flakeNormal(size = 128) {
  const n = new TileNoise(555);
  const height = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size, v = y / size;
      const flake = n.noise(u * 100, v * 100, 100);
      const clump = n.fbm(u * 14, v * 14, 14, 2);
      height[y * size + x] = (flake > 0.72 ? 1 : 0) * 0.8 + clump * 0.2;
    }
  }
  return dataTexture(heightToNormal(height, size, 1.6), size, { repeat: [10, 6] });
}

/** 2x2 twill carbon fibre: colour + roughness + normal. */
export function carbonMaps(size = 256) {
  const height = new Float32Array(size * size);
  const rough = new Uint8Array(size * size * 4);
  const albedo = rgba(size, (u, v) => {
    const cell = 8; // threads across the tile
    const tu = (u * cell) % 1, tv = (v * cell) % 1;
    const over = (Math.floor(u * cell) + Math.floor(v * cell)) % 2 === 0;
    const thread = over ? Math.sin(tv * Math.PI) : Math.sin(tu * Math.PI);
    const l = 0.035 + thread * 0.055;
    const idx = (Math.floor(v * size) * size + Math.floor(u * size));
    height[idx] = thread * (over ? 1 : 0.75);
    rough[idx * 4] = rough[idx * 4 + 1] = rough[idx * 4 + 2] = clamp255(0.22 + (1 - thread) * 0.30);
    rough[idx * 4 + 3] = 255;
    return [clamp255(l), clamp255(l * 1.02), clamp255(l * 1.08), 255];
  });
  return {
    map: dataTexture(albedo, size, { repeat: [4, 4], srgb: true }),
    normalMap: dataTexture(heightToNormal(height, size, 1.2), size, { repeat: [4, 4] }),
    roughnessMap: dataTexture(rough, size, { repeat: [4, 4] }),
  };
}

/** Soft radial blob used for contact shadows / light glows (alpha texture). */
export function radialTexture(size = 128, power = 2.2) {
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = (x / size) * 2 - 1, dy = (y / size) * 2 - 1;
      const d = Math.min(1, Math.hypot(dx, dy));
      const a = Math.pow(1 - d, power);
      const o = (y * size + x) * 4;
      data[o] = data[o + 1] = data[o + 2] = 255;
      data[o + 3] = clamp255(a);
    }
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.needsUpdate = true;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  return tex;
}
