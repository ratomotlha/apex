/**
 * postfx.js — HDR post chain (everything renders into a half-float target, so
 * bloom and god rays pick up values above 1.0 before the tonemap).
 *
 *  RenderPass -> GodRays (volumetric light) -> RadialMotionBlur -> Bloom ->
 *  ColorGrade (lift/gamma/gain, contrast, sat, chromatic aberration, vignette,
 *  grain, damage flash) -> OutputPass (ACES tonemap + sRGB)
 */
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

/* ------------------------------------------------------------- god rays */
const GodRaysShader = {
  uniforms: {
    tDiffuse: { value: null },
    uSun: { value: new THREE.Vector2(0.5, 0.6) },
    uIntensity: { value: 1.0 },
    uThreshold: { value: 0.72 },
    uDecay: { value: 0.94 },
    uTint: { value: new THREE.Color('#ffd9a8') },
    uSamples: { value: 26 },
    uHorizon: { value: 0.5 },
  },
  vertexShader: /* glsl */`
    varying vec2 vUv;
    void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: /* glsl */`
    uniform sampler2D tDiffuse;
    uniform vec2 uSun;
    uniform float uIntensity, uThreshold, uDecay, uSamples, uHorizon;
    uniform vec3 uTint;
    varying vec2 vUv;

    void main() {
      vec4 base = texture2D(tDiffuse, vUv);

      // radial march from this pixel toward the sun, accumulating only the
      // very bright pixels (sun disk + its glow). Everything below the
      // threshold is treated as occluded geometry -> shafts break naturally.
      vec2 dir = (vUv - uSun);
      vec2 step = dir * (1.0 - uDecay) / max(1.0, uSamples * 0.25);

      vec2 coord = vUv;
      vec3 accum = vec3(0.0);
      float wsum = 0.0;

      for (int i = 0; i < 40; i++) {
        if (float(i) >= uSamples) break;
        coord -= step;
        vec4 s = texture2D(tDiffuse, clamp(coord, 0.002, 0.998));
        float lum = dot(s.rgb, vec3(0.2126, 0.7152, 0.0722));
        float contrib = smoothstep(uThreshold, uThreshold * 2.5, lum);
        float w = pow(1.0 - float(i) / uSamples, 2.0);
        accum += s.rgb / max(lum, 0.5) * contrib * w;
        wsum += w;
      }
      accum /= max(wsum, 0.001);
      accum = min(accum, vec3(1.0));

      // only above the horizon: keeps the road surface clean, no milk wash
      float skyMask = smoothstep(uHorizon - 0.10, uHorizon + 0.02, vUv.y);
      float edge = 1.0 - smoothstep(0.40, 1.0, length(vUv - uSun));
      gl_FragColor = vec4(base.rgb + accum * uTint * uIntensity * skyMask * (0.30 + edge * 0.70), base.a);
    }`,
};

/* ------------------------------------------------------- radial motion blur */
const MotionBlurShader = {
  uniforms: {
    tDiffuse: { value: null },
    uStrength: { value: 0.0 },
    uCenter: { value: new THREE.Vector2(0.5, 0.5) },
    uJitter: { value: 0.0 },
  },
  vertexShader: GodRaysShader.vertexShader,
  fragmentShader: /* glsl */`
    uniform sampler2D tDiffuse;
    uniform float uStrength, uJitter;
    uniform vec2 uCenter;
    varying vec2 vUv;

    float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }

    void main() {
      vec4 base = texture2D(tDiffuse, vUv);
      if (uStrength < 0.001) { gl_FragColor = base; return; }

      const int TAPS = 10;
      vec3 sum = vec3(0.0);
      float wsum = 0.0;
      vec2 dir = (vUv - uCenter);
      float jitter = (hash(vUv * 913.7 + uJitter) - 0.5) * 0.35;

      for (int i = 0; i < TAPS; i++) {
        float t = float(i) / float(TAPS - 1);
        // blur grows toward the frame edges = classic chase-cam speed feel
        float edge = 0.35 + length(dir) * 1.6;
        vec2 offset = dir * uStrength * edge * (t + jitter);
        vec3 s = texture2D(tDiffuse, clamp(vUv - offset, 0.001, 0.999)).rgb;
        float w = 1.0 - t * 0.7;
        sum += s * w; wsum += w;
      }
      gl_FragColor = vec4(sum / wsum, base.a);
    }`,
};

/* -------------------------------------------------------------- colour grade */
const GradeShader = {
  uniforms: {
    tDiffuse: { value: null },
    uContrast: { value: 1.06 },
    uSaturation: { value: 1.12 },
    uExposure: { value: 1.0 },
    uLift: { value: new THREE.Color(0.012, 0.016, 0.028) },
    uGain: { value: new THREE.Color(1.02, 1.0, 0.97) },
    uVignette: { value: 0.38 },
    uGrain: { value: 0.035 },
    uAberration: { value: 0.0016 },
    uFlash: { value: 0.0 },
    uFlashColor: { value: new THREE.Color('#ff2b3d') },
    uTime: { value: 0 },
    uWarmth: { value: 0.0 },
    uLetterbox: { value: 0.0 },
  },
  vertexShader: GodRaysShader.vertexShader,
  fragmentShader: /* glsl */`
    uniform sampler2D tDiffuse;
    uniform float uContrast, uSaturation, uExposure, uVignette, uGrain, uAberration, uFlash, uTime, uWarmth, uLetterbox;
    uniform vec3 uLift, uGain, uFlashColor;
    varying vec2 vUv;

    float hash(vec2 p) { return fract(sin(dot(p, vec2(41.3, 289.1))) * 43758.5453); }

    vec3 sat(vec3 c, float s) {
      float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
      return mix(vec3(l), c, s);
    }

    void main() {
      vec2 uv = vUv;
      vec2 centered = uv - 0.5;
      float r2 = dot(centered, centered);

      // chromatic aberration (radial)
      vec2 off = centered * uAberration * (0.4 + r2 * 2.4);
      vec3 col;
      col.r = texture2D(tDiffuse, uv - off).r;
      col.g = texture2D(tDiffuse, uv).g;
      col.b = texture2D(tDiffuse, uv + off).b;

      col *= uExposure;

      // lift / gain grade
      col = col * uGain + uLift;

      // warm/cool split for a filmic look
      col.r += uWarmth * 0.05;
      col.b -= uWarmth * 0.04;

      // contrast around 0.5 in perceptual space
      col = clamp(col, 0.0, 8.0);
      col = (col - 0.5) * uContrast + 0.5;
      col = sat(col, uSaturation);
      col = max(col, vec3(0.0));

      // vignette
      float vig = smoothstep(0.95, 0.15, r2 * (1.0 + uVignette * 2.2));
      col *= mix(1.0, vig, clamp(uVignette, 0.0, 1.0) * 1.6);

      // damage flash
      col = mix(col, uFlashColor, uFlash * smoothstep(0.25, 0.75, r2 * 1.8 + 0.15));

      // animated film grain
      float g = hash(uv * 1024.0 + uTime * 37.0) - 0.5;
      col += g * uGrain;

      // optional letterbox bars for cinematics
      if (uLetterbox > 0.0) {
        float bar = uLetterbox;
        if (uv.y < bar || uv.y > 1.0 - bar) col *= 0.0;
      }

      gl_FragColor = vec4(col, 1.0);
    }`,
};

export class PostFX {
  constructor(renderer, scene, camera) {
    this.renderer = renderer;
    const size = renderer.getDrawingBufferSize(new THREE.Vector2());
    const target = new THREE.WebGLRenderTarget(size.x, size.y, {
      type: THREE.HalfFloatType,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: true,
      stencilBuffer: false,
    });

    this.composer = new EffectComposer(renderer, target);
    this.composer.setPixelRatio(renderer.getPixelRatio());

    this.renderPass = new RenderPass(scene, camera);
    this.composer.addPass(this.renderPass);

    this.godRays = new ShaderPass(GodRaysShader);
    this.composer.addPass(this.godRays);

    this.motionBlur = new ShaderPass(MotionBlurShader);
    this.composer.addPass(this.motionBlur);

    this.bloom = new UnrealBloomPass(new THREE.Vector2(size.x, size.y), 0.62, 0.62, 0.78);
    this.composer.addPass(this.bloom);

    this.grade = new ShaderPass(GradeShader);
    this.composer.addPass(this.grade);

    this.output = new OutputPass();
    this.composer.addPass(this.output);

    this.time = 0;
  }

  setSize(w, h, pixelRatio) {
    this.composer.setPixelRatio(pixelRatio);
    this.composer.setSize(w, h);
  }

  /** Per-mode look presets. */
  applyMode(mode) {
    const g = this.grade.uniforms;
    const ray = this.godRays.uniforms;
    if (mode === 'run') {
      this.bloom.strength = 0.45; this.bloom.radius = 0.42; this.bloom.threshold = 1.25;
      g.uContrast.value = 1.08; g.uSaturation.value = 1.16; g.uExposure.value = 1.0;
      g.uVignette.value = 0.34; g.uGrain.value = 0.032; g.uAberration.value = 0.0018;
      g.uLift.value.setRGB(0.010, 0.014, 0.026);
      g.uGain.value.setRGB(1.03, 1.0, 0.965);
      g.uWarmth.value = 0.6;
      ray.uIntensity.value = 0.9; ray.uThreshold.value = 3.2;
      ray.uTint.value.set('#ffd6a3');
    } else {
      this.bloom.strength = 0.34; this.bloom.radius = 0.5; this.bloom.threshold = 1.15;
      g.uContrast.value = 1.05; g.uSaturation.value = 1.05; g.uExposure.value = 1.0;
      g.uVignette.value = 0.42; g.uGrain.value = 0.028; g.uAberration.value = 0.0012;
      g.uLift.value.setRGB(0.004, 0.008, 0.020);
      g.uGain.value.setRGB(1.0, 1.0, 1.02);
      g.uWarmth.value = 0.0;
      ray.uIntensity.value = 0.30; ray.uThreshold.value = 4.0;
      ray.uTint.value.set('#bcd8ff');
    }
  }

  /** Screen-space Y of the horizon for the current camera. */
  static horizonY(camera) {
    const dir = new THREE.Vector3();
    camera.getWorldDirection(dir);
    dir.y = 0;
    if (dir.lengthSq() < 1e-6) return 0.5;
    dir.normalize().multiplyScalar(5000).add(camera.position);
    dir.y = camera.position.y;
    const v = dir.project(camera);
    return THREE.MathUtils.clamp((v.y + 1) / 2, -0.5, 1.5);
  }

  render(dt, { sunUV, camera, speedNorm = 0, shakeJitter = 0, flash = 0 } = {}) {
    this.time += dt;
    if (camera) this.godRays.uniforms.uHorizon.value = PostFX.horizonY(camera);
    if (sunUV) {
      this.godRays.uniforms.uSun.value.set(sunUV.x, sunUV.y);
    }
    this.motionBlur.uniforms.uStrength.value = Math.min(0.032, speedNorm * 0.03 + shakeJitter * 0.0008);
    this.motionBlur.uniforms.uJitter.value = this.time * 13.0;
    this.grade.uniforms.uFlash.value = flash;
    this.grade.uniforms.uTime.value = this.time;
    this.composer.render(dt);
  }
}
