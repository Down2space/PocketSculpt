// PocketSculpt agent: runs inside the PocketSculpt page, driven by ps.mjs. Uses the app's own brushes,
// symmetry, undo, subdivision and normal-map baker, plus a few region tools made for working by landmarks.
window.PSA = (() => {
  const T = THREE, A = PS.agent, S = PS.S;
  const fromB64 = (s, C) => { const b = atob(s), u = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); return new C(u.buffer); };
  const toB64 = a => { const u = new Uint8Array(a.buffer, a.byteOffset, a.byteLength); let s = ''; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000)); return btoa(s); };
  const st = { front: 1, tex: [], renders: {}, low: null };
  const M = () => PS.M;

  // ---------------------------------------------------------------- loading
  async function load(d) {
    const g = new T.BufferGeometry(), pos = fromB64(d.pos, Float32Array);
    g.setAttribute('position', new T.BufferAttribute(pos, 3));
    if (d.nrm) g.setAttribute('normal', new T.BufferAttribute(fromB64(d.nrm, Float32Array), 3)); else g.computeVertexNormals();
    if (d.uv) g.setAttribute('uv', new T.BufferAttribute(fromB64(d.uv, Float32Array), 2));
    g.setIndex(new T.BufferAttribute(fromB64(d.idx, Uint32Array), 1));
    (d.groups || []).forEach(x => g.addGroup(x.start, x.count, x.materialIndex));
    const nm = Math.max(1, (d.groups || []).length ? Math.max(...d.groups.map(x => x.materialIndex)) + 1 : 1);
    const mats = Array.from({ length: nm }, () => A.makeMat('clay'));
    PS.setModel(g, mats, [], null, d.name || 'Character');
    PS.setMode('sculpt'); S.dyntopo = false;
    // textured look for renders
    st.tex = await Promise.all((d.mats || []).map(async m => { const mat = new T.MeshStandardMaterial({ color: new T.Color(...(m.color || [1, 1, 1])), roughness: 0.75, metalness: 0 });
      if (m.tex) { const img = new Image(); img.src = m.tex; await img.decode().catch(() => {}); const tx = new T.Texture(img); tx.flipY = false; tx.encoding = T.sRGBEncoding; tx.needsUpdate = true; mat.map = tx; } return mat; }));
    const P = M().geo.attributes.position.array; let same = P.length === pos.length; if (same) for (let i = 0; i < pos.length; i += 97) if (Math.abs(P[i] - pos[i]) > 1e-6) { same = false; break; }
    st.front = d.front || autoFront(); st.low = null; st.box = bbox();
    return { renderVerts: P.length / 3, meshVerts: M().topo.nw, tris: M().topo.nt, sameOrder: same, symX: M().symX || 0, front: st.front > 0 ? '+z' : '-z' };
  }
  function positions() { const g = M().geo; return { pos: toB64(g.attributes.position.array), nrm: toB64(g.attributes.normal.array), n: g.attributes.position.count }; }
  function setPositions(b64) { const p = fromB64(b64, Float32Array), t = M().topo; for (let v = 0; v < t.n; v++) { const w = t.vToW[v]; for (let a = 0; a < 3; a++) t.wPos[w * 3 + a] = p[v * 3 + a]; } A.writeAll(); M().gridDirty = true; return true; }

  // ---------------------------------------------------------------- geometry helpers
  function bbox() { const P = M().topo.wPos, n = M().topo.nw, b = [1e9, 1e9, 1e9, -1e9, -1e9, -1e9]; for (let i = 0; i < n; i++) for (let a = 0; a < 3; a++) { b[a] = Math.min(b[a], P[i * 3 + a]); b[a + 3] = Math.max(b[a + 3], P[i * 3 + a]); } return b; }
  function grid() { const m = M(); if (m.gridDirty) { m.grid.build(m.topo.wPos, m.topo.tris); m.gridDirty = false; } return m.grid; }
  function cast(o, d) { const h = grid().raycast(o, d); if (!h) return null; const p = o.map((x, i) => x + d[i] * h.t), R = M().topo.tris, P = M().topo.wPos, a = R[h.tri * 3] * 3, b = R[h.tri * 3 + 1] * 3, c = R[h.tri * 3 + 2] * 3;
    const n = new T.Vector3(P[b] - P[a], P[b + 1] - P[a + 1], P[b + 2] - P[a + 2]).cross(new T.Vector3(P[c] - P[a], P[c + 1] - P[a + 1], P[c + 2] - P[a + 2])).normalize(); if (n.dot(new T.Vector3(...d)) > 0) n.negate(); return { p, n: n.toArray(), t: h.t }; }
  function nearestW(p) { const P = M().topo.wPos, n = M().topo.nw; let best = -1, bd = Infinity; for (let w = 0; w < n; w++) { const d = (P[w * 3] - p[0]) ** 2 + (P[w * 3 + 1] - p[1]) ** 2 + (P[w * 3 + 2] - p[2]) ** 2; if (d < bd) { bd = d; best = w; } } return best; }
  const wNrm = w => { const N = M().topo.wNrm; return [N[w * 3], N[w * 3 + 1], N[w * 3 + 2]]; };
  function autoFront() { // the face side is the bumpy one (nose, lips, chin); the back of the head is a smooth curve
    const b = bbox(), P = M().topo.wPos, n = M().topo.nw, H = b[4] - b[1], y0 = b[4] - H * 0.14, y1 = b[4] - H * 0.03, sx = M().symX || 0, nb = 60, bin = (y1 - y0) / nb, hi = new Array(nb).fill(-Infinity), lo = new Array(nb).fill(Infinity);
    for (let w = 0; w < n; w++) { const y = P[w * 3 + 1]; if (y < y0 || y >= y1 || Math.abs(P[w * 3] - sx) > H * 0.006) continue; const k = Math.floor((y - y0) / bin), z = P[w * 3 + 2]; hi[k] = Math.max(hi[k], z); lo[k] = Math.min(lo[k], z); }
    const tv = a => { let s = 0; for (let k = 1; k < nb - 1; k++) if (isFinite(a[k - 1]) && isFinite(a[k]) && isFinite(a[k + 1])) s += Math.abs(a[k + 1] - 2 * a[k] + a[k - 1]); return s; };
    return tv(hi) >= tv(lo) ? 1 : -1; }

  // ---------------------------------------------------------------- landmarks (the face, measured from the mesh)
  function landmarks(o = {}) {
    const b = bbox(), FB = st.box || b, H = FB[4] - FB[1], P = M().topo.wPos, n = M().topo.nw, sx = M().symX || 0, F = st.front;
    // head: from the head bone when ps.mjs passes it, else the top of the body
    let top = FB[4], hb = o.headY != null ? o.headY : top - H * 0.085, neckY = o.neckY != null ? o.neckY : top - H * 0.15;
    const hh = top - neckY; // head height above the neck joint
    const prof = new Map(), bin = hh / 120;
    for (let w = 0; w < n; w++) { const x = P[w * 3], y = P[w * 3 + 1], z = P[w * 3 + 2] * F; if (y < neckY - hh * 0.1 || Math.abs(x - sx) > hh * 0.012) continue; const k = Math.round(y / bin); if (!prof.has(k) || prof.get(k) < z) prof.set(k, z); }
    const ks = [...prof.keys()].sort((a, c) => a - c), Y = k => k * bin, prof_ = k => prof.get(k);
    const inBand = (y0, y1) => ks.filter(k => Y(k) >= y0 && Y(k) <= y1);
    const argmax = arr => arr.reduce((a, k) => prof_(k) > prof_(a) ? k : a, arr[0]), argmin = arr => arr.reduce((a, k) => prof_(k) < prof_(a) ? k : a, arr[0]);
    const kn = argmax(inBand(neckY + hh * 0.15, top - hh * 0.35)); const noseY = Y(kn), noseZ = prof_(kn);
    const kb = argmax(inBand(noseY + hh * 0.12, noseY + hh * 0.42)), browY = Y(kb);
    const kNa = argmin(inBand(noseY + hh * 0.04, browY)), nasionY = Y(kNa);
    // below the nose the profile goes: dip under the nose, upper lip, the lip line, lower lip, the fold, chin
    const down = inBand(neckY - hh * 0.05, noseY - hh * 0.02).reverse(), sm = down.map((k, i) => { let s = 0, c = 0; for (let j = Math.max(0, i - 1); j <= Math.min(down.length - 1, i + 1); j++) { s += prof_(down[j]); c++; } return s / c; });
    const ext = [], prom = hh * 0.003; let dir = -1, ref = 0; // walk down: find alternating minima / maxima with some prominence
    for (let i = 1; i < sm.length; i++) { if (dir < 0) { if (sm[i] < sm[ref]) ref = i; else if (sm[i] > sm[ref] + prom) { ext.push({ t: 'min', i: ref }); dir = 1; ref = i; } } else { if (sm[i] > sm[ref]) ref = i; else if (sm[i] < sm[ref] - prom) { ext.push({ t: 'max', i: ref }); dir = -1; ref = i; } } }
    const at = e => Y(down[e.i]); let mouthY, chinY, upperY, lowerY;
    if (ext.length >= 5 && ext[0].t === 'min') { upperY = at(ext[1]); mouthY = at(ext[2]); lowerY = at(ext[3]); chinY = ext[5] ? at(ext[5]) : at(ext[3]) - hh * 0.12; }
    else { const lipBand = inBand(noseY - hh * 0.34, noseY - hh * 0.07); mouthY = Y(argmin(lipBand)); upperY = mouthY + hh * 0.035; lowerY = mouthY - hh * 0.04; chinY = Y(argmax(inBand(mouthY - hh * 0.36, mouthY - hh * 0.07))); }
    const kc = Math.round(chinY / bin);
    // the chin's underside: lowest profile point in front of the neck
    let chinBottomY = chinY; for (const k of inBand(neckY - hh * 0.1, chinY).reverse()) { if (prof_(k) < (prof.get(kc) ?? prof_(k)) - hh * 0.1) break; chinBottomY = Y(k); }
    const zOut = F > 0 ? b[5] + H : b[2] - H, front = (x, y) => cast([x, y, zOut], [0, 0, -F]);
    // face width at the eyes
    const widthAt = (y, zMin) => { let lo = 1e9, hi = -1e9; for (let w = 0; w < n; w++) { if (Math.abs(P[w * 3 + 1] - y) > bin * 1.5 || P[w * 3 + 2] * F < zMin) continue; lo = Math.min(lo, P[w * 3]); hi = Math.max(hi, P[w * 3]); } return hi > lo ? hi - lo : hh * 0.6; };
    const depth = noseZ - Math.min(...[...prof.values()]), eyeY = nasionY - hh * 0.02, wEye = widthAt(eyeY, noseZ - depth * 0.55), wMouth = widthAt(mouthY, noseZ - depth * 0.6);
    const L = {}, put = (name, h, radius) => { if (h) L[name] = { p: h.p.map(v => +v.toFixed(5)), n: h.n.map(v => +v.toFixed(3)), radius: +(radius * hh).toFixed(5) }; };
    const pair = (name, dx, y, r) => { put(name + '_l', front(sx + dx, y), r); put(name + '_r', front(sx - dx, y), r); };
    put('nose_tip', front(sx, noseY), 0.09); put('nose_bridge', front(sx, nasionY), 0.07); put('glabella', front(sx, browY), 0.08);
    put('forehead', front(sx, browY + hh * 0.2), 0.16); put('upper_lip', front(sx, upperY), 0.06); put('lower_lip', front(sx, lowerY), 0.06);
    put('mouth', front(sx, mouthY), 0.08); put('chin', front(sx, chinY), 0.1); put('philtrum', front(sx, (mouthY + noseY) / 2), 0.05);
    pair('eye', wEye * 0.215, eyeY, 0.075); pair('brow', wEye * 0.22, browY + hh * 0.01, 0.08); pair('cheekbone', wEye * 0.36, (eyeY + noseY) / 2 - hh * 0.02, 0.1);
    pair('cheek', wMouth * 0.36, (noseY + mouthY) / 2, 0.1); pair('nostril', wEye * 0.1, noseY - hh * 0.03, 0.045); pair('mouth_corner', wMouth * 0.2, mouthY, 0.05); pair('temple', wEye * 0.43, browY + hh * 0.05, 0.09);
    // jaw angle and ears from the side
    // from the side: the ear sits just behind the middle of the head, the jaw's corner below and in front of it
    let backZ = Infinity; for (let w = 0; w < n; w++) if (Math.abs(P[w * 3 + 1] - eyeY) < bin * 2) backZ = Math.min(backZ, P[w * 3 + 2] * F); const fz = prof_(Math.round(eyeY / bin)) ?? noseZ, dz = fz - backZ;
    const side = (sgn, y, zf) => cast([sx + sgn * (b[3] - b[0] + 1), y, (backZ + dz * zf) * F], [-sgn, 0, 0]);
    const jawY = chinBottomY + (mouthY - chinBottomY) * 0.3; put('jaw_l', side(1, jawY, 0.56), 0.1); put('jaw_r', side(-1, jawY, 0.56), 0.1);
    put('ear_l', side(1, eyeY - hh * 0.07, 0.42), 0.08); put('ear_r', side(-1, eyeY - hh * 0.07, 0.42), 0.08);
    const ch = front(sx, chinBottomY + hh * 0.01); if (ch) put('chin_bottom', ch, 0.08);
    return { headHeight: +hh.toFixed(4), front: F > 0 ? '+z' : '-z', characterLeft: '+x', symX: +sx.toFixed(5), points: L };
  }

  // ---------------------------------------------------------------- rendering
  function viewDir(view) { const F = st.front, v = { front: [0, 0, F], back: [0, 0, -F], left: [F, 0, 0], right: [-F, 0, 0], top: [0, 1, 0.0001], bottom: [0, -1, 0.0001],
    'three-quarter': [F * 0.64, 0.12, F * 0.76], 'three-quarter-left': [F * 0.64, 0.12, F * 0.76], 'three-quarter-right': [-F * 0.64, 0.12, F * 0.76], 'below': [0, -0.45, F * 0.89], 'above': [0, 0.5, F * 0.87] }[view] || [0, 0, F];
    const l = Math.hypot(...v); return v.map(x => x / l); }
  function camFor(o) {
    const size = o.size || 768, fov = 24, dir = viewDir(o.view || 'front'), c = o.center, half = o.extent / 2 * 1.08, dist = half / Math.tan(fov * Math.PI / 360);
    const cam = new T.PerspectiveCamera(fov, 1, dist * 0.02, dist * 50); cam.position.set(c[0] + dir[0] * dist, c[1] + dir[1] * dist, c[2] + dir[2] * dist); cam.up.set(0, 1, 0); if (Math.abs(dir[1]) > 0.99) cam.up.set(0, 0, -st.front);
    cam.lookAt(...c); cam.updateMatrixWorld(); return { cam, size };
  }
  function camFromJson(j) { const cam = new T.PerspectiveCamera(j.fov, 1, j.near, j.far); cam.position.fromArray(j.pos); cam.up.fromArray(j.up); cam.lookAt(...j.target); cam.updateMatrixWorld(); return cam; }
  function render(o) {
    const { cam, size } = camFor(o), R = PS.renderer, m = M(), old = m.mesh.material, sc = PS.scene;
    const hidden = []; sc.traverse(x => { if (x !== m.mesh && (x.isMesh || x.isLine || x.isPoints || x.isSprite) && x.visible) { x.visible = false; hidden.push(x); } }); // only the character
    let lights = null; if (o.look === 'texture' && st.tex.length) { m.mesh.material = st.tex.length === 1 ? st.tex[0] : st.tex; lights = [new T.HemisphereLight(0xffffff, 0x666666, 0.9), new T.DirectionalLight(0xffffff, 0.8)]; lights[1].position.copy(cam.position); lights.forEach(l => sc.add(l)); }
    const bg = sc.background; sc.background = new T.Color(o.bg || 0x2b2d33);
    const prevSize = R.getSize(new T.Vector2()), prevPR = R.getPixelRatio(); R.setPixelRatio(1); R.setSize(size, size, false); R.render(sc, cam);
    const cv = document.createElement('canvas'); cv.width = cv.height = size; const g = cv.getContext('2d'); g.drawImage(R.domElement, 0, 0, size, size);
    R.setPixelRatio(prevPR); R.setSize(prevSize.x, prevSize.y, false); sc.background = bg; m.mesh.material = old; hidden.forEach(x => x.visible = true); if (lights) lights.forEach(l => sc.remove(l)); PS.applyCam && PS.applyCam();
    const proj = p => { const v = new T.Vector3(...p).project(cam); return [(v.x + 1) / 2 * size, (1 - v.y) / 2 * size, v.z]; };
    g.font = `${Math.round(size / 52)}px sans-serif`; g.textBaseline = 'middle';
    if (o.grid) { g.strokeStyle = 'rgba(255,255,255,0.18)'; g.fillStyle = 'rgba(255,255,255,0.75)'; g.lineWidth = 1; for (let k = 1; k < 10; k++) { const q = k * size / 10; g.beginPath(); g.moveTo(q, 0); g.lineTo(q, size); g.moveTo(0, q); g.lineTo(size, q); g.stroke(); g.fillText(String(Math.round(q)), q + 3, 10); g.fillText(String(Math.round(q)), 3, q - 8); } }
    for (const mk of o.marks || []) { const [x, y, z] = proj(mk.p); if (z > 1) continue; const occl = (() => { const d = new T.Vector3(...mk.p).sub(cam.position), L = d.length(); d.normalize(); const h = grid().raycast(cam.position.toArray(), d.toArray()); return h && h.t < L - (o.extent * 0.01); })();
      g.fillStyle = occl ? 'rgba(255,210,26,0.35)' : '#ffd21a'; g.beginPath(); g.arc(x, y, size / 160, 0, 7); g.fill(); if (!occl) { g.fillStyle = '#fff'; g.strokeStyle = 'rgba(0,0,0,.8)'; g.lineWidth = 3; g.strokeText(mk.name, x + size / 120, y); g.fillText(mk.name, x + size / 120, y); } }
    if (o.path) { g.strokeStyle = '#ff5ac8'; g.lineWidth = 2; g.beginPath(); o.path.forEach((p, i) => { const [x, y] = proj(p); i ? g.lineTo(x, y) : g.moveTo(x, y); }); g.stroke(); }
    const id = 'r' + (Object.keys(st.renders).length + 1); const target = o.center;
    st.renders[id] = { fov: cam.fov, near: cam.near, far: cam.far, pos: cam.position.toArray(), up: cam.up.toArray(), target, size };
    return { id, png: cv.toDataURL('image/png'), cam: st.renders[id] };
  }
  function pick(camJ, pxs) { const cam = camFromJson(camJ), rc = new T.Raycaster(), out = []; for (const [x, y] of pxs) { rc.setFromCamera({ x: x / camJ.size * 2 - 1, y: -(y / camJ.size) * 2 + 1 }, cam); const o = rc.ray.origin.toArray(), d = rc.ray.direction.toArray(), h = cast(o, d); out.push(h ? { p: h.p, n: h.n, ray: { o, d } } : null); } return out; }

  // ---------------------------------------------------------------- brushes (the app's own)
  const DRAG = { grab: 1, elastic: 1, rotate: 1, snake: 1 };
  function stroke(o) {
    const m = M(); if (!PS.BRUSH_INFO[o.brush]) throw new Error('unknown brush ' + o.brush + '. Brushes: ' + Object.keys(PS.BRUSH_INFO).join(', '));
    if (DRAG[o.brush]) throw new Error(o.brush + ' is a drag brush: use the move / scale / rotate commands instead');
    const keep = { brush: S.brush, strength: S.strength, invert: S.invert, mirror: S.mirror, symY: S.symY, symZ: S.symZ, radial: S.radial, lazy: S.lazy, spacing: S.spacing, autosmooth: S.autosmooth, falloff: S.falloff };
    Object.assign(S, { brush: o.brush, strength: o.strength ?? 0.5, invert: !!o.invert, mirror: o.mirror !== false, symY: false, symZ: false, radial: 1, lazy: false, spacing: o.spacing ?? 0.12, autosmooth: o.autosmooth ?? 0 });
    if (o.falloff) S.falloff = o.falloff;
    const r = o.radius, before = m.topo.wPos.slice(); let rays = o.rays;
    if (!rays) { const pts = o.points; rays = pts.map(p => { const n = o.normal || wNrm(nearestW(p)), back = r * 3; return { o: p.map((v, i) => v + n[i] * back), d: n.map(x => -x) }; }); }
    try {
      const ray = q => new T.Ray(new T.Vector3(...q.o), new T.Vector3(...q.d).normalize());
      const reps = Math.max(1, Math.round(o.passes || 1));
      for (let k = 0; k < reps; k++) { if (!PS.sculptTool.begin(ray(rays[0]), r)) throw new Error('the stroke start missed the mesh'); for (let i = 1; i < rays.length; i++) PS.sculptTool.move(ray(rays[i]), r); PS.sculptTool.end(); }
    } finally { Object.assign(S, keep); }
    return change(before);
  }
  function change(before) { const P = M().topo.wPos; let n = 0, mx = 0; for (let i = 0; i < P.length; i += 3) { const d = Math.hypot(P[i] - before[i], P[i + 1] - before[i + 1], P[i + 2] - before[i + 2]); if (d > 1e-7) { n++; mx = Math.max(mx, d); } } return { movedVerts: n, maxMove: +mx.toFixed(6), undoSteps: A.undoN }; }

  // ---------------------------------------------------------------- region tools: move, scale, rotate, noise
  function regionWeights(c, r, connected, falloff = 'smooth') {
    const t = M().topo, P = t.wPos, n = t.nw, w = new Float32Array(n), ff = x => { const q = Math.max(0, 1 - x); return falloff === 'sharp' ? q * q : falloff === 'linear' ? q : q * q * (3 - 2 * q); };
    if (!connected) { for (let v = 0; v < n; v++) { const d = Math.hypot(P[v * 3] - c[0], P[v * 3 + 1] - c[1], P[v * 3 + 2] - c[2]); if (d < r) w[v] = ff(d / r); } return w; }
    // along the surface, so grabbing the upper lip doesn't take the lower one, or the eyelid the eyeball
    const s0 = nearestW(c), dist = new Float64Array(n).fill(Infinity), heap = [[0, s0]]; dist[s0] = 0;
    while (heap.length) { let bi = 0; for (let i = 1; i < heap.length; i++) if (heap[i][0] < heap[bi][0]) bi = i; const [d, v] = heap[bi]; heap[bi] = heap[heap.length - 1]; heap.pop(); if (d > dist[v] || d > r) continue;
      for (let k = t.adjStart[v]; k < t.adjStart[v + 1]; k++) { const j = t.adj[k], nd = d + Math.hypot(P[j * 3] - P[v * 3], P[j * 3 + 1] - P[v * 3 + 1], P[j * 3 + 2] - P[v * 3 + 2]); if (nd < dist[j] && nd < r) { dist[j] = nd; heap.push([nd, j]); } } }
    // blend the geodesic and straight distance so a thin bridge doesn't stretch the falloff
    for (let v = 0; v < n; v++) if (dist[v] < r) { const e = Math.hypot(P[v * 3] - c[0], P[v * 3 + 1] - c[1], P[v * 3 + 2] - c[2]); w[v] = ff(Math.max(dist[v], e) / r); }
    return w;
  }
  function region(o, fn) {
    const m = M(), t = m.topo, P = t.wPos, n = t.nw, sx = m.symX || 0, before = P.slice(), base = P.slice(), connected = o.connected !== false;
    const sets = [{ c: o.center, w: regionWeights(o.center, o.radius, connected, o.falloff), mir: false }];
    const onMid = Math.abs(o.center[0] - sx) < o.radius * 0.35;
    if (o.mirror !== false && !onMid) { const c2 = [2 * sx - o.center[0], o.center[1], o.center[2]]; sets.push({ c: c2, w: regionWeights(c2, o.radius, connected, o.falloff), mir: true }); }
    for (const s of sets) for (let v = 0; v < n; v++) { const f = s.w[v] * (m.mask ? 1 - m.mask[v] : 1); if (f <= 1e-5) continue; if (s.mir && sets[0].w[v] >= s.w[v]) continue; const p = [base[v * 3], base[v * 3 + 1], base[v * 3 + 2]], q = fn(p, f, s.mir, s.c, onMid, v); P[v * 3] = q[0]; P[v * 3 + 1] = q[1]; P[v * 3 + 2] = q[2]; }
    A.writeAll(); m.gridDirty = true; A.pushUndo(A.sculptSnapshotEntry(before)); return change(before);
  }
  function move(o) { const by = o.by.slice(); return region(o, (p, f, mir, c, onMid) => { const d = mir ? [-by[0], by[1], by[2]] : [onMid && o.mirror !== false ? 0 : by[0], by[1], by[2]]; return [p[0] + d[0] * f, p[1] + d[1] * f, p[2] + d[2] * f]; }); }
  function scale(o) { const s = Array.isArray(o.factor) ? o.factor : [o.factor, o.factor, o.factor]; return region(o, (p, f, mir, c) => p.map((x, i) => c[i] + (x - c[i]) * (1 + (s[i] - 1) * f))); }
  function rotate(o) { const ax = new T.Vector3(...o.axis).normalize(), ang = o.angle * Math.PI / 180, q = new T.Quaternion(), v = new T.Vector3();
    return region(o, (p, f, mir, c) => { const a = mir ? new T.Vector3(ax.x, -ax.y, -ax.z) : ax; q.setFromAxisAngle(a, ang * f); v.set(p[0] - c[0], p[1] - c[1], p[2] - c[2]).applyQuaternion(q); return [c[0] + v.x, c[1] + v.y, c[2] + v.z]; }); }
  function hash3(x, y, z, s) { let h = (x * 374761393 + y * 668265263 + z * 2147483647 + s * 1442695041) | 0; h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; }
  function vnoise(x, y, z, s) { const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z), xf = x - xi, yf = y - yi, zf = z - zi, u = t => t * t * (3 - 2 * t), a = u(xf), b = u(yf), c = u(zf); let r = 0;
    for (let i = 0; i < 2; i++) for (let j = 0; j < 2; j++) for (let k = 0; k < 2; k++) r += hash3(xi + i, yi + j, zi + k, s) * (i ? a : 1 - a) * (j ? b : 1 - b) * (k ? c : 1 - c); return r; }
  function noise(o) { // skin texture: pores (small dents), bumps, or wrinkle-like ridges, along the surface normal
    const N = M().topo.wNrm, f = 1 / o.scale, amp = o.amount, seed = o.seed || 7, kind = o.kind || 'pores';
    return region({ ...o, mirror: o.mirror === true }, (p, w, mir, c, onMid, v) => { const x = p[0] * f, y = p[1] * f, z = p[2] * f; let d;
      if (kind === 'pores') { // cellular: one pore per cell, a small round dent around a random point
        const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z); let md = 9; for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (let k = -1; k <= 1; k++) { const cx = xi + i, cy = yi + j, cz = zi + k, fx = cx + hash3(cx, cy, cz, seed), fy = cy + hash3(cx, cy, cz, seed + 1), fz = cz + hash3(cx, cy, cz, seed + 2), dd = (x - fx) ** 2 + (y - fy) ** 2 + (z - fz) ** 2; if (dd < md) md = dd; }
        const q = Math.max(0, 1 - Math.sqrt(md) / 0.32); d = -q * q; }
      else if (kind === 'bumps') d = vnoise(x, y, z, seed) - 0.5;
      else { const nz = vnoise(x * 0.35, y * 3, z * 0.35, seed); d = -Math.pow(Math.abs(nz - 0.5) * 2, 0.35) + 0.6; }
      const k = d * amp * w; return [p[0] + N[v * 3] * k, p[1] + N[v * 3 + 1] * k, p[2] + N[v * 3 + 2] * k]; });
  }

  // ---------------------------------------------------------------- detail pass: sculpt a finer copy, bake it to a normal map
  function detailStart(levels, reg) {
    const m = M(); if (st.low) throw new Error('detail mode is already on'); if (!m.geo.attributes.uv) throw new Error('the mesh has no UVs, so a normal map has nowhere to go');
    const lowGeo = m.geo.clone(); st.low = { geo: lowGeo, nMat: Array.isArray(m.mat) ? m.mat.length : 1, symX: m.symX };
    // work on the part that needs detail only (the face), so it can be made fine enough for pores
    let g = m.geo; if (reg) { const I = g.index.array, P = g.attributes.position.array, keep = [], c = reg.center, r2 = reg.radius * reg.radius;
      for (let k = 0; k < I.length; k += 3) { let x = 0, y = 0, z = 0; for (let q = 0; q < 3; q++) { const v = I[k + q]; x += P[v * 3] / 3; y += P[v * 3 + 1] / 3; z += P[v * 3 + 2] / 3; } if ((x - c[0]) ** 2 + (y - c[1]) ** 2 + (z - c[2]) ** 2 < r2) keep.push(I[k], I[k + 1], I[k + 2]); }
      if (keep.length < 30) throw new Error('no part of the mesh is inside that region');
      const map = new Map(), out = new T.BufferGeometry(), idx = keep.map(v => { if (!map.has(v)) map.set(v, map.size); return map.get(v); }), order = [...map.keys()];
      for (const [name, at] of Object.entries(g.attributes)) { if (name === 'mask') continue; const sz = at.itemSize, src = at.array, dst = new src.constructor(order.length * sz); order.forEach((v, i) => { for (let j = 0; j < sz; j++) dst[i * sz + j] = src[v * sz + j]; }); out.setAttribute(name, new T.BufferAttribute(dst, sz)); }
      out.setIndex(new T.BufferAttribute(Uint32Array.from(idx), 1)); PS.setModel(out, [A.makeMat('clay')], [], null, 'Detail'); M().symX = st.low.symX; }
    // curved subdivision that follows the vertex normals (PN-style midpoints), so untouched areas bake to a flat normal map
    // and the edge of the piece leaves no seam (the app's smoothing subdivide would shift the surface a little)
    const cap = 380000; let gg = M().geo;
    for (let i = 0; i < levels; i++) { if (gg.index.count / 3 * 4 > cap) break; gg = pnSubdivide(gg); }
    if (gg !== M().geo) { const sym = M().symX; PS.setModel(gg, [A.makeMat('clay')], [], null, 'Detail'); M().symX = sym; }
    PS.setMode('sculpt'); const t = M().topo; let ae = 0; for (let k = 0; k < Math.min(t.nt, 5000); k++) { const a = t.tris[k * 3] * 3, b2 = t.tris[k * 3 + 1] * 3; ae += Math.hypot(t.wPos[a] - t.wPos[b2], t.wPos[a + 1] - t.wPos[b2 + 1], t.wPos[a + 2] - t.wPos[b2 + 2]); }
    return { detailVerts: t.nw, detailTris: t.nt, edge: ae / Math.min(t.nt, 5000) };
  }
  function pnSubdivide(g) {
    const I = g.index.array, n = g.attributes.position.count, P = g.attributes.position.array; if (!g.attributes.normal) g.computeVertexNormals(); const N = g.attributes.normal.array;
    const key = v => P[v * 3].toFixed(6) + ',' + P[v * 3 + 1].toFixed(6) + ',' + P[v * 3 + 2].toFixed(6), mids = new Map(), pairs = [], edge = new Map();
    const mid = (a, b) => { const k = a < b ? a * n + b : b * n + a; let v = mids.get(k); if (v === undefined) { v = n + pairs.length / 2; pairs.push(a, b); mids.set(k, v); } return v; };
    const out = new Uint32Array(I.length * 4); let o = 0;
    for (let k = 0; k < I.length; k += 3) { const a = I[k], b = I[k + 1], c = I[k + 2], ab = mid(a, b), bc = mid(b, c), ca = mid(c, a); out.set([a, ab, ca, ab, b, bc, ca, bc, c, ab, bc, ca], o); o += 12; }
    const m = n + pairs.length / 2, ng = new T.BufferGeometry();
    for (const [name, at] of Object.entries(g.attributes)) { if (name === 'mask') continue; const sz = at.itemSize, src = at.array, dst = new src.constructor(m * sz); dst.set(src);
      for (let i = 0; i < pairs.length / 2; i++) { const a = pairs[i * 2], b = pairs[i * 2 + 1], d = (n + i) * sz; for (let j = 0; j < sz; j++) dst[d + j] = (src[a * sz + j] + src[b * sz + j]) / 2; }
      ng.setAttribute(name, new T.BufferAttribute(dst, sz)); }
    // bend each new midpoint onto the curve the two end normals describe (the same for split copies along UV seams)
    const NP = ng.attributes.position.array, NN = ng.attributes.normal.array;
    for (let i = 0; i < pairs.length / 2; i++) { let a = pairs[i * 2], b = pairs[i * 2 + 1]; const ka = key(a), kb = key(b); if (kb < ka) [a, b] = [b, a]; const ek = ka < kb ? ka + '|' + kb : kb + '|' + ka;
      let r = edge.get(ek); if (!r) { const e = [P[b * 3] - P[a * 3], P[b * 3 + 1] - P[a * 3 + 1], P[b * 3 + 2] - P[a * 3 + 2]], na = [N[a * 3], N[a * 3 + 1], N[a * 3 + 2]], nb = [N[b * 3], N[b * 3 + 1], N[b * 3 + 2]], da = e[0] * na[0] + e[1] * na[1] + e[2] * na[2], db = e[0] * nb[0] + e[1] * nb[1] + e[2] * nb[2];
        const off = [0, 1, 2].map(j => (-da * na[j] + db * nb[j]) / 8), nm = [0, 1, 2].map(j => na[j] + nb[j]), l = Math.hypot(...nm) || 1; r = { off, nm: nm.map(x => x / l) }; edge.set(ek, r); }
      const d = (n + i) * 3; for (let j = 0; j < 3; j++) { NP[d + j] += r.off[j]; NN[d + j] = r.nm[j]; } }
    ng.setIndex(new T.BufferAttribute(out, 1)); return ng;
  }
  async function detailBake(size, keep) {
    if (!st.low) throw new Error('detail mode is off: run detail start first');
    const hi = PS.hiSnapshot(), L = st.low; st.low = null;
    const mats = Array.from({ length: L.nMat }, () => A.makeMat('clay')), sym = L.symX; PS.setModel(L.geo, mats, [], null, PS.M ? 'Character' : 'Character'); M().symX = sym; PS.setMode('sculpt');
    const ok = await PS.bakeNormalMap(hi, size); if (!ok || !M().nrm) throw new Error('the bake failed');
    st.nrm = M().nrm.cv.toDataURL('image/png'); return { png: st.nrm, size };
  }
  function normalMap() { return st.nrm || null; }
  function undo(n = 1) { for (let i = 0; i < n; i++) A.doUndo(); return { undoSteps: A.undoN }; }
  function redo(n = 1) { for (let i = 0; i < n; i++) A.doRedo(); return { undoSteps: A.undoN }; }
  return { regionWeights, load, positions, setPositions, landmarks, render, pick, stroke, move, scale, rotate, noise, detailStart, detailBake, normalMap, undo, redo, bbox, get state() { return st; } };
})();
