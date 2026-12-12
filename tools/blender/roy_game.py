# Roy for the game: the HIGH model (roy_head.py, roy_body.py) brought down to a phone's budget and rigged to the game's
# 21 bones (roy_body.J), exported as roy.glb + roy_rig.json. Run as build_roy.py's last stage (--stage game).
#
#   Roy       one skinned mesh: his body (the clothed forms remeshed into one even shell), his head (the sculpted face
#             decimated: it keeps its features) and his hair (the coils remeshed into one coily shell). One atlas, baked
#             from HIGH: colour, normals (the collar, buttons, pocket, folds, the belt, the watch, the coils, his
#             features) and roughness. The face gets a bigger share of the atlas than its size would give it.
#   RoyEye.*  his eyes, low spheres; each vertex carries its direction in the eye's own frame (_EYE) for the game's
#             eye shader (src/render/roy_eye.ts). Children of the head bone.
#   RoyFrame / RoyLens   his glasses, children of the head bone.
#
# Weights: the body shell by bone heat (any vertex it misses goes to its nearest bone); the head and hair by height,
# set by hand, because bone heat can't be trusted on an open head: all head above the jaw, blending through the neck
# into the chest inside the collar.
import math
import os
import json
import bmesh
import bpy
import numpy as np
from mathutils import Vector

from common import apply_mods, obj_select, tri_count, new_image, bake, save_png, export_glb, log
import roy_body as RB

BUDGET = {"body": 5000, "head": 6800, "hair": 1300, "frame": 600, "lens": 120}  # + the eyes, about 700
BODY_PARTS = ("shirt", "skin", "jeans", "belt", "shoes", "midsoles", "outsoles")  # remeshed into the shell
# (the collar is its own small mesh: roy_body.collar(low=True))
# the small hard parts give the atlas their colour but not their shape: a button's rim is a ring of single texels
# tilted almost flat, a black speck in every light
NO_NORMAL = ("buttons", "buckle", "watch", "watch_face")
BAKE_FROM = ("shirt", "shirt_det", "buttons", "skin", "jeans", "loops", "belt", "buckle", "shoes", "midsoles", "outsoles",
             "watch", "watch_face")
# contact shading baked into the cloth's colour (multiplied in at AO_K): under the collar's points, round the pocket and
# the placket, where the shirt goes into the belt, the belt's edges and loops, between the legs, the cuffs and the
# turn-ups. The game lights him with no shadows of his own, and without it the white shirt is one flat shape
AO_K, AO_DIST = 0.6, 0.07
# the small hard parts and the thin cloth strips stay out of it (their edges caught it as black specks): the shirt's
# material draws the placket, the pocket and the buttons' rims instead (build_roy.shirt_material)
AO_SKIP = ("shirt_det", "buttons", "buckle", "watch", "watch_face")
AO_FLOOR = 0.3


def dup(o, name):
    """a modifier-free copy with its transform applied (world space)"""
    c = o.copy()
    c.data = o.data.copy()
    c.name = name
    for m in list(c.modifiers):
        c.modifiers.remove(m)
    bpy.context.scene.collection.objects.link(c)
    obj_select([c]); bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    return c


def decimate(o, tris):
    n = tri_count(o)
    if n > tris:
        d = o.modifiers.new("dec", "DECIMATE"); d.ratio = tris / n; d.use_collapse_triangulate = True
        apply_mods(o)
    return o


def remesh(o, voxel):
    o.data.remesh_voxel_size = voxel
    o.data.use_remesh_preserve_volume = True
    obj_select([o]); bpy.ops.object.voxel_remesh()
    return o


def join(objs, name):
    obj_select(objs, objs[0]); bpy.ops.object.join()
    o = bpy.context.active_object; o.name = name
    return o


def unwrap(o, scale, angle=60, smooth=0):
    """its own UVs (smart projection), scaled about the middle so packing gives it `scale` times the texels. A wide
    angle keeps the islands few and big (every seam is a line the mips can bleed across). smooth > 0 projects a
    smoothed copy instead and hands its UVs back (same topology, same loops): a remeshed, decimated shell's triangles
    face every which way, and projected as they are they shatter into hundreds of islands"""
    src = o
    if smooth:
        src = o.copy(); src.data = o.data.copy(); bpy.context.scene.collection.objects.link(src)
        m = src.modifiers.new("s", "SMOOTH"); m.factor = 1.0; m.iterations = smooth
        apply_mods(src)
    obj_select([src])
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.smart_project(angle_limit=math.radians(angle), island_margin=0.01, area_weight=0.6)
    bpy.ops.object.mode_set(mode="OBJECT")
    uv = src.data.uv_layers.active.data
    a = np.empty(len(uv) * 2); uv.foreach_get("uv", a)
    if src is not o:
        if not o.data.uv_layers: o.data.uv_layers.new(name="UVMap")
        bpy.data.objects.remove(src)
    o.data.uv_layers.active.data.foreach_set("uv", (a - 0.5) * scale + 0.5)
    return len(a) // 2


def build_lows(skin, hair, body):
    """the body shell, the head and the hair, each low and UV'd (joined after the body is weighted)"""
    parts = [dup(body[k], f"_low.{k}") for k in BODY_PARTS]
    shell = join(parts, "Roy")
    remesh(shell, 0.011)
    sm = shell.modifiers.new("sm", "CORRECTIVE_SMOOTH"); sm.iterations = 4; sm.use_only_smooth = True
    apply_mods(shell)
    decimate(shell, BUDGET["body"])
    # the head: back to the base head's own topology (its two subdivision levels undone: clean quads that follow the
    # face), then thinned a little to the budget
    head = dup(skin, "RoyHeadLow")
    u = head.modifiers.new("unsub", "DECIMATE"); u.decimate_type = "UNSUBDIV"; u.iterations = 2
    apply_mods(head)
    decimate(head, BUDGET["head"])
    hl = remesh(dup(hair, "RoyHairLow"), 0.005)
    hair_onto_scalp(hl, head)
    decimate(hl, BUDGET["hair"])
    col = RB.collar(body["shirt"], low=True)
    log("LOW body", tri_count(shell), "collar", tri_count(col), "head", tri_count(head), "hair", tri_count(hl))
    unwrap(shell, 1.0, 66, smooth=12); unwrap(head, 2.6, 66); unwrap(hl, 1.3, 70, smooth=20)  # the face gets about 7x its share of texels
    unwrap(col, 1.4, 66)
    for o in (shell, head, hl, col):
        obj_select([o]); bpy.ops.object.shade_smooth()
    return shell, head, hl, col


def hair_onto_scalp(hl, head):
    """the remeshed coils are a closed shell standing a centimetre off the scalp: from the side its lower edge reads as
    a ledge (a helmet's brim). Its underside goes (it faces the scalp: never seen) and what is left of its edge is laid
    down onto the scalp, so the hair thins out into the fade as the coils do"""
    from mathutils.bvhtree import BVHTree
    bm = bmesh.new(); bm.from_mesh(head.data)
    tree = BVHTree.FromBMesh(bm); bm.free()
    bm = bmesh.new(); bm.from_mesh(hl.data)
    bm.normal_update()
    under = []
    for f in bm.faces:
        c = f.calc_center_median()
        loc, n, _, d = tree.find_nearest(c)
        if loc is not None and d < 0.012 and f.normal.dot(n) < -0.2:
            under.append(f)
    bmesh.ops.delete(bm, geom=under, context="FACES")
    bmesh.ops.delete(bm, geom=[v for v in bm.verts if not v.link_faces], context="VERTS")
    laid = 0
    for v in bm.verts:
        loc, n, _, d = tree.find_nearest(v.co)
        if loc is not None and d < 0.006:
            k = d / 0.006  # 0 on the scalp .. 1 at 6 mm: the edge comes down to meet the skin, the rest keeps its height
            v.co = loc + n * (0.0005 + d * k * k)
            laid += 1
    bm.to_mesh(hl.data); bm.free(); hl.data.update()
    log("hair: underside", len(under), "faces off;", laid, "edge vertices laid onto the scalp")


def make_rig():
    arm_data = bpy.data.armatures.new("RoyRig")
    rig = bpy.data.objects.new("RoyRig", arm_data)
    bpy.context.scene.collection.objects.link(rig)
    obj_select([rig])
    bpy.ops.object.mode_set(mode="EDIT")
    eb = arm_data.edit_bones
    V = lambda k: Vector(RB.J[k])
    for name, h, t, parent in RB.BONES:
        b = eb.new(name)
        b.head = V(h); b.tail = V(t)
        b.align_roll(Vector((0, -1, 0)) if abs((V(t) - V(h)).normalized().y) < 0.9 else Vector((0, 0, 1)))
    for name, h, t, parent in RB.BONES:
        if parent:
            eb[name].parent = eb[parent]
            eb[name].use_connect = (eb[parent].tail - eb[name].head).length < 1e-4
    bpy.ops.object.mode_set(mode="OBJECT")
    return rig


def weight_body(shell, rig):
    """bone heat, then any vertex it missed to its nearest bone (one unweighted vertex makes the exporter drop the skin)"""
    obj_select([shell, rig], rig)
    bpy.ops.object.parent_set(type="ARMATURE_AUTO")
    V = lambda k: Vector(RB.J[k])

    def seg(p, a, b):
        ab = b - a
        t = max(0.0, min(1.0, (p - a).dot(ab) / max(ab.length_squared, 1e-9)))
        return (p - (a + ab * t)).length
    groups = {g.name: g for g in shell.vertex_groups}
    for n, *_ in RB.BONES:
        if n not in groups:
            groups[n] = shell.vertex_groups.new(name=n)
    missed = 0
    for v in shell.data.vertices:
        if not any(g.weight > 1e-4 for g in v.groups):
            name = min(RB.BONES, key=lambda b: seg(v.co, V(b[1]), V(b[2])))[0]
            groups[name].add([v.index], 1.0, "REPLACE"); missed += 1
    log("rigged:", missed, "of", len(shell.data.vertices), "body vertices given to their nearest bone")
    if missed > 0.02 * len(shell.data.vertices):
        raise SystemExit("roy_game: bone heat failed on the body (too many unweighted vertices)")


def weight_from(o, src):
    """each vertex of o takes the weights of the nearest vertex of src (the collar rides the shirt under it)"""
    from mathutils.kdtree import KDTree
    kd = KDTree(len(src.data.vertices))
    for v in src.data.vertices:
        kd.insert(v.co, v.index)
    kd.balance()
    names = {g.index: g.name for g in src.vertex_groups}
    groups = {}
    for v in o.data.vertices:
        _, i, _ = kd.find(v.co)
        for g in src.data.vertices[i].groups:
            n = names[g.group]
            if n not in groups:
                groups[n] = o.vertex_groups.new(name=n)
            groups[n].add([v.index], g.weight, "REPLACE")


def weight_head(o):
    """the head bone above the jaw, the neck below it, the chest inside the collar"""
    zh, zn = RB.J["head"][2], RB.J["neck"][2]

    def ss(a, b, x):
        t = max(0.0, min(1.0, (x - a) / (b - a)))
        return t * t * (3 - 2 * t)
    g = {n: o.vertex_groups.new(name=n) for n in ("head", "neck", "chest")}
    for v in o.data.vertices:
        z = v.co.z
        h = ss(zh - 0.03, zh + 0.025, z)
        c = 1 - ss(zn - 0.06, zn, z)
        n = max(0.0, 1 - h - c)
        for k, w in (("head", h), ("neck", n), ("chest", c)):
            if w > 1e-4:
                g[k].add([v.index], w, "REPLACE")


def pack(objs):
    """one atlas for the three parts: their islands packed together, with gaps wide enough that baking one part never
    spills onto another's"""
    obj_select(objs)
    bpy.ops.object.mode_set(mode="EDIT"); bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.select_all(action="SELECT")
    bpy.ops.uv.pack_islands(rotate=True, margin=0.008)
    bpy.ops.object.mode_set(mode="OBJECT")


def unbump(objs):
    """disconnect the Normal input of every BSDF in these objects' materials; returns the links to put back"""
    cut = []
    for o in objs:
        for slot in o.material_slots:
            nt = slot.material.node_tree if slot.material else None
            if not nt:
                continue
            for n in nt.nodes:
                if n.type == "BSDF_PRINCIPLED" and n.inputs["Normal"].links:
                    lk = n.inputs["Normal"].links[0]
                    cut.append((nt, lk.from_socket, lk.to_socket))
                    nt.links.remove(lk)
    return cut


def fill_gaps(img):
    """the space between the islands takes the colour of the nearest island (push-pull over a pyramid), so no mip ever
    pulls black (or anything else) into an island's edge"""
    w, h = img.size
    px = np.empty(w * h * 4, np.float32); img.pixels.foreach_get(px); px = px.reshape(h, w, 4)
    # written: baked (alpha 1), or the bake's own margin round an island (colour, but alpha left as it was)
    m = ((px[..., 3] > 0.5) | (px[..., :3].max(-1) > 1e-4)).astype(np.float32)
    levels = [(px[..., :3] * m[..., None], m)]
    while levels[-1][1].shape[0] > 1:
        c, k = levels[-1]
        hh, ww = k.shape
        levels.append((c.reshape(hh // 2, 2, ww // 2, 2, 3).sum((1, 3)), k.reshape(hh // 2, 2, ww // 2, 2).sum((1, 3))))
    c, k = levels[-1]
    col = c / np.maximum(k, 1e-8)[..., None]
    for c, k in reversed(levels[:-1]):
        up = np.repeat(np.repeat(col, 2, 0), 2, 1)
        col = np.where(k[..., None] > 0, c / np.maximum(k, 1e-8)[..., None], up)
    px[..., :3] = col; px[..., 3] = 1
    img.pixels.foreach_set(px.ravel())
    log(f"{img.name}: {100 * m.mean():.0f}% of the atlas covered, the rest filled")


def limit_tilt(img, most=50):
    """no texel of the normal map leans more than `most` degrees: what is steeper is a step in the sculpt (a collar's
    edge, a pocket's corner) caught in one texel, and reads as a hole"""
    w, h = img.size
    px = np.empty(w * h * 4, np.float32); img.pixels.foreach_get(px); px = px.reshape(h, w, 4)
    n = px[..., :3] * 2 - 1
    n /= np.maximum(np.linalg.norm(n, axis=-1, keepdims=True), 1e-6)
    zmin = math.cos(math.radians(most)); steep = n[..., 2] < zmin
    xy = n[..., :2]; l = np.maximum(np.linalg.norm(xy, axis=-1, keepdims=True), 1e-6)
    n[steep, :2] = (xy / l)[steep] * math.sin(math.radians(most)); n[steep, 2] = zmin
    px[..., :3] = n * 0.5 + 0.5
    img.pixels.foreach_set(px.ravel())
    log(f"{img.name}: {100 * steep.mean():.2f}% of texels leaned back to {most} degrees")


def pixels(img):
    w, h = img.size
    px = np.empty(w * h * 4, np.float32); img.pixels.foreach_get(px); return px.reshape(h, w, 4)


def despeckle(img, where, most=16, r=2):
    """cloth only: a texel that leans more than `most` degrees away from the median of the texels round it is a speck
    (the edge of a button, the lip of the pocket, the placket's step caught in a texel or two), and takes that median.
    The folds are broad and smooth, so the median keeps them"""
    from numpy.lib.stride_tricks import sliding_window_view as win
    w, h = img.size
    px = np.empty(w * h * 4, np.float32); img.pixels.foreach_get(px); px = px.reshape(h, w, 4)
    n = px[..., :3] * 2 - 1
    pad = np.pad(n, ((r, r), (r, r), (0, 0)), mode="edge")
    med = np.empty_like(n)
    for y0 in range(0, h, 128):
        y1 = min(h, y0 + 128)
        for c in range(3):
            med[y0:y1, :, c] = np.median(win(pad[y0:y1 + 2 * r, :, c], (2 * r + 1, 2 * r + 1)), axis=(-2, -1))
    med /= np.maximum(np.linalg.norm(med, axis=-1, keepdims=True), 1e-6)
    nn = n / np.maximum(np.linalg.norm(n, axis=-1, keepdims=True), 1e-6)
    bad = where & ((nn * med).sum(-1) < math.cos(math.radians(most)))
    n[bad] = med[bad]
    px[..., :3] = n * 0.5 + 0.5
    img.pixels.foreach_set(px.ravel())
    log(f"{img.name}: {bad.sum()} cloth texels despeckled ({100 * bad.sum() / max(1, where.sum()):.2f}%)")


def demetal(objs):
    """a metal's colour pass bakes black (all its colour is in its reflection): for the colour bake, every metal among
    these objects' materials is made a plain one of the same colour. Returns what to put back"""
    back = []
    for o in objs:
        for slot in o.material_slots:
            nt = slot.material.node_tree if slot.material else None
            for n in (nt.nodes if nt else ()):
                if n.type == "BSDF_PRINCIPLED" and n.inputs["Metallic"].default_value > 0.5:
                    back.append((n, n.inputs["Metallic"].default_value))
                    n.inputs["Metallic"].default_value = 0.0
    return back


def bake_ao(parts, size, quick):
    """contact shading for the parts that want it (part[3]: the sources to leave out of it), from their high sources
    and everything round them (the low meshes and the parts left out are hidden from the rays): 1 where nothing is
    near, darker in the creases. Filtered: a median takes out lone dark texels (a ray down a crack), a blur softens
    what is left, and nothing goes darker than AO_FLOOR"""
    skip = {o for p in parts if len(p) > 3 and p[3] is not None for o in p[3]}
    lows = [o for o in bpy.data.objects if o.name in ("Roy", "RoyHeadLow", "RoyHairLow", "RoyCollarLow")] + list(skip)
    flags = ("visible_camera", "visible_diffuse", "visible_glossy", "visible_transmission", "visible_volume_scatter",
             "visible_shadow")
    saved = [(o, {f: getattr(o, f) for f in flags}) for o in lows]
    for o in lows:
        for f in flags:
            setattr(o, f, False)
    sc = bpy.context.scene
    if sc.world is None:
        sc.world = bpy.data.worlds.new("Bake")
    sc.world.light_settings.distance = AO_DIST
    img = new_image("roy_ao", size, alpha=True, color=(1, 1, 1, 1))
    img.colorspace_settings.name = "Non-Color"
    for low, sources, flat, leave in [p for p in parts if len(p) > 3 and p[3] is not None]:
        bake(low, img, "AO", samples=12 if quick else 32, selected_to_active=True,
             sources=[o for o in sources if o not in leave], extrusion=0.02, margin=4, clear=False)
    for o, fl in saved:
        for f, v in fl.items():
            setattr(o, f, v)
    from numpy.lib.stride_tricks import sliding_window_view as win
    ao = pixels(img)[..., 0].copy()
    ao = np.median(win(np.pad(ao, 1, mode="edge"), (3, 3)), axis=(-2, -1))
    ao = win(np.pad(ao, 1, mode="edge"), (3, 3)).reshape(*ao.shape, 9) @ np.array([1, 2, 1, 2, 4, 2, 1, 2, 1]) / 16
    return np.maximum(ao, AO_FLOOR)


def bake_atlas(parts, out_dir, quick):
    """parts: [(low object, its sources, sources left out of the normal bake, [contact shading])]. Each part is baked
    from its own sources only (the neck never picks up the inside of the collar, the forehead never the coils above
    it), all into one atlas."""
    sizes = {"DIFFUSE": 1024, "NORMAL": 1024, "ROUGHNESS": 512} if quick else {"DIFFUSE": 2048, "NORMAL": 2048, "ROUGHNESS": 1024}
    m = bpy.data.materials.new("RoyBaked"); m.use_nodes = True
    for low, *_ in parts:
        low.data.materials.clear(); low.data.materials.append(m)
    imgs = {}
    for kind, name, cs in (("DIFFUSE", "roy_albedo", "sRGB"), ("NORMAL", "roy_normal", "Non-Color"),
                           ("ROUGHNESS", "roy_rough", "Non-Color")):
        img = new_image(name, sizes[kind], alpha=True, color=(0, 0, 0, 0))
        img.colorspace_settings.name = cs
        cloth = None
        metal = demetal({o for p in parts for o in p[1]}) if kind == "DIFFUSE" else []
        for i, (low, sources, flat, *_) in enumerate(parts):
            if kind == "NORMAL": sources = [o for o in sources if o not in flat]
            # (a normal bake clears to the flat normal, not to nothing: the cloth's texels are the ones its bake changed)
            before = pixels(img) if kind == "NORMAL" and flat else None
            # the skin's pores are a bump of 7 mm blobs and the shirt's stitching a row of 2 mm dimples: fine on the
            # sculpt, blotches and black specks once baked into a game texture a few texels to the centimetre. The
            # normals come from the shapes alone (folds, seams, the coils)
            cut = unbump(sources) if kind == "NORMAL" else []
            bake(low, img, kind, samples=1 if kind != "DIFFUSE" else 4, selected_to_active=True, sources=sources,
                 extrusion=0.02, margin=4, pass_filter={"COLOR"} if kind == "DIFFUSE" else None, clear=i == 0)
            for nt, a, b in cut:
                nt.links.new(a, b)
            if kind == "NORMAL" and flat:
                part = np.abs(pixels(img)[..., :3] - before[..., :3]).max(-1) > 1e-5
                cloth = part if cloth is None else cloth | part
        for n, v in metal:
            n.inputs["Metallic"].default_value = v
        if kind == "DIFFUSE":
            ao = bake_ao(parts, sizes[kind], quick)
            px = pixels(img)
            px[..., :3] *= (1 - AO_K + AO_K * np.clip(ao, 0, 1))[..., None]
            img.pixels.foreach_set(px.ravel())
            log(f"contact shading: {100 * (ao < 0.9).mean():.1f}% of the atlas darkened, at least to {ao.min():.2f}")
        if kind == "NORMAL": limit_tilt(img)
        fill_gaps(img)
        if kind == "NORMAL" and cloth is not None: despeckle(img, cloth)
        save_png(img, os.path.join(out_dir, name + ".png"))
        imgs[kind] = img
    # the exported material: the atlas on a plain Principled (the game reads it as MeshStandardMaterial)
    nt = m.node_tree; b = nt.nodes.get("Principled BSDF")
    for n in [n for n in nt.nodes if n.name == "BAKE_TARGET"]:
        nt.nodes.remove(n)
    tc = nt.nodes.new("ShaderNodeTexImage"); tc.image = imgs["DIFFUSE"]; nt.links.new(tc.outputs["Color"], b.inputs["Base Color"])
    tr = nt.nodes.new("ShaderNodeTexImage"); tr.image = imgs["ROUGHNESS"]
    sep = nt.nodes.new("ShaderNodeSeparateColor"); nt.links.new(tr.outputs["Color"], sep.inputs["Color"])
    nt.links.new(sep.outputs["Green"], b.inputs["Roughness"])  # glTF reads roughness from G
    tn = nt.nodes.new("ShaderNodeTexImage"); tn.image = imgs["NORMAL"]
    nm = nt.nodes.new("ShaderNodeNormalMap"); nt.links.new(tn.outputs["Color"], nm.inputs["Color"])
    nt.links.new(nm.outputs["Normal"], b.inputs["Normal"])
    b.inputs["Metallic"].default_value = 0.0
    return m


def eye_lows(eyes):
    """low spheres in the high eyes' places and frames, carrying each vertex's direction in the eye's frame"""
    out = []
    mm = bpy.data.materials.new("RoyEye"); mm.use_nodes = True
    for e in eyes:
        me = bpy.data.meshes.new(e.name + "Low")
        bm = bmesh.new()
        r = max(e.dimensions) / 2 / max(e.scale)
        bmesh.ops.create_uvsphere(bm, u_segments=18, v_segments=12, radius=r)
        bm.to_mesh(me); bm.free()
        o = bpy.data.objects.new("RoyEye" + (".L" if e.matrix_world.translation.x > 0 else ".R"), me)
        bpy.context.scene.collection.objects.link(o)
        o.matrix_world = e.matrix_world.copy()
        co = np.empty(len(me.vertices) * 3); me.vertices.foreach_get("co", co); co = co.reshape(-1, 3)
        d = co / np.linalg.norm(co, axis=1, keepdims=True)
        a = me.attributes.new("_EYE", "FLOAT_VECTOR", "POINT"); a.data.foreach_set("vector", d.astype(np.float32).ravel())
        me.materials.append(mm)
        for p in me.polygons:
            p.use_smooth = True
        out.append(o)
    return out


def glasses_lows(frame, lenses):
    f = decimate(dup(frame, "RoyFrame"), BUDGET["frame"])
    f.data.materials.clear()
    fm = bpy.data.materials.new("RoyFrame"); fm.use_nodes = True
    b = fm.node_tree.nodes.get("Principled BSDF")
    b.inputs["Base Color"].default_value = (0.024, 0.026, 0.03, 1); b.inputs["Metallic"].default_value = 0.85
    b.inputs["Roughness"].default_value = 0.3
    f.data.materials.append(fm)
    ln = decimate(dup(lenses, "RoyLens"), BUDGET["lens"])
    ln.data.materials.clear()
    lm = bpy.data.materials.new("RoyLens"); lm.use_nodes = True
    b = lm.node_tree.nodes.get("Principled BSDF")
    b.inputs["Base Color"].default_value = (0.9, 0.93, 1.0, 1); b.inputs["Alpha"].default_value = 0.14
    b.inputs["Roughness"].default_value = 0.05
    lm.surface_render_method = "BLENDED"
    ln.data.materials.append(lm)
    return f, ln


def build(skin, hair, frizz, lashes, eyes, frame, lenses, body, out_dir, quick):
    shell, head, hl, col = build_lows(skin, hair, body)
    rig = make_rig()
    weight_body(shell, rig)
    weight_from(col, shell)
    weight_head(head); weight_head(hl)
    pack([shell, head, hl, col])
    # (the frizz is a curves object, which the bake can't read; the coils carry the hair)
    bake_atlas([(head, [skin, lashes], ()), (hl, [hair, skin], ()),
                (shell, [body[k] for k in BAKE_FROM], [body[k] for k in NO_NORMAL], [body[k] for k in AO_SKIP]),
                (col, [body["collar"]], (), ())], out_dir, quick)
    low = join([shell, col, head, hl], "Roy")  # the shell is active: its armature modifier and parent carry over
    attached = eye_lows(eyes) + list(glasses_lows(frame, lenses))
    for o in attached:  # the eyes and the glasses ride the head bone
        mwo = o.matrix_world.copy()
        o.parent = rig; o.parent_type = "BONE"; o.parent_bone = "head"
        o.matrix_world = mwo
    rig_json = {"joints": {k: [round(v[0], 5), round(v[2], 5), round(-v[1], 5)] for k, v in RB.J.items()},
                "bones": [[n, h, t, p] for n, h, t, p in RB.BONES]}
    with open(os.path.join(out_dir, "roy_rig.json"), "w") as fh:
        json.dump(rig_json, fh, indent=1)
    # tangents: the face's normal map wants Blender's own, not ones the browser guesses from screen derivatives
    export_glb(os.path.join(out_dir, "roy.glb"), [low, rig] + attached, animations=False, skins=True, attributes=True,
               tangents=True)
    log("Roy:", tri_count(low) + sum(tri_count(o) for o in attached), "triangles")
    return low, rig, attached
