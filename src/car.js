/**
 * car.js — fully procedural car built from Three.js primitives.
 *
 * No model files: the main volumes are extruded side profiles (body, cabin,
 * widebody haunches), the details are rounded boxes, and the wheels are
 * generated per rim style. Every config change is a live material/geometry
 * edit instead of a texture swap.
 *
 * PBR stack for the paint:
 *   MeshPhysicalMaterial + clearcoat + metal-flake normal map + roughness map
 *   + procedural HDRI/studio env map + sheen & iridescence (pearl finishes)
 *   + an additive scattering shell approximating subsurface transport.
 */
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { FINISHES } from './config.js';
import { flakeNormal, carbonMaps, radialTexture } from './noise.js';

/* Textures are generated once and shared by every car (player + traffic). */
let TEX = null;
function textures() {
  if (!TEX) {
    TEX = { flake: flakeNormal(128), carbon: carbonMaps(256), glow: radialTexture(128, 2.6) };
  }
  return TEX;
}

/** Side-profile extrusion: 2D (z, y) points -> solid body of given width. */
function extrudeProfile(points, width, bevelSize = 0.05, bevelSegments = 3) {
  const shape = new THREE.Shape();
  points.forEach(([z, y], i) => (i === 0 ? shape.moveTo(z, y) : shape.lineTo(z, y)));
  shape.closePath();
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: width, bevelEnabled: true, bevelSize, bevelThickness: bevelSize,
    bevelSegments, curveSegments: 3, steps: 1,
  });
  geo.rotateY(-Math.PI / 2);      // profile X -> world Z, extrusion -> world X
  geo.translate(width / 2, 0, 0); // centre on X
  // weld the split vertices extrude creates so the bevel shades smoothly
  const welded = mergeVertices(geo, 1e-4);
  welded.computeVertexNormals();
  geo.dispose();
  return welded;
}

/** Slight tumblehome: pull the lower body in so the wheels sit proud. */
function taperBottom(geo, pivotY = 0.62, inboard = 0.86) {
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i);
    if (y < pivotY) {
      const t = Math.min(1, Math.max(0, (pivotY - y) / 0.4));
      pos.setX(i, pos.getX(i) * (1 - (1 - inboard) * t));
    }
  }
  pos.needsUpdate = true;
  geo.computeVertexNormals();
  return geo;
}

/* Body silhouette: nose -> hood -> deck -> tail, in (z, y). Front is -Z. */
const BODY_PROFILE = [
  [-2.20, 0.36], [-2.26, 0.54], [-2.18, 0.68], [-1.98, 0.74],
  [-1.32, 0.80], [-0.80, 0.86], [0.20, 0.92], [1.20, 0.96],
  [1.78, 0.98], [2.12, 0.93], [2.24, 0.84], [2.26, 0.58], [2.18, 0.34],
];

const CABIN_PROFILE = [
  [-0.82, 0.86], [-0.26, 1.24], [0.08, 1.33], [0.80, 1.34],
  [1.24, 1.12], [1.54, 0.96], [-0.82, 0.88],
];

/* Widebody haunches, one per axle, so the wheels get real arches. */
const HAUNCH_FRONT = [
  [-2.06, 0.34], [-2.08, 0.52], [-2.02, 0.66], [-1.90, 0.74], [-1.72, 0.79],
  [-1.44, 0.82], [-1.16, 0.82], [-1.02, 0.79], [-0.96, 0.66], [-0.96, 0.34],
];
const HAUNCH_REAR = [
  [1.00, 0.34], [1.00, 0.66], [1.06, 0.84], [1.22, 0.94], [1.46, 1.00],
  [1.76, 1.00], [1.98, 0.94], [2.10, 0.80], [2.12, 0.62], [2.10, 0.34],
];

export function tireRadiusFor(rimSize) {
  return rimSize * 0.0127 + 0.105; // 20" -> ~0.359
}

export function createCar(config, { detail = 'high', envIntensity = 1.4 } = {}) {
  const T = textures();
  const root = new THREE.Group();
  const body = new THREE.Group();   // everything that moves with ride height
  root.add(body);

  /* ------------------------------------------------------------- materials */
  const paint = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(config.paint),
    metalness: 0.45, roughness: 0.16,
    clearcoat: 1, clearcoatRoughness: 0.045,
    envMapIntensity: envIntensity,
    normalMap: T.flake, normalScale: new THREE.Vector2(0.3, 0.3),
  });

  const glass = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color('#070a10'),
    metalness: 0.25, roughness: 0.05, clearcoat: 1, clearcoatRoughness: 0.02,
    transmission: 0.35, thickness: 0.4, ior: 1.5,
    attenuationColor: new THREE.Color('#22313f'), attenuationDistance: 1.0,
    transparent: true, envMapIntensity: envIntensity * 1.5,
  });

  const trim = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(config.accent), metalness: 0.4, roughness: 0.4,
    map: T.carbon.map, normalMap: T.carbon.normalMap, roughnessMap: T.carbon.roughnessMap,
    normalScale: new THREE.Vector2(0.8, 0.8), envMapIntensity: envIntensity * 0.8,
  });

  const rimMat = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(config.rimColor), metalness: 1.0, roughness: 0.16,
    envMapIntensity: envIntensity * 1.5,
  });
  const tireMat = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color('#08090b'), metalness: 0.0, roughness: 0.82,
    envMapIntensity: envIntensity * 0.35,
  });
  const caliperMat = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(config.caliper), metalness: 0.6, roughness: 0.28,
    clearcoat: 0.8, envMapIntensity: envIntensity,
  });
  const discMat = new THREE.MeshStandardMaterial({ color: '#41464e', metalness: 1, roughness: 0.45 });
  const headMat = new THREE.MeshStandardMaterial({
    color: '#e8f7ff', emissive: new THREE.Color('#cfeaff'), emissiveIntensity: 3.0,
    metalness: 0.3, roughness: 0.12,
  });
  const tailMat = new THREE.MeshStandardMaterial({
    color: '#4a0508', emissive: new THREE.Color('#ff2233'), emissiveIntensity: 2.2,
    metalness: 0.1, roughness: 0.3,
  });
  const chromeMat = new THREE.MeshStandardMaterial({ color: '#8d939c', metalness: 1, roughness: 0.2 });

  /* ------------------------------------------------------------ body shell */
  const bodyGeo = taperBottom(extrudeProfile(BODY_PROFILE, 1.86, 0.05, 6), 0.62, 0.87);
  const bodyMesh = new THREE.Mesh(bodyGeo, paint);
  bodyMesh.castShadow = true; bodyMesh.receiveShadow = true;
  body.add(bodyMesh);

  // haunches / widebody fenders
  const hf = new THREE.Mesh(extrudeProfile(HAUNCH_FRONT, 1.99, 0.045, 5), paint);
  const hr = new THREE.Mesh(extrudeProfile(HAUNCH_REAR, 2.0, 0.045, 5), paint);
  hf.castShadow = hr.castShadow = true;
  body.add(hf, hr);

  // greenhouse + painted roof
  const cabin = new THREE.Mesh(extrudeProfile(CABIN_PROFILE, 1.54, 0.075, 5), glass);
  cabin.castShadow = true;
  body.add(cabin);

  const roof = new THREE.Mesh(new RoundedBoxGeometry(1.36, 0.07, 1.02, 3, 0.03), paint);
  roof.position.set(0, 1.345, 0.42);
  roof.castShadow = true;
  body.add(roof);

  // windscreen surround + A-pillars
  const aPillarGeo = new THREE.BoxGeometry(1.46, 0.075, 0.09);
  const aPillar = new THREE.Mesh(aPillarGeo, trim);
  aPillar.position.set(0, 1.14, -0.72); aPillar.rotation.x = -0.72;
  body.add(aPillar);

  /* ---------------------------------------------------------- front details */
  const splitter = new THREE.Mesh(new RoundedBoxGeometry(1.94, 0.05, 0.5, 2, 0.018), trim);
  splitter.position.set(0, 0.24, -2.08);
  splitter.castShadow = true;
  body.add(splitter);

  const grille = new THREE.Mesh(new RoundedBoxGeometry(1.32, 0.26, 0.08, 2, 0.02), trim);
  grille.position.set(0, 0.53, -2.2);
  body.add(grille);
  for (let i = 0; i < 4; i++) {
    const slat = new THREE.Mesh(new THREE.BoxGeometry(1.26, 0.028, 0.05), chromeMat);
    slat.position.set(0, 0.44 + i * 0.06, -2.24);
    body.add(slat);
  }

  for (const sx of [-1, 1]) {
    // headlight pod + glow
    const head = new THREE.Mesh(new RoundedBoxGeometry(0.46, 0.11, 0.14, 3, 0.04), headMat);
    head.position.set(sx * 0.58, 0.70, -2.12);
    head.rotation.y = sx * 0.16;
    body.add(head);

    const headGlow = new THREE.Sprite(new THREE.SpriteMaterial({
      map: T.glow, color: new THREE.Color('#cfeaff'), transparent: true,
      blending: THREE.AdditiveBlending, depthWrite: false, opacity: 0.55,
    }));
    headGlow.scale.set(1.5, 0.7, 1);
    headGlow.position.set(sx * 0.58, 0.70, -2.18);
    body.add(headGlow);

    // canard
    const canard = new THREE.Mesh(new RoundedBoxGeometry(0.34, 0.02, 0.18, 2, 0.008), trim);
    canard.position.set(sx * 0.82, 0.44, -1.98);
    canard.rotation.z = sx * 0.14; canard.rotation.x = -0.2;
    body.add(canard);

    // side skirt
    const skirt = new THREE.Mesh(new RoundedBoxGeometry(0.11, 0.13, 2.05, 2, 0.03), trim);
    skirt.position.set(sx * 0.97, 0.31, 0.05);
    skirt.castShadow = true;
    body.add(skirt);

    // side intake
    const intake = new THREE.Mesh(new RoundedBoxGeometry(0.06, 0.16, 0.44, 2, 0.02), trim);
    intake.position.set(sx * 0.96, 0.66, 0.86);
    intake.rotation.z = sx * 0.12;
    body.add(intake);

    // mirror
    const arm = new THREE.Mesh(new RoundedBoxGeometry(0.18, 0.035, 0.04, 2, 0.01), trim);
    arm.position.set(sx * 0.92, 1.02, -0.62);
    body.add(arm);
    const mirror = new THREE.Mesh(new RoundedBoxGeometry(0.23, 0.085, 0.12, 3, 0.03), paint);
    mirror.position.set(sx * 1.04, 1.04, -0.64);
    mirror.castShadow = true;
    body.add(mirror);

    // exhaust
    const tip = new THREE.Mesh(new THREE.CylinderGeometry(0.072, 0.082, 0.18, 16, 1, true), chromeMat);
    tip.rotation.x = Math.PI / 2;
    tip.position.set(sx * 0.46, 0.34, 2.29);
    body.add(tip);
  }

  /* ----------------------------------------------------------- rear details */
  // dark rear panel + light bar so the strip reads against the paint
  const rearPanel = new THREE.Mesh(new RoundedBoxGeometry(1.62, 0.26, 0.07, 3, 0.03), trim);
  rearPanel.position.set(0, 0.86, 2.2);
  body.add(rearPanel);

  const tail = new THREE.Mesh(new RoundedBoxGeometry(1.5, 0.075, 0.05, 2, 0.022), tailMat);
  tail.position.set(0, 0.87, 2.25);
  body.add(tail);

  // rear valance
  const valance = new THREE.Mesh(new RoundedBoxGeometry(1.72, 0.18, 0.09, 2, 0.03), trim);
  valance.position.set(0, 0.42, 2.24);
  body.add(valance);

  const tailGlow = new THREE.Sprite(new THREE.SpriteMaterial({
    map: T.glow, color: new THREE.Color('#ff2b3d'), transparent: true,
    blending: THREE.AdditiveBlending, depthWrite: false, opacity: 0.5,
  }));
  tailGlow.scale.set(2.6, 0.7, 1);
  tailGlow.position.set(0, 0.88, 2.3);
  body.add(tailGlow);

  const diffuser = new THREE.Mesh(new RoundedBoxGeometry(1.7, 0.1, 0.42, 2, 0.02), trim);
  diffuser.position.set(0, 0.28, 2.1);
  body.add(diffuser);
  for (let i = -2; i <= 2; i++) {
    const fin = new THREE.Mesh(new RoundedBoxGeometry(0.03, 0.16, 0.36, 2, 0.008), trim);
    fin.position.set(i * 0.3, 0.24, 2.06);
    body.add(fin);
  }

  /* ----------------------------------------------------- spoilers (swap) */
  const spoilerGroup = new THREE.Group();
  body.add(spoilerGroup);
  let spoilerKind = null;
  function disposeGroup(g) {
    while (g.children.length) {
      const c = g.children.pop();
      c.traverse?.((o) => { if (o.isMesh) o.geometry?.dispose?.(); });
      c.geometry?.dispose?.();
    }
  }
  function rebuildSpoiler(kind) {
    if (kind === spoilerKind) return;
    spoilerKind = kind;
    disposeGroup(spoilerGroup);
    if (kind === 'none') return;
    if (kind === 'ducktail') {
      const blade = new THREE.Mesh(new RoundedBoxGeometry(1.58, 0.09, 0.32, 3, 0.035), paint);
      blade.position.set(0, 1.02, 2.02); blade.rotation.x = 0.16;
      blade.castShadow = true;
      spoilerGroup.add(blade);
    } else {
      const blade = new THREE.Mesh(new RoundedBoxGeometry(1.80, 0.055, 0.40, 3, 0.02), trim);
      blade.position.set(0, 1.34, 2.06); blade.rotation.x = -0.08;
      blade.castShadow = true;
      spoilerGroup.add(blade);
      for (const sx of [-1, 1]) {
        const stand = new THREE.Mesh(new RoundedBoxGeometry(0.055, 0.34, 0.15, 2, 0.018), trim);
        stand.position.set(sx * 0.62, 1.16, 2.06);
        stand.castShadow = true;
        spoilerGroup.add(stand);
        const plate = new THREE.Mesh(new RoundedBoxGeometry(0.035, 0.2, 0.42, 2, 0.012), trim);
        plate.position.set(sx * 0.9, 1.35, 2.05);
        spoilerGroup.add(plate);
      }
    }
  }

  /* ---------------------------------------------------------------- wheels */
  const wheelGroup = new THREE.Group();
  root.add(wheelGroup);
  let wheels = [];
  const wheelState = { rimStyle: null, rimSize: null };

  function buildRim(rimR) {
    const g = new THREE.Group();
    const barrel = new THREE.Mesh(new THREE.CylinderGeometry(rimR, rimR, 0.28, 26, 1, true), rimMat);
    barrel.rotation.z = Math.PI / 2;
    g.add(barrel);
    const faceX = 0.085;

    if (wheelState.rimStyle === 'spoke5') {
      for (let i = 0; i < 5; i++) {
        const spoke = new THREE.Mesh(new RoundedBoxGeometry(0.06, rimR * 1.66, 0.07, 2, 0.016), rimMat);
        spoke.position.x = faceX;
        spoke.rotation.x = (i / 5) * Math.PI * 2;
        g.add(spoke);
      }
    } else if (wheelState.rimStyle === 'mesh') {
      for (let layer = 0; layer < 2; layer++) {
        for (let i = 0; i < 10; i++) {
          const spoke = new THREE.Mesh(new RoundedBoxGeometry(0.026, rimR * 1.74, 0.028, 2, 0.007), rimMat);
          spoke.position.x = faceX - layer * 0.032;
          spoke.rotation.x = (i / 10) * Math.PI * 2 + layer * 0.31;
          g.add(spoke);
        }
      }
    } else if (wheelState.rimStyle === 'turbofan') {
      const fan = new THREE.Mesh(new THREE.ConeGeometry(rimR * 1.02, 0.11, 22, 1, true), rimMat);
      fan.rotation.z = -Math.PI / 2;
      fan.position.x = faceX - 0.05;
      g.add(fan);
      for (let i = 0; i < 6; i++) {
        const fin = new THREE.Mesh(new RoundedBoxGeometry(0.02, rimR * 1.3, 0.05, 2, 0.006), rimMat);
        fin.position.x = faceX - 0.11;
        fin.rotation.x = (i / 6) * Math.PI * 2;
        g.add(fin);
      }
    } else {
      const dish = new THREE.Mesh(new THREE.CylinderGeometry(rimR * 0.99, rimR * 0.7, 0.15, 26, 1, true), rimMat);
      dish.rotation.z = Math.PI / 2;
      dish.position.x = faceX - 0.02;
      g.add(dish);
    }

    const cap = new THREE.Mesh(new THREE.CylinderGeometry(rimR * 0.24, rimR * 0.22, 0.05, 16), chromeMat);
    cap.rotation.z = Math.PI / 2;
    cap.position.x = faceX + 0.03;
    g.add(cap);

    const lip = new THREE.Mesh(new THREE.TorusGeometry(rimR * 1.0, 0.024, 8, 32), rimMat);
    lip.rotation.y = Math.PI / 2;
    lip.position.x = faceX;
    g.add(lip);

    g.traverse((o) => { if (o.isMesh) o.castShadow = true; });
    return g;
  }

  function buildWheel() {
    const tireR = tireRadiusFor(config.rimSize);
    const rimR = tireR - 0.085;
    const spin = new THREE.Group();

    const tire = new THREE.Mesh(
      new THREE.CylinderGeometry(tireR, tireR, 0.30, detail === 'low' ? 18 : 34, 1, true), tireMat
    );
    tire.rotation.z = Math.PI / 2;
    tire.castShadow = true;
    spin.add(tire);

    for (const sxw of [-1, 1]) {
      const wall = new THREE.Mesh(new THREE.TorusGeometry(tireR - 0.02, 0.032, 6, 26), tireMat);
      wall.rotation.y = Math.PI / 2;
      wall.position.x = sxw * 0.145;
      spin.add(wall);
    }

    spin.add(buildRim(rimR));

    const disc = new THREE.Mesh(new THREE.CylinderGeometry(rimR * 0.76, rimR * 0.76, 0.03, 20), discMat);
    disc.rotation.z = Math.PI / 2;
    disc.position.x = -0.04;
    spin.add(disc);

    const caliper = new THREE.Mesh(new RoundedBoxGeometry(0.06, rimR * 0.6, 0.17, 2, 0.02), caliperMat);
    caliper.position.set(-0.07, rimR * 0.58, 0);
    spin.add(caliper);

    return { spin, tireR };
  }

  function rebuildWheels() {
    for (const w of wheels) {
      wheelGroup.remove(w.pivot);
      w.pivot.traverse((o) => { if (o.isMesh) o.geometry?.dispose?.(); });
    }
    wheels = [];
    const tireR = tireRadiusFor(config.rimSize);
    for (const axle of [{ z: -1.38, front: true }, { z: 1.38, front: false }]) {
      for (const sx of [-1, 1]) {
        const pivot = new THREE.Group();
        pivot.position.set(sx * 0.93, tireR, axle.z);
        pivot.rotation.z = sx * config.camber;
        const { spin } = buildWheel();
        spin.scale.x = sx;                 // face the rim outward
        pivot.add(spin);
        wheelGroup.add(pivot);
        wheels.push({ pivot, spin, front: axle.front, side: sx, tireR });
      }
    }
  }

  /* --------------------------------------------- underglow, shadows, SSS */
  const underglow = new THREE.PointLight(new THREE.Color(config.underglow), 0, 5.5, 2);
  underglow.position.set(0, 0.24, 0);
  root.add(underglow);

  const underGlowPlane = new THREE.Mesh(
    new THREE.PlaneGeometry(3.4, 5.6),
    new THREE.MeshBasicMaterial({
      map: T.glow, color: new THREE.Color(config.underglow), transparent: true,
      blending: THREE.AdditiveBlending, depthWrite: false, opacity: 0,
    })
  );
  underGlowPlane.rotation.x = -Math.PI / 2;
  underGlowPlane.position.y = 0.03;
  root.add(underGlowPlane);

  const contactShadow = new THREE.Mesh(
    new THREE.PlaneGeometry(3.0, 5.6),
    new THREE.MeshBasicMaterial({
      map: T.glow, color: 0x000000, transparent: true, opacity: 0.52, depthWrite: false,
    })
  );
  contactShadow.rotation.x = -Math.PI / 2;
  contactShadow.position.y = 0.02;
  root.add(contactShadow);

  // headlight pools on the road (cheap, sells the dusk lighting)
  const beamMat = new THREE.MeshBasicMaterial({
    map: T.glow, color: new THREE.Color('#bcd9ff'), transparent: true,
    blending: THREE.AdditiveBlending, depthWrite: false, opacity: 0.0,
  });
  const beams = new THREE.Group();
  for (const sx of [-1, 1]) {
    const b = new THREE.Mesh(new THREE.PlaneGeometry(2.2, 9.5), beamMat);
    b.rotation.x = -Math.PI / 2;
    b.rotation.z = sx * 0.06;
    b.position.set(sx * 0.62, 0.035, -5.4);
    beams.add(b);
  }
  root.add(beams);

  // Subsurface approximation: additive fresnel shell bleeding paint colour.
  const sssMat = new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: new THREE.Color(config.paint) },
      uIntensity: { value: 0.0 },
      uPower: { value: 3.0 },
    },
    vertexShader: /* glsl */`
      varying vec3 vN; varying vec3 vV;
      void main() {
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vN = normalize(normalMatrix * normal);
        vV = normalize(-mv.xyz);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */`
      uniform vec3 uColor; uniform float uIntensity; uniform float uPower;
      varying vec3 vN; varying vec3 vV;
      void main() {
        float fres = pow(1.0 - clamp(dot(normalize(vN), normalize(vV)), 0.0, 1.0), uPower);
        gl_FragColor = vec4(uColor * fres * uIntensity, fres * uIntensity);
      }`,
    transparent: true, blending: THREE.AdditiveBlending, depthWrite: false,
  });
  const sssShell = new THREE.Mesh(bodyGeo, sssMat);
  sssShell.scale.setScalar(1.008);
  body.add(sssShell);

  /* ------------------------------------------------------------- behaviour */
  const state = { roll: 0, pitch: 0, brakeGlow: 0, boostGlow: 0 };

  function setConfig(next) {
    Object.assign(config, next);
    const f = FINISHES[config.finish] || FINISHES.gloss;
    paint.color.set(config.paint);
    paint.metalness = f.metalness;
    paint.roughness = f.roughness;
    paint.clearcoat = f.clearcoat;
    paint.clearcoatRoughness = f.clearcoatRoughness;
    paint.sheen = f.sheen;
    paint.sheenColor = new THREE.Color(config.paint).lerp(new THREE.Color('#ffffff'), 0.7);
    paint.sheenRoughness = 0.4;
    if ('iridescence' in paint) {
      paint.iridescence = f.iridescence;
      paint.iridescenceIOR = 1.4;
    }
    paint.normalScale.set(config.flake * 0.85, config.flake * 0.85);
    paint.needsUpdate = true;

    sssMat.uniforms.uColor.value.set(config.paint);
    sssMat.uniforms.uIntensity.value = f.sheen * 0.5 + config.flake * 0.1;

    trim.color.set(config.accent);
    rimMat.color.set(config.rimColor);
    caliperMat.color.set(config.caliper);

    glass.color.set('#070a10');
    glass.roughness = 0.04 + config.tint * 0.05;
    glass.transmission = 0.3 - config.tint * 0.22;
    glass.color.set('#05080d');

    underglow.color.set(config.underglow);
    underglow.intensity = config.underglowOn ? 3.6 : 0;
    underGlowPlane.material.color.set(config.underglow);
    underGlowPlane.material.opacity = config.underglowOn ? 0.42 : 0;

    body.position.y = config.rideHeight;
    contactShadow.position.y = 0.02;

    rebuildSpoiler(config.spoiler);
    if (wheelState.rimStyle !== config.rimStyle || wheelState.rimSize !== config.rimSize) {
      wheelState.rimStyle = config.rimStyle;
      wheelState.rimSize = config.rimSize;
      rebuildWheels();
    } else {
      for (const w of wheels) w.pivot.rotation.z = w.side * config.camber;
    }
  }

  setConfig(config);

  function update(dt, { speed = 0, steer = 0, brake = false, boost = false, lean = 0 } = {}) {
    const targetRoll = THREE.MathUtils.clamp(-steer * 0.05 - lean * 0.025, -0.085, 0.085);
    state.roll += (targetRoll - state.roll) * Math.min(1, dt * 7);
    body.rotation.z = state.roll;

    const accelPitch = -Math.min(0.018, speed * 0.0004) + (brake ? 0.05 : 0) - (boost ? 0.018 : 0);
    state.pitch += (accelPitch - state.pitch) * Math.min(1, dt * 5);
    body.rotation.x = state.pitch;

    for (const w of wheels) {
      w.spin.rotation.x -= (speed * dt) / Math.max(0.12, w.tireR);
      if (w.front) w.pivot.rotation.y = THREE.MathUtils.clamp(-steer, -1, 1) * 0.34;
    }

    state.brakeGlow += ((brake ? 1 : 0) - state.brakeGlow) * Math.min(1, dt * 12);
    tailMat.emissiveIntensity = 1.9 + state.brakeGlow * 5.0;
    tailGlow.material.opacity = 0.4 + state.brakeGlow * 0.5;
    tailGlow.scale.set(2.6 + state.brakeGlow * 0.5, 0.7 + state.brakeGlow * 0.2, 1);

    state.boostGlow += ((boost ? 1 : 0) - state.boostGlow) * Math.min(1, dt * 8);
    headMat.emissiveIntensity = 2.8 + state.boostGlow * 1.8;
    beamMat.opacity = 0.16 + state.boostGlow * 0.1;
  }

  return {
    root, body, wheels, wheelGroup, beams,
    materials: { paint, glass, trim, rimMat, tireMat, caliperMat, headMat, tailMat },
    tailGlow, sssMat,
    setConfig, update,
    setBeams(on) { beams.visible = on; },
  };
}
