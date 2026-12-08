# ROY's accessories: the glasses (thin-wire, navigator/aviator hybrid, double bridge) and the watch. Every dimension is
# measured off his portrait: docs/ROY_LIKENESS.md.
import math
import bpy
from mathutils import Vector
from sculpt import ellipsoid, chain, join, shade_smooth, link, Sculpt, box
import roy_head as RH
from common import apply_mods, log

WIRE = 0.00075  # the frame's wire radius: fine, as on his head sheet (2 mm across in the game's frame)
GLASSES_CLEAR = 0.0035  # the rims stand this far off the skin at the nearest point


def _curve(name, pts, radius, closed=False, res=4):
    """a round wire through points (a poly curve with a round bevel), as a mesh"""
    cu = bpy.data.curves.new(name, "CURVE")
    cu.dimensions = "3D"
    cu.bevel_depth = radius
    cu.bevel_resolution = res
    cu.use_fill_caps = True
    sp = cu.splines.new("POLY")
    sp.points.add(len(pts) - 1)
    for p, q in zip(sp.points, pts):
        p.co = (q[0], q[1], q[2], 1)
    sp.use_cyclic_u = closed
    o = link(bpy.data.objects.new(name, cu))
    bpy.context.view_layer.objects.active = o
    for ob in bpy.context.selected_objects:
        ob.select_set(False)
    o.select_set(True)
    bpy.ops.object.convert(target="MESH")
    return bpy.context.active_object


# his lens, off the head sheet's front view (its rim wire found by colour, row by row and column by column), in this
# frame: the top straight at z 1.6301 (game 1.595), the sides upright at x 0.0092 and 0.0716, and the bottom one broad
# U, a half superellipse down to z 1.584 at x 0.0404 (navigator); small rounded top corners
LENS_X0, LENS_X1, LENS_TOP, LENS_MID, LENS_BOT, LENS_R, LENS_P = 0.0092, 0.0716, 1.6301, 1.6088, 1.5840, 0.0071, 2.3


def lens_outline(s, n=18):
    """his lens (s = +1 his left, the viewer's right) in (x, z), counter-clockwise from the outer side's middle"""
    x0, x1, zt, zm, zb, r, p = LENS_X0, LENS_X1, LENS_TOP, LENS_MID, LENS_BOT, LENS_R, LENS_P
    pts = [(x1, zm)]
    for cx, cz, a0 in ((x1 - r, zt - r, 0.0), (x0 + r, zt - r, 90.0)):  # the top corners, the top edge between them
        pts += [(cx + r * math.cos(math.radians(a0 + 90.0 * i / n)), cz + r * math.sin(math.radians(a0 + 90.0 * i / n)))
                for i in range(n + 1)]
    pts.append((x0, zm))
    xc, a, b = (x0 + x1) / 2, (x1 - x0) / 2, zm - zb
    for i in range(1, 3 * n):  # the bottom: from the inner side round to the outer
        t = math.pi + math.pi * i / (3 * n)
        c, sn = math.cos(t), math.sin(t)
        pts.append((xc + a * math.copysign(abs(c) ** (2 / p), c), zm - b * abs(sn) ** (2 / p)))
    return [(s * x, z) for x, z in pts]


def build_glasses(skin):
    """returns (frame, lenses): the frame in gunmetal, the lenses clear"""
    # the lens plane: wrapped round the face and tilted in at the bottom, as close as it can sit with every rim point
    # (the nose aside: the pads rest on it) a few millimetres clear of the skin behind it
    wrap = lambda x, z: 1.55 * x * x + 0.16 * (1.631 - z)
    S = Sculpt(skin)
    gaps = []
    for side in (1, -1):
        for x, z in lens_outline(side, 10):
            if abs(x) < 0.017:
                continue
            p = S.front(x, z)
            if p is not None:  # the bottom rim may come closer: it rests just off the cheeks, as his do
                clear = GLASSES_CLEAR - 0.002 * min(1.0, max(0.0, (1.6 - z) / 0.015))
                gaps.append((p.y - wrap(x, z) - clear, x, z))
    S.free()
    Y0, bx, bz = min(gaps)
    log("glasses: nearest the skin at x", round(bx, 4), "z", round(bz, 4))
    face = lambda x, z: Y0 + wrap(x, z)
    log("glasses: lens plane y", round(Y0, 4), "eye front", round(RH.EYE_Y - RH.EYE_R, 4))
    parts, lenses = [], []
    for s in (1, -1):
        ol = lens_outline(s)
        rim = [(x, face(x, z), z) for x, z in ol]
        parts.append(_curve(f"rim{s}", rim, WIRE, closed=True))
        # the lens: the outline filled, a hair behind the wire's centre
        me = bpy.data.meshes.new(f"lens{s}")
        vs = [(x, face(x, z) + 0.0002, z) for x, z in ol]
        cx = sum(v[0] for v in vs) / len(vs); cz = sum(v[2] for v in vs) / len(vs)
        vs.append((cx, face(cx, cz) + 0.0002, cz))
        k = len(ol)
        me.from_pydata(vs, [], [(i, (i + 1) % k, k) for i in range(k)])
        lo = link(bpy.data.objects.new(f"lens{s}", me))
        sol = lo.modifiers.new("t", "SOLIDIFY"); sol.thickness = 0.0011; sol.offset = 0
        apply_mods(lo)
        lenses.append(lo)
        # the endpiece: out from the top of the rim's outer side to the hinge
        ez = 1.6225
        parts.append(_curve(f"end{s}", [(0.0712 * s, face(0.0712, ez), ez), (0.0775 * s, face(0.0775, ez) + 0.002, ez),
                                        (0.0828 * s, face(0.0828, ez) + 0.0052, ez)], WIRE * 1.05))
        hinge = box(f"hinge{s}", (0.0832 * s, face(0.0832, ez) + 0.0068, ez), (0.0016, 0.0032, 0.0021), bevel=0.0006)
        parts.append(hinge)
        # the temple arm: back along the side of the head, over the ear, down behind it
        S = Sculpt(skin)
        arm = [(0.0835 * s, face(0.0835, ez) + 0.0095, ez)]
        for y, z in ((-0.035, 1.6195), (-0.012, 1.6205), (0.008, 1.6205), (0.024, 1.6165)):  # resting on the ear's top
            p = S.side(s, y, z, lift=0.0022)
            if p is not None:
                arm.append((p.x, p.y, p.z))
        p = S.side(s, 0.04, 1.6, lift=0.0016)
        if p is not None:
            arm.append((p.x, p.y, p.z))
        S.free()
        parts.append(_curve(f"temple{s}", arm, WIRE * 1.15))
        # the nose pad: a small clear pad on a wire arm off the inner rim
        pad = ellipsoid(f"pad{s}", (0.0128 * s, face(0.012, 1.606) + 0.0085, 1.605), (0.0016, 0.0034, 0.0052), rot=(0.15, 0, 0.5 * s))
        lenses.append(pad)
        parts.append(_curve(f"padarm{s}", [(LENS_X0 * s, face(LENS_X0, 1.612), 1.612), (0.0118 * s, face(0.0118, 1.611) + 0.004, 1.6105),
                                           (0.0126 * s, face(0.0126, 1.607) + 0.0072, 1.606)], WIRE * 0.6))
    # the double bridge (the sheet's): a straight brow bar running into the lenses' tops at their height, and a low
    # arched bridge over the nose, z 1.6213 at the middle, 1.6189 where it meets the rims
    zb = LENS_TOP + 0.0006
    bar = [(x, face(abs(x), zb) - 0.0004, zb) for x in (-0.036, -0.026, -0.016, -0.008, 0.0, 0.008, 0.016, 0.026, 0.036)]
    parts.append(_curve("browbar", bar, WIRE * 0.95))
    xs = [LENS_X0 * k / 3 for k in range(-3, 4)]
    br = [(x, face(abs(x), 1.62) + 0.0012, 1.6189 + 0.0024 * (1 - (x / LENS_X0) ** 2)) for x in xs]
    parts.append(_curve("bridge", br, WIRE * 0.9))
    frame = join(parts, "RoyGlassesFrame")
    shade_smooth(frame)
    lens = join(lenses, "RoyLenses")  # flat-shaded: a thin plate that doesn't bend what's behind it
    return frame, lens
