"""Hair, facial hair, accessories and marks: every catalogue id in appearance.ts is built here.

Hair is built around the head's own ellipsoid (a "cap" cut at a hairline) plus primitives for
volume: cones for spikes, blobs for curls and buns, tube chains for tails, braids and locs.
"""
import math

import bpy
from mathutils import Euler, Vector

from . import geo, materials as M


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


def build(ch):
    style = ch.a["hair"]["style"]
    hm = ch.m_hair
    side_mat = M.flat("hair-fade", M.mix_hex(ch.skin_hex, ch.hair_hex, 0.55), rough=0.6)
    c = ch.head_center()
    rx, ry, rz = ch.head_radii()
    fl = 1 + 0.09 * ch.f["faceLength"]
    back = Vector((0, 1, 0))

    def fade_sides():
        cap(ch, "hair-sides", 1.022, 0.46, 0.02, -0.5, side_mat)

    if style == "shaved":
        cap(ch, "hair", 1.01, 0.46, 0.08, -0.5, M.flat("shaved", M.mix_hex(ch.skin_hex, ch.hair_hex, 0.3), rough=0.6))
    elif style == "buzz":
        cap(ch, "hair", 1.03, 0.44, 0.08, -0.48, M.flat("buzz", M.mix_hex(ch.hair_hex, ch.skin_hex, 0.12), rough=0.62))
    elif style == "crop":
        cap(ch, "hair", 1.065, 0.42, 0.08, -0.42, hm, lift=0.08)
        geo.blob("fringe", on_head(ch, 1.04, (0.15, -0.8, 0.62)), (0.07, 0.03, 0.03), hm, ch.J("head"), rot=Euler((0.5, 0, 0.12)))
    elif style == "fade":
        fade_sides()
        cap(ch, "hair", 1.08, 0.42, 0.52, 0.35, hm, lift=0.16)
    elif style == "quiff":
        fade_sides()
        cap(ch, "hair", 1.08, 0.42, 0.5, 0.3, hm, lift=0.12)
        geo.blob("quiff", on_head(ch, 1.1, (0, -0.7, 0.72)) + Vector((0, -0.01, 0.04)), (0.085, 0.07, 0.06), hm, ch.J("head"), seg=8, rings=6, rot=Euler((-0.6, 0, 0)))
        geo.blob("quiff-top", on_head(ch, 1.1, (0, -0.2, 0.98)) + Vector((0, 0, 0.02)), (0.08, 0.09, 0.045), hm, ch.J("head"), seg=8, rings=6, rot=Euler((-0.3, 0, 0)))
    elif style == "spiky":
        cap(ch, "hair", 1.05, 0.42, 0.15, -0.35, hm, lift=0.06)
        for i, u in enumerate(fib(16, 0.35)):
            if u.y < -0.75:
                continue
            base = on_head(ch, 1.03, u)
            tip = on_head(ch, 1.6, u + Vector((0, 0.35, 0.15))) + Vector((0, 0, 0.02))
            geo.cone(f"spike{i}", base, base + (tip - base) * 0.55, 0.04, hm, ch.J("head"), seg=4)
        for i, x in enumerate((-0.5, -0.15, 0.2, 0.55)):
            base = on_head(ch, 1.03, (x, -0.7, 0.55))
            geo.cone(f"fringe-spike{i}", base, base + Vector((x * 0.04 - 0.01, -0.04, 0.035)), 0.03, hm, ch.J("head"), seg=4)
    elif style == "curly-top":
        fade_sides()
        cap(ch, "hair", 1.07, 0.44, 0.5, 0.35, hm, lift=0.1)
        for i, u in enumerate(fib(26, 0.45)):
            geo.blob(f"curl{i}", on_head(ch, 1.13, u), (0.034,) * 3, hm, ch.J("head"), seg=6, rings=5)
    elif style == "afro":
        cap(ch, "hair-base", 1.04, 0.44, -0.05, -0.45, hm)
        # A round mass, raised a little, down over the temples: curls are implied by the faceting.
        cap(ch, "hair", 1.22, 0.5, -0.3, -0.42, hm, seg=16, rings=12, lift=0.1, zs=1.02, dz=0.03, thick=0.03)
        # Curl clusters break the outline so it never reads as a helmet.
        for i, u in enumerate(fib(46, -0.35)):
            if u.y < -0.45 and u.z < 0.5:
                continue
            p = on_head(ch, 1.3, u) + Vector((0, 0, 0.03 + 0.1 * max(0.0, u.z) ** 2 * ch.head_radii()[2]))
            geo.blob(f"afro-curl{i}", p, (0.05, 0.05, 0.047), hm, ch.J("head"), seg=7, rings=5)
    elif style == "twists":
        cap(ch, "hair", 1.05, 0.42, 0.05, -0.42, hm, lift=0.05)
        # Short rope twists: stubby tubes with rounded ends, packed over the crown.
        for i, u in enumerate(fib(40, -0.05)):
            if u.y < -0.6 and u.z < 0.5:
                continue
            base = on_head(ch, 1.04, u)
            tip = on_head(ch, 1.3, u + Vector((0, 0.1, 0.25)))
            geo.tube(f"twist{i}", base, tip, 0.019, 0.016, hm, ch.J("head"), seg=6)
            geo.blob(f"twist-end{i}", tip, (0.016,) * 3, hm, ch.J("head"), seg=6, rings=4)
    elif style == "locs":
        cap(ch, "hair", 1.05, 0.42, 0.05, -0.42, hm, lift=0.05)
        n = 15
        for i in range(n):
            a = math.pi * (0.1 + 0.8 * i / (n - 1))  # from the left temple, round the back, to the right
            u = Vector((math.cos(a), math.sin(a) * 1.0, 0.15))
            if u.y < -0.2:
                continue
            p0 = on_head(ch, 1.04, u)
            out = Vector((u.x, u.y, 0)).normalized()
            pts = [p0, p0 + out * 0.03 + Vector((0, 0, -0.1)), p0 + out * 0.045 + Vector((0, 0, -0.22))]
            chain(ch, f"loc{i}", pts, 0.018, 0.014, hm)
    elif style == "cornrows":
        cap(ch, "hair", 1.022, 0.44, 0.08, -0.5, M.flat("rows", M.darken(ch.hair_hex, 0.1), rough=0.6))
        for row, x in enumerate((-0.6, -0.3, 0.0, 0.3, 0.6)):
            for k in range(9):
                t = k / 8
                a = -1.15 + 2.1 * t  # from the brow over the crown to the nape
                u = Vector((x, math.sin(a), math.cos(a)))
                geo.blob(f"row{row}-{k}", on_head(ch, 1.035, u), (0.012, 0.022, 0.012), hm, ch.J("head"), seg=6, rings=4, rot=Euler((a, 0, 0)))
    elif style == "man-bun":
        cap(ch, "hair", 1.045, 0.44, 0.1, -0.42, hm, lift=0.03)
        at = on_head(ch, 1.05, (0, 0.75, 0.62))
        geo.blob("bun", at + Vector((0, 0.035, 0.02)), (0.045, 0.045, 0.04), hm, ch.J("head"), seg=8, rings=6)
        tie(ch, at + Vector((0, 0.008, 0.005)), 0.03, (0, 0.8, 0.6))
    elif style == "pixie":
        cap(ch, "hair", 1.07, 0.36, -0.08, -0.55, hm, lift=0.07)
        geo.blob("fringe", on_head(ch, 1.06, (0.3, -0.75, 0.5)), (0.075, 0.03, 0.035), hm, ch.J("head"), rot=Euler((0.4, 0.35, 0.3)))
    elif style == "bob":
        cap(ch, "hair", 1.09, 0.36, -0.1, -0.5, hm, lift=0.06)
        _curtain(ch, "bob", hm, top=0.1, bottom=-0.78, s=1.12, open_front=95, flare=0.03)
        geo.blob("fringe", on_head(ch, 1.08, (0.0, -0.78, 0.5)), (0.1, 0.03, 0.035), hm, ch.J("head"), rot=Euler((0.45, 0, 0)))
    elif style == "ponytail":
        cap(ch, "hair", 1.05, 0.42, 0.02, -0.5, hm, lift=0.04)
        at = on_head(ch, 1.05, (0, 0.95, -0.05))
        tie(ch, at + Vector((0, 0.01, 0)), 0.028, (0, 1, 0.1))
        pts = [at + Vector((0, 0.02, 0)), at + Vector((0, 0.07, -0.08)), at + Vector((0, 0.07, -0.2)), at + Vector((0, 0.05, -0.3))]
        chain(ch, "tail", pts, 0.035, 0.018, hm)
    elif style == "high-ponytail":
        cap(ch, "hair", 1.055, 0.42, 0.02, -0.48, hm, lift=0.05)
        at = on_head(ch, 1.06, (0, 0.55, 0.82))
        tie(ch, at + Vector((0, 0.005, 0.01)), 0.03, (0, 0.55, 0.85))
        pts = [at, at + Vector((0, 0.09, 0.07)), at + Vector((0, 0.19, 0.03)), at + Vector((0, 0.23, -0.1)), at + Vector((0, 0.2, -0.24))]
        chain(ch, "tail", pts, 0.048, 0.02, hm)
    elif style == "bun":
        cap(ch, "hair", 1.05, 0.42, 0.02, -0.48, hm, lift=0.05)
        at = on_head(ch, 1.05, (0, 0.5, 0.86))
        geo.blob("bun", at + Vector((0, 0.03, 0.04)), (0.058, 0.055, 0.05), hm, ch.J("head"), seg=9, rings=7)
        tie(ch, at + Vector((0, 0.01, 0.01)), 0.035, (0, 0.5, 0.86))
    elif style == "braids":
        cap(ch, "hair", 1.045, 0.42, 0.0, -0.45, hm, lift=0.04)
        for s, sg in (("L", 1), ("R", -1)):
            p0 = on_head(ch, 1.04, (sg * 0.7, 0.55, -0.2))
            pts = [p0 + Vector((sg * 0.01 * k, 0.012 * k, -0.034 * k)) for k in range(9)]
            chain(ch, f"braid.{s}", pts, 0.024, 0.016, hm, beads=True)
            tie(ch, pts[-1] + Vector((0, 0, -0.02)), 0.014, (0, 0, 1))
    elif style == "long-tied":
        cap(ch, "hair", 1.06, 0.4, 0.0, -0.5, hm, lift=0.06)
        _curtain(ch, "long", hm, top=0.0, bottom=-1.55, s=1.08, open_front=170, flare=0.05)
        at = on_head(ch, 1.06, (0, 0.85, 0.45))
        geo.blob("knot", at + Vector((0, 0.025, 0.0)), (0.035, 0.03, 0.03), hm, ch.J("head"), seg=7, rings=5)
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
        geo.blob("goatee", p + n * 0.006, (0.024, 0.016, 0.026), hm, ch.J("head"), seg=7, rings=5)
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
        r = rx * math.sqrt(1 - 0.42**2) * (1.16 if not big else 1.3)
        geo.torus("headband", c + Vector((0, 0.005, z)), r, 0.02, trim, ch.J("head"), seg=16, minor_seg=5, squash=ry / rx, rot=Euler((-0.22, 0, 0)))
    elif acc == "alice-band":
        r = rx * (1.07 if not big else 1.45)
        geo.torus("alice-band", c + Vector((0, -0.03, 0.0)), r, 0.008, trim, ch.J("head"), seg=14, minor_seg=4, arc=0.5, rot=Euler((math.pi / 2, 0, 0)), squash=rz * fl * (1.08 if not big else 1.42) / r)
    elif acc == "sports-glasses":
        arc = 0.36
        rot = Euler((0, 0, -math.pi / 2 - arc * math.pi))
        z = ch.anchors["eye_z"] - c.z
        geo.torus("glasses", c + Vector((0, 0.0, z)), rx * 1.06, 0.017, M.glass("#2B2B44"), ch.J("head"), seg=14, minor_seg=4, arc=arc, rot=rot)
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
