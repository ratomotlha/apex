/**
 * vision.js — MediaPipe HandLandmarker (Tasks Vision, WASM) hand tracking.
 *
 * Runs entirely in the browser off the webcam. Nothing is uploaded, which is
 * what lets this ship on GitHub Pages with zero backend.
 *
 * Outputs:
 *   steer  : palm X in frame -> -1..1  (mirrored so it feels like a wheel)
 *   boost  : open palm (>=4 fingers extended)
 *   brake  : closed fist (<=1 finger extended)
 *   status : init | ready | tracking | lost | error  (drives the UI overlay)
 */
import { FilesetResolver, HandLandmarker } from '../vendor/mediapipe/vision_bundle.mjs';

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, (a.z || 0) - (b.z || 0));

const CONNECTIONS = [
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16],
  [13, 17], [17, 18], [18, 19], [19, 20],
  [0, 17],
];

export class HandTracker {
  constructor({ video, overlay, modelPath = './assets/hand_landmarker.task', wasmPath = './vendor/mediapipe/wasm', onState = () => {} }) {
    this.video = video;
    this.overlay = overlay;
    this.modelPath = modelPath;
    this.wasmPath = wasmPath;
    this.onState = onState;

    this.landmarker = null;
    this.stream = null;
    this.running = false;
    this.lastVideoTime = -1;
    this.lastDetect = 0;
    this.detected = false;
    this.lastSeen = 0;
    this.smoothSteer = 0;
    this.prevPalmX = 0.5;
    this.status = 'init';
    this.message = '';
    this.fps = 0;
    this._fpsAcc = 0; this._fpsCount = 0;
    this.result = null;
    this.gesture = '—';
    this.confidence = 0;
    this.steer = 0;
    this.brake = false;
    this.boost = false;
    this.delegate = 'GPU';
    this._raf = 0;
  }

  _setStatus(status, message = '') {
    if (this.status === status && this.message === message) return;
    this.status = status;
    this.message = message;
    this.onState({ status, message, confidence: this.confidence, gesture: this.gesture, fps: this.fps });
  }

  /* ------------------------------------------------------------------ init */
  async init() {
    this._setStatus('init', 'Loading hand model…');
    const vision = await FilesetResolver.forVisionTasks(this.wasmPath);

    const make = (delegate) => HandLandmarker.createFromOptions(vision, {
      baseOptions: { modelAssetPath: this.modelPath, delegate },
      runningMode: 'VIDEO',
      numHands: 1,
      minHandDetectionConfidence: 0.55,
      minHandPresenceConfidence: 0.5,
      minTrackingConfidence: 0.5,
    });

    try {
      this.landmarker = await make('GPU');
      this.delegate = 'GPU';
    } catch (e) {
      // GPU delegate is unsupported on some older mobile GPUs -> CPU fallback
      this.landmarker = await make('CPU');
      this.delegate = 'CPU';
    }
    this._setStatus('ready', `Model ready (${this.delegate})`);
    return this;
  }

  /* ---------------------------------------------------------------- camera */
  /** Turn a getUserMedia failure into something a human can act on. */
  cameraErrorMessage(err) {
    const embedded = (() => { try { return window.self !== window.top; } catch { return true; } })();
    const name = err?.name || '';
    if (!window.isSecureContext) return 'Camera needs HTTPS or localhost';
    if (name === 'NotAllowedError' || name === 'SecurityError' || name === 'PermissionDeniedError') {
      return embedded
        ? 'Camera blocked in this embedded pane — open the game in its own tab'
        : 'Camera permission denied — allow it in the address bar, then retry';
    }
    if (name === 'NotFoundError' || name === 'DevicesNotFoundError') return 'No camera found — keyboard/pointer still drive';
    if (name === 'NotReadableError' || name === 'TrackStartError') return 'Camera is busy in another app — close it and retry';
    if (name === 'OverconstrainedError') return 'Camera rejected the requested resolution';
    return `Camera error: ${err?.message || name || 'unknown'}`;
  }

  async startCamera() {
    if (!window.isSecureContext) {
      this._setStatus('error', 'Camera needs HTTPS or localhost');
      throw new Error('insecure-context');
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      this._setStatus('error', 'Camera API unavailable in this browser');
      throw new Error('no-media-api');
    }
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 640 }, height: { ideal: 480 }, facingMode: 'user', frameRate: { ideal: 30 } },
        audio: false,
      });
      this.cameraError = null;
    } catch (err) {
      this.cameraError = err?.name || 'Error';
      this._setStatus('error', this.cameraErrorMessage(err));
      throw err;
    }
    this.video.srcObject = this.stream;
    await this.video.play().catch(() => {});
    await new Promise((resolve) => {
      if (this.video.readyState >= 2 && this.video.videoWidth) resolve();
      else this.video.onloadeddata = () => resolve();
    });
    this._setStatus('ready', 'Camera live');
    this.startedAt = performance.now();
  }

  async start() {
    // camera first: the preview appears immediately, so a failure is obvious
    if (!this.stream) await this.startCamera();

    if (!this.landmarker) {
      try {
        await this.init();
      } catch (e) {
        this._setStatus('error', 'Hand model failed to load — check assets/hand_landmarker.task');
        throw e;
      }
    }
    this.running = true;
    this._loop();
  }

  stop() {
    this.running = false;
    cancelAnimationFrame(this._raf);
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    this.landmarker?.close?.();
    this.landmarker = null;
    this._setStatus('off', 'Hand control off');
  }

  /* ------------------------------------------------------------- main loop */
  _loop = () => {
    if (!this.running) return;
    this._raf = requestAnimationFrame(this._loop);

    const now = performance.now();
    const v = this.video;
    if (!v.videoWidth) return;

    // Only run the model on new frames, capped at ~45 fps.
    if (v.currentTime !== this.lastVideoTime && now - this.lastDetect > 16) {
      this.lastVideoTime = v.currentTime;
      this.lastDetect = now;
      let res = null;
      try {
        res = this.landmarker.detectForVideo(v, now);
      } catch (e) {
        this._setStatus('error', 'Tracker error — keyboard fallback active.');
      }
      if (res) this.result = res;

      const hands = this.result?.landmarks;
      if (hands && hands.length > 0) {
        const lm = hands[0];
        const score = this.result.handednesses?.[0]?.[0]?.score ?? 0.85;
        this._processHand(lm, score, now);
      } else if (this.status === 'ready' && now - (this.startedAt || now) > 4200) {
        this._setStatus('lost', 'No hand in view');
      } else if (now - this.lastSeen > 190) {
        this.detected = false;
        this.confidence *= 0.9;
        if (this.status === 'tracking') this._setStatus('lost', 'Hand lost');
        // decay the steer so a dropped hand doesn't keep the car turning
        this.smoothSteer *= 0.86;
        this.steer = this.smoothSteer;
        this.brake = false;
        this.boost = false;
        this.gesture = '—';
      }

      // fps readout: frames counted inside a 1s window
      this._fpsCount++;
      if (!this._fpsWindow) this._fpsWindow = now;
      if (now - this._fpsWindow >= 1000) {
        this.fps = Math.round((this._fpsCount * 1000) / (now - this._fpsWindow));
        this._fpsCount = 0; this._fpsWindow = now;
      }
    }

    this._drawOverlay();
  };

  _processHand(lm, score, now) {
    const palm = {
      x: (lm[0].x + lm[5].x + lm[17].x) / 3,
      y: (lm[0].y + lm[5].y + lm[17].y) / 3,
    };
    this.prevPalmX = palm.x;
    this.lastSeen = now;
    this.detected = true;

    // mirrored steering: hand to the right of frame -> steer right
    const raw = clamp((palm.x - 0.5) * 2, -1, 1);
    // slight response curve, more sensitivity in the inner half of the frame
    const curved = -Math.sign(raw) * Math.pow(Math.abs(raw), 1.25);
    // ignore the outer 5% of the frame (hand partially out of shot)
    const gate = 1 - Math.min(0.25, Math.abs(Math.abs(raw) - 1) * 2.0);
    this.smoothSteer += (curved * gate - this.smoothSteer) * 0.34;
    this.steer = this.smoothSteer;

    // finger extension count
    const wrist = lm[0];
    const fingers = [[8, 6], [12, 10], [16, 14], [20, 18]];
    let extended = 0;
    for (const [tip, pip] of fingers) {
      if (dist(lm[tip], wrist) > dist(lm[pip], wrist) * 1.16) extended++;
    }
    const thumbOut = dist(lm[4], lm[17]) > dist(lm[2], lm[17]) * 1.35;

    this.gesture = extended >= 4 ? 'OPEN · BOOST' : extended <= 1 ? 'FIST · BRAKE' : `${extended} fingers`;
    this.boost = extended >= 4 && thumbOut;
    this.brake = extended <= 1;

    // confidence: model score blended with how stable the palm position is
    const jitter = Math.abs(palm.x - this.prevPalmX);
    this.confidence = clamp(score * (1 - Math.min(0.4, jitter * 8)) * (this.fps > 12 ? 1 : 0.75), 0, 1);

    if (this.status !== 'tracking') this._setStatus('tracking', 'Hand locked');
  }

  /* ---------------------------------------------------------------- overlay */
  _drawOverlay() {
    const cv = this.overlay;
    if (!cv) return;
    const ctx = cv.getContext('2d');
    const v = this.video;
    const w = cv.width, h = cv.height;
    ctx.clearRect(0, 0, w, h);

    const active = this.detected;
    const dim = active ? 1 : 0.35;

    // frame brackets
    ctx.strokeStyle = active ? 'rgba(60,255,214,0.9)' : 'rgba(255,176,32,0.85)';
    ctx.lineWidth = 2;
    const c = 14;
    for (const [cx, cy, dx, dy] of [[0, 0, 1, 1], [w, 0, -1, 1], [0, h, 1, -1], [w, h, -1, -1]]) {
      ctx.beginPath();
      ctx.moveTo(cx + dx * c, cy); ctx.lineTo(cx, cy); ctx.lineTo(cx, cy + dy * c);
      ctx.stroke();
    }

    const lm = this.result?.landmarks?.[0];
    if (lm && active) {
      const px = (p) => (1 - p.x) * w; // mirror to match the selfie preview
      const py = (p) => p.y * h;

      // palm glow
      const palm = lm[0];
      const grad = ctx.createRadialGradient(px(palm), py(palm), 2, px(palm), py(palm), 46);
      grad.addColorStop(0, 'rgba(0,229,255,0.30)');
      grad.addColorStop(1, 'rgba(0,229,255,0)');
      ctx.fillStyle = grad;
      ctx.beginPath(); ctx.arc(px(palm), py(palm), 46, 0, Math.PI * 2); ctx.fill();

      ctx.strokeStyle = 'rgba(120,255,230,0.85)';
      ctx.lineWidth = 2;
      for (const [a, b] of CONNECTIONS) {
        ctx.beginPath();
        ctx.moveTo(px(lm[a]), py(lm[a]));
        ctx.lineTo(px(lm[b]), py(lm[b]));
        ctx.stroke();
      }
      for (let i = 0; i < lm.length; i++) {
        const tip = [4, 8, 12, 16, 20].includes(i);
        ctx.fillStyle = tip ? 'rgba(255,255,255,0.95)' : 'rgba(0,229,255,0.75)';
        ctx.beginPath();
        ctx.arc(px(lm[i]), py(lm[i]), tip ? 3.6 : 2.2, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // steering indicator strip
    const bw = w - 28, bh = 8, by = h - 20;
    ctx.globalAlpha = dim;
    ctx.fillStyle = 'rgba(255,255,255,0.15)';
    ctx.fillRect(14, by, bw, bh);
    const cx = 14 + bw / 2;
    const pos = cx + (this.steer || 0) * (bw / 2);
    ctx.fillStyle = active ? 'rgba(0,229,255,0.95)' : 'rgba(255,176,32,0.9)';
    ctx.fillRect(Math.min(cx, pos), by, Math.abs(pos - cx) + 2, bh);
    ctx.fillRect(pos - 2, by - 3, 4, bh + 6);
    ctx.globalAlpha = 1;
  }
}
