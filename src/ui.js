/**
 * ui.js — all DOM wiring. Keeps the renderer/game code free of querySelector
 * soup: main.js constructs the UI with a bag of callbacks and calls the small
 * imperative API at the bottom (setMode / hud / handState / crash / toast).
 */
import { SCHEMA, PRESETS, FINISHES, WHEEL_STYLES, SPOILERS } from './config.js';

const $ = (id) => document.getElementById(id);

export class UI {
  constructor({ onRace, onGarage, onMenu, onConfigChange, onPreset, onRandom, onReset, onToggleHand, onMute, onPause, onRetry, config }) {
    this.cb = { onRace, onGarage, onMenu, onConfigChange, onPreset, onRandom, onReset, onToggleHand, onMute, onPause, onRetry };
    this.config = config;
    this.mode = 'menu';
    this.muted = false;
    this.handOn = false;
    this.buildConfigurator();
    this.buildPresets();
    this.bind();
  }

  /* ------------------------------------------------------------------ build */
  buildPresets() {
    const row = $('preset-row');
    row.innerHTML = '';
    for (const name of Object.keys(PRESETS)) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'preset';
      b.textContent = name;
      b.onclick = () => {
        this.setActivePreset(name);
        this.cb.onPreset?.(name);
      };
      b.dataset.preset = name;
      row.appendChild(b);
    }
  }

  setActivePreset(name) {
    document.querySelectorAll('.preset').forEach((el) => {
      el.classList.toggle('active', el.dataset.preset === name);
    });
  }

  buildConfigurator() {
    const host = $('config-groups');
    host.innerHTML = '';
    this.inputs = new Map();

    for (const group of SCHEMA) {
      const sec = document.createElement('section');
      sec.className = 'cgroup';
      const h = document.createElement('h2');
      h.textContent = group.group;
      sec.appendChild(h);

      for (const item of group.items) {
        const row = document.createElement('div');
        row.className = 'row';
        const label = document.createElement('label');
        label.textContent = item.label;
        label.htmlFor = `cfg-${item.key}`;
        row.appendChild(label);

        let input;
        if (item.type === 'range') {
          const wrap = document.createElement('div');
          wrap.style.flex = '1';
          input = document.createElement('input');
          input.type = 'range';
          input.min = item.min; input.max = item.max; input.step = item.step;
          input.value = this.config[item.key];
          const val = document.createElement('span');
          val.className = 'val';
          val.textContent = item.format ? item.format(Number(this.config[item.key])) : this.config[item.key];
          wrap.appendChild(input);
          row.classList.add('stack');
          row.appendChild(val);
          row.style.flexWrap = 'wrap';
          const holder = document.createElement('div');
          holder.style.cssText = 'display:flex;align-items:center;gap:8px;width:100%;margin-top:2px';
          holder.appendChild(input);
          holder.appendChild(val);
          row.appendChild(holder);
          label.style.width = '100%';
          input.oninput = () => {
            const v = Number(input.value);
            val.textContent = item.format ? item.format(v) : v;
            this.cb.onConfigChange?.(item.key, v);
          };
        } else if (item.type === 'color') {
          input = document.createElement('input');
          input.type = 'color';
          input.value = this.config[item.key];
          row.appendChild(input);
          input.oninput = () => this.cb.onConfigChange?.(item.key, input.value);
        } else if (item.type === 'select') {
          input = document.createElement('select');
          for (const [v, txt] of Object.entries(item.options)) {
            const o = document.createElement('option');
            o.value = v; o.textContent = txt;
            input.appendChild(o);
          }
          input.value = this.config[item.key];
          row.appendChild(input);
          input.onchange = () => this.cb.onConfigChange?.(item.key, input.value);
        } else if (item.type === 'toggle') {
          const sw = document.createElement('label');
          sw.className = 'switch';
          input = document.createElement('input');
          input.type = 'checkbox';
          input.checked = !!this.config[item.key];
          const knob = document.createElement('span');
          sw.appendChild(input); sw.appendChild(knob);
          row.appendChild(sw);
          input.onchange = () => this.cb.onConfigChange?.(item.key, input.checked);
        }
        input.id = `cfg-${item.key}`;
        sec.appendChild(row);
        this.inputs.set(item.key, { el: input, def: item });
      }
      host.appendChild(sec);
    }
  }

  /** Push a config object back into the widgets (preset / random / undo). */
  syncConfig(cfg) {
    this.config = cfg;
    for (const [key, { el, def }] of this.inputs) {
      const v = cfg[key];
      if (def.type === 'toggle') el.checked = !!v;
      else if (def.type === 'range') {
        el.value = v;
        const val = el.parentElement?.querySelector('.val');
        if (val) val.textContent = def.format ? def.format(Number(v)) : v;
      } else el.value = v;
    }
  }

  /* ------------------------------------------------------------------ bind */
  bind() {
    $('btn-race').onclick = () => this.cb.onRace?.();
    $('btn-race-from-garage').onclick = () => this.cb.onRace?.();
    $('btn-retry').onclick = () => this.cb.onRetry?.();
    $('btn-garage').onclick = () => this.cb.onGarage?.();
    $('btn-garage-from-over').onclick = () => this.cb.onGarage?.();
    $('btn-menu-back').onclick = () => this.cb.onMenu?.();
    $('btn-exit').onclick = () => this.cb.onMenu?.();
    $('btn-random').onclick = () => this.cb.onRandom?.();
    $('btn-reset').onclick = () => this.cb.onReset?.();
    $('btn-hand-toggle').onclick = () => this.cb.onToggleHand?.();
    $('btn-hands').onclick = () => this.cb.onToggleHand?.();
    $('btn-hands-menu').onclick = () => this.cb.onToggleHand?.();
    $('btn-help').onclick = () => this.toggleControlsHint();
    $('btn-mute').onclick = () => {
      this.muted = !this.muted;
      $('btn-mute').classList.toggle('off', this.muted);
      this.cb.onMute?.(!this.muted);
    };
    $('btn-pause').onclick = () => this.cb.onPause?.();

    // Enter / Space shortcuts
    window.addEventListener('keydown', (e) => {
      if (e.code === 'Escape') {
        if (this.mode === 'race') this.cb.onPause?.();
        else if (this.mode === 'garage') this.cb.onMenu?.();
      }
      if ((e.code === 'Enter' || e.code === 'Space') && this.mode === 'menu') this.cb.onRace?.();
      if ((e.code === 'Enter' || e.code === 'Space') && this.mode === 'over') this.cb.onRetry?.();
    });
  }

  /* ------------------------------------------------------------------ state */
  setMode(mode) {
    this.mode = mode;
    if (mode === 'race') {
      this.showControlsHint(9000);
    }
    $('screen-menu').classList.toggle('is-hidden', mode !== 'menu');
    $('screen-garage').classList.toggle('is-hidden', mode !== 'garage');
    $('screen-over').classList.toggle('is-hidden', mode !== 'over');
    $('hud').classList.toggle('is-hidden', mode !== 'race');
    $('utility').classList.toggle('is-hidden', mode !== 'race');
    // keep the camera/tips panel visible on the menu once hands are on
    $('hand-panel').classList.toggle('is-hidden', mode === 'menu' && !this.handOn);
    document.getElementById('edge-glow').classList.toggle('on', false);
  }

  setLoading(visible, text) {
    const el = $('loading');
    if (text) $('loading-text').textContent = text;
    if (!visible) {
      el.classList.add('done');
      setTimeout(() => el.classList.add('is-hidden'), 600);
    } else {
      el.classList.remove('is-hidden', 'done');
    }
  }

  hud(s) {
    $('hud-score').textContent = s.score.toLocaleString();
    $('hud-speed').innerHTML = `${Math.round(s.speed * 3.6)}<em>km/h</em>`;
    $('hud-coins').textContent = s.coins;
    $('hud-combo').textContent = `×${s.combo.toFixed(1)}`;
    $('hud-combo').style.opacity = s.combo > 1.05 ? 1 : 0.45;
    $('hud-boost').style.width = `${Math.round(s.boost * 100)}%`;
    const labels = { hand: 'hand tracking', keys: 'keyboard', pointer: 'pointer', remote: 'remote ws', idle: 'no input' };
    $('hud-source').textContent = labels[s.source] || s.source;
  }

  handState({ status, message = '', confidence = 0, gesture = '—', fps = 0 }) {
    const badge = $('hand-badge');
    const panel = $('hand-panel');
    badge.classList.remove('live', 'lost', 'err');
    if (status === 'tracking') badge.classList.add('live');
    else if (status === 'lost' || status === 'ready') badge.classList.add('lost');
    else if (status === 'error' || status === 'off') badge.classList.add('err');

    $('hand-status').textContent = message || status;
    $('gesture').textContent = gesture;
    $('hand-fps').textContent = `${fps || 0} fps`;
    $('conf-fill').style.width = `${Math.round(confidence * 100)}%`;
    panel.classList.toggle('off', status === 'off' || status === 'error');
    panel.classList.toggle('enabled', status !== 'off' && this.handOn);

    // ---- the drop-out feedback layer ----
    const lost = this.handOn && (status === 'lost');
    const edge = document.getElementById('edge-glow');
    edge.classList.toggle('on', lost);
    edge.classList.toggle('ok', false);
    const banner = $('hand-lost');
    banner.classList.toggle('is-hidden', !lost);

    if (status === 'error') {
      panel.classList.add('no-cam');
      $('cam-lost').innerHTML = `CAMERA OFF<br /><small>${message || 'keyboard + pointer still drive'}</small>`;
    } else {
      panel.classList.remove('no-cam');
    }
    // coaching tips whenever we are not actively tracking a hand
    const tips = $('hand-tips');
    if (tips) tips.classList.toggle('is-hidden', status === 'tracking' || status === 'off');
    if (status === 'tracking') this._wasLost = false;
  }

  flashLocked() {
    const edge = document.getElementById('edge-glow');
    edge.classList.remove('on');
    edge.classList.add('ok', 'on');
    setTimeout(() => edge.classList.remove('on', 'ok'), 420);
  }

  toast(msg, kind = '') {
    const host = $('toasts');
    const el = document.createElement('div');
    el.className = `toast ${kind}`;
    el.textContent = msg;
    host.appendChild(el);
    setTimeout(() => {
      el.style.transition = 'opacity .3s ease, transform .3s ease';
      el.style.opacity = '0';
      el.style.transform = 'translateY(6px)';
      setTimeout(() => el.remove(), 320);
    }, 2600);
  }

  crash(stats) {
    $('over-score').textContent = stats.score.toLocaleString();
    $('over-best').textContent = stats.best.toLocaleString();
    $('over-dist').innerHTML = `${Math.round(stats.distance)}<em>m</em>`;
    $('over-coins').textContent = stats.coins;
    this.setMode('over');
  }

  setHandButton(on, label) {
    this.handOn = on;
    $('hand-panel').classList.toggle('enabled', on);
    const text = label || (on ? 'Hand control on' : 'Enable hand control');
    const b = $('btn-hand-toggle');
    if (b) b.textContent = text;
    const u = $('btn-hands');
    if (u) { u.classList.toggle('on', on); u.title = on ? 'Hand control on' : 'Enable hand control'; }
    const m = $('btn-hands-menu');
    if (m) m.querySelector('span').textContent = on ? 'Hand control on' : 'Enable hand control';
    if (on) $('hand-panel').classList.remove('is-hidden');
  }

  /* ---- controls legend ---- */
  showControlsHint(ms = 9000) {
    const el = $('controls-hint');
    if (!el) return;
    el.classList.remove('is-hidden');
    clearTimeout(this._hintTimer);
    if (ms > 0) this._hintTimer = setTimeout(() => el.classList.add('is-hidden'), ms);
  }

  toggleControlsHint() {
    const el = $('controls-hint');
    if (!el) return;
    const hidden = el.classList.contains('is-hidden');
    if (hidden) this.showControlsHint(0);
    else el.classList.add('is-hidden');
  }

  showEmbedWarning() {
    const el = $('embed-warn');
    if (!el) return;
    el.classList.remove('is-hidden');
    const a = $('embed-open');
    if (a) a.href = location.href;
  }

  setFlash(v) {
    document.getElementById('flash').style.opacity = String(Math.min(1, v));
  }

  finishLoad() { this.setLoading(false); }
}

export { FINISHES, WHEEL_STYLES, SPOILERS };
