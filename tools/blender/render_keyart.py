# STRIKELIGHT key art: VELA, the Lantern Dancer, for the loading screen. Made from her own game mesh, so the art and
# the fighter are the same body.
#
#   1. FIGURE: build/assets/vela.glb (from build_vela.py), posed with IK into a high guard, turned a little, head bowed
#      so she looks out from under her brow. Black night-glass; her veins of light from the masks texture (G); the
#      lantern at her heart; two slits of light for eyes.
#   2. SKY (painted with numpy, in linear light, on a plane that fills the camera's view far behind her): a storm,
#      a pale moon set behind her head like a halo, clouds with silver edges, lightning. The plane is in the render, so
#      the moon really rims her silhouette.
#   3. MIST (a second painted plane in front of her, seen only by the camera): fog rising over her chest, and arcs of
#      light crackling round her lead fist.
#   4. POST (numpy): bloom and grain, then saved through the scene's AgX view transform.
# -> <out>/keyart.png (1920x1080; build_assets.mjs makes public/assets/keyart.webp), <out>/keyart.json (where her eyes
#    are, as fractions of the frame) and the preview.
import sys, os
sys.path.insert(0, os.path.dirname(__file__))
from common import *  # noqa
import numpy as np
from bpy_extras.object_utils import world_to_camera_view

A = args()
scene = reset()
QUICK = A.quick
W, H = (960, 540) if QUICK else (1920, 1080)
HUE = (0.5, 0.3, 1.0)  # her lantern-light (src/fighters/vela.ts)
rng = np.random.default_rng(7)

# ---------------------------------------------------------------- FIGURE
bpy.ops.import_scene.gltf(filepath=os.path.join(A.out, "vela.glb"))
rig = next(o for o in scene.objects if o.type == "ARMATURE")
body = next(o for o in scene.objects if o.type == "MESH")
if rig.animation_data:
    rig.animation_data.action = None
pb = rig.pose.bones
for b in pb:
    b.rotation_mode = "QUATERNION"; b.rotation_quaternion = (1, 0, 0, 0); b.location = (0, 0, 0)
bpy.context.view_layer.update()
log("imported", body.name, len(body.data.vertices), "verts; rig", rig.name, "at", tuple(round(v, 3) for v in rig.matrix_world.translation))

# the rest position of every vertex, for the lantern's glow (the shader reads it after skinning has moved the surface)
me = body.data
co = np.empty(len(me.vertices) * 3, dtype=np.float32)
me.vertices.foreach_get("co", co)
rest = me.color_attributes.new("rest", "FLOAT_COLOR", "POINT")
rgba = np.ones((len(me.vertices), 4), dtype=np.float32); rgba[:, :3] = co.reshape(-1, 3)
rest.data.foreach_set("color", rgba.ravel())


def tex(path, nodes):
    n = nodes.new("ShaderNodeTexImage")
    n.image = bpy.data.images.load(path)
    n.image.colorspace_settings.name = "Non-Color"
    return n


m = bpy.data.materials.new("NightGlass"); m.use_nodes = True
N = m.node_tree.nodes; Lk = m.node_tree.links
b = N.get("Principled BSDF")
b.inputs["Base Color"].default_value = (0.003, 0.003, 0.005, 1)
b.inputs["Roughness"].default_value = 0.3
b.inputs["Specular IOR Level"].default_value = 0.6
b.inputs["Coat Weight"].default_value = 0.85
b.inputs["Coat Roughness"].default_value = 0.05
tn = tex(os.path.join(A.out, "vela_normal.png"), N)
nm = N.new("ShaderNodeNormalMap"); Lk.new(tn.outputs["Color"], nm.inputs["Color"]); Lk.new(nm.outputs["Normal"], b.inputs["Normal"])
tm = tex(os.path.join(A.out, "vela_masks.png"), N)
sep = N.new("ShaderNodeSeparateColor"); Lk.new(tm.outputs["Color"], sep.inputs[0])


def vmath(op, a=None, bb=None, scale=None, vec=None):
    n = N.new("ShaderNodeVectorMath"); n.operation = op
    if a is not None: Lk.new(a, n.inputs[0])
    if vec is not None: n.inputs[1].default_value = vec
    if bb is not None: Lk.new(bb, n.inputs[1])
    if scale is not None:
        if isinstance(scale, float): n.inputs["Scale"].default_value = scale
        else: Lk.new(scale, n.inputs["Scale"])
    return n


def fmath(op, a=None, v=None, bb=None):
    n = N.new("ShaderNodeMath"); n.operation = op
    if a is not None: Lk.new(a, n.inputs[0])
    if v is not None: n.inputs[1].default_value = v
    if bb is not None: Lk.new(bb, n.inputs[1])
    return n


# veins: the hue, brightest where the mask is
vein = fmath("POWER", sep.outputs["Green"], 3.0)
hue = N.new("ShaderNodeRGB"); hue.outputs[0].default_value = (*HUE, 1)
veinC = vmath("SCALE", hue.outputs[0], scale=fmath("MULTIPLY", vein.outputs[0], 0.75).outputs[0])
# the lantern: a small glow over her heart, a little left of the game's chest point (three (0, 1.29, 0.1) = Blender (0, -0.1, 1.29))
attr = N.new("ShaderNodeAttribute"); attr.attribute_name = "rest"
d = vmath("DISTANCE", attr.outputs["Vector"], vec=(0.035, -0.1, 1.33))
g = fmath("EXPONENT", fmath("MULTIPLY", fmath("POWER", d.outputs["Value"], 2.0).outputs[0], -1 / 0.05 ** 2).outputs[0])
hot = N.new("ShaderNodeRGB"); hot.outputs[0].default_value = (0.62, 0.42, 1.0, 1)
coreC = vmath("SCALE", hot.outputs[0], scale=fmath("MULTIPLY", g.outputs[0], 1.3).outputs[0])
em = vmath("ADD", veinC.outputs[0], coreC.outputs[0])
Lk.new(em.outputs[0], b.inputs["Emission Color"])
b.inputs["Emission Strength"].default_value = 1.0
body.data.materials.clear(); body.data.materials.append(m)

# eyes: two thin blades sunk into the mask so only a slit of each shows, parented to the head
eye_m = emission_mat("Eye", (0.86, 0.78, 1.0, 1), 90.0)
for sx in (1, -1):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=24, ring_count=12, radius=1, location=(0.031 * sx, -0.093, 1.649))
    e = bpy.context.active_object; e.name = f"eye{sx}"
    e.scale = (0.0175, 0.0075, 0.0042)
    e.rotation_euler = (0, math.radians(-13 * sx), 0)
    e.data.materials.append(eye_m)
    bpy.context.view_layer.update()
    mw = e.matrix_world.copy()
    e.parent = rig; e.parent_type = "BONE"; e.parent_bone = "head"
    bpy.context.view_layer.update()
    e.matrix_world = mw

# the pose: bones turned in armature space about their own heads, so it doesn't matter how the importer rolled them
X, Z = Vector((1, 0, 0)), Vector((0, 0, 1))


def turn(name, axis, deg):
    p = pb[name]
    M = p.matrix.copy(); h = M.translation.copy()
    p.matrix = Matrix.Translation(h) @ Matrix.Rotation(math.radians(deg), 4, axis) @ Matrix.Translation(-h) @ M
    bpy.context.view_layer.update()


def ik(bone, target, pole):
    t = bpy.data.objects.new(f"t_{bone}", None); scene.collection.objects.link(t); t.parent = rig; t.location = target
    p = bpy.data.objects.new(f"p_{bone}", None); scene.collection.objects.link(p); p.parent = rig; p.location = pole
    c = pb[bone].constraints.new("IK"); c.target = t; c.chain_count = 2; c.pole_target = p; c.pole_angle = math.radians(-90)


rig.rotation_euler = (0, 0, math.radians(-24))  # her lead (left) shoulder toward us
bpy.context.view_layer.update()
turn("spine", X, 3); turn("chest", X, 5)
turn("neck", Z, 6); turn("head", X, 13); turn("head", Z, 13)  # bowed, and turned back to face us
ik("forearm.L", (0.16, -0.43, 1.39), (0.45, -0.05, 0.75))
ik("forearm.R", (-0.07, -0.27, 1.41), (-0.5, -0.05, 0.75))
bpy.context.view_layer.update()

# ---------------------------------------------------------------- CAMERA + LIGHT
cam_d = bpy.data.cameras.new("KeyCam"); cam_d.lens = 58 if not QUICK else 58
cam = bpy.data.objects.new("KeyCam", cam_d); scene.collection.objects.link(cam); scene.camera = cam
cam.location = (0.05, -2.55, 1.2)
cam.rotation_euler = (Vector((0.02, 0, 1.43)) - cam.location).to_track_quat("-Z", "Y").to_euler()
cam_d.shift_x = -0.12  # a lens shift, not a turn: she stands right of centre, the left is for her name and story
scene.render.resolution_x, scene.render.resolution_y, scene.render.resolution_percentage = W, H, 100
bpy.context.view_layer.update()


def screen(p):
    v = world_to_camera_view(scene, cam, p)
    return np.array([v.x * W, (1 - v.y) * H])  # pixels, top-down


hp = pb["head"]
head_px = screen(rig.matrix_world @ ((hp.head + hp.tail) / 2))
fist_px = screen(rig.matrix_world @ pb["hand.L"].head)
eyes_px = [screen(bpy.data.objects[f"eye{sx}"].matrix_world.translation) for sx in (1, -1)]
log("head at", head_px.round(), "fist at", fist_px.round(), "eyes at", [e.round() for e in eyes_px])
# where her eyes land, so the loading screen can lay a breathing glow over them
import json
with open(os.path.join(A.out, "keyart.json"), "w") as fh:
    json.dump({"w": 1920, "h": 1080, "eyes": [[round(float(e[0]) / W, 4), round(float(e[1]) / H, 4)] for e in eyes_px]}, fh)

# the sky card does most of the lighting (its moon rims her); these only add a thin violet edge on one side and a cool
# one on the other. Any stronger and the night-glass turns grey.
for loc, col, en, sz in (((-1.5, 1.2, 1.9), (0.62, 0.45, 1.0), 60, 0.8),
                         ((1.6, 1.0, 1.7), (0.7, 0.78, 1.0), 45, 0.8)):
    ld = bpy.data.lights.new("key", "AREA"); ld.energy = en; ld.color = col; ld.size = sz
    lo = bpy.data.objects.new("key", ld); scene.collection.objects.link(lo); lo.location = loc
    lo.rotation_euler = (Vector((0, 0, 1.45)) - Vector(loc)).to_track_quat("-Z", "Y").to_euler()
world = bpy.data.worlds.new("Storm"); scene.world = world; world.use_nodes = True
world.node_tree.nodes.get("Background").inputs[0].default_value = (0.012, 0.012, 0.026, 1)

# ---------------------------------------------------------------- SKY + MIST (painted)
yy, xx = np.mgrid[0:H, 0:W].astype(np.float32)
t = yy / H  # 0 at the top
sm = lambda e0, e1, x: np.clip((x - e0) / (e1 - e0), 0, 1) ** 2 * (3 - 2 * np.clip((x - e0) / (e1 - e0), 0, 1))


def resize(a, h, w):
    """bilinear resize of a 2D (or HxWxC) array"""
    ys = np.linspace(0, a.shape[0] - 1, h); xs = np.linspace(0, a.shape[1] - 1, w)
    y0 = np.floor(ys).astype(int); x0 = np.floor(xs).astype(int)
    y1 = np.minimum(y0 + 1, a.shape[0] - 1); x1 = np.minimum(x0 + 1, a.shape[1] - 1)
    fy = (ys - y0)[:, None]; fx = (xs - x0)[None, :]
    if a.ndim == 3: fy = fy[..., None]; fx = fx[..., None]
    top = a[y0][:, x0] * (1 - fx) + a[y0][:, x1] * fx
    bot = a[y1][:, x0] * (1 - fx) + a[y1][:, x1] * fx
    return top * (1 - fy) + bot * fy


def fbm(cy, cx, octaves=6, gain=0.5):
    out = np.zeros((H, W), np.float32); amp = 1.0; tot = 0.0
    for o in range(octaves):
        gy, gx = int(cy * 2 ** o) + 2, int(cx * 2 ** o) + 2
        n = rng.random((gy, gx)).astype(np.float32)
        out += amp * resize(n, H, W); tot += amp; amp *= gain
    return out / tot


def rgb(c): return np.array(c, np.float32)[None, None, :]


# the storm: dark violet above, brightening into mist toward the ground
sky = rgb((0.006, 0.006, 0.016)) * (1 - sm(0, 0.65, t))[..., None] + rgb((0.03, 0.03, 0.06)) * sm(0, 0.65, t)[..., None]
sky = sky * (1 - sm(0.5, 1.0, t))[..., None] + rgb((0.12, 0.12, 0.18)) * sm(0.5, 1.0, t)[..., None]
# the moon, behind her head
mx, my = head_px[0], head_px[1] - 0.03 * H
R = 0.335 * H
r = np.hypot(xx - mx, yy - my)
disc = np.clip((R - r) / 1.5, 0, 1)
maria = fbm(5, 5, 5)
moon = rgb((2.4, 2.32, 2.25)) * ((1 - 0.2 * sm(0.45, 0.7, maria)) * (1 - 0.3 * np.clip(r / R, 0, 1) ** 3))[..., None]
out_r = np.maximum(r - R, 0) / H
halo = (0.6 * np.exp(-out_r / 0.05) + 0.1 * np.exp(-out_r / 0.25))[..., None] * rgb((0.62, 0.62, 0.86))
sky = sky + halo
sky = sky * (1 - disc[..., None]) + moon * disc[..., None]
# clouds: long horizontal banks, densest high up; they cross the moon and catch silver at their edges near it
cl = fbm(7, 7 * W / H * 0.5, 7)
dens = sm(0.47, 0.72, cl) * (1 - sm(0.55, 0.85, t)) * 0.92
lit = np.exp(-out_r / 0.12)
edge = (4 * dens * (1 - dens))[..., None]
sky = sky * (1 - dens[..., None]) + rgb((0.008, 0.008, 0.018)) * dens[..., None] + edge * lit[..., None] * rgb((0.5, 0.5, 0.7))


def bolt(p0, p1, disp, depth):
    pts = [np.array(p0, np.float32), np.array(p1, np.float32)]
    for _ in range(depth):
        nxt = [pts[0]]
        for a, c in zip(pts, pts[1:]):
            dv = c - a; n = np.array([-dv[1], dv[0]]) / (np.linalg.norm(dv) + 1e-6)
            nxt += [(a + c) / 2 + n * rng.normal() * disp * np.linalg.norm(dv), c]
        pts = nxt; disp *= 0.62
    return pts


def draw(layer, pts, core_w, glow_w, col, core=1.0, glow=1.0):
    """add a glowing polyline to an HxWx3 layer"""
    c = np.array(col, np.float32)
    pad = int(glow_w * 4) + 2
    for a, e in zip(pts, pts[1:]):
        x0, x1 = int(max(min(a[0], e[0]) - pad, 0)), int(min(max(a[0], e[0]) + pad, W))
        y0, y1 = int(max(min(a[1], e[1]) - pad, 0)), int(min(max(a[1], e[1]) + pad, H))
        if x1 <= x0 or y1 <= y0: continue
        px, py = xx[y0:y1, x0:x1], yy[y0:y1, x0:x1]
        dv = e - a; L2 = float(dv @ dv) + 1e-6
        k = np.clip(((px - a[0]) * dv[0] + (py - a[1]) * dv[1]) / L2, 0, 1)
        dd = np.hypot(px - a[0] - k * dv[0], py - a[1] - k * dv[1])
        v = core * np.exp(-(dd / core_w) ** 2) + glow * np.exp(-dd / glow_w) * 0.5
        np.maximum(layer[y0:y1, x0:x1], v[..., None] * c, out=layer[y0:y1, x0:x1])


light = np.zeros((H, W, 3), np.float32)
for (sx0, sy0), (sx1, sy1), s in (((0.3, -0.02), (0.36, 0.5), 1.0), ((0.94, 0.04), (0.88, 0.46), 0.7)):
    main = bolt((sx0 * W, sy0 * H), (sx1 * W, sy1 * H), 0.22, 7)
    draw(light, main, 1.2 * W / 1920, 12 * W / 1920, (0.85, 0.78, 1.0), core=4 * s, glow=0.45 * s)
    for _ in range(2):
        i = int(rng.integers(10, len(main) * 2 // 3)); a = main[i]
        ang = math.radians(rng.uniform(25, 70)) * (1 if rng.random() < 0.5 else -1)
        dv = np.array([math.sin(ang), math.cos(ang)]) * rng.uniform(0.07, 0.15) * H
        draw(light, bolt(a, a + dv, 0.3, 5), 1.0 * W / 1920, 9 * W / 1920, (0.7, 0.6, 1.0), core=1.8 * s, glow=0.25 * s)
    # the cloud the bolt falls from lights up
    gl = np.exp(-np.hypot(xx - sx0 * W, yy - (sy0 + 0.1) * H) / (0.22 * H))
    sky = sky + (gl * (0.1 + dens))[..., None] * rgb((0.3, 0.24, 0.66)) * s
light *= (1 - 0.75 * dens)[..., None]  # the clouds swallow the bolts in places
sky = sky + light
# low fog behind her
fogB = sm(0.62, 1.0, t) * (0.65 + 0.7 * (fbm(4, 10, 5) - 0.5))
sky = sky * (1 - 0.8 * fogB[..., None]) + rgb((0.22, 0.22, 0.3)) * (0.8 * fogB)[..., None]

# in front of her: mist rising over her chest, wisps higher up, and arcs round her lead fist
mist_a = np.clip(sm(0.56, 0.94, t) * (0.82 + 0.8 * (fbm(3, 9, 6) - 0.5)), 0, 0.97)
wisp = sm(0.6, 0.8, fbm(6, 4, 6)) * sm(0.5, 0.8, t) * 0.14
mist_a = np.clip(mist_a + wisp, 0, 0.95)
mist_c = rgb((0.15, 0.15, 0.21)) + 0.1 * halo
arcs = np.zeros((H, W, 3), np.float32)
for _ in range(4):
    a0 = rng.uniform(0, 2 * math.pi); a1 = a0 + rng.uniform(0.9, 1.8)
    rr = 0.055 * H
    p0 = fist_px + rr * rng.uniform(0.6, 1.0) * np.array([math.cos(a0), math.sin(a0)])
    p1 = fist_px + rr * rng.uniform(0.9, 1.4) * np.array([math.cos(a1), math.sin(a1)])
    draw(arcs, bolt(p0, p1, 0.35, 4), 1.1 * W / 1920, 7 * W / 1920, (0.72, 0.58, 1.0), core=5, glow=0.7)


def plane_image(name, arr, alpha=None):
    im = bpy.data.images.new(name, W, H, alpha=True, float_buffer=True)
    im.colorspace_settings.name = "Non-Color"; im.alpha_mode = "CHANNEL_PACKED"
    px = np.ones((H, W, 4), np.float32); px[..., :3] = arr
    if alpha is not None: px[..., 3] = alpha
    im.pixels.foreach_set(px[::-1].ravel())  # Blender's rows run bottom-up
    return im


def card(name, depth, shader_fn, camera_only):
    """a plane parented to the camera, exactly filling its view at `depth`"""
    w = 2 * depth * (cam_d.sensor_width / 2) / cam_d.lens; h = w * H / W
    bpy.ops.mesh.primitive_plane_add(size=2)
    o = bpy.context.active_object; o.name = name
    o.parent = cam; o.matrix_parent_inverse.identity()
    o.location = (cam_d.shift_x * w, cam_d.shift_y * w, -depth); o.rotation_euler = (0, 0, 0); o.scale = (w / 2, h / 2, 1)
    mat = bpy.data.materials.new(name); mat.use_nodes = True
    nt = mat.node_tree
    for n in list(nt.nodes): nt.nodes.remove(n)
    outn = nt.nodes.new("ShaderNodeOutputMaterial")
    nt.links.new(shader_fn(nt), outn.inputs[0])
    o.data.materials.append(mat)
    if camera_only:
        o.visible_diffuse = o.visible_glossy = o.visible_transmission = o.visible_shadow = o.visible_volume_scatter = False
    else:
        o.visible_shadow = False
    return o


sky_im = plane_image("sky", sky)
mist_im = plane_image("mist", mist_c * np.ones((H, W, 1), np.float32), mist_a)
arc_im = plane_image("arcs", arcs)


def sky_shader(nt):
    t_ = nt.nodes.new("ShaderNodeTexImage"); t_.image = sky_im
    e = nt.nodes.new("ShaderNodeEmission"); nt.links.new(t_.outputs["Color"], e.inputs["Color"])
    return e.outputs[0]


def mist_shader(nt):
    t_ = nt.nodes.new("ShaderNodeTexImage"); t_.image = mist_im
    a_ = nt.nodes.new("ShaderNodeTexImage"); a_.image = arc_im
    e = nt.nodes.new("ShaderNodeEmission"); nt.links.new(t_.outputs["Color"], e.inputs["Color"])
    tr = nt.nodes.new("ShaderNodeBsdfTransparent")
    mx_ = nt.nodes.new("ShaderNodeMixShader"); nt.links.new(t_.outputs["Alpha"], mx_.inputs[0])
    nt.links.new(tr.outputs[0], mx_.inputs[1]); nt.links.new(e.outputs[0], mx_.inputs[2])
    ea = nt.nodes.new("ShaderNodeEmission"); nt.links.new(a_.outputs["Color"], ea.inputs["Color"])
    add = nt.nodes.new("ShaderNodeAddShader"); nt.links.new(mx_.outputs[0], add.inputs[0]); nt.links.new(ea.outputs[0], add.inputs[1])
    return add.outputs[0]


card("SkyCard", 16.0, sky_shader, camera_only=False)  # far behind her: it lights her rims
card("MistCard", 1.4, mist_shader, camera_only=True)  # in front of her: seen, never lighting

# ---------------------------------------------------------------- RENDER
scene.cycles.samples = 24 if QUICK else 160
scene.cycles.use_denoising = True
try:
    scene.cycles.denoiser = "OPENIMAGEDENOISE"
except Exception:
    pass
scene.cycles.max_bounces = 6; scene.cycles.transparent_max_bounces = 8
scene.render.film_transparent = False
scene.view_settings.view_transform = "AgX"
looks = [i.identifier for i in scene.view_settings.bl_rna.properties["look"].enum_items]
scene.view_settings.look = "AgX - Punchy" if "AgX - Punchy" in looks else "None"
exr = os.path.join(A.out, "keyart.exr")
scene.render.image_settings.file_format = "OPEN_EXR"; scene.render.image_settings.color_mode = "RGB"
scene.render.image_settings.color_depth = "32"
scene.render.filepath = exr
t0 = time.time()
bpy.ops.render.render(write_still=True)
log(f"rendered {W}x{H} in {time.time() - t0:.0f}s")

# ---------------------------------------------------------------- POST: bloom, vignette, grain
im = bpy.data.images.load(exr)
img = np.array(im.pixels[:], np.float32).reshape(H, W, 4)[::-1, :, :3].copy()
bpy.data.images.remove(im); os.remove(exr)


def pyramid_blur(a, levels=7, weights=(0.22, 0.22, 0.18, 0.14, 0.11, 0.08, 0.05)):
    out = np.zeros_like(a); cur = a
    for i in range(levels):
        h2, w2 = cur.shape[0] // 2, cur.shape[1] // 2
        if h2 < 2 or w2 < 2: break
        cur = cur[:h2 * 2, :w2 * 2].reshape(h2, 2, w2, 2, 3).mean((1, 3))
        k = cur.copy()  # a [1 2 1] pass each way, so the upsample doesn't show blocks
        k[1:-1] = (cur[:-2] + 2 * cur[1:-1] + cur[2:]) / 4
        k2 = k.copy(); k2[:, 1:-1] = (k[:, :-2] + 2 * k[:, 1:-1] + k[:, 2:]) / 4
        out += resize(k2, H, W) * weights[i]
    return out


img = img + 0.42 * pyramid_blur(np.maximum(img - 0.9, 0)) + 0.025 * pyramid_blur(img)
vx = (xx / W - 0.5) * 2; vy = (yy / H - 0.45) * 2
img *= (1 - 0.34 * np.clip(vx * vx * 0.7 + vy * vy, 0, 1.4) / 1.4)[..., None]
img *= (1 + 0.035 * (rng.random((H, W)) - 0.5))[..., None]

out = bpy.data.images.new("keyart", W, H, alpha=False, float_buffer=True)
px = np.ones((H, W, 4), np.float32); px[..., :3] = img
out.pixels.foreach_set(px[::-1].ravel())
scene.render.image_settings.file_format = "PNG"; scene.render.image_settings.color_mode = "RGB"
scene.render.image_settings.color_depth = "8"
dst = os.path.join(A.out, "keyart.png")
out.save_render(dst, scene=scene)
log("saved", dst)
if A.preview:
    out.scale(W // 2, H // 2)
    os.makedirs(os.path.dirname(A.preview), exist_ok=True)
    out.save_render(A.preview, scene=scene)
    log("preview", A.preview)
log("done")
