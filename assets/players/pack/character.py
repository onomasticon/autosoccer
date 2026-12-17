"""The character: a shared joint hierarchy, the body and kit, and the head with its shape keys.

Joints are empties, unrotated at rest (an I-pose), named the same on both bodies, so every pose in
poses.py works on every player. Body proportions come from the appearance's build keys; the head's
form comes from real shape keys (faceLength, jawWidth, chinLength, cheekbones) and the face's
features are placed on its surface by raycast after the keys are applied.

Front is -Y. The player's left is +X (joints suffixed .L).
"""
import math
import os

import bpy
from mathutils import Euler, Vector

from . import geo, hair, materials as M

FONT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "fonts", "BarlowCondensed-ExtraBoldItalic.ttf")

SKIN = {
    "skin-1": "#F0C8AC",
    "skin-2": "#E3B08D",
    "skin-3": "#D49A6E",
    "skin-4": "#C98E63",
    "skin-5": "#A8714A",
    "skin-6": "#8A5636",
    "skin-7": "#6B3F27",
    "skin-8": "#4A2A1A",
}
HAIR = {
    "black": "#1E1A1A",
    "dark-brown": "#3B2A20",
    "brown": "#6A4630",
    "auburn": "#8C3F22",
    "ginger": "#C1622B",
    "blonde": "#D9B35E",
    "platinum": "#ECE6D6",
    "pink": "#E6538F",
    "violet": "#7C3AED",
    "blue": "#3B6FE0",
    "green": "#2E9E5B",
}
DYED = {"platinum", "pink", "violet", "blue", "green"}

HEAD_KEYS = ("faceLength", "jawWidth", "chinLength", "cheekbones")


def ink_on(bg, also=None):
    """White or ink text, whichever reads better (brand.ts inkOn). With `also` (a patterned shirt's
    trim), the one whose worse contrast across both colours is higher, so stripes never hide it."""

    def lum(h):
        c = [int(h.lstrip("#")[i : i + 2], 16) / 255 for i in (0, 2, 4)]
        c = [v / 12.92 if v <= 0.03928 else ((v + 0.055) / 1.055) ** 2.4 for v in c]
        return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]

    def ratio(a, b):
        la, lb = sorted((lum(a), lum(b)), reverse=True)
        return (la + 0.05) / (lb + 0.05)

    if also is None:
        return "#FFFFFF" if ratio(bg, "#FFFFFF") >= ratio(bg, M.INK) else M.INK
    w = min(ratio(bg, "#FFFFFF"), ratio(also, "#FFFFFF"))
    k = min(ratio(bg, M.INK), ratio(also, M.INK))
    return "#FFFFFF" if w >= k else M.INK


class Character:
    def __init__(self, spec, offset=(0.0, 0.0)):
        self.spec = spec
        self.a = spec["appearance"]
        self.kit = spec["kit"]
        self.body = self.a["body"]
        self.female = self.body == "female"
        self.b = self.a["build"]
        self.f = self.a["face"]
        self.offset = Vector((offset[0], offset[1], 0))
        self.skin_hex = SKIN[self.a["skin"]]
        self.hair_hex = HAIR[self.a["hair"]["color"]]
        # Brows: a darker take on the hair, or on dark brown under dyed hair (the natural base).
        base = "dark-brown" if self.a["hair"]["color"] in DYED else self.a["hair"]["color"]
        self.brow_hex = M.darken(HAIR[base], 0.35) if base not in ("black",) else HAIR[base]
        self.objects = []
        self.joints = {}
        self.anchors = {}

    # -- skeleton -----------------------------------------------------------------------------------
    def dims(self):
        b, fem = self.b, self.female
        hip = 0.7 * (1 + 0.05 * b["legLength"] + 0.045 * b["height"])
        torso = 0.42 * (1 + 0.04 * b["height"])
        sx = (0.18 if fem else 0.215) * (1 + 0.07 * b["shoulders"] + 0.03 * b["mass"])
        self.d = d = {
            "hip": hip,
            "waist": hip + 0.10,
            "chest": hip + 0.27,
            "shoulder": hip + torso - 0.045,
            "neck": hip + torso,
            "chin": hip + torso + 0.035,
            "knee": hip * 0.5,
            "ankle": 0.085,
            "sx": sx,
            "hx": 0.095 if fem else 0.088,
            "mass": 1 + 0.12 * b["mass"],
        }
        d["elbow"] = d["shoulder"] - 0.25 * (1 + 0.03 * b["height"])
        d["wrist"] = d["elbow"] - 0.215 * (1 + 0.03 * b["height"])
        return d

    def joint(self, name, parent, world):
        e = bpy.data.objects.new(name, None)
        e.empty_display_size = 0.04
        bpy.context.scene.collection.objects.link(e)
        e.rotation_mode = "XYZ"
        w = Vector(world)
        if parent is not None:
            e.parent = self.joints[parent]
            e.location = w - self.world[parent]
        else:
            e.location = w
        self.world[name] = w
        self.joints[name] = e
        return e

    def skeleton(self):
        d, o = self.dims(), self.offset
        self.world = {}
        self.joint("root", None, o)
        self.joint("pelvis", "root", o + Vector((0, 0, d["hip"])))
        self.joint("spine", "pelvis", o + Vector((0, 0, d["waist"])))
        self.joint("chest", "spine", o + Vector((0, 0, d["chest"])))
        self.joint("neck", "chest", o + Vector((0, 0, d["neck"])))
        self.joint("head", "neck", o + Vector((0, 0, d["chin"])))
        for s, sg in (("L", 1), ("R", -1)):
            x = sg * d["sx"]
            self.joint(f"shoulder.{s}", "chest", o + Vector((x, 0, d["shoulder"])))
            self.joint(f"elbow.{s}", f"shoulder.{s}", o + Vector((x, 0, d["elbow"])))
            self.joint(f"wrist.{s}", f"elbow.{s}", o + Vector((x, 0, d["wrist"])))
            hx = sg * d["hx"]
            self.joint(f"hip.{s}", "pelvis", o + Vector((hx, 0, d["hip"])))
            self.joint(f"knee.{s}", f"hip.{s}", o + Vector((hx, 0, d["knee"])))
            self.joint(f"ankle.{s}", f"knee.{s}", o + Vector((hx, 0, d["ankle"])))

    def J(self, n):
        return self.joints[n]

    def W(self, n, dx=0.0, dy=0.0, dz=0.0):
        return self.world[n] + Vector((dx, dy, dz))

    # -- body and kit -------------------------------------------------------------------------------
    def build(self):
        self.skeleton()
        k = self.kit
        self.m_skin = M.skin(self.skin_hex)
        self.m_shirt = M.patterned("shirt", k["shirt"], k["trim"], k["pattern"])
        self.m_sleeve = self.m_shirt  # sleeves share the pattern (and its waist-origin frame)
        self.m_trim = M.flat("trim", k["trim"], rough=0.55)
        self.m_shorts = M.flat("shorts", k["shorts"], rough=0.55, sheen=0.1)
        self.m_socks = M.flat("socks", k["socks"], rough=0.7)
        self.m_boot = M.flat("boot", M.INK, rough=0.35, spec=0.5)
        self.m_sole = M.flat("sole", "#E4E2EA", rough=0.6)
        self.m_hair = M.flat("hair", self.hair_hex, rough=0.55, spec=0.45)
        self.torso()
        self.arms()
        self.legs()
        self.head()
        self.face()
        hair.build(self)
        hair.facial_hair(self)
        hair.accessory(self)
        hair.mark(self)
        self.number()
        return self

    def torso(self):
        d, o, fem, mass = self.d, self.offset, self.female, self.d["mass"]
        tm = 1 + 0.6 * (mass - 1)
        h = d["hip"]
        # (z, rx, ry): waist, belly, chest, shoulder line, neck base
        if fem:
            rings = [
                (d["waist"] - 0.02, 0.132, 0.098),
                (h + 0.17, 0.128, 0.098),
                (d["chest"] - 0.01, 0.16, 0.128),
                (d["shoulder"] + 0.02, 0.162, 0.1),
                (d["neck"] + 0.005, 0.07, 0.065),
            ]
        else:
            rings = [
                (d["waist"] - 0.02, 0.152, 0.108),
                (h + 0.18, 0.158, 0.112),
                (d["chest"], 0.198, 0.128),
                (d["shoulder"] + 0.02, 0.2, 0.108),
                (d["neck"] + 0.005, 0.075, 0.07),
            ]
        sw = d["sx"] / (0.18 if fem else 0.215)
        rings = [(z - d["waist"], rx * tm * (sw if i == 2 else 1), ry * tm) for i, (z, rx, ry) in enumerate(rings)]
        # Shoulder line out over the arm joints, so the sleeves hang from the shirt, not from a ball.
        z3, _, ry3 = rings[3]
        rings[3] = (z3 - 0.03, d["sx"] + 0.035 * tm, ry3 * 1.05)
        rings.insert(4, (z3 + 0.005, d["sx"] * 0.72, ry3 * 0.95))
        v, f = geo.loft(rings, seg=12)
        base = self.W("spine")
        self.shirt = geo.mesh_object("shirt", [base + x for x in v], f, self.m_shirt, self.J("spine"), origin=base)
        geo.torus("collar", self.W("neck", dz=-0.005), 0.072 * tm, 0.014, self.m_trim, self.J("chest"), seg=12, minor_seg=5, squash=0.95)
        # Shorts: pelvis block plus a leg tube per side (those swing with the thighs).
        pr = [(d["waist"] + 0.01 - h, rings[0][1] * 1.02, rings[0][2] * 1.03), (0.0, (0.178 if fem else 0.165) * tm, 0.115 * tm), (-0.06, (0.182 if fem else 0.168) * tm, 0.118 * tm)]
        v, f = geo.loft(pr, seg=12)
        geo.mesh_object("shorts", [self.W("pelvis") + x for x in v], f, self.m_shorts, self.J("pelvis"))
        geo.torus("waistband", self.W("pelvis", dz=d["waist"] + 0.008 - h), rings[0][1] * 1.03, 0.01, self.m_trim, self.J("pelvis"), seg=12, minor_seg=4, squash=rings[0][2] / rings[0][1])
        for s, sg in (("L", 1), ("R", -1)):
            r = (0.088 if fem else 0.09) * tm
            top, bot = self.W(f"hip.{s}", dx=sg * 0.012, dz=0.02), self.W(f"hip.{s}", dx=sg * 0.02, dz=-0.2)
            geo.tube(f"shorts.{s}", top, bot, r, r * 0.95, self.m_shorts, self.J(f"hip.{s}"), seg=10)
            geo.torus(f"hem.{s}", bot, r * 0.96, 0.008, self.m_trim, self.J(f"hip.{s}"), seg=10, minor_seg=4)
        self.anchors["chest_front_z"] = d["chest"] - 0.02

    def arms(self):
        d, m = self.d, self.d["mass"]
        ar = (0.054 if self.female else 0.061) * m
        for s, sg in (("L", 1), ("R", -1)):
            sh, el, wr = self.W(f"shoulder.{s}"), self.W(f"elbow.{s}"), self.W(f"wrist.{s}")
            J = self.J(f"shoulder.{s}")
            # Rounded joint inside the sleeve radius: closes the gap under the shirt's shoulder line.
            geo.blob(f"shoulder-joint.{s}", sh + Vector((sg * -0.012, 0, 0.0)), (0.06 * m, 0.062 * m, 0.05 * m), self.m_sleeve, J, seg=10, rings=7, origin=self.W("spine"))
            sl_end = sh + Vector((sg * 0.006, 0, -0.14))
            geo.tube(f"sleeve.{s}", sh + Vector((0, 0, -0.005)), sl_end, 0.066 * m, 0.064 * m, self.m_sleeve, J, seg=10, origin=self.W("spine"))
            geo.torus(f"cuff.{s}", sl_end, 0.064 * m, 0.009, self.m_trim, J, seg=10, minor_seg=4)
            geo.tube(f"upperarm.{s}", sh, el, ar, ar * 0.9, self.m_skin, J, seg=8)
            geo.blob(f"elbow.{s}", el, (ar * 0.92,) * 3, self.m_skin, self.J(f"elbow.{s}"), seg=8, rings=6)
            geo.tube(f"forearm.{s}", el, wr, ar * 0.92, ar * 0.72, self.m_skin, self.J(f"elbow.{s}"), seg=8)
            self.anchors[f"forearm.{s}"] = (el, wr, ar)
            # Chunky stylised fist with a thumb.
            W = self.J(f"wrist.{s}")
            hs = 1.06 if not self.female else 0.98
            geo.blob(f"hand.{s}", wr + Vector((0, -0.005, -0.05)), (0.040 * hs, 0.046 * hs, 0.056 * hs), self.m_skin, W, seg=8, rings=6)
            geo.blob(f"thumb.{s}", wr + Vector((sg * -0.022, -0.03, -0.035)), (0.016, 0.018, 0.026), self.m_skin, W, seg=6, rings=5, rot=Euler((0.4, 0, sg * -0.5)))
            self.anchors[f"wrist.{s}"] = wr

    def legs(self):
        d, m = self.d, self.d["mass"]
        lr = (0.068 if self.female else 0.07) * m
        for s, sg in (("L", 1), ("R", -1)):
            hp, kn, an = self.W(f"hip.{s}"), self.W(f"knee.{s}"), self.W(f"ankle.{s}")
            H, K, A = self.J(f"hip.{s}"), self.J(f"knee.{s}"), self.J(f"ankle.{s}")
            geo.tube(f"thigh.{s}", hp + Vector((0, 0, -0.15)), kn, lr, lr * 0.82, self.m_skin, H, seg=8)
            geo.blob(f"knee.{s}", kn, (lr * 0.82,) * 3, self.m_skin, K, seg=8, rings=6)
            geo.tube(f"shin.{s}", kn, an, lr * 0.8, lr * 0.62, self.m_skin, K, seg=8)
            sock_top = kn + Vector((0, 0, -0.05))
            geo.tube(f"sock.{s}", sock_top, an + Vector((0, 0, -0.02)), lr * 0.86, lr * 0.68, self.m_socks, K, seg=8)
            geo.torus(f"sock-band.{s}", sock_top + Vector((0, 0, -0.02)), lr * 0.87, 0.012, self.m_trim, K, seg=8, minor_seg=4)
            # Boot: an upper and a sole, pointing forward (-Y).
            geo.blob(f"boot.{s}", an + Vector((0, -0.035, -0.035)), (0.05, 0.1, 0.05), self.m_boot, A, seg=8, rings=6)
            geo.box(f"sole.{s}", an + Vector((0, -0.04, -0.075)), (0.088, 0.2, 0.022), self.m_sole, A)
            geo.box(f"boot-panel.{s}", an + Vector((sg * 0.048, -0.03, -0.04)), (0.006, 0.07, 0.022), self.m_trim, A, rot=Euler((0.25, 0, 0)))

    # -- head -----------------------------------------------------------------------------------------
    def head_radii(self):
        return (0.14, 0.146, 0.177) if self.female else (0.148, 0.152, 0.183)

    def head_center(self):
        return self.W("head", dz=0.16)

    def head_shape(self, k):
        """Neutral head verts (head-local) deformed by the head keys in `k`."""
        rx, ry, rz = self.head_radii()
        v, f = geo.ellipsoid_verts((rx, ry, rz), seg=14, rings=10)
        out = []
        taper0 = 0.21 if self.female else 0.15
        for p in v:
            x, y, z = p
            t = z / rz
            if t < 0:
                taper = taper0 - 0.12 * k.get("jawWidth", 0)
                x *= 1 - taper * (-t) ** 1.3
                y *= 1 - 0.08 * (-t) ** 2
            w = max(0.0, 1 - abs(t + 0.1) / 0.35)
            if y < 0:
                x *= 1 + 0.07 * k.get("cheekbones", 0) * w
            if t < -0.5 and y < 0:
                s = (-t - 0.5) / 0.5
                z -= 0.028 * k.get("chinLength", 0) * s
                y -= 0.012 * k.get("chinLength", 0) * s
            if y < -0.8 * ry:
                y = -0.8 * ry + (y + 0.8 * ry) * 0.35
            z *= 1 + 0.09 * k.get("faceLength", 0)
            out.append(Vector((x, y, z)))
        return out, f

    def head(self):
        c = self.head_center()
        base, f = self.head_shape({})
        self.headobj = ob = geo.mesh_object("head", [c + x for x in base], f, self.m_skin, self.J("head"))
        ob.shape_key_add(name="Basis", from_mix=False)
        for key in HEAD_KEYS:
            for sign, suffix in ((1, "pos"), (-1, "neg")):
                sk = ob.shape_key_add(name=f"{key}.{suffix}", from_mix=False)
                verts, _ = self.head_shape({key: sign})
                for i, x in enumerate(verts):
                    sk.data[i].co = c + x
                val = self.f[key]
                sk.value = max(0.0, val * sign)
        geo.tube("neck", self.W("neck", dz=-0.04), self.W("head", dz=0.07), 0.066 * self.d["mass"], 0.062, self.m_skin, self.J("neck"), seg=8)
        bpy.context.view_layer.update()

    def surface(self, x, z, ob=None):
        """World point and normal on the front of `ob` (default: the head) at world (x, z)."""
        ob = ob or self.headobj
        dg = bpy.context.evaluated_depsgraph_get()
        ev = ob.evaluated_get(dg)
        inv = ob.matrix_world.inverted()
        o = inv @ Vector((x, self.offset.y - 2.0, z))
        dvec = (inv.to_3x3() @ Vector((0, 1, 0))).normalized()
        hit, loc, nor, _ = ev.ray_cast(o, dvec)
        if not hit:
            return Vector((x, self.offset.y - 0.1, z)), Vector((0, -1, 0))
        n = (ob.matrix_world.to_3x3() @ nor).normalized()
        return ob.matrix_world @ loc, (n if n.y < 0 else -n)

    def side_surface(self, sign, y, z):
        """World point on the head's side (sign +1 = the player's left) at world (y, z)."""
        ob = self.headobj
        dg = bpy.context.evaluated_depsgraph_get()
        ev = ob.evaluated_get(dg)
        inv = ob.matrix_world.inverted()
        o = inv @ Vector((self.offset.x + sign * 2.0, y, z))
        dvec = (inv.to_3x3() @ Vector((-sign, 0, 0))).normalized()
        hit, loc, nor, _ = ev.ray_cast(o, dvec)
        return ob.matrix_world @ loc if hit else Vector((self.offset.x + sign * 0.13, y, z))

    def fz(self, dz):
        """A height on the face, relative to the head centre, scaled with faceLength."""
        return self.head_center().z + dz * (1 + 0.09 * self.f["faceLength"])

    def face(self):
        f, fem, J = self.f, self.female, self.J("head")
        c = self.head_center()
        cx = c.x
        m_eye = M.flat("eye", "#FFFFFF", rough=0.3)
        m_iris = M.glossy("iris", "#1C1A24")
        m_brow = M.flat("brow", self.brow_hex, rough=0.6)
        m_lip = M.flat("lip", M.mix_hex(M.darken(self.skin_hex, 0.28), "#8E3B3B", 0.25), rough=0.45)
        es = 1.22 * (1 + 0.16 * f["eyeSize"])
        ex = 0.046 + 0.008 * f["eyeSpacing"]
        ez = self.fz(-0.002)
        self.anchors["eye_z"] = ez
        for s, sg in (("L", 1), ("R", -1)):
            p, n = self.surface(cx + sg * ex, ez)
            tilt = Euler((0, sg * -0.12 * f["eyeTilt"] + sg * (-0.05 if fem else 0.0), 0))
            geo.blob(f"eye.{s}", p + n * 0.001, (0.021 * es, 0.007, 0.017 * es), m_eye, J, seg=8, rings=5, rot=tilt)
            geo.blob(f"iris.{s}", p + n * 0.005 + Vector((sg * -0.003, 0, -0.001)), (0.012 * es, 0.006, 0.0145 * es), m_iris, J, seg=8, rings=5)
            geo.blob(f"glint.{s}", p + n * 0.0105 + Vector((sg * 0.004, 0, 0.005 * es)), (0.0035, 0.002, 0.0035), m_eye, J, seg=6, rings=4)
            if fem:
                geo.box(f"lash.{s}", p + n * 0.004 + Vector((sg * 0.02 * es, 0, 0.012 * es)), (0.014, 0.004, 0.005), m_iris, J, rot=Euler((0, sg * -0.5, 0)))
            # Brow: heavy for the stylised look; browAngle drops the inner end (determined).
            bz = ez + 0.03 + 0.012 * f["browHeight"]
            bp, bn = self.surface(cx + sg * (ex + 0.002), bz)
            ang = -sg * (0.12 + 0.22 * f["browAngle"])
            thick = 0.013 if fem else 0.018
            rot = Euler((0, ang, 0))
            along = rot.to_matrix() @ Vector((sg, 0, 0))
            centre = bp + bn * 0.007
            width = 0.05 if fem else 0.058
            if self.a["mark"] == "brow-slit" and s == "L":
                for k2, (t, w) in enumerate(((-0.3, 0.4), (0.33, 0.34))):
                    geo.box(f"brow.{s}{k2}", centre + along * (t * width), (w * width, 0.015, thick), m_brow, J, rot=rot)
            else:
                geo.box(f"brow.{s}", centre, (width, 0.015, thick), m_brow, J, rot=rot)
        # Nose: a four-sided wedge out of the face.
        nz = self.fz(-0.042)
        np_, nn = self.surface(cx, nz)
        nw = (0.017 if fem else 0.02) * (1 + 0.25 * f["noseWidth"])
        nl = 0.03 * (1 + 0.2 * f["noseLength"])
        depth = (0.03 if fem else 0.036) * (1 + 0.3 * f["noseBridge"])
        self.nose(np_ + Vector((0, 0.004, 0)), nw, nl, depth, J)
        # Mouth.
        mz = self.fz(-0.088)
        mp, mn = self.surface(cx, mz)
        mw = (0.036 if fem else 0.04) * (1 + 0.25 * f["mouthWidth"])
        geo.box("mouth", mp + mn * 0.002, (mw, 0.008, 0.006 + 0.004 * (f["lipFullness"] + 1) * (1.2 if fem else 0.8)), m_lip, J)
        self.anchors["mouth"] = mp
        self.anchors["nose"] = np_
        # Ears.
        er = 1 + 0.2 * f["earSize"]
        for s, sg in (("L", 1), ("R", -1)):
            p = self.side_surface(sg, c.y + 0.01, self.fz(-0.01))
            geo.blob(f"ear.{s}", p + Vector((sg * 0.006, 0, 0)), (0.016 * er, 0.026 * er, 0.036 * er), self.m_skin, J, seg=6, rings=5, rot=Euler((0, 0, sg * 0.3)))
            self.anchors[f"ear.{s}"] = p + Vector((sg * 0.012, 0, -0.025 * er))

    def nose(self, top, w, length, depth, parent):
        """Bridge from `top` down; tip pushed out along -Y."""
        t = top
        verts = [
            t + Vector((0, 0, length * 0.6)),  # bridge top
            t + Vector((0, -depth, -length * 0.35)),  # tip
            t + Vector((w, 0, -length * 0.45)),  # left wing
            t + Vector((-w, 0, -length * 0.45)),  # right wing
            t + Vector((0, -depth * 0.45, -length * 0.55)),  # under
        ]
        faces = [(0, 2, 1), (0, 1, 3), (1, 2, 4), (1, 4, 3), (0, 3, 4, 2)]
        geo.mesh_object("nose", verts, faces, self.m_skin, parent)

    # -- number ---------------------------------------------------------------------------------------
    def number(self):
        n = str(self.spec["shirtNumber"])
        patterned = self.kit["pattern"] != "plain"
        ink = ink_on(self.kit["shirt"], self.kit["trim"] if patterned else None)
        m = M.flat("number", ink, rough=0.5)
        font = bpy.data.fonts.load(FONT, check_existing=True)
        cx = self.offset.x
        z = self.d["chest"] - 0.02
        for side, (x, size, flip) in {"front": (cx - 0.07, 0.15, False), "back": (cx, 0.24, True)}.items():
            cu = bpy.data.curves.new(f"number-{side}", "FONT")
            cu.body = n
            cu.font = font
            cu.size = size
            cu.align_x = "CENTER"
            cu.align_y = "CENTER"
            cu.extrude = 0.002
            ob = bpy.data.objects.new(f"number-{side}", cu)
            bpy.context.scene.collection.objects.link(ob)
            ob.data.materials.append(m)
            if flip:
                p = self.back_surface(x, z)
                ob.location = p + Vector((0, 0.02, 0))
                ob.rotation_euler = Euler((math.pi / 2, 0, math.pi))
            else:
                p, nrm = self.surface(x, z, self.shirt)
                ob.location = p + Vector((0, -0.02, 0))
                ob.rotation_euler = Euler((math.pi / 2, 0, 0))
            cu.resolution_u = 6
            sw = ob.modifiers.new("onto-shirt", "SHRINKWRAP")
            sw.target = self.shirt
            sw.wrap_method = "PROJECT"
            sw.use_project_y = True
            sw.use_negative_direction = True
            sw.use_positive_direction = True
            sw.wrap_mode = "OUTSIDE_SURFACE"
            sw.offset = 0.003
            geo.attach(ob, self.J("spine"))

    def back_surface(self, x, z):
        ob = self.shirt
        dg = bpy.context.evaluated_depsgraph_get()
        ev = ob.evaluated_get(dg)
        inv = ob.matrix_world.inverted()
        hit, loc, _, _ = ev.ray_cast(inv @ Vector((x, self.offset.y + 2.0, z)), (inv.to_3x3() @ Vector((0, -1, 0))).normalized())
        return ob.matrix_world @ loc if hit else Vector((x, self.offset.y + 0.12, z))
