// npm run shaders: compile every custom shader the way three.js would build it, and check each with glslangValidator
// (the Khronos reference compiler), with no browser. A WebGL 2 context is mocked just far enough for three's renderer to
// assemble its programs (prefix, defines, chunks, every onBeforeCompile), the sources are captured as they are handed
// to the "GPU", and each is compiled as GLSL ES 3.00. A typo in a shader string fails here, not on a phone.
// Needs glslangValidator on the PATH (apt: glslang-tools); without it, it says so and passes.
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as THREE from 'three';
import { shaderScenes } from './shader_scenes';

function mockGL(sources: { type: 'vert' | 'frag'; src: string }[]): WebGL2RenderingContext {
  const names = new Map<number, string>();
  const consts = new Map<string, number>();
  let next = 0x8000;
  const shaders = new Map<object, { type: 'vert' | 'frag'; src: string }>();
  let VERT = 0;
  const param = (p: number): unknown => {
    const n = names.get(p) ?? '';
    if (n === 'VERSION') return 'WebGL 2.0';
    if (n === 'SHADING_LANGUAGE_VERSION') return 'WebGL GLSL ES 3.00';
    if (n === 'SCISSOR_BOX' || n === 'VIEWPORT') return new Int32Array([0, 0, 1024, 1024]);
    if (n.startsWith('MAX_')) return 4096;
    if (n === 'ALIASED_LINE_WIDTH_RANGE') return new Float32Array([1, 1]);
    return 0;
  };
  const fns: Record<string, (...a: unknown[]) => unknown> = {
    getContextAttributes: () => ({ alpha: true, antialias: true, depth: true, stencil: false, premultipliedAlpha: true, preserveDrawingBuffer: false, powerPreference: 'default', failIfMajorPerformanceCaveat: false, xrCompatible: false }),
    getParameter: (p) => param(p as number),
    getExtension: () => ({}),
    getSupportedExtensions: () => [],
    getShaderPrecisionFormat: () => ({ precision: 23, rangeMin: 127, rangeMax: 127 }),
    createShader: (t) => { const s = {}; shaders.set(s, { type: t === VERT ? 'vert' : 'frag', src: '' }); return s; },
    shaderSource: (s, src) => { const r = shaders.get(s as object); if (r) { r.src = src as string; sources.push(r); } },
    getShaderParameter: () => true,
    getProgramParameter: (_p, k) => (names.get(k as number) === 'LINK_STATUS' ? true : 0),
    getProgramInfoLog: () => '',
    getShaderInfoLog: () => '',
    getShaderSource: (s) => shaders.get(s as object)?.src ?? '',
    getUniformLocation: () => ({}),
    getAttribLocation: () => -1,
    getActiveUniform: () => null,
    getActiveAttrib: () => null,
    checkFramebufferStatus: () => consts.get('FRAMEBUFFER_COMPLETE'),
    isContextLost: () => false,
    getError: () => 0,
  };
  const gl = new Proxy({} as Record<string, unknown>, {
    get(_t, k: string) {
      if (k in fns) return fns[k];
      if (/^[A-Z0-9_]+$/.test(k)) {
        if (!consts.has(k)) { consts.set(k, next); names.set(next, k); if (k === 'VERTEX_SHADER') VERT = next; next++; }
        return consts.get(k);
      }
      if (k === 'canvas') return null;
      if (k === 'drawingBufferWidth' || k === 'drawingBufferHeight') return 1024;
      if (k === 'then') return undefined;
      return () => ({});
    },
  });
  void (gl as unknown as Record<string, number>).VERTEX_SHADER;
  return gl as unknown as WebGL2RenderingContext;
}

const which = spawnSync('glslangValidator', ['--version']);
if (which.error) { console.log('shaders: glslangValidator not found (apt install glslang-tools): skipped'); process.exit(0); }

const sources: { type: 'vert' | 'frag'; src: string }[] = [];
const canvas = { width: 1024, height: 1024, style: {}, addEventListener() {}, removeEventListener() {}, getContext: () => null } as unknown as HTMLCanvasElement;
(globalThis as unknown as { self: unknown }).self ??= globalThis;
const renderer = new THREE.WebGLRenderer({ canvas, context: mockGL(sources) });
renderer.debug.checkShaderErrors = false;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sl-shaders-'));
let bad = 0, n = 0;
const seen = new Set<string>();
for (const { name, scene, camera } of shaderScenes()) {
  sources.length = 0;
  renderer.compile(scene, camera);
  for (const s of sources) {
    if (seen.has(s.src)) continue;
    seen.add(s.src);
    n++;
    const file = path.join(tmp, `${name}-${n}.${s.type}`);
    // (glslang knows `average` as a built-in of an extension; three's common chunk declares its own)
    fs.writeFileSync(file, s.src.replace(/\baverage\b/g, 'slAverage_'));
    try { execFileSync('glslangValidator', [file], { stdio: 'pipe' }); }
    catch (e) {
      bad++;
      const out = String((e as { stdout?: Buffer }).stdout ?? e);
      console.log(`✗ ${name} (${s.type}) ${file}\n${out.split('\n').filter((l) => /ERROR/.test(l)).slice(0, 8).join('\n')}`);
    }
  }
  console.log(`  ${name}: ${sources.length} stages`);
}
console.log(bad ? `shaders: ${bad} of ${n} failed` : `shaders: all ${n} compile`);
process.exit(bad ? 1 : 0);
