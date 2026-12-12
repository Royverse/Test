#!/usr/bin/env node
// npm run assets [-- --quick] [-- --only vela,roy,rooftop,keyart] [-- --skip-blender]
//
// Rebuilds every 3D asset from the Blender scripts in tools/blender, then optimises them for phones:
//   meshes  -> meshopt-compressed, quantised GLB
//   textures-> KTX2 (UASTC + zstd, mipmapped), GPU-compressed on every phone
//   backdrop-> WebP (it is only ever drawn once per frame as the sky)
//   key art -> WebP (the loading screen's portrait of Vela)
// and checks the budgets: 15k triangles per fighter, the arena's triangles, and the download size.
// Exports land in public/assets (committed). Previews land in docs/assets (committed). Blender is never committed.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dedup, prune, quantize, meshopt, weld } from '@gltf-transform/functions';
import { MeshoptEncoder, MeshoptDecoder } from 'meshoptimizer';
import { encodeToKTX2 } from 'ktx2-encoder';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BUILD = path.join(ROOT, 'build/assets');
const OUT = path.join(ROOT, 'public/assets');
const PREVIEW = path.join(ROOT, 'docs/assets');
const argv = process.argv.slice(2);
const QUICK = argv.includes('--quick');
const SKIP = argv.includes('--skip-blender');
const onlyArg = argv.find((a) => a.startsWith('--only'));
const ONLY = onlyArg ? (onlyArg.includes('=') ? onlyArg.split('=')[1] : argv[argv.indexOf(onlyArg) + 1]).split(',') : null;

const BUDGET = { fighterTris: 15000, arenaTris: 20000, totalMB: 12 };
// the ranges the Blender scripts encode HDR light with (stored = (linear / range) ^ (1/2.2)); the game decodes them
export const RANGES = { lightmap: 6.0, backdrop: 4.0 };

function findBlender() {
  if (process.env.BLENDER && fs.existsSync(process.env.BLENDER)) return process.env.BLENDER;
  const tools = path.join(os.homedir(), 'tools');
  if (fs.existsSync(tools)) {
    const dirs = fs.readdirSync(tools).filter((d) => d.startsWith('blender-')).sort().reverse();
    for (const d of dirs) {
      const p = path.join(tools, d, 'blender');
      if (fs.existsSync(p)) return p;
    }
  }
  try {
    return execFileSync('which', ['blender']).toString().trim();
  } catch {
    return null;
  }
}

function runBlender(blender, script, preview) {
  const args = ['-b', '--factory-startup', '-P', path.join(ROOT, 'tools/blender', script), '--', '--out', BUILD,
    '--preview', path.join(PREVIEW, preview)];
  if (QUICK) args.push('--quick');
  const t = Date.now();
  console.log(`blender ${script}${QUICK ? ' (quick)' : ''} ...`);
  const out = execFileSync(blender, args, { maxBuffer: 1 << 28, cwd: ROOT }).toString();
  for (const line of out.split('\n')) if (/^\[\s*\d/.test(line)) console.log('   ', line);
  console.log(`  ${script} done in ${((Date.now() - t) / 1000).toFixed(0)}s`);
}

async function ktx2(png, { normal = false, srgb = false, max = 0 } = {}) {
  // `max`: shipped no larger than this (the bake stays sharp for the look-dev renders; a phone gets what it can use)
  let img = sharp(png);
  if (max) img = img.resize({ width: max, height: max, fit: 'inside', withoutEnlargement: true, kernel: 'lanczos3' });
  const { data, info } = await img.ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return encodeToKTX2(new Uint8Array(png), {
    isUASTC: true, needSupercompression: true, generateMipmap: true, isNormalMap: normal, isPerceptual: srgb,
    enableRDO: !normal, rdoQualityLevel: 1.0, enableDebug: false,
    imageDecoder: async () => ({ width: info.width, height: info.height, data: new Uint8Array(data) }),
  });
}

/** meshopt + quantise a GLB, and swap its PNG textures for KTX2 */
async function optimiseGLB(src, dst, texRules) {
  await MeshoptEncoder.ready;
  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({
    'meshopt.encoder': MeshoptEncoder, 'meshopt.decoder': MeshoptDecoder,
  });
  const doc = await io.read(src);
  await doc.transform(dedup(), prune(), weld({}), quantize({ quantizeNormal: 10, quantizeTexcoord: 14, quantizePosition: 14 }),
    meshopt({ encoder: MeshoptEncoder, level: 'medium' }));
  const ext = doc.createExtension((await import('@gltf-transform/extensions')).KHRTextureBasisu).setRequired(true);
  void ext;
  for (const tex of doc.getRoot().listTextures()) {
    const name = tex.getName() || tex.getURI();
    const rule = texRules(name);
    const t = Date.now();
    const out = await ktx2(Buffer.from(tex.getImage()), rule);
    console.log(`    ${name}: ${(tex.getImage().byteLength / 1024).toFixed(0)} KB png -> ${(out.length / 1024).toFixed(0)} KB ktx2 (${Date.now() - t} ms)`);
    tex.setImage(out).setMimeType('image/ktx2');
  }
  await io.write(dst, doc);
  let tris = 0;
  const meshes = {};
  for (const mesh of doc.getRoot().listMeshes()) {
    let n = 0;
    for (const prim of mesh.listPrimitives()) {
      const idx = prim.getIndices();
      n += idx ? idx.getCount() / 3 : prim.getAttribute('POSITION').getCount() / 3;
    }
    meshes[mesh.getName()] = n;
    tris += n;
  }
  return { tris, meshes, bytes: fs.statSync(dst).size };
}

async function main() {
  fs.mkdirSync(BUILD, { recursive: true });
  fs.mkdirSync(OUT, { recursive: true });
  fs.mkdirSync(PREVIEW, { recursive: true });
  const want = (k) => !ONLY || ONLY.includes(k);
  if (!SKIP) {
    const blender = findBlender();
    if (!blender) {
      console.error('Blender not found. Set BLENDER=/path/to/blender, or install it to ~/tools/blender-<version>/.');
      process.exit(2);
    }
    console.log('using', blender);
    if (want('vela')) runBlender(blender, 'build_vela.py', 'vela.png');
    if (want('roy')) runBlender(blender, 'build_roy.py', 'roy.png');
    if (want('rooftop')) runBlender(blender, 'build_rooftop.py', 'rooftop.png');
    if (want('keyart')) runBlender(blender, 'render_keyart.py', 'keyart.png'); // poses build/assets/vela.glb, so after vela
  }
  const report = { built: new Date().toISOString().slice(0, 10), quick: QUICK, ranges: RANGES, files: {} };
  const prev = path.join(OUT, 'manifest.json');
  if (fs.existsSync(prev)) Object.assign(report.files, JSON.parse(fs.readFileSync(prev, 'utf8')).files);

  if (want('vela') && fs.existsSync(path.join(BUILD, 'vela.glb'))) {
    console.log('vela.glb');
    const r = await optimiseGLB(path.join(BUILD, 'vela.glb'), path.join(OUT, 'vela.glb'),
      (n) => ({ normal: /normal/i.test(n) }));
    report.files['vela.glb'] = r;
    fs.copyFileSync(path.join(BUILD, 'vela_rig.json'), path.join(OUT, 'vela_rig.json'));
    if (r.tris > BUDGET.fighterTris) throw new Error(`vela: ${r.tris} triangles is over the ${BUDGET.fighterTris} budget`);
  }
  if (want('roy') && fs.existsSync(path.join(BUILD, 'roy.glb'))) {
    console.log('roy.glb');
    // his colour at the bake's full size (his face fills the screen in STORMBOW's close-up); the normals at Vela's 1024
    const r = await optimiseGLB(path.join(BUILD, 'roy.glb'), path.join(OUT, 'roy.glb'),
      (n) => ({ normal: /normal/i.test(n), max: /normal/i.test(n) ? 1024 : 0 }));
    report.files['roy.glb'] = r;
    fs.copyFileSync(path.join(BUILD, 'roy_rig.json'), path.join(OUT, 'roy_rig.json'));
    if (r.tris > BUDGET.fighterTris) throw new Error(`roy: ${r.tris} triangles is over the ${BUDGET.fighterTris} budget`);
  }
  if (want('rooftop') && fs.existsSync(path.join(BUILD, 'arena.glb'))) {
    console.log('arena.glb');
    const r = await optimiseGLB(path.join(BUILD, 'arena.glb'), path.join(OUT, 'arena.glb'), () => ({}));
    report.files['arena.glb'] = r;
    if (r.tris > BUDGET.arenaTris) throw new Error(`arena: ${r.tris} triangles is over the ${BUDGET.arenaTris} budget`);
    const bd = path.join(BUILD, 'backdrop.png');
    if (fs.existsSync(bd)) {
      await sharp(bd).webp({ quality: 84, effort: 5 }).toFile(path.join(OUT, 'backdrop.webp'));
      report.files['backdrop.webp'] = { bytes: fs.statSync(path.join(OUT, 'backdrop.webp')).size };
    }
    const env = path.join(BUILD, 'env.hdr');
    if (fs.existsSync(env)) {
      fs.copyFileSync(env, path.join(OUT, 'env.hdr'));
      report.files['env.hdr'] = { bytes: fs.statSync(env).size };
    }
  }
  if (want('keyart') && fs.existsSync(path.join(BUILD, 'keyart.png'))) {
    // the loading screen's portrait: one WebP for every screen (it is drawn cover-fit), and where her eyes are
    await sharp(path.join(BUILD, 'keyart.png')).webp({ quality: 88, effort: 6 }).toFile(path.join(OUT, 'keyart.webp'));
    report.files['keyart.webp'] = { bytes: fs.statSync(path.join(OUT, 'keyart.webp')).size };
    fs.copyFileSync(path.join(BUILD, 'keyart.json'), path.join(OUT, 'keyart.json'));
  }
  // (the KTX2 transcoder ships in the JS bundle: three's KTX2Loader imports it, and Vite hashes it)

  const total = Object.values(report.files).reduce((a, f) => a + f.bytes, 0);
  report.totalBytes = total;
  fs.writeFileSync(prev, JSON.stringify(report, null, 2) + '\n');
  console.log('\nassets:');
  for (const [k, f] of Object.entries(report.files)) console.log(`  ${k.padEnd(16)} ${(f.bytes / 1024).toFixed(0).padStart(6)} KB${f.tris ? `  ${f.tris} tris` : ''}`);
  console.log(`  total            ${(total / 1048576).toFixed(2)} MB (budget ${BUDGET.totalMB} MB)`);
  if (total > BUDGET.totalMB * 1048576) throw new Error('over the download budget');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
