"""Characters built from an authored modular kit (base/<body>-kit.blend plus base/kit/<body>-presets.json).

The kit is one rigged body with face, feature and expression shape keys, and separate hairstyle and
facial-hair meshes, each skinned to the head bone with matching shape keys. The kit drives its own
colours and module visibility with Blender drivers from custom properties; those suit one player in
the kit's own file, so here they are cleared and every player gets its own material copies.

The appearance contract predates the kit, so its values are mapped onto the kit's options below. The
mapping is deterministic: the same appearance always selects the same modules and weights.
"""

import json
import math
import os

import bpy
from . import materials as M
from .base import BASES, HEIGHT, MIXAMO, BaseCharacter, label_faces

# Our joint names -> the kit rig's Mixamo bones (through the FBX names BaseCharacter is written for).
_FBX_TO_MIXAMO = {v: f"mixamorig:{k}" for k, v in MIXAMO.items()}

# Contract hairstyle -> kit hairstyle (0 is bald). The kit has ten styles; the closest stands in for the rest.
HAIR_STYLE = {
    "shaved": 0, "buzz": 2, "crop": 3, "fade": 4, "quiff": 1, "spiky": 1, "curly-top": 5, "afro": 5,
    "twists": 7, "locs": 7, "cornrows": 6, "man-bun": 9, "pixie": 3, "bob": 10, "ponytail": 8,
    "high-ponytail": 8, "bun": 9, "braids": 6, "long-tied": 7,
}
# Contract facial hair -> kit facial-hair index (0 is clean-shaven). A seeded pick spreads the
# contract's broad classes over the kit's nine styles.
FACIAL_HAIR = {
    "none": [0], "stubble": [1], "moustache": [9], "goatee": [3, 2], "short-beard": [6, 4, 5],
    "full-beard": [7, 8],
}
# Contract face key -> kit signed control. Each control drives its _Min target below zero, _Max above.
CONTROLS = {
    "noseWidth": "NoseWidth", "noseLength": "NoseLength", "noseBridge": "NoseProfile", "eyeSize": "EyeSize",
    "eyeSpacing": "EyeSpacing", "eyeTilt": "EyeAperture", "browAngle": "BrowAngle", "lipFullness": "LipFullness",
    "mouthWidth": "MouthWidth", "cheekbones": "Cheekbone", "earSize": "BrowThickness",
}
# The kit's tested range is one control at full weight, or mixes at about half strength.
MIX = float(os.environ.get("PACK_KIT_MIX", "0.6"))
# Pose -> expression and weight. Media poses read as calm and confident unless the pose says otherwise.
EXPRESSION = {"profile-neutral": ("Expr_Focused", 0.7), "arms-crossed": ("Expr_Focused", 0.8)}


def face_shape(face):
    """One of the kit's seven face shapes from the contract's face proportions, with its weight."""
    length, jaw, chin, cheek = (face.get(k, 0.0) for k in ("faceLength", "jawWidth", "chinLength", "cheekbones"))
    options = [
        ("FaceShape_04_Oblong", length),
        ("FaceShape_02_Round", -length),
        ("FaceShape_03_Square", jaw),
        ("FaceShape_06_Heart", -jaw - 0.5 * chin),
        ("FaceShape_07_Triangle", 0.5 * jaw - chin),
        ("FaceShape_05_Diamond", cheek - 0.5 * abs(jaw)),
    ]
    key, score = max(options, key=lambda o: o[1])
    if score < 0.3:
        return None, 0.0  # oval: the kit's neutral
    return key, min(1.0, 0.55 + score)


def _pick(options, seed):
    h = 0
    for ch in seed:
        h = (h * 131 + ord(ch)) & 0xFFFFFFFF
    return options[h % len(options)]


class KitCharacter(BaseCharacter):
    def __init__(self, spec, offset=(0.0, 0.0), body="male"):
        super().__init__(spec, offset, body)
        self.modular = False
        self.kit_path = os.path.join(BASES, f"{body}-kit.blend")
        with open(os.path.join(BASES, "kit", f"{body}-presets.json")) as fh:
            self.presets = json.load(fh)
        self.beard = None

    @staticmethod
    def available(body):
        return os.path.exists(os.path.join(BASES, f"{body}-kit.blend"))

    # -- bone names: BaseCharacter is written against the FBX rig's names ----------------------------
    def _b(self, name):
        return _FBX_TO_MIXAMO.get(name, name)

    def bone_world(self, name, head=True):
        return super().bone_world(self._b(name), head)

    def _attach(self, ob, bone):
        super()._attach(ob, self._b(bone))

    def _skin(self, ob, bone):
        super()._skin(ob, self._b(bone))

    def _rig_bone(self, ours):
        from .base import BONES

        return self._b(BONES[ours])

    # -- build ---------------------------------------------------------------------------------------
    def choices(self):
        a = self.app
        style = HAIR_STYLE[a["hair"]["style"]]
        fh = _pick(FACIAL_HAIR[a.get("facialHair", "none")], self.spec.get("playerId", "") + str(self.spec["shirtNumber"]))
        return style, fh

    def build(self):
        style, fh = self.choices()
        hair_name = next((s["object"] for s in self._styles() if s["id"] == style), None)
        beard_name = next((s["mesh"] for s in self.presets["facialHairStyles"] if s["index"] == fh), None)
        names = ["Male • Humanoid Rig", "Male_Player_Customizable"] + [n for n in (hair_name, beard_name) if n]
        with bpy.data.libraries.load(self.kit_path, link=False) as (src, dst):
            dst.objects = [n for n in src.objects if n in names]
        for o in dst.objects:
            bpy.context.scene.collection.objects.link(o)
        self.arm = next(o for o in dst.objects if o.type == "ARMATURE")
        self.mesh = next(o for o in dst.objects if o.name.startswith("Male_Player_Customizable"))
        self.hair = next((o for o in dst.objects if hair_name and o.name.startswith(hair_name)), None)
        self.beard = next((o for o in dst.objects if beard_name and o.name.startswith(beard_name)), None)
        for o in dst.objects:
            o.animation_data_clear()  # the kit's visibility and colour drivers read one shared property set
            if o.type == "MESH" and o.data.shape_keys:
                o.data.shape_keys.animation_data_clear()
                o.data = o.data.copy()  # each player owns its shape-key values
            o.hide_render = o.hide_viewport = False
            for m in o.data.materials if o.type == "MESH" else []:
                if m and m.node_tree:
                    m.node_tree.animation_data_clear()
        for pb in self.arm.pose.bones:
            pb.matrix_basis.identity()
        bpy.context.view_layer.update()
        zs = [(self.mesh.matrix_world @ v.co).z for v in self.mesh.data.vertices]
        self.s = s = HEIGHT / (max(zs) - min(zs))
        self.arm.scale = (s, s, s)
        self.arm.location = self.offset
        bpy.context.view_layer.update()
        for o in dst.objects:
            o.select_set(True)
        bpy.context.view_layer.objects.active = self.arm
        bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)
        for o in bpy.context.selected_objects:
            o.select_set(False)
        bpy.context.view_layer.update()
        self.facets = float(os.environ.get("PACK_FACET_ANGLE", "10"))
        self._weights()
        self._materials()
        self._shading()
        self._proportions()
        self._number()
        self._joints()
        return self

    def _styles(self):
        return [{"id": int(k), "object": f"Hair_{int(k):02d}_{v.replace(' ', '_')}"} for k, v in self.presets["hairStyles"].items() if int(k)]

    # -- shape keys ------------------------------------------------------------------------------------
    def _weights(self):
        face = self.app.get("face", {})
        w = {}
        key, val = face_shape(face)
        if key:
            w[key] = val
        for ours, theirs in CONTROLS.items():
            v = face.get(ours, 0.0) * MIX
            if abs(v) > 0.05:
                w[f"Feature_{theirs}_{'Max' if v > 0 else 'Min'}"] = min(1.0, abs(v))
        expr = EXPRESSION.get(self.spec.get("pose"))
        if expr and os.environ.get("PACK_EXPRESSION", "1") != "0":
            w[expr[0]] = expr[1]
        self.weights = w
        for ob in (self.mesh, self.hair, self.beard):
            if ob is None or not ob.data.shape_keys:
                continue
            for kb in ob.data.shape_keys.key_blocks[1:]:
                kb.value = w.get(kb.name, 0.0)

    def set_expression(self, name, value):
        for ob in (self.mesh, self.beard):
            if ob is None or not ob.data.shape_keys:
                continue
            for kb in ob.data.shape_keys.key_blocks:
                if kb.name.startswith("Expr_"):
                    kb.value = value if kb.name == name else 0.0

    # -- colour ----------------------------------------------------------------------------------------
    def kit_colours(self):
        from .character import DYED, HAIR, SKIN

        a = self.app
        colour = a["hair"]["color"]
        skin = SKIN[a["skin"]]
        hair = HAIR[colour]
        brow = M.darken(HAIR["dark-brown"], 0.2) if colour in DYED else M.darken(hair, 0.12)
        beard = M.darken(HAIR["dark-brown"], 0.1) if colour in DYED else hair
        return skin, hair, brow, beard

    def _materials(self):
        me = self.mesh.data
        skin, hair, brow, beard = self.kit_colours()
        own = {}

        def mine(m):
            if m.name not in own:
                own[m.name] = m.copy()
            return own[m.name]

        def base_color(m, hexcol):
            m.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = M.linear(hexcol)

        def mix_input(m, idx, hexcol):
            n = next(n for n in m.node_tree.nodes if n.bl_idname == "ShaderNodeMixRGB")
            n.inputs[idx].default_value = M.linear(hexcol)

        for ob in (self.mesh, self.hair, self.beard):
            if ob is None:
                continue
            for i, m in enumerate(ob.data.materials):
                if m is None:
                    continue
                base = m.name.split(".")[0]
                c = mine(m)
                ob.data.materials[i] = c
                if base == "AS_Skin":
                    mix_input(c, 2, skin)
                elif base == "AS_Brows":
                    base_color(c, brow)
                elif base == "AS_Hair":
                    base_color(c, hair)
                elif base == "AS_Clipped":
                    base_color(c, M.mix_hex(hair, skin, 0.35))
                elif base == "AS_Shadow":
                    base_color(c, M.darken(hair, 0.55))
                elif base == "AS_Beard":
                    base_color(c, beard)
                elif base == "AS_Stubble":
                    mix_input(c, 1, skin)
                    mix_input(c, 2, beard)
                elif base.startswith("Hair tie"):
                    base_color(c, self.kit["trim"])
        # Kit regions: the kit material's faces, labelled from the painted texture and height.
        kit_slot = next(i for i, m in enumerate(me.materials) if m.name.startswith("AS_Kit"))
        img = next(n.image for n in me.materials[kit_slot].node_tree.nodes if n.type == "TEX_IMAGE")
        labels, self.paint = label_faces(self.mesh, img)
        k = self.kit
        trim = M.flat("trim", M.tame(k["trim"]), rough=0.7, spec=0.12)
        regions = {
            "shirt": M.patterned("shirt", M.tame(k["shirt"]), M.tame(k["trim"]), k.get("pattern", "plain"), spec=0.1, sheen=0.0, rough=0.75),
            "collar": trim,
            "shorts": M.flat("shorts", M.tame(k["shorts"]), rough=0.7, spec=0.12),
            "shorts-trim": trim if k["trim"].upper() != k["shorts"].upper() else M.flat("stripe", M.tame(k["shirt"]), rough=0.7, spec=0.12),
            "sock": M.flat("socks", M.tame(k["socks"]), rough=0.8, spec=0.1),
            "band": trim,
            "boot": M.flat("boot", k.get("boots", "#1E2233"), rough=0.6, spec=0.22),
            "sole": M.flat("sole", "#D9DDE6", rough=0.7, spec=0.15),
            "wrist": trim,
        }
        if self.app.get("accessory") == "wristbands":
            self._wristbands(labels)
        skin_slot = next(i for i, m in enumerate(me.materials) if m.name.startswith("AS_Skin"))
        slots = {}
        for r, m in regions.items():
            if m.name not in [x.name for x in me.materials]:
                me.materials.append(m)
            slots[r] = [x.name for x in me.materials].index(m.name)
        mw = self.mesh.matrix_world
        for i, poly in enumerate(me.polygons):
            # The painted hem hangs over the waistband in points; the concept's shirt is tucked in.
            if labels[i] == "shirt" and (mw @ poly.center).z / HEIGHT < float(os.environ.get("PACK_KIT_HEM", "0.47")):
                labels[i] = "shorts"
        for poly, r in zip(me.polygons, labels):
            if poly.material_index == kit_slot:
                poly.material_index = slots.get(r, skin_slot if r in ("skin", "head") else slots["shirt"])
            elif poly.material_index == skin_slot and r == "wrist":
                poly.material_index = slots["wrist"]
        self.kit_slots = {slots[r] for r in ("shirt", "collar", "shorts", "shorts-trim", "sock", "band")}
        self.neck_slot = None
        self.labels = labels

    def _shading(self):
        for ob in (self.hair, self.beard):
            if ob is not None:
                self._facet(ob.data, set())
        self._facet(self.mesh.data, self.kit_slots)

    # -- proportions -------------------------------------------------------------------------------
    def _proportions(self):
        """The kit's authored proportions, plus the player's build as bone scales."""
        b = self.app.get("build", {})
        g = lambda k: float(b.get(k, 0.0))  # noqa: E731
        for bone in self.arm.data.bones:
            bone.inherit_scale = "FULL" if bone.name in ("headfront", "mixamorig:HeadTop_End") else "NONE"
        sh, ms = g("shoulders"), g("mass")
        # Heroic proportions over the kit's realistic ones: a big head on a short, thick neck, broad
        # shoulders and solid limbs. Cross-sections scale evenly, so the rig's bone rolls don't matter.
        # Head bone: X across the face, Y up the bone, Z front to back. Wider than tall reads squarer.
        head = tuple(float(x) for x in os.environ.get("PACK_KIT_HEAD", "1.4,1.3,1.34").split(","))
        neck_w, neck_l = (float(x) for x in os.environ.get("PACK_KIT_NECK", "1.2,0.62").split(","))
        arm, shin = 1.16 + 0.06 * ms, 1.12 + 0.04 * ms
        scales = {
            "spine.005": head,
            "spine.004": (neck_w + 0.05 * ms, neck_l, neck_w + 0.05 * ms),
            "spine.003": (1.1 + 0.05 * sh, 1.0, 1.06 + 0.03 * ms),
            "spine.002": (1.06 + 0.04 * sh, 1.0, 1.05 + 0.03 * ms),
            "spine.001": (1.02 + 0.03 * ms, 1.0, 1.02 + 0.03 * ms),
            "shoulder.L": (1.0, 1.3 + 0.1 * max(sh, -0.5), 1.0), "shoulder.R": (1.0, 1.3 + 0.1 * max(sh, -0.5), 1.0),
            "upper_arm.L": (arm, 0.97, arm), "upper_arm.R": (arm, 0.97, arm),
            "forearm.L": (arm - 0.02, 0.92, arm - 0.02), "forearm.R": (arm - 0.02, 0.92, arm - 0.02),
            "hand.L": (1.18, 1.0, 1.18), "hand.R": (1.18, 1.0, 1.18),
            "thigh.L": (1.08 + 0.04 * ms, 1.0, 1.08 + 0.04 * ms), "thigh.R": (1.08 + 0.04 * ms, 1.0, 1.08 + 0.04 * ms),
            "shin.L": (shin, 1.0, shin), "shin.R": (shin, 1.0, shin),
        }
        for name, sc in scales.items():
            pb = self.arm.pose.bones.get(self._b(name))
            if pb:
                pb.scale = sc
        h = 1 + 0.035 * g("height")
        self.arm.scale = (h, h, h)
        bpy.context.view_layer.update()

    def _accessories(self):
        pass  # positioned for the FBX head; the kit head's accessories come with its own landmarks

    # -- posing ------------------------------------------------------------------------------------
    def _joints(self):
        from .base import BONES

        self.joints = {}
        for ours, theirs in BONES.items():
            e = bpy.data.objects.new(f"j:{ours}", None)
            bpy.context.scene.collection.objects.link(e)
            e.location = self.bone_world(theirs)
            self._attach(e, theirs)
            self.joints[ours] = e

    def pose(self, rotations):
        from mathutils import Euler, Matrix

        from .base import BONES

        pb = self.arm.pose.bones
        down = {"L": Matrix.Rotation(math.pi / 2, 3, "Y"), "R": Matrix.Rotation(-math.pi / 2, 3, "Y")}
        for ours, theirs in BONES.items():
            r = Euler(rotations.get(ours, (0, 0, 0)), "XYZ").to_matrix()
            side = ours[-1] if ours[-2:] in (".L", ".R") else None
            if ours.split(".")[0] in ("shoulder", "elbow", "wrist"):
                C = down[side]
                r = r @ C if ours.startswith("shoulder") else C.inverted() @ r @ C
            elif r == Matrix.Identity(3):
                continue
            name = self._b(theirs)
            B = self.arm.data.bones[name].matrix_local.to_3x3()
            p = pb[name]
            p.rotation_mode = "QUATERNION"
            p.rotation_quaternion = (B.inverted() @ r @ B).to_quaternion()
        bpy.context.view_layer.update()
