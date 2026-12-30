/**
 * world.js — two environments sharing one renderer.
 *
 *  RUN   : dusk highway. Procedural Sky shader -> PMREM environment, asphalt
 *          with baked lane markings, terrain, guard rails, light poles with
 *          volumetric shafts, scrolling scenery, distant ridge.
 *  GARAGE: dark showroom. Procedural studio HDRI (softbox strips baked into an
 *          equirect canvas -> PMREM), planar-reflection floor (THREE.Reflector),
 *          strip lights, volumetric cones, turntable.
 */
import * as THREE from 'three';
import { Sky } from 'three/addons/objects/Sky.js';
import { Reflector } from 'three/addons/objects/Reflector.js';
import { RectAreaLightUniformsLib } from 'three/addons/lights/RectAreaLightUniformsLib.js';
import { asphaltMaps, concreteMaps, terrainMaps, radialTexture, Simplex } from './noise.js';

const simplex = new Simplex(4);

/* Road geometry constants shared with game.js */
export const ROAD = { width: 12.6, lanes: [-4.2, 0, 4.2], rail: 6.45, limit: 5.35 };

export class World {
  constructor(renderer, scene) {
    this.renderer = renderer;
    this.scene = scene;
    this.mode = 'run';
    this.speedScroll = 0;
    this.propFields = [];
    this.time = 0;
    this.pmrem = new THREE.PMREMGenerator(renderer);
    this.glowTex = radialTexture(128, 2.4);

    this.runGroup = new THREE.Group();
    this.garageGroup = new THREE.Group();
    this.garageGroup.visible = false;
    scene.add(this.runGroup, this.garageGroup);

    this.buildRun();
    this.buildGarage();
    this.setMode('run');
  }

  /* ------------------------------------------------------- procedural HDRI */
  buildSky(group, { elevation = 6, azimuth = -12, turbidity = 8, rayleigh = 2.4, mie = 0.006, mieG = 0.84 }) {
    const sky = new Sky();
    sky.scale.setScalar(20000);
    const u = sky.material.uniforms;
    u.turbidity.value = turbidity;
    u.rayleigh.value = rayleigh;
    u.mieCoefficient.value = mie;
    u.mieDirectionalG.value = mieG;

    const phi = THREE.MathUtils.degToRad(90 - elevation);
    const theta = THREE.MathUtils.degToRad(azimuth);
    const sunDir = new THREE.Vector3().setFromSphericalCoords(1, phi, theta);
    u.sunPosition.value.copy(sunDir);
    group.add(sky);

    const envScene = new THREE.Scene();
    const skyClone = new Sky();
    skyClone.scale.setScalar(10000);
    const cu = skyClone.material.uniforms;
    cu.turbidity.value = turbidity;
    cu.rayleigh.value = rayleigh;
    cu.mieCoefficient.value = mie;
    cu.mieDirectionalG.value = mieG;
    cu.sunPosition.value.copy(sunDir);
    envScene.add(skyClone);

    const bounce = new THREE.Mesh(
      new THREE.SphereGeometry(9000, 16, 8, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: new THREE.Color('#2a2119'), side: THREE.BackSide })
    );
    envScene.add(bounce);

    const env = this.pmrem.fromScene(envScene, 0.02, 1, 30000).texture;
    skyClone.geometry.dispose();
    bounce.geometry.dispose();
    return { sky, sunDir, env };
  }

  /**
   * Studio HDRI painted into an equirect canvas: dark room, one big softbox
   * overhead, two vertical strip lights and a warm floor bounce. These are the
   * shapes you actually see reflected along the car's shoulder line.
   */
  buildStudioEnv() {
    const w = 1024, h = 512;
    const cv = document.createElement('canvas');
    cv.width = w; cv.height = h;
    const ctx = cv.getContext('2d');

    const bg = ctx.createLinearGradient(0, 0, 0, h);
    bg.addColorStop(0, '#101823');
    bg.addColorStop(0.45, '#1e2836');
    bg.addColorStop(0.56, '#0a0e15');
    bg.addColorStop(1, '#05070a');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);

    const blob = (x, y, rx, ry, color, alpha) => {
      ctx.save();
      ctx.translate(x, y);
      ctx.scale(rx / ry, 1);
      const g = ctx.createRadialGradient(0, 0, 0, 0, 0, ry);
      g.addColorStop(0, color);
      g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.globalAlpha = alpha;
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(0, 0, ry, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
    };

    // overhead softbox
    blob(w * 0.5, h * 0.16, w * 0.40, h * 0.20, '#dceaf7', 0.85);
    // vertical strip lights (the long highlights on the flanks)
    for (const x of [0.16, 0.5, 0.84]) {
      const g = ctx.createLinearGradient(0, h * 0.1, 0, h * 0.5);
      g.addColorStop(0, 'rgba(255,255,255,0)');
      g.addColorStop(0.35, 'rgba(225,240,255,0.75)');
      g.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = g;
      ctx.fillRect(w * x - 18, h * 0.08, 36, h * 0.44);
    }
    // warm low bounce
    blob(w * 0.5, h * 0.66, w * 0.8, h * 0.16, '#ff9d5c', 0.30);
    blob(w * 0.2, h * 0.6, w * 0.3, h * 0.12, '#4f8cff', 0.28);
    blob(w * 0.8, h * 0.6, w * 0.3, h * 0.12, '#ff5ea8', 0.24);

    const tex = new THREE.CanvasTexture(cv);
    tex.mapping = THREE.EquirectangularReflectionMapping;
    tex.colorSpace = THREE.SRGBColorSpace;
    const env = this.pmrem.fromEquirectangular(tex).texture;
    tex.dispose();
    return env;
  }

  /* ------------------------------------------------------------------ run */
  buildRun() {
    const g = this.runGroup;
    const skyData = this.buildSky(g, { elevation: 7.5, azimuth: -9, turbidity: 9.5, rayleigh: 2.9, mie: 0.007, mieG: 0.84 });
    this.runEnv = skyData.env;
    this.runSunDir = skyData.sunDir;

    this.runFog = new THREE.FogExp2(new THREE.Color('#1e2a3a'), 0.0026);
    this.scene.fog = this.runFog;

    /* ---- sun ---- */
    const sun = new THREE.DirectionalLight(new THREE.Color('#ffc08c'), 3.6);
    sun.position.copy(skyData.sunDir).multiplyScalar(70);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.camera.near = 1;
    sun.shadow.camera.far = 200;
    const d = 20;
    Object.assign(sun.shadow.camera, { left: -d, right: d, top: d, bottom: -d });
    sun.shadow.bias = -0.0005;
    sun.shadow.normalBias = 0.035;
    sun.shadow.radius = 5;
    g.add(sun, sun.target);
    this.sun = sun;

    g.add(new THREE.HemisphereLight(new THREE.Color('#8fb0ff'), new THREE.Color('#2c2318'), 1.35));

    const rim = new THREE.DirectionalLight(new THREE.Color('#8ab4ff'), 2.1);
    rim.position.set(-16, 10, 26);
    g.add(rim);

    const bounce = new THREE.DirectionalLight(new THREE.Color('#ff8a4c'), 0.8);
    bounce.position.set(0, -6, -20);
    g.add(bounce);

    /* ---- road ---- */
    const asphalt = asphaltMaps(512);
    this.asphalt = asphalt;
    const roadMat = new THREE.MeshStandardMaterial({
      map: asphalt.map,
      normalMap: asphalt.normalMap,
      roughnessMap: asphalt.roughnessMap,
      aoMap: asphalt.aoMap,
      metalness: 0.06,
      roughness: 1.0,
      envMapIntensity: 1.0,
      normalScale: new THREE.Vector2(0.65, 0.65),
    });
    const road = new THREE.Mesh(new THREE.PlaneGeometry(ROAD.width, 900), roadMat);
    road.rotation.x = -Math.PI / 2;
    road.position.set(0, 0, -400);
    road.receiveShadow = true;
    road.geometry.setAttribute('uv2', road.geometry.attributes.uv);
    g.add(road);
    this.road = road;

    /* ---- verges ---- */
    const terrain = terrainMaps(256);
    const vergeMat = new THREE.MeshStandardMaterial({
      map: terrain.map, normalMap: terrain.normalMap,
      metalness: 0.0, roughness: 0.98, envMapIntensity: 0.22,
    });
    for (const sx of [-1, 1]) {
      const verge = new THREE.Mesh(new THREE.PlaneGeometry(140, 900), vergeMat);
      verge.rotation.x = -Math.PI / 2;
      verge.position.set(sx * (ROAD.rail + 70), -0.02, -400);
      verge.receiveShadow = true;
      g.add(verge);
    }

    /* ---- guard rails ---- */
    const railMat = new THREE.MeshStandardMaterial({ color: '#7e8894', metalness: 1, roughness: 0.42, envMapIntensity: 1.4 });
    for (const sx of [-1, 1]) {
      for (const [y, h] of [[0.66, 0.15], [0.36, 0.09]]) {
        const rail = new THREE.Mesh(new THREE.BoxGeometry(0.07, h, 900), railMat);
        rail.position.set(sx * ROAD.rail, y, -400);
        rail.receiveShadow = true;
        g.add(rail);
      }
    }

    this.buildProps();
    this.buildRidge();
  }

  buildProps() {
    const g = this.runGroup;

    const poleMat = new THREE.MeshStandardMaterial({ color: '#232936', metalness: 0.9, roughness: 0.5 });
    const lampMat = new THREE.MeshStandardMaterial({
      color: '#fff3d6', emissive: new THREE.Color('#ffd9a2'), emissiveIntensity: 4.0, roughness: 0.4,
    });

    // light shafts: soft additive cones with an edge/distance falloff shader
    const shaftMat = new THREE.ShaderMaterial({
      uniforms: { uColor: { value: new THREE.Color('#ffcf94') }, uStrength: { value: 0.085 } },
      vertexShader: /* glsl */`
        varying vec2 vUv; varying vec3 vN; varying vec3 vV;
        void main() {
          vUv = uv;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          vN = normalize(normalMatrix * normal);
          vV = normalize(-mv.xyz);
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: /* glsl */`
        uniform vec3 uColor; uniform float uStrength;
        varying vec2 vUv; varying vec3 vN; varying vec3 vV;
        void main() {
          float edge = pow(1.0 - abs(dot(normalize(vN), normalize(vV))), 1.6);
          float fade = pow(clamp(vUv.y, 0.0, 1.0), 2.2);
          float a = uStrength * edge * fade;
          gl_FragColor = vec4(uColor, a);
        }`,
      transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
    });

    const poleField = { items: [], spacing: 40, length: 0 };
    for (let i = 0; i < 12; i++) {
      for (const sx of [-1, 1]) {
        const pole = new THREE.Group();
        const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.12, 7.4, 8), poleMat);
        mast.position.y = 3.7; mast.castShadow = true;
        pole.add(mast);
        const arm = new THREE.Mesh(new THREE.BoxGeometry(2.0, 0.09, 0.09), poleMat);
        arm.position.set(-sx * 1.0, 7.3, 0);
        pole.add(arm);
        const lamp = new THREE.Mesh(new THREE.BoxGeometry(0.75, 0.12, 0.32), lampMat);
        lamp.position.set(-sx * 1.9, 7.22, 0);
        pole.add(lamp);

        const shaft = new THREE.Mesh(new THREE.ConeGeometry(2.9, 7.4, 18, 1, true), shaftMat);
        shaft.position.set(-sx * 1.9, 3.5, 0);
        pole.add(shaft);

        pole.position.set(sx * (ROAD.rail + 1.1), 0, -i * 40);
        g.add(pole);
        poleField.items.push(pole);
      }
    }
    poleField.length = 12 * 40;
    this.propFields.push(poleField);

    // trees
    const treeMat = new THREE.MeshStandardMaterial({ color: '#16211c', roughness: 0.95, metalness: 0 });
    const treeField = { items: [], spacing: 22, length: 0 };
    for (let i = 0; i < 26; i++) {
      const sx = i % 2 === 0 ? -1 : 1;
      const t = new THREE.Group();
      const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.2, 2.2, 6), treeMat);
      trunk.position.y = 1.1;
      t.add(trunk);
      const crown = new THREE.Mesh(new THREE.ConeGeometry(1.4 + Math.random() * 0.9, 4.2 + Math.random() * 2.6, 7), treeMat);
      crown.position.y = 3.2;
      crown.castShadow = true;
      t.add(crown);
      t.position.set(sx * (ROAD.rail + 9 + Math.random() * 28), 0, -i * 22 - Math.random() * 10);
      t.scale.setScalar(0.55 + Math.random() * 0.45);
      g.add(t);
      treeField.items.push(t);
    }
    treeField.length = 26 * 22;
    this.propFields.push(treeField);

    // city silhouettes far behind the treeline
    const cityMat = new THREE.MeshStandardMaterial({ color: '#0b1220', roughness: 0.9, metalness: 0.1 });
    const cityField = { items: [], spacing: 42, length: 0 };
    for (let i = 0; i < 16; i++) {
      const sx = i % 2 === 0 ? -1 : 1;
      const h = 46 + Math.random() * 70;
      const b = new THREE.Mesh(new THREE.BoxGeometry(14 + Math.random() * 26, h, 14 + Math.random() * 26), cityMat);
      b.position.set(sx * (110 + Math.random() * 220), h / 2, -700 - i * 22 - Math.random() * 30);
      g.add(b);
      cityField.items.push(b);
      const glow = new THREE.Sprite(new THREE.SpriteMaterial({
        map: this.glowTex, color: new THREE.Color('#8fc0ff'), transparent: true,
        opacity: 0.10 + Math.random() * 0.12, blending: THREE.AdditiveBlending, depthWrite: false,
      }));
      glow.scale.setScalar(26 + Math.random() * 30);
      glow.position.copy(b.position).add(new THREE.Vector3(0, -h * 0.15, 0));
      g.add(glow);
      cityField.items.push(glow);
    }
    cityField.length = 16 * 22;
    this.propFields.push(cityField);
  }

  buildRidge() {
    const g = this.runGroup;

    /** Mountain silhouette: a noise-driven polygon standing on the horizon. */
    const range = ({ z, height, base, color, seed, opacity = 1, fog = true }) => {
      const shape = new THREE.Shape();
      shape.moveTo(-1400, base);
      for (let x = -1400; x <= 1400; x += 10) {
        const a = simplex.noise3(x * 0.0016, seed, 1.7);
        const b = simplex.noise3(x * 0.0055, seed, 5.3);
        const c = simplex.noise3(x * 0.016, seed, 9.1);
        const h = (a * 0.6 + b * 0.3 + c * 0.12) * height;
        shape.lineTo(x, base + Math.max(2, h));
      }
      shape.lineTo(1400, base);
      shape.closePath();
      const geo = new THREE.ShapeGeometry(shape);
      const mat = new THREE.MeshBasicMaterial({
        color, transparent: opacity < 1, opacity, fog, depthWrite: false,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(0, 0, z);
      g.add(mesh);
      return mesh;
    };

    // far range (hazier) + near range
    range({ z: -1500, height: 120, base: -20, color: '#243447', opacity: 0.85, seed: 11 });
    range({ z: -1050, height: 74, base: -16, color: '#16202e', opacity: 1, seed: 3 });

    // warm haze sitting on the horizon line
    const haze = new THREE.Mesh(
      new THREE.PlaneGeometry(1800, 130),
      new THREE.MeshBasicMaterial({
        color: new THREE.Color('#ff9d63'), transparent: true, opacity: 0.14,
        blending: THREE.AdditiveBlending, depthWrite: false, fog: false,
      })
    );
    haze.position.set(0, 22, -1000);
    g.add(haze);
  }

  /* --------------------------------------------------------------- garage */
  buildGarage() {
    const g = this.garageGroup;
    this.garageEnv = this.buildStudioEnv();

    /* ---- planar reflection floor ---- */
    this.reflector = new Reflector(new THREE.PlaneGeometry(30, 30), {
      textureWidth: 1024, textureHeight: 1024,
      color: 0x6b7686, clipBias: 0.004,
    });
    this.reflector.rotation.x = -Math.PI / 2;
    g.add(this.reflector);

    const concrete = concreteMaps(512);
    const floorMat = new THREE.MeshStandardMaterial({
      map: concrete.map, normalMap: concrete.normalMap,
      roughnessMap: concrete.roughnessMap, aoMap: concrete.aoMap,
      color: new THREE.Color('#232a36'),
      metalness: 0.14, roughness: 0.72,
      transparent: true, opacity: 0.82,
      envMapIntensity: 1.0,
      normalScale: new THREE.Vector2(0.35, 0.35),
    });
    const floor = new THREE.Mesh(new THREE.CircleGeometry(26, 96), floorMat);
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = 0.004;
    floor.receiveShadow = true;
    floor.geometry.setAttribute('uv2', floor.geometry.attributes.uv);
    g.add(floor);

    /* ---- turntable ---- */
    const ringMat = new THREE.MeshStandardMaterial({
      color: '#080b10', metalness: 0.9, roughness: 0.3,
      emissive: new THREE.Color('#00e5ff'), emissiveIntensity: 0.75,
    });
    const ring = new THREE.Mesh(new THREE.TorusGeometry(5.1, 0.03, 8, 128), ringMat);
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.02;
    g.add(ring);
    const ring2 = new THREE.Mesh(new THREE.TorusGeometry(3.2, 0.01, 6, 96), ringMat.clone());
    ring2.material.emissiveIntensity = 0.2;
    ring2.rotation.x = -Math.PI / 2;
    ring2.position.y = 0.02;
    g.add(ring2);

    /* ---- dark cyclorama with a vertical gradient ---- */
    const cyclo = new THREE.Mesh(
      new THREE.CylinderGeometry(34, 34, 44, 48, 1, true),
      new THREE.ShaderMaterial({
        uniforms: {
          uTop: { value: new THREE.Color('#0a1018') },
          uBottom: { value: new THREE.Color('#020306') },
          uGlow: { value: new THREE.Color('#0c1d2c') },
        },
        vertexShader: /* glsl */`
          varying vec2 vUv; varying vec3 vP;
          void main() { vUv = uv; vP = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
        fragmentShader: /* glsl */`
          uniform vec3 uTop, uBottom, uGlow;
          varying vec2 vUv; varying vec3 vP;
          void main() {
            vec3 c = mix(uBottom, uTop, smoothstep(0.0, 0.75, vUv.y));
            float band = smoothstep(0.42, 0.62, vUv.y) * (1.0 - smoothstep(0.62, 0.9, vUv.y));
            c += uGlow * band * 0.55;
            gl_FragColor = vec4(c, 1.0);
          }`,
        side: THREE.BackSide, depthWrite: false, fog: false,
      })
    );
    cyclo.position.y = 14;
    g.add(cyclo);

    /* ---- strip lights + volumetric cones ---- */
    const stripMat = new THREE.MeshStandardMaterial({
      color: '#ffffff', emissive: new THREE.Color('#dceeff'), emissiveIntensity: 3.2, roughness: 0.4,
    });
    const coneMat = new THREE.ShaderMaterial({
      uniforms: { uColor: { value: new THREE.Color('#a9ccff') }, uStrength: { value: 0.055 } },
      vertexShader: /* glsl */`
        varying vec2 vUv; varying vec3 vN; varying vec3 vV;
        void main() {
          vUv = uv;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          vN = normalize(normalMatrix * normal);
          vV = normalize(-mv.xyz);
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: /* glsl */`
        uniform vec3 uColor; uniform float uStrength;
        varying vec2 vUv; varying vec3 vN; varying vec3 vV;
        void main() {
          float edge = pow(1.0 - abs(dot(normalize(vN), normalize(vV))), 1.4);
          float fade = pow(clamp(vUv.y, 0.0, 1.0), 2.0);
          gl_FragColor = vec4(uColor, uStrength * edge * fade);
        }`,
      transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
    });

    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2 + 0.3;
      const r = 12.5;
      const strip = new THREE.Mesh(new THREE.BoxGeometry(7.5, 0.14, 0.4), stripMat);
      strip.position.set(Math.cos(a) * r, 13.2, Math.sin(a) * r);
      strip.lookAt(0, 13.2, 0);
      g.add(strip);

      const cone = new THREE.Mesh(new THREE.ConeGeometry(3.4, 9.0, 24, 1, true), coneMat);
      cone.position.set(Math.cos(a) * r * 0.8, 7.6, Math.sin(a) * r * 0.8);
      g.add(cone);
    }

    /* ---- garage lights: soft area lights (no hot specular dots) ---- */
    RectAreaLightUniformsLib.init();
    this.garageLights = new THREE.Group();

    const overhead = new THREE.RectAreaLight(new THREE.Color('#e8f2ff'), 13.0, 9.0, 6.5);
    overhead.position.set(0, 9.2, 0.4);
    overhead.lookAt(0, 0.7, 0);
    this.garageLights.add(overhead);

    const sideL = new THREE.RectAreaLight(new THREE.Color('#7fb0ff'), 7.0, 6.0, 3.4);
    sideL.position.set(-9.5, 4.2, -3.0);
    sideL.lookAt(0, 0.8, 0);
    this.garageLights.add(sideL);

    const sideR = new THREE.RectAreaLight(new THREE.Color('#ff85bb'), 5.0, 6.0, 3.4);
    sideR.position.set(9.0, 3.6, -4.0);
    sideR.lookAt(0, 0.8, 0);
    this.garageLights.add(sideR);

    const rimBack = new THREE.RectAreaLight(new THREE.Color('#bfe4ff'), 8.0, 5.0, 2.2);
    rimBack.position.set(0, 3.0, 10.0);
    rimBack.lookAt(0, 0.9, 0);
    this.garageLights.add(rimBack);

    // one shadow caster for a soft grounded shadow
    const key = new THREE.SpotLight(new THREE.Color('#f0f7ff'), 900, 44, 0.95, 0.9, 2.0);
    key.position.set(4.5, 12, 7);
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    key.shadow.bias = -0.0006;
    key.shadow.normalBias = 0.03;
    key.shadow.radius = 8;
    key.target.position.set(0, 0.6, 0);
    this.garageLights.add(key, key.target);

    this.garageLights.add(new THREE.HemisphereLight(new THREE.Color('#8fb6ff'), new THREE.Color('#0a0d12'), 0.55));
    g.add(this.garageLights);
  }

  /* ------------------------------------------------------------- lifecycle */
  setMode(mode) {
    this.mode = mode;
    const run = mode === 'run';
    this.runGroup.visible = run;
    this.garageGroup.visible = !run;
    this.scene.fog = run ? this.runFog : null;
    this.scene.environment = run ? this.runEnv : this.garageEnv;
    this.scene.background = null;
  }

  update(dt, { speed = 0 } = {}) {
    this.time += dt;
    if (this.mode !== 'run') return;

    this.speedScroll += speed * dt;
    const scroll = this.speedScroll;

    const tile = 900 / 90;
    for (const map of [this.asphalt.map, this.asphalt.normalMap, this.asphalt.roughnessMap, this.asphalt.aoMap]) {
      map.offset.y = -(scroll / tile) % 1;
    }

    for (const field of this.propFields) {
      for (const item of field.items) {
        item.position.z += speed * dt;
        if (item.position.z > 40) item.position.z -= field.length;
      }
    }

    if (this.sun) {
      this.sun.position.set(8, 20, 14);
      this.sun.target.position.set(0, 0, 0);
      this.sun.target.updateMatrixWorld();
    }
  }

  /** Sun direction projected to screen space, for the god-ray pass. */
  sunScreen(camera) {
    const dir = this.mode === 'run'
      ? this.runSunDir.clone()
      : new THREE.Vector3(-0.5, 0.7, -0.6).normalize();
    const p = dir.multiplyScalar(900).add(camera.position);
    const v = p.project(camera);
    const onScreen = v.z < 1 && Math.abs(v.x) < 1.6 && Math.abs(v.y) < 1.6;
    return { x: (v.x + 1) / 2, y: (v.y + 1) / 2, visible: onScreen, dir };
  }
}
