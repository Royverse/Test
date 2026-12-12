// A WebGL 2 context mocked just far enough for three.js's renderer to build programs and walk through a frame, with no
// GPU and no browser: the shader check (shader_check.ts) reads the sources it is handed, the sky's smoke run
// (sky_smoke.ts) drives the whole mode through it. Draw calls do nothing.
export function mockGL(sources: { type: 'vert' | 'frag'; src: string }[]): WebGL2RenderingContext {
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
    if (n === 'MAX_VERTEX_ATTRIBS') return 16;
    if (n.startsWith('MAX_')) return 4096;
    if (n === 'ALIASED_LINE_WIDTH_RANGE') return new Float32Array([1, 1]);
    return 0;
  };
  const fns: Record<string, (...a: unknown[]) => unknown> = {
    getContextAttributes: () => ({ alpha: true, antialias: true, depth: true, stencil: false, premultipliedAlpha: true, preserveDrawingBuffer: false, powerPreference: 'default', failIfMajorPerformanceCaveat: false, xrCompatible: false }),
    getParameter: (p) => param(p as number),
    // (no multisampled-render-to-texture: three would call its entry points; plain MSAA renderbuffers it can mock)
    getExtension: (n) => (/multisampled_render_to_texture/i.test(String(n)) ? null : {}),
    getSupportedExtensions: () => [],
    getShaderPrecisionFormat: () => ({ precision: 23, rangeMin: 127, rangeMax: 127 }),
    createShader: (t) => { const s = {}; shaders.set(s, { type: t === VERT ? 'vert' : 'frag', src: '' }); return s; },
    shaderSource: (s, src) => { const r = shaders.get(s as object); if (r) { r.src = src as string; sources.push(r); } },
    getShaderParameter: () => true,
    // linked, and done (37297: KHR_parallel_shader_compile's COMPLETION_STATUS_KHR, which three hard-codes)
    getProgramParameter: (_p, k) => (k === 37297 || names.get(k as number) === 'LINK_STATUS' ? true : 0),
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
      const c = consts.get(k);
      if (c !== undefined) return c;
      if (/^[A-Z0-9_]+$/.test(k)) {
        if (!consts.has(k)) { consts.set(k, next); names.set(next, k); if (k === 'VERTEX_SHADER') VERT = next; next++; }
        return consts.get(k);
      }
      if (k === 'canvas') return null;
      if (k === 'drawingBufferWidth' || k === 'drawingBufferHeight') return 1024;
      if (k === 'then') return undefined;
      // one function per name, made once: a fresh closure per access would put the mock's own garbage in the
      // allocation counts the frame bench takes
      // (create* hand back a fresh handle; every other call returns nothing, as the real ones do)
      return (fns[k] = k.startsWith('create') || k.startsWith('fenceSync') ? () => ({}) : () => undefined);
    },
  });
  void (gl as unknown as Record<string, number>).VERTEX_SHADER;
  return gl as unknown as WebGL2RenderingContext;
}
