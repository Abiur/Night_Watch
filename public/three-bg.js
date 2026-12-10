'use strict';
/* Night Watch 3D background — offline canvas-2D perspective engine (no CDN / WebGL / deps).
   Flicker-free by design: constant alphas, no hue cycling, no full-screen glow pulses.
   Colour changes are smoothly interpolated; decisions trigger a soft expanding ring only. */
(() => {
  const canvas = document.getElementById('nw-canvas'); if (!canvas) return;
  const ctx = canvas.getContext('2d', { alpha: true }); if (!ctx) return;
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let w = 0, h = 0, dpr = 1, raf = 0, last = 0, t = 0, enabled = true, mode = 'idle', pulse = 0, speed = 1, speedT = 1;
  let mx = 0, my = 0, tx = 0, ty = 0;
  const PAL = { idle: [56, 189, 248], compile: [34, 211, 238], approve: [16, 185, 129], hold: [245, 158, 11], decline: [239, 68, 68], error: [239, 68, 68] };
  let cur = PAL.idle.slice();
  const rgb = (c, a) => 'rgba(' + (c[0] | 0) + ',' + (c[1] | 0) + ',' + (c[2] | 0) + ',' + a + ')';

  // geometry: icosahedron (wireframe) + inner octahedron + 3 orbit rings + starfield
  const P = (1 + Math.sqrt(5)) / 2;
  const ico = [[-1, P, 0], [1, P, 0], [-1, -P, 0], [1, -P, 0], [0, -1, P], [0, 1, P], [0, -1, -P], [0, 1, -P], [P, 0, -1], [P, 0, 1], [-P, 0, -1], [-P, 0, 1]]
    .map(v => { const l = Math.hypot(...v); return v.map(x => x / l); });
  const icoE = []; for (let i = 0; i < 12; i++) for (let j = i + 1; j < 12; j++) { const d = Math.hypot(ico[i][0] - ico[j][0], ico[i][1] - ico[j][1], ico[i][2] - ico[j][2]); if (d < 1.1) icoE.push([i, j]); }
  const oct = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
  const octE = []; for (let i = 0; i < 6; i++) for (let j = i + 1; j < 6; j++) if (i >> 1 !== j >> 1) octE.push([i, j]);
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const stars = Array.from({ length: 120 }, () => ({ x: rnd() * 2 - 1, y: rnd() * 2 - 1, z: rnd(), s: .4 + rnd() * 1.2 }));

  function resize() {
    dpr = Math.min(devicePixelRatio || 1, 1.75); w = innerWidth; h = innerHeight;
    canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
    canvas.style.width = w + 'px'; canvas.style.height = h + 'px'; ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  function pulseMode(s) {
    mode = String(s || 'idle').toLowerCase(); if (!PAL[mode]) mode = 'idle';
    pulse = 1; speedT = mode === 'approve' ? 2.2 : mode === 'decline' || mode === 'error' ? 1.8 : mode === 'compile' ? 1.6 : mode === 'hold' ? .45 : 1;
  }
  const rotY = (v, a) => { const c = Math.cos(a), s = Math.sin(a); return [v[0] * c + v[2] * s, v[1], -v[0] * s + v[2] * c]; };
  const rotX = (v, a) => { const c = Math.cos(a), s = Math.sin(a); return [v[0], v[1] * c - v[2] * s, v[1] * s + v[2] * c]; };
  const rotZ = (v, a) => { const c = Math.cos(a), s = Math.sin(a); return [v[0] * c - v[1] * s, v[0] * s + v[1] * c, v[2]]; };
  function proj(v, cx, cy, R) { const d = 3.4, k = d / (d - v[2]); return { x: cx + v[0] * R * k, y: cy + v[1] * R * k, z: v[2], k }; }

  function draw(ts) {
    if (!enabled) { raf = 0; return; }
    raf = requestAnimationFrame(draw);
    const dt = Math.min(50, ts - (last || ts)); last = ts;
    const step = reduce ? 0 : dt * .001;
    speed += (speedT - speed) * .03; speedT += (1 - speedT) * .012;
    t += step * speed; mx += (tx - mx) * .05; my += (ty - my) * .05; pulse = Math.max(0, pulse - dt / 1600);
    const tgt = PAL[mode]; for (let i = 0; i < 3; i++) cur[i] += (tgt[i] - cur[i]) * .05;
    ctx.clearRect(0, 0, w, h);
    const sp = window.nwScroll || 0, m = Math.min(w, h);
    const cx = w * .5 + mx * 30, cy = h * (.40 - sp * .10) + my * 20, R = m * .26;

    // starfield (parallax, constant alpha → no twinkle)
    for (const s of stars) {
      const z = (s.z + t * .018) % 1, px = w * .5 + (s.x + mx * .05) * w * .62 * (.4 + z), py = h * .5 + (s.y + my * .05) * h * .62 * (.4 + z);
      ctx.fillStyle = rgb(cur, .10 + z * .22); ctx.beginPath(); ctx.arc(px, py, s.s * (.4 + z), 0, 6.283); ctx.fill();
    }
    // perspective floor grid — smooth infinite scroll
    const hz = h * .62; ctx.save(); ctx.beginPath(); ctx.rect(0, hz, w, h - hz); ctx.clip();
    ctx.lineWidth = 1;
    for (let i = 0; i < 16; i++) {
      const f = ((i + (t * .35) % 1) / 16), y = hz + Math.pow(f, 2.2) * (h - hz);
      ctx.strokeStyle = rgb(cur, .05 + f * .14); ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke();
    }
    for (let i = -14; i <= 14; i++) { ctx.strokeStyle = rgb(cur, .09); ctx.beginPath(); ctx.moveTo(w * .5 + i * w * .02 + mx * 12, hz); ctx.lineTo(w * .5 + i * w * .16, h); ctx.stroke(); }
    ctx.restore();
    // horizon line
    const hg = ctx.createLinearGradient(0, 0, w, 0); hg.addColorStop(0, rgb(cur, 0)); hg.addColorStop(.5, rgb(cur, .35)); hg.addColorStop(1, rgb(cur, 0));
    ctx.strokeStyle = hg; ctx.beginPath(); ctx.moveTo(0, hz); ctx.lineTo(w, hz); ctx.stroke();

    // ground shadow under the object
    const sh = ctx.createRadialGradient(cx, hz + 8, 0, cx, hz + 8, R * 1.2); sh.addColorStop(0, rgb(cur, .16)); sh.addColorStop(1, rgb(cur, 0));
    ctx.save(); ctx.translate(0, hz + 8); ctx.scale(1, .16); ctx.translate(0, -(hz + 8)); ctx.fillStyle = sh; ctx.beginPath(); ctx.arc(cx, hz + 8, R * 1.2, 0, 6.283); ctx.fill(); ctx.restore();

    const ay = t * .45 + mx * .5, ax = .35 + Math.sin(t * .25) * .18 + my * .35, az = t * .12;
    const xf = (v, k) => rotX(rotZ(rotY(v, ay * k), az * k), ax);
    const scale = 1 + pulse * .06 * Math.sin(pulse * 3.14);

    // orbit rings (3D, tilted)
    for (let r = 0; r < 3; r++) {
      const pts = [], tilt = [1.15, .35, -.75][r], spin = t * (.3 + r * .12) * (r % 2 ? -1 : 1), rr = 1.55 + r * .22;
      for (let i = 0; i <= 72; i++) { const a = i / 72 * 6.283; let v = [Math.cos(a) * rr, 0, Math.sin(a) * rr]; v = rotX(rotY(v, spin), tilt); v = rotX(rotY(v, ay * .35), ax * .6); pts.push(proj(v, cx, cy, R * .78 * scale)); }
      ctx.lineWidth = 1; for (let i = 0; i < 72; i++) { const a = pts[i], b = pts[i + 1]; ctx.strokeStyle = rgb(cur, .07 + (a.z + 2) * .05); ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke(); }
      // satellite on the ring
      const sa = pts[Math.floor(((t * .12 * (r + 1)) % 1) * 72)]; ctx.fillStyle = rgb([200, 240, 255], .85); ctx.beginPath(); ctx.arc(sa.x, sa.y, 2.2 + sa.z * .6, 0, 6.283); ctx.fill();
    }
    // inner octahedron (counter-rotating)
    const o = oct.map(v => proj(rotX(rotY(v, -ay * 1.6), ax * 1.4), cx, cy, R * .52 * scale));
    ctx.lineWidth = 1.2; for (const [i, j] of octE) { ctx.strokeStyle = rgb(cur, .35 + (o[i].z + o[j].z) * .08); ctx.beginPath(); ctx.moveTo(o[i].x, o[i].y); ctx.lineTo(o[j].x, o[j].y); ctx.stroke(); }
    // icosahedron shell with depth-shaded edges + soft glow
    const v3 = ico.map(v => xf(v, 1)), p = v3.map(v => proj(v, cx, cy, R * scale));
    const core = ctx.createRadialGradient(cx, cy, 0, cx, cy, R * .9); core.addColorStop(0, rgb(cur, .18)); core.addColorStop(1, rgb(cur, 0));
    ctx.fillStyle = core; ctx.beginPath(); ctx.arc(cx, cy, R * .9, 0, 6.283); ctx.fill();
    // back faces dimmer, front faces brighter (painter order by depth)
    const edges = icoE.map(([i, j]) => ({ i, j, z: (v3[i][2] + v3[j][2]) / 2 })).sort((a, b) => a.z - b.z);
    ctx.shadowColor = rgb(cur, .9); ctx.shadowBlur = 8; ctx.lineWidth = 1.4;
    for (const e of edges) { ctx.strokeStyle = rgb(cur, .16 + (e.z + 1) * .30); ctx.beginPath(); ctx.moveTo(p[e.i].x, p[e.i].y); ctx.lineTo(p[e.j].x, p[e.j].y); ctx.stroke(); }
    ctx.shadowBlur = 0;
    for (let i = 0; i < 12; i++) { ctx.fillStyle = rgb([220, 245, 255], .35 + (v3[i][2] + 1) * .3); ctx.beginPath(); ctx.arc(p[i].x, p[i].y, 2 + (v3[i][2] + 1) * 1.3, 0, 6.283); ctx.fill(); }

    // decision ring: single soft expanding ring (no flashing fill)
    if (pulse > .01) {
      const k = 1 - pulse; ctx.lineWidth = 1 + 4 * pulse; ctx.strokeStyle = rgb(cur, pulse * .55);
      ctx.beginPath(); ctx.ellipse(cx, cy, R * (1 + k * 1.6), R * (1 + k * 1.6) * .38, 0, 0, 6.283); ctx.stroke();
      ctx.beginPath(); ctx.ellipse(cx, hz + 4, R * (.6 + k * 2.4), R * (.6 + k * 2.4) * .08, 0, 0, 6.283); ctx.lineWidth = 1 + 2 * pulse; ctx.stroke();
    }
  }
  const api = {
    pulse: pulseMode,
    setEnabled(v) { enabled = !!v; canvas.style.opacity = enabled ? '1' : '0'; if (enabled && !raf) { last = 0; raf = requestAnimationFrame(draw); } },
    get enabled() { return enabled }
  };
  window.nwFx = api; window.nwScene = { trigger: pulseMode, setEnabled: v => api.setEnabled(v), get enabled() { return enabled } };
  addEventListener('resize', resize, { passive: true });
  addEventListener('pointermove', e => { tx = (e.clientX / Math.max(1, w) - .5) * 1.2; ty = (e.clientY / Math.max(1, h) - .5) * .8; }, { passive: true });
  document.addEventListener('visibilitychange', () => { if (document.hidden) { cancelAnimationFrame(raf); raf = 0; } else if (enabled && !raf) { last = 0; raf = requestAnimationFrame(draw); } });
  resize(); raf = requestAnimationFrame(draw);
})();
