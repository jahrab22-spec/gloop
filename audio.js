/* GLOOP sound: every effect is synthesized with WebAudio, so there are no audio files to load. */
(function () {
  'use strict';
  const S = { ctx: null, master: null, muted: false, noise: null, rumble: null };
  const VOL = 0.7;

  function init() {
    if (S.ctx) {
      if (S.ctx.state === 'suspended') S.ctx.resume().catch(() => {});
      return;
    }
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      S.ctx = new AC();
      S.master = S.ctx.createGain();
      S.master.gain.value = S.muted ? 0 : VOL;
      const comp = S.ctx.createDynamicsCompressor();
      comp.threshold.value = -16;
      comp.ratio.value = 4;
      S.master.connect(comp);
      comp.connect(S.ctx.destination);
      const len = S.ctx.sampleRate;
      const buf = S.ctx.createBuffer(1, len, S.ctx.sampleRate);
      const d = buf.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
      S.noise = buf;
      // lava rumble: looping low-passed noise whose volume follows the danger
      const src = S.ctx.createBufferSource();
      src.buffer = buf;
      src.loop = true;
      const lp = S.ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 130;
      const g = S.ctx.createGain();
      g.gain.value = 0;
      src.connect(lp); lp.connect(g); g.connect(S.master);
      src.start();
      S.rumble = g;
      if (S.ctx.state === 'suspended') S.ctx.resume().catch(() => {});
    } catch (e) {
      S.ctx = null;
    }
  }

  function ok() { return S.ctx && !S.muted && S.ctx.state === 'running'; }

  function tone(type, f0, f1, dur, vol, delay) {
    if (!ok()) return;
    const t = S.ctx.currentTime + (delay || 0);
    const o = S.ctx.createOscillator(), g = S.ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(f0, t);
    o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(S.master);
    o.start(t); o.stop(t + dur + 0.03);
  }

  function noise(ftype, f0, f1, q, dur, vol, delay) {
    if (!ok()) return;
    const t = S.ctx.currentTime + (delay || 0);
    const src = S.ctx.createBufferSource();
    src.buffer = S.noise;
    const f = S.ctx.createBiquadFilter();
    f.type = ftype;
    f.Q.value = q;
    f.frequency.setValueAtTime(f0, t);
    f.frequency.exponentialRampToValueAtTime(Math.max(30, f1), t + dur);
    const g = S.ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f); f.connect(g); g.connect(S.master);
    src.start(t, Math.random() * 0.5);
    src.stop(t + dur + 0.03);
  }

  const semis = n => Math.pow(2, n / 12);
  const sfx = {
    stick(v) {
      noise('bandpass', 1500, 240, 1.4, 0.16, 0.18 + 0.45 * v);
      tone('sine', 260, 70, 0.14, 0.12 + 0.35 * v);
    },
    launch(p) {
      tone('triangle', 170, 360 + 560 * p, 0.16, 0.22);
      noise('highpass', 900, 3200, 0.7, 0.2, 0.04 + 0.12 * p);
    },
    bounce() {
      tone('sine', 210, 780, 0.22, 0.34);
      tone('square', 105, 210, 0.09, 0.05);
    },
    wall() { tone('sine', 320, 170, 0.07, 0.12); },
    gem(n) {
      const scale = [0, 2, 4, 7, 9, 12, 14, 16, 19, 21, 24];
      const f = 760 * semis(scale[Math.min(n, scale.length - 1)]);
      tone('triangle', f, f, 0.14, 0.2);
      tone('sine', f * 2, f * 2, 0.1, 0.07, 0.025);
    },
    slip() { noise('bandpass', 700, 260, 5, 0.18, 0.1); },
    crumble() { for (let i = 0; i < 4; i++) noise('bandpass', 900 + Math.random() * 900, 280, 3, 0.05, 0.22, i * 0.05); },
    die() {
      noise('lowpass', 3000, 140, 0.8, 0.6, 0.55);
      tone('sawtooth', 330, 40, 0.55, 0.18);
    },
    sizzle() { noise('highpass', 2500, 7000, 0.5, 0.6, 0.22); },
    milestone() { [0, 4, 7, 12].forEach((n, i) => tone('triangle', 523 * semis(n), 523 * semis(n), 0.18, 0.16, i * 0.07)); },
    best() { [0, 4, 7, 12, 16, 19].forEach((n, i) => tone('triangle', 587 * semis(n), 587 * semis(n), 0.2, 0.16, i * 0.06)); },
    buy() { [0, 7, 12, 19].forEach((n, i) => tone('sine', 660 * semis(n), 660 * semis(n), 0.16, 0.18, i * 0.05)); },
    click() { tone('sine', 620, 920, 0.05, 0.1); }
  };

  function setRumble(x) {
    if (S.rumble && S.ctx) S.rumble.gain.setTargetAtTime(S.muted ? 0 : x, S.ctx.currentTime, 0.15);
  }
  function setMuted(m) {
    S.muted = m;
    if (S.master) S.master.gain.value = m ? 0 : VOL;
    if (m) setRumble(0);
  }

  window.Sound = { init, sfx, setRumble, setMuted };
})();
