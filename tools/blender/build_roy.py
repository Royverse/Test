# ROY, the Technomancer: Roy as a fighter, from his portrait (a stylised render) and photos of him.
# docs/ROY_LIKENESS.md is the reference: his breakdown of the portrait and every measurement taken off it.
#
#   1. HIGH: the head (roy_head.py: a CC0 base head warped onto his measurements), the hair as a dome of tight coils
#      over the lineup and the fade, the glasses and the watch (roy_parts.py), the body in its clothes (shirt, trousers,
#      belt, sneakers), the hands.
#      Each part has its own material, which is what the bakes read.
#   2. LOW: the head (fine voxels) and the body (coarser) remeshed apart, so the face keeps its shape; the collar hides
#      the seam. The glasses, the watch and the eyes are added as built (rigid, weighted to one bone each).
#   3. BAKES (Cycles, CPU, high -> low): normals, colour, occlusion, roughness, metal, the tech glow, the costume regions.
#      albedo RGB = colour, A = costume region (1 shirt, 0.5 trousers, 0 the rest: the game recolours them for his
#      second colourway, the navy polo and jeans from his photos). masks R = occlusion, G = roughness, B = metal,
#      A = tech glow (circuit traces on his forearms and hands, the watch face, the lens rims).
#   4. RIG: the shared fighter skeleton (bone names as every fighter), automatic weights; accessories rigid.
#   5. EXPORT: roy.glb (body + lenses), roy_rig.json.
#   6. LOOK-DEV: the head rendered front-on, orthographic, framed exactly as the portrait and lit as it is (a soft key
#      from front-top-right, a cool fill from the left, a rim; transparent, for the off-white backdrop), so the two
#      compare pixel for pixel (tools/likeness.py).
import sys, os
sys.path.insert(0, os.path.dirname(__file__))
from common import *  # noqa
from sculpt import *  # noqa
import roy_head as RH
import roy_parts as RP
import numpy as np

A = args()
scene = reset()
QUICK = A.quick


def srgb(h):
    """a hex colour from the breakdown, as linear RGBA"""
    c = [int(h[i:i + 2], 16) / 255 for i in (1, 3, 5)]
    return tuple(((v + 0.055) / 1.055) ** 2.4 if v > 0.04045 else v / 12.92 for v in c) + (1.0,)


# ---------------------------------------------------------------- materials
def _mix(N, L, a, b, fac, kind="RGBA"):
    m = N.new("ShaderNodeMix"); m.data_type = kind; m.blend_type = "MIX"
    ia, ib, out = (6, 7, 2) if kind == "RGBA" else (2, 3, 0)
    for i, v in ((ia, a), (ib, b)):
        if isinstance(v, bpy.types.NodeSocket):
            L.new(v, m.inputs[i])
        else:
            m.inputs[i].default_value = v
    if isinstance(fac, bpy.types.NodeSocket):
        L.new(fac, m.inputs["Factor"])
    else:
        m.inputs["Factor"].default_value = fac
    return m.outputs[out]


def skin_material():
    """warm, rich medium-deep brown; plum-brown upper lip, rose-brown lower lip; the fade's stubble; satin, softly
    translucent, glossier on the nose tip and lower lip"""
    m, N, L, out, b = node_mat("RoySkin")
    ca = N.new("ShaderNodeVertexColor"); ca.layer_name = "detail"
    sep = N.new("ShaderNodeSeparateColor"); L.new(ca.outputs["Color"], sep.inputs["Color"])
    tc = N.new("ShaderNodeTexCoord")
    nz = N.new("ShaderNodeTexNoise"); nz.inputs["Scale"].default_value = 140; nz.inputs["Detail"].default_value = 5
    L.new(tc.outputs["Object"], nz.inputs["Vector"])
    var = N.new("ShaderNodeMapRange"); var.inputs["To Min"].default_value = 0.94; var.inputs["To Max"].default_value = 1.05
    L.new(nz.outputs["Fac"], var.inputs["Value"])
    c = _mix(N, L, srgb("#8A4F35"), srgb("#74402F"), sep.outputs["Red"])  # upper lip
    c = _mix(N, L, c, srgb("#A8604F"), sep.outputs["Green"])  # lower lip
    # stubble: fine dark dots, as dense as the fade allows
    dots = N.new("ShaderNodeTexVoronoi"); dots.inputs["Scale"].default_value = 1500
    L.new(tc.outputs["Object"], dots.inputs["Vector"])
    dm = N.new("ShaderNodeMapRange"); dm.inputs["From Min"].default_value = 0.0; dm.inputs["From Max"].default_value = 0.45
    dm.inputs["To Min"].default_value = 1.0; dm.inputs["To Max"].default_value = 0.8
    L.new(dots.outputs["Distance"], dm.inputs["Value"])
    st = N.new("ShaderNodeMath"); st.operation = "MULTIPLY"; L.new(sep.outputs["Blue"], st.inputs[0]); L.new(dm.outputs["Result"], st.inputs[1])
    st.use_clamp = True
    c = _mix(N, L, c, srgb("#17120F"), st.outputs[0])  # the coverage is measured, so it goes on as it is
    # the brows (alpha): dark brown, in fine strokes running along the brow
    ma = N.new("ShaderNodeMapping"); ma.inputs["Scale"].default_value = (1.0, 4.0, 4.0)
    L.new(tc.outputs["Object"], ma.inputs["Vector"])
    hs = N.new("ShaderNodeTexNoise"); hs.inputs["Scale"].default_value = 420; hs.inputs["Detail"].default_value = 2
    L.new(ma.outputs["Vector"], hs.inputs["Vector"])
    hsm = N.new("ShaderNodeMapRange"); hsm.inputs["From Min"].default_value = 0.35; hsm.inputs["From Max"].default_value = 0.65
    hsm.inputs["To Min"].default_value = 0.86; hsm.inputs["To Max"].default_value = 1.0
    L.new(hs.outputs["Fac"], hsm.inputs["Value"])
    bw = N.new("ShaderNodeMath"); bw.operation = "MULTIPLY"; L.new(ca.outputs["Alpha"], bw.inputs[0]); L.new(hsm.outputs["Result"], bw.inputs[1])
    c = _mix(N, L, c, srgb("#1E1512"), bw.outputs[0])
    # round the eyes: the lash line, the lid crease, the soft fold under the lower lid
    ey = N.new("ShaderNodeVertexColor"); ey.layer_name = "eyes"
    es = N.new("ShaderNodeSeparateColor"); L.new(ey.outputs["Color"], es.inputs["Color"])
    for ch, dark in (("Blue", 0.8), ("Green", 0.62), ("Red", 0.16)):
        k = N.new("ShaderNodeMix"); k.data_type = "RGBA"; k.blend_type = "MULTIPLY"
        L.new(es.outputs[ch], k.inputs["Factor"]); L.new(c, k.inputs[6]); k.inputs[7].default_value = (dark, dark * 0.92, dark * 0.9, 1)
        c = k.outputs[2]
    # the fade's fine hair catches the light at a glance: a cool sheen, as dense as the stubble
    # strongest mid-fade, where the short hair stands thinly over the skin: the portrait's cool blue-grey there
    om = N.new("ShaderNodeMath"); om.operation = "SUBTRACT"; om.inputs[0].default_value = 1.0; L.new(sep.outputs["Blue"], om.inputs[1])
    bb = N.new("ShaderNodeMath"); bb.operation = "MULTIPLY"; L.new(sep.outputs["Blue"], bb.inputs[0]); L.new(om.outputs[0], bb.inputs[1])
    sh = N.new("ShaderNodeMath"); sh.operation = "MULTIPLY_ADD"; L.new(bb.outputs[0], sh.inputs[0]); sh.inputs[1].default_value = 1.6
    sh.inputs[2].default_value = 0.02
    L.new(sh.outputs[0], b.inputs["Sheen Weight"])
    b.inputs["Sheen Tint"].default_value = (0.72, 0.8, 1.0, 1)
    mul = N.new("ShaderNodeMix"); mul.data_type = "RGBA"; mul.blend_type = "MULTIPLY"; mul.inputs["Factor"].default_value = 1
    L.new(c, mul.inputs[6]); L.new(var.outputs["Result"], mul.inputs[7])
    L.new(mul.outputs[2], b.inputs["Base Color"])
    if os.environ.get("ROY_DEBUG") == "attr":  # show the painted attribute itself
        L.new(ca.outputs["Color"], b.inputs["Base Color"])
    if os.environ.get("ROY_DEBUG") == "eyes":
        L.new(ey.outputs["Color"], b.inputs["Base Color"])
    # roughness: satin; the lower lip and the nose tip glossier, the stubble matte
    tip = N.new("ShaderNodeVectorMath"); tip.operation = "DISTANCE"; L.new(tc.outputs["Object"], tip.inputs[0])
    tip.inputs[1].default_value = (0, RH.NOSE_TIP_Y + 0.006, RH.NOSE_TIP_Z)
    tipm = N.new("ShaderNodeMapRange"); tipm.inputs["From Min"].default_value = 0.008; tipm.inputs["From Max"].default_value = 0.018
    tipm.inputs["To Min"].default_value = 0.44; tipm.inputs["To Max"].default_value = 0.52
    L.new(tip.outputs["Value"], tipm.inputs["Value"])
    r = _mix(N, L, tipm.outputs["Result"], 0.3, sep.outputs["Green"], "FLOAT")
    r = _mix(N, L, r, 0.8, sep.outputs["Blue"], "FLOAT")
    r = _mix(N, L, r, 0.9, ca.outputs["Alpha"], "FLOAT")  # the brows: matte hair
    L.new(r, b.inputs["Roughness"])
    b.inputs["Subsurface Weight"].default_value = 0.25
    b.inputs["Subsurface Radius"].default_value = (1.0, 0.36, 0.2)
    b.inputs["Subsurface Scale"].default_value = 0.004
    b.inputs["Specular IOR Level"].default_value = 0.34
    b.inputs["Sheen Roughness"].default_value = 0.35
    pore = N.new("ShaderNodeTexVoronoi"); pore.inputs["Scale"].default_value = 2400
    L.new(tc.outputs["Object"], pore.inputs["Vector"])
    pm = N.new("ShaderNodeMath"); pm.operation = "MULTIPLY_ADD"; L.new(pore.outputs["Distance"], pm.inputs[0])
    pm.inputs[1].default_value = 0.35; L.new(nz.outputs["Fac"], pm.inputs[2])  # pores over the soft undulation
    bh = N.new("ShaderNodeMath"); bh.operation = "MULTIPLY_ADD"; L.new(bw.outputs[0], bh.inputs[0]); bh.inputs[1].default_value = 1.5
    L.new(pm.outputs[0], bh.inputs[2])  # the brows stand a little proud
    bump = N.new("ShaderNodeBump"); bump.inputs["Strength"].default_value = 0.08; bump.inputs["Distance"].default_value = 0.0004
    L.new(bh.outputs[0], bump.inputs["Height"]); L.new(bump.outputs["Normal"], b.inputs["Normal"])
    return m


def coil_material(name="RoyHair"):
    """his coils: soft black with a warm brown cast where the light catches the tips, darker toward the roots (the
    light doesn't get in), a little different coil to coil; matte, a fuzzy sheen, fine fibre in the bump"""
    m, N, L, out, b = node_mat(name)
    al = N.new("ShaderNodeAttribute"); al.attribute_name = "along"
    rn = N.new("ShaderNodeAttribute"); rn.attribute_name = "rnd"
    c = _mix(N, L, srgb("#070605"), srgb("#16110F"), al.outputs["Fac"])
    v = N.new("ShaderNodeMapRange"); v.inputs["To Min"].default_value = 0.8; v.inputs["To Max"].default_value = 1.2
    L.new(rn.outputs["Fac"], v.inputs["Value"])
    mul = N.new("ShaderNodeMix"); mul.data_type = "RGBA"; mul.blend_type = "MULTIPLY"; mul.inputs["Factor"].default_value = 1
    L.new(c, mul.inputs[6]); L.new(v.outputs["Result"], mul.inputs[7])
    L.new(mul.outputs[2], b.inputs["Base Color"])
    b.inputs["Roughness"].default_value = 0.85
    b.inputs["Specular IOR Level"].default_value = 0.12
    b.inputs["Sheen Weight"].default_value = 0.3
    b.inputs["Sheen Roughness"].default_value = 0.5
    b.inputs["Sheen Tint"].default_value = (0.45, 0.38, 0.34, 1)
    tc = N.new("ShaderNodeTexCoord")
    nz = N.new("ShaderNodeTexNoise"); nz.inputs["Scale"].default_value = 2600; nz.inputs["Detail"].default_value = 3
    L.new(tc.outputs["Object"], nz.inputs["Vector"])
    bump = N.new("ShaderNodeBump"); bump.inputs["Strength"].default_value = 0.45; bump.inputs["Distance"].default_value = 0.0002
    L.new(nz.outputs["Fac"], bump.inputs["Height"]); L.new(bump.outputs["Normal"], b.inputs["Normal"])
    return m


def frizz_material():
    """the fine fibres: black-brown hair (melanin), a soft dull shine"""
    m = bpy.data.materials.new("RoyFrizz"); m.use_nodes = True
    N, L = m.node_tree.nodes, m.node_tree.links
    for nd in list(N):
        if nd.type != "OUTPUT_MATERIAL":
            N.remove(nd)
    h = N.new("ShaderNodeBsdfHairPrincipled")
    h.parametrization = "MELANIN"
    h.inputs["Melanin"].default_value = 0.97
    h.inputs["Melanin Redness"].default_value = 0.6
    h.inputs["Roughness"].default_value = 0.55
    h.inputs["Radial Roughness"].default_value = 0.6
    L.new(h.outputs[0], N["Material Output"].inputs["Surface"])
    return m


def hair_material(name="RoyHair", base="#121010", rough=0.9, scale=900):
    """matte charcoal-black, a fine curl in the bump on top of the sculpted coils"""
    m, N, L, out, b = node_mat(name)
    b.inputs["Base Color"].default_value = srgb(base)
    b.inputs["Roughness"].default_value = rough
    b.inputs["Specular IOR Level"].default_value = 0.25
    b.inputs["Sheen Weight"].default_value = 0.25
    b.inputs["Sheen Tint"].default_value = (0.75, 0.8, 0.9, 1)
    tc = N.new("ShaderNodeTexCoord")
    vor = N.new("ShaderNodeTexVoronoi"); vor.inputs["Scale"].default_value = scale
    L.new(tc.outputs["Object"], vor.inputs["Vector"])
    nz = N.new("ShaderNodeTexNoise"); nz.inputs["Scale"].default_value = scale * 0.4; nz.inputs["Detail"].default_value = 4
    L.new(tc.outputs["Object"], nz.inputs["Vector"])
    add = N.new("ShaderNodeMath"); add.operation = "ADD"; L.new(vor.outputs["Distance"], add.inputs[0]); L.new(nz.outputs["Fac"], add.inputs[1])
    bump = N.new("ShaderNodeBump"); bump.inputs["Strength"].default_value = 0.7; bump.inputs["Distance"].default_value = 0.0006
    L.new(add.outputs[0], bump.inputs["Height"]); L.new(bump.outputs["Normal"], b.inputs["Normal"])
    return m


def eye_material(name):
    """drawn from object space (the eye looks down local +Z, local +Y is up): a warm amber-brown iris with a lit crescent
    below, a dark limbal ring, a large black pupil, a warm white; a glassy coat for the catchlights"""
    m, N, L, out, b = node_mat(name)
    b.inputs["Roughness"].default_value = 0.5
    b.inputs["Coat Weight"].default_value = 0.0
    b.inputs["Specular IOR Level"].default_value = 0.08  # the catchlight is painted; the lights mustn't add windows
    tc = N.new("ShaderNodeTexCoord")
    nrm = N.new("ShaderNodeVectorMath"); nrm.operation = "NORMALIZE"; L.new(tc.outputs["Object"], nrm.inputs[0])
    sep = N.new("ShaderNodeSeparateXYZ"); L.new(nrm.outputs["Vector"], sep.inputs[0])
    ang = N.new("ShaderNodeMath"); ang.operation = "ARCCOSINE"; L.new(sep.outputs["Z"], ang.inputs[0])
    def band(lo, hi, a=1.0, b_=0.0, src=None):
        r = N.new("ShaderNodeMapRange"); r.inputs["From Min"].default_value = lo; r.inputs["From Max"].default_value = hi
        r.inputs["To Min"].default_value = a; r.inputs["To Max"].default_value = b_
        L.new(src if src is not None else ang.outputs[0], r.inputs["Value"])
        return r.outputs["Result"]
    lit = band(0.1, -0.55, 0.0, 1.0, src=sep.outputs["Y"])  # the lower half of the iris catches the light
    streak = N.new("ShaderNodeTexNoise"); streak.inputs["Scale"].default_value = 90; streak.inputs["Detail"].default_value = 3
    L.new(nrm.outputs["Vector"], streak.inputs["Vector"])
    sv = N.new("ShaderNodeMapRange"); sv.inputs["To Min"].default_value = 0.8; sv.inputs["To Max"].default_value = 1.15
    L.new(streak.outputs["Fac"], sv.inputs["Value"])
    iris = _mix(N, L, srgb("#3E1D0A"), srgb("#93501F"), lit)
    im = N.new("ShaderNodeMix"); im.data_type = "RGBA"; im.blend_type = "MULTIPLY"; im.inputs["Factor"].default_value = 1
    L.new(iris, im.inputs[6]); L.new(sv.outputs["Result"], im.inputs[7])
    iris = _mix(N, L, im.outputs[2], srgb("#1E0E05"), band(0.36, 0.42, 0.0, 1.0))  # the limbal ring
    white = _mix(N, L, srgb("#D2C4B8"), srgb("#A08D80"), band(0.6, 1.1, 0.0, 1.0))  # the white, shaded toward the corners
    eye = _mix(N, L, iris, white, band(0.42, 0.45, 0.0, 1.0))
    eye = _mix(N, L, eye, (0.002, 0.002, 0.002, 1), band(0.17, 0.19))  # the pupil
    # the upper lid's shadow across the top of the eye
    shade = band(-0.05, 0.28, 1.0, 0.55, src=sep.outputs["Y"])
    sm = N.new("ShaderNodeMix"); sm.data_type = "RGBA"; sm.blend_type = "MULTIPLY"; sm.inputs["Factor"].default_value = 1
    L.new(eye, sm.inputs[6]); L.new(shade, sm.inputs[7])
    L.new(sm.outputs[2], b.inputs["Base Color"])
    # his catchlight: one small crisp highlight up and to the viewer's right of the pupil, painted (a big soft key
    # would put a blurred window across the iris)
    cl = N.new("ShaderNodeVectorMath"); cl.operation = "DISTANCE"; L.new(nrm.outputs["Vector"], cl.inputs[0])
    v = Vector((0.17, 0.2, 1.0)).normalized(); cl.inputs[1].default_value = v
    cm = band(0.045, 0.06, 1.0, 0.0, src=cl.outputs["Value"])
    em = N.new("ShaderNodeMath"); em.operation = "MULTIPLY"; L.new(cm, em.inputs[0]); em.inputs[1].default_value = 3.0
    b.inputs["Emission Color"].default_value = (1, 1, 1, 1)
    # STORM IRIS: his brown kept, with electricity running through it. Lightning radiates out of the pupil through the
    # stroma (Voronoi cell edges in a polar domain, cells long and thin radially, jittered by noise so they fork and
    # zigzag), finer branches between, a white-hot ring round the pupil and a cool glow at the limbus. The game
    # animates the same pattern (it crawls and flickers, flaring with his meter); this is one frame of it.
    az = N.new("ShaderNodeMath"); az.operation = "ARCTAN2"; L.new(sep.outputs["Y"], az.inputs[0]); L.new(sep.outputs["X"], az.inputs[1])
    cs = N.new("ShaderNodeMath"); cs.operation = "COSINE"; L.new(az.outputs[0], cs.inputs[0])
    sn = N.new("ShaderNodeMath"); sn.operation = "SINE"; L.new(az.outputs[0], sn.inputs[0])

    def polar(around, out_):
        """(cos az, sin az) * around, angle-from-pole * out_: no seam round the iris"""
        a1 = N.new("ShaderNodeMath"); a1.operation = "MULTIPLY"; L.new(cs.outputs[0], a1.inputs[0]); a1.inputs[1].default_value = around
        a2 = N.new("ShaderNodeMath"); a2.operation = "MULTIPLY"; L.new(sn.outputs[0], a2.inputs[0]); a2.inputs[1].default_value = around
        a3 = N.new("ShaderNodeMath"); a3.operation = "MULTIPLY"; L.new(ang.outputs[0], a3.inputs[0]); a3.inputs[1].default_value = out_
        cv = N.new("ShaderNodeCombineXYZ")
        L.new(a1.outputs[0], cv.inputs[0]); L.new(a2.outputs[0], cv.inputs[1]); L.new(a3.outputs[0], cv.inputs[2])
        return cv.outputs[0]

    def bolts(around, out_, jag, width, seed):
        v = polar(around, out_)
        nz = N.new("ShaderNodeTexNoise"); nz.inputs["Scale"].default_value = 3.0; nz.inputs["Detail"].default_value = 6
        nz.inputs["Roughness"].default_value = 0.7; nz.noise_dimensions = "4D"; nz.inputs["W"].default_value = seed
        L.new(v, nz.inputs["Vector"])
        off = N.new("ShaderNodeVectorMath"); off.operation = "MULTIPLY_ADD"; L.new(nz.outputs["Color"], off.inputs[0])
        off.inputs[1].default_value = (jag, jag, jag); L.new(v, off.inputs[2])
        vo = N.new("ShaderNodeTexVoronoi"); vo.feature = "DISTANCE_TO_EDGE"; vo.voronoi_dimensions = "4D"
        vo.inputs["W"].default_value = seed; vo.inputs["Scale"].default_value = 1.0
        L.new(off.outputs[0], vo.inputs["Vector"])
        return band(0.0, width, 1.0, 0.0, src=vo.outputs["Distance"])

    main = bolts(3.4, 2.0, 0.5, 0.016, 1.3)  # the main bolts, out from the pupil: a dozen or so, hair-thin
    fine = bolts(8.0, 7.0, 0.35, 0.008, 7.7)  # the branches, finer still
    fm = N.new("ShaderNodeMath"); fm.operation = "MULTIPLY"; L.new(fine, fm.inputs[0]); fm.inputs[1].default_value = 0.3
    bolt = N.new("ShaderNodeMath"); bolt.operation = "MAXIMUM"; L.new(main, bolt.inputs[0]); L.new(fm.outputs[0], bolt.inputs[1])
    # live arcs, not a wheel of spokes: a slow noise round the iris picks which bolts are firing (the rest a faint trace)
    act = N.new("ShaderNodeTexNoise"); act.inputs["Scale"].default_value = 1.6; act.inputs["Detail"].default_value = 1
    act.noise_dimensions = "4D"; act.inputs["W"].default_value = 3.1
    L.new(polar(1.0, 0.6), act.inputs["Vector"])
    live = band(0.5, 0.62, 0.0, 1.0, src=act.outputs["Fac"])
    bl = N.new("ShaderNodeMath"); bl.operation = "MULTIPLY"; L.new(bolt.outputs[0], bl.inputs[0]); L.new(live, bl.inputs[1])
    bolt = bl
    # only in the iris: born at the pupil, fading before the limbus
    env_in = band(0.185, 0.215, 0.0, 1.0); env_out = band(0.3, 0.37, 1.0, 0.0)
    env = N.new("ShaderNodeMath"); env.operation = "MULTIPLY"; L.new(env_in, env.inputs[0]); L.new(env_out, env.inputs[1])
    arcs = N.new("ShaderNodeMath"); arcs.operation = "MULTIPLY"; L.new(bolt.outputs[0], arcs.inputs[0]); L.new(env.outputs[0], arcs.inputs[1])
    ring = band(0.188, 0.196, 0.0, 1.0); ring2 = band(0.196, 0.212, 1.0, 0.0)  # a thin white-hot ring round the pupil
    rg = N.new("ShaderNodeMath"); rg.operation = "MULTIPLY"; L.new(ring, rg.inputs[0]); L.new(ring2, rg.inputs[1])
    limb = band(0.37, 0.405, 0.0, 1.0); limb2 = band(0.405, 0.43, 1.0, 0.0)  # a cool glow at the limbus
    lg = N.new("ShaderNodeMath"); lg.operation = "MULTIPLY"; L.new(limb, lg.inputs[0]); L.new(limb2, lg.inputs[1])
    lgs = N.new("ShaderNodeMath"); lgs.operation = "MULTIPLY"; L.new(lg.outputs[0], lgs.inputs[0]); lgs.inputs[1].default_value = 0.05
    glow = N.new("ShaderNodeMath"); glow.operation = "MAXIMUM"; L.new(arcs.outputs[0], glow.inputs[0]); L.new(rg.outputs[0], glow.inputs[1])
    glow2 = N.new("ShaderNodeMath"); glow2.operation = "MAXIMUM"; L.new(glow.outputs[0], glow2.inputs[0]); L.new(lgs.outputs[0], glow2.inputs[1])
    hot = N.new("ShaderNodeMath"); hot.operation = "POWER"; L.new(glow2.outputs[0], hot.inputs[0]); hot.inputs[1].default_value = 3.0
    ecol = _mix(N, L, srgb("#2FA8FF"), srgb("#EFFBFF"), hot.outputs[0])  # electric blue, white-hot at the cores
    ecol = _mix(N, L, ecol, (1, 1, 1, 1), cm)  # the catchlight stays white
    L.new(ecol, b.inputs["Emission Color"])
    es = N.new("ShaderNodeMath"); es.operation = "MULTIPLY_ADD"; L.new(glow2.outputs[0], es.inputs[0]); es.inputs[1].default_value = 3.2
    L.new(em.outputs[0], es.inputs[2])
    L.new(es.outputs[0], b.inputs["Emission Strength"])
    return m


def build_sparks(eyes):
    """look-dev stand-in for the game's eye sparks: a couple of thin, jagged, forking arcs crackling off each eye's
    outer corner toward the temple (the game draws and animates them as additive lines, flickering frame to frame)"""
    import random
    rnd = random.Random(11)
    objs = []

    def arc(p, d, n, step, jit):
        pts = [p.copy()]
        for _ in range(n):
            p = p + d * step * rnd.uniform(0.6, 1.4) + Vector((0, rnd.uniform(-jit, jit) * 0.5, rnd.uniform(-jit, jit)))
            pts.append(p.copy())
        return pts

    for e in eyes:
        s = 1 if e.location.x > 0 else -1
        root = Vector((RH.OPEN_X * s + s * 0.0185, e.location.y - 0.02, e.location.z + 0.0005))
        for k, (dz, n) in enumerate(((0.45, 9), (-0.15, 7))):
            d = Vector((s * 1.0, 0.35, dz)).normalized()
            main = arc(root, d, n, 0.0016, 0.0011)
            fork = arc(main[n // 2], (d + Vector((0, 0, 0.6 if k == 0 else -0.6))).normalized(), 4, 0.0013, 0.0009)
            for pts, r in ((main, 0.00014), (fork, 0.0001)):
                cu = bpy.data.curves.new("spark", "CURVE"); cu.dimensions = "3D"
                cu.bevel_depth = r; cu.bevel_resolution = 1
                sp = cu.splines.new("POLY"); sp.points.add(len(pts) - 1)
                for q, v in zip(sp.points, pts):
                    q.co = (v.x, v.y, v.z, 1)
                o = bpy.data.objects.new("spark", cu); scene.collection.objects.link(o)
                objs.append(o)
    m = bpy.data.materials.new("RoySpark"); m.use_nodes = True
    b = m.node_tree.nodes["Principled BSDF"]
    b.inputs["Base Color"].default_value = (0, 0, 0, 1)
    b.inputs["Emission Color"].default_value = srgb("#46BEFF")
    b.inputs["Emission Strength"].default_value = 6.0
    for o in objs:
        o.data.materials.append(m)
    return objs


def lens_material():
    """clear glass, no tint: see-through, with a faint fresnel reflection (a thin plate: nothing refracts)"""
    m, N, L, out, b = node_mat("RoyLens")
    N.remove(b)
    fr = N.new("ShaderNodeFresnel"); fr.inputs["IOR"].default_value = 1.5
    k = N.new("ShaderNodeMath"); k.operation = "MULTIPLY"; L.new(fr.outputs[0], k.inputs[0]); k.inputs[1].default_value = 0.12
    tr = N.new("ShaderNodeBsdfTransparent")
    gl = N.new("ShaderNodeBsdfGlossy"); gl.inputs["Roughness"].default_value = 0.02
    mx = N.new("ShaderNodeMixShader")
    L.new(k.outputs[0], mx.inputs[0]); L.new(tr.outputs[0], mx.inputs[1]); L.new(gl.outputs[0], mx.inputs[2])
    L.new(mx.outputs[0], out.inputs["Surface"])
    m.surface_render_method = "BLENDED"
    return m


def solid(name, hexcol, rough, metal=0.0, coat=0.0):
    return mat(name, srgb(hexcol)[:3], rough=rough, metal=metal, coat=coat)


# ---------------------------------------------------------------- look-dev: the portrait's set, front-on and orthographic
PORTRAIT_BOX = (300, 40, 725, 540)  # the portrait's pixels the front render covers


def lookdev_lights():
    w = bpy.data.worlds.new("Backdrop"); scene.world = w
    w.node_tree.nodes["Background"].inputs[0].default_value = (0.86, 0.86, 0.9, 1)
    w.node_tree.nodes["Background"].inputs[1].default_value = 0.09
    rig = (  # where, energy (W), size (m), colour: key front-top-right (his left), fill from the left, rims behind
        ((1.05, -1.45, 2.3), 62, 1.2, (1.0, 0.97, 0.94)),
        ((-1.55, -1.05, 1.75), 4.5, 1.8, (0.86, 0.92, 1.0)),
        ((0.55, 1.35, 2.2), 16, 0.6, (1.0, 1.0, 1.0)),
        ((-0.9, 0.9, 1.9), 12, 0.7, (0.9, 0.95, 1.0)),
    )
    for loc, en, sz, col in rig:
        ld = bpy.data.lights.new("lookdev", "AREA"); ld.energy = en; ld.size = sz; ld.color = col
        lo = bpy.data.objects.new("lookdev", ld); scene.collection.objects.link(lo); lo.location = loc
        lo.rotation_euler = (Vector((0, 0, 1.62)) - Vector(loc)).to_track_quat("-Z", "Y").to_euler()


def lookdev_render(path, loc, target, ortho=None, res=(425, 500), samples=24):
    cam_d = bpy.data.cameras.new("LookCam")
    if ortho:
        cam_d.type = "ORTHO"; cam_d.ortho_scale = ortho; cam_d.sensor_fit = "HORIZONTAL"
    else:
        cam_d.lens = 135
    cam = bpy.data.objects.new("LookCam", cam_d); scene.collection.objects.link(cam)
    cam.location = loc
    cam.rotation_euler = (Vector(target) - Vector(loc)).to_track_quat("-Z", "Y").to_euler()
    scene.camera = cam
    scene.render.engine = "CYCLES"
    scene.render.film_transparent = True
    scene.render.resolution_x, scene.render.resolution_y = res
    scene.render.resolution_percentage = 100
    scene.cycles.samples = samples
    scene.cycles.use_denoising = True
    scene.view_settings.view_transform = "Standard"  # the breakdown's colours are display colours
    scene.view_settings.look = "None"
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_mode = "RGBA"
    scene.render.filepath = path
    t = time.time()
    bpy.ops.render.render(write_still=True)
    bpy.data.objects.remove(cam, do_unlink=True)
    log("look-dev", os.path.basename(path), f"{time.time() - t:.1f}s")


def head_lookdev(path):
    """the portrait's frame, front-on and orthographic (so features land on the same pixels), plus a three-quarter and a
    profile view"""
    lookdev_lights()
    x0, y0, x1, y1 = PORTRAIT_BOX
    w = (x1 - x0) * RH.PX
    cz = RH.PZ((y0 + y1) / 2)
    cx = ((x0 + x1) / 2 - 512.5) * RH.PX
    base = path[:-4]
    s = 1 if QUICK else 2
    lookdev_render(base + "_front.png", (cx, -3.0, cz), (cx, 0, cz), ortho=w, res=((x1 - x0) * s, (y1 - y0) * s), samples=20 if QUICK else 64)
    lookdev_render(base + "_34.png", (-1.25, -1.95, 1.66), (0, 0, 1.6), res=(360 * s, 420 * s), samples=16 if QUICK else 48)
    lookdev_render(base + "_side.png", (-2.3, 0.0, 1.62), (0, 0, 1.6), res=(360 * s, 420 * s), samples=16 if QUICK else 48)
    if os.environ.get("ROY_ZOOM"):  # close-ups for checking the features: the lower face front-on, and in profile
        lookdev_render(base + "_zf.png", (0, -3.0, 1.56), (0, 0, 1.56), ortho=0.1, res=(500, 500), samples=24)
        lookdev_render(base + "_zs.png", (3.0, -0.1, 1.56), (0, -0.1, 1.56), ortho=0.1, res=(500, 500), samples=24)
        lookdev_render(base + "_ze.png", (0, -3.0, 1.615), (0, 0, 1.615), ortho=0.1, res=(500, 500), samples=24)
        lookdev_render(base + "_zi.png", (RH.OPEN_X, -3.0, 1.611), (RH.OPEN_X, 0, 1.611), ortho=0.045, res=(800, 800), samples=48)


# ---------------------------------------------------------------- HEAD
skin = RH.build_skin(QUICK)
hair, frizz = RH.build_hair(skin, QUICK)
lashes = RH.build_lashes(skin)
eyes = RH.build_eyes()
frame, lenses = RP.build_glasses(skin)
set_mat(skin, skin_material())
set_mat(hair, coil_material())
set_mat(frizz, frizz_material())
set_mat(lashes, solid("RoyLash", "#140E0C", 0.6))
for e in eyes:
    set_mat(e, eye_material("RoyEye"))
if os.environ.get("ROY_SPARKS"):
    build_sparks(eyes)
set_mat(frame, mat("RoyFrame", srgb("#2B2D30")[:3], rough=0.3, metal=0.85))
set_mat(lenses, lens_material())

if A.stage == "head":
    head_lookdev(A.preview or os.path.join(A.out, "roy_head.png"))
    log("done (head stage)")
    raise SystemExit(0)
