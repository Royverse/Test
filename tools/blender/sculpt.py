# Sculpting by script: the forms (ellipsoids, tapered tubes, tori), fusing them (voxel remesh), carving (booleans),
# and brushes that push the fused surface the way a sculptor's would (draw, dent, crease, smooth), so a face can be
# shaped point by point and rebuilt exactly the same on every run.
import bpy, bmesh, math
from mathutils import Vector, Matrix, Quaternion
from mathutils.kdtree import KDTree
from mathutils.bvhtree import BVHTree
from common import obj_select, apply_mods, log


def link(o):
    bpy.context.scene.collection.objects.link(o)
    return o


def ellipsoid(name, co, r, rot=(0, 0, 0), seg=40, rings=20):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=seg, ring_count=rings, radius=1, location=co, rotation=rot)
    o = bpy.context.active_object
    o.name = name
    o.scale = r
    apply_mods(o)
    obj_select([o]); bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    return o


def chain(name, pts, sub=2):
    """A tapered tube through points [(co, rx, ry)] (skin modifier), applied."""
    me = bpy.data.meshes.new(name)
    me.from_pydata([Vector(p[0]) for p in pts], [(i, i + 1) for i in range(len(pts) - 1)], [])
    o = link(bpy.data.objects.new(name, me))
    o.modifiers.new("skin", "SKIN")
    for i, p in enumerate(pts):
        me.skin_vertices[0].data[i].radius = (p[1], p[2])
    me.skin_vertices[0].data[0].use_root = True
    s = o.modifiers.new("sub", "SUBSURF"); s.levels = sub
    apply_mods(o)
    return o


def torus(name, co, major, minor, axis=(0, 0, 1), scale=(1, 1, 1), seg=48, mseg=12):
    bpy.ops.mesh.primitive_torus_add(major_radius=major, minor_radius=minor, major_segments=seg, minor_segments=mseg, location=co)
    o = bpy.context.active_object
    o.name = name
    o.rotation_mode = "QUATERNION"
    o.rotation_quaternion = Vector(axis).normalized().to_track_quat("Z", "Y")
    o.scale = scale
    obj_select([o]); bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    return o


def box(name, co, size, rot=(0, 0, 0), bevel=0.0, seg=2):
    bpy.ops.mesh.primitive_cube_add(size=2, location=co, rotation=rot)
    o = bpy.context.active_object
    o.name = name
    o.scale = size
    obj_select([o]); bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    if bevel > 0:
        b = o.modifiers.new("bev", "BEVEL"); b.width = bevel; b.segments = seg
        apply_mods(o)
    return o


def join(objs, name):
    obj_select(objs, objs[0])
    bpy.ops.object.join()
    o = bpy.context.active_object
    o.name = name
    return o


def remesh(o, voxel, smooth=0, lap=0, lam=0.5):
    """fuse everything inside into one clean surface, then relax it"""
    o.data.remesh_voxel_size = voxel
    o.data.use_remesh_preserve_volume = True
    obj_select([o])
    bpy.ops.object.voxel_remesh()
    if smooth:
        m = o.modifiers.new("cs", "CORRECTIVE_SMOOTH"); m.iterations = smooth; m.smooth_type = "LENGTH_WEIGHTED"; m.use_only_smooth = True
    if lap:
        m = o.modifiers.new("lap", "LAPLACIANSMOOTH"); m.iterations = lap; m.lambda_factor = lam
    apply_mods(o)
    return o


def boolean(o, cutter, op="DIFFERENCE", keep=False):
    m = o.modifiers.new("bool", "BOOLEAN"); m.operation = op; m.object = cutter; m.solver = "EXACT"
    apply_mods(o)
    if not keep:
        bpy.data.objects.remove(cutter, do_unlink=True)
    return o


def fused(name, forms, voxel, smooth=4, lap=2):
    o = join(forms, name)
    return remesh(o, voxel, smooth, lap)


# ---------------------------------------------------------------- brushes (on a fused, dense surface)
def _falloff(d, r):
    if d >= r:
        return 0.0
    x = d / r
    return (1 - x * x) ** 2  # smooth, no crease at the rim


class Sculpt:
    """Brushes over one mesh. Each brush moves vertices inside its radius, weighted by a smooth falloff."""

    def __init__(self, o):
        self.o = o
        self.bm = bmesh.new()
        self.bm.from_mesh(o.data)
        self.bm.verts.ensure_lookup_table()
        self._tree()

    def _tree(self):
        self._bvh = None
        self.bm.normal_update()
        self.kd = KDTree(len(self.bm.verts))
        for v in self.bm.verts:
            self.kd.insert(v.co, v.index)
        self.kd.balance()

    def hit(self, origin, direction):
        """where a ray first meets the surface: (point, normal), or (None, None)"""
        if self._bvh is None:
            self._bvh = BVHTree.FromBMesh(self.bm)
        loc, nrm, _, _ = self._bvh.ray_cast(Vector(origin), Vector(direction).normalized())
        return loc, nrm

    def front(self, x, z, lift=0.0):
        """the surface point seen straight on from the front at (x, z), lifted off it along its normal"""
        p, n = self.hit((x, -1.0, z), (0, 1, 0))
        return p + n * lift if p is not None else None

    def side(self, s, y, z, lift=0.0):
        p, n = self.hit((s * 1.0, y, z), (-s, 0, 0))
        return p + n * lift if p is not None else None

    def near(self, c, r):
        return [(self.bm.verts[i], d) for (_, i, d) in self.kd.find_range(Vector(c), r)]

    def draw(self, c, r, amount, direction=None, scale=(1, 1, 1)):
        """push the surface out (amount > 0) or in along its normals, or along a fixed direction; scale stretches the
        brush's footprint (an elliptical stamp)"""
        c = Vector(c); sx, sy, sz = scale
        R = r * max(scale)
        for v, _ in self.near(c, R):
            d = v.co - c
            dd = math.sqrt((d.x / sx) ** 2 + (d.y / sy) ** 2 + (d.z / sz) ** 2)
            w = _falloff(dd, r)
            if w <= 0:
                continue
            n = Vector(direction).normalized() if direction is not None else v.normal
            v.co += n * amount * w
        self._tree()

    def line(self, pts, r, amount, direction=None, steps=6):
        """a stroke: brush stamps along a polyline (a crease when amount < 0)"""
        P = [Vector(p) for p in pts]
        acc = {}
        for i in range(len(P) - 1):
            for k in range(steps):
                c = P[i].lerp(P[i + 1], k / steps)
                for v, d in self.near(c, r):
                    w = _falloff(d, r)
                    acc[v.index] = max(acc.get(v.index, 0.0), w)
        for c in [P[-1]]:
            for v, d in self.near(c, r):
                acc[v.index] = max(acc.get(v.index, 0.0), _falloff(d, r))
        for i, w in acc.items():
            v = self.bm.verts[i]
            n = Vector(direction).normalized() if direction is not None else v.normal
            v.co += n * amount * w
        self._tree()

    def move(self, c, r, offset):
        """grab: move a region by an offset (a lip corner up, a cheek out)"""
        c = Vector(c); off = Vector(offset)
        for v, d in self.near(c, r):
            v.co += off * _falloff(d, r)
        self._tree()

    def flatten(self, c, r, normal, strength=1.0):
        """press the surface onto a plane through c"""
        c = Vector(c); n = Vector(normal).normalized()
        for v, d in self.near(c, r):
            h = (v.co - c).dot(n)
            if h > 0:
                v.co -= n * h * strength * _falloff(d, r)
        self._tree()

    def smooth(self, c=None, r=None, iters=2, f=0.5):
        verts = [v for v, _ in self.near(c, r)] if c is not None else list(self.bm.verts)
        for _ in range(iters):
            new = {}
            for v in verts:
                if not v.link_edges:
                    continue
                avg = Vector()
                for e in v.link_edges:
                    avg += e.other_vert(v).co
                avg /= len(v.link_edges)
                w = f * (_falloff((v.co - Vector(c)).length, r) if c is not None else 1.0)
                new[v] = v.co.lerp(avg, w)
            for v, co in new.items():
                v.co = co
        self._tree()

    def free(self):
        """done looking (rays only): leave the mesh as it was, its attributes untouched"""
        self.bm.free()

    def done(self):
        self.bm.to_mesh(self.o.data)
        self.bm.free()
        self.o.data.update()
        return self.o


def shade_smooth(o):
    obj_select([o]); bpy.ops.object.shade_smooth()
    return o


# ---------------------------------------------------------------- materials for the sculpt's renders and bakes
def mat(name, base, rough=0.5, metal=0.0, sss=0.0, sss_r=(0.02, 0.008, 0.004), coat=0.0, spec=0.5, sheen=0.0, emit=None, emit_k=0.0,
        alpha=1.0, transmission=0.0, ior=1.45):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    b = m.node_tree.nodes.get("Principled BSDF")
    b.inputs["Base Color"].default_value = (*base, 1) if len(base) == 3 else base
    b.inputs["Roughness"].default_value = rough
    b.inputs["Metallic"].default_value = metal
    b.inputs["Specular IOR Level"].default_value = spec
    if sss > 0:
        b.inputs["Subsurface Weight"].default_value = sss
        b.inputs["Subsurface Radius"].default_value = sss_r
        b.inputs["Subsurface Scale"].default_value = 1.0
    if coat > 0:
        b.inputs["Coat Weight"].default_value = coat
    if sheen > 0:
        b.inputs["Sheen Weight"].default_value = sheen
    if emit is not None:
        b.inputs["Emission Color"].default_value = (*emit, 1)
        b.inputs["Emission Strength"].default_value = emit_k
    if transmission > 0:
        b.inputs["Transmission Weight"].default_value = transmission
        b.inputs["IOR"].default_value = ior
    if alpha < 1:
        b.inputs["Alpha"].default_value = alpha
    return m


def set_mat(o, m):
    o.data.materials.clear()
    o.data.materials.append(m)
    return o


def node_mat(name):
    """an empty node material: returns (material, nodes, links, out, principled)"""
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    return m, nt.nodes, nt.links, nt.nodes.get("Material Output"), nt.nodes.get("Principled BSDF")
