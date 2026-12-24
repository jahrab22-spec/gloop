/* GLOOP level generator.
   Deterministic from a seed, so the Daily Tower is identical for every player.
   World units: 360 wide, y grows downward, the start floor's top is y = 0. 20 units = 1 metre. */
(function () {
  'use strict';
  const W = 360, UPM = 20;
  const SPK_T = 1, SPK_B = 2, SPK_L = 4, SPK_R = 8;

  function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

  function create(seed) {
    const rand = mulberry32(seed);
    const r = (a, b) => a + (b - a) * rand();
    const ri = (a, b) => Math.floor(r(a, b + 1));
    const chance = p => rand() < p;
    const L = { plats: [], gems: [], top: 0, n: 0, last: -1, seed, nextId: 0 };

    // ---- helpers ----
    function reach(p) { return p.mv ? p.mv.amp : 0; }
    function overlaps(x, y, w, h, m) {
      const ps = L.plats;
      for (let i = ps.length - 1, k = 0; i >= 0 && k < 30; i--, k++) {
        const p = ps[i], ex = p.mv ? reach(p) * p.mv.ax : 0, ey = p.mv ? reach(p) * p.mv.ay : 0;
        if (x < p.bx + p.w + ex + m && x + w + m > p.bx - ex && y < p.by + p.h + ey + m && y + h + m > p.by - ey) return true;
      }
      return false;
    }
    function add(x, y, w, h, type, o) {
      o = o || {};
      const mv = o.mv || null;
      if (mv) {
        const ex = mv.ax * mv.amp;
        x = clamp(x, ex + 4, W - w - ex - 4);
      }
      const p = {
        id: L.nextId++, x, y, w, h, bx: x, by: y, type: type || 'stone',
        spk: o.spk || 0, mv, vx: 0, vy: 0, decals: [], crT: -1, fall: false, fvy: 0
      };
      L.plats.push(p);
      return p;
    }
    function gem(x, y) { L.gems.push({ x: clamp(x, 18, W - 18), y, got: false, ph: rand() * 6.28 }); }
    function gapY(d) { return r(100, 145) + 42 * d; }
    function pickType(hm, d) {
      const w = {
        stone: 1,
        crumble: hm > 35 ? 0.12 + 0.3 * d : 0,
        ice: hm > 70 ? 0.1 + 0.3 * d : 0,
        bounce: hm > 110 ? 0.05 + 0.08 * d : 0
      };
      let tot = 0;
      for (const k in w) tot += w[k];
      let x = rand() * tot;
      for (const k in w) { x -= w[k]; if (x <= 0) return k; }
      return 'stone';
    }

    // ---- patterns: each builds upward from L.top and leaves L.top at its highest perch ----
    function pLedges(hm, d, easy) {
      const n = ri(3, 5);
      let side = chance(0.5);
      for (let i = 0; i < n; i++) {
        const w = easy ? r(110, 150) : r(80, 130) - 35 * d;
        const y = L.top - (easy ? r(95, 125) : gapY(d));
        const x = side ? r(0, W * 0.5 - w * 0.4) : r(W * 0.5 - w * 0.6, W - w);
        const type = easy ? 'stone' : pickType(hm, d);
        let mv = null;
        if (!easy && hm > 45 && type !== 'crumble' && chance(0.18 * d + 0.04)) {
          mv = { ax: 1, ay: 0, amp: r(30, 70), spd: r(0.8, 1.5) + 0.6 * d, ph: r(0, 6.28) };
        }
        add(clamp(x, 0, W - w), y, w, 16, type, { mv });
        if (chance(0.55)) gem(r(30, W - 30), y - r(45, 90));
        L.top = y;
        side = !side;
      }
    }

    function pPillars(hm, d) {
      const n = ri(2, 3);
      let side = chance(0.5);
      for (let i = 0; i < n; i++) {
        const h = r(150, 225), w = 22;
        const bottom = L.top - r(30, 70);
        const top = bottom - h;
        const x = side ? r(36, 120) : r(W - 120 - w, W - 36 - w);
        let spk = 0;
        if (hm > 60 && chance(0.4 * d)) spk = chance(0.5) ? SPK_L : SPK_R;
        add(x, top, w, h, 'stone', { spk });
        if (chance(0.65)) gem(W / 2 + r(-50, 50), top + h * r(0.2, 0.5));
        L.top = top + 30;
        side = !side;
      }
      L.top -= 20;
    }

    function pFloaters(hm, d) {
      const n = ri(4, 6);
      let y = L.top;
      for (let i = 0; i < n; i++) {
        y -= r(72, 108) + 22 * d;
        const w = r(36, 54), x = r(8, W - 8 - w);
        const t = hm > 35 && chance(0.35 * d + 0.05) ? 'crumble' : hm > 70 && chance(0.18 * d) ? 'ice' : 'stone';
        add(x, y, w, ri(16, 22), t);
        if (chance(0.5)) gem(x + w / 2 + r(-70, 70), y - r(30, 60));
      }
      L.top = y;
    }

    function pMovers(hm, d) {
      const n = ri(2, 3);
      for (let i = 0; i < n; i++) {
        const y = L.top - gapY(d);
        const w = r(66, 92) - 16 * d;
        const vertical = chance(0.25);
        const mv = vertical
          ? { ax: 0, ay: 1, amp: r(25, 45), spd: r(1, 1.8) + 0.6 * d, ph: r(0, 6.28) }
          : { ax: 1, ay: 0, amp: r(50, 105), spd: r(0.9, 1.5) + 0.8 * d, ph: r(0, 6.28) };
        add(W / 2 - w / 2 + r(-30, 30), y, w, 16, hm > 70 && chance(0.25 * d) ? 'ice' : 'stone', { mv });
        if (chance(0.6)) gem(W / 2 + r(-90, 90), y - r(50, 80));
        L.top = y - (vertical ? mv.amp : 0);
      }
    }

    function pBounce(hm, d) {
      const y = L.top - r(80, 125);
      const w = 64, x = r(16, W - 16 - w);
      add(x, y, w, 14, 'bounce');
      for (let k = 1; k <= 3; k++) gem(x + w / 2, y - 62 * k);
      const ty = y - r(195, 230);
      const tw = r(84, 124);
      const tx = clamp(x + w / 2 + (chance(0.5) ? -1 : 1) * r(70, 120) - tw / 2, 0, W - tw);
      add(tx, ty, tw, 16, 'stone');
      if (hm > 60 && chance(0.5 * d + 0.15)) {
        const sx = clamp(x + w / 2 + (tx + tw / 2 < x + w / 2 ? 50 : -80), 0, W - 30);
        const sy = y - r(110, 140);
        if (!overlaps(sx, sy, 30, 30, 12)) add(sx, sy, 30, 30, 'stone', { spk: 15 });
      }
      L.top = ty;
    }

    function pGate(hm, d) {
      const ly = L.top - r(90, 125);
      const lw = r(72, 110), lx = r(0, W - lw);
      add(lx, ly, lw, 16, pickType(hm, d * 0.6));
      const gy = ly - r(125, 160);
      const gw = r(80, 102) - 22 * d;
      const gx = r(28, W - 28 - gw);
      const spk = chance(0.45 + 0.5 * d) ? SPK_B : 0;
      add(0, gy, gx, 18, 'stone', { spk });
      add(gx + gw, gy, W - (gx + gw), 18, 'stone', { spk });
      gem(gx + gw / 2, gy + 9);
      L.top = gy;
    }

    function pChimney(hm, d) {
      const sw = r(92, 122) - 10 * d, ww = 22;
      const sx = r(30, W - 30 - sw - ww * 2);
      let y = L.top - r(50, 85);
      const segs = ri(3, 4);
      for (let s = 0; s < segs; s++) {
        const sh = r(90, 125);
        y -= sh;
        const hazSide = s > 0 && chance(0.35 + 0.4 * d) ? ri(0, 1) : -1;
        const hazIce = hm < 100 || chance(0.5);
        for (let side = 0; side < 2; side++) {
          const x = side ? sx + ww + sw : sx;
          let type = 'stone', spk = 0;
          if (side === hazSide) {
            if (hazIce) type = 'ice';
            else spk = side ? SPK_L : SPK_R; // spikes on the inner face
          }
          add(x, y, ww, sh, type, { spk });
        }
        gem(sx + ww + sw / 2, y + sh * 0.5);
      }
      L.top = y + 20;
    }

    function pSpikeRun(hm, d) {
      const n = ri(2, 3);
      for (let i = 0; i < n; i++) {
        const y = L.top - gapY(d);
        const w = r(72, 112), x = r(0, W - w);
        add(x, y, w, 16, pickType(hm, d));
        const sy = y + r(45, 80);
        const sx = x + w / 2 < W / 2 ? r(W * 0.56, W - 40) : r(10, W * 0.44 - 30);
        if (!overlaps(sx, sy, 30, 30, 14)) add(sx, sy, 30, 30, 'stone', { spk: 15 });
        if (chance(0.5)) gem(clamp(sx + 15 + r(-40, 40), 20, W - 20), sy - 30);
        L.top = y;
      }
    }

    const PATTERNS = [pLedges, pPillars, pFloaters, pMovers, pBounce, pGate, pChimney, pSpikeRun];

    function nextPattern() {
      const hm = -L.top / UPM, d = clamp(hm / 450, 0, 1);
      let f = 0;
      if (L.n === 0 || L.n === 2) f = 0;
      else if (L.n === 1) f = 1;
      else {
        const wts = [
          3,
          1.4 + d,
          hm > 20 ? 1 + d : 0,
          hm > 45 ? 0.6 + 1.4 * d : 0,
          hm > 25 ? 0.7 + 0.8 * d : 0,
          hm > 90 ? 0.5 + 1.2 * d : 0,
          hm > 60 ? 0.5 + 1.2 * d : 0,
          hm > 60 ? 0.3 + 1.4 * d : 0
        ];
        if (L.last >= 0) wts[L.last] *= 0.15;
        let tot = 0;
        for (const x of wts) tot += x;
        let x = rand() * tot;
        for (let i = 0; i < wts.length; i++) { x -= wts[i]; if (x <= 0) { f = i; break; } }
      }
      PATTERNS[f](hm, d, L.n < 3);
      L.last = f;
      L.n++;
      if (L.n % 5 === 0) { // breather ledge
        const y = L.top - r(100, 140), w = r(150, 210);
        add(r(0, W - w), y, w, 18, 'stone');
        L.top = y;
      }
    }

    // start floor
    add(-40, 0, W + 80, 700, 'stone');
    L.top = 0;
    L.extend = function (yLimit) { let guard = 0; while (L.top > yLimit && guard++ < 50) nextPattern(); };
    return L;
  }

  window.Level = { create, SPK_T, SPK_B, SPK_L, SPK_R };
})();
