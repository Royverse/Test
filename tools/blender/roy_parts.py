# ROY's accessories: the glasses (thin-wire, navigator/aviator hybrid, double bridge) and the watch. Every dimension is
# measured off his portrait: docs/ROY_LIKENESS.md.
import math
import bpy
from mathutils import Vector
from sculpt import ellipsoid, chain, join, shade_smooth, link, Sculpt, box
import roy_head as RH
from common import apply_mods, log

WIRE = 0.00105  # the frame's wire radius (about 2 mm thick)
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


def lens_outline(s, n=18):
    """his lens (s = +1 his left, the viewer's right) in (x, z): a soft squircle, the outer bottom corner drawn down
    like a teardrop, the inner bottom corner rounded off by the nose"""
    x0, x1, z0, z1 = 0.011, 0.0745, 1.583, 1.631
    corners = [  # centre x, centre z, radius, start angle, end angle (counter-clockwise, his-left lens, from the top)
        (x1 - 0.0085, z1 - 0.0085, 0.0085, 0.0, 90.0),  # top outer
        (x0 + 0.007, z1 - 0.007, 0.007, 90.0, 180.0),  # top inner
        (x0 + 0.015, z0 + 0.015, 0.015, 180.0, 270.0),  # bottom inner, rounded off by the nose
        (x1 - 0.017, z0 + 0.0165, 0.0168, 270.0, 360.0),  # bottom outer: the teardrop
    ]
    pts = []
    for cx, cz, r, a0, a1 in corners:
        for i in range(n + 1):
            a = math.radians(a0 + (a1 - a0) * i / n)
            pts.append((cx + r * math.cos(a), cz + r * math.sin(a)))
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
        # the endpiece: out from the rim's outer edge, 12 mm below its top, to the hinge
        ez = 1.619
        parts.append(_curve(f"end{s}", [(0.0735 * s, face(0.0735, ez), ez), (0.079 * s, face(0.079, ez) + 0.002, ez),
                                        (0.0818 * s, face(0.0818, ez) + 0.0052, ez)], WIRE * 1.05))
        hinge = box(f"hinge{s}", (0.0822 * s, face(0.0822, ez) + 0.0068, ez), (0.0016, 0.0032, 0.0021), bevel=0.0006)
        parts.append(hinge)
        # the temple arm: back along the side of the head, over the ear, down behind it
        S = Sculpt(skin)
        arm = [(0.0825 * s, face(0.0825, ez) + 0.0095, ez)]
        for y, z in ((-0.035, 1.6185), (-0.012, 1.6175), (0.008, 1.6175), (0.024, 1.614)):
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
        parts.append(_curve(f"padarm{s}", [(0.0112 * s, face(0.0112, 1.612), 1.612), (0.0118 * s, face(0.0118, 1.611) + 0.004, 1.6105),
                                           (0.0126 * s, face(0.0126, 1.607) + 0.0072, 1.606)], WIRE * 0.6))
    # the double bridge: a straight brow bar across the top, a gently arched bridge over the nose
    bar = [(-0.044, face(0.044, 1.631), 1.631), (-0.039, face(0.039, 1.6335) - 0.0004, 1.6335)]
    bar += [(x, face(x, 1.6335) - 0.0004, 1.6335) for x in (-0.02, 0.0, 0.02)]
    bar += [(0.039, face(0.039, 1.6335) - 0.0004, 1.6335), (0.044, face(0.044, 1.631), 1.631)]
    parts.append(_curve("browbar", bar, WIRE * 0.95))
    br = [(x, face(x, 1.62) + 0.0012, 1.6215 + 0.0026 * (1 - (x / 0.0112) ** 2)) for x in (-0.0112, -0.0075, -0.0035, 0.0, 0.0035, 0.0075, 0.0112)]
    parts.append(_curve("bridge", br, WIRE * 0.9))
    frame = join(parts, "RoyGlassesFrame")
    shade_smooth(frame)
    lens = join(lenses, "RoyLenses")  # flat-shaded: a thin plate that doesn't bend what's behind it
    return frame, lens
