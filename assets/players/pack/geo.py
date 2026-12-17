"""Mesh helpers: everything is built from vertex lists, flat-shaded, so the look stays low-poly."""
import math

import bpy
from mathutils import Matrix, Vector


def _m4(rot):
    """A 4x4 from an Euler, Quaternion, 3x3 or None."""
    if rot is None:
        return Matrix.Identity(4)
    if hasattr(rot, "to_matrix"):
        return rot.to_matrix().to_4x4()
    return rot.to_4x4()


def mesh_object(name, verts, faces, mat=None, parent=None, smooth=False, origin=None):
    """A mesh object from world-space verts. Parented (keeping its world transform) when given.
    `origin` sets the object origin (and so the frame of Object texture coordinates)."""
    me = bpy.data.meshes.new(name)
    o = Vector(origin) if origin is not None else Vector((0, 0, 0))
    me.from_pydata([tuple(Vector(v) - o) for v in verts], [], faces)
    me.validate()
    for p in me.polygons:
        p.use_smooth = smooth
    ob = bpy.data.objects.new(name, me)
    ob.location = o
    bpy.context.scene.collection.objects.link(ob)
    if mat is not None:
        me.materials.append(mat)
    if parent is not None:
        attach(ob, parent)
    return ob


def attach(ob, parent):
    """Parent keeping the current world transform (parents are joints, unrotated at rest)."""
    bpy.context.view_layer.update()
    ob.parent = parent
    ob.matrix_parent_inverse = parent.matrix_world.inverted()


def ring(cx, cy, z, rx, ry, seg, phase=0.0):
    return [
        Vector((cx + rx * math.cos(phase + 2 * math.pi * i / seg), cy + ry * math.sin(phase + 2 * math.pi * i / seg), z))
        for i in range(seg)
    ]


def loft(rings, seg=10, cap_start=True, cap_end=True, phase=None):
    """Verts and faces for a tube through rings of (z, rx, ry[, cx, cy]) along Z."""
    phase = math.pi / seg if phase is None else phase
    verts, faces = [], []
    for r in rings:
        z, rx, ry = r[0], r[1], r[2]
        cx, cy = (r[3], r[4]) if len(r) > 3 else (0.0, 0.0)
        verts += ring(cx, cy, z, rx, ry, seg, phase)
    for k in range(len(rings) - 1):
        a, b = k * seg, (k + 1) * seg
        for i in range(seg):
            j = (i + 1) % seg
            faces.append((a + i, a + j, b + j, b + i))
    if cap_start:
        faces.append(tuple(reversed(range(seg))))
    if cap_end:
        n = (len(rings) - 1) * seg
        faces.append(tuple(range(n, n + seg)))
    return verts, faces


def tube(name, p0, p1, r0, r1, mat, parent, seg=8, squash=1.0, origin=None):
    """A tapered tube between two world points (any direction)."""
    v, f = loft([(0.0, r0, r0 * squash), (1.0, r1, r1 * squash)], seg)
    d = Vector(p1) - Vector(p0)
    rot = Vector((0, 0, 1)).rotation_difference(d.normalized()).to_matrix().to_4x4()
    m = Matrix.Translation(Vector(p0)) @ rot @ Matrix.Diagonal((1, 1, d.length, 1))
    return mesh_object(name, [m @ x for x in v], f, mat, parent, origin=origin)


def ellipsoid_verts(radii, seg=12, rings=8, keep=None):
    """UV-sphere verts/faces (poles included); `keep(v)` drops verts and any face touching them."""
    rx, ry, rz = radii
    verts = [Vector((0, 0, rz))]
    for i in range(1, rings):
        phi = math.pi * i / rings
        for j in range(seg):
            th = 2 * math.pi * j / seg + math.pi / seg
            verts.append(Vector((rx * math.sin(phi) * math.cos(th), ry * math.sin(phi) * math.sin(th), rz * math.cos(phi))))
    verts.append(Vector((0, 0, -rz)))
    bottom = len(verts) - 1
    faces = []
    for j in range(seg):
        faces.append((0, 1 + (j + 1) % seg, 1 + j))
    for i in range(rings - 2):
        a, b = 1 + i * seg, 1 + (i + 1) * seg
        for j in range(seg):
            k = (j + 1) % seg
            faces.append((a + j, a + k, b + k, b + j))
    a = 1 + (rings - 2) * seg
    for j in range(seg):
        faces.append((a + j, a + (j + 1) % seg, bottom))
    if keep is None:
        return verts, faces
    ok = [keep(v) for v in verts]
    remap, out = {}, []
    for i, v in enumerate(verts):
        if ok[i]:
            remap[i] = len(out)
            out.append(v)
    return out, [tuple(remap[i] for i in f) for f in faces if all(ok[i] for i in f)]


def blob(name, center, radii, mat, parent, seg=8, rings=6, rot=None, origin=None):
    v, f = ellipsoid_verts(radii, seg, rings)
    m = Matrix.Translation(Vector(center)) @ _m4(rot)
    return mesh_object(name, [m @ x for x in v], f, mat, parent, origin=origin)


def box(name, center, size, mat, parent, rot=None):
    sx, sy, sz = (s / 2 for s in size)
    v = [Vector((x, y, z)) for x in (-sx, sx) for y in (-sy, sy) for z in (-sz, sz)]
    f = [(0, 1, 3, 2), (4, 6, 7, 5), (0, 4, 5, 1), (2, 3, 7, 6), (0, 2, 6, 4), (1, 5, 7, 3)]
    m = Matrix.Translation(Vector(center)) @ _m4(rot)
    return mesh_object(name, [m @ x for x in v], f, mat, parent)


def cone(name, base, tip, r, mat, parent, seg=5):
    d = Vector(tip) - Vector(base)
    rot = Vector((0, 0, 1)).rotation_difference(d.normalized()).to_matrix().to_4x4()
    m = Matrix.Translation(Vector(base)) @ rot
    v = ring(0, 0, 0, r, r, seg) + [Vector((0, 0, d.length))]
    f = [(i, (i + 1) % seg, seg) for i in range(seg)] + [tuple(reversed(range(seg)))]
    return mesh_object(name, [m @ x for x in v], f, mat, parent)


def torus(name, center, major, minor, mat, parent, seg=16, minor_seg=6, rot=None, squash=1.0, arc=1.0):
    """A ring around Z (rotate with `rot`); `arc` < 1 leaves an open band (alice band)."""
    verts, faces = [], []
    n = seg if arc >= 1 else seg + 1
    for i in range(n):
        a = 2 * math.pi * arc * i / seg
        for j in range(minor_seg):
            b = 2 * math.pi * j / minor_seg
            r = major + minor * math.cos(b)
            verts.append(Vector((r * math.cos(a), r * squash * math.sin(a), minor * math.sin(b))))
    for i in range(seg if arc >= 1 else seg):
        i2 = (i + 1) % n
        for j in range(minor_seg):
            j2 = (j + 1) % minor_seg
            faces.append((i * minor_seg + j, i2 * minor_seg + j, i2 * minor_seg + j2, i * minor_seg + j2))
    m = Matrix.Translation(Vector(center)) @ _m4(rot)
    return mesh_object(name, [m @ x for x in verts], faces, mat, parent)
