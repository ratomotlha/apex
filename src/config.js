/**
 * config.js — car configuration model, finish presets, and the UI schema that
 * drives the configurator panel. Saved to localStorage so a build survives
 * reloads (and ships into the race scene).
 */

export const FINISHES = {
  gloss:    { label: 'Gloss',    metalness: 0.45, roughness: 0.16, clearcoat: 1.0, clearcoatRoughness: 0.04, sheen: 0.0, iridescence: 0.0 },
  metallic: { label: 'Metallic', metalness: 0.85, roughness: 0.26, clearcoat: 1.0, clearcoatRoughness: 0.08, sheen: 0.0, iridescence: 0.0 },
  pearl:    { label: 'Pearl',    metalness: 0.55, roughness: 0.20, clearcoat: 1.0, clearcoatRoughness: 0.05, sheen: 1.0, iridescence: 0.55 },
  satin:    { label: 'Satin',    metalness: 0.60, roughness: 0.42, clearcoat: 0.55, clearcoatRoughness: 0.35, sheen: 0.0, iridescence: 0.0 },
  matte:    { label: 'Matte',    metalness: 0.30, roughness: 0.72, clearcoat: 0.0, clearcoatRoughness: 0.9, sheen: 0.0, iridescence: 0.0 },
  chrome:   { label: 'Chrome',   metalness: 1.0,  roughness: 0.06, clearcoat: 1.0, clearcoatRoughness: 0.03, sheen: 0.0, iridescence: 0.0 },
};

export const PRESETS = {
  'Factory':   { paint: '#c8102e', finish: 'gloss',    flake: 0.30, rimStyle: 'spoke5',  rimSize: 20, rimColor: '#cfd6df', caliper: '#e01b24', spoiler: 'ducktail', rideHeight: 0.00, camber: 0.02, tint: 0.55, underglowOn: false, underglow: '#00e5ff', accent: '#0b0d12' },
  'Track':     { paint: '#e8e8ea', finish: 'satin',    flake: 0.10, rimStyle: 'mesh',     rimSize: 19, rimColor: '#1b1f26', caliper: '#ffd400', spoiler: 'gt',       rideHeight: -0.07, camber: 0.06, tint: 0.30, underglowOn: false, underglow: '#ff2d55', accent: '#12151c' },
  'Cyber':     { paint: '#7a5cff', finish: 'pearl',    flake: 0.55, rimStyle: 'turbofan', rimSize: 21, rimColor: '#00e5ff', caliper: '#ff2d95', spoiler: 'gt',       rideHeight: -0.04, camber: 0.03, tint: 0.70, underglowOn: true,  underglow: '#00e5ff', accent: '#0a0a12' },
  'Nightfall': { paint: '#0e1116', finish: 'gloss',    flake: 0.40, rimStyle: 'dish',     rimSize: 20, rimColor: '#8d94a3', caliper: '#ff6b00', spoiler: 'ducktail', rideHeight: -0.02, camber: 0.04, tint: 0.85, underglowOn: true,  underglow: '#ff2d55', accent: '#05070a' },
  'Chrome':    { paint: '#dfe4ec', finish: 'chrome',   flake: 0.00, rimStyle: 'dish',     rimSize: 21, rimColor: '#eef2f8', caliper: '#2b6cff', spoiler: 'none',     rideHeight: 0.02,  camber: 0.00, tint: 0.25, underglowOn: false, underglow: '#ffffff', accent: '#0e1015' },
};

export const DEFAULT_CONFIG = { ...PRESETS['Factory'] };

export const WHEEL_STYLES = {
  spoke5: '5-Spoke',
  mesh: 'Mesh',
  turbofan: 'Turbofan',
  dish: 'Dish',
};

export const SPOILERS = { none: 'None', ducktail: 'Ducktail', gt: 'GT Wing' };

/** Schema the configurator panel renders itself from. */
export const SCHEMA = [
  {
    group: 'Paint',
    items: [
      { key: 'paint', type: 'color', label: 'Body colour' },
      { key: 'finish', type: 'select', label: 'Finish', options: Object.fromEntries(Object.entries(FINISHES).map(([k, v]) => [k, v.label])) },
      { key: 'flake', type: 'range', label: 'Metal flake', min: 0, max: 1, step: 0.01, format: (v) => `${Math.round(v * 100)}%` },
      { key: 'accent', type: 'color', label: 'Trim / carbon' },
    ],
  },
  {
    group: 'Wheels',
    items: [
      { key: 'rimStyle', type: 'select', label: 'Rim design', options: WHEEL_STYLES },
      { key: 'rimSize', type: 'range', label: 'Rim size', min: 17, max: 23, step: 1, format: (v) => `${v}"` },
      { key: 'rimColor', type: 'color', label: 'Rim colour' },
      { key: 'caliper', type: 'color', label: 'Caliper' },
    ],
  },
  {
    group: 'Stance',
    items: [
      { key: 'rideHeight', type: 'range', label: 'Ride height', min: -0.12, max: 0.08, step: 0.005, format: (v) => `${(v * 1000).toFixed(0)} mm` },
      { key: 'camber', type: 'range', label: 'Camber', min: 0, max: 0.09, step: 0.005, format: (v) => `${(v * 180 / Math.PI).toFixed(1)}°` },
      { key: 'spoiler', type: 'select', label: 'Spoiler', options: SPOILERS },
      { key: 'tint', type: 'range', label: 'Window tint', min: 0, max: 1, step: 0.01, format: (v) => `${Math.round(v * 100)}%` },
    ],
  },
  {
    group: 'Lighting',
    items: [
      { key: 'underglowOn', type: 'toggle', label: 'Underglow' },
      { key: 'underglow', type: 'color', label: 'Underglow colour' },
    ],
  },
];

const STORAGE_KEY = 'apex.handdrive.config.v1';

export function loadConfig() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_CONFIG };
    const parsed = JSON.parse(raw);
    return { ...DEFAULT_CONFIG, ...parsed };
  } catch {
    return { ...DEFAULT_CONFIG };
  }
}

export function saveConfig(cfg) {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(cfg)); } catch { /* private mode */ }
}

export function randomConfig() {
  const pick = (o) => { const k = Object.keys(o); return k[(Math.random() * k.length) | 0]; };
  const hue = Math.random();
  return {
    ...DEFAULT_CONFIG,
    paint: '#' + new THREE_COLOR().setHSL(hue, 0.55 + Math.random() * 0.4, 0.42 + Math.random() * 0.18).getHexString(),
    finish: pick(FINISHES),
    flake: Math.random(),
    rimStyle: pick(WHEEL_STYLES),
    rimSize: 18 + ((Math.random() * 5) | 0),
    rimColor: Math.random() > 0.5 ? '#cfd6df' : '#1b1f26',
    spoiler: pick(SPOILERS),
    underglowOn: Math.random() > 0.5,
    underglow: '#' + new THREE_COLOR().setHSL(Math.random(), 1, 0.55).getHexString(),
  };
}

// Tiny local helper so this module stays dependency free apart from the HSV maths.
function THREE_COLOR() {
  const co = {
    h: 0, s: 0, l: 0, r: 0, g: 0, b: 0,
    setHSL(h, s, l) {
      this.h = h; this.s = s; this.l = l;
      const k = (n) => (n + h * 12) % 12;
      const a = s * Math.min(l, 1 - l);
      const f = (n) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
      this.r = f(0); this.g = f(8); this.b = f(4);
      return this;
    },
    getHexString() {
      const to = (v) => Math.round(Math.max(0, Math.min(1, v)) * 255).toString(16).padStart(2, '0');
      return to(this.r) + to(this.g) + to(this.b);
    },
  };
  return co;
}
