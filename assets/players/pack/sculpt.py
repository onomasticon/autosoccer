"""Sculpting helpers: organic forms from metaballs, decimated to clean low-poly facets, cut open with
bisects, and skinned to the joint hierarchy (linear blend skinning computed here, not by Blender).

Metaball calibration (Blender 5.3, threshold 0.6, stiffness 2): a ball's surface sits at 0.57 × its
radius; an ellipsoid's sizes scale that surface. `ell(center, (a, b, c))` takes the semi-axes you want.
"""
import math
import os

import bmesh
import bpy
from mathutils import Matrix, Quaternion, Vector

K = 0.57


class Sculpt:
    """A set of metaball elements that become one mesh."""

    _n = 0

    def __init__(self, name, resolution=0.009):
        Sculpt._n += 1
        # Metaballs merge by name family (the part before any dot): keep each sculpt's name unique.
        self.name = f"{name}x{Sculpt._n}".replace(".", "")
        self.mb = bpy.data.metaballs.new(self.name)
        self.mb.resolution = resolution
        self.mb.render_resolution = resolution
        self.mb.threshold = 0.6

    def ell(self, center, semi, rot=None, stiffness=2.0, negative=False):
        a, b, c = semi
        r = max(a, b, c) / K
        e = self.mb.elements.new(type="ELLIPSOID")
        e.co = Vector(center)
        e.radius = r
        e.stiffness = stiffness
        e.use_negative = negative
        e.size_x, e.size_y, e.size_z = a / (K * r), b / (K * r), c / (K * r)
        if rot is not None:
            e.rotation = rot.to_quaternion() if hasattr(rot, "to_quaternion") else rot
        return e

    def capsule(self, p0, p1, radius, stiffness=2.0):
        """A rounded rod between two points with the given surface radius."""
        p0, p1 = Vector(p0), Vector(p1)
        d = p1 - p0
        e = self.mb.elements.new(type="CAPSULE")
        e.co = (p0 + p1) / 2
        e.radius = radius / K
        e.stiffness = stiffness
        e.size_x = d.length / 2
        e.rotation = Vector((1, 0, 0)).rotation_difference(d.normalized()) if d.length > 1e-6 else Quaternion()
        return e

    def ball(self, center, radius, stiffness=2.0):
        return self.ell(center, (radius, radius, radius), stiffness=stiffness)

    def mesh(self, name, mat, faces=None, smooth=False, relax=6, pre=None):
        """Evaluate to a mesh object, relax the metaball surface (removes lumps), then decimate
        (collapse) to about `faces` faces for clean low-poly planes."""
        ob = bpy.data.objects.new(self.name, self.mb)
        bpy.context.scene.collection.objects.link(ob)
        dg = bpy.context.evaluated_depsgraph_get()
        me = bpy.data.meshes.new_from_object(ob.evaluated_get(dg))
        bpy.data.objects.remove(ob)
        bpy.data.metaballs.remove(self.mb)
        out = bpy.data.objects.new(name, me)
        bpy.context.scene.collection.objects.link(out)
        if relax:
            relax_mesh(out, relax)
        if pre is not None:
            pre(out)
        if faces:
            if not quadriflow(out, faces):
                gridded(out, faces)
            planar(out, 4.0)
        shade(out, smooth)
        out.data.materials.append(mat)
        return out


def shade(ob, angle):
    """Smooth shading with hard edges where faces meet at more than `angle` degrees: big clean planes
    instead of triangle noise. angle=False keeps flat shading."""
    me = ob.data
    for p in me.polygons:
        p.use_smooth = bool(angle)
    if angle and angle is not True:
        me.set_sharp_from_angle(angle=math.radians(angle))


def squarify(ob, center, power, weight=lambda co: 1.0, axes=(0, 1)):
    """Push a rounded form toward a box: in the plane of `axes`, scale each point about `center` from
    its round (p=2) norm to a superellipse (p=power) norm, so corners fill out and sides flatten.
    weight(co) in 0..1 says how much, per point (e.g. only the jaw)."""
    for v in ob.data.vertices:
        w = weight(v.co)
        if w <= 0:
            continue
        d = v.co - center
        a, b = abs(d[axes[0]]), abs(d[axes[1]])
        r2 = math.hypot(a, b)
        if r2 < 1e-6:
            continue
        rp = (a**power + b**power) ** (1 / power)
        k = 1 + (r2 / rp - 1) * w
        d[axes[0]] *= k
        d[axes[1]] *= k
        v.co = center + d


def relax_mesh(ob, iterations, factor=0.5):
    """Laplacian smoothing that keeps volume (shapes stay, lumps and stair-steps go)."""
    mod = ob.modifiers.new("relax", "LAPLACIANSMOOTH")
    mod.iterations = iterations
    mod.lambda_factor = factor
    mod.use_volume_preserve = True
    apply_modifiers(ob)


def quadriflow(ob, faces):
    """Remesh to clean quads that follow the form (regular, deliberate facets, unlike collapse
    decimation's random triangles). QuadriFlow needs a strictly manifold input, so the sculpt is
    voxel-remeshed first; some voxel sizes leave a pinched spot it rejects, so a few are tried.
    Returns False if none works (the caller then decimates)."""
    src = ob.data.copy()
    for size in (0.006, 0.0068, 0.0077, 0.0088, 0.011, 0.014):
        old = ob.data
        ob.data = src.copy()
        if old is not src:
            bpy.data.meshes.remove(old)
        mod = ob.modifiers.new("vox", "REMESH")
        mod.mode = "VOXEL"
        mod.voxel_size = size
        apply_modifiers(ob)
        if _run_quadriflow(ob, faces):
            bpy.data.meshes.remove(src)
            return True
    old = ob.data
    ob.data = src
    bpy.data.meshes.remove(old)
    return False


def _largest_piece(ob):
    """Keep only the largest connected piece (voxel remeshing can leave specks and inner shells)."""
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    bm.faces.ensure_lookup_table()
    seen, islands = set(), []
    for f in bm.faces:
        if f.index in seen:
            continue
        stack, isl = [f], []
        seen.add(f.index)
        while stack:
            g = stack.pop()
            isl.append(g)
            for e in g.edges:
                for h in e.link_faces:
                    if h.index not in seen:
                        seen.add(h.index)
                        stack.append(h)
        islands.append(isl)
    if len(islands) > 1:
        islands.sort(key=len)
        bmesh.ops.delete(bm, geom=[f for isl in islands[:-1] for f in isl], context="FACES")
        loose = [v for v in bm.verts if not v.link_faces]
        bmesh.ops.delete(bm, geom=loose, context="VERTS")
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(ob.data)
    bm.free()
    return len(islands)


def _run_quadriflow(ob, faces):
    n = _largest_piece(ob)
    if os.environ.get("PACK_DEBUG"):
        bm = bmesh.new()
        bm.from_mesh(ob.data)
        print("ISLANDS", ob.name, n, "nm-edges", sum(not e.is_manifold for e in bm.edges), "nc-edges", sum(not e.is_contiguous for e in bm.edges), "nm-verts", sum(not v.is_manifold for v in bm.verts), "euler", len(bm.verts) - len(bm.edges) + len(bm.faces))
        bm.free()
    vl = bpy.context.view_layer
    for o in list(vl.objects.selected):
        o.select_set(False)
    vl.objects.active = ob
    ob.select_set(True)
    before = len(ob.data.polygons)
    try:
        with bpy.context.temp_override(active_object=ob, object=ob, selected_objects=[ob]):
            r = bpy.ops.object.quadriflow_remesh(target_faces=int(faces), use_mesh_symmetry=False, use_preserve_sharp=False, use_preserve_boundary=False, seed=1)
    except RuntimeError:
        r = {"CANCELLED"}
    ob.select_set(False)
    ok = "FINISHED" in r and len(ob.data.polygons) != before
    if os.environ.get("PACK_DEBUG"):
        print("QUADRIFLOW", ob.name, ok, before, len(ob.data.polygons))
    return ok


def gridded(ob, faces):
    """Fallback for forms QuadriFlow rejects: a voxel remesh (a regular quad grid over the surface),
    un-subdivided toward `faces`, so facets stay even and aligned rather than random."""
    mod = ob.modifiers.new("vox", "REMESH")
    mod.mode = "VOXEL"
    mod.voxel_size = 0.0055
    apply_modifiers(ob)
    _largest_piece(ob)
    relax_mesh(ob, 4)
    decimate(ob, faces)


def planar(ob, degrees):
    """Merge near-coplanar triangles into larger flat facets."""
    mod = ob.modifiers.new("planar", "DECIMATE")
    mod.decimate_type = "DISSOLVE"
    mod.angle_limit = math.radians(degrees)
    apply_modifiers(ob)
    tri = ob.modifiers.new("tri", "TRIANGULATE")
    apply_modifiers(ob)


def decimate(ob, faces):
    n = len(ob.data.polygons)
    if n <= faces:
        return
    mod = ob.modifiers.new("decimate", "DECIMATE")
    mod.decimate_type = "COLLAPSE"
    mod.ratio = faces / n
    mod.use_collapse_triangulate = False
    apply_modifiers(ob)


def apply_modifiers(ob):
    dg = bpy.context.evaluated_depsgraph_get()
    me = bpy.data.meshes.new_from_object(ob.evaluated_get(dg))
    mats = list(ob.data.materials)
    old = ob.data
    ob.modifiers.clear()
    ob.data = me
    if not me.materials:
        for m in mats:
            me.materials.append(m)
    bpy.data.meshes.remove(old)


def cut(ob, point, normal):
    """Remove everything on the +normal side of the plane through `point` (world space, unparented)."""
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    geom = bm.verts[:] + bm.edges[:] + bm.faces[:]
    bmesh.ops.bisect_plane(bm, geom=geom, plane_co=Vector(point), plane_no=Vector(normal).normalized(), clear_outer=True)
    bm.to_mesh(ob.data)
    bm.free()


def slice_(ob, point, normal):
    """Cut a clean edge loop along a plane (nothing removed), so painted regions get straight edges."""
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    geom = bm.verts[:] + bm.edges[:] + bm.faces[:]
    bmesh.ops.bisect_plane(bm, geom=geom, plane_co=Vector(point), plane_no=Vector(normal).normalized())
    bm.to_mesh(ob.data)
    bm.free()


def cut_near(ob, point, normal, axis_a, axis_b, radius):
    """Like `cut`, but only removes what is also within `radius` of the segment axis_a → axis_b
    (open a sleeve without slicing through the torso)."""
    slice_(ob, point, normal)
    n = Vector(normal).normalized()
    p0 = Vector(point)
    delete_faces(ob, lambda c, _n: (c - p0).dot(n) > 0 and seg_dist(c, Vector(axis_a), Vector(axis_b))[0] < radius)


def delete_faces(ob, pred):
    """Delete faces whose centre satisfies pred(center, normal)."""
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    doomed = [f for f in bm.faces if pred(f.calc_center_median(), f.normal)]
    bmesh.ops.delete(bm, geom=doomed, context="FACES")
    bm.to_mesh(ob.data)
    bm.free()


def paint(ob, mats, choose):
    """Assign a material per face: choose(center, normal) returns an index into `mats` (0 = keep)."""
    me = ob.data
    for m in mats[1:]:
        if m.name not in me.materials:
            me.materials.append(m)
    index = {m.name: i for i, m in enumerate(me.materials)}
    for p in me.polygons:
        k = choose(Vector(p.center), Vector(p.normal))
        if k:
            p.material_index = index[mats[k].name]


def solidify(ob, thickness):
    mod = ob.modifiers.new("solidify", "SOLIDIFY")
    mod.thickness = thickness
    mod.offset = -1.0
    mod.use_rim = True
    apply_modifiers(ob)


# -- skinning ---------------------------------------------------------------------------------------
def seg_dist(p, a, b):
    ab = b - a
    t = max(0.0, min(1.0, (p - a).dot(ab) / max(ab.length_squared, 1e-9)))
    return (p - (a + ab * t)).length, t


class Skin:
    """Linear blend skinning: weights from distance to bone segments at rest, deformation from the
    joints' rest → posed matrices. `bones` maps a joint name to its segment (start, end) in rest world."""

    def __init__(self, joints, bones, rest, falloff=0.018):
        self.joints = joints
        self.bones = bones
        self.rest_inv = {n: rest[n].inverted() for n in bones}
        self.falloff = falloff
        self.items = []

    def bind(self, ob, weight_fn):
        """Bind `ob` (verts in world space, object at the origin, unparented): weight_fn(point)
        returns [(bone, weight), ...] summing to 1."""
        rest = [v.co.copy() for v in ob.data.vertices]
        self.items.append((ob, rest, [weight_fn(p) for p in rest]))

    def deform(self):
        bpy.context.view_layer.update()
        mats = {n: self.joints[n].matrix_world @ self.rest_inv[n] for n in self.bones}
        for ob, rest, weights in self.items:
            for v, p, ws in zip(ob.data.vertices, rest, weights):
                acc = Vector((0, 0, 0))
                for n, w in ws:
                    acc += (mats[n] @ p) * w
                v.co = acc
            ob.data.update()


def look(direction, up=Vector((0, 0, 1))):
    """A rotation taking +Y to `direction` (used for oriented ellipsoids)."""
    return Vector((0, 1, 0)).rotation_difference(Vector(direction).normalized())


def axis_rot(direction):
    """A rotation taking +Z to `direction`."""
    return Vector((0, 0, 1)).rotation_difference(Vector(direction).normalized())


def mat4(q):
    return q.to_matrix().to_4x4() if hasattr(q, "to_matrix") else Matrix.Identity(4)
