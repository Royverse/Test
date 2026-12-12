// Warm the GPU before a fight, so the first punch, the first power and the first KO don't hitch.
//
// renderer.compileAsync() builds every material's program (three r187 walks every object for materials, hidden or
// not, and compiles against the lights that are visible), but a program is only part of what a first draw costs: the
// geometry's buffers, its vertex array and every texture are uploaded the first time the object is actually drawn,
// and a hit's sparks, a super's pillar or a KO's shards are hidden until that moment. Hence the old "shader hitch"
// that is mostly upload (three.js forum, "Reduce first render lag? renderer.compileAsync() is not doing anything";
// MDN's WebGL best practices: upload before drawing starts). So: show everything that can draw, turn culling off,
// draw one frame through the real path (the reflection, the scene target, the bloom chain), and put it all back.
//
// Lights are left as they are: a light switched on changes every lit material's program key, so the frame would
// compile programs the game never uses. A stage's whole group can be kept out (the other stage, with its own lights).
import * as THREE from 'three';

/** draw one frame with every drawable thing in `scene` shown and unculled (except under `keepHidden`), then restore */
export function warmDraw(scene: THREE.Object3D, keepHidden: THREE.Object3D[], draw: () => void): number {
  const saved: { o: THREE.Object3D; visible: boolean; culled: boolean }[] = [];
  const skip = new Set(keepHidden);
  const visit = (o: THREE.Object3D) => {
    if (skip.has(o)) return;
    if (!(o as THREE.Light).isLight) {
      saved.push({ o, visible: o.visible, culled: o.frustumCulled });
      o.visible = true;
      o.frustumCulled = false;
    }
    for (const c of o.children) visit(c);
  };
  visit(scene);
  try { draw(); } finally {
    for (const s of saved) { s.o.visible = s.visible; s.o.frustumCulled = s.culled; }
  }
  return saved.length;
}

/** every texture the scene's materials point at, uploaded now (a texture used only by a hidden material would wait) */
export function uploadTextures(renderer: THREE.WebGLRenderer, scene: THREE.Object3D): number {
  const seen = new Set<THREE.Texture>();
  scene.traverse((o) => {
    const m = (o as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
    if (!m) return;
    for (const mat of Array.isArray(m) ? m : [m]) {
      for (const v of Object.values(mat as unknown as Record<string, unknown>)) if (v && (v as THREE.Texture).isTexture) seen.add(v as THREE.Texture);
      const u = (mat as THREE.ShaderMaterial).uniforms;
      if (u) for (const k in u) { const v = u[k].value; if (v && (v as THREE.Texture).isTexture) seen.add(v as THREE.Texture); }
    }
  });
  for (const t of seen) {
    // a render target's texture is the target's business; the rest go up now
    if ((t as unknown as { isRenderTargetTexture?: boolean }).isRenderTargetTexture) continue;
    if ((t as THREE.Texture).image === undefined || (t as THREE.Texture).image === null) continue;
    renderer.initTexture(t);
  }
  return seen.size;
}
