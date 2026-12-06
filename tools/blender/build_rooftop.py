# THE ROOFTOP: a wet concrete roof forty storeys up, at night, in the rain. Everything here is built by this script.
#
#   arena.glb       one joined static mesh with a single UV atlas: its diffuse lighting (direct + bounce, neon included)
#                   is baked by Cycles into arena_light.png; the alpha channel is wetness (puddles are 1).
#                   + the neon tubes as separate emissive meshes (the game flickers and pulses them)
#   backdrop.png    the city beyond the roof: an equirectangular Cycles render from the middle of the arena (the roof
#                   itself hidden), shown as the scene background. Far enough away that it doesn't need parallax. Its sky
#                   is transparent (alpha 0): the game draws the storm sky, the moon and the lightning behind the skyline.
#   env.hdr         the same view with the roof in it, small and HDR: what the fighters' glass and the wet floor reflect.
#
# Layout, in game units (metres; game x = Blender x, game z = -Blender y). The fight area is |x| <= 6.6, |z| <= 4.2:
#   long sides (z = +-4.6..4.9)  parapets, low enough for the camera to look over
#   east (x > 6.95)              the stairwell bulkhead with its door and sign, AC units either side
#   west (x < -6.95)             ductwork and crates; behind them the big sign on its scaffold, and the water tank
#   centre                       the duel circle: a broken ring and two start lines inlaid in the concrete; two skylights glow from below
import sys, os, random
sys.path.insert(0, os.path.dirname(__file__))
from common import *  # noqa
import numpy as np

A = args()
scene = reset()
QUICK = A.quick
rnd = random.Random(7)
LM = 1024 if QUICK else 2048

col_arena = bpy.data.collections.new("arena"); scene.collection.children.link(col_arena)
col_neon = bpy.data.collections.new("neon"); scene.collection.children.link(col_neon)
col_city = bpy.data.collections.new("city"); scene.collection.children.link(col_city)


def link(o, col):
    for c in list(o.users_collection):
        c.objects.unlink(o)
    col.objects.link(o)
    return o


def G(x, z, y=0.0):
    """game coordinates (x, z on the floor, y up) -> Blender"""
    return Vector((x, -z, y))


def box(name, x0, x1, z0, z1, y0, y1, mat, bevel=0.02, col=None):
    cx, cz, cy = (x0 + x1) / 2, (z0 + z1) / 2, (y0 + y1) / 2
    bpy.ops.mesh.primitive_cube_add(size=1, location=G(cx, cz, cy))
    o = bpy.context.active_object
    o.name = name
    o.scale = (abs(x1 - x0), abs(z1 - z0), abs(y1 - y0))
    bpy.ops.object.transform_apply(scale=True)
    if bevel > 0:
        b = o.modifiers.new("bevel", "BEVEL"); b.width = bevel; b.segments = 2; b.limit_method = "ANGLE"
    o.data.materials.append(mat)
    return link(o, col or col_arena)


def cyl(name, x, z, y0, h, r, mat, verts=24, col=None, axis="Y"):
    rot = (0, 0, 0) if axis == "Y" else ((0, math.pi / 2, 0) if axis == "X" else (math.pi / 2, 0, 0))
    if axis == "Y":
        loc = G(x, z, y0 + h / 2)
    elif axis == "X":
        loc = G(x + h / 2, z, y0)
    else:
        loc = G(x, z + h / 2, y0)
    bpy.ops.mesh.primitive_cylinder_add(vertices=verts, radius=r, depth=h, location=loc, rotation=rot)
    o = bpy.context.active_object
    o.name = name
    o.data.materials.append(mat)
    return link(o, col or col_arena)


def tube(name, pts, r, mat, col=None, res=6):
    """a neon tube along game-space points"""
    cu = bpy.data.curves.new(name, "CURVE")
    cu.dimensions = "3D"; cu.bevel_depth = r; cu.bevel_resolution = 2; cu.resolution_u = res
    sp = cu.splines.new("POLY")
    sp.points.add(len(pts) - 1)
    for i, p in enumerate(pts):
        v = G(*p)
        sp.points[i].co = (v.x, v.y, v.z, 1)
    o = bpy.data.objects.new(name, cu)
    o.data.materials.append(mat)
    (col or col_neon).objects.link(o)
    obj_select([o])
    bpy.ops.object.convert(target="MESH")
    return bpy.context.active_object


# ---------------------------------------------------------------- materials (what the bake sees)
def concrete():
    m = bpy.data.materials.new("Concrete"); m.use_nodes = True
    nt = m.node_tree; N, L = nt.nodes, nt.links
    b = N.get("Principled BSDF")
    tc = N.new("ShaderNodeTexCoord")
    nz = N.new("ShaderNodeTexNoise"); nz.inputs["Scale"].default_value = 1.6; nz.inputs["Detail"].default_value = 8
    L.new(tc.outputs["Object"], nz.inputs["Vector"])
    ramp = N.new("ShaderNodeValToRGB")
    ramp.color_ramp.elements[0].color = (0.05, 0.05, 0.055, 1); ramp.color_ramp.elements[1].color = (0.13, 0.13, 0.14, 1)
    L.new(nz.outputs["Fac"], ramp.inputs["Fac"])
    # tile seams on the floor: a 1.2 m grid, darker
    sx = N.new("ShaderNodeSeparateXYZ"); L.new(tc.outputs["Object"], sx.inputs[0])
    def seam(c):
        a = N.new("ShaderNodeMath"); a.operation = "PINGPONG"; a.inputs[1].default_value = 0.6; L.new(c, a.inputs[0])
        r = N.new("ShaderNodeMapRange"); r.inputs["From Min"].default_value = 0.0; r.inputs["From Max"].default_value = 0.012
        r.inputs["To Min"].default_value = 0.35; r.inputs["To Max"].default_value = 1.0; L.new(a.outputs[0], r.inputs["Value"])
        return r.outputs["Result"]
    mm = N.new("ShaderNodeMath"); mm.operation = "MINIMUM"
    L.new(seam(sx.outputs["X"]), mm.inputs[0]); L.new(seam(sx.outputs["Y"]), mm.inputs[1])
    mul = N.new("ShaderNodeMix"); mul.data_type = "RGBA"; mul.blend_type = "MULTIPLY"; mul.inputs["Factor"].default_value = 1.0
    L.new(ramp.outputs["Color"], mul.inputs[6])
    cv = N.new("ShaderNodeCombineColor"); L.new(mm.outputs[0], cv.inputs[0]); L.new(mm.outputs[0], cv.inputs[1]); L.new(mm.outputs[0], cv.inputs[2])
    L.new(cv.outputs[0], mul.inputs[7])
    L.new(mul.outputs[2], b.inputs["Base Color"])
    b.inputs["Roughness"].default_value = 0.7
    return m


M_CONC = concrete()
M_WALL = principled("Wall", base=(0.075, 0.07, 0.075, 1), rough=0.8)
M_METAL = principled("Metal", base=(0.2, 0.21, 0.23, 1), rough=0.45)
M_DARK = principled("DarkMetal", base=(0.045, 0.047, 0.052, 1), rough=0.5)
M_RUST = principled("Rust", base=(0.13, 0.07, 0.045, 1), rough=0.75)
M_PAINT = principled("Paint", base=(0.32, 0.3, 0.26, 1), rough=0.6)
M_STRIPE = principled("Stripe", base=(0.5, 0.36, 0.05, 1), rough=0.5)
M_DOOR = principled("Door", base=(0.1, 0.11, 0.13, 1), rough=0.45)
M_SKY = principled("Skylight", base=(0.02, 0.02, 0.02, 1), rough=0.2, emit=(1.0, 0.62, 0.32, 1), emit_strength=6.0)
M_INLAY = principled("Inlay", base=(0.25, 0.26, 0.3, 1), rough=0.3)


def neon_mat(name, rgb, strength):
    return emission_mat(name, (*rgb, 1), strength)


MAGENTA = (1.0, 0.1, 0.5)
CYAN = (0.1, 0.75, 1.0)
AMBER = (1.0, 0.55, 0.15)
N_MAG = neon_mat("neon_magenta", MAGENTA, 30)
N_CYAN = neon_mat("neon_cyan", CYAN, 18)
N_AMBER = neon_mat("neon_amber", AMBER, 14)
N_WHITE = neon_mat("neon_white", (0.85, 0.9, 1.0), 10)
N_RED = neon_mat("neon_red", (1.0, 0.05, 0.03), 40)
N_STAR = neon_mat("neon_star", (0.55, 0.6, 1.0), 2.2)

# ---------------------------------------------------------------- the roof
box("slab", -9.6, 9.6, -5.6, 5.6, -0.45, 0.0, M_CONC, bevel=0.0)
# the building beneath, dropping into the haze (its window lights come from the backdrop below)
for s in (-1, 1):
    # parapet + coping, the long sides
    box(f"parapet{s}", -9.6, 9.6, 4.62 * s, 4.92 * s, 0.0, 0.72, M_WALL)
    box(f"coping{s}", -9.65, 9.65, 4.57 * s, 4.97 * s, 0.72, 0.8, M_METAL, bevel=0.01)
    # a conduit along the inside of each parapet, with brackets
    cyl(f"conduit{s}", -9.0, 4.52 * s, 0.28, 18.0, 0.035, M_DARK, verts=10, axis="X")
    for i in range(12):
        box(f"bracket{s}_{i}", -8.4 + i * 1.5, -8.32 + i * 1.5, 4.48 * s, 4.62 * s, 0.22, 0.34, M_DARK, bevel=0.0)
    # a drain grate at each parapet's foot
    for x in (-5.0, 0.0, 5.0):
        box(f"drain{s}{x}", x - 0.3, x + 0.3, 4.3 * s, 4.6 * s, 0.0, 0.012, M_DARK, bevel=0.0)
    # warning stripes painted along the floor's edge
    for i in range(24):
        x = -8.8 + i * 0.75
        box(f"stripe{s}_{i}", x, x + 0.35, 4.42 * s, 4.58 * s, 0.0, 0.004, M_STRIPE, bevel=0.0)

# east: the stairwell bulkhead, its door, AC units
box("bulkhead", 6.95, 9.6, -2.15, 2.15, 0.0, 3.15, M_WALL, bevel=0.03)
box("bulkhead_cap", 6.88, 9.65, -2.22, 2.22, 3.15, 3.27, M_METAL, bevel=0.01)
box("door", 6.9, 6.97, -0.55, 0.55, 0.05, 2.2, M_DOOR, bevel=0.01)
box("door_frame_t", 6.86, 6.98, -0.65, 0.65, 2.2, 2.3, M_METAL, bevel=0.0)
box("awning", 6.25, 6.95, -0.85, 0.85, 2.55, 2.62, M_METAL, bevel=0.01)
box("door_step", 6.55, 6.95, -0.8, 0.8, 0.0, 0.12, M_CONC, bevel=0.01)
for s in (-1, 1):
    box(f"door_frame{s}", 6.86, 6.98, 0.55 * s, 0.65 * s, 0.0, 2.2, M_METAL, bevel=0.0)
    for k, (z0, z1) in enumerate(((2.35, 3.35), (3.45, 4.45))):
        z0, z1 = z0 * s, z1 * s
        box(f"ac{s}{k}", 6.95, 8.55, z0, z1, 0.18, 1.4, M_PAINT, bevel=0.03)
        box(f"ac_base{s}{k}", 6.9, 8.6, z0 - 0.05 * s, z1 + 0.05 * s, 0.0, 0.18, M_DARK, bevel=0.0)
        for j in range(7):  # grille slats on the face toward the fight
            y = 0.35 + j * 0.14
            box(f"ac_slat{s}{k}{j}", 6.92, 6.96, z0 + 0.08 * s, z1 - 0.08 * s, y, y + 0.05, M_DARK, bevel=0.0)
        cx = 7.75; cz = (z0 + z1) / 2
        cyl(f"ac_fan{s}{k}", cx, cz, 1.4, 0.08, 0.36, M_DARK, verts=24)
        cyl(f"ac_hub{s}{k}", cx, cz, 1.45, 0.06, 0.08, M_METAL, verts=12)
    # pipes from the AC units into the bulkhead
    cyl(f"ac_pipe{s}", 8.2, 2.25 * s, 0.5, 1.6, 0.05, M_RUST, verts=10)
# antennas on the bulkhead roof, with aircraft-warning lights
for i, (x, z, h) in enumerate(((8.0, -1.2, 3.8), (8.9, 0.9, 2.6), (7.6, 1.5, 1.6))):
    cyl(f"mast{i}", x, z, 3.27, h, 0.035, M_METAL, verts=8)
    bpy.ops.mesh.primitive_uv_sphere_add(radius=0.07, location=G(x, z, 3.27 + h + 0.05), segments=12, ring_count=6)
    o = bpy.context.active_object; o.name = f"beacon{i}"; o.data.materials.append(N_RED); link(o, col_neon)
    for k in range(3):  # guy wires as thin bars
        a = k * 2.094
        cyl(f"guy{i}{k}", x + 0.6 * math.cos(a) / 2, z + 0.6 * math.sin(a) / 2, 3.27, h * 0.6, 0.008, M_METAL, verts=4)

# west: ductwork and crates along the wall, the sign's scaffold, the water tank
box("duct", -7.6, -6.95, -3.9, 3.9, 0.0, 0.95, M_METAL, bevel=0.03)
for i in range(9):
    z = -3.8 + i * 0.95
    box(f"duct_seam{i}", -7.63, -6.92, z, z + 0.05, 0.0, 0.98, M_DARK, bevel=0.0)
box("crate_a", -7.8, -6.95, 3.95, 4.55, 0.0, 1.1, M_RUST, bevel=0.02)
box("crate_b", -7.7, -6.97, -4.55, -3.95, 0.0, 0.8, M_PAINT, bevel=0.02)
box("crate_c", -7.5, -7.0, -4.45, -4.0, 0.8, 1.25, M_RUST, bevel=0.02)
# scaffold: legs, cross-bars, and the sign's dark panel facing the arena
for z in (-3.6, -1.2, 1.2, 3.6):
    cyl(f"sc_leg{z}", -8.6, z, 0.0, 8.2, 0.06, M_DARK, verts=8)
    cyl(f"sc_leg_b{z}", -9.4, z, 0.0, 8.2, 0.06, M_DARK, verts=8)
for y in (1.4, 4.2, 8.0):
    cyl(f"sc_bar{y}", -8.6, -3.7, y, 7.4, 0.04, M_DARK, verts=6, axis="Z")
box("sign_panel", -8.75, -8.62, -3.9, 3.9, 1.6, 7.9, M_DARK, bevel=0.01)
box("catwalk", -8.6, -7.9, -3.9, 3.9, 1.38, 1.44, M_METAL, bevel=0.0)
# water tank on legs, behind the crates in the north-west corner
cyl("tank", -8.4, 3.0, 2.0, 2.4, 1.0, M_RUST, verts=32)
bpy.ops.mesh.primitive_cone_add(vertices=32, radius1=1.06, radius2=0.12, depth=0.6, location=G(-8.4, 3.0, 4.7))
o = bpy.context.active_object; o.name = "tank_roof"; o.data.materials.append(M_DARK); link(o, col_arena)
for k in range(4):
    a = k * math.pi / 2 + 0.4
    cyl(f"tank_leg{k}", -8.4 + 0.75 * math.cos(a), 3.0 + 0.75 * math.sin(a), 0.0, 2.0, 0.06, M_DARK, verts=8)
for k in range(5):
    cyl(f"tank_band{k}", -8.4, 3.0, 2.15 + k * 0.5, 0.04, 1.015, M_DARK, verts=32)

# the floor's set pieces: duel-circle inlay, skylights, cables, a few puddle rims
bpy.ops.mesh.primitive_torus_add(major_radius=2.45, minor_radius=0.03, major_segments=96, minor_segments=6, location=G(0, 0, 0.0))
o = bpy.context.active_object; o.name = "circle_ring"; o.scale = (1, 1, 0.25); o.data.materials.append(M_INLAY); link(o, col_arena)
for sx in (-1, 1):
    x = 4.3 * sx
    box(f"skylight{sx}", x - 0.85, x + 0.85, -0.85, 0.85, -0.02, 0.0, M_SKY, bevel=0.0)
    box(f"sky_frame_a{sx}", x - 0.95, x + 0.95, -0.95, -0.85, 0.0, 0.05, M_METAL, bevel=0.005)
    box(f"sky_frame_b{sx}", x - 0.95, x + 0.95, 0.85, 0.95, 0.0, 0.05, M_METAL, bevel=0.005)
    box(f"sky_frame_c{sx}", x - 0.95, x - 0.85, -0.85, 0.85, 0.0, 0.05, M_METAL, bevel=0.005)
    box(f"sky_frame_d{sx}", x + 0.85, x + 0.95, -0.85, 0.85, 0.0, 0.05, M_METAL, bevel=0.005)
    for k in (-1, 0, 1):  # glazing bars
        box(f"sky_bar{sx}{k}", x - 0.85, x + 0.85, k * 0.42 - 0.015, k * 0.42 + 0.015, 0.0, 0.03, M_METAL, bevel=0.0)
cyl("cable_a", -6.95, -3.2, 0.03, 3.4, 0.03, M_DARK, verts=8, axis="X")
cyl("cable_b", 3.2, -4.45, 0.03, 3.6, 0.025, M_DARK, verts=8, axis="X")

# ---------------------------------------------------------------- neon
# the sign on the scaffold: an original glyph, a broken ring struck through by a bolt (the game's mark)
ring = []
for i in range(41):
    a = math.radians(-50 + i * 7.5)
    ring.append((-8.55, 2.2 * math.cos(a), 4.75 + 2.2 * math.sin(a)))
tube("sign_ring", ring, 0.06, N_MAG)
ring2 = []
for i in range(41):
    a = math.radians(130 + i * 7.5)
    ring2.append((-8.55, 1.75 * math.cos(a), 4.75 + 1.75 * math.sin(a)))
tube("sign_ring_inner", ring2, 0.04, N_CYAN)
tube("sign_bolt", [(-8.5, -1.9, 2.5), (-8.5, 0.35, 4.55), (-8.5, -0.35, 4.95), (-8.5, 1.9, 7.0)], 0.07, N_WHITE)
for k in range(6):  # tick marks under the sign, like a meter
    z = -2.6 + k * 1.04
    tube(f"sign_tick{k}", [(-8.55, z, 1.9), (-8.55, z + 0.6, 1.9)], 0.035, N_MAG)
# a vertical sign on the bulkhead's face, beside the door: four stacked chevrons, cyan
for k in range(4):
    y = 1.2 + k * 0.42
    tube(f"chev{k}", [(6.9, 1.0, y), (6.9, 1.4, y + 0.22), (6.9, 1.8, y)], 0.03, N_CYAN)
tube("door_light", [(6.85, -0.5, 2.48), (6.85, 0.5, 2.48)], 0.025, N_AMBER)
# strips along the parapets' inner foot: the fight area's edge glows faintly cyan
for s in (-1, 1):
    tube(f"edge{s}", [(-9.0, 4.6 * s, 0.06), (9.0, 4.6 * s, 0.06)], 0.018, N_CYAN, res=1)
# the duel circle: a thin ring inlaid in the concrete, broken at the four quarters, and a start line for each
# fighter (very dim; the light of the fight does the rest)
for q in range(4):
    arc = []
    for i in range(19):
        a = math.radians(q * 90 + 6 + i * (78 / 18))
        arc.append((1.95 * math.cos(a), 1.95 * math.sin(a), 0.004))
    tube(f"duel_ring{q}", arc, 0.011, N_STAR, res=1)
for sx in (-1, 1):
    tube(f"duel_line{sx}", [(sx * 0.75, -0.3, 0.004), (sx * 0.75, 0.3, 0.004)], 0.016, N_STAR, res=1)

# ---------------------------------------------------------------- lights for the bake (where the neon is)
def area(name, loc, rgb, energy, size, target, shape="RECTANGLE", sy=None):
    ld = bpy.data.lights.new(name, "AREA"); ld.energy = energy; ld.color = rgb; ld.size = size
    if shape == "RECTANGLE":
        ld.shape = "RECTANGLE"; ld.size_y = sy or size
    o = bpy.data.objects.new(name, ld); scene.collection.objects.link(o); o.location = loc
    o.rotation_euler = (Vector(target) - Vector(loc)).to_track_quat("-Z", "Y").to_euler()
    return o


L_sign = area("L_sign", G(-8.3, 0, 4.7), MAGENTA, 1300, 4.4, G(0, 0, 0), sy=4.4)
L_sign.data.spread = math.radians(75)  # a pool of magenta under the sign, not a flood over the whole roof
area("L_door", G(6.6, 0, 2.5), AMBER, 260, 1.0, G(4.5, 0, 0), sy=0.3)
area("L_chev", G(6.7, 1.4, 1.8), CYAN, 140, 0.5, G(3.5, 1.4, 0.5), sy=1.6)
for sx in (-1, 1):
    area(f"L_sky{sx}", G(4.3 * sx, 0, 0.02), AMBER, 220, 1.7, G(4.3 * sx, 0, 4), sy=1.7)
    area(f"L_edge{sx}", G(0, 4.5 * sx, 0.12), CYAN, 420, 18, G(0, 0, 0.0), sy=0.1)
area("L_city", G(0, 0, 30), (0.32, 0.38, 0.8), 300, 30, G(0, 0, 0), sy=30)  # the night sky: just enough to read the roof


# ---------------------------------------------------------------- the city (for the backdrop and the reflections)
FOG = (0.05, 0.03, 0.06)
FOG_K = 1 / 230.0


def fogged(nt, shader_out):
    """haze by distance from the camera: mix toward the fog colour, 1 - exp(-d k)"""
    N, L = nt.nodes, nt.links
    cd = N.new("ShaderNodeCameraData")
    m1 = N.new("ShaderNodeMath"); m1.operation = "MULTIPLY"; m1.inputs[1].default_value = -FOG_K
    L.new(cd.outputs["View Distance"], m1.inputs[0])
    ex = N.new("ShaderNodeMath"); ex.operation = "EXPONENT"; L.new(m1.outputs[0], ex.inputs[0])
    f = N.new("ShaderNodeMath"); f.operation = "SUBTRACT"; f.inputs[0].default_value = 1.0; L.new(ex.outputs[0], f.inputs[1])
    fe = N.new("ShaderNodeEmission"); fe.inputs["Color"].default_value = (*FOG, 1); fe.inputs["Strength"].default_value = 1.0
    mx = N.new("ShaderNodeMixShader"); L.new(f.outputs[0], mx.inputs[0]); L.new(shader_out, mx.inputs[1]); L.new(fe.outputs[0], mx.inputs[2])
    return mx.outputs[0]


def fog_neon(name, rgb, strength):
    m = emission_mat(name, (*rgb, 1), strength)
    nt = m.node_tree
    em = nt.nodes["Emission"] if "Emission" in nt.nodes else [n for n in nt.nodes if n.type == "EMISSION"][0]
    out = [n for n in nt.nodes if n.type == "OUTPUT_MATERIAL"][0]
    nt.links.new(fogged(nt, em.outputs[0]), out.inputs[0])
    return m


def window_material(seed):
    m = bpy.data.materials.new(f"Windows{seed}"); m.use_nodes = True
    nt = m.node_tree; N, L = nt.nodes, nt.links
    for n in list(N):
        N.remove(n)
    out = N.new("ShaderNodeOutputMaterial")
    tc = N.new("ShaderNodeTexCoord")
    sx = N.new("ShaderNodeSeparateXYZ"); L.new(tc.outputs["Object"], sx.inputs[0])

    def m_(op, a, b=None):
        n = N.new("ShaderNodeMath"); n.operation = op
        for i, v in enumerate((a, b)):
            if v is None: continue
            if isinstance(v, (int, float)): n.inputs[i].default_value = v
            else: L.new(v, n.inputs[i])
        return n.outputs[0]
    h = m_("ADD", sx.outputs["X"], sx.outputs["Y"])
    col_i = m_("FLOOR", m_("DIVIDE", h, 1.6))
    row_i = m_("FLOOR", m_("DIVIDE", sx.outputs["Z"], 3.3))
    fu = m_("FRACT", m_("DIVIDE", h, 1.6))
    fv = m_("FRACT", m_("DIVIDE", sx.outputs["Z"], 3.3))
    inside = m_("MULTIPLY", m_("MULTIPLY", m_("GREATER_THAN", fu, 0.2), m_("LESS_THAN", fu, 0.8)),
                m_("MULTIPLY", m_("GREATER_THAN", fv, 0.3), m_("LESS_THAN", fv, 0.78)))
    # whole office floors lit at once, now and then
    rv = N.new("ShaderNodeCombineXYZ"); L.new(row_i, rv.inputs[0]); rv.inputs[1].default_value = seed * 3.1; rv.inputs[2].default_value = 0.5
    rw = N.new("ShaderNodeTexWhiteNoise"); rw.noise_dimensions = "3D"; L.new(rv.outputs[0], rw.inputs["Vector"])
    oi0 = N.new("ShaderNodeObjectInfo")
    row_lit = m_("GREATER_THAN", m_("FRACT", m_("ADD", rw.outputs["Value"], oi0.outputs["Random"])), 0.94)
    cv = N.new("ShaderNodeCombineXYZ"); L.new(col_i, cv.inputs[0]); L.new(row_i, cv.inputs[1]); cv.inputs[2].default_value = seed
    wn = N.new("ShaderNodeTexWhiteNoise"); wn.noise_dimensions = "3D"; L.new(cv.outputs[0], wn.inputs["Vector"])
    oi = N.new("ShaderNodeObjectInfo")
    rr = m_("FRACT", m_("ADD", wn.outputs["Value"], oi.outputs["Random"]))
    lit = m_("MULTIPLY", inside, m_("MAXIMUM", m_("GREATER_THAN", rr, 0.72), row_lit))
    # colour: mostly warm, some cool, a few coloured
    ramp = N.new("ShaderNodeValToRGB")
    els = ramp.color_ramp.elements
    els[0].position = 0.0; els[0].color = (0.75, 0.85, 1.0, 1)
    els[1].position = 0.72; els[1].color = (1.0, 0.62, 0.32, 1)
    e = els.new(0.88); e.color = (0.55, 0.75, 1.0, 1)
    e = els.new(0.95); e.color = (1.0, 0.25, 0.6, 1)
    e = els.new(0.99); e.color = (0.2, 1.0, 0.85, 1)
    ramp.color_ramp.interpolation = "CONSTANT"
    L.new(rr, ramp.inputs["Fac"])
    # windows dim with a per-window brightness
    br = m_("ADD", 0.15, m_("MULTIPLY", m_("POWER", wn.outputs["Value"], 2.0), 1.4))
    em = N.new("ShaderNodeEmission"); L.new(ramp.outputs["Color"], em.inputs["Color"])
    L.new(m_("MULTIPLY", lit, br), em.inputs["Strength"])
    bs = N.new("ShaderNodeBsdfPrincipled"); bs.inputs["Base Color"].default_value = (0.012, 0.013, 0.018, 1)
    bs.inputs["Roughness"].default_value = 0.35
    add = N.new("ShaderNodeAddShader"); L.new(bs.outputs[0], add.inputs[0]); L.new(em.outputs[0], add.inputs[1])
    L.new(fogged(nt, add.outputs[0]), out.inputs[0])
    return m


WIN = [window_material(i) for i in range(4)]
facade = box("facade", -9.6, 9.6, -5.6, 5.6, -40.0, -0.45, WIN[0], bevel=0.0, col=col_city)
ROOF_H = 0.0  # our roof; the street is 120 m below
STREET = -120.0
city_neon = [fog_neon("cn_mag", MAGENTA, 25), fog_neon("cn_cyan", CYAN, 20), fog_neon("cn_amber", AMBER, 18),
             fog_neon("cn_white", (0.9, 0.92, 1.0), 12), fog_neon("cn_violet", (0.55, 0.3, 1.0), 16)]
C_RED = fog_neon("cn_red", (1.0, 0.05, 0.03), 60)
placed = []
n_buildings = 140 if QUICK else 320
tries = 0
while len(placed) < n_buildings and tries < 20000:
    tries += 1
    ang = rnd.uniform(0, 2 * math.pi)
    d = 40 + (rnd.random() ** 1.5) * 320
    x, z = d * math.cos(ang), d * math.sin(ang)
    w, dd = rnd.uniform(9, 26), rnd.uniform(9, 26)
    if any(abs(x - px) < (w + pw) / 2 + 3 and abs(z - pz) < (dd + pd) / 2 + 3 for px, pz, pw, pd in placed):
        continue
    placed.append((x, z, w, dd))
    top = rnd.uniform(-60, 45) + (30 if d > 150 else 0)
    if d < 75:
        top = min(top, rnd.uniform(-40, -6))  # the nearest are below us: the parapet hides them, we're forty storeys up
    tower = 75 < d < 200 and rnd.random() < 0.12
    if tower:
        top = rnd.uniform(60, 120)
    mat = WIN[rnd.randrange(4)]
    box(f"b{len(placed)}", x - w / 2, x + w / 2, z - dd / 2, z + dd / 2, STREET, top, mat, bevel=0.0, col=col_city)
    # a setback tower on some
    if rnd.random() < 0.45:
        w2, d2 = w * rnd.uniform(0.45, 0.75), dd * rnd.uniform(0.45, 0.75)
        t2 = top + rnd.uniform(8, 40)
        box(f"b{len(placed)}t", x - w2 / 2, x + w2 / 2, z - d2 / 2, z + d2 / 2, top, t2, mat, bevel=0.0, col=col_city)
        top = t2
    # rooftop beacon, and now and then a neon sign or a vertical strip on the side facing us
    if tower:  # a landmark: a lit crown and a spire
        cw, cd_ = w * 0.42, dd * 0.42
        nm = city_neon[rnd.randrange(len(city_neon))]
        for k in range(3):
            y = top + 1 + k * 3.2
            box(f"crown{len(placed)}{k}", x - cw / 2, x + cw / 2, z - cd_ / 2, z + cd_ / 2, y, y + 0.6, nm, bevel=0.0, col=col_city)
        box(f"crowncore{len(placed)}", x - cw / 2 + 0.4, x + cw / 2 - 0.4, z - cd_ / 2 + 0.4, z + cd_ / 2 - 0.4, top, top + 10, WIN[0], bevel=0.0, col=col_city)
        cyl(f"spire{len(placed)}", x, z, top + 10, rnd.uniform(15, 35), 0.5, M_DARK, verts=6, col=col_city)
        top += 10
    if rnd.random() < 0.5 or tower:
        bpy.ops.mesh.primitive_uv_sphere_add(radius=0.6 + d * 0.004, location=G(x, z, top + (30 if tower else 1.5)), segments=8, ring_count=4)
        o = bpy.context.active_object; o.data.materials.append(C_RED); link(o, col_city)
    if rnd.random() < 0.3 and d < 220:
        nm = city_neon[rnd.randrange(len(city_neon))]
        # the face toward the arena
        fx, fz = -x / d, -z / d
        sx_ = x + fx * (w / 2 + 0.3) if abs(fx) > abs(fz) else x
        sz_ = z + fz * (dd / 2 + 0.3) if abs(fz) >= abs(fx) else z
        hgt = rnd.uniform(4, 14)
        y0 = top - hgt - rnd.uniform(2, 20)
        if abs(fx) > abs(fz):
            box(f"sign{len(placed)}", sx_ - 0.2, sx_ + 0.2, z - rnd.uniform(1, 4), z + rnd.uniform(1, 4), y0, y0 + hgt, nm, bevel=0.0, col=col_city)
        else:
            box(f"sign{len(placed)}", x - rnd.uniform(1, 4), x + rnd.uniform(1, 4), sz_ - 0.2, sz_ + 0.2, y0, y0 + hgt, nm, bevel=0.0, col=col_city)
# the street grid far below: long emissive lines (the traffic), in the haze
for i in range(-6, 7):
    box(f"st_x{i}", -400, 400, i * 48 - 1.5, i * 48 + 1.5, STREET, STREET + 0.2, city_neon[2], bevel=0.0, col=col_city)
    box(f"st_z{i}", i * 48 - 1.5, i * 48 + 1.5, -400, 400, STREET, STREET + 0.2, city_neon[3], bevel=0.0, col=col_city)

# the sky: dark violet overhead, a sodium-and-neon glow at the horizon where the haze catches the city's light
world = bpy.data.worlds.new("Night"); scene.world = world; world.use_nodes = True
wn_ = world.node_tree; WN, WL = wn_.nodes, wn_.links
bg = WN.get("Background")
tcw = WN.new("ShaderNodeTexCoord")
sep = WN.new("ShaderNodeSeparateXYZ"); WL.new(tcw.outputs["Generated"], sep.inputs[0])
grad = WN.new("ShaderNodeValToRGB")
ge = grad.color_ramp.elements
ge[0].position = 0.0; ge[0].color = (0.08, 0.035, 0.06, 1)
ge[1].position = 1.0; ge[1].color = (0.004, 0.005, 0.014, 1)
e = ge.new(0.08); e.color = (0.16, 0.07, 0.11, 1)
e = ge.new(0.32); e.color = (0.018, 0.016, 0.04, 1)
mr = WN.new("ShaderNodeMapRange"); mr.inputs["From Min"].default_value = 0.0; mr.inputs["From Max"].default_value = 0.6
WL.new(sep.outputs["Z"], mr.inputs["Value"])
WL.new(mr.outputs["Result"], grad.inputs["Fac"])
# clouds: a low ceiling of noise, lit from below
cl = WN.new("ShaderNodeTexNoise"); cl.inputs["Scale"].default_value = 3.0; cl.inputs["Detail"].default_value = 6; cl.inputs["Roughness"].default_value = 0.6
WL.new(tcw.outputs["Generated"], cl.inputs["Vector"])
clr = WN.new("ShaderNodeMapRange"); clr.inputs["From Min"].default_value = 0.45; clr.inputs["From Max"].default_value = 0.75
clr.inputs["To Min"].default_value = 0.0; clr.inputs["To Max"].default_value = 1.0
WL.new(cl.outputs["Fac"], clr.inputs["Value"])
mx = WN.new("ShaderNodeMix"); mx.data_type = "RGBA"; mx.blend_type = "SCREEN"
WL.new(clr.outputs["Result"], mx.inputs["Factor"])
WL.new(grad.outputs["Color"], mx.inputs[6]); mx.inputs[7].default_value = (0.09, 0.05, 0.1, 1)
WL.new(mx.outputs[2], bg.inputs["Color"])
bg.inputs["Strength"].default_value = 1.0
# haze over the whole scene, so distance reads (a thin volume; quick mode skips it)
if False:  # haze is done per material (fogged()), far cheaper than a volume in a panorama
    vol = WN.new("ShaderNodeVolumePrincipled")
    vol.inputs["Density"].default_value = 0.0035
    vol.inputs["Color"].default_value = (0.5, 0.42, 0.6, 1)
    WL.new(vol.outputs[0], WN.get("World Output").inputs["Volume"])

os.makedirs(A.out, exist_ok=True)

# ---------------------------------------------------------------- the bake: join the roof into one mesh, one atlas
for o in list(col_arena.objects):
    if any(m.type == "BEVEL" for m in o.modifiers):
        apply_mods(o)
arena_objs = [o for o in col_arena.objects if o.type == "MESH"]
obj_select(arena_objs, arena_objs[0])
bpy.ops.object.join()
arena = bpy.context.active_object
arena.name = "arena"
log("arena", tri_count(arena), "tris", len(arena.data.materials), "materials")

if not A.skip_bake:
    bm = bmesh.new(); bm.from_mesh(arena.data)
    gone = [f for f in bm.faces if f.normal.z < -0.98 and f.calc_center_median().z < 0.06]
    bmesh.ops.delete(bm, geom=gone, context="FACES")
    bm.to_mesh(arena.data); bm.free()
    log("dropped", len(gone), "unseen faces ->", tri_count(arena), "tris")
    obj_select([arena])
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.smart_project(angle_limit=math.radians(60), island_margin=0.0025, area_weight=0.0, scale_to_bounds=False)
    bpy.ops.object.mode_set(mode="OBJECT")
    # the floor is most of what the camera sees: give its islands twice the texel density (four times the area)
    me = arena.data
    uvl = me.uv_layers.active.data
    for poly in me.polygons:
        if poly.normal.z > 0.98 and poly.center.z < 0.02 and poly.area > 1.0:
            idx = list(poly.loop_indices)
            cx = sum(uvl[i].uv.x for i in idx) / len(idx); cy = sum(uvl[i].uv.y for i in idx) / len(idx)
            for i in idx:
                uvl[i].uv = ((uvl[i].uv.x - cx) * 2 + cx, (uvl[i].uv.y - cy) * 2 + cy)
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.pack_islands(margin=0.002, rotate=True, scale=True)
    bpy.ops.object.mode_set(mode="OBJECT")

    img_lm = new_image("arena_light", LM, float_buffer=True)
    bake(arena, img_lm, "COMBINED", samples=32 if QUICK else 160, margin=8, pass_filter={"EMIT", "DIRECT", "INDIRECT", "DIFFUSE"})

    # wetness: puddles on the floor (noise, in the low spots), damp elsewhere on flat tops, dry on walls
    wet = bpy.data.materials.new("WetMask"); wet.use_nodes = True
    nt = wet.node_tree; N, L = nt.nodes, nt.links
    for n in list(N):
        N.remove(n)
    out = N.new("ShaderNodeOutputMaterial"); em = N.new("ShaderNodeEmission")
    tc = N.new("ShaderNodeTexCoord"); geo = N.new("ShaderNodeNewGeometry")
    nz = N.new("ShaderNodeTexNoise"); nz.inputs["Scale"].default_value = 0.32; nz.inputs["Detail"].default_value = 5
    L.new(tc.outputs["Object"], nz.inputs["Vector"])
    pud = N.new("ShaderNodeMapRange"); pud.inputs["From Min"].default_value = 0.5; pud.inputs["From Max"].default_value = 0.56
    pud.inputs["To Min"].default_value = 0.35; pud.inputs["To Max"].default_value = 1.0
    L.new(nz.outputs["Fac"], pud.inputs["Value"])
    up = N.new("ShaderNodeSeparateXYZ"); L.new(geo.outputs["Normal"], up.inputs[0])
    flat = N.new("ShaderNodeMapRange"); flat.inputs["From Min"].default_value = 0.6; flat.inputs["From Max"].default_value = 0.95
    flat.inputs["To Min"].default_value = 0.08; flat.inputs["To Max"].default_value = 1.0
    L.new(up.outputs["Z"], flat.inputs["Value"])
    mul = N.new("ShaderNodeMath"); mul.operation = "MULTIPLY"
    L.new(pud.outputs["Result"], mul.inputs[0]); L.new(flat.outputs["Result"], mul.inputs[1])
    L.new(mul.outputs[0], em.inputs["Strength"]); L.new(em.outputs[0], out.inputs[0])
    saved = [s.material for s in arena.material_slots]
    for s in arena.material_slots:
        s.material = wet
    img_w = new_image("arena_wet", LM)
    bake(arena, img_w, "EMIT", samples=1, margin=8)
    for s, m in zip(arena.material_slots, saved):
        s.material = m

    # pack: rgb = lighting, encoded with a range so 8 bits hold the neon's glow: stored = (light / RANGE) ^ (1/2.2)
    RANGE = 6.0
    lm = np.array(img_lm.pixels[:], dtype=np.float32).reshape(LM, LM, 4)
    wt = np.array(img_w.pixels[:], dtype=np.float32).reshape(LM, LM, 4)
    pack = np.empty((LM, LM, 4), dtype=np.float32)
    pack[..., :3] = np.clip(lm[..., :3] / RANGE, 0, 1) ** (1 / 2.2)
    pack[..., 3] = np.clip(wt[..., 0], 0, 1)
    img_p = new_image("arena_light_packed", LM, alpha=True)
    img_p.colorspace_settings.name = "Non-Color"
    img_p.alpha_mode = "STRAIGHT"
    img_p.pixels[:] = pack.ravel()
    save_png(img_p, os.path.join(A.out, "arena_light.png"))
    log("lightmap: max", float(lm[..., :3].max()), "mean", float(lm[..., :3].mean()), "clipped %", float((lm[..., :3] > RANGE).mean() * 100))

    # export: the arena with an unlit material carrying the atlas (the game replaces it with its own shader), and the neon
    arena.data.materials.clear()
    am = emission_mat("ArenaBaked", (1, 1, 1, 1), 1.0)
    tn = am.node_tree.nodes.new("ShaderNodeTexImage"); tn.image = img_p
    am.node_tree.links.new(tn.outputs["Color"], am.node_tree.nodes["Emission"].inputs["Color"])
    arena.data.materials.append(am)
    img_p.pack()
    neon_objs = [o for o in col_neon.objects if o.type == "MESH"]
    for o in neon_objs:
        o["neon"] = o.active_material.name
    export_glb(os.path.join(A.out, "arena.glb"), [arena] + neon_objs)
    log("neon pieces", len(neon_objs), "tris", sum(tri_count(o) for o in neon_objs))
    # put the bake materials back for the renders below
    arena.data.materials.clear()
    for m in saved:
        arena.data.materials.append(m)
else:
    # backdrop-only run: the last lightmap and arena.glb stand; the scene is only rendered from here on
    neon_objs = [o for o in col_neon.objects if o.type == "MESH"]

# ---------------------------------------------------------------- backdrop: the city alone, equirectangular
cam_d = bpy.data.cameras.new("Pano"); cam_d.type = "PANO"
try:
    cam_d.panorama_type = "EQUIRECTANGULAR"
except Exception:
    cam_d.cycles.panorama_type = "EQUIRECTANGULAR"
cam = bpy.data.objects.new("Pano", cam_d); scene.collection.objects.link(cam)
cam.location = G(0, 0, 1.5)
cam.rotation_euler = (math.pi / 2, 0, -math.pi / 2)  # looking along +x at the centre of the image
scene.camera = cam
scene.view_settings.view_transform = "Standard"
scene.view_settings.look = "None"
scene.cycles.use_denoising = True
# the sky is left transparent: the game draws its own storm sky (the moon, the lightning) behind the skyline
scene.render.film_transparent = True
arena.hide_render = True
for o in neon_objs:
    o.hide_render = True
for o in scene.objects:
    if o.type == "LIGHT":
        o.hide_render = True
w_, h_ = (1024, 512) if QUICK else (4096, 2048)
scene.render.resolution_x, scene.render.resolution_y = w_, h_
scene.render.resolution_percentage = 100
scene.cycles.samples = 16 if QUICK else 64
scene.render.image_settings.file_format = "OPEN_EXR"
scene.render.image_settings.color_mode = "RGBA"
scene.render.filepath = os.path.join(A.out, "backdrop.exr")
t = time.time()
bpy.ops.render.render(write_still=True)
BG_RANGE = 4.0
mx_, clip_ = hdr_to_png(os.path.join(A.out, "backdrop.exr"), os.path.join(A.out, "backdrop.png"), BG_RANGE, alpha=True)
log(f"backdrop {w_}x{h_} in {time.time() - t:.1f}s; max {mx_:.1f}, clipped {clip_:.2f}%")

# reflections: everything, small, HDR, the night sky included
scene.render.film_transparent = False
scene.render.image_settings.file_format = "HDR"
scene.render.image_settings.color_mode = "RGB"
arena.hide_render = False
for o in neon_objs:
    o.hide_render = False
for o in scene.objects:
    if o.type == "LIGHT":
        o.hide_render = False
cam.location = G(0, 0, 1.2)
scene.render.resolution_x, scene.render.resolution_y = (256, 128) if QUICK else (1024, 512)
scene.cycles.samples = 24 if QUICK else 96
scene.render.filepath = os.path.join(A.out, "env.hdr")
t = time.time()
bpy.ops.render.render(write_still=True)
log(f"env in {time.time() - t:.1f}s")

# ---------------------------------------------------------------- preview: how it looks from the fight camera
if A.preview:
    scene.view_settings.view_transform = "AgX"
    scene.render.image_settings.file_format = "PNG"
    preview_render(A.preview, G(0.2, -5.6, 1.45), G(0.0, 0.0, 1.0), lens=24, res=(960, 432) if not QUICK else (480, 216),
                   samples=48 if not QUICK else 12, world=None)
log("done")
