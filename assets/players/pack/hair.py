"""Hair, facial hair, accessories and marks: every catalogue id in appearance.ts is built here.

Hair is built around the head's own ellipsoid (a "cap" cut at a hairline) plus primitives for
volume: cones for spikes, blobs for curls and buns, tube chains for tails, braids and locs.
"""
import math

import bpy
from mathutils import Euler, Vector

from . import geo, lowpoly, materials as M


def _u(ch, v, s):
    rx, ry, rz = ch.head_radii()
    return Vector((v.x / (rx * s), v.y / (ry * s), v.z / (rz * s)))


def cap(ch, name, s, front, side, back, mat, seg=14, rings=10, lift=0.0, zs=1.0, dz=0.0, thick=None):
    """A shell over the skull at scale `s`, kept above a hairline that is `front` high at the brow,
    `side` above the ears and `back` at the nape (unit-sphere heights). `lift` adds crown volume."""
    rx, ry, rz = ch.head_radii()
    fl = 1 + 0.09 * ch.f["faceLength"]

    def line(u):
        if u.y < 0:
            return side + (front - side) * (-u.y) ** 1.5
        return side + (back - side) * u.y**1.2

    v, f = geo.ellipsoid_verts((rx * s, ry * s, rz * s), seg, rings, keep=lambda p: _u(ch, p, s).z >= line(_u(ch, p, s)) - 1e-6)
    c = ch.head_center() + Vector((0, 0, dz))
    out = []
    for p in v:
        u = _u(ch, p, s)
        z = p.z * zs + lift * max(0.0, u.z) ** 2 * rz
        out.append(c + Vector((p.x, p.y, z * fl)))
    ob = geo.mesh_object(name, out, f, mat, ch.J("head"))
    mod = ob.modifiers.new("thickness", "SOLIDIFY")
    mod.thickness = thick if thick is not None else min(0.035, max(0.012, (s - 1.0) * rz * 1.6))
    mod.offset = 0.0
    mod.use_even_offset = True
    return ob


def on_head(ch, s, u):
    """A world point on the head ellipsoid scaled by `s`, at unit direction `u`."""
    rx, ry, rz = ch.head_radii()
    fl = 1 + 0.09 * ch.f["faceLength"]
    u = Vector(u).normalized()
    return ch.head_center() + Vector((u.x * rx * s, u.y * ry * s, u.z * rz * s * fl))


def chain(ch, name, pts, r0, r1, mat, beads=False):
    n = len(pts) - 1
    for i in range(n):
        ra = r0 + (r1 - r0) * i / n
        rb = r0 + (r1 - r0) * (i + 1) / n
        if beads:
            geo.blob(f"{name}{i}", pts[i], (ra, ra, ra * 1.25), mat, ch.J("head"), seg=6, rings=5)
        else:
            geo.tube(f"{name}{i}", pts[i], pts[i + 1], ra, rb, mat, ch.J("head"), seg=7)
            geo.blob(f"{name}j{i}", pts[i + 1], (rb, rb, rb), mat, ch.J("head"), seg=7, rings=5)
    if beads:
        geo.blob(f"{name}{n}", pts[n], (r1, r1, r1 * 1.25), mat, ch.J("head"), seg=6, rings=5)


def fib(n, zmin):
    """`n` well-spread unit directions over the cap above height `zmin` (deterministic)."""
    out = []
    g = math.pi * (3 - math.sqrt(5))
    for i in range(n):
        z = 1 - (1 - zmin) * (i + 0.5) / n
        r = math.sqrt(max(0.0, 1 - z * z))
        out.append(Vector((r * math.cos(g * i), r * math.sin(g * i), z)))
    return out


def tie(ch, at, r, normal):
    rot = Vector((0, 0, 1)).rotation_difference(Vector(normal).normalized()).to_euler()
    geo.torus("hair-tie", at, r, 0.008, M.flat("tie", ch.kit["trim"], rough=0.5), ch.J("head"), seg=10, minor_seg=4, rot=rot)


class Hair:
    """Authored low-poly hair: a faceted shell over the skull cut at a designed hairline, plus shards
    (spikes, fringes), blocks (curls) and lofted tails. Every piece is a few flat planes."""

    def __init__(self, ch, mat):
        self.ch, self.mat = ch, mat
        self.c = ch.head_center()
        self.rx, self.ry, self.rz = ch.head_radii()
        self.fl = 1 + 0.09 * ch.f["faceLength"]
        self.n = 0

    def at(self, u, s):
        return on_head(self.ch, s, u)

    def shell(self, s, front, side, back, lift=0.0, thick=0.014, mat=None):
        def line(u):
            if u.y < 0:
                return side + (front - side) * (-u.y) ** 1.5
            return side + (back - side) * u.y**1.2

        # The head's own designed shape, scaled out: hair follows its planes exactly.
        ch = self.ch
        verts, faces = lowpoly.head_mesh(self.c, self.rx * s, self.ry * s, self.rz * s, ch.head_bottom * s, ch.female, ch.f)
        pts, _ = lowpoly.box_lattice(4, 4, 6)
        p = 3.0 if ch.female else 3.4
        units = [lowpoly.superellipse(q, p).normalized() for q in pts]
        verts = [v + Vector((0, 0, lift * max(0.0, u.z) ** 2 * self.rz)) for v, u in zip(verts, units)]
        keep = [f for f in faces if sum(units[i].z for i in f) / 4 >= line(sum((units[i] for i in f), Vector()) / 4)]
        used = sorted({i for f in keep for i in f})
        remap = {i: k for k, i in enumerate(used)}
        ob = geo.mesh_object(self._name("shell"), [verts[i] for i in used], [tuple(remap[i] for i in f) for f in keep], mat or self.mat, self.ch.J("head"))
        mod = ob.modifiers.new("thickness", "SOLIDIFY")
        mod.thickness = thick
        mod.offset = -1.0
        self.ch.hair_scale = max(getattr(self.ch, "hair_scale", 1.0), s + lift * 0.4)
        return ob

    def _name(self, kind):
        self.n += 1
        return f"hair-{kind}{self.n}"

    def shard(self, base, direction, length, width, twist=0.0, depth=None):
        """A four-sided spike: a diamond base sunk into the hair and one tip."""
        d = Vector(direction).normalized()
        ex, ey = lowpoly.frame(d, Vector((0, 0, 1)) if abs(d.z) < 0.9 else Vector((0, -1, 0)))
        ca, sa = math.cos(twist), math.sin(twist)
        ex, ey = ex * ca + ey * sa, -ex * sa + ey * ca
        dp = depth if depth is not None else width * 0.55
        b = base - d * width * 0.4
        v = [b + ex * width, b + ey * dp, b - ex * width, b - ey * dp, base + d * length]
        f = [(0, 1, 4), (1, 2, 4), (2, 3, 4), (3, 0, 4), (3, 2, 1, 0)]
        geo.mesh_object(self._name("shard"), v, f, self.mat, self.ch.J("head"))

    def block(self, center, size, rot_hint=None):
        """A chunky faceted lump (curls, buns): a softened cube of 24 planes."""
        ex, ey = lowpoly.frame(rot_hint or Vector((0, 0, 1)), Vector((0, -1, 0)))
        ez = ex.cross(ey)
        if isinstance(size, (int, float)):
            size = (size, size, size)
        v, f = lowpoly.rounded_box(center, ex, ey, ez, size, p=1.7)
        geo.mesh_object(self._name("block"), v, f, self.mat, self.ch.J("head"))

    def tail(self, pts, r0, r1, seg=6):
        """A lofted tail/braid/loc through pts, tapering r0 to r1."""
        rings = []
        n = len(pts)
        for i, p in enumerate(pts):
            a = pts[min(i + 1, n - 1)] - pts[max(i - 1, 0)]
            ex, ey = lowpoly.frame(a, Vector((0, 1, 0)))
            r = r0 + (r1 - r0) * i / (n - 1)
            rings.append((p, ex, ey, r, r * 0.85, 0))
        v, f = lowpoly.loft(rings, seg)
        geo.mesh_object(self._name("tail"), v, f, self.mat, self.ch.J("head"))


def build(ch):
    style = ch.a["hair"]["style"]
    hm = ch.m_hair
    side_mat = M.flat("hair-fade", M.mix_hex(ch.skin_hex, ch.hair_hex, 0.55), rough=0.6)
    ch.hair_scale = 1.04
    H = Hair(ch, hm)
    c = ch.head_center()

    def fade_sides():
        H.shell(1.03, 0.46, 0.02, -0.5, thick=0.006, mat=side_mat)

    def fringe(n, s, down=0.3, length=0.07, width=0.03, spread=0.75, z=0.55):
        """Shards along the hairline, pointing forward-down over the brow."""
        for i in range(n):
            x = spread * (2 * i / (n - 1) - 1) if n > 1 else 0.0
            base = H.at((x, -0.78, z), s)
            H.shard(base, Vector((x * 0.4, -0.6, -down)), length, width, twist=0.3 * x)

    def crown(n, s, zmin, length, width, up=0.6, back=0.35, skip=None):
        """Shards over the crown, swept up and back."""
        for i, u in enumerate(fib(n, zmin)):
            if skip and skip(u):
                continue
            base = H.at(u, s * 0.98)
            H.shard(base, u + Vector((0, back, up)), length, width, twist=i * 0.7)

    def swept(s, rows, length, width, side=0.35, up=0.75, lift=0.0):
        """The reference cut: big flat shards in rows from the hairline to the crown, swept up and
        back with a sideways lean; the front row is longest, so the silhouette rises over the brow."""
        sweep = side * (1 if ch.rng_side > 0 else -1)
        for r, (y, n, k) in enumerate(rows):
            for i in range(n):
                x = 0.78 * (2 * i / (n - 1) - 1) if n > 1 else 0.0
                u = Vector((x, y, 0.0))
                u.z = math.sqrt(max(0.05, 1 - u.x * u.x - u.y * u.y))
                base = H.at(u, s)
                d = Vector((sweep + 0.25 * x, 0.55 + 0.25 * y, up)) + u * 0.35
                H.shard(base, d, length * k * (1 - 0.18 * abs(x)), width, twist=0.25 * x + 0.4 * r, depth=width * 0.38)
        # Forelocks: flat blades over the hairline, pointing down and across, so the edge is broken.
        for i, x in enumerate((-0.5, -0.12, 0.3)):
            H.shard(H.at((x, -0.8, 0.42), s), Vector((sweep * 1.6 + 0.2 * x, -0.5, -0.55)), length * 0.55, width * 0.8, twist=0.3 + 0.2 * i, depth=width * 0.3)

    def slick(s, n=3, length=0.075, width=0.1):
        """Pulled-back hair: broad blades lying along the skull toward the tie, so the cap is faceted."""
        for r, (y, k) in enumerate(((-0.6, 1.0), (-0.15, 0.9), (0.3, 0.8))):
            for i in range(n):
                x = 0.4 * (2 * i / (n - 1) - 1)
                u = Vector((x, y, 0.0))
                u.z = math.sqrt(max(0.05, 1 - u.x * u.x - u.y * u.y))
                # Lie the blade on the skull: its tip points back along the surface, not out from it.
                d = Vector((0.1 * x, 1.0, -0.6 * y)) - u * 0.25
                H.shard(H.at(u, s * 0.995), d, length * k, width, twist=0.2 * x + 0.5 * r, depth=width * 0.22)

    def jag(bottom, s, n=9, open_front=95, length=0.06, width=0.05):
        """Chunky blades along a curtain's bottom edge, so a bob reads as cut hair, not a helmet."""
        rx, ry, rz = ch.head_radii()
        half = math.radians(open_front) / 2
        a0, a1 = -math.pi / 2 + half, -math.pi / 2 + 2 * math.pi - half
        for i in range(n):
            a = a0 + (a1 - a0) * (i + 0.5) / n
            out = Vector((math.cos(a), math.sin(a), 0))
            k = 0.62 if bottom < -0.6 else math.sqrt(max(0.0, 1 - bottom * bottom))
            base = c + Vector((out.x * rx * s * k, out.y * ry * s * k, (bottom + 0.12) * rz * H.fl))
            H.shard(base, out * 0.35 + Vector((0, 0, -1)), length * (0.8 + 0.4 * ((i * 3) % 2)), width, twist=a, depth=width * 0.4)

    if style == "shaved":
        H.shell(1.012, 0.44, 0.08, -0.5, thick=0.004, mat=M.flat("shaved", M.mix_hex(ch.skin_hex, ch.hair_hex, 0.3), rough=0.6))
    elif style == "buzz":
        H.shell(1.02, 0.44, 0.08, -0.48, thick=0.005, mat=M.flat("buzz", M.mix_hex(ch.hair_hex, ch.skin_hex, 0.12), rough=0.62))
    elif style == "crop":
        H.shell(1.05, 0.34, 0.08, -0.42, lift=0.05)
        swept(1.03, [(-0.62, 3, 0.8), (-0.2, 3, 0.7), (0.25, 2, 0.55)], 0.09, 0.12, side=0.3, up=0.55)
    elif style == "fade":
        fade_sides()
        H.shell(1.06, 0.34, 0.5, 0.35, lift=0.08)
        swept(1.04, [(-0.6, 3, 1.0), (-0.15, 3, 0.85), (0.3, 2, 0.65)], 0.12, 0.125)
    elif style == "quiff":
        fade_sides()
        H.shell(1.06, 0.34, 0.5, 0.3, lift=0.08)
        swept(1.04, [(-0.66, 3, 1.25), (-0.25, 3, 1.0), (0.2, 2, 0.7)], 0.13, 0.13, side=0.15, up=0.95)
    elif style == "spiky":
        H.shell(1.045, 0.34, 0.15, -0.35, lift=0.04)
        swept(1.03, [(-0.62, 4, 1.0), (-0.2, 4, 1.0), (0.25, 3, 0.9), (0.6, 2, 0.7)], 0.13, 0.1, side=0.1, up=1.0)
    elif style == "curly-top":
        fade_sides()
        H.shell(1.07, 0.44, 0.5, 0.35, lift=0.16)
        # A few broad, flattened clumps sunk into the mass: one silhouette, broken into big planes.
        for i, u in enumerate(fib(7, 0.45)):
            H.block(H.at(u, 1.1) + Vector((0, 0, 0.02)), (0.058, 0.052, 0.03), rot_hint=u)
    elif style == "afro":
        # One big faceted volume (the head's own planes, scaled out), with 7 broad lobes pressed into it.
        H.shell(1.3, 0.5, -0.3, -0.42, lift=0.18, thick=0.04)
        for i, u in enumerate(fib(9, -0.2)):
            if u.y < -0.45 and u.z < 0.5:
                continue
            H.block(H.at(u, 1.28) + Vector((0, 0, 0.02 + 0.12 * max(0.0, u.z) ** 2 * ch.head_radii()[2])), (0.09, 0.082, 0.045), rot_hint=u)
    elif style == "twists":
        H.shell(1.04, 0.42, 0.05, -0.42, lift=0.04)
        for i, u in enumerate(fib(26, -0.05)):
            if u.y < -0.6 and u.z < 0.5:
                continue
            H.shard(H.at(u, 1.04), u + Vector((0, 0.15, 0.3)), 0.06, 0.022, twist=i)
    elif style == "locs":
        H.shell(1.045, 0.42, 0.05, -0.42, lift=0.05)
        crown(6, 1.05, 0.5, 0.04, 0.035)
        n = 13
        for i in range(n):
            a = math.pi * (0.1 + 0.8 * i / (n - 1))
            u = Vector((math.cos(a), math.sin(a), 0.15))
            p0 = H.at(u, 1.04)
            out = Vector((u.x, u.y, 0)).normalized()
            H.tail([p0, p0 + out * 0.03 + Vector((0, 0, -0.1)), p0 + out * 0.045 + Vector((0, 0, -0.22))], 0.02, 0.016, seg=5)
    elif style == "cornrows":
        H.shell(1.015, 0.44, 0.08, -0.5, thick=0.005, mat=M.flat("rows", M.mix_hex(ch.skin_hex, ch.hair_hex, 0.8), rough=0.6))
        for row, x in enumerate((-0.62, -0.31, 0.0, 0.31, 0.62)):
            pts = [on_head(ch, 1.1, Vector((x * (0.8 + 0.2 * math.cos(a)), math.sin(a), math.cos(a)))) for a in [-1.1 + 2.2 * k / 7 for k in range(8)]]
            H.tail(pts, 0.024, 0.02, seg=4)
    elif style == "man-bun":
        H.shell(1.045, 0.44, 0.1, -0.42, lift=0.03)
        crown(8, 1.05, 0.3, 0.05, 0.035, up=0.0, back=1.0)
        at = H.at((0, 0.75, 0.62), 1.05)
        H.block(at + Vector((0, 0.04, 0.025)), 0.048, rot_hint=Vector((0, 0.8, 0.6)))
        tie(ch, at + Vector((0, 0.01, 0.005)), 0.03, (0, 0.8, 0.6))
    elif style == "pixie":
        H.shell(1.06, 0.36, -0.08, -0.55, lift=0.06)
        for i, x in enumerate((-0.55, -0.25, 0.05, 0.35)):
            H.shard(H.at((x, -0.74, 0.58), 1.05), Vector((0.7, -0.4, -0.35)), 0.07, 0.034, twist=0.4)
        crown(6, 1.07, 0.5, 0.04, 0.035)
    elif style == "bob":
        H.shell(1.08, 0.36, -0.1, -0.5, lift=0.05)
        slick(1.06, length=0.08)
        _curtain(ch, "bob", hm, top=0.1, bottom=-0.78, s=1.12, open_front=95, flare=0.03)
        jag(-0.78, 1.15)
        fringe(5, 1.07, down=0.5, length=0.06, width=0.035, spread=0.6, z=0.5)
    elif style == "ponytail":
        H.shell(1.05, 0.42, 0.02, -0.5, lift=0.04)
        slick(1.04)
        at = H.at((0, 0.95, -0.05), 1.05)
        tie(ch, at + Vector((0, 0.012, 0)), 0.028, (0, 1, 0.1))
        H.tail([at + Vector((0, 0.02, 0)), at + Vector((0, 0.07, -0.08)), at + Vector((0, 0.07, -0.2)), at + Vector((0, 0.05, -0.3))], 0.036, 0.016)
    elif style == "high-ponytail":
        H.shell(1.055, 0.42, 0.02, -0.48, lift=0.05)
        slick(1.04)
        at = H.at((0, 0.55, 0.82), 1.06)
        tie(ch, at + Vector((0, 0.005, 0.01)), 0.03, (0, 0.55, 0.85))
        H.tail([at, at + Vector((0, 0.09, 0.07)), at + Vector((0, 0.19, 0.03)), at + Vector((0, 0.23, -0.1)), at + Vector((0, 0.2, -0.24))], 0.046, 0.018)
    elif style == "bun":
        H.shell(1.05, 0.42, 0.02, -0.48, lift=0.05)
        slick(1.04)
        at = H.at((0, 0.5, 0.86), 1.05)
        H.block(at + Vector((0, 0.03, 0.045)), 0.06, rot_hint=Vector((0, 0.5, 0.86)))
        tie(ch, at + Vector((0, 0.01, 0.01)), 0.035, (0, 0.5, 0.86))
    elif style == "braids":
        H.shell(1.045, 0.42, 0.0, -0.45, lift=0.04)
        slick(1.04)
        for s, sg in (("L", 1), ("R", -1)):
            p0 = on_head(ch, 1.04, (sg * 0.7, 0.55, -0.2))
            pts = [p0 + Vector((sg * 0.01 * k, 0.012 * k, -0.034 * k)) for k in range(9)]
            for k in range(0, 8, 1):
                H.block(pts[k], (0.022, 0.02, 0.022), rot_hint=pts[k + 1] - pts[k])
            tie(ch, pts[-1] + Vector((0, 0, -0.02)), 0.014, (0, 0, 1))
    elif style == "long-tied":
        H.shell(1.06, 0.4, 0.0, -0.5, lift=0.06)
        slick(1.05)
        _curtain(ch, "long", hm, top=0.0, bottom=-1.55, s=1.08, open_front=170, flare=0.05)
        at = H.at((0, 0.85, 0.45), 1.06)
        H.block(at + Vector((0, 0.025, 0.0)), 0.034)
    else:
        raise ValueError(f"unknown hairstyle {style}")


def _curtain(ch, name, mat, top, bottom, s, open_front, flare):
    """Hair falling round the sides and back from unit height `top` to `bottom` (below the chin when
    < -1), leaving `open_front` degrees clear at the face."""
    rx, ry, rz = ch.head_radii()
    c = ch.head_center()
    fl = 1 + 0.09 * ch.f["faceLength"]
    half = math.radians(open_front) / 2
    seg = 12
    a0, a1 = -math.pi / 2 + half, -math.pi / 2 + 2 * math.pi - half
    levels = 5
    verts, faces = [], []
    for li in range(levels):
        t = li / (levels - 1)
        uz = top + (bottom - top) * t
        k = math.sqrt(max(0.0, 1 - min(1.0, uz) ** 2)) if uz > -1 else 0.55
        k = max(k, 0.62 if uz < -0.6 else k)
        for j in range(seg + 1):
            a = a0 + (a1 - a0) * j / seg
            r = s + flare * t
            verts.append(c + Vector((math.cos(a) * rx * r * k, math.sin(a) * ry * r * k + 0.01 * t, uz * rz * fl)))
    for li in range(levels - 1):
        for j in range(seg):
            i0 = li * (seg + 1) + j
            i1 = (li + 1) * (seg + 1) + j
            faces.append((i0, i0 + 1, i1 + 1, i1))
    geo.mesh_object(f"hair-{name}", verts, faces, mat, ch.J("head"))


# -- facial hair ---------------------------------------------------------------------------------------
def _shell(ch, name, mat, scale, zmax, ymax, zmin=-9.0):
    """A shell from the head's own (shape-keyed) faces in a region, pushed out from the centre."""
    dg = bpy.context.evaluated_depsgraph_get()
    ev = ch.headobj.evaluated_get(dg)
    me = ev.to_mesh()
    mw = ch.headobj.matrix_world
    c = ch.head_center()
    world = [mw @ v.co for v in me.vertices]
    keep = [zmin <= w.z - c.z <= zmax and w.y - c.y <= ymax for w in world]
    remap, verts = {}, []
    faces = []
    for poly in me.polygons:
        if all(keep[i] for i in poly.vertices):
            for i in poly.vertices:
                if i not in remap:
                    remap[i] = len(verts)
                    verts.append(c + (world[i] - c) * scale)
            faces.append(tuple(remap[i] for i in poly.vertices))
    ev.to_mesh_clear()
    if faces:
        geo.mesh_object(name, verts, faces, mat, ch.J("head"))


def facial_hair(ch):
    fh = ch.a["facialHair"]
    if fh == "none":
        return
    hex_ = ch.brow_hex if ch.a["hair"]["color"] in ("platinum", "pink", "violet", "blue", "green") else ch.hair_hex
    hm = M.flat("beard", hex_, rough=0.6)
    c = ch.head_center()
    mouth = ch.anchors["mouth"]
    mz = mouth.z - c.z

    def moustache(w=0.05, h=0.014):
        p, n = ch.surface(c.x, mouth.z + 0.017)
        geo.box("moustache", p + n * 0.006, (w, 0.014, h), hm, ch.J("head"))

    if fh == "stubble":
        _shell(ch, "stubble", M.flat("stubble", M.mix_hex(ch.skin_hex, hex_, 0.6), rough=0.7), 1.006, mz + 0.03, 0.02)
    elif fh == "moustache":
        moustache(0.056, 0.016)
    elif fh == "goatee":
        moustache(0.046, 0.011)
        p, n = ch.surface(c.x, mouth.z - 0.03)
        geo.box("goatee", p + n * 0.002, (0.03, 0.012, 0.024), hm, ch.J("head"))
    elif fh == "short-beard":
        _shell(ch, "beard", hm, 1.035, mz + 0.035, 0.02)
        moustache()
    elif fh == "full-beard":
        _shell(ch, "beard", hm, 1.07, mz + 0.05, 0.035)
        moustache(0.058, 0.018)
        p, n = ch.surface(c.x, mouth.z - 0.06)
        geo.blob("beard-chin", p + Vector((0, -0.012, -0.012)), (0.06, 0.04, 0.045), hm, ch.J("head"), seg=8, rings=6)


# -- accessories ------------------------------------------------------------------------------------------
def accessory(ch):
    acc = ch.a["accessory"]
    rx, ry, rz = ch.head_radii()
    c = ch.head_center()
    fl = 1 + 0.09 * ch.f["faceLength"]
    trim = M.flat("band", ch.kit["trim"], rough=0.6)
    big = ch.a["hair"]["style"] in ("afro",)
    if acc == "none":
        return
    if acc == "headband":
        z = 0.42 * rz * fl
        r = rx * math.sqrt(1 - 0.42**2) * (getattr(ch, "hair_scale", 1.04) + 0.1)
        geo.torus("headband", c + Vector((0, 0.005, z)), r, 0.02, trim, ch.J("head"), seg=16, minor_seg=5, squash=ry / rx, rot=Euler((-0.22, 0, 0)))
    elif acc == "alice-band":
        r = rx * (getattr(ch, "hair_scale", 1.04) + 0.03)
        geo.torus("alice-band", c + Vector((0, -0.03, 0.0)), r, 0.008, trim, ch.J("head"), seg=14, minor_seg=4, arc=0.5, rot=Euler((math.pi / 2, 0, 0)), squash=rz * fl * (1.08 if not big else 1.42) / r)
    elif acc == "sports-glasses":
        arc = 0.36
        rot = Euler((0, 0, -math.pi / 2 - arc * math.pi))
        z = ch.anchors["eye_z"] - c.z
        geo.torus("glasses", c + Vector((0, 0.0, z)), rx * 1.06, 0.011, M.glass("#2B2B44"), ch.J("head"), seg=14, minor_seg=4, arc=arc, rot=rot)
        geo.torus("glasses-arms", c + Vector((0, 0.0, z + 0.012)), rx * 1.08, 0.005, M.flat("frame", M.INK, rough=0.3), ch.J("head"), seg=20, minor_seg=4, arc=0.95, rot=Euler((0, 0, -math.pi / 2 - 0.95 * math.pi)))
    elif acc == "ear-stud":
        gold = M.glossy("gold", "#E8C15A")
        for s in ("L", "R"):
            geo.blob(f"stud.{s}", ch.anchors[f"ear.{s}"], (0.006,) * 3, gold, ch.J("head"), seg=6, rings=4)
    elif acc == "wristbands":
        for s in ("L", "R"):
            el, wr, ar = ch.anchors[f"forearm.{s}"]
            d = (el - wr).normalized()
            geo.tube(f"wristband.{s}", wr + d * 0.005, wr + d * 0.06, ar * 0.82, ar * 0.86, trim, ch.J(f"elbow.{s}"), seg=8)
    else:
        raise ValueError(f"unknown accessory {acc}")


# -- marks --------------------------------------------------------------------------------------------
def mark(ch):
    mk = ch.a["mark"]
    c = ch.head_center()
    if mk in ("none", "brow-slit"):  # brow-slit is cut into the brow itself (character.face)
        return
    if mk == "freckles":
        m = M.flat("freckle", M.darken(ch.skin_hex, 0.28), rough=0.6)
        for i, (x, z) in enumerate(((0.05, -0.035), (0.065, -0.045), (0.04, -0.05), (0.075, -0.03), (0.055, -0.058), (0.02, -0.032))):
            for sg in (1, -1):
                p, n = ch.surface(c.x + sg * x, ch.fz(z))
                geo.blob(f"freckle{i}{sg}", p + n * 0.001, (0.0035, 0.0015, 0.0035), m, ch.J("head"), seg=5, rings=3)
    elif mk == "cheek-scar":
        p, n = ch.surface(c.x + 0.07, ch.fz(-0.045))
        geo.box("scar", p + n * 0.0015, (0.006, 0.003, 0.032), M.flat("scar", M.mix_hex(ch.skin_hex, "#FFFFFF", 0.28), rough=0.5), ch.J("head"), rot=Euler((0, 0.5, 0)))
    elif mk == "beauty-mark":
        p, n = ch.surface(c.x + 0.032, ch.anchors["mouth"].z + 0.022)
        geo.blob("beauty-mark", p + n * 0.001, (0.0045, 0.002, 0.0045), M.flat("mole", M.darken(ch.skin_hex, 0.45), rough=0.6), ch.J("head"), seg=5, rings=3)
    elif mk == "sleeve-tattoo":
        el, wr, ar = ch.anchors["forearm.L"]
        ink = M.flat("tattoo", M.mix_hex(ch.skin_hex, M.INK, 0.7), rough=0.55)
        d = wr - el
        for i, (t, w) in enumerate(((0.12, 0.008), (0.2, 0.004), (0.55, 0.006), (0.62, 0.012), (0.72, 0.004))):
            p = el + d * t
            r = ar * (0.92 - 0.2 * t) + 0.001
            geo.torus(f"tattoo{i}", p, r, w, ink, ch.J("elbow.L"), seg=10, minor_seg=3, squash=1.0)
        for i in range(5):
            a = 2 * math.pi * i / 5
            p = el + d * 0.38 + Vector((math.cos(a), math.sin(a), 0)) * (ar * 0.86)
            geo.box(f"tattoo-diamond{i}", p, (0.014, 0.014, 0.014), ink, ch.J("elbow.L"), rot=Euler((0, math.pi / 4, a)))
    else:
        raise ValueError(f"unknown mark {mk}")
