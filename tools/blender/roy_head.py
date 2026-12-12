# ROY's head. docs/ROY_LIKENESS.md has the breakdown and every measurement used here; the portrait's pixels convert to
# metres through PZ (390 px chin-to-hair-top = 0.25 m).
#
#   1. the skin: Blender Studio's stylised base head (CC0), warped onto his measurements: roy_base.py;
#   2. colour attributes painted onto it (the lips from his measured outline, the fade's stubble), which the skin
#      material reads and the bakes carry into the game's textures;
#   3. the hair: a dome over the skull (its outline measured off the portrait), cut to the lineup and the fade, covered
#      in tight coils;
#   4. the brows, the lash line along each upper lid's real margin, the eyeballs where the base's were.
# Blender axes: Z up, he faces -Y, +X is his left (the viewer's right in the portrait).
import math
import os
import bmesh
import bpy
import numpy as np
from mathutils import Vector, Euler, noise
from sculpt import ellipsoid, chain, join, remesh, boolean, Sculpt, shade_smooth, link
from common import log, obj_select

PX = 0.25 / 390  # metres per portrait pixel
PZ = lambda y: 1.49 + (465 - y) * PX  # portrait row -> z
CHIN, TOP = 1.49, 1.74
BROW_Z = PZ(235)
EYE_X, EYE_Z, EYE_R = 0.0395, PZ(276), 0.0205  # the eyeballs: all four set from the head in build_skin
EYE_Y = -0.06
OPEN_X = 0.0395  # the eye openings' (and his irises') centres, front-on
NOSE_TIP_Z, NOSE_BASE_Z = 1.584, PZ(344)  # the tip, turned up (roy_base.NOSE_LIFT)
MOUTH_Z, MOUTH_W = PZ(375.5), 0.0405
LIP_CORNER_RISE = 0.0029  # the corners sit at z 1.5505, a little above the lip line's centre
NOSE_TIP_Y = -0.112  # set from the head in build_skin
LIP_TOP_Z, LIP_BOT_Z = PZ(363), PZ(400)
DIMPLE_X = 0.066
HEAD_C = Vector((0, 0.006, 1.6))

STATE = {}


def build_skin(quick=False):
    """the head in skin: Blender Studio's stylised base head warped onto his measurements (roy_base.py)"""
    global EYE_X, EYE_Y, EYE_Z, EYE_R, NOSE_TIP_Y
    import roy_base
    head, ec, r = roy_base.build(log=log)
    head.name = "RoySkinHigh"
    EYE_X, EYE_Y, EYE_Z, EYE_R = abs(ec[0].x), ec[0].y, ec[0].z, r
    shade_smooth(head)
    S = Sculpt(head)
    NOSE_TIP_Y = S.front(0, NOSE_TIP_Z).y
    cp = S.front(CORNER_X, HAIRLINE(CORNER_X))  # the lineup's corner, as a bearing round the head
    STATE["phi_corner"] = _phi(cp)
    V = np.empty(len(head.data.vertices) * 3); head.data.vertices.foreach_get("co", V); V = V.reshape(-1, 3)
    ears = V[(np.abs(V[:, 0]) > 0.088) & (np.abs(V[:, 2] - 1.585) < 0.03)]
    ear_front = ears[np.argmin(ears[:, 1])]
    STATE["phi_sideburn"] = _phi(Vector((ear_front[0], ear_front[1] - 0.006, 1.618)))  # just in front of the ear
    # the temple edge as bearings round the head, height by height
    side = lambda y, z: S.side(1, y, z)
    STATE["temple"] = (np.array([z for z, _ in TEMPLE]), np.array([_phi(side(y, z)) for z, y in TEMPLE]))
    # the fade's lines as bearings round the head (side-on positions onto the skin), then on round to the back
    fp = [_phi(side(y, (zz[0] + zz[-1]) / 2)) for y, zz in FADE_SIDE]
    STATE["fade"] = (np.array(fp + [math.pi]), np.array([zz for _, zz in FADE_SIDE] + [FADE_BACK]))
    back = S.hit((0, 1.0, 1.64), (0, -1, 0))[0]  # the back of the skull, for the hair's dome
    STATE["skull_back"] = back.y if back is not None else 0.1
    S.free()
    paint_skin(head)
    log("lineup bearings: corner", round(STATE["phi_corner"], 3), "temple", np.round(STATE["temple"][1], 3),
        "sideburn", round(STATE["phi_sideburn"], 3), "fade", np.round(STATE["fade"][0], 3))
    log("skin", len(head.data.polygons), "eyes", tuple(round(v, 4) for v in ec[0]), "r", round(r, 4),
        "nose tip y", round(NOSE_TIP_Y, 4), "skull back", round(STATE["skull_back"], 4))
    return head


# ---------------------------------------------------------------- the cut: lineup, fade, coils
# His cut, read off the portrait pixel by pixel and checked against his photos: a top of tight coils (the twists a curl
# sponge makes, standing up off the scalp as small pointed spikes, fuzzy at the tips); a crisp lineup straight across
# the forehead, curving down a little to sharp temple corners at x +-0.0625, then a clean edge down the temple to the
# sideburn; and a skin fade round the sides and back, long and even: the coils stop at z ~1.668, the stubble thins from
# there (half by about 1.646) to bare skin at 1.612 just above the ears, a little lower behind. The fade is painted on the skin (stubble); the coils
# are real geometry, rooted in the full hair.
# Measured off his head sheet (front view and left view, 0.4 mm a pixel, in this frame through roy_body.HEAD_M): the
# lineup is nearly level across the forehead (1.6907 at the middle), rounding down to crisp corners at x +-0.065
# (z 1.6773). Side-on (the left view, where a stubbled pixel shows the stipple's fine texture and clean skin doesn't),
# the temple edge drops from the corner almost straight down, bowing a touch forward at about 1.65, then from 1.648
# runs back and down as the sideburn's front edge to its foot at 1.602, just in front of the ear.
HAIRLINE = lambda x: 1.6907 - 0.0117 * (np.abs(x) / 0.0624) ** 3.3
CORNER_X = 0.065
# the temple edge and the sideburn's front edge, side-on: (z, y) on the side of the head
TEMPLE = [(1.6017, -0.0252), (1.6053, -0.028), (1.6088, -0.0309), (1.6123, -0.033), (1.6159, -0.0365), (1.623, -0.0394),
          (1.6301, -0.0408), (1.6336, -0.0436), (1.6372, -0.0457), (1.6407, -0.0493), (1.6443, -0.0535),
          (1.6478, -0.0571), (1.6514, -0.0599), (1.6584, -0.0592), (1.6655, -0.0564), (1.6726, -0.0543),
          (1.6773, -0.0546)]
# the fade, side-on, column by column (y on the side of the head): the heights where the hair is full, three
# quarters, half, a quarter and gone, off the sheet's left view (the stubble's darkness against the skin beside it).
# It runs long: from full under the coils at ~1.68 down to the top of the ear, thinning slowly toward the end; in
# front of the ear the sideburn's light stubble reaches 1.60; behind the ear it drops lower, to the nape at the back.
FADE_LEVELS = np.array([1.0, 0.75, 0.5, 0.25, 0.0])
FADE_SIDE = [(-0.0422, (1.6833, 1.6755, 1.6627, 1.6521, 1.6322)), (-0.028, (1.6797, 1.6712, 1.6627, 1.645, 1.6017)),
             (-0.0138, (1.6797, 1.6641, 1.6549, 1.6358, 1.6088)), (0.0074, (1.6726, 1.6606, 1.6421, 1.6209, 1.5982)),
             (0.0216, (1.6655, 1.6506, 1.628, 1.6088, 1.5875)), (0.0358, (1.662, 1.6421, 1.623, 1.6017, 1.5783))]
FADE_BACK = (1.6584, 1.6336, 1.6138, 1.5946, 1.5662)  # straight behind: the silhouette's dark edge


def _pchip(x, xk, yk):
    """a monotone cubic through each row's knots (xk: n x k, rising; yk: k), flat beyond the ends: the fade's density
    between its levels, smooth, with no kink at a level and no overshoot"""
    n, kk = xk.shape
    h = np.maximum(np.diff(xk, axis=1), 1e-6); d = np.diff(yk)[None, :] / h
    m = np.zeros((n, kk))
    w1, w2 = 2 * h[:, 1:] + h[:, :-1], h[:, 1:] + 2 * h[:, :-1]
    ok = d[:, :-1] * d[:, 1:] > 0
    m[:, 1:-1] = np.where(ok, (w1 + w2) / np.where(ok, w1 / np.where(ok, d[:, :-1], 1) + w2 / np.where(ok, d[:, 1:], 1), 1), 0)
    x = np.clip(x, xk[:, 0], xk[:, -1])
    k = np.clip((x[:, None] >= xk[:, 1:]).sum(1), 0, kk - 2)
    r = np.arange(n)
    t = (x - xk[r, k]) / h[r, k]
    t2, t3 = t * t, t * t * t
    return ((2 * t3 - 3 * t2 + 1) * yk[k] + (t3 - 2 * t2 + t) * h[r, k] * m[r, k] + (-2 * t3 + 3 * t2) * yk[k + 1]
            + (t3 - t2) * h[r, k] * m[r, k + 1])


def _phi(p):
    d = p - HEAD_C
    return abs(math.atan2(d.x, -d.y))


def bearing(P):
    """round the head from the front: 0 straight ahead, pi/2 at the sides, pi behind"""
    return np.abs(np.arctan2(P[:, 0], -(P[:, 1] - HEAD_C.y)))


def lineup_sd(P, phi):
    """how far inside the lineup each point is (m; + where hair may grow, - on clean skin): across the front (inside
    the corners) the hairline; from each corner the temple edge (measured: TEMPLE) down to the sideburn's foot; below
    and behind it, and on the sides and back, only the fade decides. A distance, not a mask, so the skin shader can
    cut it crisp between the vertices (a straight edge across each triangle, not a vertex-coloured staircase)"""
    z = P[:, 2]
    front = z - HAIRLINE(np.minimum(np.abs(P[:, 0]), CORNER_X))
    tz, tp = STATE["temple"]
    r = np.hypot(P[:, 0], P[:, 1] - HEAD_C.y)
    behind = (phi - np.interp(z, tz, tp)) * r
    side = np.maximum.reduce([z - tz[-1], behind, tz[0] - z])
    return np.where(phi <= STATE["phi_corner"], front, side)


def lineup(P, phi):
    """1 where the lineup lets hair grow, 0 on clean skin, with a crisp edge (0.8 mm)"""
    return np.clip(lineup_sd(P, phi) / 0.0008 + 0.5, 0, 1)


def fade_span(phi):
    """the fade's foot and top round the head (measured: FADE_SIDE, FADE_BACK), smoothly between"""
    fp, lv = STATE["fade"]
    return np.interp(phi, fp, lv[:, -1]), np.interp(phi, fp, lv[:, 0])


def fade(P):
    """the fade alone, 0 bare skin .. 1 full hair: its measured levels round the head, interpolated by bearing, then
    smoothly in height; full across the front, where the lineup meets full hair"""
    phi = bearing(P)
    fp, lv = STATE["fade"]
    zk = np.stack([np.interp(phi, fp, lv[:, k]) for k in range(lv.shape[1])], 1)[:, ::-1]  # rising: gone .. full
    f = _pchip(P[:, 2], zk, FADE_LEVELS[::-1])
    # full across the front from just under the hairline up (the lineup cuts it), and the fade's own value below, so
    # the field runs on smoothly round the corner (no seam where the bearing crosses it)
    near = np.clip((P[:, 2] - HAIRLINE(np.minimum(np.abs(P[:, 0]), CORNER_X)) + 0.006) / 0.003, 0, 1)
    return np.where(phi <= STATE["phi_corner"], np.maximum(f, near), f) * (P[:, 1] < 0.2)


def coverage(P):
    """0 bare skin .. 1 full hair, per point on the skin: the lineup's crisp edge times the fade"""
    return lineup(P, bearing(P)) * fade(P)


def fade_top(P, width=0.010):
    """0 at the fade's top (where the hair stops being full: 0.9) rising to 1 a width above it; 1 across the front
    (the lineup meets the hair at full length): how far the coils and the bulk under them have grown back"""
    phi = bearing(P)
    fp, lv = STATE["fade"]
    z1, z75 = np.interp(phi, fp, lv[:, 0]), np.interp(phi, fp, lv[:, 1])
    t = np.clip((P[:, 2] - (z75 + 0.6 * (z1 - z75))) / width, 0, 1)
    return np.where(phi <= STATE["phi_corner"], 1.0, t * t * (3 - 2 * t))


def _smooth(e0, e1, x):
    t = min(1.0, max(0.0, (x - e0) / (e1 - e0)))
    return t * t * (3 - 2 * t)


def mouth_line(skin):
    """the lips' meeting line as the mesh has it: in each column, the deepest point a ray from the front reaches near
    the line found in the column before (tracked out from the centre, so the creases beside the corners can't catch it)"""
    from mathutils.bvhtree import BVHTree
    bvh = BVHTree.FromObject(skin, bpy.context.evaluated_depsgraph_get())
    def deepest(x, z0, half):
        best = None
        for z in np.arange(z0 - half, z0 + half + 1e-9, 0.0001):
            h = bvh.ray_cast(Vector((x, -1.0, z)), Vector((0, 1, 0)))[0]
            if h is not None and (best is None or h.y > best[0]):
                best = (h.y, z)
        return best[1] if best else z0
    z_mid = deepest(0.0, MOUTH_Z, 0.006)
    xs = np.arange(0.0, 0.0331, 0.001)
    right, left, zr, zl = [], [], z_mid, z_mid
    for x in xs:
        zr = deepest(x, zr, 0.0012); zl = deepest(-x, zl, 0.0012)
        right.append(zr); left.append(zl)
    zm = np.array(left[::-1][:-1] + right)
    xs = np.concatenate([-xs[::-1][:-1], xs])
    zm = np.convolve(np.pad(zm, 3, mode="edge"), np.ones(7) / 7, mode="valid")
    return xs, zm


def lip_masks(P, Nn, line):
    """(upper, lower) lip weights per vertex: his outline measured off the portrait (a wide soft Cupid's bow, the lower
    lip twice as tall as the upper), hung on the lips' meeting line as the mesh has it, projected from the front"""
    xs, zl = line
    x, z = P[:, 0], P[:, 2]
    ax = np.abs(x)
    t = np.clip(ax / MOUTH_W, 0, 1)
    edge = xs[-1]
    zm = np.interp(x, xs, zl) + (MOUTH_Z + LIP_CORNER_RISE - zl[-1]) * np.clip((ax - edge) / (MOUTH_W - edge), 0, 1) ** 2
    bow = 0.0011 * (np.exp(-((ax - 0.0085) / 0.0055) ** 2) - 0.7 * np.exp(-(x / 0.003) ** 2))
    hu = (LIP_TOP_Z - MOUTH_Z) * np.clip(1 - t ** 2.2, 0, 1) ** 0.8 + bow * (1 - t)
    hl = (MOUTH_Z - LIP_BOT_Z) * np.clip(1 - t ** 2, 0, 1) ** 0.7
    def sm(d, e):
        k = np.clip(d / (2 * e) + 0.5, 0, 1)
        return k * k * (3 - 2 * k)
    front = (P[:, 1] < -0.05) & (Nn[:, 1] < -0.15) & (ax < MOUTH_W + 0.002)
    fade = 1 - np.clip((ax - (MOUTH_W - 0.004)) / 0.004, 0, 1) ** 2  # soft at the corners
    # crisp where the lips meet, soft at their outer borders (they melt into the skin, as his do)
    u = sm(z - zm, 0.0004) * sm(zm + hu - z, 0.0011) * front * fade
    l = sm(zm - z, 0.0004) * sm(z - (zm - hl), 0.0013) * front * fade
    return u, l


def paint_skin(o):
    """colour attributes the skin material reads: R upper lip, G lower lip, B the fade's stubble, A the brows"""
    me = o.data
    n = len(me.vertices)
    P = np.empty(n * 3); me.vertices.foreach_get("co", P); P = P.reshape(-1, 3)
    Nn = np.empty(n * 3); me.vertex_normals.foreach_get("vector", Nn); Nn = Nn.reshape(-1, 3)
    line = mouth_line(o)
    log("mouth line z", round(float(line[1][len(line[1]) // 2]), 4), "at x 0;", round(float(line[1][-1]), 4), "at", round(float(line[0][-1]), 3))
    u, l = lip_masks(P, Nn, line)
    b = coverage(P)
    if os.environ.get("ROY_FADE_LOG"):
        for z in (1.64, 1.62, 1.60, 1.58, 1.56):
            m = (np.abs(P[:, 2] - z) < 0.002) & (np.abs(P[:, 0]) < 0.01) & (P[:, 1] > 0.03)
            if m.any():
                i = np.where(m)[0][np.argmax(P[m, 1])]
                log(f"back z {z}: y {P[i, 1]:.4f} phi {bearing(P[i:i+1])[0]:.3f} span {fade_span(bearing(P[i:i+1]))} cov {b[i]:.2f} lineup {lineup(P[i:i+1], bearing(P[i:i+1]))[0]:.2f}")
    br = brow_mask(P, Nn)
    attr = me.color_attributes.new("detail", "FLOAT_COLOR", "POINT")  # R upper lip, G lower lip, B fade, A brows
    attr.data.foreach_set("color", np.stack([u, l, b, br], axis=1).ravel())
    sd = lineup_sd(P, bearing(P))
    attr = me.color_attributes.new("cut", "FLOAT_COLOR", "POINT")  # R the lineup's distance (cm, +-1), G the fade
    attr.data.foreach_set("color", np.stack([np.clip(sd * 100, -1, 1), fade(P), np.zeros(n), np.ones(n)], 1).ravel())
    li, cr, un = eye_masks(o, P, Nn)
    log("eye masks: liner", int((li > 0.5).sum()), "crease", int((cr > 0.5).sum()), "under", int((un > 0.5).sum()), "verts")
    attr = me.color_attributes.new("eyes", "FLOAT_COLOR", "POINT")  # R lash line, G lid crease, B under the lower lid
    attr.data.foreach_set("color", np.stack([li, cr, un, np.ones(n)], axis=1).ravel())


def dome(P):
    """the hair's outer surface (<1 inside), off his head sheet: side-on its top at z 1.740 a little forward of the
    middle (y -0.012), 0.099 forward and 0.096 back of y -0.009 at its widest (z 1.66 and below); front-on 0.0852 to
    the side (+-0.0723 at 1.7065, +-0.081 at 1.688): a round, even top, cropped close at the sides"""
    c = np.array([0.0, -0.009, 1.66])
    d = P - c
    b = np.where(d[:, 1] < 0, 0.0993, 0.0963)
    hor = (np.abs(d[:, 0] / 0.0852) ** 2.3 + np.abs(d[:, 1] / b) ** 2.3) ** (2.2 / 2.3)
    return hor + (np.maximum(d[:, 2], 0.0) / 0.08) ** 2.2


def reach(P, D, far=0.06):
    """how far each point can go along its direction before it leaves the dome"""
    lo, hi = np.zeros(len(P)), np.full(len(P), far)
    for _ in range(24):
        mid = (lo + hi) / 2
        inside = dome(P + D * mid[:, None]) < 1.0
        lo, hi = np.where(inside, mid, lo), np.where(inside, hi, mid)
    return lo


def _unit(v):
    return v / np.maximum(np.linalg.norm(v, axis=-1, keepdims=True), 1e-9)


def coil_roots(skin, spacing, rng):
    """points on the scalp where the coils grow, evenly spread (no two closer than spacing), with the skin's normal
    there, wherever the hair is at least half full"""
    me = skin.data
    me.calc_loop_triangles()
    tri = np.empty(len(me.loop_triangles) * 3, np.int32); me.loop_triangles.foreach_get("vertices", tri)
    tri = tri.reshape(-1, 3)
    V = np.empty(len(me.vertices) * 3); me.vertices.foreach_get("co", V); V = V.reshape(-1, 3)
    Nv = np.empty(len(me.vertices) * 3); me.vertex_normals.foreach_get("vector", Nv); Nv = Nv.reshape(-1, 3)
    A, B, C = V[tri[:, 0]], V[tri[:, 1]], V[tri[:, 2]]
    w = 0.5 * np.linalg.norm(np.cross(B - A, C - A), axis=1) * (coverage((A + B + C) / 3) > 0.88)
    n = int(w.sum() / (0.866 * spacing ** 2) * 10)
    t = rng.choice(len(tri), n, p=w / w.sum())
    r1, r2 = np.sqrt(rng.random(n)), rng.random(n)
    bc = np.stack([1 - r1, r1 * (1 - r2), r1 * r2], 1)
    P = np.einsum("ij,ijk->ik", bc, V[tri[t]])
    N = _unit(np.einsum("ij,ijk->ik", bc, Nv[tri[t]]))
    grid, keep = {}, []
    keys = np.floor(P / spacing).astype(np.int64)
    s2 = spacing * spacing
    for i in range(n):
        kx, ky, kz = keys[i]
        p = P[i]
        ok = True
        for dx in (-1, 0, 1):
            for dy in (-1, 0, 1):
                for dz in (-1, 0, 1):
                    for j in grid.get((kx + dx, ky + dy, kz + dz), ()):
                        q = P[j]
                        if (p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2 + (p[2] - q[2]) ** 2 < s2:
                            ok = False
                            break
                    if not ok:
                        break
                if not ok:
                    break
        if ok:
            keep.append(i)
            grid.setdefault((kx, ky, kz), []).append(i)
    keep = np.array(keep)
    return P[keep], N[keep]


def clump_centres(P, spacing, rng):
    """indices of roots spread at least spacing apart: the clumps' centres"""
    order = rng.permutation(len(P))
    keep = []
    for i in order:
        if not keep or np.min(np.sum((P[keep] - P[i]) ** 2, 1)) >= spacing * spacing:
            keep.append(i)
    return np.array(keep)


def mesh_from(name, V, quads, tris):
    me = bpy.data.meshes.new(name)
    me.vertices.add(len(V)); me.vertices.foreach_set("co", V.astype(np.float32).ravel())
    loops = np.concatenate([quads.ravel(), tris.ravel()]).astype(np.int32)
    me.loops.add(len(loops)); me.loops.foreach_set("vertex_index", loops)
    me.polygons.add(len(quads) + len(tris))
    me.polygons.foreach_set("loop_start", np.concatenate([np.arange(len(quads)) * 4,
                                                          len(quads) * 4 + np.arange(len(tris)) * 3]).astype(np.int32))
    me.update(calc_edges=True)
    me.validate()
    return link(bpy.data.objects.new(name, me))


def build_cap(skin):
    """the bulk under the coils: the scalp where the hair is full, lifted most of the way to the dome (so his top reads
    as one dense black mass, no scalp between the coils), rounding down onto the skin at its edges: the lineup, and
    the top of the fade"""
    me = skin.data.copy()
    for a in [a.name for a in me.color_attributes]:
        me.color_attributes.remove(me.color_attributes[a])
    me.materials.clear()
    cap = link(bpy.data.objects.new("RoyHairCap", me))
    V = np.empty(len(me.vertices) * 3); me.vertices.foreach_get("co", V); V = V.reshape(-1, 3)
    bm = bmesh.new(); bm.from_mesh(me)
    cov = coverage(V)
    bmesh.ops.delete(bm, geom=[v for v in bm.verts if cov[v.index] < 0.95], context="VERTS")  # where the stubble is already black
    bm.verts.ensure_lookup_table(); bm.normal_update()
    P = np.array([v.co[:] for v in bm.verts]); N = np.array([v.normal[:] for v in bm.verts])
    E = np.array([(e.verts[0].index, e.verts[1].index) for e in bm.edges])
    edge = np.array([v.is_boundary for v in bm.verts])
    # its edge follows the vertices it was cut along, a staircase: run it smooth along itself, kept on the scalp
    from mathutils.bvhtree import BVHTree
    bvh = BVHTree.FromObject(skin, bpy.context.evaluated_depsgraph_get())
    BE = np.array([(e.verts[0].index, e.verts[1].index) for e in bm.edges if e.is_boundary])
    nb = np.bincount(BE.ravel(), minlength=len(P))
    for _ in range(14):
        acc = np.zeros_like(P)
        np.add.at(acc, BE[:, 0], P[BE[:, 1]]); np.add.at(acc, BE[:, 1], P[BE[:, 0]])
        m = edge & (nb > 0)
        P[m] = 0.5 * P[m] + 0.5 * acc[m] / nb[m, None]
        for i in np.where(m)[0]:
            hit = bvh.find_nearest(P[i])
            if hit[0] is not None:
                P[i] = hit[0][:]
    w = np.where(edge, 0.0, 1.0)
    deg = np.bincount(E.ravel(), minlength=len(P))
    for _ in range(5):  # how far in from the edge, in rings
        avg = (np.bincount(E[:, 0], weights=w[E[:, 1]], minlength=len(P)) +
               np.bincount(E[:, 1], weights=w[E[:, 0]], minlength=len(P))) / np.maximum(deg, 1)
        w = np.where(edge, 0.0, 0.5 * w + 0.5 * avg)
    t = np.clip(w / 0.85, 0, 1); t = t * t * (3 - 2 * t)
    # the lineup cut straight: across the front the cap's edge sits exactly on the measured hairline
    ph = bearing(P)
    front = edge & (ph <= STATE["phi_corner"])
    P[front, 2] = HAIRLINE(np.minimum(np.abs(P[front, 0]), CORNER_X))
    P = P + N * (0.62 * reach(P, N) * t * (0.2 + 0.8 * fade_top(P, 0.012)) + 0.0003)[:, None]  # tapering into the fade
    for v, p in zip(bm.verts, P):
        v.co = p
    bm.to_mesh(me); bm.free()
    return cap


def build_hair(skin, quick=False):
    """his top: tight twisted coils standing off the scalp, their tips reaching the measured outline (so it reads as a
    mass of small pointed spikes, not a helmet); at the top of the fade they shrink to little nubs, then the painted
    stubble takes over. Each coil is a tapered rope of three twisted strands, slightly bent, its root sunk into the skin"""
    rng = np.random.default_rng(7)
    spacing = 0.0036 if quick else 0.0027
    P, N = coil_roots(skin, spacing, rng)
    n = len(P)
    cov = coverage(P)
    k = np.minimum(np.clip((cov - 0.9) / 0.1 + 0.5, 0, 1), fade_top(P, 0.009))  # 0 at the fade's top .. 1 a centimetre up
    # the coils gather in clumps about 7 mm across (what the sponge does): each leans toward its clump's centre and the
    # ones at the middle stand tallest, so the top is a mass of soft rounded tufts with dark creases between them
    cl = clump_centres(P, 0.0072, rng)
    dv = P[:, None, :] - P[cl][None, :, :]
    near = np.argmin(np.sum(dv * dv, 2), 1)
    off = P - P[cl][near]
    off -= N * np.sum(off * N, 1, keepdims=True)
    rr = np.linalg.norm(off, axis=1) / 0.0045
    jit = rng.normal(0, 1, (n, 3))
    jit -= N * np.sum(jit * N, 1, keepdims=True)
    D = _unit(N - 0.12 * off / 0.0045 + 0.05 * jit + np.array([0.0, 0.03, 0.0]))
    D = _unit(D + np.array([0.0, 0.0, 0.25]) * (1 - k)[:, None])  # at the fade's top they lean up the head: no overhang
    L = reach(P, D) * rng.uniform(0.96, 1.02, n) * (1.0 - 0.08 * np.clip(rr, 0, 1.4) ** 2)
    L = np.maximum(L, 0.0012 + 0.0014 * k) * (0.4 + 0.6 * k)  # the sides cropped close: little more than the dome
    r0 = rng.uniform(0.0025, 0.0031, n) * (0.45 + 0.55 * k)  # at the fade's top they shrink to a fine texture
    r0 = np.minimum(r0, 0.5 * L + 0.0005)
    keep = (L > 0.001) & (cov > 0.9)
    P, N, D, L, r0, k = P[keep], N[keep], D[keep], L[keep], r0[keep], k[keep]
    n = len(P)
    K = 9 if quick else 12
    S = np.array([0.0, 0.2, 0.4, 0.58, 0.74, 0.87, 0.95]) if not quick else np.array([0.0, 0.35, 0.65, 0.88])
    M = len(S)
    a = rng.normal(0, 1, (n, 3)); T1 = _unit(np.cross(D, a)); T2 = np.cross(D, T1)
    bend = T1 * rng.normal(0, 0.2, (n, 1)) + T2 * rng.normal(0, 0.2, (n, 1))
    twist = 2 * np.pi * L / rng.uniform(0.004, 0.0055, n)
    phase = rng.uniform(0, 2 * np.pi, n)
    th0 = 2 * np.pi * np.arange(K) / K
    lobe = 1 + 0.26 * np.cos(3 * th0)  # three strands
    root = P - D * 0.0008
    C = root[:, None, :] + D[:, None, :] * (L[:, None, None] * S[None, :, None]) + \
        bend[:, None, :] * (L[:, None, None] * S[None, :, None] ** 2)
    R = r0[:, None] * (1 - S[None, :] ** 4) ** 0.5 * (1 - 0.1 * S[None, :])  # a round, blunt top: no spikes
    th = th0[None, None, :] + twist[:, None, None] * S[None, :, None] + phase[:, None, None]
    rad = R[:, :, None] * lobe[None, None, :]
    ring = C[:, :, None, :] + rad[..., None] * (np.cos(th)[..., None] * T1[:, None, None, :] + np.sin(th)[..., None] * T2[:, None, None, :])
    tip = root + D * L[:, None] + bend * L[:, None]
    # the lineup cuts clean: across the front nothing of a coil hangs below the hairline (cut flat, as the clippers
    # leave it); at the temples a coil's side over the clean skin is pulled in to its axis
    ring = ring.reshape(-1, 3)
    axis = np.broadcast_to(C[:, :, None, :], (n, M, K, 3)).reshape(-1, 3)
    for X in (ring, tip):
        ph = bearing(X)
        hl = HAIRLINE(np.minimum(np.abs(X[:, 0]), CORNER_X))
        cut = (ph <= STATE["phi_corner"]) & (X[:, 2] < hl + 0.0003)
        X[cut, 2] = hl[cut] + 0.0003
    ph = bearing(ring)
    pull = (ph > STATE["phi_corner"]) & (lineup(ring, ph) < 0.5)
    ring[pull] = axis[pull] + (ring[pull] - axis[pull]) * 0.2
    ring = ring.reshape(n, M, K, 3)
    per = M * K + 1
    Vt = np.concatenate([ring.reshape(n, M * K, 3), tip[:, None, :]], 1).reshape(-1, 3)
    base = (np.arange(n) * per)[:, None, None]
    j, kk = np.meshgrid(np.arange(M - 1), np.arange(K), indexing="ij")
    q = np.stack([j * K + kk, j * K + (kk + 1) % K, (j + 1) * K + (kk + 1) % K, (j + 1) * K + kk], -1)
    quads = (base[..., None] + q[None]).reshape(-1, 4)
    t = np.stack([(M - 1) * K + np.arange(K), (M - 1) * K + (np.arange(K) + 1) % K, np.full(K, M * K)], -1)
    tris = (base + t[None]).reshape(-1, 3)
    hair = mesh_from("RoyHairHigh", Vt, quads, tris)
    # per point: how far along its coil (dark at the root, where the light doesn't reach) and a per-coil random
    sv = np.concatenate([np.repeat(S, K), [1.0]])
    hair.data.attributes.new("along", "FLOAT", "POINT").data.foreach_set("value", np.tile(sv, n).astype(np.float32))
    hair.data.attributes.new("rnd", "FLOAT", "POINT").data.foreach_set(
        "value", np.repeat(rng.random(n), per).astype(np.float32))
    cap = build_cap(skin)
    obj_select([hair, cap], hair)
    bpy.ops.object.join()
    shade_smooth(hair)
    hair["frizz"] = 0
    frizz = build_frizz(rng, C, R, D, T1, T2, L, S, 6 if quick else 12)
    log("hair:", n, "coils,", len(hair.data.polygons), "faces; length", round(float(L.min()), 4), "..",
        round(float(L.max()), 4), "mean", round(float(L.mean()), 4), "; frizz", len(frizz.data.curves), "fibres")
    return hair, frizz


def build_frizz(rng, C, R, D, T1, T2, L, S, per):
    """the fuzz on the coils: fine curly fibres springing off each one's upper half, so the outline is soft and the
    mass matte, as his is (look-dev only: the game's hair carries it in its baked colour and normals)"""
    n = len(C)
    m = n * per
    ci = np.repeat(np.arange(n), per)
    s = rng.uniform(0.35, 0.97, m)
    # the coil's axis point and radius at s (linear between its rings)
    j = np.clip(np.searchsorted(S, s) - 1, 0, len(S) - 2)
    f = ((s - S[j]) / (S[j + 1] - S[j]))[:, None]
    c = C[ci, j] * (1 - f) + C[ci, j + 1] * f
    r = R[ci, j] * (1 - f[:, 0]) + R[ci, j + 1] * f[:, 0]
    th = rng.uniform(0, 2 * np.pi, m)
    out = np.cos(th)[:, None] * T1[ci] + np.sin(th)[:, None] * T2[ci]
    root = c + out * (r * 0.85)[:, None]
    g = _unit(out + D[ci] * rng.uniform(0.3, 1.2, (m, 1)) + rng.normal(0, 0.35, (m, 3)))
    a = _unit(np.cross(g, rng.normal(0, 1, (m, 3)))); b = np.cross(g, a)
    P = 7
    u = np.linspace(0, 1, P)
    ln = rng.uniform(0.0015, 0.0045, m)
    turns = ln / rng.uniform(0.0007, 0.0012, m)
    w = 2 * np.pi * turns[:, None] * u[None]
    cr = 0.00028 * np.sqrt(u)[None]
    pts = root[:, None] + g[:, None] * (ln[:, None, None] * u[None, :, None]) + \
        cr[..., None] * (np.cos(w)[..., None] * a[:, None] + np.sin(w)[..., None] * b[:, None])
    cu = bpy.data.hair_curves.new("RoyFrizz")
    cu.add_curves([P] * m)
    cu.position_data.foreach_set("vector", pts.reshape(-1).astype(np.float32))
    rad = cu.attributes.get("radius") or cu.attributes.new("radius", "FLOAT", "POINT")
    rad.data.foreach_set("value", np.tile(0.000032 * (1 - 0.6 * u), m).astype(np.float32))
    return link(bpy.data.objects.new("RoyFrizz", cu))


def brow_mask(P, Nn):
    """his brows, painted on the skin (the material adds the hair strokes and a little relief): neat and medium-thick,
    the inner ends fullest, a gentle low arch, tapering to fine outer ends, sitting just above the glasses' top bar"""
    x, z = P[:, 0], P[:, 2]
    ax = np.abs(x)
    u = np.clip((ax - 0.0205) / (0.0645 - 0.0205), 0, 1)  # 0 at the inner end, 1 at the outer
    zc = BROW_Z - 0.0022 + 0.0042 * np.sin(np.pi * u ** 0.85) - 0.0006 * u
    h = 0.0039 * (1 - 0.64 * u ** 1.4)  # (a little fuller than the head sheet's: groomed brows frame the eyes)
    e = 0.00045
    k = np.clip((h - np.abs(z - zc)) / (2 * e) + 0.5, 0, 1)
    k = k * k * (3 - 2 * k)
    ends = np.clip((ax - 0.0205) / 0.003, 0, 1) * np.clip((0.0655 - ax) / 0.0035, 0, 1)
    return k * ends * ((P[:, 1] < -0.03) & (Nn[:, 1] < -0.1))


def upper_margin(skin, s):
    """the upper lid's margin over one eye, as (x, z) points: where a ray from the front stops meeting the eyeball"""
    from mathutils.bvhtree import BVHTree
    bvh = BVHTree.FromObject(skin, bpy.context.evaluated_depsgraph_get())
    c = Vector((EYE_X * s, EYE_Y, EYE_Z))
    pts = []
    for i in range(-40, 41):
        x = c.x + i * 0.0005
        top = None
        for j in range(0, 60):
            z = c.z + 0.026 - j * 0.0004
            o = Vector((x, -1.0, z)); d = Vector((0, 1, 0))
            hit = bvh.ray_cast(o, d)
            ts = hit[3] if hit[0] is not None else 1e9
            oc = o - c; b = oc.dot(d); disc = b * b - (oc.length_squared - EYE_R * EYE_R)
            if disc > 0 and -b - math.sqrt(disc) < ts - 1e-5:
                top = z
                break
        if top is not None:
            pts.append((x, top))
    return sorted(pts, key=lambda p: s * p[0])  # inner corner first


def lower_margin(skin, s):
    """the lower lid's margin under one eye, as (x, z) points: the lowest point a ray from the front meets the eyeball"""
    from mathutils.bvhtree import BVHTree
    bvh = BVHTree.FromObject(skin, bpy.context.evaluated_depsgraph_get())
    c = Vector((EYE_X * s, EYE_Y, EYE_Z))
    pts = []
    for i in range(-40, 41):
        x = c.x + i * 0.0005
        for j in range(0, 60):
            z = c.z - 0.026 + j * 0.0004
            o = Vector((x, -1.0, z)); d = Vector((0, 1, 0))
            hit = bvh.ray_cast(o, d)
            ts = hit[3] if hit[0] is not None else 1e9
            oc = o - c; b = oc.dot(d); disc = b * b - (oc.length_squared - EYE_R * EYE_R)
            if disc > 0 and -b - math.sqrt(disc) < ts - 1e-5:
                pts.append((x, z))
                break
    return sorted(pts, key=lambda p: s * p[0])


def eye_masks(skin, P, Nn):
    """painted round each eye (the material darkens the skin by them): R the lash line along the upper margin, heavier
    to the outer corner; G the upper lid's crease, a soft fold 3.5 mm above it; B the soft shadow under the lower lid"""
    liner = np.zeros(len(P)); crease = np.zeros(len(P)); under = np.zeros(len(P))
    front = (Nn[:, 1] < -0.2) & (P[:, 1] < -0.04)
    for s in (1, -1):
        up, lo = upper_margin(skin, s), lower_margin(skin, s)
        if len(up) < 4 or len(lo) < 4:
            continue
        ux, uz = np.array(sorted(up)).T
        lx, lz = np.array(sorted(lo)).T
        x, z = P[:, 0], P[:, 2]
        mu, ml = np.interp(x, ux, uz), np.interp(x, lx, lz)
        a = np.clip((s * x - min(s * ux)) / (max(s * ux) - min(s * ux)), 0, 1)  # 0 at the inner corner, 1 the outer
        ends = np.clip(1 - np.abs(a - 0.5) * 2, 0, 1) ** 0.35
        span = (s * x > min(s * ux) - 0.002) & (s * x < max(s * ux) + 0.0035) & front & (np.abs(z - EYE_Z) < 0.02)
        d = z - mu
        li = np.clip((d + 0.0003) / 0.0004, 0, 1) * np.clip((0.0009 + 0.0006 * a - d) / 0.0004, 0, 1) * (0.75 + 0.25 * a)
        liner = np.maximum(liner, li * span * np.clip(ends * 3, 0, 1))
        crease = np.maximum(crease, np.exp(-((d - 0.0036) / 0.001) ** 2) * ends * span)
        under = np.maximum(under, np.exp(-((z - (ml - 0.0033)) / 0.0017) ** 2) * ends * span)
    return liner, crease, under


def build_lashes(skin):
    """a clean dark lash line along each upper lid's margin, thickening to the outer corner"""
    S = Sculpt(skin)
    out = []
    for s in (1, -1):
        m = upper_margin(skin, s)
        if len(m) < 4:
            continue
        x0, x1 = m[0][0], m[-1][0]
        pts = []
        for k in range(13):
            x = x0 + (x1 - x0) * (0.04 + 0.92 * k / 12)
            z = min(m, key=lambda p: abs(p[0] - x))[1]
            a = k / 12  # 0 inner, 1 outer
            r = 0.00055 + 0.0007 * a ** 1.4  # fine at the inner corner, fuller to the outer
            p = S.hit((x, -0.3, z + 0.25 * r), (0, 1, 0))[0]
            if p is None:
                continue
            pts.append((p + Vector((0, -0.6 * r, 0.0001)), r, r * 0.6))
        out.append(chain(f"lash{s}", pts, sub=1))
    S.free()
    o = join(out, "RoyLashHigh")
    shade_smooth(o)
    log("lashes", len(o.data.vertices), "verts, z", round(min(v.co.z for v in o.data.vertices), 4), "..",
        round(max(v.co.z for v in o.data.vertices), 4), "y front", round(min(v.co.y for v in o.data.vertices), 4))
    return o


def build_eyes():
    """two eyeballs, each its own object with its origin at its centre (the iris is drawn from object space): they look
    straight out, irises centred in the openings"""
    eyes = []
    for s in (1, -1):
        bpy.ops.mesh.primitive_uv_sphere_add(segments=48, ring_count=24, radius=EYE_R, location=(EYE_X * s, EYE_Y, EYE_Z))
        e = bpy.context.active_object
        e.name = f"RoyEye{'L' if s > 0 else 'R'}"
        # local +Z (the pole, the iris's centre) to world -Y, turned so the iris sits in the middle of the opening (the
        # eyeballs sit 5.5 mm inside the openings' centres, so straight ahead would leave him looking cross-eyed)
        turn = math.asin(max(-0.9, min(0.9, (OPEN_X - EYE_X) / EYE_R)))
        e.rotation_euler = Euler((math.pi / 2, 0, s * turn))
        shade_smooth(e)
        eyes.append(e)
    return eyes
