# Shared helpers for STRIKELIGHT's Blender scripts. Run headless:
#   blender -b --factory-startup -P tools/blender/<script>.py -- --out <dir> --preview <png>
# Every asset is made by a committed script. Never hand-edit an exported file: change the script and rerun
# `npm run assets`.
import bpy, bmesh, sys, os, math, argparse, time
from mathutils import Vector, Matrix, Quaternion, Euler

T0 = time.time()


def log(*a):
    print(f"[{time.time() - T0:6.1f}s]", *a, flush=True)


def args():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    p = argparse.ArgumentParser()
    p.add_argument("--out", default="build/assets")
    p.add_argument("--preview", default="")
    p.add_argument("--quick", action="store_true", help="smaller bakes for iteration")
    p.add_argument("--skip-bake", action="store_true", help="rooftop: keep the last lightmap and arena.glb, render only the backdrop and env")
    p.add_argument("--stage", default="", help="stop after a stage and render it (head, body): for iterating on a sculpt")
    p.add_argument("--target", default="strikelight", help="roy: strikelight (the fighter) or ct (Cape Town's Roy)")
    return p.parse_known_args(argv)[0]


def reset():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    s = bpy.context.scene
    s.render.engine = "CYCLES"
    s.cycles.device = "CPU"
    s.unit_settings.system = "METRIC"
    return s


def obj_select(objs, active=None):
    bpy.ops.object.select_all(action="DESELECT")
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = active or (objs[0] if objs else None)


def apply_mods(o):
    obj_select([o])
    for m in list(o.modifiers):
        bpy.ops.object.modifier_apply(modifier=m.name)


def tri_count(o):
    me = o.evaluated_get(bpy.context.evaluated_depsgraph_get()).to_mesh()
    n = sum(len(p.vertices) - 2 for p in me.polygons)
    return n


def new_image(name, size, alpha=False, float_buffer=False, color=(0, 0, 0, 1)):
    img = bpy.data.images.new(name, size, size, alpha=alpha, float_buffer=float_buffer)
    img.generated_color = color
    return img


def principled(name, base=(0.02, 0.02, 0.025, 1), rough=0.4, metal=0.0, emit=None, emit_strength=0.0):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    b = m.node_tree.nodes.get("Principled BSDF")
    b.inputs["Base Color"].default_value = base
    b.inputs["Roughness"].default_value = rough
    b.inputs["Metallic"].default_value = metal
    if emit is not None:
        b.inputs["Emission Color"].default_value = emit
        b.inputs["Emission Strength"].default_value = emit_strength
    return m


def emission_mat(name, color, strength):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    for n in list(nt.nodes):
        nt.nodes.remove(n)
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    em = nt.nodes.new("ShaderNodeEmission")
    em.inputs["Color"].default_value = color
    em.inputs["Strength"].default_value = strength
    nt.links.new(em.outputs[0], out.inputs[0])
    return m


def bake(obj, img, kind, samples=16, selected_to_active=False, sources=(), extrusion=0.02, margin=6, pass_filter=None, clear=True):
    """Bake one pass of `obj` into `img` (an image texture node in each of its materials is made active). clear=False
    keeps what is already in the image (several objects baked into one atlas, each from its own sources)."""
    s = bpy.context.scene
    s.render.engine = "CYCLES"
    s.cycles.samples = samples
    s.render.bake.margin = margin
    s.render.bake.use_selected_to_active = selected_to_active
    s.render.bake.cage_extrusion = extrusion
    s.render.bake.max_ray_distance = extrusion * 3 if selected_to_active else 0
    for slot in obj.material_slots:
        nt = slot.material.node_tree
        node = nt.nodes.get("BAKE_TARGET") or nt.nodes.new("ShaderNodeTexImage")
        node.name = "BAKE_TARGET"
        node.image = img
        nt.nodes.active = node
    obj_select(list(sources) + [obj], obj)
    kw = dict(type=kind, margin=margin, use_selected_to_active=selected_to_active, use_clear=clear)
    if selected_to_active:
        kw["cage_extrusion"] = extrusion
    if pass_filter is not None:
        kw["pass_filter"] = pass_filter
    t = time.time()
    bpy.ops.object.bake(**kw)
    log(f"baked {kind} {img.size[0]}px in {time.time() - t:.1f}s")


def save_png(img, path):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    img.filepath_raw = path
    img.file_format = "PNG"
    img.save()


def encode_range(rgb, rng):
    """HDR -> 8-bit: stored = (linear / range) ^ (1/2.2). The game decodes with the same range."""
    import numpy as np
    return np.clip(rgb / rng, 0, 1) ** (1 / 2.2)


def hdr_to_png(src, dst, rng, drop_src=True, alpha=False):
    """Load a float render from disk and write it range-encoded as an 8-bit PNG (keeping its alpha if asked)."""
    import numpy as np
    im = bpy.data.images.load(src)
    w, h = im.size
    px = np.array(im.pixels[:], dtype=np.float32).reshape(h, w, 4)
    out = np.ones_like(px)
    out[..., :3] = encode_range(px[..., :3], rng)
    if alpha:
        out[..., 3] = px[..., 3]
    o = bpy.data.images.new(os.path.basename(dst), w, h, alpha=alpha)
    o.colorspace_settings.name = "Non-Color"
    o.pixels[:] = out.ravel()
    save_png(o, dst)
    bpy.data.images.remove(im)
    if drop_src:
        os.remove(src)
    return float(px[..., :3].max()), float((px[..., :3] > rng).mean() * 100)


def export_glb(path, objs, animations=False, skins=False, attributes=False, tangents=False):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    obj_select(objs)
    bpy.ops.export_scene.gltf(
        filepath=path,
        export_format="GLB",
        use_selection=True,
        export_apply=False,
        export_animations=animations,
        export_skins=skins,
        export_yup=True,
        export_normals=True,
        export_tangents=tangents,
        export_texcoords=True,
        export_materials="EXPORT",
        export_image_format="AUTO",
        export_extras=True,
        export_attributes=attributes,  # custom vertex attributes (names starting with _), e.g. Roy's eye frames
    )
    log("exported", path, f"{os.path.getsize(path) / 1024:.0f} KB")


def preview_render(path, cam_loc, cam_target, lens=50, res=(800, 450), samples=48, world=(0.004, 0.005, 0.01), exposure=0.0):
    s = bpy.context.scene
    cam_data = bpy.data.cameras.new("PreviewCam")
    cam_data.lens = lens
    cam = bpy.data.objects.new("PreviewCam", cam_data)
    s.collection.objects.link(cam)
    cam.location = cam_loc
    d = Vector(cam_target) - Vector(cam_loc)
    cam.rotation_euler = d.to_track_quat("-Z", "Y").to_euler()
    s.camera = cam
    s.render.resolution_x, s.render.resolution_y = res
    s.render.resolution_percentage = 100
    s.cycles.samples = samples
    s.cycles.use_denoising = True
    try:
        s.cycles.denoiser = "OPENIMAGEDENOISE"
    except Exception:
        pass
    s.view_settings.view_transform = "AgX"
    s.view_settings.look = "AgX - Punchy" if "AgX - Punchy" in [i.identifier for i in s.view_settings.bl_rna.properties["look"].enum_items] else "None"
    s.view_settings.exposure = exposure
    if world is not None:
        if not s.world:
            s.world = bpy.data.worlds.new("World")
        s.world.use_nodes = True
        bg = s.world.node_tree.nodes.get("Background")
        bg.inputs[0].default_value = (*world, 1)
    s.render.image_settings.file_format = "PNG"
    s.render.filepath = path
    os.makedirs(os.path.dirname(path), exist_ok=True)
    t = time.time()
    bpy.ops.render.render(write_still=True)
    log(f"preview {path} in {time.time() - t:.1f}s")
    return cam
