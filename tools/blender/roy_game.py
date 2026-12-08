# Roy for the game: the HIGH model (roy_head.py, roy_body.py) brought down to a phone's budget and rigged to the game's
# 21 bones (roy_body.J), exported as roy.glb + roy_rig.json.
#
#   Roy       one skinned mesh: his body (the clothed forms remeshed into one even shell), his head (the sculpted face
#             decimated: it keeps its features) and his hair (the coils remeshed into one coily shell). One atlas, baked
#             from HIGH: colour, normals (the collar, buttons, pocket, folds, the watch, the coils, his features) and
#             roughness. The face gets a bigger share of the atlas than its size would give it.
#   RoyEye.*  his eyes, low spheres; each vertex carries its direction in the eye's own frame (_EYE) for the game's
#             eye shader (src/render/roy_eye.ts). Children of the head bone.
#   RoyFrame / RoyLens   his glasses, children of the head bone.
import math
import os
import bpy
import numpy as np
from mathutils import Vector

from common import apply_mods, obj_select, tri_count, new_image, bake, save_png, export_glb, log
import roy_body as RB

BUDGET = {"body": 6500, "head": 5000, "hair": 1600, "frame": 1000, "lens": 120}


def dup(o, name):
    c = o.copy()
    c.data = o.data.copy()
    c.name = name
    for m in list(c.modifiers):
        c.modifiers.remove(m)
    bpy.context.scene.collection.objects.link(c)
    return c


def decimate(o, tris):
    n = tri_count(o)
    if n > tris:
        d = o.modifiers.new("dec", "DECIMATE"); d.ratio = tris / n; d.use_collapse_triangulate = True
        apply_mods(o)
    return o


def remesh(o, voxel):
    o.data.remesh_voxel_size = voxel
    o.data.use_remesh_preserve_volume = True
    obj_select([o]); bpy.ops.object.voxel_remesh()
    return o


def join(objs, name):
    obj_select(objs, objs[0]); bpy.ops.object.join()
    o = bpy.context.active_object; o.name = name
    return o


def unwrap(o, scale):
    """its own UVs (smart projection), scaled about the middle so packing gives it `scale` times the texels"""
    obj_select([o])
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.smart_project(angle_limit=math.radians(60), island_margin=0.01, area_weight=0.6)
    bpy.ops.object.mode_set(mode="OBJECT")
    uv = o.data.uv_layers.active.data
    a = np.empty(len(uv) * 2); uv.foreach_get("uv", a)
    uv.foreach_set("uv", (a - 0.5) * scale + 0.5)


def build_low(skin, hair, body, quick):
    """the one mesh: body shell + head + hair, UV'd into one atlas"""
    parts = [dup(body[k], f"_low.{k}") for k in ("shirt", "skin", "jeans", "shoes", "soles")]
    for p in parts:
        obj_select([p]); bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    shell = join(parts, "RoyBodyLow")
    remesh(shell, 0.011)
    sm = shell.modifiers.new("sm", "CORRECTIVE_SMOOTH"); sm.iterations = 4; sm.use_only_smooth = True
    apply_mods(shell)
    decimate(shell, BUDGET["body"])
    head = decimate(dup(skin, "RoyHeadLow"), BUDGET["head"])
    hl = remesh(dup(hair, "RoyHairLow"), 0.0045)
    decimate(hl, BUDGET["hair"])
    log("LOW body", tri_count(shell), "head", tri_count(head), "hair", tri_count(hl))
    unwrap(shell, 1.0); unwrap(head, 2.6); unwrap(hl, 1.3)  # the face gets about 7x its share of texels
    low = join([shell, head, hl], "Roy")
    obj_select([low])
    bpy.ops.object.mode_set(mode="EDIT"); bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.pack_islands(rotate=True, margin=0.004)
    bpy.ops.object.mode_set(mode="OBJECT")
    bpy.ops.object.shade_smooth()
    # the head and hair go with the head bone; remember which vertices are theirs (the body's are the rest)
    return low, len(shell.data.vertices) if False else None


def bake_atlas(low, sources, out_dir, quick):
    size = 1024 if quick else 2048
    m = bpy.data.materials.new("RoyBaked"); m.use_nodes = True
    low.data.materials.clear(); low.data.materials.append(m)
    imgs = {}
    for kind, name, cs in (("DIFFUSE", "roy_albedo", "sRGB"), ("NORMAL", "roy_normal", "Non-Color"),
                           ("ROUGHNESS", "roy_rough", "Non-Color")):
        img = new_image(name, size, color=(0.5, 0.5, 1, 1) if kind == "NORMAL" else (0.5, 0.5, 0.5, 1))
        img.colorspace_settings.name = cs
        bake(low, img, kind, samples=1 if kind != "DIFFUSE" else 4, selected_to_active=True, sources=sources,
             extrusion=0.02, margin=8, pass_filter={"COLOR"} if kind == "DIFFUSE" else None)
        save_png(img, os.path.join(out_dir, name + ".png"))
        imgs[kind] = img
    # the exported material: the atlas on a plain Principled (the game reads it as MeshStandardMaterial)
    nt = m.node_tree; b = nt.nodes.get("Principled BSDF")
    for n in [n for n in nt.nodes if n.name == "BAKE_TARGET"]:
        nt.nodes.remove(n)
    tc = nt.nodes.new("ShaderNodeTexImage"); tc.image = imgs["DIFFUSE"]; nt.links.new(tc.outputs["Color"], b.inputs["Base Color"])
    tr = nt.nodes.new("ShaderNodeTexImage"); tr.image = imgs["ROUGHNESS"]
    sep = nt.nodes.new("ShaderNodeSeparateColor"); nt.links.new(tr.outputs["Color"], sep.inputs["Color"])
    nt.links.new(sep.outputs["Red"], b.inputs["Roughness"])
    tn = nt.nodes.new("ShaderNodeTexImage"); tn.image = imgs["NORMAL"]
    nm = nt.nodes.new("ShaderNodeNormalMap"); nt.links.new(tn.outputs["Color"], nm.inputs["Color"])
    nt.links.new(nm.outputs["Normal"], b.inputs["Normal"])
    b.inputs["Metallic"].default_value = 0.0
    return m


def eye_lows(eyes):
    """low spheres in the high eyes' places and frames, carrying each vertex's direction in the eye's frame"""
    out = []
    for e in eyes:
        me = bpy.data.meshes.new(e.name + "Low")
        import bmesh
        bm = bmesh.new()
        r = max(e.dimensions) / 2 / max(e.scale)
        bmesh.ops.create_uvsphere(bm, u_segments=20, v_segments=14, radius=r)
        bm.to_mesh(me); bm.free()
        o = bpy.data.objects.new("RoyEye" + (".L" if e.location.x > 0 else ".R"), me)
        bpy.context.scene.collection.objects.link(o)
        o.matrix_world = e.matrix_world.copy()
        co = np.empty(len(me.vertices) * 3); me.vertices.foreach_get("co", co); co = co.reshape(-1, 3)
        d = co / np.linalg.norm(co, axis=1, keepdims=True)
        a = me.attributes.new("_EYE", "FLOAT_VECTOR", "POINT"); a.data.foreach_set("vector", d.astype(np.float32).ravel())
        bpy.ops.object.select_all(action="DESELECT")
        mm = bpy.data.materials.new("RoyStormEye"); mm.use_nodes = True
        mm.node_tree.nodes.get("Principled BSDF").inputs["Emission Color"].default_value = (0.5, 0.4, 1.0, 1)
        me.materials.append(mm)
        for p in me.polygons: p.use_smooth = True
        out.append(o)
    return out


def glasses_lows(frame, lenses):
    f = decimate(dup(frame, "RoyFrame"), BUDGET["frame"])
    f.data.materials.clear()
    fm = bpy.data.materials.new("RoyFrame"); fm.use_nodes = True
    b = fm.node_tree.nodes.get("Principled BSDF")
    b.inputs["Base Color"].default_value = (0.024, 0.026, 0.03, 1); b.inputs["Metallic"].default_value = 0.85
    b.inputs["Roughness"].default_value = 0.3
    f.data.materials.append(fm)
    ln = decimate(dup(lenses, "RoyLens"), BUDGET["lens"])
    ln.data.materials.clear()
    lm = bpy.data.materials.new("RoyLens"); lm.use_nodes = True
    b = lm.node_tree.nodes.get("Principled BSDF")
    b.inputs["Base Color"].default_value = (0.9, 0.93, 1.0, 1); b.inputs["Alpha"].default_value = 0.14
    b.inputs["Roughness"].default_value = 0.05
    lm.surface_render_method = "BLENDED"
    ln.data.materials.append(lm)
    return f, ln


def rig_and_export(low, attached, out_dir, head_verts_z=1.47):
    arm_data = bpy.data.armatures.new("RoyRig")
    rig = bpy.data.objects.new("RoyRig", arm_data)
    bpy.context.scene.collection.objects.link(rig)
    obj_select([rig])
    bpy.ops.object.mode_set(mode="EDIT")
    eb = arm_data.edit_bones
    V = lambda k: Vector(RB.J[k])
    for name, h, t, parent in RB.BONES:
        b = eb.new(name)
        b.head = V(h); b.tail = V(t)
        b.align_roll(Vector((0, -1, 0)) if abs((V(t) - V(h)).normalized().y) < 0.9 else Vector((0, 0, 1)))
    for name, h, t, parent in RB.BONES:
        if parent:
            eb[name].parent = eb[parent]
            eb[name].use_connect = (eb[parent].tail - eb[name].head).length < 1e-4
    bpy.ops.object.mode_set(mode="OBJECT")
    obj_select([low, rig], rig)
    bpy.ops.object.parent_set(type="ARMATURE_AUTO")

    # the head and hair ride the head bone; the neck blends into it. Bone heat can't be trusted on the open head, and a
    # missed vertex makes the exporter drop the skin: every vertex gets weights here
    def seg(p, a, b):
        ab = b - a
        t = max(0.0, min(1.0, (p - a).dot(ab) / max(ab.length_squared, 1e-9)))
        return (p - (a + ab * t)).length
    groups = {g.name: g for g in low.vertex_groups}
    for n, *_ in RB.BONES:
        if n not in groups: groups[n] = low.vertex_groups.new(name=n)
    mw = low.matrix_world
    missed = 0
    for v in low.data.vertices:
        p = mw @ v.co
        head_k = max(0.0, min(1.0, (p.z - 1.45) / 0.05)) if abs(p.x) < 0.16 else 0.0
        if head_k > 0 and p.z > 1.43:
            for g in v.groups: low.vertex_groups[g.group].remove([v.index])
            groups["head"].add([v.index], head_k, "REPLACE")
            if head_k < 1: groups["neck"].add([v.index], 1 - head_k, "REPLACE")
            continue
        if not any(g.weight > 1e-4 for g in v.groups):
            name = min(RB.BONES, key=lambda b: seg(p, V(b[1]), V(b[2])))[0]
            groups[name].add([v.index], 1.0, "REPLACE"); missed += 1
    log("rigged:", missed, "vertices given to their nearest bone")
    # the eyes and the glasses go with the head
    for o in attached:
        mwo = o.matrix_world.copy()
        o.parent = rig; o.parent_type = "BONE"; o.parent_bone = "head"
        o.matrix_world = mwo
    import json
    rig_json = {"joints": {k: [round(v[0], 5), round(v[2], 5), round(-v[1], 5)] for k, v in RB.J.items()},
                "bones": [[n, h, t, p] for n, h, t, p in RB.BONES]}
    with open(os.path.join(out_dir, "roy_rig.json"), "w") as fh:
        json.dump(rig_json, fh, indent=1)
    path = os.path.join(out_dir, "roy.glb")
    export_glb(path, [low, rig] + attached, animations=False, skins=True, attributes=True)
    log("Roy:", tri_count(low) + sum(tri_count(o) for o in attached), "triangles")
    return rig


def build(skin, hair, lashes, eyes, frame, lenses, body, out_dir, quick):
    low, _ = build_low(skin, hair, body, quick)
    sources = [skin, hair, lashes] + [body[k] for k in ("shirt", "collar", "buttons", "skin", "jeans", "shoes", "soles",
                                                        "watch", "watch_face")]
    bake_atlas(low, sources, out_dir, quick)
    attached = eye_lows(eyes) + list(glasses_lows(frame, lenses))
    rig = rig_and_export(low, attached, out_dir)
    return low, rig, attached
