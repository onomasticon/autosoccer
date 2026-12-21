"""The character: joints, a sculpted skinned body with layered kit, and a sculpted head.

Bodies, kit layers, heads, fists and boots are sculpted from metaballs (blended ellipsoids give
organic, chunky forms) and decimated to clean low-poly facets, the look of the reference. Bodies
and kit are skinned to the joints, so elbows and knees bend smoothly; hands, boots, head and hair
follow their joint rigidly.

Joints are empties named the same on both bodies. At rest the arms hang out in an A-pose so limbs
never touch the torso while weights are computed; poses set absolute joint rotations from the
I-pose (arms straight down), see poses.py.

Front is -Y. The player's left is +X (joints suffixed .L).
"""
import math
import os

import bpy
from mathutils import Euler, Vector

from . import geo, hair, lowpoly, materials as M
from .sculpt import Sculpt, Skin, cut, cut_near, delete_faces, paint, seg_dist, slice_, solidify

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

# Rest pose: arms out in an A, so weights never confuse arm and torso.
A_POSE = {"shoulder.L": (0.0, -0.62, 0.0), "shoulder.R": (0.0, 0.62, 0.0)}


def smooth(e0, e1, x):
    t = max(0.0, min(1.0, (x - e0) / (e1 - e0)))
    return t * t * (3 - 2 * t)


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


def _along(a, b):
    """Rotation taking +Z to the direction a → b (orients ellipsoids along limbs)."""
    return Vector((0, 0, 1)).rotation_difference((Vector(b) - Vector(a)).normalized())


class Character:
    def __init__(self, spec, offset=(0.0, 0.0)):
        self.spec = spec
        self.a = spec["appearance"]
        self.kit = spec["kit"]
        self.body = self.a["body"]
        self.female = self.body == "female"
        self.b = self.a["build"]
        self.f = self.a["face"]
        # Which way swept hair leans: a stable function of the face, so a player never re-parts.
        self.rng_side = 1 if (self.f["browAngle"] + self.f["eyeTilt"]) >= 0 else -1
        self.offset = Vector((offset[0], offset[1], 0))
        self.skin_hex = SKIN[self.a["skin"]]
        self.hair_hex = HAIR[self.a["hair"]["color"]]
        base = "dark-brown" if self.a["hair"]["color"] in DYED else self.a["hair"]["color"]
        self.brow_hex = M.darken(HAIR[base], 0.55) if base != "black" else HAIR[base]
        self.joints = {}
        self.anchors = {}

    # -- skeleton -----------------------------------------------------------------------------------
    def dims(self):
        b, fem = self.b, self.female
        hip = 0.69 * (1 + 0.05 * b["legLength"] + 0.045 * b["height"])
        torso = 0.375 * (1 + 0.04 * b["height"])
        self.d = d = {
            "hip": hip,
            "waist": hip + 0.09,
            "chest": hip + 0.25,
            "shoulder": hip + torso - 0.045,
            "neck": hip + torso,
            "chin": hip + torso + 0.012,
            "knee": hip * 0.58,
            "ankle": 0.085,
            "sx": (0.175 if fem else 0.205) * (1 + 0.07 * b["shoulders"] + 0.03 * b["mass"]),
            "hx": 0.088 if fem else 0.085,
            "m": 1 + 0.12 * b["mass"],
        }
        d["elbow"] = d["shoulder"] - 0.205 * (1 + 0.03 * b["height"])
        d["wrist"] = d["elbow"] - 0.172 * (1 + 0.03 * b["height"])
        return d

    def joint(self, name, parent, local):
        e = bpy.data.objects.new(name, None)
        e.empty_display_size = 0.04
        bpy.context.scene.collection.objects.link(e)
        e.rotation_mode = "XYZ"
        e.location = Vector(local)
        if parent is not None:
            e.parent = self.joints[parent]
        self.joints[name] = e
        return e

    def skeleton(self):
        d, o = self.dims(), self.offset
        J = self.joint
        J("root", None, o)
        J("pelvis", "root", (0, 0, d["hip"]))
        J("spine", "pelvis", (0, 0, d["waist"] - d["hip"]))
        J("chest", "spine", (0, 0, d["chest"] - d["waist"]))
        J("neck", "chest", (0, 0, d["neck"] - d["chest"]))
        J("head", "neck", (0, 0, d["chin"] - d["neck"]))
        for s, sg in (("L", 1), ("R", -1)):
            J(f"shoulder.{s}", "chest", (sg * d["sx"], 0, d["shoulder"] - d["chest"]))
            J(f"elbow.{s}", f"shoulder.{s}", (0, 0, d["elbow"] - d["shoulder"]))
            J(f"wrist.{s}", f"elbow.{s}", (0, 0, d["wrist"] - d["elbow"]))
            J(f"hip.{s}", "pelvis", (sg * d["hx"], 0, 0))
            J(f"knee.{s}", f"hip.{s}", (0, 0, d["knee"] - d["hip"]))
            J(f"ankle.{s}", f"knee.{s}", (0, 0, d["ankle"] - d["knee"]))
        for n, r in A_POSE.items():
            self.joints[n].rotation_euler = r
        bpy.context.view_layer.update()
        self.world = {n: j.matrix_world.translation.copy() for n, j in self.joints.items()}
        self.rest = {n: j.matrix_world.copy() for n, j in self.joints.items()}

    def J(self, n):
        return self.joints[n]

    def W(self, n, dx=0.0, dy=0.0, dz=0.0):
        return self.world[n] + Vector((dx, dy, dz))

    # -- skinning weights ---------------------------------------------------------------------------
    def bones(self):
        w = self.world
        bones = {
            "pelvis": (w["pelvis"], w["spine"]),
            "spine": (w["spine"], w["chest"]),
            "chest": (w["chest"], w["neck"]),
            "neck": (w["neck"], w["head"]),
            "head": (w["head"], w["head"] + Vector((0, 0, 0.3))),
        }
        for s in ("L", "R"):
            bones[f"shoulder.{s}"] = (w[f"shoulder.{s}"], w[f"elbow.{s}"])
            bones[f"elbow.{s}"] = (w[f"elbow.{s}"], w[f"wrist.{s}"])
            bones[f"wrist.{s}"] = (w[f"wrist.{s}"], w[f"wrist.{s}"] + (w[f"wrist.{s}"] - w[f"elbow.{s}"]).normalized() * 0.08)
            bones[f"hip.{s}"] = (w[f"hip.{s}"], w[f"knee.{s}"])
            bones[f"knee.{s}"] = (w[f"knee.{s}"], w[f"ankle.{s}"])
            bones[f"ankle.{s}"] = (w[f"ankle.{s}"], w[f"ankle.{s}"] + Vector((0, -0.1, 0)))
        return bones

    def weights_upper(self, p):
        """Weights for the shirt: legs never pull on it (its hem hangs below the hips)."""
        return self.weights(p, legs=False)

    def weights(self, p, legs=True):
        """Region-based weights: planes at the shoulders and hips split limbs from the torso; joints
        within a limb or along the spine blend over a few centimetres."""
        w = self.world
        z = p.z
        torso = {"pelvis": 1.0}
        for lo, hi, zc in (
            ("pelvis", "spine", w["spine"].z),
            ("spine", "chest", w["chest"].z),
            ("chest", "neck", w["neck"].z + 0.01),
            ("neck", "head", w["head"].z + 0.02),
        ):
            t = smooth(zc - 0.035, zc + 0.035, z)
            moved = torso.get(lo, 0.0) * t
            torso[lo] = torso.get(lo, 0.0) - moved
            torso[hi] = torso.get(hi, 0.0) + moved
        out = dict(torso)
        for s, sg in (("L", 1), ("R", -1)):
            sh, el, wr = w[f"shoulder.{s}"], w[f"elbow.{s}"], w[f"wrist.{s}"]
            up = (el - sh).normalized()
            n = (up * 0.55 + Vector((sg, 0, 0)) * 0.45).normalized()
            arm = smooth(-0.03, 0.03, (p - (sh - Vector((sg * 0.035, 0, 0)))).dot(n))
            # Only the outer side of the body, above the hips, can belong to an arm.
            arm *= smooth(self.d["sx"] - 0.06, self.d["sx"] - 0.01, sg * (p.x - self.offset.x))
            # Below the hips an arm can only claim points well outside the torso (the A-pose hands).
            lateral = sg * (p.x - self.offset.x)
            arm *= max(smooth(w["pelvis"].z - 0.02, w["pelvis"].z + 0.04, z), smooth(self.d["sx"] + 0.0, self.d["sx"] + 0.04, lateral))
            hp, kn, an = w[f"hip.{s}"], w[f"knee.{s}"], w[f"ankle.{s}"]
            side = smooth(-0.02, 0.02, sg * (p.x - w["pelvis"].x))
            leg = smooth(-0.03, 0.03, (hp.z - 0.03) - z) * side if legs else 0.0
            # Below the armpit, closeness decides: a point nearer the arm's bones than the trunk's
            # or the legs' is arm, whatever the planes said (no forearm skin left on a thigh).
            if z < w["chest"].z - 0.04:
                da = min(seg_dist(p, sh, el)[0], seg_dist(p, el, wr + (wr - el).normalized() * 0.04)[0])
                trunk = Vector(((p.x - self.offset.x) * 0.6, p.y - self.offset.y, 0)).length
                dl = min(seg_dist(p, hp, kn)[0], seg_dist(p, kn, an)[0])
                near = smooth(-0.015, 0.015, min(trunk + 0.02, dl) - da) * (1 - smooth(0.07, 0.1, da))
                arm = max(arm * (1 - smooth(-0.015, 0.015, da - min(trunk + 0.02, dl))), near)
            arm *= 1 - leg * (1 - arm)
            leg *= 1 - arm
            if arm > 0:
                fore = smooth(-0.03, 0.03, (p - el).dot(up))
                hand = smooth(-0.005, 0.03, (p - wr).dot((wr - el).normalized()))
                for k in list(out):
                    out[k] *= 1 - arm
                out[f"shoulder.{s}"] = out.get(f"shoulder.{s}", 0) + arm * (1 - fore)
                out[f"elbow.{s}"] = out.get(f"elbow.{s}", 0) + arm * fore * (1 - hand)
                out[f"wrist.{s}"] = out.get(f"wrist.{s}", 0) + arm * fore * hand
            if leg > 0:
                lower = smooth(-0.04, 0.04, (kn.z) - z + 0.0) if False else smooth(-0.04, 0.04, kn.z - z)
                foot = smooth(-0.01, 0.03, an.z - z)
                for k in list(out):
                    out[k] *= 1 - leg
                out[f"hip.{s}"] = out.get(f"hip.{s}", 0) + leg * (1 - lower)
                out[f"knee.{s}"] = out.get(f"knee.{s}", 0) + leg * lower * (1 - foot)
                out[f"ankle.{s}"] = out.get(f"ankle.{s}", 0) + leg * lower * foot
        tot = sum(out.values())
        return [(k, v / tot) for k, v in out.items() if v / tot > 0.01]

    # -- build --------------------------------------------------------------------------------------
    def build(self):
        self.skeleton()
        k = self.kit
        self.m_skin = M.skin(self.skin_hex)
        self.m_shirt = M.patterned("shirt", M.tame(k["shirt"]), M.tame(k["trim"]), k["pattern"])
        self.m_trim = M.flat("trim", M.tame(k["trim"]), rough=0.55, sheen=0.1)
        self.m_shorts = M.flat("shorts", M.tame(k["shorts"]), rough=0.55, sheen=0.12)
        self.m_socks = M.flat("socks", k["socks"], rough=0.7, sheen=0.1)
        self.m_boot = M.flat("boot", "#2A2A3E", rough=0.4, spec=0.5)
        self.m_sole = M.flat("sole", "#E9E7EF", rough=0.6)
        self.m_hair = M.flat("hair", self.hair_hex, rough=0.72, spec=0.22)
        self.skin = Skin(self.joints, self.bones(), self.rest)
        self.body_mesh()
        self.shirt_mesh()
        self.shorts_mesh()
        self.hands()
        self.boots()
        self.head()
        self.face()
        hair.build(self)
        hair.facial_hair(self)
        hair.accessory(self)
        hair.mark(self)
        self.number()
        return self

    def finish(self):
        """After the pose is set: deform the skinned meshes."""
        self.skin.deform()

    # -- authored low-poly body ----------------------------------------------------------------------
    # Every part is a loft of a few designed rings (lowpoly.loft): the torso is skinned to the spine,
    # limbs ride their joint rigidly, so posing can never tear a mesh.
    def torso_weights(self, p):
        w = self.world
        out = {"pelvis": 1.0}
        for lo, hi, zc in (("pelvis", "spine", w["spine"].z), ("spine", "chest", w["chest"].z), ("chest", "neck", w["neck"].z + 0.01)):
            t = smooth(zc - 0.04, zc + 0.04, p.z)
            mv = out.get(lo, 0.0) * t
            out[lo] = out.get(lo, 0.0) - mv
            out[hi] = out.get(hi, 0.0) + mv
        return [(k, v) for k, v in out.items() if v > 0.01]

    def torso_rings(self, grow=0.0, lo=None, hi=None):
        """The trunk's designed cross-sections, bottom to top: (z, half-width, half-depth, chest push)."""
        d, w, m, fem = self.d, self.world, self.d["m"], self.female
        hz = w["pelvis"].z
        rows = [
            ("crotch", hz - 0.075, 0.088 if fem else 0.082, 0.072, 0.0),
            ("hip", hz - 0.005, (0.14 if fem else 0.124) * m, 0.094, 0.0),
            ("waist", d["waist"] + 0.025, (0.128 if fem else 0.13) * m, 0.094, 0.0),
            ("ribs", d["chest"] - 0.07, (0.158 if fem else 0.182) * m, 0.108, 0.008),
            ("chest", d["chest"] + 0.03, (0.182 if fem else 0.222) * m, 0.12, 0.02 if fem else 0.018),
            # Deltoid: the shoulder ring rides up over the arm root, so the sleeve cap continues it.
            ("shoulder", d["shoulder"] + 0.04, (d["sx"] + 0.01), 0.098, 0.0),
            ("trap", d["shoulder"] + 0.075, (0.13 if fem else 0.15) * m, 0.084, 0.0),
            ("neck", w["neck"].z + 0.01, (0.078 if fem else 0.09) * m, 0.068, 0.0),
        ]
        names = [r[0] for r in rows]
        a = names.index(lo) if lo else 0
        b = names.index(hi) + 1 if hi else len(rows)
        ex, ey = Vector((1, 0, 0)), Vector((0, 1, 0))
        rings = []
        for _n, z, hw, hd, push in rows[a:b]:
            # The chest push is on the front (ey is +Y = back, so push the -Y half: flip below).
            rings.append((Vector((self.offset.x, self.offset.y + 0.008, z)), ex, -ey, hw + grow, hd + grow, push))
        return rings

    def part(self, name, vf, mat, parent=None, skin=None):
        ob = geo.mesh_object(name, vf[0], vf[1], mat)
        import bmesh as _bm

        bm = _bm.new()
        bm.from_mesh(ob.data)
        _bm.ops.recalc_face_normals(bm, faces=bm.faces)
        bm.to_mesh(ob.data)
        bm.free()
        if skin is not None:
            self.skin.bind(ob, skin)
        elif parent is not None:
            geo.attach(ob, self.J(parent))
        return ob

    def body_mesh(self):
        d, w, m, fem = self.d, self.world, self.d["m"], self.female
        # Trunk (hidden by the kit except at the neck): 12-sided, softly squared.
        self.bodyobj = self.part("body", lowpoly.loft(self.torso_rings(), 12, power=2.6), self.m_skin, skin=self.torso_weights)
        nk, hd = w["neck"], w["head"]
        self.part("neck", lowpoly.limb(nk + Vector((0, 0.006, -0.05)), hd + Vector((0, 0.012, 0.06)), [(0, (0.088 if fem else 0.104) * m, 0.08, 0), (0.55, (0.078 if fem else 0.094) * m, 0.076, 0), (1, 0.074 * m, 0.068, 0)], seg=8, hint=Vector((0, -1, 0)), caps=(False, False)), self.m_skin, parent="neck")
        for s, sg in (("L", 1), ("R", -1)):
            sh, el, wr = w[f"shoulder.{s}"], w[f"elbow.{s}"], w[f"wrist.{s}"]
            k = 1.08 if fem else 1.22
            # Upper arm: deltoid cap, biceps, elbow.
            self.part(f"arm.{s}", lowpoly.limb(sh, el, [(0.06, 0.066 * k * m, 0.064 * k * m, 0), (0.1, 0.074 * k * m, 0.07 * k * m, 0), (0.42, 0.06 * k * m, 0.062 * k * m, 0.006), (0.8, 0.052 * k * m, 0.05 * k * m, 0), (1.06, 0.044 * k * m, 0.044 * k * m, 0)], seg=8, hint=Vector((0, -1, 0))), self.m_skin, parent=f"shoulder.{s}")
            # Forearm: thick under the elbow, tapering to the wrist.
            self.part(f"forearm.{s}", lowpoly.limb(el, wr, [(-0.06, 0.046 * k * m, 0.046 * k * m, 0), (0.28, 0.058 * k * m, 0.052 * k * m, 0), (1.0, 0.04 * k * m, 0.034 * k * m, 0), (1.08, 0.036 * k * m, 0.03 * k * m, 0)], seg=8, hint=Vector((0, -1, 0))), self.m_skin, parent=f"elbow.{s}")
            hp, kn, an = w[f"hip.{s}"], w[f"knee.{s}"], w[f"ankle.{s}"]
            # Thigh: a strong quad mass high up, narrowing to the knee.
            self.part(f"thigh.{s}", lowpoly.limb(hp, kn, [(0.06, 0.06 * m, 0.064 * m, 0), (0.25, 0.106 * m, 0.1 * m, 0.012), (0.7, 0.088 * m, 0.084 * m, 0.008), (0.94, 0.072 * m, 0.07 * m, 0.008), (1.05, 0.066 * m, 0.064 * m, 0)], seg=8), self.m_skin, parent=f"hip.{s}")
            # Shin: knee, a calf swell at the back (the "front" push is on -hint = back), ankle.
            # Shin: bare knee on top, the sock below it, a turned-over cuff band, and a calf swell at the back.
            self.part(f"knee-skin.{s}", lowpoly.limb(kn, an, [(-0.05, 0.064 * m, 0.062 * m, 0), (0.1, 0.062 * m, 0.06 * m, 0)], seg=8, hint=Vector((0, 1, 0))), self.m_skin, parent=f"knee.{s}")
            self.part(f"shin.{s}", lowpoly.limb(kn, an, [(0.08, 0.064 * m, 0.062 * m, 0), (0.3, 0.066 * m, 0.064 * m, 0.0), (0.85, 0.044 * m, 0.044 * m, 0), (1.05, 0.042 * m, 0.042 * m, 0)], seg=8, hint=Vector((0, 1, 0))), self.m_socks, parent=f"knee.{s}")
            self.part(f"sock-cuff.{s}", lowpoly.limb(kn, an, [(0.08, 0.07 * m, 0.068 * m, 0), (0.17, 0.069 * m, 0.067 * m, 0)], seg=8, hint=Vector((0, 1, 0))), self.m_trim, parent=f"knee.{s}")
            calf = lowpoly.limb(kn.lerp(an, 0.17), kn.lerp(an, 0.66), [(0, 0.062 * m, 0.05 * m, 0), (0.3, 0.078 * m, 0.07 * m, 0.018), (1, 0.046 * m, 0.036 * m, 0)], seg=8, hint=Vector((0, 1, 0)))
            self.part(f"calf.{s}", calf, self.m_socks, parent=f"knee.{s}")

    def shirt_mesh(self):
        w, m, fem = self.world, self.d["m"], self.female
        rings = self.torso_rings(grow=0.014, lo="hip", hi="neck")
        # The hem hangs a little below the hip line and flares slightly.
        c, ex, ey, a, b, fr = rings[0]
        rings[0] = (c + Vector((0, 0, -0.05)), ex, ey, a + 0.008, b + 0.006, fr)
        ob = self.part("shirt", lowpoly.loft(rings, 12, cap_start=False, cap_end=False, power=2.6), self.m_shirt)
        self.shirtobj = self.shirt = ob
        band = 0.024
        for off in (0.0, band):
            for pl_co, pl_no in self.collar_planes(off):
                slice_(ob, pl_co, pl_no)
        delete_faces(ob, lambda c, n: self.collar_dist(c) > 0)
        hem = rings[0][0].z
        slice_(ob, Vector((0, 0, hem + 0.022)), Vector((0, 0, 1)))
        solidify(ob, 0.006)
        ob.data.materials.append(self.m_trim)

        def choose(c, n):
            if -band < self.collar_dist(c) <= 0:
                return 1
            if c.z < hem + 0.022:
                return 1
            return 0

        paint(ob, [self.m_shirt, self.m_trim], choose)
        self.skin.bind(ob, self.torso_weights)
        # Sleeves: set-in, ending above the elbow, with a trim cuff.
        for s, sg in (("L", 1), ("R", -1)):
            sh, el = w[f"shoulder.{s}"], w[f"elbow.{s}"]
            k = (1.08 if fem else 1.22) * m
            g = 0.008
            prof = [(-0.04, 0.05 * k + g, 0.05 * k + g, 0), (0.04, 0.066 * k + g, 0.064 * k + g, 0), (0.14, 0.072 * k + g, 0.069 * k + g, 0), (0.4, 0.062 * k + g, 0.063 * k + g, 0.006), (0.48, 0.06 * k + g, 0.061 * k + g, 0)]
            sl = self.part(f"sleeve.{s}", lowpoly.limb(sh, el, prof, seg=8, caps=(True, False)), self.m_shirt, parent=f"shoulder.{s}")
            solidify(sl, 0.005)
            cuff = [(0.44, 0.061 * k + g + 0.002, 0.062 * k + g + 0.002, 0.006), (0.48, 0.06 * k + g + 0.002, 0.061 * k + g + 0.002, 0)]
            cf = self.part(f"cuff.{s}", lowpoly.limb(sh, el, cuff, seg=8, caps=(False, False)), self.m_trim, parent=f"shoulder.{s}")
            solidify(cf, 0.006)

    def collar_line(self, x, y):
        """Collar height at (x, y): a level line behind and at the sides, a V in front."""
        nk = self.world["neck"]
        top = nk.z - 0.012
        if y > nk.y - 0.02:
            return top
        return min(top, nk.z - 0.075 + 0.85 * abs(x - nk.x))

    def collar_planes(self, off):
        nk = self.world["neck"]
        bottom = Vector((nk.x, nk.y - 0.1, nk.z - 0.075 - off))
        return [
            (bottom, Vector((-0.85, 0, 1))),
            (bottom, Vector((0.85, 0, 1))),
            (Vector((0, 0, nk.z - 0.012 - off)), Vector((0, 0, 1))),
        ]

    def collar_dist(self, c):
        """Height of c above the collar line (positive = opening), near the neck only."""
        nk = self.world["neck"]
        if math.hypot(c.x - nk.x, c.y - nk.y) > 0.15 or c.z < nk.z - 0.14:
            return -1.0
        return c.z - self.collar_line(c.x, c.y)

    def shorts_mesh(self):
        w, m = self.world, self.d["m"]
        rings = self.torso_rings(grow=0.006, lo="crotch", hi="hip")
        # Waistband: a short rise above the hip, tucked under the shirt hem.
        c, ex, ey, a, b, fr = rings[-1]
        rings.append((c + Vector((0, 0, 0.05)), ex, ey, a - 0.012, b - 0.008, fr))
        ob = self.part("shorts", lowpoly.loft(rings, 12, cap_start=False, cap_end=False, power=2.6), self.m_shorts, skin=self.torso_weights)
        self.shortsobj = ob
        for s, sg in (("L", 1), ("R", -1)):
            hp, kn = w[f"hip.{s}"], w[f"knee.{s}"]
            # Leg openings start under the shirt hem, so the untucked shirt hangs over the shorts cleanly.
            prof = [(0.02, 0.072 * m, 0.074 * m, 0), (0.16, 0.104 * m, 0.098 * m, 0), (0.3, 0.116 * m, 0.108 * m, 0.012), (0.62, 0.11 * m, 0.102 * m, 0), (0.7, 0.118 * m, 0.108 * m, 0)]
            leg = self.part(f"shorts-leg.{s}", lowpoly.limb(hp, kn, prof, seg=8, caps=(False, False)), self.m_shorts, parent=f"hip.{s}")
            solidify(leg, 0.005)
            leg.data.materials.append(self.m_trim)
            for poly in leg.data.polygons:
                c = leg.matrix_world @ poly.center
                n = (leg.matrix_world.to_3x3() @ poly.normal).normalized()
                t = (hp.z - c.z) / (hp.z - kn.z)
                if t > 0.64 or (sg * n.x > 0.82 and t < 0.64):
                    poly.material_index = 1  # hem band and the side stripe

    def hands(self):
        m = self.d["m"]
        hs = (1.15 if self.female else 1.3) * m
        for s, sg in (("L", 1), ("R", -1)):
            el, wr = self.world[f"elbow.{s}"], self.world[f"wrist.{s}"]
            a = (wr - el).normalized()
            ex, ey = lowpoly.frame(a, Vector((0, -1, 0)))
            c = wr + a * 0.05 * hs
            # Fist: a palm block, the knuckle row as one bevelled block, and a thumb wedge in front.
            palm = lowpoly.rounded_box(c, ex, ey, a, (0.036 * hs, 0.042 * hs, 0.042 * hs), p=4.0)
            knuck = lowpoly.rounded_box(c + a * 0.03 * hs + ey * 0.012 * hs, ex, ey, a, (0.04 * hs, 0.03 * hs, 0.022 * hs), p=5.0)
            thumb = lowpoly.rounded_box(c + ey * 0.036 * hs - ex * sg * 0.012 * hs + a * 0.0, ex, ey, a, (0.026 * hs, 0.012 * hs, 0.014 * hs), p=4.0)
            for nm, vf in (("hand", palm), ("knuckles", knuck), ("thumb", thumb)):
                self.part(f"{nm}.{s}", vf, self.m_skin, parent=f"wrist.{s}")
            self.anchors[f"wrist.{s}"] = wr
            self.anchors[f"forearm.{s}"] = (el, wr, 0.05 * m)

    def boots(self):
        for s, sg in (("L", 1), ("R", -1)):
            an = self.world[f"ankle.{s}"]
            ex, ey = Vector((1, 0, 0)), Vector((0, 0, 1))
            # Upper: lofted heel to toe (-Y) on a flat floor, with a collar up to the ankle.
            floor = -0.066
            rows = [(0.072, 0.046, 0.06), (0.046, 0.056, 0.082), (-0.04, 0.06, 0.06), (-0.16, 0.06, 0.046), (-0.255, 0.052, 0.034), (-0.3, 0.032, 0.022)]
            rings = [(an + Vector((0, y, floor + b)), ex, ey, a, b, 0) for y, a, b in rows]
            self.part(f"boot.{s}", lowpoly.loft(rings, 8, power=3.2), self.m_boot, parent=f"ankle.{s}")
            # Sole plate: a thin light slab under the whole boot, toe to heel.
            mid = an + Vector((0, -0.112, -0.072))
            sole = lowpoly.rounded_box(mid, ex, Vector((0, -1, 0)), Vector((0, 0, 1)), (0.062, 0.2, 0.008), p=3.0, n=(2, 4, 1))
            self.part(f"sole.{s}", sole, self.m_sole, parent=f"ankle.{s}")
            # Three slanted stripes on the outer side.
            for k in range(3):
                y = an.y - 0.03 - 0.034 * k
                c = an + Vector((sg * 0.06, y - an.y, -0.035))
                R = Euler((0.5, 0, 0)).to_matrix()
                v, f_ = lowpoly.rounded_box(c, Vector((1, 0, 0)), R @ Vector((0, -1, 0)), R @ Vector((0, 0, 1)), (0.004, 0.007, 0.028), p=6.0, n=(1, 1, 1))
                self.part(f"stripe{k}.{s}", (v, f_), self.m_sole, parent=f"ankle.{s}")

    # -- head -----------------------------------------------------------------------------------------
    def head_radii(self):
        """The cranium's semi-axes (hair caps are built around it)."""
        return (0.162, 0.164, 0.164) if self.female else (0.176, 0.173, 0.169)

    def head_center(self):
        return self.W("head", dy=0.012, dz=0.19)

    def fz(self, dz):
        return self.W("head").z + 0.165 + dz * (1 + 0.09 * self.f["faceLength"])

    def head(self):
        """The head, authored as designed planes (see lowpoly.head_mesh), with a wedge nose and ears."""
        f, fem = self.f, self.female
        fl = 1 + 0.09 * f["faceLength"]
        rx, ry, rz = self.head_radii()
        hcen = self.head_center()
        bottom = hcen.z - (self.W("head").z - 0.0)  # the chin sits at the head joint
        self.head_bottom = (bottom - 0.012) * fl
        v, faces = lowpoly.head_mesh(hcen, rx, ry, rz, self.head_bottom, fem, f)
        self.headobj = ob = geo.mesh_object("head", v, faces, self.m_skin)
        bpy.context.view_layer.update()
        # Nose: a wedge standing on the face plane.
        nw = 1 + 0.25 * f["noseWidth"]
        nl = 1 + 0.2 * f["noseLength"]
        nb = 1 + 0.3 * f["noseBridge"]
        hc = self.W("head", dz=0.165)
        top_p, _ = self.surface(hcen.x, hc.z + 0.012 * fl)
        base_z = hc.z - 0.05 * fl * nl
        base_p, _ = self.surface(hcen.x, base_z)
        tip = Vector((hcen.x, base_p.y - (0.03 + 0.008 * nb), base_z + 0.012))
        nv, nf = lowpoly.nose_mesh(top_p + Vector((0, 0.004, 0)), tip, base_p.y + 0.004, (0.022 if fem else 0.026) * nw, base_z)
        nose = geo.mesh_object("nose", nv, nf, self.m_skin)
        # Ears: flat plates at the sides, at eye-to-nose height.
        er = 1 + 0.2 * f["earSize"]
        for s_, sg in (("L", 1), ("R", -1)):
            side = self.side_surface(sg, hcen.y + 0.012, hc.z - 0.01)
            ev, ef = lowpoly.ear_mesh(side + Vector((sg * -0.004, 0, 0)), sg, 0.038 * er, 0.024 * er)
            geo.mesh_object(f"ear.{s_}", ev, ef, self.m_skin, self.J("head"))
        geo.attach(ob, self.J("head"))
        geo.attach(nose, self.J("head"))
        bpy.context.view_layer.update()

    def surface(self, x, z, ob=None):
        """World point and outward normal on the front of `ob` (default: the head) at world (x, z)."""
        ob = ob or self.headobj
        dg = bpy.context.evaluated_depsgraph_get()
        ev = ob.evaluated_get(dg)
        inv = ob.matrix_world.inverted()
        o = inv @ Vector((x, self.offset.y - 2.0, z))
        dvec = (inv.to_3x3() @ Vector((0, 1, 0))).normalized()
        hit, loc, nor, _ = ev.ray_cast(o, dvec)
        if not hit:
            return Vector((x, self.offset.y - 0.12, z)), Vector((0, -1, 0))
        n = (ob.matrix_world.to_3x3() @ nor).normalized()
        return ob.matrix_world @ loc, (n if n.y < 0 else -n)

    def side_surface(self, sign, y, z):
        ob = self.headobj
        dg = bpy.context.evaluated_depsgraph_get()
        ev = ob.evaluated_get(dg)
        inv = ob.matrix_world.inverted()
        o = inv @ Vector((self.offset.x + sign * 2.0, y, z))
        dvec = (inv.to_3x3() @ Vector((-sign, 0, 0))).normalized()
        hit, loc, _, _ = ev.ray_cast(o, dvec)
        return ob.matrix_world @ loc if hit else Vector((self.offset.x + sign * 0.14, y, z))

    def face(self):
        f, fem, J = self.f, self.female, self.J("head")
        cx = self.offset.x
        m_white = M.flat("eye", "#F7F5F2", rough=0.35)
        m_iris = M.glossy("iris", "#17151F")
        m_brow = M.flat("brow", self.brow_hex, rough=0.6)
        m_lid = M.flat("lid", M.darken(self.skin_hex, 0.45), rough=0.6)
        m_lip = M.flat("lip", M.mix_hex(M.darken(self.skin_hex, 0.5), "#5A2424", 0.25), rough=0.5)
        es = 1.6 * (1 + 0.12 * f["eyeSize"])
        ex = 0.044 + 0.006 * f["eyeSpacing"]
        ez = self.fz(0.004)
        self.anchors["eye_z"] = ez
        for s, sg in (("L", 1), ("R", -1)):
            p, n = self.surface(cx + sg * ex, ez)
            tilt = -sg * (0.08 * f["eyeTilt"] + (0.1 if fem else 0.04))
            rot = Euler((0, tilt, 0))
            # A narrow almond: the heavy upper lid sits on the iris (a determined look, not a stare).
            geo.blob(f"eye.{s}", p + n * 0.002, (0.019 * es, 0.007, 0.0085 * es), m_white, J, seg=10, rings=6, rot=rot)
            geo.blob(f"iris.{s}", p + n * 0.0055 + Vector((sg * -0.002, 0, -0.001)), (0.013 * es, 0.0065, 0.0105 * es), m_iris, J, seg=10, rings=6)
            geo.blob(f"glint.{s}", p + n * 0.011 + Vector((sg * 0.003 - 0.002, 0, 0.002 * es)), (0.0028, 0.002, 0.0028), m_white, J, seg=6, rings=4)
            lid_rot = Euler((0, -sg * 0.2, 0))
            geo.box(f"lid.{s}", p + n * 0.007 + Vector((0, 0, 0.0092 * es)), (0.044 * es, 0.008, 0.008 if fem else 0.0095), m_iris, J, rot=lid_rot)
            if False:
                geo.box(f"lash.{s}", p + n * 0.006 + Vector((sg * 0.025 * es, 0, 0.0075 * es)), (0.012, 0.006, 0.004), m_iris, J, rot=Euler((0, sg * -0.5, 0)))
            bz = ez + 0.019 + 0.007 * f["browHeight"]
            bp, bn = self.surface(cx + sg * (ex + 0.003), bz)
            ang = -sg * (0.38 + 0.1 * f["browAngle"])
            split = self.a["mark"] == "brow-slit" and s == "L"
            self.brow(f"brow.{s}", bp + bn * 0.004, sg, ang, 0.06 if fem else 0.07, 0.032 if fem else 0.05, m_brow, J, split)
        mz = self.fz(-0.096)
        mp, mn = self.surface(cx, mz)
        mw = (0.06 if fem else 0.068) * (1 + 0.2 * f["mouthWidth"])
        geo.box("mouth", mp + mn * 0.002, (mw, 0.006, 0.0045), m_lip, J)

        self.anchors["mouth"] = mp
        self.anchors["nose"] = self.surface(cx, self.fz(-0.045))[0]
        er = 1 + 0.2 * f["earSize"]
        for s, sg in (("L", 1), ("R", -1)):
            p = self.side_surface(sg, self.head_center().y, self.fz(-0.012))
            self.anchors[f"ear.{s}"] = p + Vector((sg * 0.006, -0.005, -0.035 * er))

    def brow(self, name, c, sg, ang, length, thick, mat, parent, split=False):
        """A wedge: thick at the inner end, tapering outward, wrapping back along the brow ridge."""
        R = Euler((0, ang, 0)).to_matrix()
        a = R @ Vector((sg, 0, 0))
        up = R @ Vector((0, 0, 1))
        depth = Vector((0, 0.014, 0))
        pts = [c - a * length * 0.5, c + Vector((0, -0.003, 0)), c + a * length * 0.5 + Vector((0, 0.012, 0))]
        hs = [thick, thick * 0.85, thick * 0.45]
        segs = [(0, 1), (1, 2)]
        if split:  # a shaved slit: two pieces with a gap in the middle
            pts = [pts[0], pts[0].lerp(pts[1], 0.8), pts[1].lerp(pts[2], 0.25), pts[2]]
            hs = [hs[0], hs[0] * 0.9, hs[1], hs[2]]
            segs = [(0, 1), (2, 3)]
        for k, (i, j) in enumerate(segs):
            verts = []
            for p, h in ((pts[i], hs[i]), (pts[j], hs[j])):
                verts += [p + up * h * 0.5, p - up * h * 0.5, p - up * h * 0.5 + depth, p + up * h * 0.5 + depth]
            faces = [(q, (q + 1) % 4, 4 + (q + 1) % 4, 4 + q) for q in range(4)] + [(0, 3, 2, 1), (4, 5, 6, 7)]
            geo.mesh_object(f"{name}{k}", verts, faces, mat, parent)

    # -- number ---------------------------------------------------------------------------------------
    def number(self):
        n = str(self.spec["shirtNumber"])
        patterned = self.kit["pattern"] != "plain"
        ink = ink_on(self.kit["shirt"], self.kit["trim"] if patterned else None)
        m = M.flat("number", ink, rough=0.5)
        font = bpy.data.fonts.load(FONT, check_existing=True)
        cx = self.offset.x
        z = self.d["chest"] - 0.01
        for side, (x, size, flip) in {"front": (cx + 0.035, 0.2 * self.d["m"], False), "back": (cx, 0.22, True)}.items():
            cu = bpy.data.curves.new(f"number-{side}", "FONT")
            cu.body = n
            cu.font = font
            cu.size = size
            cu.align_x = "CENTER"
            cu.align_y = "CENTER"
            cu.extrude = 0.0
            cu.resolution_u = 6
            ob = bpy.data.objects.new(f"number-{side}", cu)
            bpy.context.scene.collection.objects.link(ob)
            ob.data.materials.append(m)
            if flip:
                ob.location = Vector((x, self.offset.y + 0.16, z))
                ob.rotation_euler = Euler((math.pi / 2, 0, math.pi))
            else:
                ob.location = Vector((x, self.offset.y - 0.17, z))
                ob.rotation_euler = Euler((math.pi / 2, 0, 0))
            sw = ob.modifiers.new("onto-shirt", "SHRINKWRAP")
            sw.target = self.shirtobj
            sw.wrap_method = "NEAREST_SURFACEPOINT"
            sw.wrap_mode = "OUTSIDE_SURFACE"
            sw.offset = 0.002
            geo.attach(ob, self.J("chest"))
