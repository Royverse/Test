// What this device can draw. Adapted from Mother City's device probe: the chip by name against a table of known chips
// (scored against an Intel UHD 620 = 1.0), the kind of device, then the player's own choice (?q=lite|medium|high, or
// the title screen's Quality setting) has the last word. Phones never start on high: they throttle after a few minutes.
export type Tier = 'lite' | 'medium' | 'high';

export interface TierCfg {
  tier: Tier;
  pixelRatio: number; // cap on devicePixelRatio
  msaa: number; // samples on the scene target
  bloomMips: number;
  reflection: number; // planar reflection resolution scale (0: none, env map only)
  rain: number; // streaks
  particles: number; // max FX particles
  ribbon: boolean;
  shards: boolean;
}

export const TIERS: Record<Tier, Omit<TierCfg, 'tier' | 'pixelRatio'> & { maxDpr: number }> = {
  lite: { maxDpr: 1.5, msaa: 4, bloomMips: 4, reflection: 0, rain: 260, particles: 260, ribbon: true, shards: false },
  medium: { maxDpr: 1.75, msaa: 4, bloomMips: 5, reflection: 0.35, rain: 700, particles: 600, ribbon: true, shards: true },
  high: { maxDpr: 2, msaa: 4, bloomMips: 6, reflection: 0.5, rain: 1400, particles: 1200, ribbon: true, shards: true },
};

const SOFTWARE = /swiftshader|llvmpipe|softpipe|software|basic render|mesa offscreen/i;
const GPUS: [RegExp, number][] = [
  [/rtx\s*[45]0\d0/i, 12], [/rtx\s*[23]0\d0/i, 8], [/rtx/i, 6], [/gtx\s*1[06]\d0/i, 4], [/gtx/i, 2],
  [/rx\s*[5-9]\d{3}/i, 6], [/radeon.*(7[68]0m|8[0-9]0m)/i, 3], [/radeon/i, 1.5],
  [/\barc\b/i, 4], [/iris.*xe|\bxe\s*graphics/i, 2], [/iris/i, 1.3], [/uhd/i, 1], [/hd\s*graphics/i, 0.5],
  [/apple\s*m\d+\s*(max|ultra|pro)/i, 8], [/apple\s*m\d/i, 4],
  [/adreno.*(8\d\d|7[3-9]\d)/i, 2.6], [/adreno.*7[0-2]\d/i, 1.4], [/adreno.*6[4-9]\d/i, 1], [/adreno.*6[0-3]\d/i, 0.5], [/adreno/i, 0.3],
  [/immortalis/i, 2.6], [/mali-g7[1-9]\d/i, 1.4], [/mali-g6[1-9]\d/i, 0.9], [/mali-g7[6-8]\b/i, 0.9], [/mali/i, 0.3],
  [/xclipse/i, 1.6], [/powervr/i, 0.3],
];

export interface Device {
  gpu: string;
  handheld: boolean;
  phone: boolean;
  score: number;
  software: boolean;
}

export function probeDevice(gl: WebGL2RenderingContext): Device {
  const ua = navigator.userAgent || '';
  const iPad = /iPad/i.test(ua) || (/Macintosh/i.test(ua) && navigator.maxTouchPoints > 1);
  const handheld = /Android|iPhone|iPod/i.test(ua) || iPad || matchMedia('(pointer: coarse) and (hover: none)').matches;
  const phone = handheld && Math.min(screen.width, screen.height) < 600;
  let gpu = '';
  try {
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    gpu = String(gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER) || '');
  } catch { /* hidden */ }
  const software = SOFTWARE.test(gpu);
  let score = handheld ? 0.6 : 1;
  for (const [re, s] of GPUS) if (re.test(gpu)) { score = s; break; }
  if (/apple gpu/i.test(gpu)) score = phone ? 1.4 : handheld ? 2.2 : 3;
  if (software) score = 0.05;
  // a phone with little memory or few cores is a budget phone whatever its GPU says (and WebKit hides the GPU's
  // name): it starts on lite rather than throttling into it
  const nav = navigator as Navigator & { deviceMemory?: number };
  if (handheld && ((nav.deviceMemory !== undefined && nav.deviceMemory <= 3) || (navigator.hardwareConcurrency || 8) <= 4)) score = Math.min(score, 0.7);
  return { gpu, handheld, phone, score, software };
}

export function chooseTier(d: Device, forced?: string | null): TierCfg {
  let tier: Tier;
  if (forced === 'lite' || forced === 'medium' || forced === 'high') tier = forced;
  else if (d.software || d.score < 0.8) tier = 'lite';
  else if (d.handheld) tier = d.score >= 1.3 ? 'medium' : 'lite';
  else tier = d.score >= 2.5 ? 'high' : 'medium';
  const t = TIERS[tier];
  const dpr = window.devicePixelRatio || 1;
  // (multisampling is close to free on a phone's tiled GPU, so even the lite tier keeps its edges clean; only a software
  // renderer, which pays for every sample, goes without)
  return { tier, pixelRatio: Math.min(dpr, t.maxDpr), msaa: d.software ? 0 : t.msaa, bloomMips: t.bloomMips, reflection: t.reflection,
    rain: t.rain, particles: t.particles, ribbon: t.ribbon, shards: t.shards };
}
