# VELA's body: a high-poly sculpt, baked onto a rigged game mesh.
#
#   1. HIGH: tapered limb chains (skin modifier) + muscle and armour forms, fused by a voxel remesh and smoothed.
#      Her silhouette: long legs, narrow waist, boxer's shoulders, wrapped wrists and ankles, a crested mask, the
#      lantern (a cut crystal set in her sternum), folded obsidian plates on the lead shoulder, a sash with two tails.
#      (Design reference: a Higgsfield turnaround of the concept, kept out of the repo; see docs/DECISIONS.md.)
#      The normal bake comes from a faceted copy of HIGH, so the glass reads as cut, knapped obsidian; the mask stays
#      smooth.
#   2. LOW: a uniform voxel remesh of HIGH (even quads deform well), about 12k triangles, smart-UV'd.
#   3. BAKES (Cycles, CPU): tangent normals HIGH->LOW, ambient occlusion, and two procedural masks: the veins of light
#      (organic Voronoi edges, densest round the heart) and the damage cracks, and where she is wrapped in cloth (the
#      hand and ankle wraps, the sash). Packed into one masks texture: R = occlusion, G = veins, B = cracks, A = cloth.
#   4. RIG: one shared humanoid skeleton (same bone names for every fighter), automatic weights.
#   5. EXPORT: GLB with the skin, a keyed jab clip, normal map and masks. The game drives the pose from frame data.
#   6. PREVIEW: a Cycles render in a fighting stance on a wet floor -> docs/assets/vela.png
import sys, os
sys.path.insert(0, os.path.dirname(__file__))
from common import *  # noqa
import numpy as np

A = args()
scene = reset()
QUICK = A.quick
TEX = 512 if QUICK else 1024

# ---------------------------------------------------------------- the skeleton (Blender: Z up, she faces -Y; +X is her left)
J = {
    "root": (0, 0.0, 0.95), "spine": (0, 0.005, 1.10), "chest": (0, 0.0, 1.28), "neck": (0, 0.01, 1.45),
    "head": (0, 0.0, 1.53), "headTop": (0, 0.0, 1.745),
}
for s, sx in (("L", 1), ("R", -1)):
    J[f"clav.{s}"] = (0.03 * sx, 0.0, 1.425)
    J[f"shoulder.{s}"] = (0.175 * sx, 0.01, 1.425)
    J[f"elbow.{s}"] = (0.355 * sx, 0.02, 1.21)
    J[f"wrist.{s}"] = (0.515 * sx, 0.0, 1.02)
    J[f"handTip.{s}"] = (0.575 * sx, -0.005, 0.95)
    J[f"hip.{s}"] = (0.092 * sx, 0.0, 0.92)
    J[f"knee.{s}"] = (0.1 * sx, -0.012, 0.5)
    J[f"ankle.{s}"] = (0.105 * sx, 0.025, 0.085)
    J[f"toe.{s}"] = (0.11 * sx, -0.105, 0.025)
    J[f"toeTip.{s}"] = (0.112 * sx, -0.175, 0.02)

BONES = [  # name, head joint, tail joint, parent
    ("hips", "root", "spine", None), ("spine", "spine", "chest", "hips"), ("chest", "chest", "neck", "spine"),
    ("neck", "neck", "head", "chest"), ("head", "head", "headTop", "neck"),
]
for s in ("L", "R"):
    BONES += [
        (f"shoulder.{s}", f"clav.{s}", f"shoulder.{s}", "chest"),
        (f"upperarm.{s}", f"shoulder.{s}", f"elbow.{s}", f"shoulder.{s}"),
        (f"forearm.{s}", f"elbow.{s}", f"wrist.{s}", f"upperarm.{s}"),
        (f"hand.{s}", f"wrist.{s}", f"handTip.{s}", f"forearm.{s}"),
        (f"thigh.{s}", f"hip.{s}", f"knee.{s}", "hips"),
        (f"shin.{s}", f"knee.{s}", f"ankle.{s}", f"thigh.{s}"),
        (f"foot.{s}", f"ankle.{s}", f"toe.{s}", f"shin.{s}"),
        (f"toe.{s}", f"toe.{s}", f"toeTip.{s}", f"foot.{s}"),
    ]

V = lambda k: Vector(J[k])


# ---------------------------------------------------------------- HIGH: forms
def chain(name, pts):
    """A tapered tube through points [(co, rx, ry)], via the skin modifier."""
    me = bpy.data.meshes.new(name)
    me.from_pydata([p[0] for p in pts], [(i, i + 1) for i in range(len(pts) - 1)], [])
    o = bpy.data.objects.new(name, me)
    scene.collection.objects.link(o)
    o.modifiers.new("skin", "SKIN")
    for i, p in enumerate(pts):
        sv = me.skin_vertices[0].data[i]
        sv.radius = (p[1], p[2])
    me.skin_vertices[0].data[0].use_root = True
    sub = o.modifiers.new("sub", "SUBSURF"); sub.levels = 2
    return o


def blob(name, co, size, rot=(0, 0, 0)):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=32, ring_count=16, radius=1, location=co, rotation=rot)
    o = bpy.context.active_object
    o.name = name
    o.scale = size
    return o


def lerp(a, b, t):
    return Vector(a).lerp(Vector(b), t)


forms = []
# torso: pelvis -> waist -> ribs -> chest -> neck
forms.append(chain("torso", [
    (Vector((0, 0.0, 0.86)), 0.12, 0.085), (Vector((0, 0.0, 0.95)), 0.135, 0.095), (Vector((0, 0.005, 1.06)), 0.108, 0.082),
    (Vector((0, 0.0, 1.17)), 0.118, 0.088), (Vector((0, -0.005, 1.29)), 0.14, 0.096), (Vector((0, 0.0, 1.38)), 0.13, 0.085),
    (Vector((0, 0.01, 1.45)), 0.048, 0.048), (Vector((0, 0.005, 1.53)), 0.045, 0.045),
]))
for s, sx in (("L", 1), ("R", -1)):
    sh, el, wr, ht = V(f"shoulder.{s}"), V(f"elbow.{s}"), V(f"wrist.{s}"), V(f"handTip.{s}")
    forms.append(chain(f"arm.{s}", [
        (V(f"clav.{s}") + Vector((0, 0, -0.01)), 0.045, 0.045), (sh, 0.05, 0.05), (lerp(sh, el, 0.35), 0.046, 0.044),
        (lerp(sh, el, 0.8), 0.036, 0.036), (el, 0.034, 0.034), (lerp(el, wr, 0.3), 0.038, 0.034), (lerp(el, wr, 0.82), 0.03, 0.026),
        (wr, 0.034, 0.03),  # wrist wrap
    ]))
    # fist: a rounded block
    forms.append(blob(f"fist.{s}", lerp(wr, ht, 0.55), (0.04, 0.045, 0.055)))
    # deltoid and pec
    forms.append(blob(f"delt.{s}", sh + Vector((0.012 * sx, 0, 0.005)), (0.06, 0.058, 0.062)))
    forms.append(blob(f"pec.{s}", Vector((0.07 * sx, -0.06, 1.33)), (0.075, 0.04, 0.055)))
    hp, kn, an, to = V(f"hip.{s}"), V(f"knee.{s}"), V(f"ankle.{s}"), V(f"toe.{s}")
    forms.append(chain(f"leg.{s}", [
        (hp + Vector((0, 0, 0.03)), 0.085, 0.09), (lerp(hp, kn, 0.3), 0.08, 0.082), (lerp(hp, kn, 0.75), 0.06, 0.06),
        (kn, 0.05, 0.052), (lerp(kn, an, 0.25), 0.056, 0.058), (lerp(kn, an, 0.6), 0.042, 0.042), (lerp(kn, an, 0.88), 0.03, 0.03),
        (an, 0.036, 0.034),  # ankle wrap
    ]))
    forms.append(blob(f"glute.{s}", Vector((0.07 * sx, 0.06, 0.88)), (0.085, 0.07, 0.085)))
    forms.append(blob(f"calf.{s}", lerp(kn, an, 0.28) + Vector((0, 0.025, 0)), (0.05, 0.05, 0.1)))
    forms.append(blob(f"quad.{s}", lerp(hp, kn, 0.45) + Vector((0, -0.02, 0)), (0.07, 0.065, 0.16)))
    # foot: heel to toes, a wedge
    forms.append(blob(f"foot.{s}", lerp(an, to, 0.5) + Vector((0, 0, -0.035)), (0.042, 0.115, 0.035)))
    forms.append(blob(f"heel.{s}", an + Vector((0, 0.025, -0.045)), (0.038, 0.045, 0.035)))
# head: an ovoid mask, a visor brow, a crest that sweeps back (her silhouette reads from here)
forms.append(blob("skull", Vector((0, 0.01, 1.63)), (0.083, 0.098, 0.108)))
forms.append(blob("jaw", Vector((0, -0.03, 1.575)), (0.062, 0.06, 0.06)))
forms.append(blob("visor", Vector((0, -0.06, 1.645)), (0.075, 0.04, 0.03)))
# the crest: a tall fin rising off the brow and sweeping back past the skull, the line the ribbon of light flows from
# (no thinner than about 1.6 cm across: LOW's remesh voxel is 1.65 cm, and a fin one voxel thick breaks the bone-heat weights)
crest_pts = [(Vector((0, -0.07, 1.70)), 0.009, 0.006), (Vector((0, -0.02, 1.768)), 0.011, 0.014), (Vector((0, 0.05, 1.805)), 0.012, 0.02),
             (Vector((0, 0.13, 1.785)), 0.011, 0.017), (Vector((0, 0.2, 1.73)), 0.01, 0.012), (Vector((0, 0.25, 1.655)), 0.008, 0.007)]
forms.append(chain("crest", crest_pts))
# trapezius, lats (the V of a fighter's back), a sash at the waist, raised wraps at wrists and ankles, knuckles
for s_, sx in (("L", 1), ("R", -1)):
    forms.append(blob(f"trap.{s_}", Vector((0.075 * sx, 0.02, 1.445)), (0.075, 0.05, 0.032), rot=(0, 0.42 * sx, 0)))
    forms.append(blob(f"lat.{s_}", Vector((0.1 * sx, 0.035, 1.24)), (0.045, 0.06, 0.12), rot=(0, -0.2 * sx, 0)))
    forms.append(blob(f"oblique.{s_}", Vector((0.1 * sx, -0.01, 1.03)), (0.04, 0.07, 0.07)))
    for jn in ("wrist", "ankle"):
        a, b = V(f"{'elbow' if jn == 'wrist' else 'knee'}.{s_}"), V(f"{jn}.{s_}")
        ax_ = (b - a).normalized()
        for k, off in enumerate((-0.012, 0.012)):
            bpy.ops.mesh.primitive_torus_add(major_radius=0.036 if jn == "wrist" else 0.04, minor_radius=0.0065,
                                             major_segments=32, minor_segments=8, location=b + ax_ * (off - 0.02))
            t_ = bpy.context.active_object
            t_.rotation_mode = "QUATERNION"; t_.rotation_quaternion = ax_.to_track_quat("Z", "Y")
            forms.append(t_)
    wr_, ht_ = V(f"wrist.{s_}"), V(f"handTip.{s_}")
    forms.append(blob(f"knuckles.{s_}", lerp(wr_, ht_, 0.78) + Vector((0, -0.012, 0)), (0.046, 0.03, 0.026)))
bpy.ops.mesh.primitive_torus_add(major_radius=0.128, minor_radius=0.018, major_segments=48, minor_segments=10, location=(0, 0.0, 0.955))
sash = bpy.context.active_object; sash.scale = (1.0, 0.76, 1.0); forms.append(sash)
# the lantern: a cut crystal set into the sternum, standing a little proud of the chest (an elongated octahedron)
bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=1, radius=1, location=(0, -0.112, 1.29))
gem = bpy.context.active_object
gem.scale = (0.03, 0.022, 0.046)
forms.append(gem)
# the lead (left) shoulder: three plates of folded obsidian, stepping down over the deltoid
for k_, (dz, dx, ang, sc) in enumerate(((0.05, 0.03, 0.45, (0.08, 0.085, 0.017)), (0.0, 0.058, 0.85, (0.07, 0.08, 0.016)),
                                        (-0.052, 0.078, 1.15, (0.058, 0.07, 0.015)))):
    sh_ = V("shoulder.L")
    bpy.ops.mesh.primitive_cube_add(size=2, location=(sh_.x + dx, sh_.y + 0.005, sh_.z + dz), rotation=(0, ang, 0))
    pl = bpy.context.active_object
    pl.scale = sc
    # the plates taper toward the front and lift at the back edge, like layered shards
    bev = pl.modifiers.new("bev", "BEVEL"); bev.width = 0.006; bev.segments = 1
    apply_mods(pl)
    for v_ in pl.data.vertices:
        if v_.co.y < 0: v_.co.x *= 0.82
        else: v_.co.z += 0.12
    forms.append(pl)
# the sash's knot on the lead hip and its two tails, lying down the front of the thigh
forms.append(blob("knot", Vector((0.085, -0.09, 0.945)), (0.035, 0.022, 0.03)))
forms.append(chain("tail.a", [(Vector((0.085, -0.092, 0.93)), 0.026, 0.011), (Vector((0.095, -0.094, 0.84)), 0.024, 0.01),
                              (Vector((0.1, -0.088, 0.76)), 0.018, 0.009)]))
forms.append(chain("tail.b", [(Vector((0.065, -0.096, 0.93)), 0.022, 0.011), (Vector((0.06, -0.1, 0.86)), 0.02, 0.01),
                              (Vector((0.056, -0.094, 0.8)), 0.014, 0.008)]))
# shoulder blades and abs, so the back and belly aren't plain tubes
forms.append(blob("blades", Vector((0, 0.07, 1.33)), (0.12, 0.04, 0.08)))
forms.append(blob("abs", Vector((0, -0.065, 1.1)), (0.08, 0.035, 0.11)))

for f in forms:
    apply_mods(f)
obj_select(forms, forms[0])
bpy.ops.object.join()
high = bpy.context.active_object
high.name = "VelaHigh"
log("forms joined", len(high.data.polygons))
high.data.remesh_voxel_size = 0.0045 if not QUICK else 0.007
high.data.use_remesh_preserve_volume = True
obj_select([high])
bpy.ops.object.voxel_remesh()
sm = high.modifiers.new("smooth", "CORRECTIVE_SMOOTH")
sm.iterations = 8
sm.smooth_type = "LENGTH_WEIGHTED"
sm.use_only_smooth = True
lap = high.modifiers.new("lap", "LAPLACIANSMOOTH")
lap.iterations = 4
lap.lambda_factor = 0.6
apply_mods(high)
bpy.ops.object.shade_smooth()
log("HIGH", len(high.data.polygons), "faces")

# ---------------------------------------------------------------- LOW: even quads, about 12k triangles
low = high.copy()
low.data = high.data.copy()
low.name = "Vela"
scene.collection.objects.link(low)
low.data.remesh_voxel_size = 0.0165
obj_select([low])
bpy.ops.object.voxel_remesh()
sw = low.modifiers.new("fit", "SHRINKWRAP")
sw.target = high
sw.wrap_method = "PROJECT"
sw.use_negative_direction = True
sw.use_positive_direction = True
apply_mods(low)
bpy.ops.object.shade_smooth()
tris = tri_count(low)
log("LOW", tris, "triangles")
if tris > 15000:
    dec = low.modifiers.new("dec", "DECIMATE")
    dec.ratio = 14000 / tris
    apply_mods(low)
    log("decimated to", tri_count(low))

# UVs
obj_select([low])
bpy.ops.object.mode_set(mode="EDIT")
bpy.ops.mesh.select_all(action="SELECT")
bpy.ops.uv.smart_project(angle_limit=math.radians(62), island_margin=0.012, area_weight=0.6)
bpy.ops.object.mode_set(mode="OBJECT")

# ---------------------------------------------------------------- bake materials
def vein_material(name, kind):
    """Procedural emission on HIGH: 'veins' or 'cracks'. Object-space, so every bake agrees."""
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    N, L = nt.nodes, nt.links
    for n in list(N):
        N.remove(n)
    out = N.new("ShaderNodeOutputMaterial")
    em = N.new("ShaderNodeEmission")
    tc = N.new("ShaderNodeTexCoord")
    P = tc.outputs["Object"]

    def math(op, a, b=None, c=None):
        n = N.new("ShaderNodeMath"); n.operation = op
        for i, v in enumerate((a, b, c)):
            if v is None: continue
            if isinstance(v, (int, float)): n.inputs[i].default_value = v
            else: L.new(v, n.inputs[i])
        return n.outputs[0]

    def band(d, lo, hi):  # 1 where d < lo, fading to 0 at hi
        r = N.new("ShaderNodeMapRange"); r.clamp = True
        r.inputs["From Min"].default_value = lo; r.inputs["From Max"].default_value = hi
        r.inputs["To Min"].default_value = 1.0; r.inputs["To Max"].default_value = 0.0
        L.new(d, r.inputs["Value"])
        return r.outputs["Result"]

    # stretched along the body's length, so the light runs down the limbs rather than tiling in cells
    stretch = N.new("ShaderNodeVectorMath"); stretch.operation = "MULTIPLY"; stretch.inputs[1].default_value = (1.0, 1.0, 0.42)
    L.new(P, stretch.inputs[0])
    PS = stretch.outputs[0]

    def warped(scale, amount):
        nz = N.new("ShaderNodeTexNoise"); nz.inputs["Scale"].default_value = scale; nz.inputs["Detail"].default_value = 3.0
        L.new(P, nz.inputs["Vector"])
        ma = N.new("ShaderNodeVectorMath"); ma.operation = "MULTIPLY_ADD"
        L.new(nz.outputs["Color"], ma.inputs[0]); ma.inputs[1].default_value = (amount,) * 3; L.new(PS, ma.inputs[2])
        return ma.outputs[0]

    def network(scale, width, warp_scale, warp, keep, seed_off):
        """edges of a warped Voronoi, kept only where a slow noise says so: a broken, organic line network"""
        vor = N.new("ShaderNodeTexVoronoi"); vor.feature = "DISTANCE_TO_EDGE"; vor.inputs["Scale"].default_value = scale
        L.new(warped(warp_scale, warp), vor.inputs["Vector"])
        line = band(vor.outputs["Distance"], width * 0.35, width)
        keepn = N.new("ShaderNodeTexNoise"); keepn.inputs["Scale"].default_value = 2.2
        off = N.new("ShaderNodeVectorMath"); off.operation = "ADD"; off.inputs[1].default_value = (seed_off, seed_off * 0.37, 0)
        L.new(P, off.inputs[0]); L.new(off.outputs[0], keepn.inputs["Vector"])
        k = N.new("ShaderNodeMapRange"); k.clamp = True
        k.inputs["From Min"].default_value = 1.0 - keep - 0.04; k.inputs["From Max"].default_value = 1.0 - keep + 0.04
        L.new(keepn.outputs["Fac"], k.inputs["Value"])
        return math("MULTIPLY", line, k.outputs["Result"])

    def dist_to(pt):
        d = N.new("ShaderNodeVectorMath"); d.operation = "DISTANCE"; d.inputs[1].default_value = pt
        L.new(P, d.inputs[0])
        return d.outputs["Value"]

    def shell(pt, r, w):  # a thin ring where a sphere cuts the surface
        return band(math("ABSOLUTE", math("SUBTRACT", dist_to(pt), r)), w * 0.3, w)

    def seg_dist(a, b):
        """(distance from the segment a-b, how far along it 0..1 and beyond) at this point, as node outputs"""
        ab = Vector(b) - Vector(a)
        rel = N.new("ShaderNodeVectorMath"); rel.operation = "SUBTRACT"; rel.inputs[1].default_value = tuple(a)
        L.new(P, rel.inputs[0])
        dt = N.new("ShaderNodeVectorMath"); dt.operation = "DOT_PRODUCT"; dt.inputs[1].default_value = tuple(ab / ab.length_squared)
        L.new(rel.outputs[0], dt.inputs[0])
        t = dt.outputs["Value"]
        tc_ = math("MINIMUM", math("MAXIMUM", t, 0.0), 1.0)
        sc_ = N.new("ShaderNodeVectorMath"); sc_.operation = "SCALE"; sc_.inputs[0].default_value = tuple(ab)
        L.new(tc_, sc_.inputs["Scale"])
        df = N.new("ShaderNodeVectorMath"); df.operation = "DISTANCE"
        L.new(rel.outputs[0], df.inputs[0]); L.new(sc_.outputs[0], df.inputs[1])
        return df.outputs["Value"], t

    def between(x, lo, hi, soft=0.01):
        return math("MULTIPLY", band(math("SUBTRACT", lo, x), 0.0, soft), band(math("SUBTRACT", x, hi), 0.0, soft))

    def cloth():
        """the wraps (fists and forearms below the middle, ankles) and the sash with its knot and tails"""
        w = None
        for s_ in ("L", "R"):
            d_, t_ = seg_dist(V(f"elbow.{s_}"), V(f"handTip.{s_}"))
            arm = math("MULTIPLY", band(d_, 0.075, 0.085), between(t_, 0.5, 1.2))
            d2, t2 = seg_dist(V(f"knee.{s_}"), V(f"ankle.{s_}"))
            leg = math("MULTIPLY", band(d2, 0.07, 0.08), between(t2, 0.8, 1.06))
            m_ = math("MAXIMUM", arm, leg)
            w = m_ if w is None else math("MAXIMUM", w, m_)
        xyz_ = N.new("ShaderNodeSeparateXYZ"); L.new(P, xyz_.inputs[0])
        sash = math("MULTIPLY", between(xyz_.outputs["Z"], 0.925, 0.987, 0.006), band(math("ABSOLUTE", xyz_.outputs["X"]), 0.2, 0.21))
        tails = math("MULTIPLY", math("MULTIPLY", between(xyz_.outputs["Z"], 0.74, 0.99, 0.008), between(xyz_.outputs["X"], 0.03, 0.135, 0.008)),
                     band(xyz_.outputs["Y"], -0.075, -0.065))
        return math("MAXIMUM", w, math("MAXIMUM", sash, tails))

    if kind == "cloth":
        v = cloth()
    elif kind == "veins":
        v = network(4.2, 0.012, 2.0, 0.06, 0.6, 1.0)
        v = math("MAXIMUM", v, math("MULTIPLY", network(11.0, 0.016, 4.0, 0.03, 0.45, 7.0), 0.5))
        v = math("MULTIPLY", v, math("SUBTRACT", 1.0, cloth()))  # the light runs under the glass, not the cloth
        # rings of light round each wrist and ankle: the tell colour runs along these when that limb strikes
        for s_ in ("L", "R"):
            for a_, b_ in (("elbow", "wrist"), ("knee", "ankle")):
                A_, B_ = V(f"{a_}.{s_}"), V(f"{b_}.{s_}")
                c = B_ + (B_ - A_).normalized() * -0.02
                v = math("MAXIMUM", v, shell(tuple(c), 0.045 if b_ == "wrist" else 0.05, 0.004))
        # the lantern: the whole crystal burns, with a ring of light where it is set into her chest
        core = (0.0, -0.112, 1.29)
        v = math("MAXIMUM", v, band(dist_to(core), 0.03, 0.04))
        v = math("MAXIMUM", v, math("MULTIPLY", shell(core, 0.058, 0.005), 0.85))
        # the visor slit across the mask
        xyz = N.new("ShaderNodeSeparateXYZ"); L.new(P, xyz.inputs[0])
        slit = band(math("ABSOLUTE", math("SUBTRACT", xyz.outputs["Z"], 1.648)), 0.002, 0.0055)
        front = math("LESS_THAN", xyz.outputs["Y"], -0.05)
        v = math("MAXIMUM", v, math("MULTIPLY", slit, front))
        # the crest's edge
        crest = band(math("ABSOLUTE", xyz.outputs["X"]), 0.0015, 0.004)
        v = math("MAXIMUM", v, math("MULTIPLY", math("MULTIPLY", crest, math("GREATER_THAN", xyz.outputs["Z"], 1.705)), 0.8))
    else:
        v = network(3.0, 0.01, 1.5, 0.12, 0.5, 13.0)
        v = math("MAXIMUM", v, math("MULTIPLY", network(9.0, 0.014, 3.0, 0.05, 0.4, 21.0), 0.7))
    L.new(v, em.inputs["Strength"])
    em.inputs["Color"].default_value = (1, 1, 1, 1)
    L.new(em.outputs[0], out.inputs[0])
    return m


def bump_material():
    """HIGH's surface for the normal bake: subtle plate seams like cut obsidian, from a large Voronoi."""
    m = bpy.data.materials.new("HighSurface")
    m.use_nodes = True
    nt = m.node_tree
    N = nt.nodes
    b = N.get("Principled BSDF")
    tc = N.new("ShaderNodeTexCoord")
    vor = N.new("ShaderNodeTexVoronoi"); vor.feature = "DISTANCE_TO_EDGE"; vor.inputs["Scale"].default_value = 5.0
    rng = N.new("ShaderNodeMapRange"); rng.inputs["From Max"].default_value = 0.012; rng.inputs["To Min"].default_value = 0.0; rng.inputs["To Max"].default_value = 1.0
    bump = N.new("ShaderNodeBump"); bump.inputs["Strength"].default_value = 0.35; bump.inputs["Distance"].default_value = 0.002
    nt.links.new(tc.outputs["Object"], vor.inputs["Vector"])
    nt.links.new(vor.outputs["Distance"], rng.inputs["Value"])
    nt.links.new(rng.outputs["Result"], bump.inputs["Height"])
    nt.links.new(bump.outputs["Normal"], b.inputs["Normal"])
    return m


low_mat = principled("VelaBody", base=(0.012, 0.012, 0.016, 1), rough=0.22)
low.data.materials.clear(); low.data.materials.append(low_mat)
high.data.materials.clear(); high.data.materials.append(bump_material())

# the cut: a copy of HIGH collapsed to a few thousand flat faces below the neck (the mask keeps its curve), baked as
# the normal map, so light breaks across her in planes like knapped obsidian while the silhouette stays smooth
cut = high.copy(); cut.data = high.data.copy(); cut.name = "VelaCut"
scene.collection.objects.link(cut)
vg = cut.vertex_groups.new(name="facet")
vg.add([v.index for v in cut.data.vertices if v.co.z < 1.5], 1.0, "REPLACE")
dec_ = cut.modifiers.new("cut", "DECIMATE")
dec_.decimate_type = "COLLAPSE"
head_faces = sum(1 for pg in cut.data.polygons if pg.center.z >= 1.5)
dec_.ratio = (head_faces + 3000) / max(1, len(cut.data.polygons))  # about 3000 planes below the neck
dec_.vertex_group = "facet"
dec_.vertex_group_factor = 1000.0  # outside the group (the head), nothing collapses
apply_mods(cut)
for pg in cut.data.polygons:
    pg.use_smooth = pg.center.z >= 1.5
log("CUT", len(cut.data.polygons), "faces")

img_n = new_image("vela_normal", TEX, color=(0.5, 0.5, 1, 1))
img_n.colorspace_settings.name = "Non-Color"
bake(low, img_n, "NORMAL", samples=1, selected_to_active=True, sources=[cut], extrusion=0.014)
bpy.data.objects.remove(cut, do_unlink=True)
img_ao = new_image("vela_ao", TEX, color=(1, 1, 1, 1))
bake(low, img_ao, "AO", samples=24 if not QUICK else 8, selected_to_active=True, sources=[high], extrusion=0.012)
high.data.materials.clear(); high.data.materials.append(vein_material("Veins", "veins"))
img_v = new_image("vela_veins", TEX)
bake(low, img_v, "EMIT", samples=1, selected_to_active=True, sources=[high], extrusion=0.012)
high.data.materials.clear(); high.data.materials.append(vein_material("Cracks", "cracks"))
img_c = new_image("vela_cracks", TEX)
bake(low, img_c, "EMIT", samples=1, selected_to_active=True, sources=[high], extrusion=0.012)
high.data.materials.clear(); high.data.materials.append(vein_material("Cloth", "cloth"))
img_w = new_image("vela_cloth", TEX)
bake(low, img_w, "EMIT", samples=1, selected_to_active=True, sources=[high], extrusion=0.012)

bpy.data.objects.remove(high, do_unlink=True)  # the sculpt has done its job

# pack: R = occlusion, G = veins, B = cracks, A = cloth
px = lambda im: np.array(im.pixels[:], dtype=np.float32).reshape(TEX, TEX, 4)
ao, ve, cr, cl = px(img_ao), px(img_v), px(img_c), px(img_w)
pack = np.ones((TEX, TEX, 4), dtype=np.float32)
pack[..., 0] = np.clip(ao[..., 0], 0, 1)
pack[..., 1] = np.clip(ve[..., 0], 0, 1)
pack[..., 2] = np.clip(cr[..., 0], 0, 1) * (1 - np.clip(cl[..., 0], 0, 1))  # cloth doesn't crack
pack[..., 3] = np.clip(cl[..., 0], 0, 1)
img_m = new_image("vela_masks", TEX, alpha=True)
img_m.colorspace_settings.name = "Non-Color"
img_m.pixels[:] = pack.ravel()
os.makedirs(A.out, exist_ok=True)
save_png(img_n, os.path.join(A.out, "vela_normal.png"))
save_png(img_m, os.path.join(A.out, "vela_masks.png"))
img_n.pack(); img_m.pack()

# export material: normal map + masks on the emissive slot (the game reads its channels)
nt = low_mat.node_tree
for n in list(nt.nodes):
    if n.name == "BAKE_TARGET":
        nt.nodes.remove(n)
bsdf = nt.nodes.get("Principled BSDF")
tn = nt.nodes.new("ShaderNodeTexImage"); tn.image = img_n
nm = nt.nodes.new("ShaderNodeNormalMap")
nt.links.new(tn.outputs["Color"], nm.inputs["Color"])
nt.links.new(nm.outputs["Normal"], bsdf.inputs["Normal"])
tm = nt.nodes.new("ShaderNodeTexImage"); tm.image = img_m
nt.links.new(tm.outputs["Color"], bsdf.inputs["Emission Color"])
bsdf.inputs["Emission Strength"].default_value = 1.0

# ---------------------------------------------------------------- RIG
arm_data = bpy.data.armatures.new("KindledRig")
rig = bpy.data.objects.new("KindledRig", arm_data)
scene.collection.objects.link(rig)
obj_select([rig])
bpy.ops.object.mode_set(mode="EDIT")
eb = arm_data.edit_bones
for name, h, t, parent in BONES:
    b = eb.new(name)
    b.head = V(h); b.tail = V(t)
    # roll: every bone's Z axis points forward (-Y) or up, so the runtime can rebuild the same frames
    b.align_roll(Vector((0, -1, 0)) if abs((V(t) - V(h)).normalized().y) < 0.9 else Vector((0, 0, 1)))
for name, h, t, parent in BONES:
    if parent:
        eb[name].parent = eb[parent]
        eb[name].use_connect = (eb[parent].tail - eb[name].head).length < 1e-4
bpy.ops.object.mode_set(mode="OBJECT")
obj_select([low, rig], rig)
bpy.ops.object.parent_set(type="ARMATURE_AUTO")
# bone heat can't reach every thin piece (the crest's fin, the plates' edges): any vertex it missed goes to its nearest
# bone. One unweighted vertex is enough for the glTF exporter to drop the whole skin.
def _seg(p, a, b):
    ab = b - a
    t = max(0.0, min(1.0, (p - a).dot(ab) / max(ab.length_squared, 1e-9)))
    return (p - (a + ab * t)).length
_mw = low.matrix_world
missed = [v for v in low.data.vertices if not any(g.weight > 1e-4 for g in v.groups)]
for v in missed:
    p = _mw @ v.co
    name = min(BONES, key=lambda b: _seg(p, V(b[1]), V(b[2])))[0]
    low.vertex_groups[name].add([v.index], 1.0, "REPLACE")
log("rigged", len(low.vertex_groups), "groups;", len(missed), "vertices given to their nearest bone")
if len(missed) > 0.01 * len(low.data.vertices):  # a handful is fine; more means bone heat failed and the joints would be rigid
    raise SystemExit(f"bone heat failed on {len(missed)} of {len(low.data.vertices)} vertices: check LOW for slivers")

# a keyed jab at its exact frame timing (60 fps: startup 10, active 10-11, recovery to 21) -- pipeline proof; the game
# poses from frame data with IK, but clips like this can stand in for any move whose procedural pose looks stiff
scene.render.fps = 60
act = bpy.data.actions.new("jab")
rig.animation_data_create()
rig.animation_data.action = act
pb = rig.pose.bones
for b in pb:
    b.rotation_mode = "XYZ"
def key(f, ua=0.0, fa=0.0):
    pb["upperarm.L"].rotation_euler = (ua, 0, 0)
    pb["forearm.L"].rotation_euler = (fa, 0, 0)
    for b in ("upperarm.L", "forearm.L"):
        pb[b].keyframe_insert("rotation_euler", frame=f)
key(1, 0.9, 1.6); key(6, 0.7, 1.9); key(10, 1.5, 0.1); key(12, 1.5, 0.05); key(21, 0.9, 1.6)
scene.frame_start, scene.frame_end = 1, 21

# the rest skeleton for the game's pose solver, in three.js axes (x, z, -y): joints and bones
import json
rig_json = {
    "joints": {k: [round(v[0], 5), round(v[2], 5), round(-v[1], 5)] for k, v in J.items()},
    "bones": [[name, h, t, parent] for name, h, t, parent in BONES],
}
with open(os.path.join(A.out, "vela_rig.json"), "w") as fh:
    json.dump(rig_json, fh, indent=1)
out_glb = os.path.join(A.out, "vela.glb")
export_glb(out_glb, [low, rig], animations=True, skins=True)
log("tris", tri_count(low))

# ---------------------------------------------------------------- PREVIEW: a stance, on a wet floor, under neon
if A.preview:
    rig.animation_data.action = None
    for tr in list(rig.animation_data.nla_tracks):
        rig.animation_data.nla_tracks.remove(tr)
    rig.data.pose_position = "POSE"
    for b in pb:
        b.rotation_euler = (0, 0, 0)
    def ik(bone, target, pole=None, chain=2):
        e = bpy.data.objects.new(f"t_{bone}", None); scene.collection.objects.link(e); e.location = target
        c = pb[bone].constraints.new("IK"); c.target = e; c.chain_count = chain
        if pole is not None:
            p = bpy.data.objects.new(f"p_{bone}", None); scene.collection.objects.link(p); p.location = pole
            c.pole_target = p; c.pole_angle = math.radians(-90)
    pb["hips"].location = (0, -0.07, 0)  # bone-local: lower the hips a touch (bone Y runs up the spine)
    pb["hips"].rotation_euler = (0, 0.25, 0)
    ik("forearm.L", (0.16, -0.28, 1.44), (0.45, 0.1, 1.0))
    ik("forearm.R", (-0.06, -0.16, 1.36), (-0.45, 0.1, 1.0))
    ik("shin.L", (0.16, -0.24, 0.085), (0.2, -0.8, 0.5))
    ik("shin.R", (-0.15, 0.24, 0.085), (-0.2, -0.8, 0.5))
    # preview material: obsidian glass with veins of magenta light
    pm = bpy.data.materials.new("VelaPreview"); pm.use_nodes = True
    N = pm.node_tree.nodes; L = pm.node_tree.links
    b = N.get("Principled BSDF")
    b.inputs["Base Color"].default_value = (0.006, 0.006, 0.009, 1)
    b.inputs["Roughness"].default_value = 0.16
    b.inputs["Coat Weight"].default_value = 0.6
    b.inputs["Coat Roughness"].default_value = 0.05
    tn2 = N.new("ShaderNodeTexImage"); tn2.image = img_n
    nm2 = N.new("ShaderNodeNormalMap"); L.new(tn2.outputs["Color"], nm2.inputs["Color"]); L.new(nm2.outputs["Normal"], b.inputs["Normal"])
    tm2 = N.new("ShaderNodeTexImage"); tm2.image = img_m
    sep = N.new("ShaderNodeSeparateColor"); L.new(tm2.outputs["Color"], sep.inputs[0])
    hue = N.new("ShaderNodeMix"); hue.data_type = "RGBA"; hue.blend_type = "MULTIPLY"
    hue.inputs["Factor"].default_value = 1.0
    hue.inputs[6].default_value = (1, 1, 1, 1); hue.inputs[7].default_value = (1.0, 0.12, 0.55, 1)
    L.new(sep.outputs["Green"], hue.inputs[6])
    L.new(hue.outputs[2], b.inputs["Emission Color"])
    b.inputs["Emission Strength"].default_value = 9.0
    low.data.materials[0] = pm
    # floor and lights
    bpy.ops.mesh.primitive_plane_add(size=12, location=(0, 0, 0))
    fl = bpy.context.active_object
    fm = principled("WetFloor", base=(0.01, 0.011, 0.016, 1), rough=0.07)
    fl.data.materials.append(fm)
    for loc, col, en, sz in (((2.0, 1.6, 2.2), (0.15, 0.6, 1.0), 900, 1.4), ((-1.8, 1.7, 1.6), (1.0, 0.2, 0.6), 520, 1.0),
                             ((0.4, -3.0, 2.8), (0.5, 0.55, 0.8), 70, 3), ((0, 0.6, 3.4), (0.7, 0.75, 1.0), 160, 1.5)):
        ld = bpy.data.lights.new("rim", "AREA"); ld.energy = en; ld.color = col; ld.size = sz
        lo = bpy.data.objects.new("rim", ld); scene.collection.objects.link(lo); lo.location = loc
        lo.rotation_euler = (Vector((0, 0, 1)) - Vector(loc)).to_track_quat("-Z", "Y").to_euler()
    scene.view_settings.view_transform = "AgX"
    preview_render(A.preview, (1.6, -3.0, 1.25), (0.0, 0.0, 0.95), lens=55, res=(640, 640) if not QUICK else (320, 320), samples=40 if not QUICK else 12)
log("done")
