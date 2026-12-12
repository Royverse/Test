// The scenes the shader check compiles (shader_check.ts): every custom material, on stand-in geometry, under the kinds of
// light and environment the game gives them. Add a scene here for any new shader.
import * as THREE from 'three';
import { bodyMaterial } from '../src/render/fighter';
import { bakedMaterial } from '../src/render/baked';
import { royEyeMaterial } from '../src/render/roy_eye';
import { addOutline, enableDqs, prepOutline } from '../src/render/cel';
import { TIERS, type TierCfg } from '../src/render/device';
import { SkyArena } from '../src/sky/arena';
import { SkyFX } from '../src/sky/fx';
import { FX } from '../src/render/fx';
import { Post } from '../src/render/post';

const tex = (): THREE.DataTexture => { const t = new THREE.DataTexture(new Uint8Array(16), 2, 2); t.needsUpdate = true; return t; };

function skinnedBox(mat: THREE.Material): THREE.SkinnedMesh {
  const g = new THREE.BoxGeometry(0.3, 1.7, 0.2, 1, 4, 1);
  const n = g.getAttribute('position').count;
  g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(new Uint16Array(n * 4), 4));
  const w = new Float32Array(n * 4); for (let i = 0; i < n; i++) w[i * 4] = 1;
  g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(w, 4));
  const bone = new THREE.Bone();
  const m = new THREE.SkinnedMesh(g, mat);
  m.add(bone);
  m.bind(new THREE.Skeleton([bone]));
  return m;
}

export function litScene(): THREE.Scene {
  const scene = new THREE.Scene();
  scene.add(new THREE.HemisphereLight(0xffffff, 0x404040, 1));
  scene.add(new THREE.DirectionalLight(0xffffff, 1));
  for (let i = 0; i < 4; i++) scene.add(new THREE.PointLight(0xffffff, 1, 5));
  const env = new THREE.DataTexture(new Uint8Array(4), 1, 1);
  env.image = { data: new Uint8Array(4), width: 768, height: 1024 } as unknown as ImageData;
  env.mapping = ((THREE as unknown as { CubeUVReflectionMapping?: number }).CubeUVReflectionMapping ?? 306) as THREE.Mapping;
  scene.environment = env;
  scene.fog = new THREE.FogExp2(0x88aacc, 0.002);
  return scene;
}

export function shaderScenes(): { name: string; scene: THREE.Scene; camera: THREE.Camera }[] {
  const camera = new THREE.PerspectiveCamera(30, 2, 0.1, 500);
  const out: { name: string; scene: THREE.Scene; camera: THREE.Camera }[] = [];
  {
    const scene = litScene();
    const { mat, u } = bodyMaterial(tex(), tex(), new THREE.Color(0.6, 0.3, 1));
    const body = skinnedBox(mat);
    // (the outline's own normals and widths, and dual quaternion skinning, as the game's fighters have them)
    prepOutline(body.geometry, ['hips'], { c: new THREE.Vector3(0, 0.7, 0), r: 0.1 }, 0.6);
    const line = addOutline(body, null, new THREE.Color(0.02, 0.01, 0.03), u);
    enableDqs(body, u, line);
    scene.add(body);
    out.push({ name: 'glass-body', scene, camera });
  }
  {
    const scene = litScene();
    const src = new THREE.MeshStandardMaterial({ map: tex(), normalMap: tex(), roughnessMap: tex() });
    const v = new THREE.Vector3();
    const { mat, u } = bakedMaterial(src, new THREE.Color(0.2, 0.5, 1), { elbowL: v, tipL: v, elbowR: v, tipR: v }, 1.47);
    const body = skinnedBox(mat);
    prepOutline(body.geometry, ['hips'], { c: new THREE.Vector3(0, 0.7, 0), r: 0.1 }, 0.6);
    const line = addOutline(body, src.map, new THREE.Color(0.2, 0.15, 0.17), u, 0.35);
    enableDqs(body, u, line);
    scene.add(body);
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.01), royEyeMaterial());
    eye.geometry.setAttribute('_eye', eye.geometry.getAttribute('position'));
    scene.add(eye);
    out.push({ name: 'baked-body', scene, camera });
  }
  {
    // SKYBREAK: the arena (the lake under it, the spires, the islands) and its light (beams, blasts, cages, auras)
    const tier: TierCfg = { tier: 'high', pixelRatio: 1, ...TIERS.high };
    const scene = litScene();
    const arena = new SkyArena(tier);
    scene.add(arena.group);
    const fx = new SkyFX();
    fx.group.traverse((o) => { o.visible = true; });
    scene.add(fx.group);
    out.push({ name: 'sky-arena', scene, camera });
    const lite = litScene();
    lite.add(new SkyArena({ tier: 'lite', pixelRatio: 1, ...TIERS.lite }).group);
    out.push({ name: 'sky-arena-lite', scene: lite, camera });
  }
  {
    // the ground fight's effects (sparks, rings, bolts, hit marks) and the post composite (flash, ink frame)
    const scene = litScene();
    const fx = new FX(64, true);
    fx.group.traverse((o) => { o.visible = true; });
    scene.add(fx.group);
    const tier: TierCfg = { tier: 'high', pixelRatio: 1, ...TIERS.high };
    const post = new Post({} as THREE.WebGLRenderer, tier);
    scene.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), post.comp));
    out.push({ name: 'ground-fx-post', scene, camera });
  }
  return out;
}
