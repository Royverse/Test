# Roy's body, below his head (roy_head.py), styled as his portrait is: an animated film's take on a big man, round and
# soft and appealing rather than realistic. Big simple shapes: a broad round torso (the chest flowing into a full belly,
# one curve, no lumps), high round shoulders, big puffy arms, short sturdy legs, chunky hands and feet. In a crisp
# white shirt (spread collar open at the neck, a button placket, a pocket on his left chest, sleeves rolled to
# mid-forearm, worn out over his jeans), blue jeans, grey canvas slip-ons on white soles, and a silver digital watch on
# his LEFT wrist.
#
# Proportions: his portrait's. The head is built at the portrait's own scale (roy_head.PX); the figure is then scaled up
# about the floor so that he stands about 1.77 m to the top of his hair, about five and a half heads tall, as animated
# characters are. Widths above the waist are read off the portrait at that scale (portrait pixels x PXF); the legs, which
# it doesn't show, are short and sturdy to match.
#
# Built as Vela's body is (build_vela.py): smooth forms (lofted superellipse sections for the torso and the seat,
# tapered tubes for the limbs, ellipsoids), each material's forms unioned by a voxel remesh and smoothed.
# Blender axes: Z up, he faces -Y, +X is his left. Stood in the game's A-pose (arms 45 degrees down).
import math
import bpy
import numpy as np
from mathutils import Vector, Matrix

from common import apply_mods, obj_select

# ---------------------------------------------------------------- his turnaround -> metres
# docs/ROY_LIKENESS.md: his character sheet (front, side and top views on shared guide lines) is the body's reference.
# Every number below is read off it: 1201 sheet pixels from his soles to the top of his hair = 1.75 m, so one pixel is
# SHEET_PX metres; x from his midline, z from the floor, y from the middle of his thighs (+y behind him).
SHEET_PX = 1.75 / 1201

# the head is built at his portrait's scale (roy_head.PX); on the sheet it is 1.41 times that, its chin at 1.413 m and
# 9.5 mm further back (the sheet's profile)
HEAD_K = 1.41
HEAD_FLOOR = 1.501 - 1.413 / HEAD_K
HEAD_M = Matrix.Translation((0, 0.0095, 0)) @ Matrix.Scale(HEAD_K, 4) @ Matrix.Translation((0, 0, -HEAD_FLOOR))
PXF = 0.25 / 390 * HEAD_K  # metres per portrait pixel, at the figure's scale


def head_to_game(p):
    return HEAD_M @ Vector(p)


def place_head(objs):
    """move the head's parts (built at the portrait's scale) onto the body"""
    for o in objs:
        o.matrix_world = HEAD_M @ o.matrix_world


# ---------------------------------------------------------------- his skeleton (the game's 21 bones, his proportions)
# the sheet stands him with his arms hanging close; the game's rest pose holds them out a little more (35 degrees off
# vertical) so the sleeves clear his sides
ARM_DIR = Vector((math.sin(math.radians(35)), 0, -math.cos(math.radians(35))))
J = {
    "root": (0, 0.0, 0.66), "spine": (0, 0.0, 0.9), "chest": (0, 0.01, 1.15),
    "neck": (0, 0.03, 1.385), "head": (0, 0.015, 1.445), "headTop": (0, 0.0, 1.75),
}
for _s, _x in (("L", 1), ("R", -1)):
    _d = Vector((ARM_DIR.x * _x, 0, ARM_DIR.z))
    _sh = Vector((0.255 * _x, 0.02, 1.3))
    _el = _sh + _d * 0.32 + Vector((0, 0.01, 0))
    _wr = _el + _d * 0.25 + Vector((0, -0.02, 0))
    J[f"clav.{_s}"] = (0.05 * _x, 0.03, 1.37)
    J[f"shoulder.{_s}"] = tuple(_sh)
    J[f"elbow.{_s}"] = tuple(_el)
    J[f"wrist.{_s}"] = tuple(_wr)
    J[f"handTip.{_s}"] = tuple(_wr + _d * 0.19 + Vector((0, -0.01, 0)))
    J[f"hip.{_s}"] = (0.128 * _x, 0.0, 0.64)
    J[f"knee.{_s}"] = (0.15 * _x, 0.021, 0.35)
    J[f"ankle.{_s}"] = (0.158 * _x, 0.04, 0.095)
    J[f"toe.{_s}"] = (0.18 * _x, -0.09, 0.03)
    J[f"toeTip.{_s}"] = (0.186 * _x, -0.2, 0.025)

BONES = [
    ("hips", "root", "spine", None), ("spine", "spine", "chest", "hips"), ("chest", "chest", "neck", "spine"),
    ("neck", "neck", "head", "chest"), ("head", "head", "headTop", "neck"),
]
for _s in ("L", "R"):
    BONES += [
        (f"shoulder.{_s}", f"clav.{_s}", f"shoulder.{_s}", "chest"),
        (f"upperarm.{_s}", f"shoulder.{_s}", f"elbow.{_s}", f"shoulder.{_s}"),
        (f"forearm.{_s}", f"elbow.{_s}", f"wrist.{_s}", f"upperarm.{_s}"),
        (f"hand.{_s}", f"wrist.{_s}", f"handTip.{_s}", f"forearm.{_s}"),
        (f"thigh.{_s}", f"hip.{_s}", f"knee.{_s}", "hips"),
        (f"shin.{_s}", f"knee.{_s}", f"ankle.{_s}", f"thigh.{_s}"),
        (f"foot.{_s}", f"ankle.{_s}", f"toe.{_s}", f"shin.{_s}"),
        (f"toe.{_s}", f"toe.{_s}", f"toeTip.{_s}", f"foot.{_s}"),
    ]

V_ = lambda k: Vector(J[k])
V_NECK = 1.333   # the open collar's V reaches down to here (sheet row 485)
BELT = (0.779, 0.833)  # the belt's lower and upper edges (sheet rows 865, 828)
NECK_C = Vector((0, 0.03, 0))  # the neck's centre line, front to back


def S(z, a, yf, yb):
    """a section from the sheet: half-width a (front view), front and back at yf, yb (side view)"""
    cy = (yf + yb) / 2
    return (z, a, cy - yf, yb - cy, cy)


# the shirt, section by section off the sheet (the front view's half-width; the side view's front and back): a heavy
# man's torso, broad from the shoulders down, fullest at the belly, tucked into his belt
TORSO = [
    S(1.432, 0.118, -0.07, 0.13),
    S(1.405, 0.19, -0.095, 0.15),
    S(1.37, 0.245, -0.11, 0.168),
    S(1.313, 0.252, -0.122, 0.186),
    S(1.225, 0.252, -0.157, 0.204),
    S(1.137, 0.254, -0.184, 0.207),
    S(1.05, 0.256, -0.2025, 0.206),
    S(0.963, 0.259, -0.216, 0.196),
    S(0.911, 0.259, -0.215, 0.197),
    S(0.876, 0.251, -0.208, 0.19),
    S(0.85, 0.243, -0.2, 0.185),
    S(0.832, 0.236, -0.192, 0.181),
]
TORSO_N = 2.3
JEANS_TOP = [  # from inside the belt to the crotch
    S(0.84, 0.234, -0.188, 0.178),
    S(0.78, 0.242, -0.192, 0.185),
    S(0.753, 0.25, -0.19, 0.19),
    S(0.718, 0.2565, -0.179, 0.185),
    S(0.683, 0.2586, -0.165, 0.17),
    S(0.648, 0.2586, -0.141, 0.15),
    S(0.6, 0.245, -0.13, 0.135),
    S(0.56, 0.2, -0.11, 0.12),
]
# the belt stands clear of the shirt above it and the jeans below (a few millimetres all round), its edges rounded
BELT_SECTIONS = [S(BELT[1] + 0.004, 0.2475, -0.2, 0.188), S(BELT[1] - 0.002, 0.252, -0.205, 0.193),
                 S(BELT[0] + 0.004, 0.2555, -0.205, 0.196), S(BELT[0] - 0.001, 0.2525, -0.2, 0.193)]


def lerp(a, b, t):
    return Vector(a).lerp(Vector(b), t)


def _link(o):
    bpy.context.scene.collection.objects.link(o)
    return o


def section(z, a, f, b, cy, n, m=40):
    """one superellipse section: half-width a, f in front of the centre line (to -Y), b behind it"""
    pts = []
    for i in range(m):
        t = 2 * math.pi * i / m
        c, s = math.cos(t), math.sin(t)
        x = a * math.copysign(abs(c) ** (2 / n), c)
        y = cy + (-f if s < 0 else b) * abs(s) ** (2 / n)
        pts.append(Vector((x, y, z)))
    return pts


def loft(name, sections, n, subsurf=2):
    """a closed form through the sections (top to bottom), capped at both ends"""
    rings = [section(*s, n) for s in sections]
    m = len(rings[0])
    vs, fs = [], []
    for r in rings:
        vs += [tuple(p) for p in r]
    for i in range(len(rings) - 1):
        for j in range(m):
            a, b = i * m + j, i * m + (j + 1) % m
            fs.append((a, b, b + m, a + m))
    top = len(vs); vs.append(tuple(sum(rings[0], Vector()) / m))
    bot = len(vs); vs.append(tuple(sum(rings[-1], Vector()) / m))
    k = (len(rings) - 1) * m
    for j in range(m):
        fs.append((top, (j + 1) % m, j))
        fs.append((bot, k + j, k + (j + 1) % m))
    me = bpy.data.meshes.new(name)
    me.from_pydata(vs, [], fs)
    me.validate()
    o = _link(bpy.data.objects.new(name, me))
    if subsurf:
        sub = o.modifiers.new("sub", "SUBSURF"); sub.levels = subsurf
    return o


def chain(name, pts):
    """a tapered tube through points [(co, rx, ry)], via the skin modifier"""
    me = bpy.data.meshes.new(name)
    me.from_pydata([tuple(p[0]) for p in pts], [(i, i + 1) for i in range(len(pts) - 1)], [])
    o = _link(bpy.data.objects.new(name, me))
    o.modifiers.new("skin", "SKIN")
    for i, p in enumerate(pts):
        me.skin_vertices[0].data[i].radius = (p[1], p[2])
    me.skin_vertices[0].data[0].use_root = True
    sub = o.modifiers.new("sub", "SUBSURF"); sub.levels = 2
    return o


def blob(name, co, size, rot=(0, 0, 0), basis=None):
    """an ellipsoid; basis (a 3x3 Matrix, columns the axes) sets its axes instead of rot"""
    me = bpy.data.meshes.new(name)
    import bmesh
    bm = bmesh.new(); bmesh.ops.create_uvsphere(bm, u_segments=32, v_segments=16, radius=1.0); bm.to_mesh(me); bm.free()
    o = _link(bpy.data.objects.new(name, me))
    if basis is not None:
        o.matrix_world = Matrix.Translation(Vector(co)) @ basis.to_4x4() @ Matrix.Diagonal(Vector(size)).to_4x4()
    else:
        o.location = co; o.scale = size; o.rotation_euler = rot
    return o


def torus(name, co, axis, major, minor, scale=(1, 1, 1)):
    me = bpy.data.meshes.new(name)
    import bmesh
    bm = bmesh.new()
    segs, rings = 40, 10
    verts = []
    for i in range(segs):
        a = 2 * math.pi * i / segs
        for j in range(rings):
            b = 2 * math.pi * j / rings
            r = major + minor * math.cos(b)
            verts.append(bm.verts.new((r * math.cos(a), r * math.sin(a), minor * math.sin(b))))
    for i in range(segs):
        for j in range(rings):
            a, b = i * rings + j, i * rings + (j + 1) % rings
            c, d = ((i + 1) % segs) * rings + (j + 1) % rings, ((i + 1) % segs) * rings + j
            bm.faces.new((verts[a], verts[b], verts[c], verts[d]))
    bm.to_mesh(me); bm.free()
    o = _link(bpy.data.objects.new(name, me))
    o.location = co; o.scale = scale
    o.rotation_mode = "QUATERNION"; o.rotation_quaternion = Vector(axis).normalized().to_track_quat("Z", "Y")
    return o


def union(name, forms, voxel, smooth=(8, 4)):
    """the forms as one soft mass: joined, voxel-remeshed, smoothed"""
    for f in forms:
        apply_mods(f)
        obj_select([f]); bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    obj_select(forms, forms[0])
    bpy.ops.object.join()
    o = bpy.context.active_object
    o.name = name
    o.data.remesh_voxel_size = voxel
    o.data.use_remesh_preserve_volume = True
    bpy.ops.object.voxel_remesh()
    sm = o.modifiers.new("smooth", "CORRECTIVE_SMOOTH"); sm.iterations = smooth[0]; sm.smooth_type = "LENGTH_WEIGHTED"
    sm.use_only_smooth = True
    lap = o.modifiers.new("lap", "LAPLACIANSMOOTH"); lap.iterations = smooth[1]; lap.lambda_factor = 0.6
    apply_mods(o)
    bpy.ops.object.shade_smooth()
    return o


# ---------------------------------------------------------------- the forms
def arm_points(s):
    return V_(f"shoulder.{s}"), V_(f"elbow.{s}"), V_(f"wrist.{s}"), V_(f"handTip.{s}")


def shirt_forms():
    f = [loft("torso", TORSO, TORSO_N)]
    for s, sx in (("L", 1), ("R", -1)):
        sh, el, wr, _ = arm_points(s)
        # the shoulder: one big round cap over the top of the arm
        kd, k = 1 - (1 - SLEEVE_K) * SHOULDER_K, SLEEVE_K
        f.append(blob(f"delt.{s}", sh + Vector(((-0.006 - SHOULDER_DROP) * sx, 0.0, -0.004 - SHOULDER_DROP)),
                      (0.092 * kd, 0.097 * kd, 0.088 * kd)))
        # the sleeve: big and soft through the upper arm (the sheet: 0.19 m across), down to the roll at the elbow
        f.append(chain(f"sleeve.{s}", [
            (sh, 0.097 * kd, 0.097 * kd), (lerp(sh, el, 0.35), 0.095 * k, 0.094 * k), (lerp(sh, el, 0.75), 0.09 * k, 0.089 * k),
            (el, 0.087 * k, 0.086 * k), (lerp(el, wr, 0.14), 0.084 * k, 0.083 * k),
        ]))
    return f


def cuff_forms():
    """the rolled sleeves, at his elbows (sheet rows 670-745): a thick roll of cloth, a turn and a half"""
    f = []
    for s, sx in (("L", 1), ("R", -1)):
        sh, el, wr, _ = arm_points(s)
        ax = (wr - el).normalized()
        c = lerp(el, wr, 0.1)
        k, km = SLEEVE_K, 1 - (1 - SLEEVE_K) * 0.5
        f.append(torus(f"cuff.a.{s}", c, ax, 0.08 * k, 0.021 * km, (1.0, 0.95, 1.0)))
        f.append(torus(f"cuff.b.{s}", c + ax * 0.034 * km, ax, 0.077 * k, 0.02 * km, (1.0, 0.95, 1.0)))
    return f


# the sleeves' girth (Cape Town's Roy wears them closer: roy_ct.py sets it; his shoulders keep most of their breadth)
SLEEVE_K = 1.0
# ... and the round cap over each shoulder: how much of the sleeves' slimming it takes, and how far it sits in and down
# (Cape Town's Roy: a shoulder that slopes into the sleeve, not a pad on top of it)
SHOULDER_K, SHOULDER_DROP = 0.6, 0.0
HAND_TURN = math.radians(8)
# the hands' shape: "fist" for the fighter (STRIKELIGHT's hands have no finger bones, so they are made the shape they
# fight in) or "open" for Cape Town (relaxed open hands, every finger its own, with joints for its finger bones: they
# wave, high-five and carry things). build_roy.py sets it from --target.
HANDS = "fist"


def hand_frame(s, sx):
    """the hand's frame: x down the hand, out of its back (palm in, toward his thigh), forward (the thumb's side)"""
    wr, ht = V_(f"wrist.{s}"), V_(f"handTip.{s}")
    hx = (ht - wr).normalized()
    hv = hx.cross(Vector((0, 1, 0))).normalized() * sx
    hw = hv.cross(hx).normalized()
    if hw.y > 0:
        hw = -hw
    # turned in a little about its own axis (the sheet, front-on: the back of the hand shows, the thumb in front of
    # the thigh), as a relaxed arm hangs
    for a in (HAND_TURN, -HAND_TURN):
        R = Matrix.Rotation(a, 3, hx)
        if (R @ hw).x * -sx > 0:
            return wr, hx, (R @ hv).normalized(), (R @ hw).normalized()
    return wr, hx, hv, hw


def skin_forms():
    """his forearms below the rolled sleeves (thick: 0.13 m across below the roll), and his hands: big and soft (the
    sheet's broad flat palm and long fingers), closed into loose fists, the way he fights"""
    f = []
    for s, sx in (("L", 1), ("R", -1)):
        sh, el, wr, _ = arm_points(s)
        f.append(chain(f"forearm.{s}", [
            (lerp(el, wr, 0.1), 0.072, 0.068), (lerp(el, wr, 0.5), 0.066, 0.06),
            (lerp(el, wr, 0.85), 0.054, 0.047), (wr, 0.046, 0.039),
        ]))
        o, hx, hv, hw = hand_frame(s, sx)
        H = lambda u, v, w: o + hx * u + hv * v + hw * w
        # the palm: a rounded slab, wrist to knuckles, lofted in the hand's frame (x across, -y the palm, z up the arm)
        ax = hw if hw.dot(hv.cross(-hx)) > 0 else -hw
        frame = Matrix((ax, hv, -hx)).transposed().to_4x4(); frame.translation = o
        palm = loft(f"palm.{s}", [(-u, a, fr, bk, 0.0) for u, a, fr, bk in (
            (-0.02, 0.034, 0.02, 0.018), (0.0, 0.039, 0.02, 0.017), (0.03, 0.048, 0.02, 0.015),
            (0.06, 0.054, 0.019, 0.014), (0.088, 0.056, 0.016, 0.014), (0.104, 0.052, 0.013, 0.012))], 2.5)
        palm.matrix_world = frame
        f.append(palm)
        basis = Matrix((hw, hx, hv)).transposed()  # local x across the knuckles, y down the hand, z out of its back
        f.append(blob(f"thenar.{s}", H(0.036, -0.012, 0.03), (0.028, 0.036, 0.016), basis=basis))  # the thumb's pad
        f.append(blob(f"hypothenar.{s}", H(0.042, -0.011, -0.036), (0.017, 0.032, 0.012), basis=basis))
        if HANDS == "open":
            f += open_fingers(s, H, hx, hv, hw)
            continue
        # a fighter's hands: loosely closed fists (the game's hands have no finger bones, so they are made the shape
        # they fight in). Each finger runs out from its knuckle and turns a right angle down to the palm side (the
        # flat front of the fist, the part that lands), then back along the palm toward the wrist, the tip tucked in;
        # the little finger's knuckle sits a little further back. The thumb wraps across the front of the index and
        # middle fingers, outside them, never inside the fist.
        for i, (w, ln, r, back) in enumerate(((0.04, 0.088, 0.0152, 0.0), (0.0134, 0.097, 0.0156, -0.002),
                                              (-0.0134, 0.092, 0.0152, 0.003), (-0.039, 0.076, 0.0138, 0.01))):
            k = ln / 0.092
            k0 = H(0.094 - back, -0.002, w)
            p1 = k0 + hx * 0.016 * k - hv * 0.044 * k
            p2 = p1 - hx * 0.03 * k - hv * 0.008
            tip = p2 - hx * 0.012 * k + hv * 0.011
            pts = [(k0, r * 1.08, r * 1.0), (k0 + hx * 0.012 * k - hv * 0.016 * k, r * 1.04, r * 1.0), (p1, r * 1.0, r * 0.96),
                   (p2, r * 0.94, r * 0.92), (tip, r * 0.8, r * 0.78)]
            f.append(chain(f"finger{i}.{s}", pts))
        f.append(chain(f"thumb.{s}", [
            (H(0.022, -0.008, 0.036), 0.023, 0.02), (H(0.05, -0.03, 0.05), 0.018, 0.017),
            (H(0.074, -0.054, 0.042), 0.0162, 0.0155), (H(0.086, -0.064, 0.02), 0.015, 0.0145),
            (H(0.086, -0.066, 0.002), 0.0132, 0.0128),
        ]))
    return f


def open_fingers(s, H, hx, hv, hw):
    """relaxed open hands (Cape Town's): four fingers a little apart (a couple of millimetres between them, so each
    bends on its own bone), gently curled toward the palm and fanning a touch, the thumb along the front. Each finger's
    joints go into J as f{i}a/b/c.{s} (knuckle, middle, last) and the thumb's as t0/1/2.{s}, for the finger bones"""
    f = []
    # (their gaps a few voxels wide where they part: roy_body.build unions the hands at 3.3 mm, and a narrower gap fuses)
    for i, (w, ln, r, fan, curl) in enumerate(((0.0405, 0.086, 0.0104, 0.008, 0.022), (0.0135, 0.094, 0.0106, 0.003, 0.021),
                                               (-0.0135, 0.089, 0.0102, -0.003, 0.02), (-0.0395, 0.072, 0.0093, -0.009, 0.018))):
        k0 = H(0.094 - 0.004 * (i == 3), -0.001, w)
        at = lambda t: k0 + hx * ln * t - hv * curl * t * t + hw * fan * t
        pts = [(at(t), r * rk, r * rk * 0.92) for t, rk in ((-0.06, 1.1), (0.2, 1.02), (0.42, 0.98), (0.62, 0.93),
                                                           (0.82, 0.86), (1.0, 0.74))]
        f.append(chain(f"finger{i}.{s}", pts))
        for k, t in (("a", 0.0), ("b", 0.44), ("c", 0.74), ("d", 1.0)):  # (d: the tip)
            J[f"f{i}{k}.{s}"] = tuple(at(t))
    thumb = [(0.022, -0.006, 0.036), (0.05, -0.014, 0.051), (0.08, -0.022, 0.056), (0.105, -0.028, 0.053), (0.124, -0.031, 0.047)]
    f.append(chain(f"thumb.{s}", [(H(*thumb[0]), 0.021, 0.018), (H(*thumb[1]), 0.0165, 0.0155), (H(*thumb[2]), 0.014, 0.0135),
                                  (H(*thumb[3]), 0.0128, 0.0124), (H(*thumb[4]), 0.0112, 0.0108)]))
    J[f"t0.{s}"] = tuple(H(*thumb[0])); J[f"t1.{s}"] = tuple(H(*thumb[1])); J[f"t2.{s}"] = tuple((H(*thumb[2]) + H(*thumb[3])) / 2)
    J[f"t3.{s}"] = tuple(H(*thumb[4]))  # (the tip)
    return f


def jeans_forms():
    f = [loft("seat", JEANS_TOP, 2.3)]
    for s, sx in (("L", 1), ("R", -1)):
        hp, kn, an = V_(f"hip.{s}"), V_(f"knee.{s}"), V_(f"ankle.{s}")
        # straight jeans (the sheet: the outer edges plumb, the legs narrowing on the inside): r (across, front-back).
        # From the side they are deep (the sheet's left view: 0.24 m through the thigh, 0.21 at the knee), the thigh's
        # front well forward: sturdy columns under the big torso, not sticks
        f.append(chain(f"leg.{s}", [
            (hp + Vector((0, -0.004, 0.02)), 0.122, 0.14),
            (lerp(hp, kn, 0.5) + Vector((0.004 * sx, -0.012, 0)), 0.106, 0.141),
            (kn + Vector((0, -0.004, 0)), 0.096, 0.122), (lerp(kn, an, 0.4), 0.091, 0.109),
            (lerp(kn, an, 0.7), 0.089, 0.097), (an + Vector((0, 0, 0.05)), 0.089, 0.092),
        ]))
        # the turn-up at the bottom (sheet rows 1255-1300), resting on the shoe's collar
        c = Vector((an.x, an.y, 0.178))
        f.append(torus(f"turnup.{s}", c, (0, 0, 1), 0.083, 0.011, (1.0, 1.04, 2.4)))
    return f


def belt_forms():
    """a brown leather belt (sheet rows 828-865), and its loops"""
    f = [loft("belt", BELT_SECTIONS, 2.3, subsurf=2)]
    return f


def shoe_forms():
    """chunky sneakers (the sheet: 0.32 m long, 0.18 m wide, 0.12 m high at the collar), toes a little out"""
    up, mid, out = [], [], []
    for s, sx in (("L", 1), ("R", -1)):
        an, to = V_(f"ankle.{s}"), V_(f"toe.{s}")
        x0 = an.x + 0.02 * sx
        up.append(blob(f"vamp.{s}", (x0 + 0.006 * sx, -0.075, 0.07), (0.08, 0.125, 0.058)))
        up.append(blob(f"toe.{s}", (x0 + 0.01 * sx, -0.145, 0.054), (0.075, 0.07, 0.04)))
        up.append(blob(f"heel.{s}", (x0, 0.055, 0.082), (0.075, 0.074, 0.075)))
        up.append(blob(f"collar.{s}", (x0, 0.03, 0.128), (0.068, 0.072, 0.026)))
        mid.append(blob(f"midsole.{s}", (x0 + 0.004 * sx, -0.04, 0.032), (0.09, 0.165, 0.026)))
        out.append(blob(f"outsole.{s}", (x0 + 0.004 * sx, -0.04, 0.011), (0.084, 0.158, 0.012)))
    return up, mid, out


# ---------------------------------------------------------------- shirt details: collar, placket, buttons, pocket
def _strip(name, rows, thick, sub=1):
    """a strip of quads from rows of points (each row a list of Vectors), made solid"""
    me = bpy.data.meshes.new(name)
    vs, fs = [], []
    n = len(rows[0])
    for r in rows:
        vs += [tuple(p) for p in r]
    for i in range(len(rows) - 1):
        for j in range(n - 1):
            a = i * n + j
            fs.append((a, a + 1, a + n + 1, a + n))
    me.from_pydata(vs, [], fs)
    o = _link(bpy.data.objects.new(name, me))
    so = o.modifiers.new("solid", "SOLIDIFY"); so.thickness = thick; so.offset = 1.0
    if sub:
        m = o.modifiers.new("sub", "SUBSURF"); m.levels = sub
    return o


def _onto(bvh, p, d=Vector((0, 1, 0)), lift=0.0):
    """p moved onto the surface along d (from in front), lifted off it along the normal"""
    loc, nrm, _, _ = bvh.ray_cast(p - d * 0.5, d)
    if loc is None:
        return p, Vector((0, -1, 0))
    return loc + nrm * lift, nrm


def collar(shirt, low=False):
    """the collar, as the sheet draws it: a band standing round the back of his neck, open at the front, and two big
    spread points laid over his chest. Each point is the quad between its roll edge (from the band's front end, just
    above the V, round to the side of his neck) and its outer edge (from its tip on his chest up toward the shoulder);
    it stands off the shirt most at the roll. low: the game's collar (roy_game.py), a few hundred triangles of real
    geometry, so it keeps its points and its edge (baked into the body's shell it was a smudge), standing a little
    further off the shirt so the shell's remeshed chest never pokes through it"""
    from mathutils.bvhtree import BVHTree
    bvh = BVHTree.FromObject(shirt, bpy.context.evaluated_depsgraph_get())
    rows, cols, segs, sub, up = (5, 3, 15, 0, 0.0025) if low else (7, 4, 29, 1, 0.0)
    out = []

    def strip_on(name, edge_a, edge_b, lift_a, lift_b, thick):
        out_rows = []
        for i in range(rows):
            t = i / (rows - 1)
            a, b = edge_a(t), edge_b(t)
            row = []
            for j in range(cols):
                u = j / (cols - 1)
                p, n = _onto(bvh, a.lerp(b, u))
                row.append(p + n * (lift_a + (lift_b - lift_a) * u + up))
            out_rows.append(row)
        return _strip(name, out_rows, thick, sub)
    bez = lambda p0, p1, p2: (lambda t: p0 * (1 - t) ** 2 + p1 * 2 * t * (1 - t) + p2 * t * t)
    for s, sx in (("L", 1), ("R", -1)):
        P = lambda x, z: Vector((x * sx, 0, z))
        # (the turnaround: tips at x +-0.08, z 1.343; the leaves lie on his chest, the roll close round the neck)
        roll = bez(P(0.034, 1.39), P(0.072, 1.415), P(0.094, 1.446))   # band front -> side of the neck
        outer = bez(P(0.08, 1.342), P(0.13, 1.375), P(0.152, 1.428))   # tip -> up toward the shoulder
        out.append(strip_on(f"collar.point.{s}", roll, outer, 0.007, 0.003, 0.004) if sx > 0 else
                   strip_on(f"collar.point.{s}", outer, roll, 0.003, 0.007, 0.004))
    # the band, round the back of the neck from one point's top to the other's, hugging it (the neck: 0.10 to the
    # side and 0.12 behind at z 1.41, narrowing above), leaning in a little toward its top as a collar band does
    band_lo, band_hi = [], []
    for k in range(segs):
        a = math.radians(62 + 236 * k / (segs - 1))  # from his left side round the back to his right side (0 = front)
        x, y = 0.108 * math.sin(a), NECK_C.y - 0.098 * math.cos(a)
        band_lo.append(Vector((x, y, 1.41)))
        band_hi.append(Vector((x * 0.9, NECK_C.y + (y - NECK_C.y) * 0.9, 1.452)))
    out.append(_strip("collar.band", [band_lo, band_hi], 0.0045, sub))
    for o in out:
        apply_mods(o)
    obj_select(out, out[0]); bpy.ops.object.join()
    c = bpy.context.active_object; c.name = "RoyCollarLow" if low else "RoyCollar"
    bpy.ops.object.shade_smooth()
    return c


def shirt_details(shirt):
    """the placket, its buttons and the pocket (the collar is collar())"""
    from mathutils.bvhtree import BVHTree
    dg = bpy.context.evaluated_depsgraph_get()
    bvh = BVHTree.FromObject(shirt, dg)
    out = []
    # the placket: a strip down the front from the V into the belt, and its buttons (sheet rows 510-795)
    pl = []
    for z in np.linspace(V_NECK - 0.005, BELT[1] + 0.005, 30):
        pl.append([_onto(bvh, Vector((x, 0, z)), lift=0.002)[0] for x in (-0.022, 0.0, 0.022)])
    out.append(_strip("placket", pl, 0.002))
    for z in (1.297, 1.199, 1.093, 0.987, 0.881):
        p, n = _onto(bvh, Vector((0, 0, z)), lift=0.004)
        me = bpy.data.meshes.new("button")
        import bmesh
        bm = bmesh.new(); bmesh.ops.create_cone(bm, cap_ends=True, segments=16, radius1=0.0078, radius2=0.007, depth=0.0028)
        bm.to_mesh(me); bm.free()
        b = _link(bpy.data.objects.new("button", me)); b.location = p
        b.rotation_mode = "QUATERNION"; b.rotation_quaternion = n.to_track_quat("Z", "Y")
        out.append(b)
    # the pocket, on his left chest (sheet: x 0.085-0.202, z 1.085-1.21): a patch a little proud of the shirt
    rows = []
    for z in np.linspace(1.085, 1.21, 9):
        rows.append([_onto(bvh, Vector((x, 0, z)), lift=0.002)[0] for x in np.linspace(0.088, 0.198, 9)])
    out.append(_strip("pocket", rows, 0.0016))
    return out


def belt_loops(belt):
    """the jeans' belt loops, over the belt: denim tabs 15 mm wide, a little proud of it (the sheet: one either side of
    the fly, one over each hip, two behind and one at the centre back)"""
    from mathutils.bvhtree import BVHTree
    bvh = BVHTree.FromObject(belt, bpy.context.evaluated_depsgraph_get())
    out = []
    for k, a in enumerate((-0.62, 0.62, -1.45, 1.45, -2.35, 2.35, math.pi)):
        o_ = Vector((math.sin(a), -math.cos(a), 0))   # out of the waist there (0 = front)
        t_ = Vector((math.cos(a), math.sin(a), 0))    # along it
        rows = []
        for z in np.linspace(BELT[0] + 0.002, BELT[1] + 0.002, 5):
            rows.append([_onto(bvh, t_ * w + Vector((0, 0, z)), -o_, lift=0.0012)[0] for w in (-0.0075, 0.0, 0.0075)])
        out.append(_strip(f"loop.{k}", rows, 0.0022, 1))
    for o in out:
        apply_mods(o)
    obj_select(out, out[0]); bpy.ops.object.join()
    lp = bpy.context.active_object; lp.name = "RoyBeltLoops"
    bpy.ops.object.shade_smooth()
    return lp


def smoothstep(e0, e1, x):
    t = np.clip((x - e0) / (e1 - e0), 0.0, 1.0)
    return t * t * (3 - 2 * t)


def folds(shirt):
    """the cloth's folds, sculpted into the shirt (they bake into the game's normal map; the shading alone made it a
    smooth white balloon): where it goes into the belt it is pulled in, then gathers into soft vertical folds and
    puffs a little above it; long drape folds down his sides under the arms; a few soft rings bunching above the
    rolled sleeves"""
    me = shirt.data
    n = len(me.vertices)
    co = np.empty(n * 3); me.vertices.foreach_get("co", co); co = co.reshape(-1, 3)
    nr = np.empty(n * 3); me.vertices.foreach_get("normal", nr); nr = nr.reshape(-1, 3)
    x, y, z = co.T
    ax = np.abs(x)
    d = np.zeros(n)
    th = np.arctan2(x, -y)  # round the waist, 0 at the front
    torso = (ax < 0.29) & (z < 1.0)
    blouse = smoothstep(0.836, 0.852, z) * (1 - smoothstep(0.88, 0.96, z))
    d += torso * blouse * (0.0026 * np.cos(th * 13 + 0.8 * np.sin(th * 5)) + 0.0012)
    d -= torso * 0.0022 * np.exp(-((z - 0.84) / 0.006) ** 2)  # the tuck, just above the belt
    # the sides, under the arms: facing out, between the armpit and the waist
    side = (nr[:, 0] * np.sign(x) > 0.55) & (ax < 0.275)
    w = smoothstep(0.15, 0.22, ax) * smoothstep(0.98, 1.06, z) * (1 - smoothstep(1.2, 1.27, z))
    d += side * w * 0.0022 * np.cos((z + (ax - 0.2) * 1.2) * 2 * np.pi / 0.055)
    # the sleeves, above the roll
    for s, sx in (("L", 1), ("R", -1)):
        sh, el = V_(f"shoulder.{s}"), V_(f"elbow.{s}")
        a = np.array(sh); ab = np.array(el - sh); L2 = ab @ ab
        t = np.clip(((co - a) @ ab) / L2, 0, 1.2)
        r = np.linalg.norm(co - (a + t[:, None] * ab), axis=1)
        on = (r < 0.12) & (x * sx > 0.2)
        ring = smoothstep(0.45, 0.62, t) * (1 - smoothstep(0.95, 1.02, t))
        d += on * ring * 0.0024 * np.sin(t * 2 * np.pi * 4.5 + 0.6 * np.sin(np.arctan2(co[:, 2] - a[2], co[:, 1] - a[1]) * 2))
    co += nr * d[:, None]
    me.vertices.foreach_set("co", co.ravel())
    me.update()


def buckle(belt):
    """the belt's buckle: a brushed-steel frame and its prong, on the front (sheet: 65 mm wide, 30 mm high)"""
    from mathutils.bvhtree import BVHTree
    import bmesh
    bvh = BVHTree.FromObject(belt, bpy.context.evaluated_depsgraph_get())
    z = (BELT[0] + BELT[1]) / 2
    p, n = _onto(bvh, Vector((0.004, 0, z)), lift=0.004)
    me = bpy.data.meshes.new("buckle")
    bm = bmesh.new()
    # a rounded rectangular frame: an outer and an inner loop, filled between, then thickened
    def rr(w, h, r, segs=6):
        pts = []
        for cx, cy, a0 in ((w / 2 - r, h / 2 - r, 0), (-w / 2 + r, h / 2 - r, 90), (-w / 2 + r, -h / 2 + r, 180),
                           (w / 2 - r, -h / 2 + r, 270)):
            for i in range(segs + 1):
                a = math.radians(a0 + 90 * i / segs)
                pts.append((cx + r * math.cos(a), cy + r * math.sin(a)))
        return pts
    o_, i_ = rr(0.066, 0.04, 0.008), rr(0.05, 0.024, 0.004)
    vo = [bm.verts.new((x, y, 0)) for x, y in o_]
    vi = [bm.verts.new((x, y, 0)) for x, y in i_]
    m = len(vo)
    for k in range(m):
        bm.faces.new((vo[k], vo[(k + 1) % m], vi[(k + 1) % m], vi[k]))
    bm.to_mesh(me); bm.free()
    o = _link(bpy.data.objects.new("buckle", me))
    so = o.modifiers.new("solid", "SOLIDIFY"); so.thickness = 0.005; so.offset = 0
    bv = o.modifiers.new("bev", "BEVEL"); bv.width = 0.0012; bv.segments = 2
    o.matrix_world = Matrix.Translation(p) @ n.to_track_quat("Z", "Y").to_matrix().to_4x4() @ Matrix.Rotation(
        math.pi / 2, 4, "Z")
    return o


# ---------------------------------------------------------------- the watch: a silver digital, on his LEFT wrist
def watch():
    import bmesh
    wr, el = V_("wrist.L"), V_("elbow.L")
    ax = (wr - el).normalized()
    out_ = ax.cross(Vector((0, 1, 0))).normalized()  # the back of his left wrist faces out (A-pose, palm in)
    side = ax.cross(out_).normalized()
    c = lerp(el, wr, 0.9)
    rot = Matrix((side, ax, out_)).transposed()  # local X across the wrist, Y along the arm, Z out of the face
    parts = []

    def box(name, size, off, bev):
        me = bpy.data.meshes.new(name)
        bm = bmesh.new(); bmesh.ops.create_cube(bm, size=1.0)
        bmesh.ops.scale(bm, vec=size, verts=bm.verts); bm.to_mesh(me); bm.free()
        o = _link(bpy.data.objects.new(name, me))
        o.matrix_world = Matrix.Translation(c + rot @ Vector(off)) @ rot.to_4x4()
        bv = o.modifiers.new("bev", "BEVEL"); bv.width = bev; bv.segments = 3
        parts.append(o)
        return o
    r = 0.05  # the wrist's radius there
    case = box("watch.case", (0.04, 0.045, 0.011), (0, 0, r + 0.004), 0.0035)
    face = box("watch.face", (0.029, 0.019, 0.0018), (0, -0.0024, r + 0.0098), 0.0006)
    band = torus("watch.band", c, ax, r + 0.001, 0.0032, (1.0, 1.0, 1.0))
    band.scale = (1.0, 1.0, 2.7)  # wide along the arm
    parts.append(band)
    return case, face, band, parts


def build(quick=False):
    """the body's objects, by material: {'shirt', 'collar', 'shirt_det', 'buttons', 'skin', 'jeans', 'loops', 'belt',
    'buckle', 'shoes', 'midsoles', 'outsoles', 'watch', 'watch_face'}"""
    vox = 0.009 if quick else 0.006
    shirt = union("RoyShirt", shirt_forms() + cuff_forms(), vox, smooth=(16, 10))
    folds(shirt)
    skin = union("RoyBodySkin", skin_forms(), vox * 0.55, smooth=(6, 3))
    jeans = union("RoyJeans", jeans_forms(), vox, smooth=(12, 8))
    belt = union("RoyBelt", belt_forms(), vox * 0.6, smooth=(4, 2))
    up, mid, outs = shoe_forms()
    shoes = union("RoyShoes", up, vox * 0.7, smooth=(10, 6))
    midsoles = union("RoyMidsoles", mid, vox * 0.7, smooth=(4, 2))
    outsoles = union("RoyOutsoles", outs, vox * 0.7, smooth=(4, 2))
    col = collar(shirt)
    det = shirt_details(shirt)
    for d in det:
        apply_mods(d)
    buttons = [d for d in det if d.name.startswith("button")]
    cloth = [d for d in det if not d.name.startswith("button")]
    obj_select(cloth, cloth[0]); bpy.ops.object.join(); sdet = bpy.context.active_object; sdet.name = "RoyShirtDetail"
    bpy.ops.object.shade_smooth()
    obj_select(buttons, buttons[0]); bpy.ops.object.join(); btn = bpy.context.active_object; btn.name = "RoyButtons"
    bk = buckle(belt); apply_mods(bk); bk.name = "RoyBuckle"
    loops = belt_loops(belt)
    case, face, band, parts = watch()
    for p in parts:
        apply_mods(p)
    obj_select([case, band], case); bpy.ops.object.join(); steel = bpy.context.active_object; steel.name = "RoyWatch"
    bpy.ops.object.shade_smooth()
    return {"shirt": shirt, "collar": col, "shirt_det": sdet, "buttons": btn, "skin": skin, "jeans": jeans,
            "loops": loops, "belt": belt, "buckle": bk, "shoes": shoes, "midsoles": midsoles, "outsoles": outsoles,
            "watch": steel, "watch_face": face}
