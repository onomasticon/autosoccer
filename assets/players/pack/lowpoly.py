"""Authored low-poly forms: meshes laid out plane by plane, the way a low-poly modeller would box-model
them, instead of sculpted blobs that a remesher facets at random.

Each form starts from a subdivided box (a "cube sphere" lattice) whose vertices are placed by profile
functions: so a jaw corner, a brow shelf or a chest plane is a deliberate row of vertices, and every
face count is small and fixed. Same appearance in, same mesh out.
"""
import math

from mathutils import Vector


def box_lattice(nx, ny, nz):
    """Quads covering the surface of the box [-1, 1]^3, `n` divisions per axis. Returns (points, faces)
    with each point on the box surface; shared corners and edges are merged."""
    index, pts, faces = {}, [], []

    def vid(i, j, k):
        key = (i, j, k)
        if key not in index:
            index[key] = len(pts)
            pts.append(Vector((2 * i / nx - 1, 2 * j / ny - 1, 2 * k / nz - 1)))
        return index[key]

    # Six sides, wound so normals face outward.
    for j in range(ny):
        for k in range(nz):
            faces.append((vid(0, j, k), vid(0, j, k + 1), vid(0, j + 1, k + 1), vid(0, j + 1, k)))
            faces.append((vid(nx, j, k), vid(nx, j + 1, k), vid(nx, j + 1, k + 1), vid(nx, j, k + 1)))
    for i in range(nx):
        for k in range(nz):
            faces.append((vid(i, 0, k), vid(i + 1, 0, k), vid(i + 1, 0, k + 1), vid(i, 0, k + 1)))
            faces.append((vid(i, ny, k), vid(i, ny, k + 1), vid(i + 1, ny, k + 1), vid(i + 1, ny, k)))
    for i in range(nx):
        for j in range(ny):
            faces.append((vid(i, j, 0), vid(i, j + 1, 0), vid(i + 1, j + 1, 0), vid(i + 1, j, 0)))
            faces.append((vid(i, j, nz), vid(i + 1, j, nz), vid(i + 1, j + 1, nz), vid(i, j + 1, nz)))
    return pts, faces


def superellipse(q, p):
    """Map a box-surface point onto the unit superellipsoid of exponent p (2 = sphere, high = box)."""
    n = (abs(q.x) ** p + abs(q.y) ** p + abs(q.z) ** p) ** (1 / p)
    return q / n


def lerp_profile(table, t):
    """Piecewise-linear lookup in [(t, value), ...] sorted by t."""
    if t <= table[0][0]:
        return table[0][1]
    for (t0, v0), (t1, v1) in zip(table, table[1:]):
        if t <= t1:
            return v0 + (v1 - v0) * (t - t0) / (t1 - t0)
    return table[-1][1]


def head_mesh(center, rx, ry, top, bottom, fem, f):
    """The head as about 150 designed planes. `center` is the cranium centre; the head spans `top`
    above it and `bottom` below (to the chin). Front is -Y. Returns (verts, faces)."""
    jw = 1 + 0.12 * f["jawWidth"]
    ck = 1 + 0.12 * f["cheekbones"]
    chn = f["chinLength"]
    pts, faces = box_lattice(4, 4, 6)
    # Width by height (u.z: +1 crown, -1 chin): narrower crown, full temples and cheekbones, a hard
    # jaw corner, then a chin about 55% of the cheek width.
    jaw = (0.9 if fem else 1.0) * jw
    width = [(-1.0, (0.6 if fem else 0.76) * jw), (-0.78, jaw), (-0.32, 1.0 * ck), (0.15, 1.0), (0.6, 0.94), (1.0, 0.76)]
    out = []
    for q in pts:
        u = superellipse(q, 3.2 if fem else 3.8)
        x = u.x * rx * lerp_profile(width, u.z)
        if u.y < 0:
            # Front: a flat face plane; brow shelf just above the eyes; chin pushed forward.
            y = u.y * ry * 0.9
            if -0.25 < u.z < 0.45 and abs(u.x) < 0.75:
                y -= 0.016 * (1 - abs(u.z - 0.12) / 0.33)
            if u.z < -0.6:
                y -= (0.012 + 0.006 * chn) * (abs(u.x) < 0.6)
        else:
            y = u.y * ry
        z = u.z * (top if u.z > 0 else bottom * (1 + 0.04 * chn))
        out.append(center + Vector((x, y, z)))
    return out, faces


def nose_mesh(bridge, tip, base_y, width, nostril_z):
    """A wedge nose: bridge line, a tip, two wing points and an underside: 4 faces."""
    cx = tip.x
    l = Vector((cx + width, base_y, nostril_z))
    r = Vector((cx - width, base_y, nostril_z))
    under = Vector((cx, base_y - 0.004, nostril_z - 0.004))
    v = [bridge, tip, l, r, under]
    f = [(0, 2, 1), (0, 1, 3), (1, 2, 4), (1, 4, 3)]
    return v, f


def ear_mesh(c, sg, h, w):
    """A flat, slightly cupped ear plate: a hexagon tilted back."""
    v = []
    for i in range(6):
        a = 2 * math.pi * i / 6
        v.append(c + Vector((sg * 0.006 * (1 - math.cos(a)), math.cos(a) * w, math.sin(a) * h)))
    v.append(c + Vector((sg * 0.012, 0.0, 0.0)))
    f = [((i + 1) % 6, i, 6) if sg > 0 else (i, (i + 1) % 6, 6) for i in range(6)]
    return v, f


def frame(axis, hint=Vector((0, -1, 0))):
    """Two unit vectors perpendicular to `axis`: ey points as close to `hint` as possible (the front),
    ex completes a right-handed frame."""
    a = Vector(axis).normalized()
    ey = Vector(hint) - a * Vector(hint).dot(a)
    if ey.length < 1e-6:
        ey = Vector((1, 0, 0)) - a * a.x
    ey.normalize()
    ex = ey.cross(a).normalized()
    return ex, ey


def loft(rings, seg, cap_start=True, cap_end=True, power=2.0):
    """A low-poly loft. Each ring is (center, ex, ey, a, b, front) : a superellipse of half-sizes a
    (along ex) and b (along ey) with `seg` corners; `front` pushes the ey-positive half outward (pecs,
    calves). Returns (verts, faces); ring k's vertices are k*seg .. k*seg+seg-1."""
    verts, faces = [], []
    for c, ex, ey, a, b, front in rings:
        for i in range(seg):
            t = 2 * math.pi * (i + 0.5) / seg
            ct, st = math.cos(t), math.sin(t)
            x = math.copysign(abs(ct) ** (2 / power), ct) * a
            y = math.copysign(abs(st) ** (2 / power), st) * b
            if y > 0:
                y += front * st
            verts.append(c + ex * x + ey * y)
    n = len(rings)
    for k in range(n - 1):
        for i in range(seg):
            a0, a1 = k * seg + i, k * seg + (i + 1) % seg
            b0, b1 = a0 + seg, a1 + seg
            faces.append((a0, a1, b1, b0))
    if cap_start:
        verts.append(rings[0][0])
        ci = len(verts) - 1
        for i in range(seg):
            faces.append((ci, (i + 1) % seg, i))
    if cap_end:
        verts.append(rings[-1][0])
        ci = len(verts) - 1
        base = (n - 1) * seg
        for i in range(seg):
            faces.append((ci, base + i, base + (i + 1) % seg))
    return verts, faces


def limb(p0, p1, profile, seg=8, hint=Vector((0, -1, 0)), grow=0.0, caps=(True, True), power=2.0):
    """A limb from p0 to p1. profile: [(t, a, b, front)], t along the bone (may run past 0..1)."""
    axis = p1 - p0
    ex, ey = frame(axis, hint)
    rings = [(p0 + axis * t, ex, ey, a + grow, b + grow, fr) for t, a, b, fr in profile]
    return loft(rings, seg, caps[0], caps[1], power)


def rounded_box(center, ex, ey, ez, half, p=5.0, n=(2, 2, 2)):
    """A chunky block with softened corners (a superellipsoid on a coarse lattice), in frame ex/ey/ez."""
    pts, faces = box_lattice(*n)
    out = []
    for q in pts:
        u = superellipse(q, p)
        out.append(center + ex * (u.x * half[0]) + ey * (u.y * half[1]) + ez * (u.z * half[2]))
    return out, faces
