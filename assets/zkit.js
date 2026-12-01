// Zenith film kit: one small software 3D world shared by every scene, drawn on Canvas 2D.
// Pure functions of their arguments: no clock, no randomness, no DOM writes outside the ctx you pass.
(function () {
  const C = {
    ink: '#0D0E11', ink2: '#1B1C21', ink3: '#2A2B31', cream: '#F6F4EE', sand: '#E4DFD2',
    vermilion: '#F4552E', vermilionDeep: '#B8391C', peach: '#FFDCC4',
    teal: '#19E0B0', tealDeep: '#067A5F', berry: '#E3156F', berryDeep: '#97084A',
    amber: '#FFC145', violet: '#7B5CFF', violetDeep: '#4A2FC4',
  };
  // top / lit side / shaded side / glyph
  const SKIN = {
    stone: ['#FBF9F4', '#DDD7C8', '#B4AD9C', '#0D0E11'],
    teal: ['#7CF3D6', '#19E0B0', '#0AA27D', '#053D30'],
    vermilion: ['#FF8A66', '#F4552E', '#B8391C', '#3A0E04'],
    berry: ['#FF5C9D', '#E3156F', '#97084A', '#37001A'],
    amber: ['#FFE09A', '#FFC145', '#D9961B', '#4A2E00'],
    violet: ['#A48FFF', '#7B5CFF', '#4A2FC4', '#150A45'],
    ink: ['#3A3B43', '#24252B', '#15161A', '#F6F4EE'],
    cream: ['#FFFFFF', '#F6F4EE', '#CFC9BA', '#0D0E11'],
  };
  const mixHex = (a, b, t) => {
    const p = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
    const A = p(a), B = p(b);
    return '#' + A.map((v, i) => Math.round(v + (B[i] - v) * t).toString(16).padStart(2, '0')).join('');
  };
  const skinMix = (a, b, t) => SKIN[a].map((c, i) => mixHex(c, SKIN[b][i], Math.max(0, Math.min(1, t))));
  const rad = Math.PI / 180;

  // Camera orbiting a target. pitch 90 = straight overhead (the zenith). World: x right, y up, z away.
  // At pitch 90 and yaw 0, world +z is screen up, so the plan view matches the product's System Map.
  function cam({ target = [0, 0, 0], dist = 22, pitch = 35, yaw = 0, roll = 0, fov = 32, w = 1920, h = 1080, cx = w / 2, cy = h / 2 }) {
    const p = pitch * rad, y = yaw * rad, r = roll * rad;
    const f = [Math.sin(y) * Math.cos(p), -Math.sin(p), Math.cos(y) * Math.cos(p)];
    const rt = [Math.cos(y), 0, -Math.sin(y)];
    const up = [f[1] * rt[2] - f[2] * rt[1], f[2] * rt[0] - f[0] * rt[2], f[0] * rt[1] - f[1] * rt[0]];
    const eye = [0, 1, 2].map((i) => target[i] - f[i] * dist);
    const F = h / 2 / Math.tan((fov * rad) / 2);
    const cr = Math.cos(r), sr = Math.sin(r);
    return {
      eye, f, F,
      view: (q) => {
        const d = [q[0] - eye[0], q[1] - eye[1], q[2] - eye[2]];
        return [d[0] * rt[0] + d[1] * rt[1] + d[2] * rt[2], d[0] * up[0] + d[1] * up[1] + d[2] * up[2], d[0] * f[0] + d[1] * f[1] + d[2] * f[2]];
      },
      // returns [screenX, screenY, depth, pixelsPerWorldUnit]
      project(q) {
        const v = this.view(q), z = Math.max(v[2], 0.05), k = F / z;
        const X = v[0] * k, Y = -v[1] * k;
        return [cx + X * cr - Y * sr, cy + X * sr + Y * cr, v[2], k];
      },
    };
  }

  // ---- shapes: arrays of [x,z] (counter-clockwise seen from above) -------------------------
  // Finer curves when the film is drawn above 1080p, so no facets show.
  const Q = (window.__FILM_CANVAS_SCALE ?? 1) > 1 ? 2.5 : 1;
  function roundRect(w, d, r = 0.2, n = 5) {
    n = Math.round(n * Q);
    const o = [], x = w / 2 - r, z = d / 2 - r;
    [[x, -z, -90], [x, z, 0], [-x, z, 90], [-x, -z, 180]].forEach(([cx, cz, a]) => {
      for (let i = 0; i <= n; i++) { const t = (a + (90 * i) / n) * rad; o.push([cx + r * Math.cos(t), cz + r * Math.sin(t)]); }
    });
    return o;
  }
  function circle(r, n = 36) { n = Math.round((n * Q) / 4) * 4; return Array.from({ length: n }, (_, i) => [r * Math.cos((i * 2 * Math.PI) / n), r * Math.sin((i * 2 * Math.PI) / n)]); }
  function gear(r, teeth = 8, depth = 0.16) {
    const o = [], n = teeth * 4;
    for (let i = 0; i < n; i++) { const t = ((i - 0.5) * 2 * Math.PI) / n, rr = i % 4 < 2 ? r : r * (1 - depth * 1.6); o.push([rr * Math.cos(t), rr * Math.sin(t)]); }
    return o;
  }
  // The real Shift Register symbol, two pieces, in its 32-unit box. y grows downward in this box.
  const MARK = { upper: [[3, 4], [29, 4], [21, 12], [3, 12]], lower: [[20, 14], [29, 14], [15, 28], [3, 28], [11, 20], [14, 20]] };
  const LETTERS = [
    'M2 20H42V27L14 52H42V60H2V53L30 28H2Z',
    'M51 40C51 27 59 19 71 19C85 19 91 29 91 43H60C61 50 65 54 72 54C78 54 82 51 85 48L91 53C86 59 80 62 71 62C59 62 51 54 51 40ZM60 36H82C81 29 77 26 71 26C65 26 61 30 60 36Z',
    'M102 20H110V26C114 21 118 19 125 19C136 19 142 26 142 37V60H133V38C133 30 130 27 124 27C116 27 111 32 111 40V60H102Z',
    'M154 20H163V60H154ZM154 5H165L163 13H154Z',
    'M179 9H188V20H202V28H188V46C188 52 190 54 194 54H202V60C200 61 196 62 193 62C183 62 179 57 179 47V28H172V20H179Z',
    'M213 4H222V26C226 21 230 19 237 19C248 19 254 26 254 37V60H245V38C245 30 242 27 236 27C228 27 222 32 222 40V60H213Z',
  ];

  // ---- display list -------------------------------------------------------------------------
  function list(camera) { return { cam: camera, faces: [] }; }
  /* prism: extrude a ground polygon from y0 to y1.
     o: { skin:'teal' | [top,lit,shade,glyph], alpha, x, z, y, ry (deg), tiltX, tiltZ (deg, about the block base), scale, ghost:true (dashed outline, faint fill), bias } */
  function xform(o, x, y, z) {
    const s = o.scale ?? 1; x *= s; y *= s; z *= s;
    const a = (o.ry ?? 0) * rad, c = Math.cos(a), n = Math.sin(a);
    [x, z] = [x * c - z * n, x * n + z * c];
    if (o.tiltZ) { const t = o.tiltZ * rad, ct = Math.cos(t), st = Math.sin(t); [x, y] = [x * ct - y * st, x * st + y * ct]; }
    if (o.tiltX) { const t = o.tiltX * rad, ct = Math.cos(t), st = Math.sin(t); [y, z] = [y * ct - z * st, y * st + z * ct]; }
    return [x + (o.x ?? 0), y + (o.y ?? 0), z + (o.z ?? 0)];
  }
  function push(L, pts, fill, o, extra = {}) {
    const P = pts.map((q) => L.cam.project(q));
    if (P.some((p) => p[2] < 0.2)) return;
    let area = 0, depth = 0;
    P.forEach((p, i) => { const q = P[(i + 1) % P.length]; area += p[0] * q[1] - q[0] * p[1]; depth += p[2]; });
    L.faces.push({ P, fill, area, depth: depth / P.length + (o.bias ?? 0), alpha: o.alpha ?? 1, ghost: o.ghost, line: o.line, ...extra });
  }
  function prism(L, poly, y0, y1, o = {}) {
    const skin = Array.isArray(o.skin) ? o.skin : SKIN[o.skin ?? 'stone'];
    const n = poly.length;
    const lo = poly.map(([x, z]) => xform(o, x, y0, z)), hi = poly.map(([x, z]) => xform(o, x, y1, z));
    const start = L.faces.length;
    // The object sorts as one group (its own faces are back-face culled), so neighbours never interleave.
    let gx = 0, gy = 0, gz = 0; [...lo, ...hi].forEach((q) => { gx += q[0]; gy += q[1]; gz += q[2]; });
    const m = 2 * n, gd = L.cam.view([gx / m, gy / m, gz / m])[2] + (o.bias ?? 0);
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const ex = hi[j][0] - hi[i][0], ez = hi[j][2] - hi[i][2];
      const len = Math.hypot(ex, ez) || 1;
      const nx = ez / len, nz = -ex / len; // outward normal for CCW-from-above polygons in x,z
      const lit = Math.pow(Math.max(0, Math.min(1, 0.5 + 0.5 * (nx * -0.75 - nz * 0.5))), 1.35);
      const base = mixHex(skin[2], skin[1], lit);
      push(L, [lo[i], lo[j], hi[j], hi[i]], base, { ...o, bias: 0 }, { side: true, gd });
    }
    push(L, [...hi], skin[0], { ...o, bias: 0 }, { top: true, gd });
    push(L, [...lo].reverse(), skin[2], { ...o, bias: 0 }, { top: true, gd });
    for (let i = start; i < L.faces.length; i++) L.faces[i].g = start;
  }
  // Flat polygon lying on (or above) the ground.
  function decal(L, poly, y, color, o = {}) {
    push(L, poly.map(([x, z]) => xform(o, x, y, z)), color, o, { decal: true, gd: L.cam.view(xform(o, 0, y, 0))[2] + (o.bias ?? 0), g: -1 - L.faces.length });
  }
  function paint(ctx, L) {
    const vis = L.faces.filter((f) => f.decal || f.area < 0);
    vis.sort((a, b) => (b.gd - a.gd) || (a.g - b.g) || (b.depth - a.depth));
    for (const f of vis) {
      ctx.globalAlpha = f.alpha * (f.ghost ? 0.2 : 1);
      ctx.beginPath(); f.P.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1]))); ctx.closePath();
      ctx.fillStyle = f.fill; ctx.fill();
      if (f.ghost) {
        ctx.globalAlpha = f.alpha; ctx.setLineDash([16, 11]); ctx.lineWidth = 4; ctx.lineCap = 'round'; ctx.strokeStyle = f.line ?? f.fill;
        if (f.top) ctx.stroke(); ctx.setLineDash([]);
      } else { ctx.lineWidth = 1.2; ctx.lineJoin = 'round'; ctx.strokeStyle = f.fill; ctx.stroke(); }
    }
    ctx.globalAlpha = 1;
  }

  // ---- the city: the product's own example system, laid out like its System Map --------------
  // routes on the left, services in the middle, resources on the right.
  const NODES = {
    route: { x: -6.2, z: 0, h: 1.0, label: 'app.example.com' },
    api: { x: 0, z: 2.1, h: 3.1, label: 'upload-api' },
    worker: { x: 0, z: -2.1, h: 2.2, label: 'process-worker' },
    uploads: { x: 6.2, z: 3.6, h: 1.5, label: 'uploads' },
    results: { x: 6.2, z: 0, h: 2.0, label: 'results' },
    jobs: { x: 6.2, z: -3.6, h: 1.4, label: 'process-jobs' },
  };
  const LINKS = [['route', 'api'], ['api', 'uploads'], ['api', 'results'], ['api', 'jobs'], ['worker', 'jobs'], ['worker', 'uploads'], ['worker', 'results']];
  const PROPOSED = { nodes: ['worker', 'jobs'], links: [['api', 'jobs'], ['worker', 'jobs'], ['worker', 'uploads'], ['worker', 'results']] };

  /* node(L, 'api', { skin, alpha, ghost, y, grow (0..1 height), x, z, tiltX, tiltZ, scale, dx, dz })
     Silhouettes are fixed: route = ring gate, api = tower with a raised cap, worker = gear, uploads = crate, results = stacked drum, jobs = three slabs. */
  function node(L, id, o = {}) {
    const N = NODES[id], g = o.grow ?? 1;
    if (g <= 0.001) return;
    const b = { skin: 'teal', ...o, x: (o.x ?? N.x) + (o.dx ?? 0), z: (o.z ?? N.z) + (o.dz ?? 0) };
    const h = N.h * g, s = Array.isArray(b.skin) ? b.skin : SKIN[b.skin];
    const inner = [s[3], mixHex(s[3], s[2], 0.35), mixHex(s[3], s[2], 0.2), s[3]];
    if (id === 'route') { prism(L, circle(1.15), 0, h, b); prism(L, circle(0.66), h, h + 0.02, { ...b, skin: inner, bias: -0.6 }); prism(L, circle(0.3), h, h + 0.45 * g, { ...b, bias: -1 }); }
    if (id === 'api') { prism(L, roundRect(2.3, 2.3, 0.35), 0, h, b); prism(L, roundRect(1.5, 1.5, 0.25), h, h + 0.5 * g, { ...b, bias: -1.2 }); }
    if (id === 'worker') { prism(L, gear(1.35, 8), 0, h, b); prism(L, circle(0.5, 28), h, h + 0.35 * g, { ...b, skin: inner, bias: -1 }); }
    if (id === 'uploads') { prism(L, roundRect(2.2, 2.2, 0.18), 0, h, b); prism(L, roundRect(2.45, 2.45, 0.2), h, h + 0.3 * g, { ...b, bias: -0.7 }); prism(L, roundRect(0.9, 0.28, 0.12), h + 0.3 * g, h + 0.34 * g, { ...b, skin: inner, bias: -1.4 }); }
    if (id === 'results') [0, 1, 2].forEach((k) => prism(L, circle(1.2), (h / 3) * k, (h / 3) * (k + 1) - 0.1 * g, { ...b, bias: -0.35 * k }));
    if (id === 'jobs') [-1, 0, 1].forEach((k) => prism(L, roundRect(0.62, 2.2, 0.2), 0, h * (1 - 0.18 * Math.abs(k)), { ...b, x: b.x + k * 0.82 * (o.scale ?? 1) }));
  }
  // Curved ground cable between two nodes: t0..t1 draws part of it. Returns points for dots.
  function linkPoints(a, b, n = 28, pos = {}) {
    const A = { ...NODES[a], ...(pos[a] ?? {}) }, B = { ...NODES[b], ...(pos[b] ?? {}) };
    return Array.from({ length: n + 1 }, (_, i) => {
      const t = i / n, s = t * t * (3 - 2 * t);
      return [A.x + (B.x - A.x) * t, 0.03, A.z + (B.z - A.z) * s];
    });
  }
  function link(ctx, camera, a, b, o = {}) {
    const pts = linkPoints(a, b, 28, o.pos).map((q) => camera.project([q[0], q[1] + (o.lift ?? 0), q[2]]));
    const i0 = Math.floor((o.t0 ?? 0) * 28), i1 = Math.ceil((o.t1 ?? 1) * 28);
    ctx.globalAlpha = o.alpha ?? 1; ctx.strokeStyle = o.color ?? C.teal; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    if (o.dash) ctx.setLineDash(o.dash === true ? [18, 14] : o.dash);
    ctx.lineDashOffset = o.dashOffset ?? 0;
    ctx.beginPath();
    for (let i = Math.max(0, i0); i <= Math.min(28, i1); i++) { const p = pts[i]; if (p[2] < 0.2) continue; i === i0 ? ctx.moveTo(p[0], p[1]) : ctx.lineTo(p[0], p[1]); }
    ctx.lineWidth = (o.width ?? 0.13) * pts[14][3]; ctx.stroke(); ctx.setLineDash([]); ctx.globalAlpha = 1;
  }
  // A pulse travelling a cable, u in 0..1.
  function dot(ctx, camera, a, b, u, o = {}) {
    if (u < 0 || u > 1) return;
    const A = linkPoints(a, b, 60, o.pos), q = A[Math.round(u * 60)], p = camera.project([q[0], 0.1, q[2]]);
    if (p[2] < 0.2) return;
    ctx.globalAlpha = o.alpha ?? 1; ctx.fillStyle = o.color ?? C.cream; ctx.beginPath(); ctx.arc(p[0], p[1], (o.r ?? 0.17) * p[3], 0, 7); ctx.fill(); ctx.globalAlpha = 1;
  }
  // Rounded ground plate with a fine dot grid (the System Map's grid).
  function ground(ctx, camera, o = {}) {
    const w = o.w ?? 19, d = o.d ?? 12.5;
    ctx.fillStyle = o.color ?? C.ink2; ctx.globalAlpha = o.alpha ?? 1; ctx.beginPath();
    roundRect(w, d, 1.2, 8).forEach(([x, z], i) => { const p = camera.project([x + (o.x ?? 0), 0, z + (o.z ?? 0)]); i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1]); });
    ctx.closePath(); ctx.fill();
    ctx.fillStyle = o.dot ?? C.ink3;
    for (let x = -w / 2 + 0.9; x < w / 2 - 0.5; x += 0.9) for (let z = -d / 2 + 0.9; z < d / 2 - 0.5; z += 0.9) {
      const p = camera.project([x + (o.x ?? 0), 0.01, z + (o.z ?? 0)]); if (p[2] < 0.2) continue;
      ctx.beginPath(); ctx.arc(p[0], p[1], Math.max(0.8, 0.035 * p[3]), 0, 7); ctx.fill();
    }
    ctx.globalAlpha = 1;
  }
  /* 2D mark. cx,cy = centre, size = px height of the 32-unit box.
     shift = out-of-register offset in units along the diagonal seam (0 = registered, +- = apart). */
  function mark(ctx, cx, cy, size, o = {}) {
    const k = size / 32, s = o.shift ?? 0;
    const draw = (poly, color, dx, dy) => {
      ctx.fillStyle = color; ctx.beginPath();
      poly.forEach(([x, y], i) => { const X = cx + (x - 16 + dx) * k, Y = cy + (y - 16 + dy) * k; i ? ctx.lineTo(X, Y) : ctx.moveTo(X, Y); });
      ctx.closePath(); ctx.fill();
    };
    ctx.globalAlpha = o.alpha ?? 1;
    draw(MARK.upper, o.upper ?? o.color ?? C.vermilion, -s, 0);
    draw(MARK.lower, o.lower ?? o.color ?? C.vermilion, s, 0);
    ctx.globalAlpha = 1;
  }
  // The mark as two extruded slabs lying on the ground plane (read correctly from overhead, yaw 0).
  function markSlabs(L, o = {}) {
    const k = (o.size ?? 8) / 32;
    [['upper', -1], ['lower', 1]].forEach(([n, dir]) => {
      const poly = MARK[n].map(([x, y]) => [(x - 16 + dir * (o.shift ?? 0)) * k, -(y - 16) * k]).reverse();
      prism(L, poly, 0, o.h ?? 0.9, { skin: o[n] ?? o.skin ?? 'vermilion', x: o.x, z: o.z, y: (o.y ?? 0) + (n === 'upper' ? o.yUpper ?? 0 : o.yLower ?? 0), alpha: o.alpha, ghost: n === 'upper' ? o.ghostUpper : o.ghostLower });
    });
  }
  // Drawn brand lettering "zenith" (256 x 66 units). letter(i) lets you place each glyph.
  function word(ctx, x, y, height, color, per) {
    const k = height / 66;
    LETTERS.forEach((d, i) => {
      const m = per ? per(i) : {}; ctx.save(); ctx.globalAlpha = m.alpha ?? 1; ctx.translate(x + (m.dx ?? 0), y + (m.dy ?? 0)); ctx.scale(k, k);
      ctx.fillStyle = m.color ?? color; ctx.fill(new Path2D(d), 'evenodd'); ctx.restore();
    });
    ctx.globalAlpha = 1;
  }
  // The eight-point zenith star (used in the product's own sky).
  function star(ctx, x, y, r, color, o = {}) {
    ctx.save(); ctx.translate(x, y); ctx.rotate((o.rot ?? 0) * rad); ctx.globalAlpha = o.alpha ?? 1; ctx.fillStyle = color; ctx.beginPath();
    for (let i = 0; i < 8; i++) { const R = i % 2 ? r * 0.42 : r, a = (i * Math.PI) / 4 - Math.PI / 2, b = a + Math.PI / 8; ctx[i ? 'lineTo' : 'moveTo'](Math.cos(a) * R, Math.sin(a) * R); ctx.lineTo(Math.cos(b) * r * 0.13, Math.sin(b) * r * 0.13); }
    ctx.closePath(); ctx.fill(); ctx.restore(); ctx.globalAlpha = 1;
  }
  /* Gimbal, flat and chunky, the product's companion. state colour = eyes + ring accent.
     o: { color, face:'#25262C', spin (deg), look:[-1..1,-1..1], blink 0..1, align 0..1 (1 = rings concentric) } */
  function gimbal(ctx, x, y, r, o = {}) {
    const col = o.color ?? C.violet, al = o.align ?? 0, sp = (o.spin ?? 0) * rad;
    ctx.save(); ctx.translate(x, y); ctx.lineCap = 'round';
    const ring = (rx, ry, rot, w, c, a0 = 0, a1 = Math.PI * 2) => { ctx.beginPath(); ctx.ellipse(0, 0, rx, ry, rot, a0, a1); ctx.lineWidth = w; ctx.strokeStyle = c; ctx.stroke(); };
    const sq = (v) => v + (1 - v) * al;
    ring(r * 0.82, r * 0.82 * sq(0.55 + 0.25 * Math.sin(sp)), -0.5 + sp * 0.5, r * 0.07, o.ring ?? '#8E93A0');
    ring(r, r, 0, r * 0.1, col, -0.9 + sp * 0.35, 4.3 + sp * 0.35);
    ctx.beginPath(); ctx.arc(Math.cos(-0.9 + sp * 0.35) * r, Math.sin(-0.9 + sp * 0.35) * r, r * 0.1, 0, 7); ctx.fillStyle = col; ctx.fill();
    ctx.fillStyle = o.face ?? '#25262C'; ctx.beginPath(); ctx.roundRect(-r * 0.5, -r * 0.42, r, r * 0.84, r * 0.36); ctx.fill();
    ctx.fillStyle = C.ink; ctx.beginPath(); ctx.roundRect(-r * 0.39, -r * 0.3, r * 0.78, r * 0.6, r * 0.26); ctx.fill();
    const [lx, ly] = o.look ?? [0, 0], eh = r * 0.26 * (1 - (o.blink ?? 0) * 0.9);
    ctx.fillStyle = col; [-1, 1].forEach((s) => { ctx.beginPath(); ctx.roundRect(s * r * 0.17 - r * 0.06 + lx * r * 0.08, -eh / 2 + ly * r * 0.06, r * 0.12, eh, r * 0.05); ctx.fill(); });
    ctx.restore();
  }
  // Deterministic hash 0..1
  const hash = (i) => { const s = Math.sin(i * 127.1 + 311.7) * 43758.5453; return s - Math.floor(s); };
  const ease = {
    out: (t) => 1 - Math.pow(1 - t, 3), expo: (t) => (t >= 1 ? 1 : 1 - Math.pow(2, -10 * t)), io: (t) => (t < 0.5 ? 8 * t ** 4 : 1 - Math.pow(-2 * t + 2, 4) / 2),
    inn: (t) => t * t * t, back: (t) => 1 + 2.4 * Math.pow(t - 1, 3) + 1.4 * Math.pow(t - 1, 2),
    bounce: (t) => { const n = 7.5625, d = 2.75; if (t < 1 / d) return n * t * t; if (t < 2 / d) return n * (t -= 1.5 / d) * t + 0.75; if (t < 2.5 / d) return n * (t -= 2.25 / d) * t + 0.9375; return n * (t -= 2.625 / d) * t + 0.984375; },
  };
  // seg(t,a,b,ease): 0 before a, 1 after b.
  const seg = (t, a, b, e = ease.io) => e(Math.max(0, Math.min(1, (t - a) / (b - a))));
  const lerp = (a, b, t) => a + (b - a) * t;
  window.ZK = { C, SKIN, NODES, LINKS, PROPOSED, MARK, LETTERS, mixHex, skinMix, cam, roundRect, circle, gear, list, prism, decal, paint, node, link, linkPoints, dot, ground, mark, markSlabs, word, star, gimbal, hash, ease, seg, lerp };
})();
