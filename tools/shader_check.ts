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
import { mockGL } from './mockgl';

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
