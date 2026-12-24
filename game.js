/* GLOOP: fling. stick. climb.
   Core loop: drag back and release to fling a slime blob; it sticks to what it hits.
   Gameplay physics use a circle (robust, fair); the jelly look is a separate soft-body ring
   that chases the circle with springs and squashes against surfaces. */
(function () {
  'use strict';

  // ---------- tuning ----------
  const W = 360, UPM = 20, GRAV = 1500, R = 13;
  const VMIN = 300, VMAX = 1020, DEAD = 12;
  const STEP = 1 / 240;
  const GRIP_WALL = 0.9, GRIP_CEIL = 0.75;
  // ceiling drip: after the grip runs out GLOOP oozes down a little (still stuck, still flingable), then drops gently
  const DRIP_ACC = 160, DRIP_VMAX = 70, DRIP_LEN = 15, FLOAT_T = 0.35;
  const SPK_T = 1, SPK_B = 2, SPK_L = 4, SPK_R = 8;
  const BN = 16;
  const FLOOR_VIEW = 0.74; // menu: floor top sits at 74% of the screen (matches CSS --floor)

  const ZONES = [
    { m: 0, name: 'The Pit', top: '#20131a', bot: '#3a2330', deco: 'rock' },
    { m: 75, name: 'Crystal Caves', top: '#0b2430', bot: '#15404b', deco: 'crystal' },
    { m: 175, name: 'Overgrowth', top: '#112b1c', bot: '#23502f', deco: 'vine' },
    { m: 300, name: 'Open Sky', top: '#3f9ad6', bot: '#a6dbf2', deco: 'cloud' },
    { m: 500, name: 'Sunset Heights', top: '#d9634f', bot: '#ffc08a', deco: 'cloud' },
    { m: 800, name: 'Orbit', top: '#04050c', bot: '#141a33', deco: 'star' }
  ];
  const ZONE_SQ = ['🟫', '🟦', '🟩', '⬜', '🟧', '⬛'];
  const SKINS = [
    { name: 'Lime', base: '#8fe03a', light: '#d8ff94', dark: '#3c8a17', price: 0 },
    { name: 'Bubblegum', base: '#ff74bd', light: '#ffc4e3', dark: '#b02a72', price: 60 },
    { name: 'Tangerine', base: '#ff9f2e', light: '#ffd394', dark: '#b65a07', price: 120 },
    { name: 'Sky', base: '#45c4ff', light: '#b5ecff', dark: '#14709e', price: 200 },
    { name: 'Grape', base: '#a273ff', light: '#dccbff', dark: '#5a2fb8', price: 300 },
    { name: 'Ink', base: '#454a66', light: '#8d93b3', dark: '#16182a', price: 450 },
    { name: 'Gold', base: '#ffd03b', light: '#fff1a8', dark: '#a87d00', price: 700 },
    { name: 'Prism', base: '#ff6b6b', light: '#ffffff', dark: '#7a2b8f', price: 1000, rainbow: true }
  ];
  const PLAT = {
    stone: { base: '#b9a48b', top: '#e2d2b8', dark: '#584435' },
    ice: { base: '#a9e6fa', top: '#f2fcff', dark: '#3a8db0' },
    bounce: { base: '#ff4fa3', top: '#ffa8d3', dark: '#94155b' },
    crumble: { base: '#a26f47', top: '#d29e6a', dark: '#4a2e1b' }
  };
  const HINTS = {
    ice: 'Ice: you slide',
    bounce: 'Bouncy: no sticking',
    crumble: 'Crumbly: don\u2019t linger',
    spike: 'Spikes: instant splat',
    mover: 'Moving: ride it'
  };

  // ---------- utils ----------
  const $ = id => document.getElementById(id);
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const lerp = (a, b, t) => a + (b - a) * t;
  const rnd = (a, b) => a + (b - a) * Math.random();
  function hrand(n) { const x = Math.sin(n * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); }
  const hexCache = {};
  function hex(c) {
    let v = hexCache[c];
    if (!v) { const n = parseInt(c.slice(1), 16); v = hexCache[c] = [(n >> 16) & 255, (n >> 8) & 255, n & 255]; }
    return v;
  }
  function mix(a, b, t) {
    const x = hex(a), y = hex(b);
    return 'rgb(' + Math.round(lerp(x[0], y[0], t)) + ',' + Math.round(lerp(x[1], y[1], t)) + ',' + Math.round(lerp(x[2], y[2], t)) + ')';
  }
  // ---------- platform ----------
  const CAP = window.Capacitor;
  const NATIVE = !!(CAP && CAP.isNativePlatform && CAP.isNativePlatform());
  const PLUG = (NATIVE && CAP.Plugins) || {};
  const IN_FRAME = (() => { try { return window.self !== window.top; } catch (e) { return true; } })();
  const STANDALONE = (() => { try { return matchMedia('(display-mode: standalone)').matches || matchMedia('(display-mode: fullscreen)').matches || navigator.standalone === true; } catch (e) { return false; } })();
  const IOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  function buzz(p) {
    if (save && save.haptics === false) return;
    try {
      if (PLUG.Haptics) {
        const n = Array.isArray(p) ? 40 : p;
        PLUG.Haptics.impact({ style: n < 10 ? 'LIGHT' : n < 25 ? 'MEDIUM' : 'HEAVY' });
      } else if (navigator.vibrate && !(navigator.userActivation && !navigator.userActivation.hasBeenActive)) navigator.vibrate(p);
    } catch (e) { /* ignore */ }
  }
  function hashStr(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
  function todayStr() {
    const d = new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }
  function dailyNum() {
    const d = new Date();
    return Math.floor((Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) - Date.UTC(2026, 11, 1)) / 86400000) + 1;
  }
  function zoneAt(m) { let i = 0; while (i < ZONES.length - 1 && m >= ZONES[i + 1].m) i++; return i; }

  // ---------- save ----------
  const KEY = 'gloop.save.v1';
  function defSave() {
    return { best: 0, gems: 0, skin: 0, owned: [0], seen: {}, tips: {}, mute: false, haptics: true, aim: 'auto', daily: { d: '', best: 0, tries: 0 }, streak: { d: '', n: 0 }, runs: 0 };
  }
  let save = defSave();
  function loadSave(data) {
    let s = null;
    try { s = JSON.parse(localStorage.getItem(KEY)); } catch (e) { s = null; }
    if (!s && data && data.save) s = data.save;
    const out = Object.assign(defSave(), s || {});
    if (!Array.isArray(out.owned) || !out.owned.length) out.owned = [0];
    if (!out.owned.includes(out.skin)) out.skin = 0;
    if (!['auto', 'classic', 'swipe'].includes(out.aim)) out.aim = 'auto';
    if (!out.streak || typeof out.streak.n !== 'number') out.streak = { d: '', n: 0 };
    return out;
  }
  function persist() { try { localStorage.setItem(KEY, JSON.stringify(save)); } catch (e) { /* sandboxed: snapshot still keeps it */ } }
  function streakNow() {
    const d = new Date(); d.setDate(d.getDate() - 1);
    const yd = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
    return (save.streak.d === todayStr() || save.streak.d === yd) ? save.streak.n : 0;
  }
  function dailyBest() { return save.daily.d === todayStr() ? save.daily.best : 0; }
  function bestForMode() { return mode === 'daily' ? dailyBest() : save.best; }

  // ---------- state ----------
  let canvas, ctx, app, dpr = 1, cw = 0, ch = 0, scale = 1, viewH = 800, maxDrag = 115;
  let level, P, blob, lava, parts = [], pops = [], hints = [];
  const cam = { y: 0, shake: 0 };
  let state = 'menu', mode = 'endless', viewSkin = 0;
  let drag = null, buffer = null;
  let timeScale = 1, slowT = 0, hitstop = 0, deathT = 0, deathCause = '';
  let runGems = 0, chain = 0, maxH = 0, lastMilestone = 0, zoneIdx = 0, newBestShown = false;
  let started = false, lavaDelay = 0, runTime = 0, simTime = 0, nearCD = 0;
  let last = 0, now = 0, acc = 0, frameN = 0;
  const ui = {};

  function skin() {
    const s = SKINS[state === 'menu' ? viewSkin : save.skin] || SKINS[0];
    if (!s.rainbow) return s;
    const h = Math.round((now * 80) % 360);
    return { base: 'hsl(' + h + ',90%,62%)', light: 'hsl(' + h + ',100%,86%)', dark: 'hsl(' + ((h + 300) % 360) + ',60%,30%)' };
  }

  // ---------- world ----------
  function newWorld() {
    const seed = mode === 'daily' ? hashStr('gloop-' + todayStr()) : (Math.random() * 4294967296) >>> 0;
    level = Level.create(seed);
    const fl = level.plats[0];
    P = { x: W / 2, y: -R, vx: 0, vy: 0, st: 'stuck', dead: false, ign: null, ignT: 0, minY: -R, airT: 0, slipCarry: null, floatT: 0,
      att: { p: fl, ox: W / 2 - fl.x, oy: -R - fl.y, nx: 0, ny: -1, n0x: 0, n0y: -1, t: 0, vt: 0, slip: false } };
    blob = makeBlob(P.x, P.y);
    lava = { y: 340, v: 0, on: false };
    parts = []; pops = []; hints = [];
    runGems = 0; chain = 0; maxH = 0; lastMilestone = 0; zoneIdx = 0; newBestShown = false;
    started = false; lavaDelay = 0; runTime = 0; simTime = 0; deathT = 0; timeScale = 1; slowT = 0; hitstop = 0;
    drag = null; buffer = null; acc = 0;
    cam.y = -viewH * FLOOR_VIEW; cam.shake = 0;
    level.extend(cam.y - viewH * 1.5);
  }

  // ---------- collision ----------
  function hit(px, py, r, p) {
    const s = p.spk, e = 6;
    const x0 = p.x - (s & SPK_L ? e : 0), x1 = p.x + p.w + (s & SPK_R ? e : 0);
    const y0 = p.y - (s & SPK_T ? e : 0), y1 = p.y + p.h + (s & SPK_B ? e : 0);
    const cx = clamp(px, x0, x1), cy = clamp(py, y0, y1);
    const dx = px - cx, dy = py - cy, d2 = dx * dx + dy * dy;
    if (d2 > r * r) return null;
    let nx, ny, pen;
    if (d2 > 1e-8) {
      const d = Math.sqrt(d2); nx = dx / d; ny = dy / d; pen = r - d;
    } else {
      const l = px - x0, rr = x1 - px, t = py - y0, b = y1 - py, m = Math.min(l, rr, t, b);
      if (m === t) { nx = 0; ny = -1; pen = t + r; }
      else if (m === b) { nx = 0; ny = 1; pen = b + r; }
      else if (m === l) { nx = -1; ny = 0; pen = l + r; }
      else { nx = 1; ny = 0; pen = rr + r; }
    }
    let deadly = false;
    if (s) {
      if ((s & SPK_T) && ny < -0.4) deadly = true;
      if ((s & SPK_B) && ny > 0.4) deadly = true;
      if ((s & SPK_L) && nx < -0.4) deadly = true;
      if ((s & SPK_R) && nx > 0.4) deadly = true;
    }
    return { nx, ny, pen, cx, cy, deadly };
  }
  function near(p, x, y, m) { return !(x + m < p.x || x - m > p.x + p.w || y + m < p.y || y - m > p.y + p.h); }

  // ---------- simulation ----------
  function step(h) {
    simTime += h;
    const plats = level.plats;
    for (let i = 0; i < plats.length; i++) {
      const p = plats[i];
      if (p.mv && !p.fall) {
        const m = p.mv, s = Math.sin(simTime * m.spd + m.ph);
        const nx = p.bx + m.ax * m.amp * s, ny = p.by + m.ay * m.amp * s;
        p.vx = (nx - p.x) / h; p.vy = (ny - p.y) / h; p.x = nx; p.y = ny;
      }
      if (p.crT > 0) {
        p.crT -= h;
        if (p.crT <= 0) { p.fall = true; p.fvy = 0; crumbleFx(p); }
      }
      if (p.fall) { p.fvy += GRAV * h; p.y += p.fvy * h; p.vx = 0; p.vy = p.fvy; }
    }
    if (P.dead) return;
    if (P.st === 'stuck') stuckStep(h); else airStep(h);
    if (P.dead) return;
    if (P.y < P.minY) P.minY = P.y;
    // gems
    for (const g of level.gems) {
      if (g.got) continue;
      const dx = P.x - g.x, dy = P.y - g.y, d2 = dx * dx + dy * dy;
      if (d2 < (R + 30) * (R + 30)) {
        const d = Math.sqrt(d2) || 1;
        g.x += dx / d * 360 * h; g.y += dy / d * 360 * h;
        if (d < R + 9) collect(g);
      }
    }
    if (lava.on && P.y + R * 0.3 > lava.y) die('lava');
  }

  function airStep(h) {
    P.airT += h;
    let g = 1;
    if (P.floatT > 0) { g = 0.45 + 0.55 * (1 - P.floatT / FLOAT_T); P.floatT -= h; }
    P.vy += GRAV * g * h;
    P.vx *= 1 - 0.02 * h;
    P.x += P.vx * h; P.y += P.vy * h;
    if (P.ignT > 0) P.ignT -= h;
    if (P.x < R) { P.x = R; if (P.vx < 0) { wallFx(-P.vx); P.vx = -P.vx * 0.6; } }
    else if (P.x > W - R) { P.x = W - R; if (P.vx > 0) { wallFx(P.vx); P.vx = -P.vx * 0.6; } }
    const plats = level.plats;
    for (let i = 0; i < plats.length; i++) {
      const p = plats[i];
      if (p.fall || !near(p, P.x, P.y, R + 8)) continue;
      if (P.ignT > 0 && p === P.ign) continue;
      const c = hit(P.x, P.y, R, p);
      if (!c) continue;
      if (c.deadly) { die('spike', p, c); return; }
      contact(p, c);
      if (P.st === 'stuck') {
        if (buffer && buffer.t > 0) { const raw = buffer.raw; buffer = null; launch(raw); }
        return;
      }
    }
    // near-miss on spikes
    if (nearCD <= 0) {
      for (let i = 0; i < plats.length; i++) {
        const p = plats[i];
        if (!p.spk || p.fall || !near(p, P.x, P.y, R + 16)) continue;
        const c = hit(P.x, P.y, R + 9, p);
        if (c && c.deadly) { nearCD = 2; pop(P.x, P.y - 26, 'CLOSE!', '#ffd23f', 17); break; }
      }
    }
  }

  function contact(p, c) {
    P.x += c.nx * c.pen; P.y += c.ny * c.pen;
    const rvx = P.vx - p.vx, rvy = P.vy - p.vy;
    const vn = rvx * c.nx + rvy * c.ny;
    const impact = Math.max(0, -vn);
    if (p.type === 'bounce') {
      if (vn < 0) {
        const tvx = rvx - vn * c.nx, tvy = rvy - vn * c.ny;
        const out = Math.max(-vn * 0.92, c.ny < -0.5 ? 880 : 560);
        P.vx = tvx * 0.95 + c.nx * out + p.vx;
        P.vy = tvy * 0.95 + c.ny * out + p.vy;
        bounceFx(p, c);
      }
      P.ign = p; P.ignT = 0.05;
      return;
    }
    if (p.type === 'ice' && c.ny > 0.5) { // can't hang from ice
      if (vn < 0) { P.vx -= 1.3 * vn * c.nx; P.vy -= 1.3 * vn * c.ny; }
      Sound.sfx.wall();
      return;
    }
    // stick
    const tx = -c.ny, ty = c.nx;
    P.st = 'stuck';
    P.att = { p, ox: P.x - p.x, oy: P.y - p.y, nx: c.nx, ny: c.ny, n0x: c.nx, n0y: c.ny, t: 0, vt: 0, slip: false };
    if (p.type === 'ice') P.att.vt = (rvx * tx + rvy * ty) * 0.9;
    const wall = Math.abs(c.nx) > 0.6;
    if (wall && P.slipCarry && simTime - P.slipCarry.t < 0.35 && p.type !== 'ice') {
      P.att.t = GRIP_WALL + 0.01; P.att.slip = true; P.att.vt = P.slipCarry.vt; // no free re-grip on seams
    }
    P.slipCarry = null;
    P.vx = p.vx; P.vy = p.vy;
    stickFx(p, c, impact);
    if (c.ny > 0.7 && state === 'play') tip('ceil2', save.aim === 'classic' ? 'Ceiling! Pull UP to drop off (or change aim style in Settings)' : save.aim === 'swipe' ? 'Ceiling! Swipe down to drop off' : 'Ceiling! Pull down to drop off, left and right work as usual');
    if (p.type === 'crumble' && p.crT < 0) { p.crT = 0.55; Sound.sfx.crumble(); }
    if (wall && state === 'play') tip('wall', 'Walls only hold you for a moment!');
  }

  function stuckStep(h) {
    const a = P.att, p = a.p;
    if (p.fall) { detach(0, p.fvy); return; }
    a.t += h;
    const floor = a.ny < -0.6, ceil = a.ny > 0.6;
    const tx = -a.ny, ty = a.nx;
    if (p.type === 'ice') {
      if (ceil) { detach(p.vx, p.vy + 40); return; }
      a.vt += GRAV * ty * h * 0.85;
      if (floor) a.vt *= Math.max(0, 1 - 0.6 * h);
      a.ox += tx * a.vt * h; a.oy += ty * a.vt * h;
    } else {
      if (ceil && a.t > GRIP_CEIL) {
        if (!a.drip) { a.drip = 0.01; a.slip = true; Sound.sfx.slip(); }
        a.vt = Math.min(a.vt + DRIP_ACC * h, DRIP_VMAX);
        a.drip += a.vt * h;
        if (a.drip > DRIP_LEN) { P.x = p.x + a.ox; P.y = p.y + a.oy + a.drip; detach(p.vx, p.vy + a.vt * 0.5); P.floatT = FLOAT_T; return; }
      }
      if (!floor && !ceil && a.t > GRIP_WALL) {
        if (!a.slip) { a.slip = true; Sound.sfx.slip(); }
        a.vt = Math.min(a.vt + 420 * h, 190);
        a.oy += a.vt * h;
      }
    }
    P.x = p.x + a.ox; P.y = p.y + a.oy;
    if (P.x < R || P.x > W - R) { P.x = clamp(P.x, R, W - R); a.ox = P.x - p.x; if (p.type === 'ice') a.vt = 0; }
    const c = hit(P.x, P.y, R + 1.5, p);
    const lim = p.type === 'ice' && Math.abs(a.vt) > 120 ? 0.97 : 0.6;
    if (!c || c.nx * a.n0x + c.ny * a.n0y < lim) {
      let vx = p.vx, vy = p.vy;
      if (p.type === 'ice') { vx += tx * a.vt; vy += ty * a.vt; }
      else if (a.drip) { P.y += a.drip; vy += a.vt * 0.5; }
      else if (a.slip) vy += a.vt;
      detach(vx, vy);
      if (a.drip) P.floatT = FLOAT_T;
      return;
    }
    if (c.deadly) { die('spike', p, c); return; }
    P.x = c.cx + c.nx * R; P.y = c.cy + c.ny * R;
    a.nx = c.nx; a.ny = c.ny; a.ox = P.x - p.x; a.oy = P.y - p.y;
    if (Math.abs(c.nx) > 0.98 || Math.abs(c.ny) > 0.98) { a.n0x = c.nx; a.n0y = c.ny; }
    if (a.drip) { P.y += a.drip; return; }
    // sliding into other things
    if (a.vt !== 0) {
      const plats = level.plats;
      for (let i = 0; i < plats.length; i++) {
        const q = plats[i];
        if (q === p || q.fall || !near(q, P.x, P.y, R + 4)) continue;
        const c2 = hit(P.x, P.y, R, q);
        if (!c2) continue;
        if (c2.deadly) { die('spike', q, c2); return; }
        if (a.slip) a.vt = 0;
        else if (p.type === 'ice') a.vt = 0;
        P.x += c2.nx * c2.pen; P.y += c2.ny * c2.pen; a.ox = P.x - p.x; a.oy = P.y - p.y;
      }
    }
  }

  function detach(vx, vy) {
    const a = P.att;
    P.st = 'air'; P.vx = vx; P.vy = vy; P.airT = 0;
    P.ign = a.p; P.ignT = 0.08;
    P.slipCarry = a.slip && !a.drip ? { t: simTime, vt: a.vt } : null;
    P.att = null; P.floatT = 0;
  }

  function aimFrom(dx, dy) {
    const len = Math.hypot(dx, dy);
    if (len < DEAD) return { pow: 0, dx: 0, dy: -1 };
    let ux = dx / len, uy = dy / len;
    let flip = false;
    if (P.st === 'stuck' && P.att) {
      const n = P.att;
      let dot = ux * n.nx + uy * n.ny;
      // Classic: a pull that aims into the surface does nothing. Pull back and Swipe mirror it instead,
      // so you always leave the surface (e.g. on a ceiling, pulling down drops you) and left/right still work as usual.
      if (dot < -0.3 && save.aim === 'classic') return { pow: 0, dx: ux, dy: uy, bad: true };
      if (dot < 0) { ux -= 2 * dot * n.nx; uy -= 2 * dot * n.ny; dot = -dot; flip = true; }
      if (dot < 0.15) {
        ux += (0.15 - dot) * n.nx; uy += (0.15 - dot) * n.ny;
        const l = Math.hypot(ux, uy); ux /= l; uy /= l;
      }
    }
    return { pow: clamp((len - DEAD) / (maxDrag - DEAD), 0, 1), dx: ux, dy: uy, flip };
  }
  // Pull back: fling opposite the drag (a slingshot). Swipe: fling the way you drag.
  function pullVec(d) { return save.aim === 'swipe' ? { dx: d.x - d.sx, dy: d.y - d.sy } : { dx: d.sx - d.x, dy: d.sy - d.y }; }
  function curAim() { return drag ? aimFrom(pullVec(drag).dx, pullVec(drag).dy) : null; }

  function launch(raw) {
    if (P.st !== 'stuck' || P.dead) return false;
    const a = aimFrom(raw.dx, raw.dy);
    if (!a || a.pow <= 0) return false;
    const p = P.att.p, sp = VMIN + (VMAX - VMIN) * a.pow;
    if (lava.on && lava.y - P.y < 80) pop(P.x, P.y - 28, 'CLOSE ONE!', '#ffd23f', 18);
    P.x += P.att.nx * 1.5; P.y += P.att.ny * 1.5;
    P.vx = a.dx * sp + p.vx * 0.6; P.vy = a.dy * sp + p.vy * 0.6;
    P.st = 'air'; P.ign = p; P.ignT = 0.07; P.att = null; P.airT = 0; P.slipCarry = null; P.floatT = 0; chain = 0;
    Sound.sfx.launch(a.pow);
    buzz(6);
    const s = skin();
    for (let i = 0; i < 6; i++) spawn(P.x, P.y, -a.dx * rnd(40, 160) + rnd(-60, 60), -a.dy * rnd(40, 160) + rnd(-60, 60), rnd(2, 3.6), rnd(0.3, 0.55), s.base, 1);
    if (!started) { started = true; lavaDelay = 1.3; }
    return true;
  }

  function collect(g) {
    g.got = true;
    chain++;
    const v = Math.min(chain, 5);
    runGems += v;
    Sound.sfx.gem(chain - 1);
    pop(g.x, g.y - 12, '+' + v, '#7ff3ff', 14 + v * 2);
    for (let i = 0; i < 8; i++) { const a = i / 8 * 6.283; spawn(g.x, g.y, Math.cos(a) * 110, Math.sin(a) * 110, 2, 0.35, '#9ff6ff', 0); }
    ui.gNum.textContent = runGems;
  }

  function die(cause, p, c) {
    if (P.dead) return;
    P.dead = true; deathCause = cause; deathT = 0;
    Sound.sfx.die();
    if (cause === 'lava') Sound.sfx.sizzle();
    buzz([30, 40, 70]);
    const s = skin();
    for (let i = 0; i < 46; i++) {
      const a = Math.random() * 6.283, v = rnd(80, 520);
      spawn(P.x, P.y, Math.cos(a) * v, Math.sin(a) * v - 140, rnd(2, 5.5), rnd(0.6, 1.2), i % 3 ? s.base : s.light, 1);
    }
    if (cause === 'lava') for (let i = 0; i < 20; i++) spawn(P.x + rnd(-14, 14), lava.y, rnd(-60, 60), -rnd(120, 340), rnd(1.5, 3), rnd(0.5, 1), '#ffb347', 0.6);
    if (p && c) addDecal(p, P.x - c.nx * R, P.y - c.ny * R, 20, s.base);
    cam.shake = 12; timeScale = 0.3; slowT = 0.55;
    if (drag) drag = null;
    ui.hint.classList.remove('show');
  }

  // ---------- effects ----------
  function spawn(x, y, vx, vy, r, life, c, g) {
    if (parts.length > 300) parts.shift();
    parts.push({ x, y, vx, vy, r, life, max: life, c, g });
  }
  function pop(x, y, text, c, size) { pops.push({ x, y, text, c, size: size || 16, life: 1.1, max: 1.1 }); }
  function addDecal(p, wx, wy, r, c) {
    p.decals.push({ x: wx - p.x, y: wy - p.y, r, c, s: Math.floor(Math.random() * 1000) });
    if (p.decals.length > 6) p.decals.shift();
  }
  function stickFx(p, c, impact) {
    const v = Math.min(1, impact / 900);
    Sound.sfx.stick(v);
    buzz(Math.round(6 + 12 * v));
    const s = skin(), cx = P.x - c.nx * R, cy = P.y - c.ny * R, tx = -c.ny, ty = c.nx;
    const n = 5 + Math.round(v * 11);
    for (let i = 0; i < n; i++) {
      const k = rnd(-1.5, 1.5), sp = rnd(70, 260) * (0.35 + v);
      let dx = c.nx + tx * k, dy = c.ny + ty * k; const l = Math.hypot(dx, dy); dx /= l; dy /= l;
      spawn(cx, cy, dx * sp, dy * sp, rnd(1.6, 3.4), rnd(0.35, 0.7), s.base, 1);
    }
    addDecal(p, cx, cy, 7 + 9 * v, s.base);
    cam.shake = Math.max(cam.shake, v * 5);
    if (v > 0.6) hitstop = 0.035;
  }
  function bounceFx(p, c) {
    Sound.sfx.bounce();
    buzz(10);
    const cx = P.x - c.nx * R, cy = P.y - c.ny * R;
    for (let i = 0; i < 10; i++) spawn(cx, cy, c.nx * rnd(60, 200) + rnd(-120, 120), c.ny * rnd(60, 200) + rnd(-120, 120), rnd(1.5, 3), 0.4, '#ffc2df', 0.5);
    p.squish = 1;
    cam.shake = Math.max(cam.shake, 3);
  }
  function wallFx(v) {
    if (v < 120) return;
    Sound.sfx.wall();
    for (let i = 0; i < 4; i++) spawn(P.x < W / 2 ? 2 : W - 2, P.y, (P.x < W / 2 ? 1 : -1) * rnd(40, 120), rnd(-80, 80), 1.6, 0.3, 'rgba(255,255,255,0.8)', 0.2);
  }
  function crumbleFx(p) {
    Sound.sfx.crumble();
    for (let i = 0; i < 14; i++) spawn(p.x + Math.random() * p.w, p.y + Math.random() * p.h, rnd(-60, 60), rnd(-80, 20), rnd(2, 4), rnd(0.5, 0.9), PLAT.crumble.dark, 1);
  }

  // ---------- blob (visual soft body) ----------
  const COS = [], SIN = [];
  for (let i = 0; i < BN; i++) { COS.push(Math.cos(i / BN * Math.PI * 2)); SIN.push(Math.sin(i / BN * Math.PI * 2)); }
  function makeBlob(x, y) {
    const pts = [];
    for (let i = 0; i < BN; i++) pts.push({ x: x + COS[i] * R, y: y + SIN[i] * R, vx: 0, vy: 0 });
    return { pts, px: x, py: y, blink: 0, nextBlink: 2, lx: 0, ly: 0 };
  }
  function updateBlob(dt) {
    if (dt <= 0 || P.dead) return;
    const b = blob;
    b.nextBlink -= dt;
    if (b.nextBlink <= 0) { b.blink = 0.13; b.nextBlink = rnd(1.8, 4.5); }
    if (b.blink > 0) b.blink -= dt;
    let ex = 0, ey = -1, sa = 1, sb = 1, ox = 0, oy = 0, lx = 0, ly = 0;
    if (P.st === 'air') {
      const sp = Math.hypot(P.vx, P.vy);
      if (sp > 1) { ex = P.vx / sp; ey = P.vy / sp; }
      const s = Math.min(0.32, sp / 2800);
      sa = 1 + s; sb = 1 - s * 0.55; lx = ex; ly = ey;
    } else if (P.att) {
      ex = P.att.nx; ey = P.att.ny;
      sa = 0.84 + Math.sin(now * 3.2) * 0.025; sb = 1.1;
      ox = -ex * 2; oy = -ey * 2;
      lx = Math.sin(now * 0.7) * 0.6; ly = -0.25;
      const a = curAim();
      if (a && a.pow > 0) {
        ex = a.dx; ey = a.dy; sa = 1 + a.pow * 0.36; sb = 1 - a.pow * 0.2;
        ox = -a.dx * a.pow * 6; oy = -a.dy * a.pow * 6; lx = a.dx; ly = a.dy;
      }
    }
    b.lx += (lx - b.lx) * Math.min(1, dt * 12);
    b.ly += (ly - b.ly) * Math.min(1, dt * 12);
    const cx = P.x + ox, cy = P.y + oy;
    let cvx = (P.x - b.px) / dt, cvy = (P.y - b.py) / dt;
    if (Math.abs(cvx) > 4000 || Math.abs(cvy) > 4000) { cvx = 0; cvy = 0; }
    b.px = P.x; b.py = P.y;
    const RV = R * 1.16, K = 620, D = 15;
    const n = Math.ceil(dt / 0.006), h = dt / n;
    for (let s = 0; s < n; s++) {
      for (let i = 0; i < BN; i++) {
        const p = b.pts[i], px0 = COS[i] * RV, py0 = SIN[i] * RV;
        const u = (px0 * ex + py0 * ey) * sa, v = (-px0 * ey + py0 * ex) * sb;
        const tx = cx + u * ex - v * ey, ty = cy + u * ey + v * ex;
        p.vx += ((tx - p.x) * K - (p.vx - cvx) * D) * h;
        p.vy += ((ty - p.y) * K - (p.vy - cvy) * D) * h;
        p.x += p.vx * h; p.y += p.vy * h;
      }
    }
    // squash the ring against nearby surfaces (push out on the side the blob's centre is on)
    const plats = level.plats;
    for (let k = 0; k < plats.length; k++) {
      const q = plats[k];
      if (q.fall || !near(q, P.x, P.y, R * 2.4)) continue;
      const dT = q.y - P.y, dB = P.y - (q.y + q.h), dL = q.x - P.x, dR = P.x - (q.x + q.w);
      const m = Math.max(dT, dB, dL, dR);
      for (let i = 0; i < BN; i++) {
        const p = b.pts[i];
        if (p.x <= q.x || p.x >= q.x + q.w || p.y <= q.y || p.y >= q.y + q.h) continue;
        if (m === dT) { p.y = q.y; if (p.vy > 0) p.vy = 0; }
        else if (m === dB) { p.y = q.y + q.h; if (p.vy < 0) p.vy = 0; }
        else if (m === dL) { p.x = q.x; if (p.vx > 0) p.vx = 0; }
        else { p.x = q.x + q.w; if (p.vx < 0) p.vx = 0; }
      }
    }
    for (let i = 0; i < BN; i++) {
      const p = b.pts[i];
      if (p.x < 0.5) { p.x = 0.5; if (p.vx < 0) p.vx = 0; }
      else if (p.x > W - 0.5) { p.x = W - 0.5; if (p.vx > 0) p.vx = 0; }
    }
    // goo trail while flying fast
    if (P.st === 'air' && Math.hypot(P.vx, P.vy) > 500 && Math.random() < dt * 30) {
      spawn(P.x + rnd(-4, 4), P.y + rnd(-4, 4), P.vx * 0.05, P.vy * 0.05, rnd(1.2, 2.4), 0.4, skin().base, 0.6);
    }
  }

  // ---------- update ----------
  function update(dt) {
    if (slowT > 0) { slowT -= dt; if (slowT <= 0) timeScale = 1; }
    if (nearCD > 0) nearCD -= dt;
    if (buffer) { buffer.t -= dt; if (buffer.t <= 0) buffer = null; }
    let sdt = state === 'paused' ? 0 : dt * timeScale;
    if (hitstop > 0) { hitstop -= dt; sdt = 0; }
    if (sdt > 0) {
      acc += sdt;
      let n = 0;
      while (acc >= STEP && n < 60) { step(STEP); acc -= STEP; n++; }
      if (state === 'play' && started) runTime += sdt;
      updateLava(sdt);
      updateParticles(sdt);
    }
    updateBlob(sdt);
    updateCamera(dt);
    if (state === 'play') progress();
    if (P.dead && state === 'play') { deathT += dt; if (deathT > 1.05) gameOver(); }
    level.extend(cam.y - viewH * 1.3);
    if (frameN % 90 === 0) cleanup();
    if (state === 'play' && frameN % 10 === 0) checkHints();
    for (const hnt of hints) hnt.t -= dt;
    // lava rumble follows the danger
    if (state === 'play' && lava.on && !P.dead) Sound.setRumble(clamp(1 - (lava.y - P.y) / (viewH * 0.8), 0, 1) * 0.55);
    else Sound.setRumble(0);
  }

  function updateLava(dt) {
    if (state !== 'play' || P.dead && deathCause !== 'lava') {
      if (state === 'over' || (P.dead && deathCause === 'lava')) lava.y -= 8 * dt;
      return;
    }
    if (!lava.on) {
      if (started) { lavaDelay -= dt; if (lavaDelay <= 0) { lava.on = true; tip('lava', 'The lava is rising. Keep climbing!'); } }
      return;
    }
    lava.v = 26 + Math.min(95, runTime * 0.5 + maxH * 0.12);
    lava.y -= lava.v * dt;
    const cap = P.minY + viewH * 0.72;
    if (lava.y > cap) lava.y = cap;
    if (lava.y < cam.y + viewH + 20 && Math.random() < dt * 10) {
      spawn(rnd(0, W), lava.y + rnd(0, 8), rnd(-15, 15), -rnd(30, 90), rnd(1.2, 2.6), rnd(0.6, 1.1), Math.random() < 0.5 ? '#ffb347' : '#ff7a2f', -0.06);
    }
  }

  function updateParticles(dt) {
    for (let i = parts.length - 1; i >= 0; i--) {
      const p = parts[i];
      p.vy += GRAV * 0.8 * p.g * dt;
      p.x += p.vx * dt; p.y += p.vy * dt;
      p.life -= dt;
      if (p.life <= 0) parts.splice(i, 1);
    }
    for (let i = pops.length - 1; i >= 0; i--) {
      const p = pops[i];
      p.y -= 38 * dt; p.life -= dt;
      if (p.life <= 0) pops.splice(i, 1);
    }
  }

  function updateCamera(dt) {
    const fv = -viewH * FLOOR_VIEW;
    const tgt = state === 'menu' ? fv : Math.min(P.y - viewH * 0.6, fv);
    cam.y += (tgt - cam.y) * (1 - Math.exp(-dt * 5));
    cam.shake *= Math.exp(-dt * 10);
    if (cam.shake < 0.2) cam.shake = 0;
  }

  function progress() {
    if (P.dead) return;
    const h = Math.max(0, Math.floor(-(P.minY + R) / UPM));
    if (h <= maxH) return;
    maxH = h;
    ui.hNum.textContent = h;
    const b = bestForMode();
    const zi = zoneAt(h);
    if (zi > zoneIdx) { zoneIdx = zi; banner(ZONES[zi].name, ZONES[zi].m + 'm'); Sound.sfx.milestone(); }
    if (!newBestShown && b > 0 && h > b) { newBestShown = true; banner('NEW BEST!', 'keep going'); Sound.sfx.best(); }
    if (h >= lastMilestone + 50) {
      lastMilestone = Math.floor(h / 50) * 50;
      if (zi === zoneIdx && ZONES[zi].m !== lastMilestone) { banner(lastMilestone + 'm', ''); Sound.sfx.milestone(); }
    }
  }

  function cleanup() {
    const lim = Math.max(lava.y, cam.y + viewH) + 500;
    const keep = P.att ? P.att.p : null;
    level.plats = level.plats.filter(p => p.y < lim || p === keep);
    level.gems = level.gems.filter(g => g.y < lim && !g.got);
  }

  function checkHints() {
    for (const p of level.plats) {
      if (p.fall || p.y > cam.y + viewH * 0.8 || p.y + p.h < cam.y + 60) continue;
      const k = p.spk ? 'spike' : p.mv ? 'mover' : p.type !== 'stone' ? p.type : null;
      if (k && !save.seen[k]) { save.seen[k] = 1; persist(); hints.push({ p, text: HINTS[k], t: 4 }); }
    }
    hints = hints.filter(hn => hn.t > 0);
  }

  // ---------- rendering ----------
  function rrect(x, y, w, h, r) {
    r = Math.max(0, Math.min(r, w / 2, h / 2));
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }
  function circle(x, y, r) { ctx.beginPath(); ctx.arc(x, y, r, 0, 6.2832); ctx.fill(); }

  function render() {
    const k = dpr * scale;
    ctx.setTransform(k, 0, 0, k, 0, 0);
    drawBG();
    const sx = cam.shake ? (Math.random() * 2 - 1) * cam.shake : 0;
    const sy = cam.shake ? (Math.random() * 2 - 1) * cam.shake : 0;
    ctx.setTransform(k, 0, 0, k, k * sx, k * (sy - cam.y));
    drawWalls();
    drawMarkers();
    drawBestLine();
    drawRails();
    const top = cam.y - 30, bot = cam.y + viewH + 30;
    for (const p of level.plats) if (p.y < bot && p.y + p.h > top) drawPlat(p);
    drawGems(top, bot);
    drawAim();
    if (!P.dead) drawBlob();
    drawParticles();
    drawLava();
    drawPops();
    drawHints();
    ctx.setTransform(k, 0, 0, k, 0, 0);
    drawDanger();
    drawTutorial();
    drawDragUI();
  }

  function zoneColors(m) {
    const i = zoneAt(m), z = ZONES[i], n = ZONES[i + 1];
    if (!n) return [z.top, z.bot];
    const t = clamp((m - (n.m - 35)) / 35, 0, 1);
    return [mix(z.top, n.top, t), mix(z.bot, n.bot, t)];
  }

  function drawBG() {
    const m = Math.max(0, -(cam.y + viewH * 0.5) / UPM);
    const cols = zoneColors(m);
    const g = ctx.createLinearGradient(0, 0, 0, viewH);
    g.addColorStop(0, cols[0]); g.addColorStop(1, cols[1]);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, viewH);
    drawDecor(0.25, 170, true);
    drawDecor(0.55, 260, false);
  }

  function drawDecor(par, seg, far) {
    const base = cam.y * par;
    const k0 = Math.floor(base / seg) - 1, k1 = Math.floor((base + viewH) / seg) + 1;
    for (let k = k0; k <= k1; k++) {
      const m = Math.max(0, -(k * seg / par) / UPM);
      const deco = ZONES[zoneAt(m)].deco;
      const cnt = far ? 6 : 2;
      for (let j = 0; j < cnt; j++) {
        const s = k * 31 + j * 7 + (far ? 5000 : 0);
        const a = hrand(s), b = hrand(s + 1), d = hrand(s + 2);
        const y = k * seg + a * seg - base;
        if (far) drawFar(deco, b * W, y, d, s);
        else drawNear(deco, b, y, d, s);
      }
    }
  }
  function drawFar(deco, x, y, d, s) {
    if (deco === 'star') {
      ctx.fillStyle = 'rgba(255,255,255,' + (0.35 + 0.45 * Math.abs(Math.sin(now * (1 + d) + s))) + ')';
      circle(x, y, 0.8 + d * 1.2);
    } else if (deco === 'cloud') {
      ctx.fillStyle = 'rgba(255,255,255,0.18)';
      circle(x, y, 2 + d * 3);
    } else {
      ctx.fillStyle = 'rgba(255,240,220,' + (0.05 + 0.08 * d) + ')';
      circle(x, y, 1 + d * 1.6);
    }
  }
  function drawNear(deco, b, y, d, s) {
    const left = b < 0.5;
    const ex = left ? -10 + b * 70 : W + 10 - (b - 0.5) * 140;
    if (deco === 'rock') {
      ctx.fillStyle = 'rgba(0,0,0,0.2)';
      circle(ex, y, 40 + d * 70);
      ctx.fillStyle = 'rgba(255,220,200,0.035)';
      circle(ex + (left ? 8 : -8), y - 10, 26 + d * 40);
    } else if (deco === 'crystal') {
      for (let i = 0; i < 3; i++) {
        const h = 30 + hrand(s + i * 3) * 60, w = 9 + hrand(s + i * 5) * 10;
        const bx = ex + (i - 1) * 16 * (left ? 1 : -1), ang = (left ? 0.5 : -0.5) + (hrand(s + i) - 0.5) * 0.6;
        ctx.save(); ctx.translate(bx, y); ctx.rotate(ang);
        ctx.beginPath(); ctx.moveTo(-w / 2, 0); ctx.lineTo(0, -h); ctx.lineTo(w / 2, 0); ctx.lineTo(0, w * 0.6); ctx.closePath();
        ctx.fillStyle = 'rgba(110,240,230,0.16)'; ctx.fill();
        ctx.strokeStyle = 'rgba(170,255,245,0.32)'; ctx.lineWidth = 1.2; ctx.stroke();
        ctx.restore();
      }
    } else if (deco === 'vine') {
      const x = left ? 6 + b * 40 : W - 6 - (b - 0.5) * 80, len = 90 + d * 110;
      ctx.strokeStyle = 'rgba(70,150,80,0.5)'; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.moveTo(x, y);
      for (let t = 0; t <= len; t += 10) ctx.lineTo(x + Math.sin(t * 0.06 + s + now * 0.8) * 5, y + t);
      ctx.stroke();
      ctx.fillStyle = 'rgba(90,180,95,0.55)';
      for (let t = 15; t < len; t += 24) {
        const lx = x + Math.sin(t * 0.06 + s + now * 0.8) * 5;
        ctx.beginPath(); ctx.ellipse(lx + ((t / 24) % 2 ? 6 : -6), y + t, 6, 3, (t / 24) % 2 ? 0.5 : -0.5, 0, 6.283); ctx.fill();
      }
    } else if (deco === 'cloud') {
      const x = b * W;
      ctx.fillStyle = 'rgba(255,255,255,0.5)';
      circle(x, y, 18 + d * 10); circle(x + 22, y + 4, 14 + d * 8); circle(x - 22, y + 5, 13 + d * 6); circle(x + 4, y + 10, 16);
    } else if (deco === 'star') {
      if (d > 0.94) {
        const x = left ? b * 60 : W - (b - 0.5) * 120, r = 14 + (d - 0.94) * 200;
        ctx.globalAlpha = 0.35;
        ctx.fillStyle = s % 2 ? '#6c5bd4' : '#c8765c'; circle(x, y, r);
        ctx.fillStyle = 'rgba(255,255,255,0.2)'; circle(x - r * 0.3, y - r * 0.3, r * 0.5);
        ctx.strokeStyle = 'rgba(255,255,255,0.6)'; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.ellipse(x, y, r * 1.6, r * 0.4, -0.3, 0, 6.283); ctx.stroke();
        ctx.globalAlpha = 1;
      } else {
        const x = b * W;
        ctx.fillStyle = 'rgba(255,255,255,0.8)'; circle(x, y, 1.6);
        ctx.fillRect(x - 5, y - 0.4, 10, 0.8); ctx.fillRect(x - 0.4, y - 5, 0.8, 10);
      }
    }
  }

  function drawWalls() {
    ctx.fillStyle = 'rgba(255,255,255,0.10)';
    ctx.fillRect(0, cam.y - 40, 2, viewH + 80);
    ctx.fillRect(W - 2, cam.y - 40, 2, viewH + 80);
  }

  function drawMarkers() {
    const m0 = Math.max(50, Math.floor(-(cam.y + viewH) / UPM / 50) * 50), m1 = Math.ceil(-cam.y / UPM / 50) * 50;
    ctx.font = '600 11px Fredoka, ui-rounded, system-ui, sans-serif';
    ctx.textBaseline = 'middle';
    for (let m = m0; m <= m1; m += 50) {
      const y = -m * UPM;
      ctx.fillStyle = 'rgba(255,255,255,0.28)';
      ctx.fillRect(4, y - 0.75, 18, 1.5);
      ctx.fillText(m + 'm', 26, y);
    }
  }

  function drawBestLine() {
    const b = bestForMode();
    if (b < 8 || state === 'menu') return;
    const y = -b * UPM;
    if (y < cam.y - 20 || y > cam.y + viewH + 20) return;
    const passed = maxH > b;
    ctx.globalAlpha = passed ? 0.35 : 0.85;
    ctx.strokeStyle = '#fff'; ctx.lineWidth = 2; ctx.setLineDash([8, 7]);
    ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke(); ctx.setLineDash([]);
    const label = (mode === 'daily' ? 'TODAY ' : 'BEST ') + b + 'm';
    ctx.font = '700 11px Fredoka, ui-rounded, system-ui, sans-serif';
    const tw = ctx.measureText(label).width + 14;
    ctx.fillStyle = '#fff'; rrect(W - tw - 6, y - 10, tw, 20, 10); ctx.fill();
    ctx.fillStyle = '#21141b'; ctx.textBaseline = 'middle'; ctx.fillText(label, W - tw + 1, y + 0.5);
    ctx.globalAlpha = 1;
  }

  function drawRails() {
    ctx.strokeStyle = 'rgba(0,0,0,0.28)'; ctx.lineWidth = 3; ctx.setLineDash([3, 6]);
    for (const p of level.plats) {
      if (!p.mv || p.fall || p.by > cam.y + viewH + 140 || p.by < cam.y - 140) continue;
      const m = p.mv, cx = p.bx + p.w / 2, cy = p.by + p.h / 2;
      ctx.beginPath();
      ctx.moveTo(cx - m.ax * (m.amp + p.w / 2), cy - m.ay * (m.amp + p.h / 2));
      ctx.lineTo(cx + m.ax * (m.amp + p.w / 2), cy + m.ay * (m.amp + p.h / 2));
      ctx.stroke();
    }
    ctx.setLineDash([]);
  }

  function drawSpikes(p, x, y) {
    const s = p.spk, L = 7;
    ctx.fillStyle = '#ece8f2'; ctx.strokeStyle = '#3b2f3f'; ctx.lineWidth = 1.4; ctx.lineJoin = 'round';
    ctx.beginPath();
    const teeth = (x0, y0, x1, y1, ox, oy) => {
      const len = Math.hypot(x1 - x0, y1 - y0), n = Math.max(1, Math.round(len / 9));
      for (let i = 0; i < n; i++) {
        const t0 = i / n, t1 = (i + 1) / n, tm = (t0 + t1) / 2;
        ctx.moveTo(lerp(x0, x1, t0), lerp(y0, y1, t0));
        ctx.lineTo(lerp(x0, x1, tm) + ox * L, lerp(y0, y1, tm) + oy * L);
        ctx.lineTo(lerp(x0, x1, t1), lerp(y0, y1, t1));
      }
    };
    if (s & SPK_T) teeth(x, y, x + p.w, y, 0, -1);
    if (s & SPK_B) teeth(x, y + p.h, x + p.w, y + p.h, 0, 1);
    if (s & SPK_L) teeth(x, y, x, y + p.h, -1, 0);
    if (s & SPK_R) teeth(x + p.w, y, x + p.w, y + p.h, 1, 0);
    ctx.fill(); ctx.stroke();
  }

  function drawPlat(p) {
    const col = PLAT[p.type] || PLAT.stone;
    let x = p.x, y = p.y;
    if (p.crT > 0) { x += (Math.random() - 0.5) * 2.4; y += (Math.random() - 0.5) * 1.2; }
    const w = p.w, h = p.h;
    let sq = 0;
    if (p.squish) { sq = p.squish; p.squish = Math.max(0, p.squish - 0.08); }
    const yy = y + sq * 4, hh = h - sq * 4;
    const rr = Math.min(6, w / 2, hh / 2);
    if (p.spk) drawSpikes(p, x, y);
    ctx.fillStyle = col.dark; rrect(x, yy + 3, w, hh, rr); ctx.fill();
    ctx.fillStyle = p.spk === 15 ? '#7a3442' : col.base; rrect(x, yy, w, hh, rr); ctx.fill();
    if (hh >= 12 && p.spk !== 15) { ctx.fillStyle = col.top; rrect(x + 2, yy + 2, w - 4, Math.min(5, hh * 0.3), 3); ctx.fill(); }
    if (p.type === 'stone' && p.spk !== 15 && w * h > 600) {
      ctx.fillStyle = 'rgba(70,50,35,0.22)';
      const n = Math.min(10, Math.floor(w * h / 700));
      for (let i = 0; i < n; i++) circle(x + 4 + hrand(p.id * 13 + i) * (w - 8), yy + 8 + hrand(p.id * 17 + i) * Math.max(1, hh - 12), 1.2 + hrand(p.id + i) * 1.6);
    } else if (p.type === 'ice') {
      ctx.strokeStyle = 'rgba(255,255,255,0.75)'; ctx.lineWidth = 2;
      ctx.beginPath();
      for (let i = 10; i < w + hh; i += 26) { ctx.moveTo(x + Math.min(i, w - 3), yy + Math.max(3, i - w + 3)); ctx.lineTo(x + Math.max(3, i - hh + 3), yy + Math.min(i, hh - 3)); }
      ctx.stroke();
    } else if (p.type === 'bounce') {
      ctx.strokeStyle = 'rgba(255,255,255,0.85)'; ctx.lineWidth = 2;
      ctx.beginPath();
      for (let i = 10; i < w - 6; i += 14) { ctx.moveTo(x + i - 4, yy + hh * 0.7); ctx.lineTo(x + i, yy + hh * 0.35); ctx.lineTo(x + i + 4, yy + hh * 0.7); }
      ctx.stroke();
    } else if (p.type === 'crumble') {
      ctx.strokeStyle = 'rgba(40,22,10,0.6)'; ctx.lineWidth = 1.4;
      ctx.beginPath();
      for (let i = 0; i < 3; i++) {
        const cx = x + (i + 0.5) * w / 3 + (hrand(p.id + i) - 0.5) * 8;
        ctx.moveTo(cx, yy + 2); ctx.lineTo(cx + 4, yy + hh * 0.5); ctx.lineTo(cx - 2, yy + hh - 2);
      }
      ctx.stroke();
    }
    if (p.mv) {
      ctx.fillStyle = col.dark;
      circle(x + 6, yy + hh / 2, 2); circle(x + w - 6, yy + hh / 2, 2);
    }
    if (p.decals.length) {
      ctx.save(); rrect(x, yy, w, hh, rr); ctx.clip();
      for (const d of p.decals) drawDecal(x + d.x, yy + d.y, d);
      ctx.restore();
    }
    ctx.lineWidth = 2; ctx.strokeStyle = col.dark; rrect(x, yy, w, hh, rr); ctx.stroke();
  }

  function drawDecal(x, y, d) {
    ctx.fillStyle = d.c; ctx.globalAlpha = 0.92;
    circle(x, y, d.r * 0.75);
    for (let i = 0; i < 6; i++) {
      const a = hrand(d.s + i) * 6.283, dist = d.r * (0.7 + hrand(d.s + i + 9) * 0.7), r = d.r * (0.16 + hrand(d.s + i + 17) * 0.24);
      circle(x + Math.cos(a) * dist, y + Math.sin(a) * dist, r);
    }
    ctx.globalAlpha = 0.35; ctx.fillStyle = '#fff';
    circle(x - d.r * 0.25, y - d.r * 0.25, d.r * 0.18);
    ctx.globalAlpha = 1;
  }

  function drawGems(top, bot) {
    for (const g of level.gems) {
      if (g.got || g.y < top || g.y > bot) continue;
      const x = g.x, y = g.y + Math.sin(now * 3 + g.ph) * 3, s = 7;
      ctx.fillStyle = 'rgba(120,240,255,0.16)'; circle(x, y, 13);
      ctx.beginPath(); ctx.moveTo(x, y - s * 1.3); ctx.lineTo(x + s, y); ctx.lineTo(x, y + s * 1.3); ctx.lineTo(x - s, y); ctx.closePath();
      ctx.fillStyle = '#4fe3f7'; ctx.fill(); ctx.lineWidth = 1.5; ctx.strokeStyle = '#0b6f88'; ctx.stroke();
      ctx.beginPath(); ctx.moveTo(x, y - s * 1.3); ctx.lineTo(x + s * 0.45, y); ctx.lineTo(x, y + s * 0.2); ctx.lineTo(x - s * 0.45, y); ctx.closePath();
      ctx.fillStyle = 'rgba(255,255,255,0.7)'; ctx.fill();
    }
  }

  function pointBlocked(x, y) {
    for (const p of level.plats) {
      if (p.fall) continue;
      if (x > p.x - R * 0.7 && x < p.x + p.w + R * 0.7 && y > p.y - R * 0.7 && y < p.y + p.h + R * 0.7) return true;
    }
    return false;
  }

  function drawAim() {
    if (!drag || P.dead || (state !== 'play' && state !== 'menu')) return;
    const a = curAim();
    if (!a || a.pow <= 0) return;
    const ready = P.st === 'stuck';
    const sp = VMIN + (VMAX - VMIN) * a.pow;
    let vx = a.dx * sp, vy = a.dy * sp, x = P.x, y = P.y;
    if (ready) { vx += P.att.p.vx * 0.6; vy += P.att.p.vy * 0.6; }
    const dt = 1 / 60;
    ctx.fillStyle = '#fff';
    for (let i = 1; i <= 20; i++) {
      vy += GRAV * dt; x += vx * dt; y += vy * dt;
      if (x < R) { x = R; vx = -vx * 0.6; }
      if (x > W - R) { x = W - R; vx = -vx * 0.6; }
      if (i > 2 && pointBlocked(x, y)) break;
      if (i % 2 === 0) { ctx.globalAlpha = (1 - i / 22) * (ready ? 0.95 : 0.3); circle(x, y, 3.3 - i * 0.09); }
    }
    ctx.globalAlpha = 1;
    ctx.lineWidth = 3; ctx.lineCap = 'round';
    ctx.strokeStyle = a.pow > 0.97 ? '#ffd23f' : ready ? 'rgba(255,255,255,0.85)' : 'rgba(255,255,255,0.3)';
    ctx.beginPath(); ctx.arc(P.x, P.y, R + 9, -Math.PI / 2, -Math.PI / 2 + a.pow * Math.PI * 2); ctx.stroke();
  }

  function drawBlob() {
    const pts = blob.pts, s = skin();
    if (P.st === 'stuck' && P.att && P.att.drip > 0.5) {
      const d = P.att.drip, top = P.y - d - R, w = Math.max(2.5, 9 - d * 0.4);
      ctx.fillStyle = s.base; ctx.strokeStyle = s.dark; ctx.lineWidth = 1.6;
      ctx.beginPath(); ctx.moveTo(P.x - w - 2, top); ctx.quadraticCurveTo(P.x - w * 0.4, top + (d + R) * 0.55, P.x - w, P.y - R * 0.4);
      ctx.lineTo(P.x + w, P.y - R * 0.4); ctx.quadraticCurveTo(P.x + w * 0.4, top + (d + R) * 0.55, P.x + w + 2, top); ctx.closePath(); ctx.fill(); ctx.stroke();
    }
    let mx = 0, my = 0;
    for (const p of pts) { mx += p.x; my += p.y; }
    mx /= BN; my /= BN;
    ctx.beginPath();
    const a0 = pts[BN - 1], b0 = pts[0];
    ctx.moveTo((a0.x + b0.x) / 2, (a0.y + b0.y) / 2);
    for (let i = 0; i < BN; i++) { const a = pts[i], c = pts[(i + 1) % BN]; ctx.quadraticCurveTo(a.x, a.y, (a.x + c.x) / 2, (a.y + c.y) / 2); }
    ctx.closePath();
    const g = ctx.createRadialGradient(mx - 5, my - 7, 2, mx, my, R * 1.7);
    g.addColorStop(0, s.light); g.addColorStop(0.45, s.base); g.addColorStop(1, s.dark);
    ctx.fillStyle = g; ctx.fill();
    ctx.lineWidth = 2.2; ctx.strokeStyle = s.dark; ctx.stroke();
    ctx.fillStyle = 'rgba(255,255,255,0.55)';
    ctx.beginPath(); ctx.ellipse(mx - 5.5, my - 7.5, 4.2, 2.6, -0.6, 0, 6.283); ctx.fill();
    // face
    const lx = blob.lx, ly = blob.ly;
    const fx = mx + lx * 1.5, fy = my + ly * 1.2;
    const blink = blob.blink > 0 ? 0.15 : 1;
    const a = P.st === 'stuck' ? curAim() : null;
    const scared = lava.on && lava.y - P.y < 110;
    for (const sx of [-4.8, 4.8]) {
      ctx.fillStyle = '#fff';
      ctx.beginPath(); ctx.ellipse(fx + sx, fy - 2.5, 3.6, 4.2 * blink, 0, 0, 6.283); ctx.fill();
      ctx.lineWidth = 1; ctx.strokeStyle = s.dark; ctx.stroke();
      if (blink === 1) { ctx.fillStyle = '#1b1020'; circle(fx + sx + lx * 1.4, fy - 2.5 + ly * 1.6, scared ? 1.4 : 2.1); }
    }
    ctx.strokeStyle = '#1b1020'; ctx.fillStyle = '#1b1020'; ctx.lineWidth = 1.4; ctx.lineCap = 'round';
    const my2 = fy + 4.8;
    if (scared || (P.st === 'air' && P.vy > 650)) {
      ctx.beginPath(); ctx.moveTo(fx - 3, my2 + 0.5);
      for (let i = 1; i <= 4; i++) ctx.lineTo(fx - 3 + i * 1.5, my2 + (i % 2 ? -0.8 : 0.5));
      ctx.stroke();
    } else if (P.st === 'air') {
      ctx.beginPath(); ctx.ellipse(fx, my2 + 0.5, 1.6, 2, 0, 0, 6.283); ctx.fill();
    } else if (a && a.pow > 0.55) {
      ctx.beginPath(); ctx.moveTo(fx - 2.6, my2); ctx.lineTo(fx + 2.6, my2); ctx.stroke();
    } else {
      ctx.beginPath(); ctx.arc(fx, my2 - 1.6, 2.6, 0.2 * Math.PI, 0.8 * Math.PI); ctx.stroke();
    }
  }

  function drawParticles() {
    for (const p of parts) {
      const t = p.life / p.max;
      ctx.globalAlpha = Math.min(1, t * 1.6);
      ctx.fillStyle = p.c;
      circle(p.x, p.y, p.r * (0.35 + 0.65 * t));
    }
    ctx.globalAlpha = 1;
  }

  function drawLava() {
    const ly = lava.y, bottom = cam.y + viewH + 40;
    if (ly > bottom) return;
    const gl = ctx.createLinearGradient(0, ly - 110, 0, ly);
    gl.addColorStop(0, 'rgba(255,110,40,0)'); gl.addColorStop(1, 'rgba(255,110,40,0.35)');
    ctx.fillStyle = gl; ctx.fillRect(0, ly - 110, W, 110);
    ctx.beginPath(); ctx.moveTo(0, bottom);
    for (let x = 0; x <= W; x += 12) ctx.lineTo(x, ly + Math.sin(x * 0.045 + now * 2.2) * 4 + Math.sin(x * 0.11 - now * 3.1) * 2.5);
    ctx.lineTo(W, bottom); ctx.closePath();
    const g = ctx.createLinearGradient(0, ly - 6, 0, ly + 260);
    g.addColorStop(0, '#ffc14a'); g.addColorStop(0.12, '#ff6a1f'); g.addColorStop(0.55, '#c0200f'); g.addColorStop(1, '#5a0707');
    ctx.fillStyle = g; ctx.fill();
    ctx.strokeStyle = '#ffe49a'; ctx.lineWidth = 2.5;
    ctx.beginPath();
    for (let x = 0; x <= W; x += 12) {
      const y = ly + Math.sin(x * 0.045 + now * 2.2) * 4 + Math.sin(x * 0.11 - now * 3.1) * 2.5;
      if (x === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.stroke();
    ctx.fillStyle = 'rgba(255,200,90,0.5)';
    for (let i = 0; i < 6; i++) {
      const bx = hrand(i * 7.3) * W, ph = (now * (0.6 + hrand(i) * 0.6) + hrand(i * 3)) % 1;
      circle(bx, ly + 14 + (1 - ph) * 40, 2 + ph * 3);
    }
  }

  function drawPops() {
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.lineJoin = 'round';
    for (const p of pops) {
      const t = 1 - p.life / p.max, sc = t < 0.15 ? 0.6 + t / 0.15 * 0.5 : 1.1 - Math.min(0.1, (t - 0.15));
      ctx.globalAlpha = Math.min(1, p.life / p.max * 2.5);
      ctx.font = '700 ' + Math.round(p.size * sc) + 'px Fredoka, ui-rounded, system-ui, sans-serif';
      ctx.lineWidth = 4; ctx.strokeStyle = 'rgba(20,10,16,0.8)'; ctx.strokeText(p.text, p.x, p.y);
      ctx.fillStyle = p.c; ctx.fillText(p.text, p.x, p.y);
    }
    ctx.globalAlpha = 1; ctx.textAlign = 'left';
  }

  function drawHints() {
    ctx.font = '700 12px Fredoka, ui-rounded, system-ui, sans-serif';
    ctx.textBaseline = 'middle';
    for (const hn of hints) {
      if (hn.t <= 0 || hn.p.fall) continue;
      const p = hn.p, tw = ctx.measureText(hn.text).width + 18;
      const x = clamp(p.x + p.w / 2 - tw / 2, 4, W - tw - 4), y = p.y - ((p.spk & SPK_T) ? 34 : 26);
      ctx.globalAlpha = Math.min(1, hn.t * 2) * 0.95;
      ctx.fillStyle = '#fff4e2'; rrect(x, y - 11, tw, 22, 11); ctx.fill();
      ctx.beginPath(); ctx.moveTo(p.x + p.w / 2 - 5, y + 10); ctx.lineTo(p.x + p.w / 2 + 5, y + 10); ctx.lineTo(p.x + p.w / 2, y + 16); ctx.fill();
      ctx.fillStyle = '#21141b'; ctx.fillText(hn.text, x + 9, y + 0.5);
    }
    ctx.globalAlpha = 1;
  }

  function drawDanger() {
    if (!lava.on || P.dead || state !== 'play') return;
    const t = clamp(1 - (lava.y - P.y) / (viewH * 0.55), 0, 1);
    if (t <= 0) return;
    const g = ctx.createLinearGradient(0, viewH * 0.55, 0, viewH);
    g.addColorStop(0, 'rgba(255,60,20,0)'); g.addColorStop(1, 'rgba(255,60,20,' + (0.4 * t * (0.8 + 0.2 * Math.sin(now * 8))) + ')');
    ctx.fillStyle = g; ctx.fillRect(0, viewH * 0.55, W, viewH * 0.45);
  }

  function drawTutorial() {
    const show = (state === 'menu' || (state === 'play' && !started && save.runs < 2)) && !drag && !P.dead;
    if (!show) return;
    const t = (now % 2.4) / 2.4;
    const bx = P.x, by = P.y - cam.y;
    const pull = t < 0.15 ? 0 : t < 0.7 ? (t - 0.15) / 0.55 : 1;
    const e = 1 - Math.pow(1 - pull, 3);
    // Pull back: the finger moves down-left from above. Swipe: it moves up-right from below. Both fling up-right.
    const sw = save.aim === 'swipe';
    const ax = bx - 44, ay = by - 64, sx = sw ? ax - 40 : ax, sy = sw ? ay + 58 : ay;
    const fx = sw ? sx + e * 40 : sx - e * 40, fy = sw ? sy - e * 58 : sy + e * 58;
    const al = t > 0.78 ? Math.max(0, 1 - (t - 0.78) / 0.12) : 1;
    ctx.globalAlpha = al * 0.9;
    ctx.strokeStyle = 'rgba(255,255,255,0.6)'; ctx.lineWidth = 2; ctx.setLineDash([4, 5]);
    ctx.beginPath(); ctx.moveTo(sx, sy); ctx.lineTo(fx, fy); ctx.stroke(); ctx.setLineDash([]);
    // dotted preview, up and right
    let dx = 40, dy = -58; const l = Math.hypot(dx, dy); dx /= l; dy /= l;
    const sp = VMIN + (VMAX - VMIN) * e * 0.8;
    let vx = dx * sp, vy = dy * sp, x = bx, y = by;
    ctx.fillStyle = '#fff';
    if (e > 0.05) for (let i = 1; i <= 16; i++) { vy += GRAV / 60; x += vx / 60; y += vy / 60; if (i % 2 === 0) circle(x, y, 3 - i * 0.1); }
    ctx.fillStyle = '#fff4e2'; circle(fx, fy, 11);
    ctx.strokeStyle = '#21141b'; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(fx, fy, 11, 0, 6.283); ctx.stroke();
    ctx.fillStyle = 'rgba(255,255,255,0.35)'; circle(fx, fy, 17 + Math.sin(now * 6) * 1.5);
    ctx.globalAlpha = 1;
  }

  function drawDragUI() {
    if (!drag || (state !== 'play' && state !== 'menu')) return;
    const r = canvas.getBoundingClientRect();
    const sx = (drag.sx - r.left) / scale, sy = (drag.sy - r.top) / scale, x = (drag.x - r.left) / scale, y = (drag.y - r.top) / scale;
    ctx.globalAlpha = 0.45;
    ctx.strokeStyle = '#fff'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(sx, sy, 9, 0, 6.283); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(sx, sy); ctx.lineTo(x, y); ctx.stroke();
    ctx.fillStyle = '#fff'; circle(x, y, 5);
    ctx.globalAlpha = 1;
  }

  // ---------- UI ----------
  let bannerQ = [], bannerBusy = 0;
  function banner(big, small) { bannerQ.push([big, small]); if (!bannerBusy) nextBanner(); }
  function nextBanner() {
    const b = bannerQ.shift();
    if (!b) { bannerBusy = 0; return; }
    bannerBusy = 1;
    ui.bBig.textContent = b[0]; ui.bSmall.textContent = b[1];
    ui.banner.classList.remove('show'); void ui.banner.offsetWidth; ui.banner.classList.add('show');
    setTimeout(nextBanner, 1300);
  }
  let toastT = 0;
  function toast(text) {
    ui.toast.textContent = text;
    ui.toast.classList.add('show');
    clearTimeout(toastT);
    toastT = setTimeout(() => ui.toast.classList.remove('show'), 2600);
  }
  function tip(key, text) { if (save.tips[key]) return; save.tips[key] = 1; persist(); toast(text); }

  function show(el, on) { el.classList.toggle('hidden', !on); }

  const AIM_INFO = {
    auto: 'Drag back and let go, like a slingshot. On ceilings and walls, pull any way: GLOOP always jumps away from the surface.',
    classic: 'Strict slingshot: GLOOP always flies opposite your pull. On a ceiling you pull up to drop off.',
    swipe: 'Swipe the way you want to fly. On a ceiling, swipe down to drop off.',
  };
  function refreshSettings() {
    document.querySelectorAll('#sAim button').forEach(b => { const on = b.dataset.aim === save.aim; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); });
    ui.sAimInfo.textContent = AIM_INFO[save.aim];
    ui.sSound.textContent = save.mute ? 'Off' : 'On'; ui.sSound.classList.toggle('on', !save.mute);
    ui.sHaptic.textContent = save.haptics ? 'On' : 'Off'; ui.sHaptic.classList.toggle('on', save.haptics);
    const hint = save.aim === 'swipe' ? 'Swipe to fling' : 'Drag back, release to fling';
    ui.hint.textContent = hint; ui.mhint.textContent = hint;
  }
  function openSettings() { refreshSettings(); show(ui.settings, true); }
  function refreshMenu() {
    ui.mGems.textContent = save.gems;
    ui.mEndless.classList.toggle('on', mode === 'endless');
    ui.mDaily.classList.toggle('on', mode === 'daily');
    ui.mEndless.setAttribute('aria-pressed', mode === 'endless');
    ui.mDaily.setAttribute('aria-pressed', mode === 'daily');
    ui.mDaily.textContent = 'Daily #' + dailyNum();
    const st = streakNow();
    ui.mDaily.dataset.streak = st > 1 ? st : '';
    const b = bestForMode();
    ui.mBest.textContent = mode === 'daily'
      ? (b ? 'Today\u2019s best: ' + b + 'm' : 'Same tower for everyone today')
      : (b ? 'Best: ' + b + 'm' : 'How high can you climb?');
    if (mode === 'daily' && streakNow() > 1) ui.mBest.textContent += ' \u00b7 ' + streakNow() + '-day streak';
    const sk = SKINS[viewSkin], owned = save.owned.includes(viewSkin);
    ui.skName.textContent = sk.name;
    ui.skBuy.classList.toggle('hidden', owned);
    ui.skBuy.disabled = !owned && save.gems < sk.price;
    ui.skPrice.textContent = sk.price;
    ui.skState.textContent = owned ? (viewSkin === save.skin ? 'Equipped' : '') : (save.gems < sk.price ? 'Need ' + (sk.price - save.gems) + ' more' : '');
    ui.muteBtn.classList.toggle('off', save.mute);
    ui.muteBtn.setAttribute('aria-label', save.mute ? 'Sound off' : 'Sound on');
  }

  function toMenu() {
    state = 'menu';
    viewSkin = save.skin;
    newWorld();
    show(ui.menu, true); ui.menu.classList.remove('away');
    show(ui.hud, false); show(ui.over, false); show(ui.pause, false);
    ui.hint.classList.remove('show');
    refreshMenu();
  }

  function startRun() {
    if (!save.owned.includes(viewSkin)) viewSkin = save.skin;
    state = 'play';
    show(ui.menu, false); show(ui.over, false); show(ui.pause, false); show(ui.hud, true);
    ui.hNum.textContent = maxH; ui.gNum.textContent = runGems;
    const b = bestForMode();
    ui.hBest.textContent = b ? (mode === 'daily' ? 'Today ' : 'Best ') + b + 'm' : (mode === 'daily' ? 'Daily #' + dailyNum() : '');
    ui.hint.classList.toggle('show', !started && save.runs < 2);
  }

  function retry() { newWorld(); startRun(); }

  function nextSkinGoal() {
    let best = null;
    for (let i = 0; i < SKINS.length; i++) if (!save.owned.includes(i) && (!best || SKINS[i].price < best.price)) best = Object.assign({ i }, SKINS[i]);
    return best;
  }

  function gameOver() {
    state = 'over';
    Sound.setRumble(0);
    const bonus = Math.floor(maxH / 10), earned = runGems + bonus;
    save.gems += earned; save.runs++;
    let isBest = false, prev;
    if (mode === 'daily') {
      const d = todayStr();
      if (save.daily.d !== d) save.daily = { d, best: 0, tries: 0 };
      save.daily.tries++;
      if (save.streak.d !== d) {
        const y = new Date(); y.setDate(y.getDate() - 1);
        const yd = y.getFullYear() + '-' + String(y.getMonth() + 1).padStart(2, '0') + '-' + String(y.getDate()).padStart(2, '0');
        save.streak = { d, n: save.streak.d === yd ? save.streak.n + 1 : 1 };
        if (save.streak.n > 1) setTimeout(() => toast(save.streak.n + '-day Daily streak!'), 700);
      }
      prev = save.daily.best;
      if (maxH > save.daily.best) { save.daily.best = maxH; isBest = true; }
    } else {
      prev = save.best;
      if (maxH > save.best) { save.best = maxH; isBest = true; }
    }
    persist();
    ui.oTitle.textContent = deathCause === 'lava' ? 'MELTED!' : 'SPIKED!';
    ui.oNum.textContent = maxH;
    ui.oZone.textContent = ZONES[zoneAt(maxH)].name + (mode === 'daily' ? ' \u00b7 Daily #' + dailyNum() : '');
    ui.oNew.classList.toggle('hidden', !(isBest && maxH > 0));
    ui.oBest.textContent = isBest ? (prev ? 'Previous best ' + prev + 'm' : 'First climb!') : 'Best ' + (mode === 'daily' ? save.daily.best : save.best) + 'm';
    ui.oGems.textContent = '+' + earned;
    ui.oGemsNote.textContent = runGems + ' collected + ' + bonus + ' height bonus';
    const goal = nextSkinGoal();
    if (goal) {
      show(ui.oNext, true);
      ui.oNextName.textContent = goal.name;
      ui.oNextBar.style.width = Math.min(100, save.gems / goal.price * 100) + '%';
      ui.oNextTxt.textContent = save.gems >= goal.price ? 'Ready to unlock!' : save.gems + ' / ' + goal.price;
      ui.oNextDot.style.background = goal.rainbow ? 'conic-gradient(#ff6b6b,#ffd23f,#8fe03a,#45c4ff,#a273ff,#ff6b6b)' : goal.base;
    } else show(ui.oNext, false);
    ui.copyBox.classList.add('hidden');
    show(ui.hud, false);
    show(ui.over, true);
    ui.over.classList.add('lock');
    setTimeout(() => ui.over.classList.remove('lock'), 550);
    if (isBest && maxH > 0) Sound.sfx.best();
  }

  function shareText() {
    const zi = zoneAt(maxH);
    let sq = '';
    for (let i = 0; i <= zi; i++) sq += ZONE_SQ[i];
    const head = mode === 'daily' ? 'GLOOP Daily #' + dailyNum() : 'GLOOP';
    const stk = mode === 'daily' && save.streak.n > 1 ? ' \u00b7 ' + save.streak.n + '-day streak' : '';
    return head + stk + '\n' + sq + ' ' + maxH + 'm\nReached ' + ZONES[zi].name + ', ' + (deathCause === 'lava' ? 'then the lava got me.' : 'then I hit the spikes.') + '\nCan you climb higher?';
  }

  function copyResult() {
    const text = shareText();
    const fallback = () => {
      ui.copyBox.classList.remove('hidden');
      ui.copyText.value = text;
      ui.copyText.focus(); ui.copyText.select();
      toast('Select the text and copy it');
    };
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(() => toast('Copied! Paste it anywhere'), fallback);
      } else fallback();
    } catch (e) { fallback(); }
  }

  function buySkin() {
    const sk = SKINS[viewSkin];
    if (save.owned.includes(viewSkin) || save.gems < sk.price) return;
    save.gems -= sk.price; save.owned.push(viewSkin); save.skin = viewSkin;
    persist();
    Sound.sfx.buy(); buzz([10, 30, 10]);
    const s = skin();
    for (let i = 0; i < 30; i++) { const a = Math.random() * 6.283, v = rnd(100, 320); spawn(P.x, P.y, Math.cos(a) * v, Math.sin(a) * v - 120, rnd(2, 4), rnd(0.6, 1), i % 2 ? s.base : '#fff4e2', 1); }
    refreshMenu();
  }

  function cycleSkin(d) {
    viewSkin = (viewSkin + d + SKINS.length) % SKINS.length;
    if (save.owned.includes(viewSkin)) { save.skin = viewSkin; persist(); }
    Sound.sfx.click();
    refreshMenu();
  }

  function setPause(on) {
    if (on && state === 'play' && !P.dead) { state = 'paused'; drag = null; show(ui.pause, true); Sound.setRumble(0); }
    else if (!on && state === 'paused') { state = 'play'; show(ui.pause, false); last = 0; }
  }

  // ---------- input ----------
  function bindInput() {
    canvas.addEventListener('pointerdown', e => {
      Sound.init();
      if (state !== 'play' && state !== 'menu') return;
      if (drag || P.dead) return;
      drag = { id: e.pointerId, sx: e.clientX, sy: e.clientY, x: e.clientX, y: e.clientY };
      try { canvas.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
      if (state === 'menu') ui.menu.classList.add('away');
      ui.hint.classList.remove('show');
      if (state === 'play' && P.st === 'air') tip('buffer', 'Aim mid-air, then let go as you land');
      e.preventDefault();
    });
    canvas.addEventListener('pointermove', e => {
      if (drag && e.pointerId === drag.id) { drag.x = e.clientX; drag.y = e.clientY; }
    });
    const end = e => {
      if (!drag || e.pointerId !== drag.id) return;
      drag.x = e.clientX; drag.y = e.clientY;
      const raw = pullVec(drag);
      drag = null;
      let launched = false;
      if (!P.dead && (state === 'menu' || state === 'play')) {
        if (P.st === 'stuck') launched = launch(raw);
        else if (Math.hypot(raw.dx, raw.dy) > DEAD) buffer = { raw, t: 0.14 };
      }
      if (state === 'menu') { if (launched) startRun(); else ui.menu.classList.remove('away'); }
    };
    canvas.addEventListener('pointerup', end);
    canvas.addEventListener('pointercancel', e => {
      if (drag && e.pointerId === drag.id) { drag = null; if (state === 'menu') ui.menu.classList.remove('away'); }
    });
    document.addEventListener('pointerdown', () => Sound.init(), { capture: true });
    document.addEventListener('keydown', e => {
      if (e.key === 'Escape' && !ui.settings.classList.contains('hidden')) { show(ui.settings, false); refreshMenu(); return; }
      if (e.key === 'Escape' || e.key === 'p') { if (state === 'play') setPause(true); else if (state === 'paused') setPause(false); }
      if ((e.key === 'Enter' || e.key === ' ') && state === 'over' && !ui.over.classList.contains('lock')) { e.preventDefault(); retry(); }
    });
    document.addEventListener('visibilitychange', () => { if (document.hidden) setPause(true); });
    window.addEventListener('resize', resize);
    const click = (id, fn) => $(id).addEventListener('click', e => { Sound.init(); Sound.sfx.click(); fn(e); });
    click('mEndless', () => { if (mode !== 'endless') { mode = 'endless'; newWorld(); refreshMenu(); } });
    click('mDaily', () => { if (mode !== 'daily') { mode = 'daily'; newWorld(); refreshMenu(); } });
    $('skPrev').addEventListener('click', () => { Sound.init(); cycleSkin(-1); });
    $('skNext').addEventListener('click', () => { Sound.init(); cycleSkin(1); });
    $('skBuy').addEventListener('click', () => { Sound.init(); buySkin(); });
    click('muteBtn', () => { save.mute = !save.mute; Sound.setMuted(save.mute); persist(); refreshMenu(); });
    click('pauseBtn', () => setPause(true));
    click('pResume', () => setPause(false));
    click('pRestart', () => { show(ui.pause, false); retry(); });
    click('pMenu', toMenu);
    click('setBtn', () => openSettings());
    click('pSettings', () => openSettings());
    click('sDone', () => { show(ui.settings, false); refreshMenu(); });
    document.querySelectorAll('#sAim button').forEach(b => b.addEventListener('click', () => {
      Sound.init(); Sound.sfx.click(); save.aim = b.dataset.aim; persist(); refreshSettings();
    }));
    click('sSound', () => { save.mute = !save.mute; Sound.setMuted(save.mute); persist(); refreshSettings(); refreshMenu(); });
    click('sHaptic', () => { save.haptics = !save.haptics; persist(); refreshSettings(); buzz(12); });
    click('oRetry', () => { if (!ui.over.classList.contains('lock')) retry(); });
    click('oMenu', toMenu);
    click('oShare', copyResult);
  }

  // ---------- install / native ----------
  let installEvt = null;
  function setupPlatform() {
    if (NATIVE) {
      try { if (PLUG.StatusBar) PLUG.StatusBar.hide(); } catch (e) { /* ignore */ }
      if (PLUG.App) {
        PLUG.App.addListener('backButton', () => {
          if (!ui.settings.classList.contains('hidden')) { show(ui.settings, false); refreshMenu(); }
          else if (state === 'play') setPause(true);
          else if (state === 'paused') setPause(false);
          else if (state === 'over') toMenu();
          else PLUG.App.exitApp();
        });
        PLUG.App.addListener('pause', () => setPause(true));
      }
      return;
    }
    if ('serviceWorker' in navigator && !IN_FRAME && (location.protocol === 'https:' || /^(localhost|127\.0\.0\.1)$/.test(location.hostname))) {
      navigator.serviceWorker.register('sw.js').catch(() => { /* offline cache is optional */ });
    }
    if (IN_FRAME || STANDALONE) return;
    window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); installEvt = e; show(ui.installBtn, true); });
    window.addEventListener('appinstalled', () => { installEvt = null; show(ui.installBtn, false); toast('Installed! GLOOP is on your home screen'); });
    if (IOS) show(ui.installBtn, true);
    ui.installBtn.addEventListener('click', () => {
      Sound.init(); Sound.sfx.click();
      if (installEvt) {
        installEvt.prompt();
        Promise.resolve(installEvt.userChoice).catch(() => {}).then(() => { installEvt = null; show(ui.installBtn, false); });
      } else if (IOS) show(ui.iosHelp, true);
    });
    $('iosOk').addEventListener('click', () => { Sound.sfx.click(); show(ui.iosHelp, false); });
  }

  function resize() {
    const r = app.getBoundingClientRect();
    cw = r.width; ch = r.height;
    dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round(cw * dpr); canvas.height = Math.round(ch * dpr);
    scale = cw / W; viewH = ch / scale;
    maxDrag = clamp(cw * 0.3, 90, 140);
    if (state === 'menu') cam.y = -viewH * FLOOR_VIEW;
  }

  function frame(ts) {
    requestAnimationFrame(frame);
    const t = ts / 1000;
    let dt = last ? t - last : 1 / 60;
    last = t; now = t;
    if (dt > 0.05) dt = 0.05;
    if (dt <= 0) return;
    frameN++;
    update(dt);
    render();
  }

  // ---------- boot ----------
  function boot(data) {
    save = loadSave(data || {});
    viewSkin = save.skin;
    Sound.setMuted(save.mute);
    app = $('app'); canvas = $('c'); ctx = canvas.getContext('2d');
    ['hud', 'hNum', 'hBest', 'gNum', 'menu', 'mGems', 'mEndless', 'mDaily', 'mBest', 'skName', 'skBuy', 'skPrice', 'skState',
      'muteBtn', 'over', 'oTitle', 'oNum', 'oZone', 'oNew', 'oBest', 'oGems', 'oGemsNote', 'oNext', 'oNextName', 'oNextBar', 'oNextTxt',
      'oNextDot', 'copyBox', 'copyText', 'pause', 'toast', 'banner', 'bBig', 'bSmall', 'hint', 'installBtn', 'iosHelp', 'settings', 'sAimInfo', 'sSound', 'sHaptic', 'mhint'].forEach(id => { ui[id] = $(id); });
    bindInput();
    setupPlatform();
    refreshSettings();
    resize();
    toMenu();
    requestAnimationFrame(frame);
    // test hook for automated playtests
    window.__gloop = {
      get state() { return state; }, get P() { return P; }, get level() { return level; }, get lava() { return lava; },
      get maxH() { return maxH; }, get cam() { return cam; }, get viewH() { return viewH; },
      fling(dx, dy) { if (state === 'menu') { if (launch({ dx, dy })) startRun(); return true; } return launch({ dx, dy }); },
      advance(sec, onFrame) { // step the game synchronously (for automated playtests)
        const n = Math.round(sec * 60);
        for (let i = 0; i < n; i++) { now += 1 / 60; frameN++; update(1 / 60); if (onFrame && onFrame() === false) break; }
        render();
      },
      setMode(m) { mode = m; toMenu(); }
    };
  }

  const hot = window.claude && window.claude.hot;
  if (hot && hot.snapshot) { try { hot.snapshot(() => ({ save })); } catch (e) { /* ignore */ } }
  if (hot && hot.ready) hot.ready(boot); else boot((hot && hot.data) || {});
})();
