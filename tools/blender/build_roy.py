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


SKIN = "#8A5940"  # his skin, medium-deep warm brown (sampled off his head sheet: less orange than it was)


def skin_material():
    """warm, rich medium-deep brown; a soft rose-brown upper lip, a rosier lower lip; the fade's stubble; satin, softly
    translucent, glossier on the nose tip and lower lip"""
    m, N, L, out, b = node_mat("RoySkin")
    ca = N.new("ShaderNodeVertexColor"); ca.layer_name = "detail"
    sep = N.new("ShaderNodeSeparateColor"); L.new(ca.outputs["Color"], sep.inputs["Color"])
    tc = N.new("ShaderNodeTexCoord")
    nz = N.new("ShaderNodeTexNoise"); nz.inputs["Scale"].default_value = 140; nz.inputs["Detail"].default_value = 5
    L.new(tc.outputs["Object"], nz.inputs["Vector"])
    var = N.new("ShaderNodeMapRange"); var.inputs["To Min"].default_value = 0.94; var.inputs["To Max"].default_value = 1.05
    L.new(nz.outputs["Fac"], var.inputs["Value"])
    c = _mix(N, L, srgb(SKIN), srgb("#7C4034"), sep.outputs["Red"])  # upper lip (the head sheet's: a touch redder than the skin round it)
    c = _mix(N, L, c, srgb("#A05646"), sep.outputs["Green"])  # lower lip (warm rose-brown: the portrait's)
    # stubble: the lineup cut crisp per pixel (its distance, interpolated, then a 0.8 mm step), times the fade; the
    # fade's fine dots: each 1 mm cell a little more or less dense, most where the fade is half (the skin between)
    cu = N.new("ShaderNodeVertexColor"); cu.layer_name = "cut"
    cs = N.new("ShaderNodeSeparateColor"); L.new(cu.outputs["Color"], cs.inputs["Color"])
    edge = N.new("ShaderNodeMapRange"); edge.inputs["From Min"].default_value = -0.04; edge.inputs["From Max"].default_value = 0.04
    L.new(cs.outputs["Red"], edge.inputs["Value"])
    cov = N.new("ShaderNodeMath"); cov.operation = "MULTIPLY"; L.new(edge.outputs["Result"], cov.inputs[0])
    L.new(cs.outputs["Green"], cov.inputs[1])
    dots = N.new("ShaderNodeTexVoronoi"); dots.inputs["Scale"].default_value = 1050
    L.new(tc.outputs["Object"], dots.inputs["Vector"])
    dsep = N.new("ShaderNodeSeparateColor"); L.new(dots.outputs["Color"], dsep.inputs["Color"])
    om1 = N.new("ShaderNodeMath"); om1.operation = "SUBTRACT"; om1.inputs[0].default_value = 1.0; L.new(cov.outputs[0], om1.inputs[1])
    cc = N.new("ShaderNodeMath"); cc.operation = "MULTIPLY"; L.new(cov.outputs[0], cc.inputs[0]); L.new(om1.outputs[0], cc.inputs[1])
    nn = N.new("ShaderNodeMath"); nn.operation = "MULTIPLY_ADD"; L.new(dsep.outputs["Red"], nn.inputs[0])
    nn.inputs[1].default_value = 1.8; nn.inputs[2].default_value = -0.9  # -0.9 .. 0.9
    dv = N.new("ShaderNodeMath"); dv.operation = "MULTIPLY_ADD"; L.new(cc.outputs[0], dv.inputs[0]); L.new(nn.outputs[0], dv.inputs[1])
    L.new(cov.outputs[0], dv.inputs[2])
    st = N.new("ShaderNodeMath"); st.operation = "MINIMUM"; st.use_clamp = True; L.new(dv.outputs[0], st.inputs[0]); st.inputs[1].default_value = 1.0
    # the coverage was measured on the sheet's display values, so it mixes as they do: 1 - (1 - c)^2.2 in linear
    inv = N.new("ShaderNodeMath"); inv.operation = "SUBTRACT"; inv.inputs[0].default_value = 1.0; L.new(st.outputs[0], inv.inputs[1])
    pw = N.new("ShaderNodeMath"); pw.operation = "POWER"; L.new(inv.outputs[0], pw.inputs[0]); pw.inputs[1].default_value = 2.2
    st = N.new("ShaderNodeMath"); st.operation = "SUBTRACT"; st.inputs[0].default_value = 1.0; L.new(pw.outputs[0], st.inputs[1])
    c = _mix(N, L, c, srgb("#0D0B0B"), st.outputs[0])
    # the brows (alpha): dark brown, in fine strokes running along the brow
    ma = N.new("ShaderNodeMapping"); ma.inputs["Scale"].default_value = (1.0, 4.0, 4.0)
    L.new(tc.outputs["Object"], ma.inputs["Vector"])
    hs = N.new("ShaderNodeTexNoise"); hs.inputs["Scale"].default_value = 420; hs.inputs["Detail"].default_value = 2
    L.new(ma.outputs["Vector"], hs.inputs["Vector"])
    hsm = N.new("ShaderNodeMapRange"); hsm.inputs["From Min"].default_value = 0.35; hsm.inputs["From Max"].default_value = 0.65
    hsm.inputs["To Min"].default_value = 0.86; hsm.inputs["To Max"].default_value = 1.0
    L.new(hs.outputs["Fac"], hsm.inputs["Value"])
    bw = N.new("ShaderNodeMath"); bw.operation = "MULTIPLY"; L.new(ca.outputs["Alpha"], bw.inputs[0]); L.new(hsm.outputs["Result"], bw.inputs[1])
    c = _mix(N, L, c, srgb("#160F0C"), bw.outputs[0])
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
    sh = N.new("ShaderNodeMath"); sh.operation = "MULTIPLY_ADD"; L.new(bb.outputs[0], sh.inputs[0]); sh.inputs[1].default_value = 0.25
    sh.inputs[2].default_value = 0.02
    L.new(sh.outputs[0], b.inputs["Sheen Weight"])
    b.inputs["Sheen Tint"].default_value = (0.72, 0.8, 1.0, 1)
    mul = N.new("ShaderNodeMix"); mul.data_type = "RGBA"; mul.blend_type = "MULTIPLY"; mul.inputs["Factor"].default_value = 1
    L.new(c, mul.inputs[6]); L.new(var.outputs["Result"], mul.inputs[7])
    L.new(mul.outputs[2], b.inputs["Base Color"])
    if os.environ.get("ROY_DEBUG") == "albedo":  # the base colour itself, unlit
        L.new(mul.outputs[2], b.inputs["Emission Color"]); b.inputs["Emission Strength"].default_value = 1.0
    if os.environ.get("ROY_DEBUG") in ("black", "albedo"):  # what the shine alone puts on the skin
        b.inputs["Base Color"].default_value = (0, 0, 0, 1)
        for lk in list(b.inputs["Base Color"].links):
            L.remove(lk)
    if os.environ.get("ROY_DEBUG") == "stubble":  # the stubble's mix factor
        L.new(st.outputs[0], b.inputs["Base Color"])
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
    r = _mix(N, L, tipm.outputs["Result"], 0.4, sep.outputs["Green"], "FLOAT")  # satin, as the sheet's: no hard glints
    r = _mix(N, L, r, 0.9, sep.outputs["Blue"], "FLOAT")
    r = _mix(N, L, r, 0.9, ca.outputs["Alpha"], "FLOAT")  # the brows: matte hair
    L.new(r, b.inputs["Roughness"])
    b.inputs["Subsurface Weight"].default_value = 0.25
    b.inputs["Subsurface Radius"].default_value = (1.0, 0.36, 0.2)
    b.inputs["Subsurface Scale"].default_value = 0.004
    # the fade's short hair is matte: no skin shine over it (the shine is what turned it grey-brown under the rims)
    L.new(_mix(N, L, 0.34, 0.04, st.outputs[0], "FLOAT"), b.inputs["Specular IOR Level"])
    b.inputs["Sheen Roughness"].default_value = 0.35
    pore = N.new("ShaderNodeTexVoronoi"); pore.inputs["Scale"].default_value = 2400
    L.new(tc.outputs["Object"], pore.inputs["Vector"])
    pm = N.new("ShaderNodeMath"); pm.operation = "MULTIPLY_ADD"; L.new(pore.outputs["Distance"], pm.inputs[0])
    pm.inputs[1].default_value = 0.35; L.new(nz.outputs["Fac"], pm.inputs[2])  # pores over the soft undulation
    bh = N.new("ShaderNodeMath"); bh.operation = "MULTIPLY_ADD"; L.new(bw.outputs[0], bh.inputs[0]); bh.inputs[1].default_value = 1.5
    L.new(pm.outputs[0], bh.inputs[2])  # the brows stand a little proud
    bump = N.new("ShaderNodeBump"); bump.inputs["Strength"].default_value = 0.08; bump.inputs["Distance"].default_value = 0.0004
    L.new(bh.outputs[0], bump.inputs["Height"]); L.new(bump.outputs["Normal"], b.inputs["Normal"])
    if os.environ.get("ROY_DEBUG") == "albedo":  # unlit: no shine at all, so the emission is the base colour
        for name in ("Specular IOR Level", "Sheen Weight", "Subsurface Weight"):
            for lk in list(b.inputs[name].links):
                L.remove(lk)
            b.inputs[name].default_value = 0.0
    return m


def coil_material(name="RoyHair"):
    """his coils: soft jet black, a soft cool sheen where the light catches the tips, darker toward the roots (the
    light doesn't get in), a little different coil to coil; matte, a fuzzy sheen, fine fibre in the bump"""
    m, N, L, out, b = node_mat(name)
    al = N.new("ShaderNodeAttribute"); al.attribute_name = "along"
    rn = N.new("ShaderNodeAttribute"); rn.attribute_name = "rnd"
    c = _mix(N, L, srgb("#050505"), srgb("#121113"), al.outputs["Fac"])
    v = N.new("ShaderNodeMapRange"); v.inputs["To Min"].default_value = 0.8; v.inputs["To Max"].default_value = 1.2
    L.new(rn.outputs["Fac"], v.inputs["Value"])
    mul = N.new("ShaderNodeMix"); mul.data_type = "RGBA"; mul.blend_type = "MULTIPLY"; mul.inputs["Factor"].default_value = 1
    L.new(c, mul.inputs[6]); L.new(v.outputs["Result"], mul.inputs[7])
    L.new(mul.outputs[2], b.inputs["Base Color"])
    b.inputs["Roughness"].default_value = 0.85
    b.inputs["Specular IOR Level"].default_value = 0.12
    b.inputs["Sheen Weight"].default_value = 0.3
    b.inputs["Sheen Roughness"].default_value = 0.5
    b.inputs["Sheen Tint"].default_value = (0.5, 0.52, 0.56, 1)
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
    """drawn from object space (the eye looks down local +Z, local +Y is up): his own eyes, as his head sheet has them.
    A warm white; a big amber-brown iris (measured off the sheet: darkest by the pupil, brightest a little past the
    middle, a deeper brown at the rim, then a thin dark limbal ring), fine radial fibres with golden flecks through
    it; a round black pupil about half the iris across; wet, so the key light sits on it as a bright window. The game
    draws the same design (src/render/roy_eye.ts)."""
    m, N, L, out, b = node_mat(name)
    b.inputs["Roughness"].default_value = 0.35
    b.inputs["Specular IOR Level"].default_value = 0.5
    b.inputs["Coat Weight"].default_value = 1.0  # the tear film: a sharp highlight over the soft iris
    b.inputs["Coat Roughness"].default_value = 0.03
    tc = N.new("ShaderNodeTexCoord")
    nrm = N.new("ShaderNodeVectorMath"); nrm.operation = "NORMALIZE"; L.new(tc.outputs["Object"], nrm.inputs[0])
    sep = N.new("ShaderNodeSeparateXYZ"); L.new(nrm.outputs["Vector"], sep.inputs[0])
    ang = N.new("ShaderNodeMath"); ang.operation = "ARCCOSINE"; L.new(sep.outputs["Z"], ang.inputs[0])

    def band(lo, hi, a=1.0, b_=0.0, src=None):
        r = N.new("ShaderNodeMapRange"); r.inputs["From Min"].default_value = lo; r.inputs["From Max"].default_value = hi
        r.inputs["To Min"].default_value = a; r.inputs["To Max"].default_value = b_
        L.new(src if src is not None else ang.outputs[0], r.inputs["Value"])
        return r.outputs["Result"]

    # the iris, out from the middle (radians from the eye's axis; the iris ends at 0.411: the head sheet's iris is
    # 0.86 of the opening's height, the pupil 0.47 of the iris)
    ramp = N.new("ShaderNodeValToRGB"); L.new(ang.outputs[0], ramp.inputs["Fac"])
    # (a warm chestnut brown, the portrait's: #6A3F27 on average, #8B573A where the light catches it. The head sheet's
    # is the same hue, more orange; drawn that saturated it read as lit from within. src/render/roy_eye.ts draws the same)
    stops = ((0.0, "#070505"), (0.182, "#0A0606"), (0.196, "#3A2014"), (0.238, "#5E3620"), (0.294, "#8B573A"),
             (0.333, "#82503A"), (0.376, "#5A3322"), (0.398, "#2E1A10"), (0.411, "#1C100A"), (0.424, "#BFAEA4"),
             (0.62, "#D6C8BE"), (1.1, "#A8968A"))
    els = ramp.color_ramp.elements
    while len(els) < len(stops):
        els.new(0.5)
    for e_, (pos, hx) in zip(els, stops):
        e_.position = pos; e_.color = srgb(hx)
    # fibres: a noise drawn in a polar frame, stretched along the radius, brightening and goldening the iris in streaks
    az = N.new("ShaderNodeMath"); az.operation = "ARCTAN2"; L.new(sep.outputs["Y"], az.inputs[0]); L.new(sep.outputs["X"], az.inputs[1])
    cs = N.new("ShaderNodeMath"); cs.operation = "COSINE"; L.new(az.outputs[0], cs.inputs[0])
    sn = N.new("ShaderNodeMath"); sn.operation = "SINE"; L.new(az.outputs[0], sn.inputs[0])
    cv = N.new("ShaderNodeCombineXYZ")
    for k_, src in enumerate((cs, sn)):
        mm = N.new("ShaderNodeMath"); mm.operation = "MULTIPLY"; L.new(src.outputs[0], mm.inputs[0]); mm.inputs[1].default_value = 9.0
        L.new(mm.outputs[0], cv.inputs[k_])
    mz = N.new("ShaderNodeMath"); mz.operation = "MULTIPLY"; L.new(ang.outputs[0], mz.inputs[0]); mz.inputs[1].default_value = 6.0
    L.new(mz.outputs[0], cv.inputs[2])
    fib = N.new("ShaderNodeTexNoise"); fib.inputs["Scale"].default_value = 3.0; fib.inputs["Detail"].default_value = 6.0
    fib.inputs["Roughness"].default_value = 0.65; L.new(cv.outputs[0], fib.inputs["Vector"])
    fl = band(0.42, 0.68, 0.0, 1.0, src=fib.outputs["Fac"])
    inside = N.new("ShaderNodeMath"); inside.operation = "MULTIPLY"
    L.new(band(0.19, 0.216, 0.0, 1.0), inside.inputs[0]); L.new(band(0.372, 0.398, 1.0, 0.0), inside.inputs[1])
    w = N.new("ShaderNodeMath"); w.operation = "MULTIPLY"; L.new(fl, w.inputs[0]); L.new(inside.outputs[0], w.inputs[1])
    gold = N.new("ShaderNodeMix"); gold.data_type = "RGBA"; gold.blend_type = "SCREEN"
    L.new(w.outputs[0], gold.inputs["Factor"]); L.new(ramp.outputs["Color"], gold.inputs[6]); gold.inputs[7].default_value = srgb("#A47250")
    dk = band(0.3, 0.55, 0.78, 1.0, src=fib.outputs["Fac"])  # and darker between the streaks
    dm = N.new("ShaderNodeMath"); dm.operation = "MULTIPLY_ADD"; L.new(inside.outputs[0], dm.inputs[0])
    sub = N.new("ShaderNodeMath"); sub.operation = "SUBTRACT"; L.new(dk, sub.inputs[0]); sub.inputs[1].default_value = 1.0
    L.new(sub.outputs[0], dm.inputs[1]); dm.inputs[2].default_value = 1.0
    dmul = N.new("ShaderNodeMix"); dmul.data_type = "RGBA"; dmul.blend_type = "MULTIPLY"; dmul.inputs["Factor"].default_value = 1
    L.new(gold.outputs[2], dmul.inputs[6]); L.new(dm.outputs[0], dmul.inputs[7])
    # the upper lid's shadow across the top of the eye
    shade = band(-0.05, 0.28, 1.0, 0.55, src=sep.outputs["Y"])
    sm = N.new("ShaderNodeMix"); sm.data_type = "RGBA"; sm.blend_type = "MULTIPLY"; sm.inputs["Factor"].default_value = 1
    L.new(dmul.outputs[2], sm.inputs[6]); L.new(shade, sm.inputs[7])
    L.new(sm.outputs[2], b.inputs["Base Color"])
    return m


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


def shirt_lines(N, L, tc):
    """the shirt's drawn lines, where they sit on him (object space): the placket's edges, a rim round each button,
    the pocket's outline, its opening darker and its hem. The game's atlas keeps them as lines; the strips' own edges
    (roy_body.shirt_details) are too fine for it"""
    import roy_body as RB_
    m_ = _ops(N, L)
    xyz = N.new("ShaderNodeSeparateXYZ"); L.new(tc.outputs["Object"], xyz.inputs[0])
    X, Y, Z = xyz.outputs["X"], xyz.outputs["Y"], xyz.outputs["Z"]
    sm = lambda e0, e1, v: m_("ADD", m_("DIVIDE", m_("SUBTRACT", v, e0), e1 - e0), 0.0, clamp=True)
    band = lambda v, c, w: m_("SUBTRACT", 1.0, sm(w * 0.5, w, m_("ABSOLUTE", m_("SUBTRACT", v, c))))
    within = lambda v, a, b_: m_("MULTIPLY", sm(a - 0.001, a, v), sm(b_ + 0.001, b_, v))
    front = sm(-0.04, -0.09, Y)
    lines = m_("MULTIPLY", band(m_("ABSOLUTE", X), 0.022, 0.0045), within(Z, RB_.BELT[1] + 0.004, RB_.V_NECK - 0.004))
    for zb in (1.297, 1.199, 1.093, 0.987, 0.881):
        d = m_("SQRT", m_("ADD", m_("POWER", X, 2.0), m_("POWER", m_("SUBTRACT", Z, zb), 2.0)))
        lines = m_("MAXIMUM", lines, band(d, 0.0088, 0.0035))
    x0, x1, z0, z1 = 0.088, 0.198, 1.085, 1.21
    side = m_("MAXIMUM", band(X, x0, 0.004), band(X, x1, 0.004))
    lines = m_("MAXIMUM", lines, m_("MULTIPLY", side, within(Z, z0, z1)))
    across = within(X, x0, x1)
    lines = m_("MAXIMUM", lines, m_("MULTIPLY", band(Z, z0, 0.004), across))
    lines = m_("MAXIMUM", lines, m_("MULTIPLY", band(Z, z1, 0.005), across))
    lines = m_("MAXIMUM", lines, m_("MULTIPLY", m_("MULTIPLY", band(Z, z1 - 0.018, 0.0025), across), 0.6))
    return m_("MULTIPLY", lines, front)


def shirt_material(name="RoyShirt", vneck=True):
    """white cotton, a cool white in the shade; soft folds and a fine weave. Where the collar stands open (the painted
    "vmask"), his skin"""
    m, N, L, out, b = node_mat(name)
    tc = N.new("ShaderNodeTexCoord")
    # the V of skin where the collar stands open (roy_body.paint_vmask's shape, drawn per pixel so its edge is crisp):
    # its half-width grows by 0.8 m per metre above V_NECK; on the front only
    xyz = N.new("ShaderNodeSeparateXYZ"); L.new(tc.outputs["Object"], xyz.inputs[0])

    def m_(op, a, b_=None, clamp=False):
        n = N.new("ShaderNodeMath"); n.operation = op; n.use_clamp = clamp
        for i, v in enumerate((a, b_)):
            if v is None:
                continue
            if isinstance(v, (int, float)):
                n.inputs[i].default_value = v
            else:
                L.new(v, n.inputs[i])
        return n.outputs[0]
    import roy_body as RB_
    half = m_("ADD", m_("MULTIPLY", m_("MAXIMUM", m_("SUBTRACT", xyz.outputs["Z"], RB_.V_NECK), 0.0), 1.1), 0.004)
    inside = m_("ADD", m_("DIVIDE", m_("SUBTRACT", half, m_("ABSOLUTE", xyz.outputs["X"])), 0.0025), 0.5, clamp=True)
    front = m_("LESS_THAN", xyz.outputs["Y"], -0.01)
    above = m_("GREATER_THAN", xyz.outputs["Z"], RB_.V_NECK - 0.003)
    vfac = m_("MULTIPLY", m_("MULTIPLY", m_("MULTIPLY", inside, front), above), 1.0 if vneck else 0.0)
    c = _mix(N, L, srgb("#ECEDEF"), srgb(SKIN), vfac)
    c = _mix(N, L, c, srgb("#BDC2CB"), shirt_lines(N, L, tc))
    L.new(c, b.inputs["Base Color"])
    r = _mix(N, L, 0.78, 0.5, vfac, "FLOAT")
    L.new(r, b.inputs["Roughness"])
    b.inputs["Sheen Weight"].default_value = 0.35
    b.inputs["Sheen Tint"].default_value = (1, 1, 1, 1)
    b.inputs["Subsurface Weight"].default_value = 0.08
    b.inputs["Subsurface Scale"].default_value = 0.002
    b.inputs["Specular IOR Level"].default_value = 0.3
    # folds: a few broad, soft ones (the cloth is crisp, as his portrait's is), and the weave
    w = N.new("ShaderNodeTexNoise"); w.inputs["Scale"].default_value = 2.2; w.inputs["Detail"].default_value = 1.0
    w.inputs["Roughness"].default_value = 0.4
    L.new(tc.outputs["Object"], w.inputs["Vector"])
    wv = N.new("ShaderNodeTexNoise"); wv.inputs["Scale"].default_value = 1600; wv.inputs["Detail"].default_value = 2
    L.new(tc.outputs["Object"], wv.inputs["Vector"])
    h = N.new("ShaderNodeMath"); h.operation = "MULTIPLY_ADD"; L.new(wv.outputs["Fac"], h.inputs[0]); h.inputs[1].default_value = 0.08
    L.new(w.outputs["Fac"], h.inputs[2])
    bump = N.new("ShaderNodeBump"); bump.inputs["Strength"].default_value = 0.25; bump.inputs["Distance"].default_value = 0.004
    L.new(h.outputs[0], bump.inputs["Height"]); L.new(bump.outputs["Normal"], b.inputs["Normal"])
    return m


def _ops(N, L):
    """m_(op, a, b): a math node on sockets or numbers"""
    def m_(op, a, b_=None, clamp=False):
        n = N.new("ShaderNodeMath"); n.operation = op; n.use_clamp = clamp
        for i, v in enumerate((a, b_)):
            if v is None:
                continue
            if isinstance(v, (int, float)):
                n.inputs[i].default_value = v
            else:
                L.new(v, n.inputs[i])
        return n.outputs[0]
    return m_


def denim_material(name="RoyJeans"):
    """dark-wash blue jeans (the sheet's): a twill's diagonal, mottled; worn lighter down the fronts of the thighs, at
    the knees and over the seat, in vertical streaks; seams down the outsides and insides of the legs; the front
    pockets' curved openings, the fly's J-stitch, the back pockets' outlines, and the turned-up cuffs. Drawn where
    they sit on him (object space: the jeans are built in place), so they bake into the game's atlas"""
    m, N, L, out, b = node_mat(name)
    m_ = _ops(N, L)
    tc = N.new("ShaderNodeTexCoord")
    geo = N.new("ShaderNodeNewGeometry")
    xyz = N.new("ShaderNodeSeparateXYZ"); L.new(tc.outputs["Object"], xyz.inputs[0])
    nrm = N.new("ShaderNodeSeparateXYZ"); L.new(geo.outputs["Normal"], nrm.inputs[0])
    X, Y, Z = xyz.outputs["X"], xyz.outputs["Y"], xyz.outputs["Z"]
    NX, NY = nrm.outputs["X"], nrm.outputs["Y"]
    AX = m_("ABSOLUTE", X)
    sm = lambda e0, e1, v: m_("ADD", m_("DIVIDE", m_("SUBTRACT", v, e0), e1 - e0), 0.0, clamp=True)  # linear ramp 0..1
    band = lambda v, c, w: m_("SUBTRACT", 1.0, sm(w * 0.5, w, m_("ABSOLUTE", m_("SUBTRACT", v, c))))  # 1 within w/2 of c
    nz = N.new("ShaderNodeTexNoise"); nz.inputs["Scale"].default_value = 14; nz.inputs["Detail"].default_value = 6
    L.new(tc.outputs["Object"], nz.inputs["Vector"])
    c = _mix(N, L, srgb("#1F355C"), srgb("#36517F"), nz.outputs["Fac"])
    # the wash: vertical streaks (noise stretched along the leg), strongest down the front of the thigh and the knee
    st = N.new("ShaderNodeMapping"); st.inputs["Scale"].default_value = (34, 34, 5)
    L.new(tc.outputs["Object"], st.inputs["Vector"])
    sn = N.new("ShaderNodeTexNoise"); sn.inputs["Scale"].default_value = 1.0; sn.inputs["Detail"].default_value = 4
    L.new(st.outputs["Vector"], sn.inputs["Vector"])
    streak = sm(0.38, 0.68, sn.outputs["Fac"])
    front = sm(0.25, 0.85, m_("MULTIPLY", NY, -1.0))
    thigh = m_("MULTIPLY", sm(0.2, 0.36, Z), m_("SUBTRACT", 1.0, sm(0.56, 0.68, Z)))
    seat = m_("MULTIPLY", sm(0.3, 0.85, NY), m_("MULTIPLY", sm(0.56, 0.64, Z), m_("SUBTRACT", 1.0, sm(0.7, 0.77, Z))))
    wash = m_("MULTIPLY", m_("ADD", m_("MULTIPLY", front, thigh), m_("MULTIPLY", seat, 0.6)),
              m_("ADD", 0.45, m_("MULTIPLY", streak, 0.55)))
    c = _mix(N, L, c, srgb("#6A88B5"), m_("MULTIPLY", wash, 0.62))
    # the seams down the legs (out- and inseam: where the cloth faces straight out to the side), below the seat
    legs = m_("SUBTRACT", 1.0, sm(0.58, 0.62, Z))
    seam = m_("MULTIPLY", m_("SUBTRACT", 1.0, sm(0.05, 0.085, m_("ABSOLUTE", NY))), legs)
    c = _mix(N, L, c, srgb("#18294A"), m_("MULTIPLY", seam, 0.7))
    edge = m_("MULTIPLY", band(m_("ABSOLUTE", NY), 0.1, 0.04), legs)
    c = _mix(N, L, c, srgb("#7D97C0"), m_("MULTIPLY", edge, 0.45))
    # the front pockets: an arc from the waistband down to the hip, a shadowed opening and its stitch below
    fr = sm(0.15, 0.4, m_("MULTIPLY", NY, -1.0))
    dp = m_("SQRT", m_("ADD", m_("POWER", m_("SUBTRACT", AX, 0.262), 2.0), m_("POWER", m_("SUBTRACT", Z, 0.84), 2.0)))
    above = sm(0.69, 0.71, Z)
    pocket = m_("MULTIPLY", m_("MULTIPLY", band(dp, 0.112, 0.008), fr), above)
    c = _mix(N, L, c, srgb("#14223D"), m_("MULTIPLY", pocket, 0.85))
    pst = m_("MULTIPLY", m_("MULTIPLY", band(dp, 0.124, 0.005), fr), above)
    c = _mix(N, L, c, srgb("#A08458"), m_("MULTIPLY", pst, 0.5))
    # the fly: its centre seam, and the J of its stitching on his left (down from the waistband, round to the middle)
    infront = m_("MULTIPLY", sm(0.3, 0.6, m_("MULTIPLY", NY, -1.0)), m_("SUBTRACT", 1.0, sm(0.775, 0.78, Z)))
    cs = m_("MULTIPLY", m_("MULTIPLY", band(X, 0.0, 0.006), sm(0.56, 0.6, Z)), infront)
    c = _mix(N, L, c, srgb("#14223D"), m_("MULTIPLY", cs, 0.8))
    dj = m_("SQRT", m_("ADD", m_("POWER", X, 2.0), m_("POWER", m_("MINIMUM", m_("SUBTRACT", Z, 0.672), 0.0), 2.0)))
    jst = m_("MULTIPLY", m_("MULTIPLY", band(dj, 0.034, 0.005), m_("GREATER_THAN", X, 0.0)),
             m_("MULTIPLY", infront, sm(0.62, 0.64, Z)))
    c = _mix(N, L, c, srgb("#A08458"), m_("MULTIPLY", jst, 0.55))
    # the back pockets: a five-sided patch each side of the seat, outlined
    back = sm(0.2, 0.5, NY)
    u = m_("ABSOLUTE", m_("DIVIDE", m_("SUBTRACT", AX, 0.118), 0.064))     # 0 mid-pocket, 1 at its sides
    zb = m_("ADD", 0.605, m_("MULTIPLY", m_("SUBTRACT", 1.0, u), 0.028))  # its pointed bottom
    inside = m_("MULTIPLY", m_("SUBTRACT", 1.0, sm(0.97, 1.0, u)), m_("SUBTRACT", 1.0, sm(0.738, 0.742, Z)))
    above_b = m_("GREATER_THAN", Z, zb)
    patch = m_("MULTIPLY", m_("MULTIPLY", inside, above_b), back)
    outline = m_("MULTIPLY", m_("MAXIMUM", m_("MAXIMUM", band(u, 1.0, 0.14), band(Z, 0.74, 0.007)),
                                band(m_("SUBTRACT", Z, zb), 0.0, 0.007)),
                 m_("MULTIPLY", m_("MULTIPLY", back, m_("LESS_THAN", u, 1.07)),
                    m_("MULTIPLY", sm(0.59, 0.6, Z), m_("SUBTRACT", 1.0, sm(0.744, 0.748, Z)))))
    c = _mix(N, L, c, srgb("#4B6898"), m_("MULTIPLY", patch, 0.35))
    c = _mix(N, L, c, srgb("#14223D"), m_("MULTIPLY", outline, 0.75))
    # the cuffs: the turned-up reverse shows a little lighter, a crease along the top
    cuff = m_("MULTIPLY", sm(0.15, 0.16, Z), m_("SUBTRACT", 1.0, sm(0.2, 0.207, Z)))
    c = _mix(N, L, c, srgb("#4E6C9C"), m_("MULTIPLY", cuff, 0.5))
    c = _mix(N, L, c, srgb("#14223D"), m_("MULTIPLY", band(Z, 0.207, 0.006), 0.6))
    L.new(c, b.inputs["Base Color"])
    b.inputs["Roughness"].default_value = 0.88
    b.inputs["Sheen Weight"].default_value = 0.25
    tw = N.new("ShaderNodeTexWave"); tw.wave_type = "BANDS"; tw.bands_direction = "DIAGONAL"
    tw.inputs["Scale"].default_value = 420; tw.inputs["Distortion"].default_value = 0.5
    L.new(tc.outputs["Object"], tw.inputs["Vector"])
    bump = N.new("ShaderNodeBump"); bump.inputs["Strength"].default_value = 0.15; bump.inputs["Distance"].default_value = 0.0006
    L.new(tw.outputs["Fac"], bump.inputs["Height"]); L.new(bump.outputs["Normal"], b.inputs["Normal"])
    return m


def leather_material():
    """his belt: brown leather, a little worn, satin"""
    m, N, L, out, b = node_mat("RoyBelt")
    tc = N.new("ShaderNodeTexCoord")
    nz = N.new("ShaderNodeTexNoise"); nz.inputs["Scale"].default_value = 60; nz.inputs["Detail"].default_value = 6
    L.new(tc.outputs["Object"], nz.inputs["Vector"])
    c = _mix(N, L, srgb("#4A2A1C"), srgb("#6B3F29"), nz.outputs["Fac"])
    L.new(c, b.inputs["Base Color"])
    b.inputs["Roughness"].default_value = 0.5
    gr = N.new("ShaderNodeTexNoise"); gr.inputs["Scale"].default_value = 700; gr.inputs["Detail"].default_value = 2
    L.new(tc.outputs["Object"], gr.inputs["Vector"])
    bump = N.new("ShaderNodeBump"); bump.inputs["Strength"].default_value = 0.15; bump.inputs["Distance"].default_value = 0.0004
    L.new(gr.outputs["Fac"], bump.inputs["Height"]); L.new(bump.outputs["Normal"], b.inputs["Normal"])
    return m


def sneaker_material():
    """his runners (the sheet's): off-white leather; a navy mudguard all round the bottom that rises to the heel and in
    a wave along each side; grey suede in a band across the side and round the eyelets; navy at the collar; white
    laces over a navy tongue. Regions by where they sit on the shoe (object space; the shoes are built in place, each
    centred 0.178 m out from his midline)"""
    m, N, L, out, b = node_mat("RoyShoe")
    m_ = _ops(N, L)
    tc = N.new("ShaderNodeTexCoord")
    xyz = N.new("ShaderNodeSeparateXYZ"); L.new(tc.outputs["Object"], xyz.inputs[0])
    X, Y, Z = xyz.outputs["X"], xyz.outputs["Y"], xyz.outputs["Z"]
    LX = m_("SUBTRACT", m_("ABSOLUTE", X), 0.178)  # across the shoe, + to its outside
    sm = lambda e0, e1, v: m_("ADD", m_("DIVIDE", m_("SUBTRACT", v, e0), e1 - e0), 0.0, clamp=True)
    band = lambda v, c, w: m_("SUBTRACT", 1.0, sm(w * 0.5, w, m_("ABSOLUTE", m_("SUBTRACT", v, c))))
    # the mudguard's top edge: low along the toe, a wave up the middle of each side, up round the heel
    soft = lambda t: m_("MULTIPLY", m_("MULTIPLY", t, t), m_("SUBTRACT", 3.0, m_("MULTIPLY", t, 2.0)))  # smoothstep
    wave = m_("MULTIPLY", 0.026, soft(m_("SUBTRACT", 1.0, sm(0.0, 0.055, m_("ABSOLUTE", m_("ADD", Y, 0.035))))))
    h = m_("ADD", m_("ADD", 0.058, wave), m_("MULTIPLY", 0.045, soft(sm(0.015, 0.075, Y))))
    navy = sm(0.003, 0.0, m_("SUBTRACT", Z, h))
    # grey suede: a band slanting up and back across the side, a panel behind it at the heel, and round the eyelets
    d = m_("ADD", Y, m_("MULTIPLY", m_("SUBTRACT", Z, 0.06), 0.45))
    grey = m_("MAXIMUM", m_("MULTIPLY", sm(-0.115, -0.11, d), sm(-0.05, -0.055, d)),
              m_("MULTIPLY", sm(0.0, 0.005, Y), sm(0.065, 0.06, Y)))
    eyes = m_("MULTIPLY", m_("MULTIPLY", band(m_("ABSOLUTE", LX), 0.034, 0.016), sm(0.098, 0.104, Z)),
              m_("MULTIPLY", sm(-0.14, -0.13, Y), sm(0.02, 0.012, Y)))
    grey = m_("MAXIMUM", grey, eyes)
    # the collar round the ankle, and the tongue under the laces
    collar = sm(0.128, 0.134, Z)
    top = m_("MULTIPLY", m_("MULTIPLY", sm(0.03, 0.022, m_("ABSOLUTE", LX)), sm(0.1, 0.106, Z)),
             m_("MULTIPLY", sm(-0.13, -0.12, Y), sm(0.03, 0.02, Y)))
    lace = m_("MULTIPLY", top, band(m_("FRACT", m_("DIVIDE", m_("ADD", Y, 0.2), 0.019)), 0.5, 0.5))
    lace = m_("MULTIPLY", lace, sm(0.022, 0.017, m_("ABSOLUTE", LX)))
    c = _mix(N, L, srgb("#EAE8E3"), srgb("#8D9198"), grey)
    c = _mix(N, L, c, srgb("#26375A"), m_("MAXIMUM", m_("MAXIMUM", navy, collar), top))
    c = _mix(N, L, c, srgb("#F2F1EE"), lace)
    L.new(c, b.inputs["Base Color"])
    b.inputs["Roughness"].default_value = 0.62
    nz = N.new("ShaderNodeTexNoise"); nz.inputs["Scale"].default_value = 900; nz.inputs["Detail"].default_value = 2
    L.new(tc.outputs["Object"], nz.inputs["Vector"])
    bump = N.new("ShaderNodeBump"); bump.inputs["Strength"].default_value = 0.1; bump.inputs["Distance"].default_value = 0.0004
    L.new(nz.outputs["Fac"], bump.inputs["Height"]); L.new(bump.outputs["Normal"], b.inputs["Normal"])
    return m


def canvas_material(name, hexcol):
    m, N, L, out, b = node_mat(name)
    tc = N.new("ShaderNodeTexCoord")
    b.inputs["Base Color"].default_value = srgb(hexcol)
    b.inputs["Roughness"].default_value = 0.9
    nz = N.new("ShaderNodeTexNoise"); nz.inputs["Scale"].default_value = 900; nz.inputs["Detail"].default_value = 2
    L.new(tc.outputs["Object"], nz.inputs["Vector"])
    bump = N.new("ShaderNodeBump"); bump.inputs["Strength"].default_value = 0.12; bump.inputs["Distance"].default_value = 0.0005
    L.new(nz.outputs["Fac"], bump.inputs["Height"]); L.new(bump.outputs["Normal"], b.inputs["Normal"])
    return m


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
    eyes = [o for o in scene.objects if o.name.startswith("RoyEye")]
    # light linking: the eyes take the key from a small light in its place, so their catchlight is the head sheet's
    # small bright point, not the big key's panel (the big key leaves them out; the small one lights only them)
    links = {}
    if eyes:
        for part, state in (("all", "EXCLUDE"), ("eyes", "INCLUDE")):
            c = links[part] = bpy.data.collections.new(f"LookdevKey_{part}")
            for e in eyes:
                c.objects.link(e)
            for co in c.collection_objects:
                co.light_linking.link_state = state
    for i, (loc, en, sz, col) in enumerate(rig):
        for part in (("all", "eyes") if i == 0 and links else ("all",)):
            ld = bpy.data.lights.new("lookdev", "AREA"); ld.energy = en; ld.size = sz if part == "all" else 0.12
            ld.color = col
            lo = bpy.data.objects.new("lookdev", ld); scene.collection.objects.link(lo); lo.location = loc
            lo.rotation_euler = (Vector((0, 0, 1.62)) - Vector(loc)).to_track_quat("-Z", "Y").to_euler()
            if links and (i == 0 or i >= 2):  # (the rims behind leave the eyes out too: they only streak the whites)
                lo.light_linking.receiver_collection = links[part]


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
skin_mat = skin_material()
set_mat(skin, skin_mat)
set_mat(hair, coil_material())
set_mat(frizz, frizz_material())
set_mat(lashes, solid("RoyLash", "#140E0C", 0.6))
for e in eyes:
    set_mat(e, eye_material("RoyEye"))
set_mat(frame, mat("RoyFrame", srgb("#5A5C61")[:3], rough=0.32, metal=0.85))  # gunmetal
set_mat(lenses, lens_material())

if A.stage == "head":
    head_lookdev(A.preview or os.path.join(A.out, "roy_head.png"))
    log("done (head stage)")
    raise SystemExit(0)

# ---------------------------------------------------------------- BODY
import roy_body as RB
CT = A.target == "ct"
if CT:
    import roy_ct as RC
    RB.HANDS = "open"  # Cape Town's hands have finger bones
    RB.SLEEVE_K = RC.SLEEVE_K
    RB.SHOULDER_K, RB.SHOULDER_DROP = RC.SHOULDER_K, RC.SHOULDER_DROP
body = RB.build(QUICK)
RB.place_head([skin, hair, frizz, lashes, *eyes, frame, lenses])  # the head, built at the portrait's scale, onto the body
set_mat(body["shirt"], shirt_material())
set_mat(body["collar"], shirt_material("RoyCollar", vneck=False))
set_mat(body["shirt_det"], shirt_material("RoyShirtDetail", vneck=False))
set_mat(body["loops"], denim_material("RoyBeltLoops"))
set_mat(body["buttons"], solid("RoyButton", "#F1EFE9", 0.3))
set_mat(body["skin"], skin_mat)
set_mat(body["jeans"], denim_material())
set_mat(body["belt"], leather_material())
set_mat(body["buckle"], mat("RoyBuckle", srgb("#B9BDC3")[:3], rough=0.32, metal=1.0))
set_mat(body["shoes"], sneaker_material())
set_mat(body["midsoles"], solid("RoyMidsole", "#EEEDEA", 0.6))
set_mat(body["outsoles"], solid("RoyOutsole", "#2B2F37", 0.8))
set_mat(body["watch"], mat("RoyWatch", srgb("#C9CCD1")[:3], rough=0.22, metal=1.0))
set_mat(body["watch_face"], solid("RoyWatchFace", "#2C312B", 0.15))
log("body:", {k: len(o.data.polygons) for k, o in body.items()})
if CT:  # Cape Town's Roy (roy_ct.py): his proportions true to life, then his own lows, bakes, rig and export
    RC.proportions([skin, hair, frizz, lashes, *eyes, frame, lenses], body)


def body_lookdev(path):
    """the whole figure as his character sheet draws it (orthographic, on the sheet's own scale, so the renders lay over
    it: tools/likeness.py --sheet): front, his right side (the sheet's "left view") and his left; a three-quarter view;
    and a mid shot framed as his portrait is"""
    lookdev_lights()
    base = path[:-4]
    s = 1 if QUICK else 2
    smp = 16 if QUICK else 48
    w, zc = 960 * RB.SHEET_PX, (1400 - 800) * RB.SHEET_PX  # sheet columns +-480 about his midline, rows 150-1450
    res = (480 * s, 650 * s)
    lookdev_render(base + "_bfront.png", (0, -6.0, zc), (0, 0, zc), ortho=w, res=res, samples=smp)
    lookdev_render(base + "_bside.png", (-6.0, 0.0, zc), (0, 0, zc), ortho=w, res=res, samples=smp)
    lookdev_render(base + "_bright.png", (6.0, 0.0, zc), (0, 0, zc), ortho=w, res=res, samples=smp)
    lookdev_render(base + "_b34.png", (-2.6, -4.4, 1.2), (0, 0, 0.9), res=(360 * s, 420 * s), samples=smp)
    # the head close, orthographic, as his head sheet draws it (side: tools/likeness.py --head)
    hw, hres = 0.45, (450 * s, 450 * s)
    lookdev_render(base + "_hside.png", (-6.0, 0.0, 1.55), (0, 0, 1.55), ortho=hw, res=hres, samples=smp)
    lookdev_render(base + "_hfront.png", (0, -6.0, 1.55), (0, 0, 1.55), ortho=hw, res=hres, samples=smp)
    lookdev_render(base + "_h34.png", (-0.8, -1.39, 1.6), (0, 0, 1.56), res=(400 * s, 400 * s), samples=smp)
    if os.environ.get("ROY_BACK"):  # look-dev: the views the sheet doesn't draw (behind, behind three-quarter, the head from behind)
        lookdev_render(base + "_bback.png", (0, 6.0, zc), (0, 0, zc), ortho=w, res=res, samples=smp)
        lookdev_render(base + "_bb34.png", (2.6, 4.4, 1.2), (0, 0, 0.9), res=(360 * s, 420 * s), samples=smp)
        lookdev_render(base + "_hback.png", (0, 6.0, 1.55), (0, 0, 1.55), ortho=hw, res=hres, samples=smp)
        lookdev_render(base + "_hb34.png", (0.8, 1.39, 1.6), (0, 0, 1.56), res=(400 * s, 400 * s), samples=smp)
    if os.environ.get("ROY_ZOOM"):  # look-dev: the lower face close, front-on (0.25 mm a pixel), for the mouth and dimple
        lookdev_render(base + "_hzoom.png", (0, -6.0, 1.49), (0, 0, 1.49), ortho=0.2, res=(800, 800), samples=smp)
    if os.environ.get("ROY_HAND"):  # look-dev: his right hand, close, front-on and from his right side
        hc = (RB.V_("wrist.R") + RB.V_("handTip.R")) / 2
        lookdev_render(base + "_handf.png", (hc.x, -6.0, hc.z), (hc.x, 0, hc.z), ortho=0.36, res=(360 * s, 360 * s), samples=smp)
        lookdev_render(base + "_hands.png", (-6.0, hc.y, hc.z), (0, hc.y, hc.z), ortho=0.36, res=(360 * s, 360 * s), samples=smp)
    if os.environ.get("ROY_DUMP"):  # look-dev measurement: the head's skin, world space, for profile checks
        import numpy as np
        o = bpy.data.objects["RoySkinHigh"]; V = np.empty(len(o.data.vertices) * 3); o.data.vertices.foreach_get("co", V)
        M = np.array(o.matrix_world); V = V.reshape(-1, 3) @ M[:3, :3].T + M[:3, 3]
        C = np.empty(len(o.data.vertices) * 4); o.data.color_attributes["detail"].data.foreach_get("color", C)
        np.save(os.environ["ROY_DUMP"], np.concatenate([V, C.reshape(-1, 4)[:, 2:3]], 1))  # x y z, the fade's coverage
    if os.environ.get("ROY_HEAD_ONLY"):
        return
    zm = (RH.PZ(512) - RB.HEAD_FLOOR) * RB.HEAD_K
    lookdev_render(base + "_bmid.png", (0, -6.0, zm), (0, 0, zm), ortho=1024 * RB.PXF, res=(512 * s, 512 * s), samples=smp)


if A.stage == "body" and CT:
    RC.lookdev(A.preview or os.path.join(A.out, "roy_ct.png"), lookdev_render, lookdev_lights, QUICK)
    log("done (Cape Town body stage)")
    raise SystemExit(0)
if A.stage == "body":
    body_lookdev(A.preview or os.path.join(A.out, "roy_body.png"))
    log("done (body stage)")
    raise SystemExit(0)

if CT:  # Cape Town's lows, bakes, rig and roy.mesh (roy_ct.py); Cape Town's tools/import_roy.mjs takes it from there
    out = os.path.join("build", "roy_ct", "out") if A.out == "build/assets" else A.out
    low, rig = RC.build(skin, hair, lashes, eyes, frame, body, out, QUICK)
    if A.preview:
        RC.low_lookdev(A.preview, low, eyes, lookdev_render, lookdev_lights, QUICK)
    log("done (Cape Town)")
    raise SystemExit(0)

# ---------------------------------------------------------------- GAME: the low model, baked, rigged and exported (roy_game.py)
import roy_game as RG
low, rig, attached = RG.build(skin, hair, frizz, lashes, eyes, frame, lenses, body, A.out, QUICK)


def game_lookdev(path):
    """the exported model alone (the atlas on the low mesh), front and three-quarter, and the head close: does the bake
    hold up?"""
    keep = {low, rig, *attached}
    for o in bpy.data.objects:
        if o.type == "MESH" and o not in keep:
            o.hide_render = True
    eye_m = eye_material("RoyEyePreview")
    for o in attached:
        if o.name.startswith("RoyEye"):
            o.data.materials.clear(); o.data.materials.append(eye_m)
    lookdev_lights()
    base = path[:-4]
    s = 1 if QUICK else 2
    smp = 16 if QUICK else 32
    w, zc = 960 * RB.SHEET_PX, (1400 - 800) * RB.SHEET_PX
    lookdev_render(base + "_gfront.png", (0, -6.0, zc), (0, 0, zc), ortho=w, res=(480 * s, 650 * s), samples=smp)
    lookdev_render(base + "_g34.png", (-2.6, -4.4, 1.2), (0, 0, 0.9), res=(360 * s, 420 * s), samples=smp)
    lookdev_render(base + "_ghead.png", (0, -6.0, 1.55), (0, 0, 1.55), ortho=0.45, res=(450 * s, 450 * s), samples=smp)
    lookdev_render(base + "_ghead34.png", (-0.8, -1.39, 1.6), (0, 0, 1.56), res=(400 * s, 400 * s), samples=smp)


if A.preview:
    game_lookdev(A.preview)
log("done (game)")
