/**
 * input.js — the controller bridge.
 *
 * One normalised control state, many sources. Every source writes "raw"
 * intent; the bridge picks the highest-priority live source, smooths it, and
 * exposes { steer, brake, boost } to the game.
 *
 *   priority: hand (MediaPipe) > websocket > keyboard > pointer/scroll
 *
 * The WebSocket transport is here so a phone / second window can act as a
 * remote controller (send {"steer":0.4,"brake":false,"boost":true}). GitHub
 * Pages is static, so the socket is optional: if nothing is listening the
 * bridge silently stays on the local sources.
 */

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

export class Controller {
  constructor() {
    this.raw = { steer: 0, brake: false, boost: false };
    this.hand = { steer: 0, brake: false, boost: false, detected: false, confidence: 0, at: 0 };
    this.keys = { left: false, right: false, brake: false, boost: false };
    this.pointer = { active: false, steer: 0, at: 0 };
    this.ws = { connected: false, steer: 0, brake: false, boost: false, at: 0, socket: null };

    this.state = { steer: 0, brake: false, boost: false, source: 'idle', confidence: 0 };
    this.sensitivity = 1.0;
    this.deadzone = 0.045;
    this.listeners = new Set();
    this.enabled = true;
    this.lastSteerVelocity = 0;

    this._bindKeyboard();
    this._bindPointer();
    this._bindExternalAPI();
  }

  onSourceChange(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  _emit() { for (const fn of this.listeners) fn(this.state); }

  /* ----------------------------------------------------------- hand input */
  setHand({ steer = 0, brake = false, boost = false, detected = false, confidence = 0, now = performance.now() }) {
    this.hand.steer = clamp(steer, -1, 1);
    this.hand.brake = !!brake;
    this.hand.boost = !!boost;
    this.hand.confidence = confidence;
    if (detected) { this.hand.detected = true; this.hand.at = now; }
    else if (now - this.hand.at > 260) this.hand.detected = false;
  }

  /* ------------------------------------------------------------- keyboard */
  _bindKeyboard() {
    const map = { ArrowLeft: 'left', KeyA: 'left', ArrowRight: 'right', KeyD: 'right', ArrowDown: 'brake', KeyS: 'brake', ArrowUp: 'boost', KeyW: 'boost', Space: 'boost' };
    const setKey = (e, down) => {
      const k = map[e.code];
      if (!k) return false;
      this.keys[k] = down;
      this.keys.at = performance.now();
      return true;
    };
    window.addEventListener('keydown', (e) => {
      if (setKey(e, true)) e.preventDefault();
    });
    window.addEventListener('keyup', (e) => {
      if (setKey(e, false)) e.preventDefault();
    });
    window.addEventListener('blur', () => {
      this.keys.left = this.keys.right = this.keys.brake = this.keys.boost = false;
    });
  }

  /* ------------------------------------------- pointer / touch / DOM scroll */
  _bindPointer() {
    const setFromX = (clientX, el) => {
      const r = el.getBoundingClientRect();
      const t = ((clientX - r.left) / r.width) * 2 - 1;
      this.pointer.steer = clamp(t * 1.35, -1, 1);
      this.pointer.active = Math.abs(this.pointer.steer) > 0.03;
      this.pointer.at = performance.now();
    };

    const target = () => document.getElementById('scene') || document.body;

    window.addEventListener('pointermove', (e) => {
      if (e.pointerType === 'mouse' && !e.buttons && !this.mouseSteering) return;
      setFromX(e.clientX, target());
    }, { passive: true });

    window.addEventListener('pointerdown', (e) => {
      if (e.target.closest && e.target.closest('button, input, select, label, .panel, .ui-block')) return;
      this.mouseSteering = true;
      setFromX(e.clientX, target());
    });

    window.addEventListener('pointerup', () => { this.mouseSteering = false; });

    // wheel / scroll gestures nudge the car (the "scroll controller" adapter)
    window.addEventListener('wheel', (e) => {
      if (e.target.closest && e.target.closest('.panel')) return;
      this.pointer.steer = clamp(this.pointer.steer + e.deltaX * 0.0025, -1, 1);
      this.pointer.active = Math.abs(this.pointer.steer) > 0.03;
      this.pointer.at = performance.now();
    }, { passive: true });
  }

  /* ---------------------------------------------------------- websocket rc */
  connectWebSocket(url) {
    try {
      this.ws.socket?.close();
      const sock = new WebSocket(url);
      sock.onopen = () => { this.ws.connected = true; this._emit(); };
      sock.onclose = () => { this.ws.connected = false; this.ws.steer = 0; this.ws.brake = this.ws.boost = false; };
      sock.onerror = () => { this.ws.connected = false; };
      sock.onmessage = (ev) => {
        try {
          const m = JSON.parse(ev.data);
          if (typeof m.steer === 'number') this.ws.steer = clamp(m.steer, -1, 1);
          if (typeof m.brake === 'boolean') this.ws.brake = m.brake;
          if (typeof m.boost === 'boolean') this.ws.boost = m.boost;
          this.ws.at = performance.now();
        } catch { /* ignore malformed frames */ }
      };
      this.ws.socket = sock;
      return true;
    } catch {
      return false;
    }
  }

  /** Public API so a React (or vanilla) UI can drive the car programmatically. */
  _bindExternalAPI() {
    window.CarController = {
      setHand: (p) => this.setHand(p),
      setSteer: (v) => { this.ws.steer = clamp(v, -1, 1); this.ws.at = performance.now(); },
      setBrake: (v) => { this.ws.brake = !!v; this.ws.at = performance.now(); },
      setBoost: (v) => { this.ws.boost = !!v; this.ws.at = performance.now(); },
      connectWebSocket: (url) => this.connectWebSocket(url),
      state: () => ({ ...this.state }),
    };
  }

  /* ------------------------------------------------------------ per-frame */
  update(dt) {
    if (!this.enabled) return this.state;
    const now = performance.now();

    // pick a source
    let source = 'idle';
    let targetSteer = 0;
    let brake = false;
    let boost = false;
    let confidence = 0;

    if (this.hand.detected) {
      source = 'hand';
      targetSteer = this.hand.steer * this.sensitivity;
      brake = this.hand.brake;
      boost = this.hand.boost;
      confidence = this.hand.confidence;
    } else if (this.ws.connected && now - this.ws.at < 2500) {
      source = 'remote';
      targetSteer = this.ws.steer;
      brake = this.ws.brake;
      boost = this.ws.boost;
    } else if (this.keys.left || this.keys.right || this.keys.brake || this.keys.boost) {
      source = 'keys';
      targetSteer = (this.keys.right ? 1 : 0) - (this.keys.left ? 1 : 0);
      brake = this.keys.brake;
      boost = this.keys.boost;
    } else if (this.pointer.active && now - this.pointer.at < 1400) {
      source = 'pointer';
      targetSteer = this.pointer.steer;
      // pointer mode: hold the left third to brake, the right third to boost
      brake = targetSteer < -0.86;
      boost = targetSteer > 0.86;
    }

    // deadzone + response curve (fine control near centre, fast at the edges)
    let t = Math.abs(targetSteer) < this.deadzone ? 0 : targetSteer;
    const sign = Math.sign(t);
    t = sign * Math.pow(Math.abs(t), 1.15);

    // critically-damped follow so a jittery hand pose never jerks the car
    const rate = source === 'hand' ? 11 : 9;
    const prev = this.state.steer;
    const next = prev + (t - prev) * (1 - Math.exp(-rate * dt));
    this.lastSteerVelocity = (next - prev) / Math.max(0.0001, dt);

    this.state.steer = clamp(next, -1, 1);
    this.state.brake = brake;
    this.state.boost = boost;
    this.state.confidence = confidence;
    if (source !== this.state.source) { this.state.source = source; this._emit(); }
    return this.state;
  }

  /** Reset transient input (used when a run restarts). */
  reset() {
    this.keys.left = this.keys.right = this.keys.brake = this.keys.boost = false;
    this.pointer.active = false; this.pointer.steer = 0; this.ws.steer = 0;
    this.state.steer = 0; this.state.brake = this.state.boost = false;
  }
}
