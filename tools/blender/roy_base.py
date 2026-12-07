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
EAR_Z, EAR_HEIGHT, EAR_TUCK = 1.557, 0.057, 0.5  # his ears: bottom, height; how far they fold in
EYE_IN = 0.0055  # then moved in: the base's openings sit outboard of its eyeballs; his are centred on x = ±0.0395
LID_UPPER, LID_LOWER = 3.5, 5.5  # degrees the lids close over the ball

# his front silhouette (skin), half-widths by height, measured off the portrait
# front-on, his skin's outline (half-width) by height. Above z 1.67 the skull sits inside the hair's outline by the
# hair's depth there (a few mm on the sides, more toward the top)
SILHOUETTE = [(1.71, 0.0585), (1.70, 0.0695), (1.69, 0.0768), (1.68, 0.0815), (1.673, 0.0838), (1.65, 0.0856),
              (1.62, 0.086), (1.585, 0.0862), (1.56, 0.0852), (1.551, 0.0838), (1.538, 0.0812), (1.525, 0.0768),
              (1.518, 0.0762), (1.512, 0.0764), (1.506, 0.0762), (1.4996, 0.0752), (1.4932, 0.0732), (1.4868, 0.0715),
              (1.478, 0.0695), (1.466, 0.0675)]  # the jowls stay wide to the chin; below, his thick neck, tapering a little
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
        ang = (-math.radians(LID_UPPER) * up + math.radians(LID_LOWER) * (1 - up)) * w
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
        V[:, 0] = np.where(m, side * x_root + (V[:, 0] - side * x_root) * (1 - (1 - EAR_TUCK) * w), V[:, 0])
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
    V = fit_sides(V, ears2 < 0.05, passes=2)
    set_co(head, V)
    for z in (1.66, 1.62, 1.58, 1.551, 1.538, 1.525, 1.512, 1.5, 1.47):
        b = (ears2 < 0.05) & (np.abs(V[:, 2] - z) < 0.0015)
        log(f"silhouette z {z}: {np.abs(V[b, 0]).max():.4f} (target {np.interp(z, *SIL):.4f})")
    for e in eyes:
        bpy.data.objects.remove(e)
    return head, [Vector(c) for c in ec], R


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
    # the mouth: wider (his corners are at x = ±0.0405)
    widen(0.0, 1.548, 0.05, 1.12, aniso=(1.3, 1.0, 0.5))
    # the smile: the corners drawn up and back into the cheeks, the cheeks lifted and full
    move(0.036, 1.546, 0.017, (0.0012, 0.0018, 0.0085), aniso=(1.2, 1.0, 0.9))  # his smile lifts the corners ~3 mm
    push(0.056, 1.556, 0.052, 0.0115, aniso=(1.0, 1.0, 1.1))  # one broad fullness: two pushes leave a saddle that reads as a dent
    move(0.047, 1.566, 0.024, (0.0006, -0.0032, 0.0016))  # the apples of his cheeks, lifted by the smile
    push(0.066, 1.578, 0.026, 0.002)  # and no hollow under the cheekbone
    # fuller lips
    #   (moved forward, not along their normals: pushed along the normals, the lips cross where they meet)
    move(0.0, 1.5535, 0.021, (0.0, -0.0034, 0.0), aniso=(1.8, 1.0, 0.45))
    move(0.0, 1.5515, 0.02, (0.0, -0.0022, 0.0), aniso=(1.9, 1.0, 0.28))  # the upper lip's own roll, under the bow
    move(0.0, 1.5395, 0.022, (0.0, -0.0058, 0.0), aniso=(1.6, 1.0, 0.55))
    # a round, slightly prominent chin, broad; the soft crease under the lower lip
    push(0.0, 1.508, 0.026, 0.003, aniso=(1.4, 1.0, 1.0))
    move(0.0, 1.506, 0.03, (0.0, -0.0065, 0.0), aniso=(1.4, 1.0, 1.0))
    widen(0.0, 1.505, 0.04, 1.12)
    push(0.0, 1.5275, 0.016, -0.0009, aniso=(1.8, 1.0, 0.35))
    # a soft round jaw with no corner, flowing into a full double chin and his thick neck
    push(0.058, 1.508, 0.032, 0.0045)
    for sx in (1, -1):
        V += S.N * (0.0035 * falloff(S.V, np.array([0.045 * sx, -0.05, 1.49]), 0.03))[:, None]
    V += S.N * (0.0065 * falloff(S.V, np.array([0.0, -0.075, 1.487]), 0.034, aniso=(1.4, 1.0, 0.8)))[:, None]
    # soft dimples: shallow crescents curving round the mouth corners, built from overlapping gentle dabs (no pit, no
    # scratch)
    for x, z in ((0.0505, 1.5575), (0.0545, 1.5515), (0.0562, 1.5455), (0.0552, 1.5395), (0.0522, 1.5345)):
        push(x, z, 0.0068, -0.00055)
    set_co(head, V)
