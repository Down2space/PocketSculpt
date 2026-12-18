#!/usr/bin/env node
// PocketSculpt for Claude: sculpt the face (or anything) of a rigged character from the command line.
// It runs the real PocketSculpt app in a hidden browser and keeps it open between commands, so each
// command is quick. The GLB you save is your original file with only the vertex positions changed
// (plus a normal map if you baked detail): rig, skin weights, animations and materials stay as they were.
//
//   node ps.mjs help          every command, with examples
import fs from 'node:fs'; import path from 'node:path'; import http from 'node:http'; import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url'; import { createRequire } from 'node:module';

const HERE = path.dirname(fileURLToPath(import.meta.url)), WWW = path.resolve(HERE, '../app/src/main/assets/www');
const PORT = +(process.env.PS_PORT || 7317), WORK = path.resolve(process.env.PS_WORK || '.pocketsculpt'), SESSION = path.join(WORK, 'session.json');
const require = createRequire(import.meta.url);

// ------------------------------------------------------------------------------------------------ arguments
function parseArgs(argv) { const o = { _: [] }; for (let i = 0; i < argv.length; i++) { const a = argv[i]; if (a.startsWith('--')) { const k = a.slice(2); const nx = argv[i + 1]; if (nx === undefined || nx.startsWith('--')) o[k] = true; else { o[k] = nx; i++; } } else o._.push(a); } return o; }
const nums = s => String(s).split(/[ ,]+/).filter(Boolean).map(Number);
const pts = s => String(s).split(';').map(x => x.trim()).filter(Boolean).map(nums);

const HELP = `PocketSculpt for Claude — sculpt rigged characters from the command line

  node ps.mjs <command> [options]          (the first command starts PocketSculpt in the background)

Files
  open <character.glb> [--only mesh1,mesh2] [--front +z|-z]
                         Load a GLB/glTF (rigged or not). --only picks meshes by name (see info).
  info                   Meshes, size, rig, symmetry, which side is the front.
  save <out.glb>         Your original GLB with the new shape (rig, weights, animations, materials untouched;
                         a baked normal map is added to the sculpted material).
  save <out.psproj>      A PocketSculpt project the phone app opens (File ▸ Open project file).
  close                  Stop PocketSculpt.

Looking
  landmarks [--json]     Face points measured from the mesh: nose_tip, nose_bridge, glabella, forehead, eye_l/_r,
                         brow_l/_r, cheekbone_l/_r, cheek_l/_r, nostril_l/_r, mouth, upper_lip, lower_lip,
                         mouth_corner_l/_r, philtrum, chin, chin_bottom, jaw_l/_r, ear_l/_r, temple_l/_r.
                         Each has a point, a surface normal and a suggested radius. _l is the character's left.
  render [--view front|back|left|right|three-quarter|three-quarter-right|above|below|top]
         [--focus face|head|body|<landmark>] [--zoom 1] [--look clay|texture] [--marks] [--grid] [--size 768]
         [--out file.png]     Picture of the model. --marks labels the landmarks, --grid adds pixel rulers
                              for picking points. Prints the render id for --px.
  pick <render-id> --px "x,y;x,y"   3D surface points under pixels of an earlier render.
  compare --ref <image> [render options] [--out file.png]
                         The render beside your reference image, and the two blended, in one picture.
  pose --clip <name|number> --frame <n> [render options]
                         Check the sculpt deforming with the rig: renders the character posed by one of the
                         GLB's own animations (uses the shape as it is now).

Sculpting (mirror X is on by default; --no-mirror turns it off)
  stroke <brush> (--at <landmark> | --points "x,y,z;x,y,z" | --px "x,y;x,y" --render <id>)
         [--radius r] [--strength 0..1] [--invert] [--passes n] [--spacing 0.12] [--autosmooth 0..1]
                         One stroke of a real PocketSculpt brush through the points: draw, drawsharp, clay,
                         claystrips, layer, inflate, blob, crease, smooth, flatten, fill, scrape, pinch, relax,
                         nudge, thumb, mask. Radius defaults to the landmark's radius, or 4% of the head.
  move  --at <landmark|x,y,z> --by dx,dy,dz [--radius r]     Pull a region (bigger nose: forward and down).
  scale --at <landmark|x,y,z> --factor f|fx,fy,fz [--radius r]   Grow or shrink a region in place.
  rotate --at <landmark|x,y,z> --axis x,y,z --angle deg [--radius r]
  texture pores|bumps|ridges --at <landmark|x,y,z> --radius r --amount a --scale s [--seed n]
                         Skin texture along the surface: needs a fine mesh (see detail start).
  (move/scale/rotate/texture work along the surface, so a lip or eyelid moves without the one next to it;
   --straight uses straight-line distance, --falloff smooth|linear|sharp)
  undo [n] / redo [n]

Detail (wrinkles, pores, scars on a game-ready mesh)
  detail start [--region face|head|all|<landmark>] [--radius r] [--levels 4]
                              A finer working copy of that part (default: the face) for wrinkles and pores.
                              Sculpt it with stroke/texture; landmarks still work.
  detail bake [--size 2048]   Bake that detail into a normal map on the original mesh and go back to it.
                              The mesh keeps its vertex count, so the rig and weights still fit.

Units are the model's own (glTF: metres, +Y up). Work, renders and the session live in ./.pocketsculpt.
`;

// ------------------------------------------------------------------------------------------------ client
async function call(cmd, args) {
  const body = JSON.stringify({ cmd, args, cwd: process.cwd() });
  const res = await new Promise((resolve, reject) => { const rq = http.request({ host: '127.0.0.1', port: PORT, method: 'POST', path: '/cmd', headers: { 'content-type': 'application/json' } }, r => { let d = ''; r.on('data', c => d += c); r.on('end', () => resolve(d)); }); rq.on('error', reject); rq.setTimeout(30 * 60 * 1000); rq.end(body); });
  return JSON.parse(res);
}
async function alive() { try { const r = await new Promise((res, rej) => { const q = http.get({ host: '127.0.0.1', port: PORT, path: '/ping', timeout: 1500 }, x => { let d = ''; x.on('data', c => d += c); x.on('end', () => res(d)); }); q.on('error', rej); q.on('timeout', () => { q.destroy(); rej(new Error('timeout')); }); }); return r === 'ok'; } catch { return false; } }
async function ensureServer() {
  if (await alive()) return;
  fs.mkdirSync(WORK, { recursive: true }); const log = fs.openSync(path.join(WORK, 'server.log'), 'a');
  const ch = spawn(process.execPath, [fileURLToPath(import.meta.url), '__serve'], { detached: true, stdio: ['ignore', log, log], env: { ...process.env, PS_WORK: WORK } }); ch.unref();
  for (let i = 0; i < 240; i++) { await new Promise(r => setTimeout(r, 250)); if (await alive()) return; }
  throw new Error('PocketSculpt did not start; see ' + path.join(WORK, 'server.log'));
}
async function main() {
  const [cmd, ...rest] = process.argv.slice(2);
  if (!cmd || cmd === 'help' || cmd === '--help') { process.stdout.write(HELP); return; }
  if (cmd === '__serve') return serve();
  if (cmd === 'close') { if (await alive()) { try { await call('close', {}); } catch {} for (let i = 0; i < 40 && await alive(); i++) await new Promise(r => setTimeout(r, 250)); } console.log('PocketSculpt closed.'); return; }
  await ensureServer();
  const r = await call(cmd, parseArgs(rest));
  if (!r.ok) { console.error('Error: ' + r.error); process.exit(1); }
  if (r.text) console.log(r.text); if (r.json !== undefined) console.log(JSON.stringify(r.json, null, 1));
}

// ------------------------------------------------------------------------------------------------ GLB in and out
async function gltf() {
  const core = await import('@gltf-transform/core'), ext = await import('@gltf-transform/extensions');
  const io = new core.NodeIO().registerExtensions(ext.ALL_EXTENSIONS);
  try { const draco = require('draco3d'); io.registerDependencies({ 'draco3d.decoder': await draco.createDecoderModule(), 'draco3d.encoder': await draco.createEncoderModule() }); } catch {}
  return { core, ext, io };
}
const mat4 = { mul(a, b) { const o = new Array(16); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) { let s = 0; for (let k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k]; o[c * 4 + r] = s; } return o; },
  inv(m) { const [a00, a01, a02, a03, a10, a11, a12, a13, a20, a21, a22, a23, a30, a31, a32, a33] = m; const b00 = a00 * a11 - a01 * a10, b01 = a00 * a12 - a02 * a10, b02 = a00 * a13 - a03 * a10, b03 = a01 * a12 - a02 * a11, b04 = a01 * a13 - a03 * a11, b05 = a02 * a13 - a03 * a12, b06 = a20 * a31 - a21 * a30, b07 = a20 * a32 - a22 * a30, b08 = a20 * a33 - a23 * a30, b09 = a21 * a32 - a22 * a31, b10 = a21 * a33 - a23 * a31, b11 = a22 * a33 - a23 * a32;
    const d = 1 / (b00 * b11 - b01 * b10 + b02 * b09 + b03 * b08 - b04 * b07 + b05 * b06);
    return [(a11 * b11 - a12 * b10 + a13 * b09) * d, (a02 * b10 - a01 * b11 - a03 * b09) * d, (a31 * b05 - a32 * b04 + a33 * b03) * d, (a22 * b04 - a21 * b05 - a23 * b03) * d, (a12 * b08 - a10 * b11 - a13 * b07) * d, (a00 * b11 - a02 * b08 + a03 * b07) * d, (a32 * b02 - a30 * b05 - a33 * b01) * d, (a20 * b05 - a22 * b02 + a23 * b01) * d, (a10 * b10 - a11 * b08 + a13 * b06) * d, (a01 * b08 - a00 * b10 - a03 * b06) * d, (a30 * b04 - a31 * b02 + a33 * b00) * d, (a21 * b02 - a20 * b04 - a23 * b00) * d, (a11 * b07 - a10 * b09 - a12 * b06) * d, (a00 * b09 - a01 * b07 + a02 * b06) * d, (a31 * b01 - a30 * b03 - a32 * b00) * d, (a20 * b03 - a21 * b01 + a22 * b00) * d]; },
  pt(m, x, y, z) { return [m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13], m[2] * x + m[6] * y + m[10] * z + m[14]]; },
  dir(m, x, y, z) { return [m[0] * x + m[4] * y + m[8] * z, m[1] * x + m[5] * y + m[9] * z, m[2] * x + m[6] * y + m[10] * z]; } };

async function readCharacter(file, only, front) {
  const { io } = await gltf(), doc = await io.read(file), root = doc.getRoot(), parts = [], all = [];
  const mats = root.listMaterials(), matIndex = m => m ? mats.indexOf(m) : -1;
  for (const scene of root.listScenes()) scene.traverse(node => {
    const mesh = node.getMesh(); if (!mesh) return; const skinned = !!node.getSkin(), world = skinned ? [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] : node.getWorldMatrix();
    mesh.listPrimitives().forEach((prim, pi) => { const name = mesh.getName() || node.getName() || 'mesh'; const pos = prim.getAttribute('POSITION'); if (!pos || prim.getMode() !== 4) return;
      all.push({ name, count: pos.getCount(), skinned }); if (only && !only.includes(name)) return; parts.push({ node, mesh, prim, pi, name, world, skinned, material: prim.getMaterial() }); });
  });
  if (!parts.length) throw new Error('no triangle meshes' + (only ? ' named ' + only.join(', ') : '') + ' in ' + file);
  let nv = 0, ni = 0; for (const p of parts) { p.offset = nv; p.n = p.prim.getAttribute('POSITION').getCount(); nv += p.n; ni += p.prim.getIndices() ? p.prim.getIndices().getCount() : p.n; }
  const P = new Float32Array(nv * 3), N = new Float32Array(nv * 3), UV = new Float32Array(nv * 2), I = new Uint32Array(ni), groups = []; let hasNrm = true, hasUV = true, io0 = 0;
  const pmats = [...new Set(parts.map(p => p.material))];
  for (const p of parts) {
    const pa = p.prim.getAttribute('POSITION'), na = p.prim.getAttribute('NORMAL'), ua = p.prim.getAttribute('TEXCOORD_0'), el = [0, 0, 0];
    for (let i = 0; i < p.n; i++) { pa.getElement(i, el); const q = mat4.pt(p.world, ...el); P.set(q, (p.offset + i) * 3); }
    if (na) for (let i = 0; i < p.n; i++) { na.getElement(i, el); const q = mat4.dir(p.world, ...el), l = Math.hypot(...q) || 1; N.set(q.map(x => x / l), (p.offset + i) * 3); } else hasNrm = false;
    if (ua) { const e2 = [0, 0]; for (let i = 0; i < p.n; i++) { ua.getElement(i, e2); UV.set(e2, (p.offset + i) * 2); } } else hasUV = false;
    const ix = p.prim.getIndices(), cnt = ix ? ix.getCount() : p.n; for (let k = 0; k < cnt; k++) I[io0 + k] = p.offset + (ix ? ix.getScalar(k) : k);
    groups.push({ start: io0, count: cnt, materialIndex: pmats.indexOf(p.material) }); io0 += cnt;
  }
  const texOf = async m => { if (!m) return { color: [0.8, 0.8, 0.8] }; const f = m.getBaseColorFactor(), t = m.getBaseColorTexture(); return { color: f.slice(0, 3), tex: t ? `data:${t.getMimeType()};base64,${Buffer.from(t.getImage()).toString('base64')}` : null }; };
  // the rig's head and neck from the skin's bind matrices
  let headY = null, neckY = null, bones = 0;
  for (const skin of root.listSkins()) { const ib = skin.getInverseBindMatrices(), joints = skin.listJoints(); bones = Math.max(bones, joints.length); const e = new Array(16);
    joints.forEach((j, k) => { const nm = j.getName() || ''; if (!ib) return; ib.getElement(k, e); const w = mat4.inv(e), y = w[13];
      if (/head/i.test(nm) && !/end|top|nub|tip/i.test(nm) && headY == null) headY = y; if (/neck/i.test(nm) && neckY == null) neckY = y; }); }
  // which way the character faces, from the rig: toes are in front of the ankles
  if (!front) for (const skin of root.listSkins()) { const ib = skin.getInverseBindMatrices(), J = skin.listJoints(), e = new Array(16), at = re => { const k = J.findIndex(j => re.test(j.getName() || '')); if (k < 0 || !ib) return null; ib.getElement(k, e); return mat4.inv(e).slice(12, 15); };
    const foot = at(/foot|ankle/i), toe = at(/toe|ball/i); if (foot && toe && Math.abs(toe[2] - foot[2]) > 1e-4) { front = toe[2] > foot[2] ? '+z' : '-z'; break; } }
  return { doc, parts, all, P, N: hasNrm ? N : null, UV: hasUV ? UV : null, I, groups, mats: await Promise.all(pmats.map(texOf)), headY, neckY, bones, front };
}
async function writeCharacter(src, outFile, P, Nr, nrmPng) {
  const { core } = await gltf(), doc = src.doc, seen = new Set();
  for (const p of src.parts) {
    const pa = p.prim.getAttribute('POSITION'), na = p.prim.getAttribute('NORMAL'), inv = mat4.inv(p.world);
    if (seen.has(pa)) continue; seen.add(pa);
    const np = new Float32Array(p.n * 3), nn = new Float32Array(p.n * 3);
    for (let i = 0; i < p.n; i++) { const k = (p.offset + i) * 3; np.set(mat4.pt(inv, P[k], P[k + 1], P[k + 2]), i * 3); const d = mat4.dir(inv, Nr[k], Nr[k + 1], Nr[k + 2]), l = Math.hypot(...d) || 1; nn.set(d.map(x => x / l), i * 3); }
    pa.setArray(np).setNormalized(false); if (na && !seen.has(na)) { seen.add(na); na.setArray(nn).setNormalized(false); }
    if (nrmPng) { const t = p.prim.getAttribute('TANGENT'); if (t) p.prim.setAttribute('TANGENT', null); }
  }
  if (nrmPng) { const tex = doc.createTexture('pocketsculpt_normal').setImage(new Uint8Array(nrmPng)).setMimeType('image/png'); for (const m of new Set(src.parts.map(p => p.material).filter(Boolean))) m.setNormalTexture(tex); }
  for (const e of doc.getRoot().listExtensionsUsed()) if (e.extensionName === 'KHR_draco_mesh_compression' || e.extensionName === 'KHR_mesh_quantization') e.dispose();
  const { io } = await gltf(); await io.write(outFile, doc);
}

// ------------------------------------------------------------------------------------------------ server
async function serve() {
  let pw; try { pw = require('playwright'); } catch { try { pw = await import('playwright'); } catch { console.error('Playwright is needed: npm i playwright (and npx playwright install chromium)'); process.exit(1); } }
  if (!fs.existsSync(path.join(WWW, 'index.html'))) { console.error('PocketSculpt app files not found at ' + WWW); process.exit(1); }
  const browser = await pw.chromium.launch({ args: ['--use-gl=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader'] });
  const ctx = await browser.newContext({ viewport: { width: 900, height: 900 }, deviceScaleFactor: 1 });
  const mime = { '.js': 'application/javascript', '.json': 'application/json', '.html': 'text/html', '.css': 'text/css', '.woff2': 'font/woff2', '.bvh': 'text/plain', '.png': 'image/png' };
  await ctx.route('https://ps.local/**', r => { const u = decodeURIComponent(new URL(r.request().url()).pathname).replace(/^\/+/, ''), f = path.join(WWW, u || 'index.html'); if (!f.startsWith(WWW) || !fs.existsSync(f)) return r.fulfill({ status: 404, body: '' }); r.fulfill({ body: fs.readFileSync(f), contentType: mime[path.extname(f)] || 'application/octet-stream' }); });
  await ctx.route(/^https?:\/\/(?!ps\.local)/, r => r.fulfill({ status: 404, body: '' }));
  const open = async () => { const pg = await ctx.newPage(); pg.on('pageerror', e => console.error('[page] ' + e.message)); await pg.goto('https://ps.local/index.html'); await pg.waitForFunction(() => window.PS && PS.agent && PS.setModel, null, { timeout: 120000 });
    await pg.addStyleTag({ content: '#app > :not(#view), .sheet, #splash, .toast, .loading { display: none !important }' }); await pg.addScriptTag({ path: path.join(HERE, 'agent.js') }); return pg; };
  const page = await open(); let src = null, srcFile = null, front = null, lastRender = null, renders = {}, detail = false;
  fs.mkdirSync(WORK, { recursive: true });
  const ev = (fn, arg) => page.evaluate(fn, arg);
  const persist = async () => { if (!src) return; const r = await ev(() => PSA.positions()); fs.writeFileSync(path.join(WORK, 'positions.b64'), r.pos); fs.writeFileSync(SESSION, JSON.stringify({ file: srcFile, only: src.only, front, detail })); };
  let lmCache = null; const lm = async () => detail && lmCache ? lmCache : ev(o => PSA.landmarks(o), { headY: src.headY, neckY: src.neckY }); // in detail mode the face piece alone can't be measured: use the full mesh's points
  const resolveAt = async (at, need = 'point') => { if (!at || at === true) throw new Error('--at is needed: a landmark name or x,y,z'); if (/^[-\d.]/.test(String(at))) return { p: nums(at), radius: null }; const L = (await lm()).points; const k = String(at).replace(/-/g, '_'); if (!L[k]) throw new Error(`no landmark "${at}". Landmarks: ${Object.keys(L).join(', ')}`); return L[k]; };
  const headSize = async () => (await lm()).headHeight;
  const savePng = (dataUrl, out, cwd) => { const f = path.resolve(cwd, out); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, Buffer.from(dataUrl.split(',')[1], 'base64')); return f; };
  const loadFile = async (file, only, fr) => {
    src = await readCharacter(file, only, fr); src.only = only; srcFile = file; front = fr || src.front || null; fr = front;
    const b64 = a => Buffer.from(a.buffer, a.byteOffset, a.byteLength).toString('base64');
    const r = await ev(d => PSA.load(d), { name: path.basename(file).replace(/\.[^.]+$/, ''), pos: b64(src.P), nrm: src.N && b64(src.N), uv: src.UV && b64(src.UV), idx: b64(src.I), groups: src.groups, mats: src.mats, front: fr === '-z' ? -1 : fr === '+z' ? 1 : null });
    if (!r.sameOrder) throw new Error('PocketSculpt changed the vertex order of this mesh; it can’t be written back safely');
    return r;
  };
  // pick up where a stopped session left off
  try { if (fs.existsSync(SESSION)) { const s = JSON.parse(fs.readFileSync(SESSION, 'utf8')); if (s.file && fs.existsSync(s.file) && !s.detail) { await loadFile(s.file, s.only, s.front); const pf = path.join(WORK, 'positions.b64'); if (fs.existsSync(pf)) await ev(b => PSA.setPositions(b), fs.readFileSync(pf, 'utf8')); console.log('resumed ' + s.file); } } } catch (e) { console.error('resume failed: ' + e.message); }

  const focusBox = async (focus, zoom) => {
    const bb = await ev(() => PSA.bbox()), H = bb[4] - bb[1];
    let c, ext; if (!focus || focus === 'body') { c = [(bb[0] + bb[3]) / 2, (bb[1] + bb[4]) / 2, (bb[2] + bb[5]) / 2]; ext = Math.max(H, bb[3] - bb[0]); }
    else { const L = await lm(), hh = L.headHeight, P = L.points;
      if (focus === 'face' || focus === 'head') { const a = P.nose_bridge || P.nose_tip, ch = P.chin_bottom || P.chin; const cy = a && ch ? (a.p[1] + ch.p[1]) / 2 + (focus === 'head' ? hh * 0.12 : hh * 0.08) : bb[4] - hh / 2; c = [L.symX, cy, a ? a.p[2] - (a.n[2] > 0 ? hh * 0.35 : -hh * 0.35) : (bb[2] + bb[5]) / 2]; ext = focus === 'head' ? hh * 1.45 : hh * 1.05; }
      else { const p = await resolveAt(focus); c = p.p; ext = (p.radius || hh * 0.1) * 5; } }
    return { center: c, extent: ext / (zoom ? +zoom : 1) };
  };
  const renderWith = async (a, cwd, extra = {}) => {
    const fb = await focusBox(a.focus || 'face', a.zoom); let marks = [];
    if (a.marks) { const L = await lm(); marks = Object.entries(L.points).map(([name, v]) => ({ name, p: v.p })); }
    const r = await ev(o => PSA.render(o), { ...fb, view: a.view || 'front', look: a.look || 'clay', size: +(a.size || 768), grid: !!a.grid, marks, ...extra });
    renders[r.id] = r.cam; lastRender = r.id; return r;
  };
  const H = {
    async open(a, cwd) { const f = path.resolve(cwd, a._[0] || ''); if (!fs.existsSync(f)) throw new Error('file not found: ' + f); if (!/\.(glb|gltf)$/i.test(f)) throw new Error('open a .glb or .gltf (convert FBX to GLB first, or open it in the PocketSculpt app and export GLB)');
      const r = await loadFile(f, a.only ? String(a.only).split(',') : null, a.front); await persist();
      return { text: `Opened ${path.basename(f)}: ${r.meshVerts.toLocaleString()} vertices, ${r.tris.toLocaleString()} triangles in ${src.parts.length} part(s); ${src.bones ? src.bones + ' bones (rig kept as is)' : 'no rig'}. Front faces ${r.front}; mirror line x = ${r.symX.toFixed(4)}.` + (src.headY == null ? ' No head bone found: the head is measured from the top of the model.' : '') }; },
    async info() { if (!src) throw new Error('nothing open'); const bb = await ev(() => PSA.bbox()), L = await lm();
      return { json: { file: srcFile, parts: src.all, loaded: src.parts.map(p => p.name), bones: src.bones, size: { x: +(bb[3] - bb[0]).toFixed(4), y: +(bb[4] - bb[1]).toFixed(4), z: +(bb[5] - bb[2]).toFixed(4) }, headHeight: L.headHeight, front: L.front, symX: L.symX, detailMode: detail, undoSteps: (await ev(() => PS.agent.undoN)) } }; },
    async landmarks(a) { if (!src) throw new Error('nothing open'); const L = await lm(); if (a.json) return { json: L };
      return { text: `head height ${L.headHeight}, front ${L.front}, character's left is +x, mirror line x = ${L.symX}\n` + Object.entries(L.points).map(([k, v]) => `${k.padEnd(16)} ${v.p.map(x => x.toFixed(4)).join(', ')}   r ${v.radius}`).join('\n') }; },
    async render(a, cwd) { if (!src) throw new Error('nothing open'); const r = await renderWith(a, cwd); const f = savePng(r.png, a.out || path.join(WORK, `render-${r.id}.png`), cwd); return { text: `${r.id}: ${f}` }; },
    async pick(a) { const cam = renders[a._[0] || lastRender]; if (!cam) throw new Error('unknown render id'); const out = await ev(([c, p]) => PSA.pick(c, p), [cam, pts(a.px)]); return { text: out.map((h, i) => h ? `${i}: ${h.p.map(x => x.toFixed(4)).join(', ')}  normal ${h.n.map(x => x.toFixed(2)).join(', ')}` : `${i}: missed the model`).join('\n') }; },
    async compare(a, cwd) { if (!a.ref) throw new Error('--ref <image> is needed'); const r = await renderWith(a, cwd); const ref = fs.readFileSync(path.resolve(cwd, a.ref)), mimeT = /\.png$/i.test(a.ref) ? 'image/png' : 'image/jpeg';
      const png = await ev(async ([mine, refUrl, size]) => { const load = s => new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = s; }); const [A1, B1] = await Promise.all([load(mine), load(refUrl)]);
        const cv = document.createElement('canvas'); cv.width = size * 3; cv.height = size; const g = cv.getContext('2d'); g.fillStyle = '#2b2d33'; g.fillRect(0, 0, cv.width, cv.height);
        const fit = (img, x) => { const s = Math.min(size / img.width, size / img.height), w = img.width * s, h = img.height * s; g.drawImage(img, x + (size - w) / 2, (size - h) / 2, w, h); };
        fit(A1, 0); fit(B1, size); g.globalAlpha = 1; fit(A1, size * 2); g.globalAlpha = 0.5; fit(B1, size * 2); g.globalAlpha = 1; g.font = `${size / 30}px sans-serif`; g.fillStyle = '#fff'; ['sculpt', 'reference', 'blended'].forEach((t, i) => g.fillText(t, i * size + 12, size / 22)); return cv.toDataURL('image/png'); },
        [r.png, `data:${mimeT};base64,${ref.toString('base64')}`, +(a.size || 768)]);
      const f = savePng(png, a.out || path.join(WORK, `compare-${r.id}.png`), cwd); return { text: `${r.id}: ${f}` }; },
    async stroke(a) { if (!src) throw new Error('nothing open'); const brush = a._[0]; if (!brush) throw new Error('which brush? e.g. stroke clay --at cheekbone_l'); let o = { brush, strength: a.strength != null ? +a.strength : undefined, invert: !!a.invert, mirror: !a['no-mirror'], passes: a.passes ? +a.passes : 1, spacing: a.spacing ? +a.spacing : undefined, autosmooth: a.autosmooth ? +a.autosmooth : undefined, falloff: a.falloff };
      let radius = a.radius ? +a.radius : null;
      if (a.px) { const cam = renders[a.render || lastRender]; if (!cam) throw new Error('--px needs a render id (--render r1)'); const hits = await ev(([c, p]) => PSA.pick(c, p), [cam, pts(a.px)]); if (hits.some(h => !h)) throw new Error('some pixels miss the model'); o.rays = hits.map(h => h.ray); o.path = hits.map(h => h.p); }
      else if (a.points) o.points = pts(a.points);
      else { const L = await resolveAt(a.at); o.points = [L.p]; radius = radius || L.radius; }
      o.radius = radius || (await headSize()) * 0.04; const r = await ev(x => PSA.stroke(x), o); await persist();
      return { text: `${brush} stroke, radius ${o.radius.toFixed(4)}: moved ${r.movedVerts} vertices (most ${r.maxMove}). Undo steps: ${r.undoSteps}` }; },
    async move(a) { return region('move', a, { by: nums(a.by || '0,0,0') }); },
    async scale(a) { const f = nums(a.factor || 1); return region('scale', a, { factor: f.length === 3 ? f : f[0] }); },
    async rotate(a) { return region('rotate', a, { axis: nums(a.axis || '0,1,0'), angle: +(a.angle || 0) }); },
    async texture(a) { return region('noise', a, { kind: a._[0] || 'pores', amount: +(a.amount || 0.0004), scale: +(a.scale || 0.002), seed: +(a.seed || 7), mirror: a.mirror === true }); },
    async undo(a) { const r = await ev(n => PSA.undo(n), +(a._[0] || 1)); await persist(); return { text: 'Undo steps left: ' + r.undoSteps }; },
    async redo(a) { const r = await ev(n => PSA.redo(n), +(a._[0] || 1)); await persist(); return { text: 'Undo steps: ' + r.undoSteps }; },
    async detail(a) { if (!src) throw new Error('nothing open'); const sub = a._[0];
      if (sub === 'start') { const where = a.region || 'face'; let reg = null;
        if (where !== 'all') { const L = await lm(), P = L.points, hh = L.headHeight; if (where === 'face' || where === 'head') { const nb = P.forehead || P.nose_bridge || P.nose_tip, ch = P.chin_bottom || P.chin || P.mouth; const c = nb && ch ? nb.p.map((v, i) => (v + ch.p[i]) / 2) : null; if (!c) throw new Error('could not find the face; use --region all or --region <landmark> --radius r'); if (where === 'head') c[2] -= (L.front === '+z' ? 1 : -1) * hh * 0.25; reg = { center: c, radius: Math.max(hh * (where === 'head' ? 0.75 : 0.5), Math.hypot(...nb.p.map((v, i) => v - ch.p[i])) * 0.62) }; }
          else { const p = await resolveAt(where); reg = { center: p.p, radius: a.radius ? +a.radius : (p.radius || hh * 0.1) * 2.5 }; } }
        lmCache = await lm(); const r = await ev(([n, g]) => PSA.detailStart(n, g), [+(a.levels || 4), reg]); detail = true; await persist();
        return { text: `Detail copy of the ${where === 'all' ? 'whole mesh' : where}: ${r.detailVerts.toLocaleString()} vertices, edges about ${(r.edge * 1000).toFixed(2)} mm (pores want texture --scale of 3 edges or more). Sculpt it, then: detail bake` }; }
      if (sub === 'bake') { const r = await ev(n => PSA.detailBake(n), +(a.size || 2048)); detail = false; lmCache = null; await persist(); const f = path.join(WORK, 'normal-map.png'); fs.writeFileSync(f, Buffer.from(r.png.split(',')[1], 'base64')); return { text: `Baked a ${r.size}px normal map (${f}). Back on the original mesh; save adds the map to its material.` }; }
      throw new Error('detail start | detail bake'); },
    async pose(a, cwd) { if (!src) throw new Error('nothing open'); if (detail) throw new Error('bake the detail first'); const tmp = path.join(WORK, 'pose-check.glb'); await H.save({ _: [tmp], quiet: true }, cwd);
      const pg = await open(); try { await pg.setInputFiles('#file', tmp); await pg.waitForFunction(() => PS.M && PS.M.bones && PS.A.actions.length >= 0 && !document.querySelector('#prog:not([hidden])'), null, { timeout: 180000 }).catch(() => {});
        await pg.waitForTimeout(2500); const acts = await pg.evaluate(() => PS.A.actions.map(x => x.name)); if (!acts.length) throw new Error('this GLB has no animations to pose with (' + await pg.evaluate(() => { const t = document.querySelector('#toast'); return (t ? t.textContent : '') + ' | bones ' + !!(PS.M && PS.M.bones) + ' ch ' + (PS.A.ch ? PS.A.ch.size : 0); }) + ')');
        let k = a.clip == null ? 0 : /^\d+$/.test(String(a.clip)) ? +a.clip : acts.findIndex(n => n.toLowerCase().includes(String(a.clip).toLowerCase())); if (k < 0 || k >= acts.length) throw new Error('clips: ' + acts.map((n, i) => i + ' ' + n).join(', '));
        const png = await pg.evaluate(async ([k, fr, o]) => { const A = PS.A; A.activeAction = k; A.ch = A.actions[k].ch; PS.setFrame(fr); PS.M.armature.updateMatrixWorld(true);
          const b = new THREE.Box3().setFromObject(PS.M.skinned || PS.M.mesh), c = b.getCenter(new THREE.Vector3()), s = b.getSize(new THREE.Vector3()), fov = 24, ext = Math.max(s.x, s.y) * 1.1 / (o.zoom || 1), d = ext / 2 / Math.tan(fov * Math.PI / 360);
          const dir = { front: [0, 0, 1], back: [0, 0, -1], left: [1, 0, 0], right: [-1, 0, 0], 'three-quarter': [0.64, 0.12, 0.76] }[o.view || 'front'] || [0, 0, 1], cam = new THREE.PerspectiveCamera(fov, 1, d / 50, d * 50);
          cam.position.set(c.x + dir[0] * d, c.y + dir[1] * d, c.z + dir[2] * d); cam.lookAt(c); const R = PS.renderer, sz = o.size || 768, sc = PS.scene, mesh = PS.M.skinned || PS.M.mesh, clay = PS.agent.makeMat('clay'); clay.skinning = true;
          const hid = []; sc.traverse(x => { if (x !== mesh && (x.isMesh || x.isLine || x.isPoints) && x.visible) { x.visible = false; hid.push(x); } }); mesh.material = clay; sc.background = new THREE.Color(0x2b2d33); R.setPixelRatio(1); R.setSize(sz, sz, false); R.render(sc, cam); return R.domElement.toDataURL('image/png'); }, [k, +(a.frame || 0), { view: a.view, zoom: a.zoom ? +a.zoom : 1, size: +(a.size || 768) }]);
        const f = savePng(png, a.out || path.join(WORK, `pose-${k}-${a.frame || 0}.png`), cwd); return { text: `${acts[k]} frame ${a.frame || 0}: ${f}` }; } finally { await pg.close(); } },
    async save(a, cwd) { if (!src) throw new Error('nothing open'); if (detail) throw new Error('detail mode is on: run detail bake first (or undo it by opening the file again)'); const out = path.resolve(cwd, a._[0] || 'sculpted.glb');
      const r = await ev(() => PSA.positions()), P = new Float32Array(Buffer.from(r.pos, 'base64').buffer.slice(0)), N = new Float32Array(Buffer.from(r.nrm, 'base64').buffer.slice(0));
      const nrm = await ev(() => PSA.normalMap()), nrmPng = nrm ? Buffer.from(nrm.split(',')[1], 'base64') : null;
      if (/\.psproj$/i.test(out)) { const tmp = path.join(WORK, path.basename(out).replace(/\.psproj$/i, '') + '.glb'); const fresh = await readCharacter(srcFile, src.only, front); await writeCharacter(fresh, tmp, P, N, nrmPng);
        const pg = await open(); try { await pg.setInputFiles('#file', tmp); await pg.waitForFunction(() => PS.M && PS.M.geo, null, { timeout: 180000 }); await pg.waitForTimeout(1500);
          const b = await pg.evaluate(async () => { const u = await PS.agent.projectFileBytes(); let s = ''; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000)); return btoa(s); });
          fs.writeFileSync(out, Buffer.from(b, 'base64')); } finally { await pg.close(); } return { text: `Saved PocketSculpt project ${out}` }; }
      const fresh = await readCharacter(srcFile, src.only, front); await writeCharacter(fresh, out, P, N, nrmPng);
      return { text: a.quiet ? '' : `Saved ${out}: the original GLB with the new shape${nrmPng ? ' and the baked normal map' : ''}; rig, weights, animations and materials untouched.` }; },
    async js(a) { const r = await ev(code => { const v = (0, eval)(code); return typeof v === 'object' ? JSON.stringify(v) : String(v); }, a._.join(' ')); return { text: r }; }, // for debugging: run JavaScript in the page
    async close() { setTimeout(async () => { try { await browser.close(); } catch {} process.exit(0); }, 100); return { text: 'bye' }; },
  };
  async function region(op, a, extra) { if (!src) throw new Error('nothing open'); const L = await resolveAt(a.at); const radius = a.radius ? +a.radius : L.radius || (await headSize()) * 0.08;
    const r = await ev(([op, o]) => PSA[op](o), [op, { center: L.p, radius, mirror: !a['no-mirror'], connected: !a.straight, falloff: a.falloff, ...extra }]); await persist();
    return { text: `${op === 'noise' ? 'texture' : op} at ${a.at} (radius ${radius.toFixed(4)}): moved ${r.movedVerts} vertices (most ${r.maxMove}). Undo steps: ${r.undoSteps}` }; }

  const srv = http.createServer((req, res) => {
    if (req.url === '/ping') { res.end('ok'); return; }
    let body = ''; req.on('data', c => body += c); req.on('end', async () => { let out;
      try { const { cmd, args, cwd } = JSON.parse(body); if (!H[cmd]) throw new Error(`unknown command "${cmd}" (node ps.mjs help)`); out = { ok: true, ...(await H[cmd](args, cwd)) }; }
      catch (e) { out = { ok: false, error: e.message || String(e) }; }
      res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(out)); });
  });
  srv.listen(PORT, '127.0.0.1', () => console.log('PocketSculpt listening on ' + PORT));
  // stop after an hour with nothing to do
  let lastUse = Date.now(); srv.on('request', () => lastUse = Date.now()); setInterval(() => { if (Date.now() - lastUse > 3600e3) { browser.close().finally(() => process.exit(0)); } }, 60e3).unref();
}
main().catch(e => { console.error(e.stack || e.message); process.exit(1); });
