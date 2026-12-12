# ROY's head, starting from a properly modelled base: the stylised head from Blender Studio's "Human Base Meshes"
# bundle (public domain, CC0; docs/ROY_LIKENESS.md has the credit). It has real eyelids, ears, lips and clean quad
# topology. The scripted sculpt this replaces didn't; its fins, ridges and lumps were what read as "not human".
#
# The base is warped onto Roy's measurements (docs/ROY_LIKENESS.md), every step a smooth, low-frequency deformation so
# the topology stays clean:
#   1. a similarity transform puts its eyes on his (centres x = ±0.0395, z = 1.611);
#   2. the eye regions shrink about the cornea (his eyes are big, but not a child's) and the lids close to his
#      rounded almond;
#   3. a vertical remap (monotone, slope 1 through the eyes) shortens the nose and the face and lowers the crown;
#   4. the ears shrink about their roots to his (eye line to nose base, tucked close);
#   5. the sides are fitted to his front silhouette, row by row (the ears excluded, so no fins);
#   6. soft local moves for the smile: the mouth corners up, fuller cheeks and lips, a rounder nose tip, soft dimples.
import math
import os

import bmesh
import bpy
import numpy as np
from mathutils import Matrix, Vector

BUNDLE_VERSION = "1.4.1"
BUNDLE_URL = ("https://download.blender.org/demo/asset-bundles/human-base-meshes/"
              f"human-base-meshes-bundle-v{BUNDLE_VERSION}.zip")
HEAD = "GEO-head_stylized"

# face sets of the base head (its sculpt face sets, kept in the file)
FS_EARS, FS_NOSE, FS_UPPER_LIP, FS_LOWER_LIP, FS_MOUTH = 29, 45, 47, 48, 49

STOP = int(os.environ.get('ROY_BASE_STOP', '0'))  # debugging: stop after this warp step
EYE_SCALE = 0.72  # the eye regions, about the cornea
EAR_Z, EAR_HEIGHT = 1.5625, 0.057  # his ears: bottom, height (the sheet's left view)
EAR_TUCK = ((1.575, 0.55), (1.60, 0.38))  # how far they stand out, by height: the sheet's front view, lobes more than tops
EYE_IN = 0.0055  # then moved in: the base's openings sit outboard of its eyeballs; his are centred on x = ±0.0395
LID_UPPER, LID_LOWER = 3.5, 5.5  # degrees the lids close over the ball
LID_PEAK, LID_PEAK_AT, LID_PEAK_W = 1.2, 0.05, 0.6  # and the upper lid's arc, further: x(1 + 1.2) over the iris

# his front silhouette (skin), half-widths by height, measured off the portrait
# front-on, his skin's outline (half-width) by height. Above z 1.67 the skull sits inside the hair's outline by the
# hair's depth there (a few mm on the sides, more toward the top)
SILHOUETTE = [(1.71, 0.0585), (1.70, 0.0695), (1.69, 0.0768), (1.68, 0.0815), (1.673, 0.0838), (1.65, 0.0856),
              (1.62, 0.086), (1.585, 0.0858), (1.57, 0.0847), (1.5592, 0.0828), (1.5556, 0.082), (1.5521, 0.0814),
              (1.5485, 0.0807), (1.545, 0.08), (1.5414, 0.0792), (1.5379, 0.078), (1.5343, 0.0766), (1.5308, 0.0752),
              (1.5272, 0.0746), (1.5237, 0.0745), (1.518, 0.0742), (1.512, 0.074), (1.506, 0.0732), (1.4996, 0.0722),
              (1.4932, 0.0713), (1.4868, 0.0706), (1.478, 0.07), (1.466, 0.069)]
# a soft jaw: below the ears the head-sheet's front view, row by row (game z 1.44-1.495, the face tapering into his
# neck with no corner), above them the cheeks behind the ears eased in to it
SIL = (np.array([z for z, _ in SILHOUETTE][::-1]), np.array([w for _, w in SILHOUETTE][::-1]))


def bundle_path():
    env = os.environ.get("HUMAN_BASE_MESHES")
    cands = [env] if env else []
    cands.append(os.path.expanduser(
        f"~/tools/human-base-meshes/human-base-meshes-bundle-v{BUNDLE_VERSION}/human_base_meshes_bundle.blend"))
    for c in cands:
        if c and os.path.exists(c):
            return c
    raise SystemExit("Blender Studio's Human Base Meshes bundle not found. Get it with:\n"
                     f"  mkdir -p ~/tools/human-base-meshes && cd ~/tools/human-base-meshes && curl -sSLO {BUNDLE_URL}"
                     f" && unzip -q human-base-meshes-bundle-v{BUNDLE_VERSION}.zip\n"
                     "or set HUMAN_BASE_MESHES to the .blend")


def smoothstep(e0, e1, x):
    t = np.clip((x - e0) / (e1 - e0), 0.0, 1.0)
    return t * t * (3 - 2 * t)


def pchip(xs, ys):
    """a monotone cubic through the points (Fritsch-Carlson), as a function of a numpy array"""
    xs, ys = np.asarray(xs, float), np.asarray(ys, float)
    h = np.diff(xs); d = np.diff(ys) / h
    m = np.zeros_like(xs)
    m[0], m[-1] = d[0], d[-1]
    for i in range(1, len(xs) - 1):
        if d[i - 1] * d[i] > 0:
            w1, w2 = 2 * h[i] + h[i - 1], h[i] + 2 * h[i - 1]
            m[i] = (w1 + w2) / (w1 / d[i - 1] + w2 / d[i])
    def f(x):
        x = np.asarray(x, float)
        out = np.empty_like(x)
        lo, hi = x < xs[0], x > xs[-1]
        out[lo] = ys[0] + (x[lo] - xs[0]) * m[0]
        out[hi] = ys[-1] + (x[hi] - xs[-1]) * m[-1]
        mid = ~(lo | hi)
        xm = x[mid]
        i = np.clip(np.searchsorted(xs, xm) - 1, 0, len(xs) - 2)
        t = (xm - xs[i]) / h[i]
        h00, h10, h01, h11 = 2 * t**3 - 3 * t**2 + 1, t**3 - 2 * t**2 + t, -2 * t**3 + 3 * t**2, t**3 - t**2
        out[mid] = h00 * ys[i] + h10 * h[i] * m[i] + h01 * ys[i + 1] + h11 * h[i] * m[i + 1]
        return out
    return f


def gauss(a, sigma):
    """a gaussian blur of a 1-D profile (sigma in samples), its ends held"""
    r = int(3 * sigma + 1)
    k = np.exp(-0.5 * (np.arange(-r, r + 1) / sigma) ** 2); k /= k.sum()
    return np.convolve(np.pad(a, r, mode="edge"), k, mode="valid")


def get_co(o):
    a = np.empty(len(o.data.vertices) * 3)
    o.data.vertices.foreach_get("co", a)
    return a.reshape(-1, 3)


def set_co(o, V):
    o.data.vertices.foreach_set("co", V.reshape(-1))
    o.data.update()


def edges_of(o):
    e = np.empty(len(o.data.edges) * 2, dtype=np.int64)
    o.data.edges.foreach_get("vertices", e)
    return e.reshape(-1, 2)


def diffuse(w, E, iters, keep_max=False):
    """smooth a per-vertex scalar over the mesh's edges"""
    n = len(w)
    deg = np.bincount(E.ravel(), minlength=n).astype(float)
    for _ in range(iters):
        s = np.bincount(E[:, 0], weights=w[E[:, 1]], minlength=n) + np.bincount(E[:, 1], weights=w[E[:, 0]], minlength=n)
        avg = s / np.maximum(deg, 1)
        w = np.maximum(w, avg) if keep_max else 0.5 * w + 0.5 * avg
    return w


def face_set_verts(o, ids):
    fs = np.empty(len(o.data.polygons), dtype=np.int64)
    o.data.attributes[".sculpt_face_set"].data.foreach_get("value", fs)
    m = np.zeros(len(o.data.vertices), bool)
    for p in o.data.polygons:
        if fs[p.index] in ids:
            m[list(p.vertices)] = True
    return m


def load():
    """append the stylised head and its eyes, baked to world space, unparented, without drivers"""
    names = [HEAD, HEAD + ".eye.L", HEAD + ".eye.R"]
    with bpy.data.libraries.load(bundle_path(), link=False) as (src, dst):
        dst.objects = [n for n in src.objects if n in names]
    for o in dst.objects:
        bpy.context.scene.collection.objects.link(o)
    bpy.context.view_layer.update()
    for o in dst.objects:
        o.animation_data_clear()
        mw = o.matrix_world.copy()
        o.parent = None
        o.data.transform(mw)
        o.matrix_world = Matrix()
        for m in list(o.modifiers):
            o.modifiers.remove(m)
    head = bpy.data.objects[HEAD]
    eyes = [bpy.data.objects[HEAD + ".eye.L"], bpy.data.objects[HEAD + ".eye.R"]]
    return head, eyes


def build(eye_x=0.0395, eye_z=1.611, quick=False, log=print):
    """returns (head, eye centres [L, R], eye radius): the base head warped onto Roy"""
    head, eyes = load()
    E = [get_co(e) for e in eyes]
    ec = [(e.min(0) + e.max(0)) / 2 for e in E]  # the bounding box's centre: the cornea's dense rings bias a mean forward
    R = float(np.mean([(e.max(0) - e.min(0)).max() / 2 for e in E]))
    mid = (ec[0] + ec[1]) / 2
    s = eye_x / abs(ec[0][0] - mid[0])
    V = get_co(head)
    edges = edges_of(head)
    ears = face_set_verts(head, {FS_EARS})
    ear_y = V[ears, 1].mean()
    # 1. the similarity: eyes on his, the ears' centre at y = 0.006
    off = np.array([0.0, 0.006 - (ear_y - mid[1]) * s, eye_z])
    tf = lambda P: (P - mid) * s + off
    V = tf(V); ec = [tf(c) for c in ec]; R *= s
    log("base: scale", round(s, 4), "eye radius", round(R, 4))

    # 2. the eyes: shrink each eye region about its cornea (the front of the eyeball stays put), then close the lids a
    #    little, to his rounded almond
    k_eye = EYE_SCALE
    for c in ec:
        piv = c + np.array([0.0, -R, 0.0])
        d = np.linalg.norm(V - c, axis=1)
        w = (1 - smoothstep(1.05 * R, 1.65 * R, d)) * smoothstep(0.0, 0.012, np.abs(V[:, 0]))
        V = V + (piv + (V - piv) * k_eye - V) * w[:, None]
    ec = [c + np.array([0.0, -R, 0.0]) * (1 - k_eye) for c in ec]
    R *= k_eye
    for c in ec:
        rel = V - c
        d = np.linalg.norm(rel, axis=1)
        fwd = -rel[:, 1] / np.maximum(d, 1e-9)  # 1 straight ahead of the eye's centre
        w = (1 - smoothstep(1.1 * R, 1.6 * R, d)) * smoothstep(0.25, 0.6, fwd)
        up = smoothstep(-0.35 * R, 0.35 * R, rel[:, 2])  # upper lid 1, lower lid 0, blended through the corners
        # the base's upper lid stands too open over the iris and tents to a point; his head sheet's is one round arc,
        # highest a little inboard of the iris's middle and just over its top: closed further there (2 mm here)
        u = rel[:, 0] * np.sign(c[0])  # out from the eye's middle
        peak = np.exp(-((u + LID_PEAK_AT * R) / (LID_PEAK_W * R)) ** 2)
        ang = (-math.radians(LID_UPPER) * (1 + LID_PEAK * peak) * up + math.radians(LID_LOWER) * (1 - up)) * w
        # a rotation about the eye's own x axis, in the plane of (forward = -y, up = z): the lids slide over the ball
        fy, fz = -rel[:, 1], rel[:, 2]
        ca, sa = np.cos(ang), np.sin(ang)
        V[:, 1] = c[1] - (fy * ca - fz * sa)
        V[:, 2] = c[2] + (fy * sa + fz * ca)
    for i, c in enumerate(ec):
        side = np.sign(c[0])
        d = np.linalg.norm(V - c, axis=1)
        w = (1 - smoothstep(1.3 * R, 2.3 * R, d)) * smoothstep(0.0, 0.014, np.abs(V[:, 0])) * (np.sign(V[:, 0]) == side)
        V[:, 0] -= side * EYE_IN * w
        ec[i] = c - np.array([side * EYE_IN, 0.0, 0.0])
    if STOP == 2:
        set_co(head, V); [bpy.data.objects.remove(e) for e in eyes]; return head, [Vector(c) for c in ec], R
    # 3. the vertical remap: the eye band (and the eyes) untouched, the nose and face shorter, the crown lower; and the
    #    back of the skull brought in (the base's is a child's)
    keys_src = [1.30, 1.4759, 1.5369, 1.5557, 1.5707, 1.592, 1.630, 1.7536, 1.80]
    keys_dst = [1.33, 1.4880, 1.5500, 1.5690, 1.5795, 1.594, 1.630, 1.7220, 1.76]  # (the mouth key lands the slit on 1.5476 once the features are on)
    V[:, 2] = pchip(keys_src, keys_dst)(V[:, 2])
    V[:, 1] = pchip([-0.3, 0.0, 0.03, 0.12, 0.2], [-0.3, 0.0, 0.027, 0.102, 0.17])(V[:, 1])
    if STOP == 3:
        set_co(head, V); [bpy.data.objects.remove(e) for e in eyes]; return head, [Vector(c) for c in ec], R
    # 4. the ears, to his: from the eye line to the base of the nose, tucked in. The ear and the skin round it scale
    #    together about the ear's centre (a spatial falloff over the side of the head, so the attachment never shears),
    #    then the ear alone folds in toward the head.
    w_ear = np.zeros(len(V))
    for side in (1, -1):
        m = ears & (np.sign(V[:, 0]) == side)
        x_root = np.percentile(np.abs(V[m, 0]), 3)
        z_lo, z_hi = V[m, 2].min(), V[m, 2].max()
        y_lo, y_hi = V[m, 1].min(), V[m, 1].max()
        k = EAR_HEIGHT / (z_hi - z_lo)
        A = np.array([0.0, (y_lo + y_hi) / 2, (z_lo + z_hi) / 2])
        r_in = 0.5 * max(z_hi - z_lo, y_hi - y_lo)
        d = np.hypot(V[:, 1] - A[1], V[:, 2] - A[2])
        ws = (1 - smoothstep(r_in, r_in + 0.03, d)) * smoothstep(0.035, 0.065, side * V[:, 0])
        tgt_c = np.array([0.0, A[1], EAR_Z + EAR_HEIGHT / 2])
        new = V.copy()
        new[:, 1:] = tgt_c[1:] + (V[:, 1:] - A[1:]) * k
        V = V + (new - V) * ws[:, None]
        w = np.where(m, smoothstep(x_root, x_root + 0.012, side * V[:, 0]), 0.0)
        tk = np.interp(V[:, 2], *zip(*EAR_TUCK))
        V[:, 0] = np.where(m, side * x_root + (V[:, 0] - side * x_root) * (1 - (1 - tk) * w), V[:, 0])
        log(f"ear {side:+d}: root x {x_root:.4f} z {z_lo:.4f}..{z_hi:.4f} -> k {k:.3f}, out to x {np.abs(V[m, 0]).max():.4f}")
        w_ear = np.maximum(w_ear, np.where(m, 1.0, 0.0))
    w_ear = diffuse(w_ear, edges, 2)
    if STOP == 4:
        set_co(head, V); [bpy.data.objects.remove(e) for e in eyes]; return head, [Vector(c) for c in ec], R
    # 5. the sides: fitted to his front silhouette, row by row, the centre of the face left where it is
    V = fit_sides(V, w_ear < 0.05, passes=4)
    set_co(head, V)
    if STOP == 5:
        set_co(head, V); [bpy.data.objects.remove(e) for e in eyes]; return head, [Vector(c) for c in ec], R
    # 6. subdivided once (the base is made for it; its creases are kept), then the features: soft, broad moves only
    if "crease_edge" in head.data.attributes:  # his forms are all soft: no creased edges (they cut hard lines at the
        head.data.attributes.remove(head.data.attributes["crease_edge"])  # nostrils and the mouth corners)
    sub = head.modifiers.new("sub", "SUBSURF"); sub.levels = 2; sub.render_levels = 2  # dense enough to paint the lips
    from common import apply_mods
    apply_mods(head)
    E2 = edges_of(head)
    features(head, E2)
    #    and the silhouette checked again over the features (the cheeks' fullness mustn't widen his outline)
    V = get_co(head)
    ears2 = diffuse(face_set_verts(head, {FS_EARS}).astype(float), E2, 3)
    V = fit_sides(V, ears2 < 0.05, passes=3)
    set_co(head, V)
    for z in (1.66, 1.62, 1.58, 1.551, 1.538, 1.525, 1.512, 1.5, 1.47):
        b = (ears2 < 0.05) & (np.abs(V[:, 2] - z) < 0.0015)
        log(f"silhouette z {z}: {np.abs(V[b, 0]).max():.4f} (target {np.interp(z, *SIL):.4f})")
    for e in eyes:
        bpy.data.objects.remove(e)
    return head, [Vector(c) for c in ec], R


def soft_fill(V, N, E, w, iters, lam=0.5, inward=0.35):
    """Laplacian smoothing weighted by w, then only the outward part of each move kept in full (it fills creases;
    convex edges round off by the `inward` share)"""
    deg = np.zeros(len(V)); np.add.at(deg, E[:, 0], 1); np.add.at(deg, E[:, 1], 1)
    P = V.copy()
    for _ in range(iters):
        acc = np.zeros_like(P); np.add.at(acc, E[:, 0], P[E[:, 1]]); np.add.at(acc, E[:, 1], P[E[:, 0]])
        P += (acc / np.maximum(deg, 1)[:, None] - P) * (lam * w)[:, None]
    D = P - V
    out = np.einsum("ij,ij->i", D, N) > 0
    return V + D * np.where(out, 1.0, inward)[:, None]


def fit_sides(V, body, passes):
    """scale each row's sides (not its centre) so its outline, front-on, is his; the scale is smoothed in z, since a
    noisy row-to-row scale makes ridges"""
    sil_z, sil_w = SIL
    zs = np.arange(1.40, 1.80, 0.003)
    # nothing below the neck's top (its rim flew out when it was fitted)
    ramp = smoothstep(sil_z[0] - 0.018, sil_z[0], zs) * (1 - smoothstep(sil_z[-1], sil_z[-1] + 0.017, zs))
    tgt = np.interp(zs, sil_z, sil_w)
    for _ in range(passes):
        cur = np.array([np.abs(V[b, 0]).max() if b.any() else 0.0
                        for b in (body & (np.abs(V[:, 2] - z) < 0.0025) for z in zs)])
        cur = gauss(cur, 1.5)
        f = gauss(1 + (tgt / np.maximum(cur, 1e-3) - 1) * ramp, 3.0)
        fz = np.interp(V[:, 2], zs, f)
        curz = np.interp(V[:, 2], zs, cur)
        g = np.clip(np.abs(V[:, 0]) / np.maximum(curz, 1e-3), 0, 1) ** 2.2
        V[:, 0] += V[:, 0] * (fz - 1) * g
    return V


class Surface:
    """the head as it stands: rays onto it, and its vertex normals"""
    def __init__(self, o):
        from mathutils.bvhtree import BVHTree
        self.o = o
        o.data.update()
        self.V = get_co(o)
        n = np.empty(len(o.data.vertices) * 3)
        o.data.vertex_normals.foreach_get("vector", n)
        self.N = n.reshape(-1, 3)
        self.bvh = BVHTree.FromPolygons([tuple(v) for v in self.V], [tuple(p.vertices) for p in o.data.polygons])

    def front(self, x, z):
        loc, nrm, _, _ = self.bvh.ray_cast(Vector((x, -1.0, z)), Vector((0, 1, 0)))
        return np.array(loc[:]), np.array(nrm[:])


def falloff(V, c, r, aniso=(1.0, 1.0, 1.0)):
    d = np.linalg.norm((V - c) / np.array(aniso), axis=1) / r
    t = np.clip(1 - d * d, 0, 1)
    return t * t


def features(head, edges):
    """the smile and his fuller forms, as soft brushes on the warped base"""
    S = Surface(head)
    V, N = S.V.copy(), S.N
    def push(x, z, r, amount, aniso=(1, 1, 1), sym=True):
        nonlocal V
        for s in ((1, -1) if sym and x != 0 else (1,)):
            c, _ = S.front(x * s, z)
            V += N * (amount * falloff(S.V, c, r, aniso))[:, None]
    def move(x, z, r, delta, aniso=(1, 1, 1), sym=True):
        nonlocal V
        for s in ((1, -1) if sym and x != 0 else (1,)):
            c, _ = S.front(x * s, z)
            d = np.array(delta, float) * np.array([s, 1, 1])
            V += d[None, :] * falloff(S.V, c, r, aniso)[:, None]
    def widen(x0, z, r, k, aniso=(1, 1, 1)):
        nonlocal V
        c, _ = S.front(x0, z)
        V[:, 0] += S.V[:, 0] * (k - 1) * falloff(S.V, c, r, aniso)
    # the nose: broader through the wings, a fuller round tip, a lower, broad, soft bridge (no ridge)
    widen(0.0, 1.597, 0.022, 1.3, aniso=(1.0, 1.0, 1.3))
    widen(0.0, 1.573, 0.026, 1.1, aniso=(1.1, 1.0, 0.7))
    push(0.0, 1.5805, 0.019, 0.0026)  # the tip: full and round, but soft: no ball stuck on
    move(0.0, 1.579, 0.013, (0.0, -0.001, 0.0012), aniso=(1.3, 1.0, 1.0))  # tipped up a touch: the nostrils show
    move(0.019, 1.5725, 0.014, (0.0009, -0.0008, 0.0))  # the wings, round, flaring gently into the cheeks
    push(0.0, 1.600, 0.013, -0.0016, aniso=(1.0, 1.0, 1.4))
    # then the head sheet's button nose (its profile and front view): shorter and turned up, the tip and the
    # columella lifted, the wings a quarter as much, the lower bridge shortened; a touch narrower
    nose = diffuse(face_set_verts(head, {FS_NOSE}).astype(float), edges, 3)
    zr, xr = S.V[:, 2], np.abs(S.V[:, 0])
    # (the nose's face set stops just over the tip: the lift is carried on up the bridge's middle and faded out there
    # over 3 cm, so nothing above the tip is bunched into a shelf)
    bridge = (1 - smoothstep(0.008, 0.02, xr)) * smoothstep(1.582, 1.592, zr) * smoothstep(-0.04, -0.06, S.V[:, 1])
    lift = (NOSE_LIFT * np.maximum(nose, bridge) * smoothstep(1.555, 1.566, zr) * (1 - smoothstep(1.588, 1.622, zr))
            * (1 - NOSE_WING_LAG * smoothstep(0.008, 0.02, xr)))
    V[:, 2] += lift
    V[:, 0] -= S.V[:, 0] * NOSE_NARROW * nose * (1 - smoothstep(1.60, 1.615, zr))
    # one broad bulb, as the sheet's front view: the tip ball wider, and the grooves between it and the wings filled, so
    # the tip and the wings read as one nose, not a ridge between two lobes
    widen(0.0, 1.5815, 0.013, NOSE_BALL, aniso=(1.2, 1.0, 0.9))
    # (beside the tip, not the nostrils)
    w = nose * smoothstep(0.004, 0.009, xr) * (1 - smoothstep(0.02, 0.026, xr)) * smoothstep(1.575, 1.581, zr)
    V = soft_fill(V, S.N, edges, w, iters=NOSE_GROOVE_FILL, lam=0.6, inward=0.2)
    # the mouth: wider (his corners are at x = ±0.0405)
    widen(0.0, 1.548, 0.05, 1.12, aniso=(1.3, 1.0, 0.5))
    # the smile: the corners drawn up and back into the cheeks, the cheeks lifted and full
    move(0.036, 1.546, 0.017, (0.0014, 0.0012, 0.0058), aniso=(1.2, 1.0, 0.9))  # a warm closed smile: corners ~4.5 mm up
    # and the closed smile's curve: the lips bend down through the middle (his head sheet's lip line is 2 mm lower in
    # this frame at the middle than at x 0.028, rising to the lifted corners), the lips moved as one
    move(0.0, 1.5464, 0.012, (0.0, 0.0, -0.002), aniso=(2.4, 1.0, 1.6))
    # one broad fullness (two pushes leave a saddle that reads as a dent), carried high in the cheeks rather than low in
    # the jowls: the face's fullest across the cheekbones, as the portrait's, not below the mouth
    push(0.054, 1.561, 0.05, 0.0095, aniso=(1.0, 1.0, 1.1))
    move(0.047, 1.566, 0.024, (0.0006, -0.0036, 0.0022))  # the apples of his cheeks, lifted by the smile
    push(0.066, 1.578, 0.026, 0.002)  # and no hollow under the cheekbone
    # fuller lips
    #   (moved forward, not along their normals: pushed along the normals, the lips cross where they meet)
    move(0.0, 1.5535, 0.021, (0.0, -0.0034, 0.0), aniso=(1.8, 1.0, 0.45))
    move(0.0, 1.5395, 0.022, (0.0, -0.0058, 0.0), aniso=(1.6, 1.0, 0.55))
    # a round, soft chin, broad; the soft crease under the lower lip
    push(0.0, 1.508, 0.026, 0.003, aniso=(1.15, 1.0, 1.1))
    move(0.0, 1.506, 0.03, (0.0, -0.0045, 0.0), aniso=(1.2, 1.0, 1.0))
    push(0.0, 1.5275, 0.016, -0.0004, aniso=(1.8, 1.0, 0.35))
    # a soft round jaw with no corner, its line rising round to the sides (front-on a U, not a ledge), flowing into a
    # full double chin and his thick neck
    push(0.058, 1.505, 0.034, -0.0026)  # (the jaw's corners drawn in: the face tapers to a round chin, no block)
    for sx in (1, -1):
        V += S.N * (0.0025 * falloff(S.V, np.array([0.045 * sx, -0.05, 1.49]), 0.03))[:, None]
    V += S.N * (0.0055 * falloff(S.V, np.array([0.0, -0.075, 1.487]), 0.034, aniso=(1.4, 1.0, 0.8)))[:, None]
    # and no ledge under the jaw: the crease where its underside meets the neck is filled (smoothed there, keeping the
    # outward moves and a little of the inward), so the jowls and the double chin melt into his neck as in the portrait
    for sx in (1, -1):  # fullness under the jaw, each side, and under the chin: the jowls hang into the neck
        V += S.N * (0.004 * falloff(S.V, np.array([0.048 * sx, -0.035, 1.478]), 0.028))[:, None]
    V += S.N * (0.0042 * falloff(S.V, np.array([0.0, -0.05, 1.475]), 0.03, aniso=(1.5, 1.0, 0.8)))[:, None]
    w = smoothstep(1.445, 1.465, S.V[:, 2]) * (1 - smoothstep(1.505, 1.522, S.V[:, 2]))
    V = soft_fill(V, S.N, edges, w, iters=200, lam=0.6)
    # round the mouth and the chin, one smooth face: the groove the cheeks' fullness left round the lips, the crease
    # under the lower lip and the chin's band filled (his head sheet: the cheeks roll softly into the mouth; nothing stacks in bands), the lips and
    # the nose kept as they are
    keep = diffuse(face_set_verts(head, {FS_UPPER_LIP, FS_LOWER_LIP, FS_MOUTH, FS_NOSE}).astype(float), edges, 4)
    zr, xr = S.V[:, 2], np.abs(S.V[:, 0])
    w = (smoothstep(1.47, 1.485, zr) * (1 - smoothstep(1.565, 1.578, zr)) * (1 - smoothstep(0.085, 0.1, xr))
         * smoothstep(-0.02, -0.04, S.V[:, 1]) * (1 - np.clip(keep * 2.5, 0, 1)))
    V = soft_fill(V, S.N, edges, w, iters=60, lam=0.5)
    V = round_face(V, diffuse(face_set_verts(head, {FS_EARS}).astype(float), edges, 3))
    V = profile(V, S.N, head, edges)
    V = close_lips(V, head)
    V = dimple(V, head)
    V = round_forehead(V)
    V = throat(V)
    set_co(head, V)


def dimple(V, head):
    """his dimple, on the cheek out from the mouth corner, not at the mouth: the head sheet's crescent (called out on his
    left cheek, the viewer's right; a fainter one shows on his right), cut as a narrow groove into the surface as it
    finally stands, deepest in its middle"""
    set_co(head, V)
    S = Surface(head)
    zs = np.linspace(DIMPLE_CURVE[0][1], DIMPLE_CURVE[-1][1], 13)
    xs = np.interp(zs, [z for _, z in DIMPLE_CURVE], [x for x, _ in DIMPLE_CURVE]) + DIMPLE_OUT
    V = V.copy()
    for side, depth in ((1, DIMPLE_CUT[0]), (-1, DIMPLE_CUT[1])):
        w = np.zeros(len(V))
        for i, (x, z) in enumerate(zip(xs, zs)):
            c, _ = S.front(side * x, z)
            taper = math.sin(math.pi * (i + 0.5) / len(zs)) ** 0.8
            w = np.maximum(w, taper * falloff(V, c, DIMPLE_CUT[2], (1.0, 1.6, 1.0)))
        V -= S.N * (depth * w)[:, None]
    return V


def close_lips(V, head):
    """the lips together: his head sheet's closed smile has a soft line where they meet, not a parted mouth (the base's
    lips stand a little apart through the middle, and the gap renders black). Each column's gap, found by rays from the
    front, is pinched shut about its middle, the move fading a few millimetres above and below"""
    set_co(head, V)
    S = Surface(head)
    xs = np.arange(0.0, 0.0381, 0.002)
    zc, half = [], []
    for x in xs:
        z0 = np.interp(x, (0.0, 0.021, 0.036), LIP_LINE)
        zz = np.arange(z0 - 0.005, z0 + 0.005, 0.0001)
        ys = []
        for z in zz:
            loc, _ = S.front(x, z)
            ys.append(loc[1] if loc is not None and np.isfinite(loc).all() else 1.0)
        ys = np.array(ys)
        deep = ys > ys.min() + LIP_HOLE  # a ray that went in past the lips: the gap
        if deep.any():
            k = np.where(deep)[0]
            zc.append(0.5 * (zz[k[0]] + zz[k[-1]])); half.append(0.5 * (zz[k[-1]] - zz[k[0]]) + 0.0001)
        else:
            zc.append(zz[ys.argmax()]); half.append(0.0)
    zc, half = gauss(np.array(zc), 1.0), gauss(np.array(half), 1.0)
    print("lips: gap", " ".join(f"{2 * h * 1000:.1f}" for h in half), "mm, x 0..0.038")
    ax = np.abs(V[:, 0])
    c = np.interp(ax, xs, zc); a = np.interp(ax, xs, half, right=0.0)
    s = V[:, 2] - c
    k = np.exp((a / LIP_PINCH) ** 2)
    V = V.copy()
    V[:, 2] -= s * k * np.exp(-(s / LIP_PINCH) ** 2) * np.minimum(a / 0.0003, 1.0) * (1 - smoothstep(0.036, 0.042, ax))
    # and the sheet's profile: a thin upper lip, the lower lip fuller, rolled out at its top (it stands in front of the
    # upper), its foot set back into the crease above the chin
    # (by place, not by the base's lip face sets: those are the lips' inner faces)
    lo = smoothstep(-0.100, -0.110, V[:, 1]) * (1 - smoothstep(0.0, 0.0012, V[:, 2] - c))
    d = np.clip(c - V[:, 2], 0, None)
    wx = 1 - smoothstep(0.018, 0.038, ax)
    V[:, 1] -= LIP_LOWER_OUT * lo * wx * np.clip(1 - (d / 0.007) ** 2, 0, 1) ** 2
    V[:, 1] += LIP_LOWER_FOOT * lo * wx * np.exp(-((d - 0.0085) / 0.003) ** 2)
    return V


# The cheeks' and jaw's cross-section. His head sheet shows the one dimple from both sides (front-on at x 0.0653,
# side-on at y -0.0833, z 1.5549 in this frame), so the cheek's surface there is known: 15 mm behind where the base's
# flat-fronted, square-cornered rows put it (the boxy face he saw). Each row's front half is drawn in toward its
# widest point's (0, yw) to a superellipse, |x/W|^p + |(y - yw)/b|^p = 1: through the row's own surface at t = |x|/W =
# FACE_T (beside the mouth; outside the eyes in their band), with p set so the dimple's row meets the dimple. Only
# ever in, and as a scale of each direction's radius, so the row's widest point (its front-on outline) stays, the
# turn into the side of the head is smooth, and the surface's own detail rides along
FACE_T = [(1.515, 0.5), (1.572, 0.5), (1.586, 0.64), (1.626, 0.64), (1.645, 0.55), (1.67, 0.5)]
DIMPLE, DIMPLE_DEPTH = (0.0653, -0.0833, 1.5549), 0.002


def round_face(V, ear):
    zs = np.arange(1.500, 1.684, 0.002)
    ts = np.linspace(0.0, 1.0, 51)
    th = np.linspace(0.0, np.pi / 2, 61)
    body = ear < 0.05
    W, yw = np.zeros(len(zs)), np.zeros(len(zs))
    for j, z in enumerate(zs):
        b = body & (np.abs(V[:, 2] - z) < 0.0015)
        i = np.argmax(np.where(b, np.abs(V[:, 0]), -1.0))
        W[j], yw[j] = abs(V[i, 0]), V[i, 1]
    W, yw = gauss(W, 1.5), gauss(yw, 2.5)
    env = np.full((len(zs), len(ts)), np.nan)  # each row's front, by t
    renv = np.full((len(zs), len(th)), np.nan)  # and its radius about (0, yw), by angle from straight ahead
    for j, z in enumerate(zs):
        b = body & (np.abs(V[:, 2] - z) < 0.0015) & (V[:, 1] < yw[j])
        x, y = np.abs(V[b, 0]), V[b, 1]
        t, r, a = x / W[j], np.hypot(x, yw[j] - y), np.arctan2(x, yw[j] - y)
        for k, tk in enumerate(ts):
            m = np.abs(t - tk) < 0.015
            if m.any():
                env[j, k] = y[m].min()
        for k, ak in enumerate(th):
            m = np.abs(a - ak) < 0.02
            if m.any():
                renv[j, k] = r[m].max()
    for G, xs in ((env, ts), (renv, th)):  # gaps from their neighbours
        for j in range(len(zs)):
            ok = ~np.isnan(G[j])
            G[j] = np.interp(xs, xs[ok], G[j, ok])
    ta = np.interp(zs, *zip(*FACE_T))
    ya = gauss(np.array([np.interp(q, ts, e) for q, e in zip(ta, env)]), 1.5)
    f = lambda t, p: np.clip(1 - np.clip(t, 0, 1) ** p, 0, 1) ** (1 / p)
    # the exponent that takes the dimple's row through the sheet's dimple (its surround: the dimple itself is a
    # couple of millimetres deeper), then eased toward the forehead's
    jd = np.argmin(np.abs(zs - DIMPLE[2]))
    td = DIMPLE[0] / W[jd]
    want = DIMPLE[1] - DIMPLE_DEPTH
    lo, hi = 1.4, 4.0
    for _ in range(40):
        pm = (lo + hi) / 2
        y = yw[jd] - (yw[jd] - ya[jd]) / f(ta[jd], pm) * f(td, pm)
        lo, hi = (pm, hi) if y > want else (lo, pm)  # too far back: squarer
    pd = (lo + hi) / 2
    # (up over the brow it hands over to round_forehead's rows, so it meets them: no square band between)
    p = np.interp(zs, [1.515, 1.575, 1.60, 1.6372, 1.6549, 1.67], [pd, pd, pd + 0.2, 2.35, 2.15, 2.0])
    bb = (yw - ya) / f(ta, p)
    s_, c_ = np.sin(th)[None, :], np.cos(th)[None, :]
    rt = 1.0 / ((s_ / W[:, None]) ** p[:, None] + (c_ / bb[:, None]) ** p[:, None]) ** (1 / p[:, None])
    tha = np.arctan2(ta * W, yw - ya)  # the anchor's direction: nothing in front of it moves
    k = np.minimum(rt / renv, 1.0) - 1.0
    k *= smoothstep(tha[:, None], tha[:, None] + 0.22, th[None, :])
    k *= (smoothstep(1.505, 1.522, zs) * (1 - smoothstep(1.66, 1.678, zs)))[:, None]
    k = np.apply_along_axis(lambda c: gauss(c, 2.0), 0, np.apply_along_axis(lambda r: gauss(r, 1.5), 1, k))
    kd = np.interp(np.arctan2(DIMPLE[0], yw[jd] - want), th, k[jd])
    print(f"face rows: p {pd:.2f}; at the dimple's direction the row's radius x{1 + kd:.3f} "
          f"(t {td:.2f}, skin y {np.interp(td, ts, env[jd]):.4f}, sheet {DIMPLE[1]:.4f}; W {W[jd]:.4f} yw {yw[jd]:.4f})")
    # each vertex: its row's scale in its direction (bilinear on the grid), front half only
    z = np.clip(V[:, 2], zs[0], zs[-1] - 1e-6)
    jf = (z - zs[0]) / (zs[1] - zs[0]); j0 = np.clip(np.floor(jf).astype(int), 0, len(zs) - 2); a = jf - j0
    ywz = (1 - a) * yw[j0] + a * yw[j0 + 1]
    dy = V[:, 1] - ywz
    ang = np.arctan2(np.abs(V[:, 0]), -dy)
    kf = np.clip(ang / th[-1], 0, 1) * (len(th) - 1); k0 = np.clip(np.floor(kf).astype(int), 0, len(th) - 2)
    bt = kf - k0
    kv = ((1 - a) * ((1 - bt) * k[j0, k0] + bt * k[j0, k0 + 1]) + a * ((1 - bt) * k[j0 + 1, k0] + bt * k[j0 + 1, k0 + 1]))
    kv *= (dy < 0) * ((V[:, 2] > zs[0]) & (V[:, 2] < zs[-1])) * (1 - np.clip(ear * 4, 0, 1))
    V = V.copy()
    V[:, 0] *= 1 + kv
    V[:, 1] = ywz + dy * (1 + kv)
    return V


# His head sheet's side view, in this (portrait-scale) frame: the game places the head by roy_body.HEAD_M (x1.41).
# A small round button nose; the nose's top and its tip measured off the sheet's profile
NOSE_TOP = (-0.118, 1.6017)  # (y, z) where the nose leaves the bridge
NOSE_DEPTH = 0.47  # its projection, in front of the top (its length, front-on, is already his)
# his dimple's crescent, (x, z) here, top to bottom (the head sheet's front view, game x 0.097, z 1.492 down to 0.0895,
# 1.4805), and its cut: depth on his left, on his right, and the groove's half-width (m). The line is laid DIMPLE_OUT
# further out than the sheet's: the cut moves the cheek in along its normal, toward the face's middle, and the groove
# then reads front-on where the sheet draws it
DIMPLE_CURVE = [(0.0688, 1.5570), (0.0677, 1.5556), (0.0658, 1.5536), (0.0645, 1.5519), (0.0639, 1.5502), (0.0635, 1.5489)]
DIMPLE_OUT = 0.003
DIMPLE_CUT = (0.0016, 0.0008, 0.0068)  # soft: a shallow, broad crescent that catches the light, not a dent
# the lips' meeting line, here, at x 0, 0.021 and 0.036 (the head sheet's, measured front-on), what counts as a ray gone
# in between them (m deeper than the lips), and how far above and below it the pinch that closes them reaches
LIP_LINE, LIP_HOLE, LIP_PINCH = (1.5446, 1.5460, 1.5471), 0.006, 0.0025
LIP_LOWER_OUT, LIP_LOWER_FOOT = 0.0033, 0.0012  # the lower lip's top brought forward, its foot back (m)
# the tip turned up (m): the head sheet's views disagree by a few millimetres below the eyes (its front view seems shot
# from a little above), so the lift is the one that gives his profile's tip-to-lips distance (53 mm in the game's frame)
# with the lips where the front view has them; the wings' share held back; the x scale taken off
NOSE_LIFT, NOSE_WING_LAG, NOSE_NARROW = 0.0035, 0.75, 0.04
NOSE_BALL, NOSE_GROOVE_FILL = 1.3, 40  # the tip ball's widening, and smoothing passes over the grooves beside it
# how far the lips, chin and double chin sit back of the base's, by height (from the sheet's profile; >0 is back)
FACE_BACK = [(1.478, 0.0), (1.488, 0.006), (1.4967, 0.0095), (1.5024, 0.0068), (1.5081, 0.005), (1.5138, 0.0027),
             (1.5194, 0.0006), (1.5251, 0.0), (1.528, 0.0015), (1.5336, 0.0075), (1.5393, 0.0085), (1.545, 0.0085),
             (1.5506, 0.0088), (1.5563, 0.0068), (1.562, 0.0035), (1.5677, 0.0008), (1.572, 0.0)]
# and his forehead: it slopes back above the brows more than the base's (the sheet's profile; >0 is back)
FOREHEAD_BACK = [(1.615, 0.0), (1.625, 0.003), (1.634, 0.008), (1.645, 0.0092), (1.655, 0.0117), (1.665, 0.012),
                 (1.675, 0.011), (1.685, 0.008), (1.692, 0.004), (1.70, 0.001), (1.71, 0.0)]
# the back of his neck, straight and full, sloping back into his shoulders: the sheet's outline, by height
NAPE = [(1.44, 0.087), (1.4918, 0.0812), (1.4989, 0.0784), (1.506, 0.0755), (1.5131, 0.0727), (1.5202, 0.0706),
        (1.5272, 0.0691), (1.5343, 0.0677), (1.5485, 0.067), (1.5556, 0.067), (1.5627, 0.0677), (1.5698, 0.0691),
        (1.5769, 0.0713), (1.584, 0.0734), (1.5911, 0.0762)]


# The forehead's cross-section, round all the way across: front-on, his head sheet shows the bare skin ending at the
# temple edge (side-on at y -0.054..-0.060 in this frame) only 0.065..0.073 out from the middle at z 1.669..1.683,
# while the head's full width (0.085) is reached far back. Rows of the forehead as a superellipse about the widest
# point, |x/W|^p + |(y - yw)/(yw - yf)|^p = 1, keeping each row's front (the profile) and full width; p as the sheet
# needs it (2 is an ellipse; above 2 squarer: the boxy corners he saw as sharp)
FOREHEAD_P = [(1.6372, 2.6), (1.6478, 2.35), (1.6549, 2.15), (1.662, 2.0), (1.6691, 1.88), (1.6762, 1.8), (1.6833, 1.75),
              (1.6975, 1.8), (1.7187, 2.0)]


def round_forehead(V):
    zs = np.arange(1.628, 1.740, 0.002)
    W, yw, yf = [], [], []
    for z in zs:
        b = np.abs(V[:, 2] - z) < 0.0015
        i = np.argmax(np.abs(np.where(b, V[:, 0], 0.0)))
        W.append(abs(V[i, 0])); yw.append(V[i, 1])
        f = b & (np.abs(V[:, 0]) < 0.003)
        yf.append(V[f, 1].min() if f.any() else V[i, 1] - 0.09)
    W, yw, yf = gauss(np.array(W), 1.5), gauss(np.array(yw), 2.0), gauss(np.array(yf), 1.0)
    z = V[:, 2]
    Wz, ywz, bz = np.interp(z, zs, W), np.interp(z, zs, yw), np.interp(z, zs, yw - yf)
    pz = np.interp(z, [a for a, _ in FOREHEAD_P], [p for _, p in FOREHEAD_P])
    wz = smoothstep(1.6336, 1.6655, z) * (1 - smoothstep(1.712, 1.735, z))  # eased in from the brow, so no shelf
    dx, dy = V[:, 0], V[:, 1] - ywz
    r = np.hypot(dx, dy)
    u, v = np.abs(dx) / np.maximum(r, 1e-6), np.abs(dy) / np.maximum(r, 1e-6)
    rt = 1.0 / ((u / Wz) ** pz + (v / bz) ** pz) ** (1.0 / pz)
    k = 1 + wz * (dy < 0) * smoothstep(0.0, 0.01, -dy) * (rt / np.maximum(r, 1e-6) - 1)
    V = V.copy()
    V[:, 0] = dx * k
    V[:, 1] = ywz + dy * k
    return V


# The front of his neck, side-on (his head sheet's left view, in this frame): the under-chin sweeps back into a thick
# throat that stays well forward (its deepest at z 1.456, y -0.048), so the jaw flows into the neck and the shirt's
# open collar is filled. (z, front y)
THROAT = [(1.4351, -0.0555), (1.4422, -0.0518), (1.4492, -0.049), (1.4563, -0.0479), (1.4634, -0.0487),
          (1.4705, -0.0501), (1.4776, -0.0524), (1.4847, -0.0575), (1.4918, -0.0805)]


def throat(V):
    zs = np.arange(1.425, 1.50, 0.0015)
    cur = []
    for z in zs:
        b = (np.abs(V[:, 2] - z) < 0.001) & (np.abs(V[:, 0]) < 0.008)
        cur.append(V[b, 1].min() if b.any() else np.nan)
    cur = np.array(cur); ok = ~np.isnan(cur); cur = np.interp(zs, zs[ok], cur[ok])
    tgt = np.interp(zs, [z for z, _ in THROAT], [y for _, y in THROAT])
    band = smoothstep(THROAT[0][0] - 0.006, THROAT[0][0] + 0.004, zs) * (1 - smoothstep(1.486, 1.494, zs))
    need = gauss(np.maximum(cur - tgt, 0.0) * band, 2.0)  # only ever forward: it fills
    nz = np.interp(V[:, 2], zs, need, left=0.0, right=0.0)
    cz = np.interp(V[:, 2], zs, cur)
    # most at the middle of the front, easing round the sides (half by x 0.033) and to nothing at the neck's middle
    g = np.exp(-(V[:, 0] / 0.04) ** 2) * smoothstep(0.012, cz * 0.5, V[:, 1])
    V = V.copy()
    V[:, 1] -= nz * g
    return V


def profile(V, N, head, edges):
    """the head sheet's side view: the nose made a small round button, the lips and chin set back, the forehead sloped
    back, the nape filled"""
    V = V.copy()
    # the nose: its projection scaled about the plane its top stands on (the bridge, the cheeks and the lip below the
    # nose all behind that plane or outside the weight, so they stay)
    ty, tz = NOSE_TOP
    w = smoothstep(1.565, 1.5745, V[:, 2]) * (1 - smoothstep(0.022, 0.034, np.abs(V[:, 0])))
    dy = V[:, 1] - ty
    V[:, 1] += (ty + np.minimum(dy, 0) * NOSE_DEPTH + np.maximum(dy, 0) - V[:, 1]) * w
    # a round button: the wings set back a little either side of the tip, so the ball of the tip reads front-on
    for sx in (1, -1):
        V[:, 1] += 0.0018 * falloff(V, np.array([0.0175 * sx, ty - 0.004, 1.5765]), 0.0095)
    # the lips, chin and double chin: set back, the middle of the face most
    zs, bs = np.array([z for z, _ in FACE_BACK]), np.array([b for _, b in FACE_BACK])
    wx = 1 - smoothstep(0.02, 0.058, np.abs(V[:, 0]))
    wf = smoothstep(-0.06, -0.09, V[:, 1])
    V[:, 1] += np.interp(V[:, 2], zs, bs, left=0.0, right=0.0) * wx * wf
    zs, bs = np.array([z for z, _ in FOREHEAD_BACK]), np.array([b for _, b in FOREHEAD_BACK])
    wx = 1 - smoothstep(0.035, 0.085, np.abs(V[:, 0]))
    wf = smoothstep(-0.04, -0.07, V[:, 1])
    V[:, 1] += np.interp(V[:, 2], zs, bs, left=0.0, right=0.0) * wx * wf
    # the nape: each row's back brought out to the sheet's (never in), the move fading round the sides
    zs, ys = np.array([z for z, _ in NAPE]), np.array([y for _, y in NAPE])
    rows = np.arange(zs[0], zs[-1] + 0.02, 0.003)
    cur = np.array([V[m, 1].max() if m.any() else 0.0
                    for m in ((np.abs(V[:, 0]) < 0.02) & (np.abs(V[:, 2] - z) < 0.002) for z in rows)])
    need = gauss(np.maximum(np.interp(rows, zs, ys) - gauss(cur, 1.5), 0.0), 2.0)
    need *= 1 - smoothstep(zs[-1] - 0.01, zs[-1] + 0.012, rows)
    d = np.interp(V[:, 2], rows, need)
    c = np.interp(V[:, 2], rows, cur)
    g = np.clip(V[:, 1] / np.maximum(c, 1e-3), 0, 1) ** 1.6
    V[:, 1] += d * g
    return V
