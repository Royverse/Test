# Roy for Cape Town (Royverse/cape-town-simulation): the same HIGH model as the fighter's (his face, hair, glasses and
# clothes), restyled for that world and baked for its people system. build_roy.py --target ct runs it.
#
#   PROPORTIONS  STRIKELIGHT draws him as his turnaround sheet does: a big head on a short body (about five heads tall).
#                Cape Town's people are drawn true to life (about seven and a half heads), so here the HIGH model is
#                warped before anything is baked: the legs longer, the head smaller (about 0.27 m chin to the top of his
#                hair, 1.86 m in all) with the whole face scaled as one and the neck narrowing up into the jaw, the arms
#                out to Cape Town's rest pose (45 degrees off vertical), the sleeves and shoulder caps closer, the shirt
#                flatter over his middle. His face, his build and his clothes are his own; only the cartoon's
#                proportions go.
#   HANDS        open, relaxed, every finger its own (roy_body.HANDS = "open"), with finger bones: Cape Town's people
#                wave, point and carry things.
#   LOW          one low model a piece (the shirt, the jeans, the belt, the shoes, the forearms and hands, the head, the
#                hair, the collar, the glasses), each decimated from its own high and baked only from its own highs, so
#                no piece's colour spills onto the next; about 60k triangles, one character in a city.
#   BAKES        one 2048 atlas, texels shared out by each piece's real area (his face and hands the most): colour (with
#                contact shading), normals, roughness, and the regions Cape Town's shader reads: skin, hair and metal.
#   RIG          Cape Town's skeleton (src/actors/animator.js: hips .. head, eyes and lids, the arms and legs, four
#                fingers and a thumb a hand), his joints warped with him.
#   EXPORT       roy.mesh in Cape Town's own people format (see write_mesh below) and the maps as PNG, into --out
#                (build/roy_ct/out): Cape Town's tools/import_roy.mjs checks the mesh, makes the maps WebP and puts
#                them in its public/data/people (its docs/roy.md).
import gzip
import json
import math
import os
import struct

import bmesh
import bpy
import numpy as np
from mathutils import Matrix, Vector

from common import apply_mods, obj_select, tri_count, new_image, bake, log
import roy_body as RB
import roy_game as RG

# ---------------------------------------------------------------- proportions
# heights on the sheet -> heights in Cape Town (m): the shoes as they are, the legs half as long again, the torso a
# little shorter (he stays broad: only the cartoon's long body goes), the neck as it is; above the chin the head is
# scaled by HEAD_S about the chin
Z_KNOTS = ((0.0, 0.0), (0.17, 0.17), (0.60, 0.90), (1.30, 1.455), (1.413, 1.592))  # (the shoes, to their collars, as they are)
HEAD_S = 0.81  # (a big man's head: smaller than the sheet's, not a slim one's)
HEAD_TOP = 1.445  # anything wholly above this (the hair, the glasses, the eyes) takes the head's scale whole
# the head's scale fades in through the neck, up to the jaw line: from the underside of the chin (its front at y, its
# underside at z on the sheet), rising toward the back as the jaw does (0.45 m a metre) to HEAD_TOP at the nape. The
# whole face, chin and jaw too, is scaled as one, so the jaw is never left wider than the cheeks above it; the neck
# narrows from the collar up into the jaw.
JAW = (-0.12, 1.395, 0.45)
HEAD_FADE = 0.055
# the shirt sits flatter over his middle (a shirt that fits, a man standing tall): how far the front leads the line from
# the belt's front to the chest's (z, y on the sheet) is cut to BELLY_K of itself; the belt, the arms and the back as
# they are
BELLY = ((0.84, -0.190), (1.30, -0.128))
BELLY_K = 0.6
NECK_R = (0.17, 0.26)  # ... for the collar and the shirt round the neck too (out to here from the neck's axis)
ARM_OPEN = math.radians(10)  # 35 degrees off vertical -> Cape Town's 45
SLEEVE_K = 0.84  # the sleeves closer to the arm (roy_body.SLEEVE_K: built so, not warped)
SHOULDER_K, SHOULDER_DROP = 0.9, 0.007  # ... and the shoulders' caps with them, a little in and down (roy_body)
# the forearms a touch slimmer about the arm's axis: along the arm (m from the shoulder) -> scale
SLIM = ((0.0, 1.0), (0.36, 1.0), (0.42, 0.95), (0.54, 0.95), (0.6, 1.0))


def _zmap_table():
    """the height map as a table: slopes from the knots, softened (a Gaussian, 3 cm) so no fold or kink shows where
    one stretch meets the next, then summed back up"""
    z = np.arange(-0.1, 2.2, 0.0005)
    k = np.array(Z_KNOTS)
    slope = np.full(len(z), HEAD_S)
    for (z0, n0), (z1, n1) in zip(k[:-1], k[1:]):
        slope[(z >= z0) & (z < z1)] = (n1 - n0) / (z1 - z0)
    slope[z < 0] = 1.0
    sig = 0.03 / 0.0005
    g = np.exp(-0.5 * (np.arange(-4 * sig, 4 * sig + 1) / sig) ** 2); g /= g.sum()
    pad = len(g) // 2
    s = np.convolve(np.pad(slope, pad, mode="edge"), g, mode="valid")
    zz = np.concatenate([[0.0], np.cumsum((s[1:] + s[:-1]) / 2 * 0.0005)])
    zz -= np.interp(0.0, z, zz)
    return z, zz


ZT = _zmap_table()


def zmap(z):
    return np.interp(z, ZT[0], ZT[1])


def ss(e0, e1, x):
    t = np.clip((x - e0) / (e1 - e0), 0.0, 1.0)
    return t * t * (3 - 2 * t)


CHIN = np.array([0.0, RB.J["head"][1], 1.413])


def head_map(P):
    """the head, scaled about the chin and lifted with it"""
    c2 = CHIN.copy(); c2[2] = zmap(CHIN[2])
    return c2 + (P - CHIN) * HEAD_S


def arm_frame(s):
    sx = 1 if s == "L" else -1
    sh = np.array(RB.J[f"shoulder.{s}"])
    d = np.array(RB.ARM_DIR) * np.array([sx, 1, 1])
    R = np.array(Matrix.Rotation(-ARM_OPEN * sx, 3, "Y"))
    if (R @ d)[0] * sx < d[0] * sx:  # (whichever way opens the arm away from his side)
        R = R.T
    return sx, sh, d, R


def arm_map(P, s, slim=True):
    sx, sh, d, R = arm_frame(s)
    q = P - sh
    along = q @ d
    perp = q - along[:, None] * d
    if slim:
        k = np.interp(along, [a for a, _ in SLIM], [b for _, b in SLIM])
        q = along[:, None] * d + perp * k[:, None]
    sh2 = sh.copy(); sh2[2] = zmap(sh[2])
    return sh2 + q @ R.T


def arm_weight(P, s):
    sx, sh, d, R = arm_frame(s)
    q = P - sh
    along = q @ d
    perp = np.linalg.norm(q - along[:, None] * d, axis=1)
    return ss(-0.03, 0.06, along) * ss(0.25, 0.285, P[:, 0] * sx) * (1 - ss(0.12, 0.16, perp))


def head_weight(P):
    """how much of the head's scale a point takes: 0 below the neck's fade, 1 from the jaw line up"""
    zj = np.minimum(JAW[1] + np.maximum(0.0, P[:, 1] - JAW[0]) * JAW[2], HEAD_TOP - 0.005)
    return ss(zj - HEAD_FADE, zj - 0.005, P[:, 2])


def belly(P):
    """how far (m, toward the back) the front of his middle moves in"""
    (z0, y0), (z1, y1) = BELLY
    d = (y0 + (P[:, 2] - z0) / (z1 - z0) * (y1 - y0)) - P[:, 1]  # (ahead of the line: the front is -y)
    lead = 0.5 * (d + np.sqrt(d * d + 0.008 ** 2)) - 0.004  # (a soft max(0, d): no crease where the front meets the line)
    w = ss(0.80, 0.86, P[:, 2]) * (1 - ss(1.26, 1.34, P[:, 2])) * (1 - ss(0.22, 0.30, np.abs(P[:, 0])))
    return np.maximum(lead, 0.0) * (1 - BELLY_K) * w


def warp_points(P, head_part=False):
    """world points (n, 3) -> Cape Town's proportions"""
    T = P.copy(); T[:, 2] = zmap(P[:, 2]); T[:, 1] += belly(P)
    for s in ("L", "R"):
        w = arm_weight(P, s)
        if w.any():
            i = w > 0
            T[i] = T[i] * (1 - w[i, None]) + arm_map(P[i], s) * w[i, None]
    wh = head_weight(P)
    if not head_part:
        rho = np.hypot(P[:, 0], P[:, 1] - RB.NECK_C[1])
        wh = wh * (1 - ss(*NECK_R, rho))
    if wh.any():
        i = wh > 0
        T[i] = T[i] * (1 - wh[i, None]) + head_map(P[i]) * wh[i, None]
    return T


def _world(o):
    me = o.data
    co = np.empty(len(me.vertices) * 3); me.vertices.foreach_get("co", co)
    M = np.array(o.matrix_world)
    return co.reshape(-1, 3) @ M[:3, :3].T + M[:3, 3], M


def keep_rest(objs):
    """the materials draw their patterns (the shirt's open neck, the pocket, the belt's stitching, the denim's twill, the
    pores) from object coordinates: each mesh keeps its own as they were before the warp (the attribute ct_rest), and
    every material that reads them reads that instead, so the patterns stay where they were on the clothes"""
    mats = set()
    for o in objs:
        if o.type != "MESH":
            continue
        me = o.data
        co = np.empty(len(me.vertices) * 3, np.float32); me.vertices.foreach_get("co", co)
        a = me.attributes.get("ct_rest") or me.attributes.new("ct_rest", "FLOAT_VECTOR", "POINT")
        a.data.foreach_set("vector", co)
        mats |= {s.material for s in o.material_slots if s.material}
    not_mesh = {s.material for o in bpy.data.objects if o.type != "MESH" for s in o.material_slots if s.material}
    n = 0
    for m in mats - not_mesh:
        nt = m.node_tree
        for tc in [x for x in (nt.nodes if nt else ()) if x.type == "TEX_COORD"]:
            links = list(tc.outputs["Object"].links)
            if not links:
                continue
            at = nt.nodes.new("ShaderNodeAttribute"); at.attribute_type = "GEOMETRY"; at.attribute_name = "ct_rest"
            for lk in links:
                nt.links.new(at.outputs["Vector"], lk.to_socket); n += 1
    log("ct_rest: patterns pinned in", len(mats - not_mesh), "materials,", n, "links")


def proportions(head_objs, body):
    """warp the HIGH model (and his joints) to Cape Town's proportions, in place"""
    # (the game's low collar is built here, onto the shirt as the sheet has it, and warped with everything else: built
    # after, it would be laid where the unwarped collar was)
    low_collar = RB.collar(body["shirt"], low=True); low_collar.hide_render = True
    body["collar_low"] = low_collar
    keep_rest(list(head_objs) + list(body.values()))
    hm = Matrix.Translation(Vector(head_map(CHIN[None])[0])) @ Matrix.Scale(HEAD_S, 4) @ Matrix.Translation(-Vector(CHIN))
    for o in head_objs:
        if o.type == "MESH":
            P, M = _world(o)
            if P[:, 2].min() < HEAD_TOP:  # the head's skin: down through the neck into the collar
                Q = warp_points(P, head_part=True)
                Mi = np.linalg.inv(M)
                o.data.vertices.foreach_set("co", (Q @ Mi[:3, :3].T + Mi[:3, 3]).ravel())
                o.data.update()
                continue
        o.matrix_world = hm @ o.matrix_world  # (the eyes, the hair, the glasses: rigid, all above the neck)
    for k, o in body.items():
        if o.type != "MESH":
            o.matrix_world = Matrix.Translation((0, 0, float(zmap(o.matrix_world.translation.z)) - o.matrix_world.translation.z)) @ o.matrix_world
            continue
        P, M = _world(o)
        Q = warp_points(P)
        Mi = np.linalg.inv(M)
        o.data.vertices.foreach_set("co", (Q @ Mi[:3, :3].T + Mi[:3, 3]).ravel())
        o.data.update()
    # his joints, the same way: the arm's wholly with the arm, the head's with the head
    arm = ("shoulder", "elbow", "wrist", "handTip")
    J2 = {}
    for k, v in RB.J.items():
        p = np.array([v])
        name, _, s = k.partition(".")
        if s and (name in arm or name[:1] in "ft" and name[1:2].isdigit()):
            q = arm_map(p, s, slim=False)[0]
        elif k in ("head", "headTop"):
            q = head_map(p)[0]
        else:
            q = p[0].copy(); q[2] = zmap(p[0][2])
        J2[k] = tuple(float(x) for x in q)
    RB.J.clear(); RB.J.update(J2)
    log("Cape Town proportions: top of the hair", round(J2["headTop"][2], 3), "m; hips", round(J2["root"][2], 3),
        "; shoulders", round(J2["shoulder.L"][2], 3), "; chin", round(float(zmap(1.413)), 3))


# ---------------------------------------------------------------- look-dev
def lookdev(path, render, lights, quick):
    """the figure whole (front, side, back, three-quarter), with a person's silhouette beside him for scale, and the head
    close from the front and three-quarter"""
    lights()
    base = path[:-4]
    s = 1 if quick else 2
    smp = 16 if quick else 40
    zc = 0.93
    res = (520 * s, 640 * s)  # (2.04 m tall, 1.66 m across: his hands out at 45 degrees fit)
    render(base + "_cfront.png", (0, -8.0, zc), (0, 0, zc), ortho=1.66, res=res, samples=smp)
    render(base + "_cside.png", (-8.0, 0.0, zc), (0, 0, zc), ortho=1.66, res=res, samples=smp)
    render(base + "_cback.png", (0, 8.0, zc), (0, 0, zc), ortho=1.66, res=res, samples=smp)
    render(base + "_c34.png", (-3.3, -5.6, 1.35), (0, 0, 0.95), res=res, samples=smp)
    hz = RB.J["head"][2] + 0.11
    render(base + "_chead.png", (0, -6.0, hz), (0, 0, hz), ortho=0.36, res=(400 * s, 400 * s), samples=smp)
    render(base + "_chead34.png", (-0.75, -1.3, hz + 0.05), (0, 0, hz), res=(400 * s, 400 * s), samples=smp)
    hc = (Vector(RB.J["wrist.R"]) + Vector(RB.J["handTip.R"])) / 2
    render(base + "_chand.png", (hc.x - 0.3, hc.y - 1.2, hc.z + 0.1), tuple(hc), res=(360 * s, 360 * s), samples=smp)


# ---------------------------------------------------------------- the low model
BUDGET = {"shirt": 15000, "jeans": 9000, "belt": 1600, "shoes": 3600, "arms": 9000, "head": 16000, "hair": 5000,
          "frame": 900}
# each piece of clothing is its own low, decimated from its own high and baked from it alone (and its details): one
# remeshed shell, smoother than the clothes under it, sent the bake's rays across from one piece to the next (the
# shirt's white on the belt's edge, the soles' navy blotched over the uppers)
LOWS = {  # low: (the highs decimated into it, the highs it is baked from, left out of its normals, left out of its shading)
    "shirt": (("shirt",), ("shirt", "shirt_det", "buttons"), ("buttons",), ("shirt_det", "buttons")),
    "jeans": (("jeans",), ("jeans",), (), ()),
    "belt": (("belt",), ("belt", "loops", "buckle"), ("buckle",), ("loops", "buckle")),
    "shoes": (("shoes", "midsoles", "outsoles"), ("shoes", "midsoles", "outsoles"), (), ()),
    "arms": (("skin",), ("skin", "watch", "watch_face"), ("watch", "watch_face"), ("watch", "watch_face")),
}
AO_K = 0.3  # contact shading in the colour, lighter than the fighter's: Cape Town's light adds its own (masks R)
SMOOTH_UV = {"shirt": 12, "jeans": 12, "belt": 6, "shoes": 12, "arms": 40}  # (projected from a smoothed copy: see unwrap)
# texels per metre, relative: his face and hands are what people look at; the jeans are a plain field of twill
DENSITY = {"shirt": 1.0, "jeans": 0.8, "belt": 1.1, "shoes": 1.2, "arms": 1.4, "head": 2.6, "hair": 1.3, "collar": 1.1,
           "frame": 0.6}


def merge_islands(o, keep=10):
    """fold the projection's crumbs (islands of a few faces, where the surface turns past the angle limit: the creases
    of the nose, the ears, the lips, between the fingers) into the neighbour they share the most edges with, laid out as
    that neighbour's projection lays it (an affine fit of its 3D points to its UVs), its shared corners on the
    neighbour's own UVs so no seam is left. Each crumb would otherwise take a margin all round in the atlas: a thousand
    of them took a quarter of it. A crumb that would fold over or vanish in its neighbour's projection is left as it is."""
    me = o.data
    nl = len(me.loops)
    uvd = me.uv_layers.active.data
    uv = np.empty(nl * 2); uvd.foreach_get("uv", uv); uv = uv.reshape(-1, 2)
    lv = np.empty(nl, np.int64); me.loops.foreach_get("vertex_index", lv)
    co = np.empty(len(me.vertices) * 3); me.vertices.foreach_get("co", co); co = co.reshape(-1, 3)
    faces = [list(p.loop_indices) for p in me.polygons]
    area3 = np.array([p.area for p in me.polygons])
    # islands: faces joined across an edge whose two ends have the same UVs on both sides
    parent = list(range(len(faces)))

    def find(a):
        while parent[a] != a:
            parent[a] = parent[parent[a]]; a = parent[a]
        return a
    by_uv_edge, by_edge = {}, {}
    for f, ls in enumerate(faces):
        for i in range(len(ls)):
            a, b_ = ls[i], ls[(i + 1) % len(ls)]
            va, vb = lv[a], lv[b_]
            ua, ub = tuple(np.round(uv[a], 6)), tuple(np.round(uv[b_], 6))
            ek = (va, vb) if va < vb else (vb, va)
            by_edge.setdefault(ek, []).append(f)
            by_uv_edge.setdefault(ek + ((ua, ub) if va < vb else (ub, ua)), []).append(f)
    for fs in by_uv_edge.values():
        for f in fs[1:]:
            ra, rb = find(fs[0]), find(f)
            if ra != rb:
                parent[ra] = rb
    isl = np.array([find(f) for f in range(len(faces))])
    members = {}
    for f, i in enumerate(isl):
        members.setdefault(i, []).append(f)
    nbr = {}  # face -> faces across its edges
    for fs in by_edge.values():
        for f in fs:
            nbr.setdefault(f, []).extend(g for g in fs if g != f)

    def signed(ls, U):
        u = U[ls]
        return 0.5 * (np.dot(u[:, 0], np.roll(u[:, 1], -1)) - np.dot(u[:, 1], np.roll(u[:, 0], -1)))
    fits = {}

    def fit(i):
        if i not in fits:
            ls = [l for f in members[i] for l in faces[f]]
            X = np.c_[co[lv[ls]], np.ones(len(ls))]
            A = np.linalg.lstsq(X, uv[ls], rcond=None)[0]
            sa = np.array([signed(faces[f], uv) for f in members[i]])
            dens = np.median(np.abs(sa) / np.maximum(area3[members[i]], 1e-12))
            vmap = {lv[l]: uv[l] for l in ls}
            fits[i] = (A, 1.0 if sa.sum() >= 0 else -1.0, dens, vmap)
        return fits[i]
    merged = kept = 0
    for i in sorted(members, key=lambda k: len(members[k])):
        if i not in members or len(members[i]) >= keep:
            continue
        own = set(members[i])
        count = {}
        for f in own:
            for g in nbr.get(f, ()):
                j = isl[g]
                if j != i:
                    count[j] = count.get(j, 0) + 1
        # (a whole island's projection first, the one it shares the most edges with; another crumb's only if none takes it)
        for j, _ in sorted(count.items(), key=lambda t: (len(members[t[0]]) < keep, -t[1])):
            A, sign, dens, vmap = fit(j)
            new = {}
            for f in own:
                for l in faces[f]:
                    v = lv[l]
                    new[l] = vmap[v] if v in vmap else np.r_[co[v], 1.0] @ A
            U = uv.copy()
            for l, u in new.items():
                U[l] = u
            ok = all(signed(faces[f], U) * sign > 0.15 * dens * area3[f] for f in own)
            if not ok:
                continue
            for l, u in new.items():
                uv[l] = u; vmap[lv[l]] = u
            for f in own:
                isl[f] = j
            members[j].extend(own); del members[i]
            merged += 1
            break
        else:
            kept += 1
    uvd.foreach_set("uv", uv.ravel())
    left = sum(1 for m in members.values())
    log(f"uv {o.name}: {merged} crumbs folded into their neighbours, {kept} left; {left} islands")


def uv_density(o, k):
    """scale the object's islands so a texel covers the same area of him everywhere (times k): a smart projection
    fills the unit square with whatever it unwraps, so the belt would get as many texels as the whole shirt"""
    me = o.data
    uv = np.empty(len(me.loops) * 2); me.uv_layers.active.data.foreach_get("uv", uv); uv = uv.reshape(-1, 2)
    uv_area = area = 0.0
    for p in me.polygons:
        ls = list(p.loop_indices)
        u = uv[ls]
        uv_area += 0.5 * abs(np.dot(u[:, 0], np.roll(u[:, 1], -1)) - np.dot(u[:, 1], np.roll(u[:, 0], -1)))
        area += p.area
    s = k * math.sqrt(area / max(uv_area, 1e-12))
    me.uv_layers.active.data.foreach_set("uv", ((uv - 0.5) * s + 0.5).ravel())
    return area, uv_area


def drop_specks(o, keep=8):
    """the remesh leaves a few loose specks of hair standing off the scalp: each would be an island of its own"""
    bm = bmesh.new(); bm.from_mesh(o.data)
    seen, gone = set(), []
    for f in bm.faces:
        if f.index in seen:
            continue
        part, stack = [], [f]
        seen.add(f.index)
        while stack:
            g = stack.pop(); part.append(g)
            for e in g.edges:
                for h in e.link_faces:
                    if h.index not in seen:
                        seen.add(h.index); stack.append(h)
        if len(part) < keep:
            gone += part
    bmesh.ops.delete(bm, geom=gone, context="FACES")
    bm.to_mesh(o.data); bm.free()
    log(f"{o.name}: {len(gone)} faces of loose specks dropped")


def build_lows(skin, hair, frame, body):
    lows = {}
    for k, (parts, *_) in LOWS.items():
        n = sum(len(body[p].data.polygons) for p in parts)
        objs = [RG.decimate(RG.dup(body[p], f"_ct.{p}"), max(200, BUDGET[k] * len(body[p].data.polygons) // n)) for p in parts]
        lows[k] = RG.join(objs, f"RoyCT.{k}") if len(objs) > 1 else objs[0]
        lows[k].name = f"RoyCT.{k}"
    head = RG.dup(skin, "RoyHeadLow")
    u = head.modifiers.new("unsub", "DECIMATE"); u.decimate_type = "UNSUBDIV"; u.iterations = 1
    apply_mods(head)
    RG.decimate(head, BUDGET["head"])
    hl = RG.remesh(RG.dup(hair, "RoyHairLow"), 0.0035)
    RG.hair_onto_scalp(hl, head)
    RG.decimate(hl, BUDGET["hair"])
    drop_specks(hl)
    col = body.pop("collar_low"); col.hide_render = False
    fr = RG.decimate(RG.dup(frame, "RoyFrameLow"), BUDGET["frame"])
    log("LOW", {k: tri_count(o) for k, o in lows.items()}, "collar", tri_count(col), "head", tri_count(head),
        "hair", tri_count(hl), "glasses", tri_count(fr))
    for k, o in lows.items():
        RG.unwrap(o, 1.0, 66, smooth=SMOOTH_UV[k])
    # (the head projected from a smoothed copy too: its decimated triangles, projected as they are, shatter into
    # thousands of islands, each a seam and a margin)
    RG.unwrap(head, 1.0, 66, smooth=10); RG.unwrap(hl, 1.0, 70, smooth=20)
    RG.unwrap(col, 1.0, 66); RG.unwrap(fr, 1.0, 66)
    for k, o in (*lows.items(), ("head", head), ("hair", hl), ("collar", col), ("frame", fr)):
        merge_islands(o)
        a, ua = uv_density(o, DENSITY[k])
        log(f"uv {k}: {a:.3f} m2, {len(o.data.polygons)} faces")
    for o in (*lows.values(), head, hl, col, fr):
        obj_select([o]); bpy.ops.object.shade_smooth()
    return lows, head, hl, col, fr


# ---------------------------------------------------------------- Cape Town's skeleton
def ct_bones():
    """(name, head, tail, parent): Cape Town's bones that bend him, on his joints (bone heat needs a tail; Cape Town's
    bones are points: each is its head)"""
    V = lambda k: Vector(RB.J[k])
    b = [("hips", V("root"), V("spine"), None), ("spine", V("spine"), V("chest"), "hips"),
         ("chest", V("chest"), V("neck"), "spine"), ("neck", V("neck"), V("head"), "chest"),
         ("head", V("head"), V("headTop"), "neck")]
    for s in "LR":
        b += [(f"clav{s}", V(f"clav.{s}"), V(f"shoulder.{s}"), "chest"),
              (f"upperArm{s}", V(f"shoulder.{s}"), V(f"elbow.{s}"), f"clav{s}"),
              (f"foreArm{s}", V(f"elbow.{s}"), V(f"wrist.{s}"), f"upperArm{s}"),
              (f"hand{s}", V(f"wrist.{s}"), (V(f"f1a.{s}") + V(f"f2a.{s}")) / 2, f"foreArm{s}")]
        for i in range(4):
            a, bb, c, d = (V(f"f{i}{k}.{s}") for k in "abcd")
            b += [(f"f{i}a{s}", a, bb, f"hand{s}"), (f"f{i}b{s}", bb, c, f"f{i}a{s}"), (f"f{i}c{s}", c, d, f"f{i}b{s}")]
        t = [V(f"t{k}.{s}") for k in "0123"]
        b += [(f"t0{s}", t[0], t[1], f"hand{s}"), (f"t1{s}", t[1], t[2], f"t0{s}"), (f"t2{s}", t[2], t[3], f"t1{s}")]
        b += [(f"thigh{s}", V(f"hip.{s}"), V(f"knee.{s}"), "hips"), (f"shin{s}", V(f"knee.{s}"), V(f"ankle.{s}"), f"thigh{s}"),
              (f"foot{s}", V(f"ankle.{s}"), V(f"toe.{s}"), f"shin{s}"), (f"toe{s}", V(f"toe.{s}"), V(f"toeTip.{s}"), f"foot{s}")]
    return b


def make_rig():
    rig = bpy.data.objects.new("RoyCTRig", bpy.data.armatures.new("RoyCTRig"))
    bpy.context.scene.collection.objects.link(rig)
    obj_select([rig]); bpy.ops.object.mode_set(mode="EDIT")
    eb = rig.data.edit_bones
    B = ct_bones()
    for name, h, t, _ in B:
        e = eb.new(name); e.head = h; e.tail = t
    for name, h, t, parent in B:
        if parent:
            eb[name].parent = eb[parent]
    bpy.ops.object.mode_set(mode="OBJECT")
    return rig


def weight_body(shell, rig):
    """bone heat; a vertex it missed takes its nearest bone"""
    obj_select([shell, rig], rig)
    bpy.ops.object.parent_set(type="ARMATURE_AUTO")
    B = ct_bones()

    def seg(p, a, b):
        ab = b - a
        t = max(0.0, min(1.0, (p - a).dot(ab) / max(ab.length_squared, 1e-9)))
        return (p - (a + ab * t)).length
    groups = {g.name: g for g in shell.vertex_groups}
    for n, *_ in B:
        if n not in groups:
            groups[n] = shell.vertex_groups.new(name=n)
    missed = 0
    for v in shell.data.vertices:
        if not any(g.weight > 1e-4 for g in v.groups):
            groups[min(B, key=lambda b: seg(v.co, b[1], b[2]))[0]].add([v.index], 1.0, "REPLACE"); missed += 1
    log("rigged:", missed, "of", len(shell.data.vertices), "body vertices given to their nearest bone")
    if missed > 0.03 * len(shell.data.vertices):
        raise SystemExit("roy_ct: bone heat failed on the body (too many unweighted vertices)")


# ---------------------------------------------------------------- bakes
def class_bake(parts, size):
    """what each texel is made of, from the high parts' own objects: R skin, G hair, B metal (an emission bake, each
    source's materials swapped for a flat colour for it)"""
    cls = {}
    for o, c in parts["classes"]:
        cls[o] = c
    mats = {}
    def emit(c):
        if c not in mats:
            m = bpy.data.materials.new(f"_cls{c}"); m.use_nodes = True
            nt = m.node_tree; nt.nodes.clear()
            e = nt.nodes.new("ShaderNodeEmission"); e.inputs["Color"].default_value = (*c, 1); e.inputs["Strength"].default_value = 1
            out = nt.nodes.new("ShaderNodeOutputMaterial"); nt.links.new(e.outputs[0], out.inputs[0])
            mats[c] = m
        return mats[c]
    saved = []
    srcs = {o for _, sources, *_ in parts["atlas"] for o in sources}
    for o in srcs:
        saved.append((o, [s.material for s in o.material_slots]))
        for s in o.material_slots:
            s.material = emit(cls.get(o, (0.0, 0.0, 0.0)))
    img = new_image("roy_class", size, alpha=True, color=(0, 0, 0, 0)); img.colorspace_settings.name = "Non-Color"
    for i, (low, sources, *_) in enumerate(parts["atlas"]):
        bake(low, img, "EMIT", samples=1, selected_to_active=True, sources=sources, extrusion=0.02, margin=4, clear=i == 0)
    for o, ms in saved:
        for s, m in zip(o.material_slots, ms):
            s.material = m
    cover = RG.pixels(img)[..., 3] > 0.5  # (the islands themselves: the bake's margin round them keeps alpha 0)
    RG.fill_gaps(img)
    return RG.pixels(img), cover


def fill_from(a, keep):
    """push-pull: texels outside `keep` take the values of the nearest texels inside it (a (h, w) or (h, w, c) array;
    a power of two square)"""
    flat = a.ndim == 2
    c = (a[..., None] if flat else a).astype(np.float64)
    m = keep.astype(np.float64)
    levels = [(c * m[..., None], m)]
    while levels[-1][1].shape[0] > 1:
        cc, k = levels[-1]
        h, w = k.shape
        levels.append((cc.reshape(h // 2, 2, w // 2, 2, -1).sum((1, 3)), k.reshape(h // 2, 2, w // 2, 2).sum((1, 3))))
    cc, k = levels[-1]
    col = cc / np.maximum(k, 1e-12)[..., None]
    for cc, k in reversed(levels[:-1]):
        up = np.repeat(np.repeat(col, 2, 0), 2, 1)
        col = np.where(k[..., None] > 0, cc / np.maximum(k, 1e-12)[..., None], up)
    out = np.where(keep[..., None], c, col)
    return out[..., 0] if flat else out


def down2(a):
    h, w = a.shape[:2]
    return a.reshape(h // 2, 2, w // 2, 2, *a.shape[2:]).mean((1, 3))


def save_rgba(px, path, srgb):
    """an (h, w, 4) float array (rows bottom-up, as Blender's) to a PNG"""
    h, w = px.shape[:2]
    img = bpy.data.images.new(os.path.basename(path), w, h, alpha=True)
    img.colorspace_settings.name = "sRGB" if srgb else "Non-Color"
    img.pixels.foreach_set(np.clip(px, 0, 1).astype(np.float32).ravel())
    img.filepath_raw = path; img.file_format = "PNG"; img.save()


# ---------------------------------------------------------------- export: Cape Town's mesh format
def to_three(v):
    v = np.asarray(v, dtype=np.float64)
    return np.stack([v[..., 0], v[..., 2], -v[..., 1]], -1)


def write_mesh(low, eyes, out_dir, maps):
    """public/data/people/roy.mesh: gzip of [u32 header length][JSON header, space-padded to 4][Int16 positions x3 (of
    posScale), padded to 4][Int8 normals x4][Uint8 bone indices x4][Uint8 weights x4][Uint8 aux x4][Uint16 uv x2]
    [Int8 tangents x4][Uint32 indices], as src/actors/character.js reads it. The vertices are split where the texture
    seams are."""
    obj_select([low])
    bm = bmesh.new(); bm.from_mesh(low.data)
    bmesh.ops.triangulate(bm, faces=bm.faces[:])
    bm.to_mesh(low.data); bm.free()
    me = low.data
    me.calc_tangents(uvmap=me.uv_layers.active.name)
    me.calc_loop_triangles()
    nl = len(me.loops)
    lv = np.empty(nl, np.int64); me.loops.foreach_get("vertex_index", lv)
    uv = np.empty(nl * 2); me.uv_layers.active.data.foreach_get("uv", uv); uv = uv.reshape(-1, 2)
    ln = np.empty(nl * 3); me.corner_normals.foreach_get("vector", ln); ln = ln.reshape(-1, 3)
    lt = np.empty(nl * 3); me.loops.foreach_get("tangent", lt); lt = lt.reshape(-1, 3)
    ls = np.empty(nl); me.loops.foreach_get("bitangent_sign", ls)
    uq = np.clip(np.round(uv * 65535), 0, 65535).astype(np.int64)
    key = np.stack([lv, uq[:, 0], uq[:, 1], (ls > 0).astype(np.int64)], 1)
    _, first, inv = np.unique(key, axis=0, return_index=True, return_inverse=True)
    inv = inv.ravel()
    nv = len(first)
    co = np.empty(len(me.vertices) * 3); me.vertices.foreach_get("co", co); co = co.reshape(-1, 3)
    pos = to_three(co[lv[first]])
    nor = np.zeros((nv, 3)); np.add.at(nor, inv, ln); nor /= np.maximum(np.linalg.norm(nor, axis=1, keepdims=True), 1e-9)
    tan = np.zeros((nv, 3)); np.add.at(tan, inv, lt)
    nor3, tan3 = to_three(nor), to_three(tan)
    tan3 -= nor3 * (tan3 * nor3).sum(1, keepdims=True)
    tan3 /= np.maximum(np.linalg.norm(tan3, axis=1, keepdims=True), 1e-9)
    sgn = np.where(ls[first] > 0, 1.0, -1.0)
    tri = np.empty(len(me.loop_triangles) * 3, np.int64); me.loop_triangles.foreach_get("loops", tri)
    idx = inv[tri].astype(np.uint32)
    # Cape Town's bones, in its order (a parent before its children); the eyes and lids where his eyes are
    eye = {("L" if e.matrix_world.translation.x > 0 else "R"): e for e in eyes}
    ec = {s: Vector(eye[s].matrix_world.translation) for s in "LR"}
    er = max(eye["L"].dimensions) / 2
    V3 = lambda v: [round(float(x), 5) for x in to_three(np.array(v))]
    B = ct_bones()
    bones = [["root", None, [0.0, 0.0, 0.0]]]
    order = ["hips", "spine", "chest", "neck", "head"]
    for name in order:
        b = next(x for x in B if x[0] == name)
        bones.append([name, b[3] or "root", V3(b[1])])
    for s in "LR":
        bones.append([f"eye{s}", "head", V3(ec[s])])
    for s in "LR":
        bones.append([f"lid{s}", "head", V3(ec[s])])
    for b in B:
        if b[0] not in order:
            bones.append([b[0], b[3], V3(b[1])])
    bi = {b[0]: i for i, b in enumerate(bones)}
    # weights: each vertex's four strongest bones, summing to 255
    gname = {g.index: g.name for g in low.vertex_groups}
    W = np.zeros((len(me.vertices), 4)); I = np.zeros((len(me.vertices), 4), np.int64)
    for v in me.vertices:
        ws = sorted(((g.weight, bi[gname[g.group]]) for g in v.groups if g.weight > 1e-4 and gname[g.group] in bi), reverse=True)[:4]
        if not ws:
            ws = [(1.0, bi["chest"])]
        tot = sum(w for w, _ in ws)
        for k, (w, i) in enumerate(ws):
            W[v.index, k] = w / tot; I[v.index, k] = i
    sw = np.round(W * 255).astype(np.int64)
    sw[:, 0] += 255 - sw.sum(1)
    si, sw = I[lv[first]].astype(np.uint8), sw[lv[first]].astype(np.uint8)
    # the head: Cape Town's people are drawn round a head origin 65 mm behind and 8.5 mm below the eyes, scaled by headK
    # (its eye spacing is 63 mm)
    mid = to_three(np.array((ec["L"] + ec["R"]) / 2))
    headK = float((ec["L"] - ec["R"]).length / 0.063)
    headO = mid - np.array([0.0, 0.0085, 0.0652]) * headK
    eyeL = to_three(np.array(ec["L"]))
    P = 2.2
    pos16 = np.round(pos / P * 32767).astype(np.int16)
    nor8 = np.zeros((nv, 4), np.int8); nor8[:, :3] = np.round(nor3 * 127)
    aux = np.zeros((nv, 4), np.uint8); aux[:, 0] = 255; aux[:, 1] = 255
    uv16 = np.empty((nv, 2), np.uint16); uv16[:, 0] = uq[first, 0]; uv16[:, 1] = 65535 - uq[first, 1]  # (v down, as glTF)
    tan8 = np.zeros((nv, 4), np.int8); tan8[:, :3] = np.round(tan3 * 127); tan8[:, 3] = np.round(sgn * 127)
    header = {
        "name": "roy", "kind": "m", "verts": int(nv), "tris": int(len(idx) // 3), "posScale": P,
        "groups": {"body": [0, int(len(idx))]}, "bones": bones,
        "eye": [round(float(x), 5) for x in (eyeL - headO) / headK], "eyeR": round(er / headK, 5),
        "headO": [round(float(x), 5) for x in headO], "headK": round(headK, 4),
        "shoulder": bones[bi["upperArmL"]][2], "armDeg": 45, "uv": True, "tangent": True, "maps": maps,
    }
    hb = json.dumps(header, separators=(",", ":")).encode()
    hb += b" " * ((4 - len(hb) % 4) % 4)
    p16 = pos16.tobytes(); p16 += b"\0" * ((4 - len(p16) % 4) % 4)
    raw = struct.pack("<I", len(hb)) + hb + p16 + nor8.tobytes() + si.tobytes() + sw.tobytes() + aux.tobytes() + \
        uv16.tobytes() + tan8.tobytes() + idx.astype("<u4").tobytes()
    path = os.path.join(out_dir, "roy.mesh")
    with open(path, "wb") as fh:
        fh.write(gzip.compress(raw, 9))
    log(f"roy.mesh: {nv} vertices, {len(idx) // 3} triangles, {os.path.getsize(path) / 1024:.0f} KB; head origin",
        header["headO"], "k", header["headK"], "eye radius", header["eyeR"])
    with open(os.path.join(out_dir, "roy_rig.json"), "w") as fh:
        json.dump({"bones": bones, "joints": {k: V3(v) for k, v in RB.J.items()}}, fh, indent=1)


def build(skin, hair, lashes, eyes, frame, body, out_dir, quick):
    work = os.path.join("build", "roy_ct")
    os.makedirs(work, exist_ok=True); os.makedirs(out_dir, exist_ok=True)
    lows, head, hl, col, fr = build_lows(skin, hair, frame, body)
    rig = make_rig()
    # bone heat on each piece that holds bones (the shirt: spine to the elbows; the jeans: the hips and legs; the
    # shoes; the arms and hands); the belt and the collar take the weights of what they lie on
    held = ("shirt", "jeans", "shoes", "arms")
    for k in held:
        weight_body(lows[k], rig)
    under = RG.join([RG.dup(lows[k], "_under") for k in ("shirt", "jeans")], "_under")
    RG.weight_from(lows["belt"], under); RG.weight_from(col, lows["shirt"])
    bpy.data.objects.remove(under)
    RG.weight_head(head); RG.weight_head(hl)
    g = fr.vertex_groups.new(name="head"); g.add(list(range(len(fr.data.vertices))), 1.0, "REPLACE")
    # (one atlas; margins of 8 texels at 2048, half the fighter's: the crumbs are gone, and these are islands of
    # a few hundred texels and up)
    obj_select([*lows.values(), head, hl, col, fr])
    bpy.ops.object.mode_set(mode="EDIT"); bpy.ops.mesh.select_all(action="SELECT"); bpy.ops.uv.select_all(action="SELECT")
    bpy.ops.uv.pack_islands(rotate=True, margin=0.004)
    bpy.ops.object.mode_set(mode="OBJECT")
    B = lambda ks: [body[k] for k in ks]
    atlas = [(head, [skin, lashes], ()), (hl, [hair, skin], ())]
    atlas += [(lows[k], B(srcs), B(flat), B(leave)) for k, (_, srcs, flat, leave) in LOWS.items()]
    atlas += [(col, [body["collar"]], (), ()), (fr, [frame], ())]
    # (the fighter's bake, with this build's contact shading, captured as well as multiplied in; the lows the
    # fighter's bake doesn't know by name hidden from its occlusion rays as its own are)
    got = {}
    ao_fn = RG.bake_ao
    flags = ("visible_camera", "visible_diffuse", "visible_glossy", "visible_transmission", "visible_volume_scatter",
             "visible_shadow")
    extra = [*lows.values(), fr]
    def ao_keep(*a, **k):
        saved = [(o, {f: getattr(o, f) for f in flags}) for o in extra]
        for o in extra:
            for f in flags:
                setattr(o, f, False)
        try:
            got["ao"] = ao_fn(*a, **k)
        finally:
            for o, fl in saved:
                for f, v in fl.items():
                    setattr(o, f, v)
        return got["ao"]
    RG.bake_ao, RG.AO_K = ao_keep, AO_K
    try:
        RG.bake_atlas(atlas, work, quick)
    finally:
        RG.bake_ao = ao_fn
    size = 1024 if quick else 2048
    classes = [(skin, (1.0, 0.0, 0.0)), (body["skin"], (1.0, 0.0, 0.0)), (hair, (0.0, 1.0, 0.0)), (lashes, (0.0, 1.0, 0.0)),
               (body["watch"], (0.0, 0.0, 1.0)), (body["buckle"], (0.0, 0.0, 1.0)), (frame, (0.0, 0.0, 1.0))]
    cls, cover = class_bake({"classes": classes, "atlas": atlas}, size)
    alb = RG.pixels(bpy.data.images["roy_albedo"]).copy()
    # (the region masks ride in alpha, 0.5 for none and 1 for all of it: a texel never fully transparent, so no encoder
    # or browser on the way can throw away the colour under it)
    alb[..., 3] = 0.5 + 0.5 * np.clip(cls[..., 0], 0, 1)
    save_rgba(alb, os.path.join(out_dir, "roy_albedo.png"), True)
    nrm = RG.pixels(bpy.data.images["roy_normal"]).copy(); nrm[..., 3] = 1
    save_rgba(nrm, os.path.join(out_dir, "roy_normal.png"), False)
    rough = RG.pixels(bpy.data.images["roy_rough"])[..., 0]
    # occlusion: the bake leaves 1 (none) between the islands, and its blur pulls that a texel into each island's
    # edge, which a mip then draws as a pale line along every seam (the jaw, round the nose and the ears): the edge
    # texels and the gaps take the occlusion just inside the island instead
    ao = got["ao"]
    inner = cover.copy()
    while inner.shape[0] > ao.shape[0]:
        inner = down2(inner.astype(np.float64)) > 0.999
    if inner.shape == ao.shape:
        for _ in range(2):  # (two texels in from the edge)
            e = inner.copy()
            e[1:-1, 1:-1] = inner[1:-1, 1:-1] & inner[:-2, 1:-1] & inner[2:, 1:-1] & inner[1:-1, :-2] & inner[1:-1, 2:]
            inner = e
        ao = fill_from(ao, inner)
    while ao.shape[0] > rough.shape[0]:
        ao = down2(ao)
    c2 = cls
    while c2.shape[0] > rough.shape[0]:
        c2 = down2(c2)
    masks = np.stack([np.clip(ao, 0, 1), rough, c2[..., 2], 0.5 + 0.5 * np.clip(c2[..., 1], 0, 1)], -1)
    save_rgba(masks, os.path.join(out_dir, "roy_masks.png"), False)
    low = RG.join([lows["shirt"], *[o for k, o in lows.items() if k != "shirt"], col, head, hl, fr], "Roy")
    write_mesh(low, eyes, out_dir, {"albedo": "roy_albedo.webp", "normal": "roy_normal.webp", "masks": "roy_masks.webp"})
    return low, rig


def low_lookdev(path, low, eyes, render, lights, quick):
    """the baked low model alone (its atlas on a plain material, his high eyes in their sockets): does the bake hold?"""
    keep = {low, *eyes}
    for o in bpy.data.objects:
        if o.type in ("MESH", "CURVES") and o not in keep:
            o.hide_render = True
    lights()
    base = path[:-4]
    s = 1 if quick else 2
    smp = 16 if quick else 32
    hz = RB.J["head"][2] + 0.11
    render(base + "_lfront.png", (0, -8.0, 0.93), (0, 0, 0.93), ortho=1.66, res=(520 * s, 640 * s), samples=smp)
    render(base + "_l34.png", (-3.3, -5.6, 1.35), (0, 0, 0.95), res=(520 * s, 640 * s), samples=smp)
    render(base + "_lhead.png", (0, -6.0, hz), (0, 0, hz), ortho=0.36, res=(400 * s, 400 * s), samples=smp)
    render(base + "_lhead34.png", (-0.75, -1.3, hz + 0.05), (0, 0, hz), res=(400 * s, 400 * s), samples=smp)
