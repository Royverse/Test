// Decode a KTX2 (Basis) texture to RGBA8 on the CPU, with three's own Basis transcoder (no GPU): so the tools can look
// at a fighter's real albedo and masks.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
type Basis = { initializeBasis(): void; KTX2File: new (b: Uint8Array) => {
  isValid(): boolean; getWidth(): number; getHeight(): number; startTranscoding(): boolean;
  getImageTranscodedSizeInBytes(l: number, la: number, f: number, fmt: number): number;
  transcodeImage(dst: Uint8Array, l: number, la: number, f: number, fmt: number, a: number, b: number, c: number): boolean;
  close(): void; delete(): void; } };
let basis: Promise<Basis> | null = null;
function load(): Promise<Basis> {
  if (!basis) {
    const dir = path.dirname(require.resolve('three/examples/jsm/libs/basis/basis_transcoder.js'));
    const BASIS = require(path.join(dir, 'basis_transcoder.js')) as (m: object) => Promise<Basis>;
    const wasmBinary = fs.readFileSync(path.join(dir, 'basis_transcoder.wasm'));
    basis = BASIS({ wasmBinary }).then((b) => { b.initializeBasis(); return b; });
  }
  return basis;
}
export interface Rgba { w: number; h: number; data: Uint8Array }
/** RGBA8 (cTFRGBA32 = 13) of mip 0 */
export async function decodeKtx2(bytes: Uint8Array): Promise<Rgba> {
  const B = await load();
  const f = new B.KTX2File(bytes);
  if (!f.isValid() || !f.startTranscoding()) throw new Error('ktx2: invalid');
  const w = f.getWidth(), h = f.getHeight();
  const data = new Uint8Array(f.getImageTranscodedSizeInBytes(0, 0, 0, 13));
  if (!f.transcodeImage(data, 0, 0, 0, 13, 0, -1, -1)) throw new Error('ktx2: transcode failed');
  f.close(); f.delete();
  return { w, h, data };
}
