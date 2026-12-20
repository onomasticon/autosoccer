"""Characters built on a sculpted base mesh (assets/players/base/*.fbx) instead of authored primitives.

The base is one rigged, textured mesh. On import it is split into regions by each face's painted
colour and its height: kit faces get flat club-colour materials (which also drops any marks painted
on the kit), while skin, hair and the painted face keep the texture, recoloured per player by
luminance so painted eyes, brows and shading survive.
"""
import math
import os

import bpy
import numpy as np
from mathutils import Euler, Matrix, Vector

from . import geo
from . import materials as M

HERE = os.path.dirname(os.path.abspath(__file__))
BASES = os.path.join(os.path.dirname(HERE), "base")
FONT = os.path.join(os.path.dirname(HERE), "fonts", "BarlowCondensed-ExtraBoldItalic.ttf")
HEIGHT = 1.45  # metres in scene units, matched to the procedural pack's framing

# Painted reference colours in the base texture (sRGB 0..1), found by sampling it.
PAINT = {
    "skin": (0.88, 0.55, 0.35),
    "hair": (0.33, 0.20, 0.15),
    "blue": (0.10, 0.28, 0.68),
    "white": (0.85, 0.86, 0.90),
    "navy": (0.12, 0.16, 0.28),
    "dark": (0.05, 0.05, 0.06),
}

# Our joint names -> the base rig's bones.
BONES = {
    "pelvis": "spine",
    "spine": "spine.001",
    "chest": "spine.002",
    "neck": "spine.004",
    "head": "spine.005",
    "shoulder.L": "upper_arm.L",
    "elbow.L": "forearm.L",
    "wrist.L": "hand.L",
    "shoulder.R": "upper_arm.R",
    "elbow.R": "forearm.R",
    "wrist.R": "hand.R",
    "hip.L": "thigh.L",
    "knee.L": "shin.L",
    "ankle.L": "foot.L",
    "hip.R": "thigh.R",
    "knee.R": "shin.R",
    "ankle.R": "foot.R",
}
ARM_CHAIN = {"L": ("upper_arm", "forearm", "hand"), "R": ("upper_arm", "forearm", "hand")}

# The modular build (base/<body>-modular.blend): the base body with its head cut off at the collar, a
# separately modelled head, and hair as separate modules (base/hair-<body>.blend). It shares the FBX rig's
# rest pose exactly, with Mixamo bone names.
MIXAMO = {
    "Hips": "spine", "Spine": "spine.001", "Spine1": "spine.002", "Spine2": "spine.003", "Neck": "spine.004",
    "Head": "spine.005", "HeadTop_End": "spine.006_end",
}
for _s, _side in (("Left", "L"), ("Right", "R")):
    MIXAMO.update({
        f"{_s}Shoulder": f"shoulder.{_side}", f"{_s}Arm": f"upper_arm.{_side}", f"{_s}ForeArm": f"forearm.{_side}",
        f"{_s}Hand": f"hand.{_side}", f"{_s}HandMiddle4": f"f_middle.03.{_side}_end", f"{_s}UpLeg": f"thigh.{_side}",
        f"{_s}Leg": f"shin.{_side}", f"{_s}Foot": f"foot.{_side}", f"{_s}ToeBase": f"toe.{_side}", f"{_s}Toe_End": f"toe.{_side}_end",
    })
MODULAR_PARTS = {"body": "Male_Player_Body_Collar", "collar": "Male_Collar_Adapter", "head": "Male_Head_Modular_RigFit"}
# Landmarks on the modular head, in native units above the head bone (h = (z - 0.771) / 0.2), and the heights
# the old base's face bands were written for: face sliders and beard masks map one onto the other.
HEAD_H = [0.08, 0.25, 0.40, 0.54, 0.71, 0.86, 1.07]
OLD_U = [0.0, 0.12, 0.27, 0.59, 0.75, 0.9, 1.12]
HEAD_SKIN = (0.83, 0.54, 0.33)  # the modular head's painted skin

_recolour_cache = {}


def _srgb_to_lin(c):
    c = np.asarray(c, dtype=np.float32)
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)


def _hex(h):
    h = h.lstrip("#")
    return np.array([int(h[i : i + 2], 16) / 255 for i in (0, 2, 4)], dtype=np.float32)


def _lum(c):
    return c[..., 0] * 0.2126 + c[..., 1] * 0.7152 + c[..., 2] * 0.0722


def label_faces(ob, img):
    """Region per face: boot, sole, sock, band, skin, shorts, shorts-trim, shirt, collar, head."""
    W, H = img.size
    px = np.array(img.pixels[:], dtype=np.float32).reshape(H, W, 4)[:, :, :3]
    names = list(PAINT)
    anchors = np.array([PAINT[k] for k in names])
    me = ob.data
    uv = me.uv_layers.active.data
    mw = ob.matrix_world
    out, paint = [], []
    for p in me.polygons:
        uvs = [uv[i].uv for i in p.loop_indices]
        c = sum(uvs, Vector((0, 0))) / len(uvs)
        pts = [c] + [c.lerp(u, 0.6) for u in uvs]
        s = np.array([px[min(H - 1, int(q.y * H)), min(W - 1, int(q.x * W))] for q in pts])
        col = np.median(s, axis=0)
        k = names[int(np.argmin(((anchors - col) ** 2).sum(-1)))]
        paint.append(k)
        w = mw @ p.center
        z = w.z / HEIGHT
        ax = abs(w.x - mw.translation.x) / HEIGHT
        if z < 0.018:
            r = "sole"
        elif z < 0.095:
            r = "boot"
        elif 0.33 < z < 0.455 and ax < 0.05:
            r = "shorts"  # the inner thighs show through the gap between the legs
        elif k == "skin" or (k in ("hair", "dark") and 0.6 < z):
            r = "head" if z >= 0.72 and ax < 0.11 else "skin"
        elif z < 0.205:
            r = "sock"
        elif z < 0.27:
            r = "band" if k == "white" else ("skin" if k == "skin" else "sock")
        elif z < 0.34:
            r = "shorts" if k == "white" else "skin"
        elif z < 0.455:
            r = "shorts" if k == "white" else "shorts-trim"
        elif z < 0.72 or k in ("blue", "navy", "white"):
            r = "collar" if (k == "white" and z > 0.68 and ax < 0.045) else "shirt"
        else:
            r = "head" if ax < 0.11 else "skin"
        out.append(r)
    return out, paint


def recoloured(img, skin_hex, hair_hex, brow_hex, face=False, beard=None, limb=False):
    """The base texture with skin and hair paint moved to this player's colours.

    With face=True (for the face's own triangles) hair-coloured paint is brows and lashes, so it takes the brow
    colour. Dark paint (pupils, the mouth line) always stays as painted.
    """
    key = (skin_hex, hair_hex, brow_hex, face, beard and (beard[0], beard[1], beard[3]), limb)
    hit = _recolour_cache.get(key)
    if hit is not None and hit in bpy.data.images.values():  # a scene reset between jobs frees images
        return hit
    W, H = img.size
    px = np.array(img.pixels[:], dtype=np.float32).reshape(H, W, 4)
    rgb = px[:, :, :3]
    names = ["skin", "hair", "dark", "white", "blue", "navy"]
    anchors = np.array([PAINT[k] for k in names], dtype=np.float32)
    d = ((rgb[:, :, None, :] - anchors[None, None]) ** 2).sum(-1)
    # Soft assignment keeps painted edges (eye outlines, hairline) from going jagged.
    wts = np.exp(-d / 0.004)
    wts /= wts.sum(-1, keepdims=True) + 1e-9
    lin = _srgb_to_lin(rgb)
    hair = _hex(hair_hex)
    brow = _hex(brow_hex)
    # On limbs, hair-coloured paint is only shading in creases: it takes the skin colour.
    targets = _srgb_to_lin(np.stack([_hex(skin_hex), _hex(skin_hex) * 0.8 if limb else (brow if face else hair)]))
    ref_l = _lum(_srgb_to_lin(anchors))
    ratio = _lum(lin)[..., None] / ref_l[None, None]
    new = np.zeros_like(lin)
    # Skin keeps the painted shading but not the painted near-black creases.
    new += wts[..., 0:1] * targets[0] * np.clip(ratio[..., 0:1], 0.6, 1.4)
    new += wts[..., 1:2] * targets[1] * np.clip(ratio[..., 1:2], 0.3, 1.6)
    new += wts[..., 2:].sum(-1, keepdims=True) * lin  # pupils, mouth line, eye whites: as painted
    if beard is not None:
        bhex, amount, mask, _style = beard
        bcol = _srgb_to_lin(_hex(bhex))
        # Hair over skin only: keep the painted mouth line and eyes, keep some skin shading through it.
        cover = (mask * amount * wts[..., 0])[..., None]
        shade = np.clip(ratio[..., 0:1], 0.7, 1.2)
        new = new * (1 - cover) + bcol * shade * cover
    new = np.clip(new, 0, 1)
    out_srgb = np.where(new <= 0.0031308, new * 12.92, 1.055 * np.power(new, 1 / 2.4) - 0.055)
    px[:, :, :3] = out_srgb
    tag = f":{beard[3]}" if beard else ""
    im = bpy.data.images.new(f"base:{skin_hex}:{hair_hex}:{brow_hex}:{int(face)}{int(limb)}{tag}", W, H, alpha=False)
    im.pixels.foreach_set(px.ravel())
    im.pack()
    _recolour_cache[key] = im
    return im


def head_recoloured(img, skin_hex, brow_hex, beard=None):
    """The modular head's texture in this player's skin and brow colours, painted shading kept.

    Its brows are a dark, low-saturation brown; its shading is saturated orange, so saturation tells them apart."""
    key = ("head", skin_hex, brow_hex, beard and (beard[0], beard[1], beard[3]))
    hit = _recolour_cache.get(key)
    if hit is not None and hit in bpy.data.images.values():
        return hit
    W, H = img.size
    px = np.array(img.pixels[:], dtype=np.float32).reshape(H, W, 4)
    rgb = px[:, :, :3]
    mx, mn = rgb.max(-1), rgb.min(-1)
    sat = (mx - mn) / (mx + 1e-6)
    L = _lum(rgb)

    def ramp(v, a, b):
        return np.clip((v - a) / (b - a), 0, 1)

    keep = np.maximum(ramp(-mx, -0.07, -0.03), ramp(L, 0.66, 0.76) * ramp(-sat, -0.25, -0.15))  # pupils, eye whites
    brow = ramp(-L, -0.24, -0.15) * ramp(-sat, -0.85, -0.6) * (1 - keep)
    skin = 1 - keep - brow
    lin = _srgb_to_lin(rgb)
    ratio = _lum(lin) / _lum(_srgb_to_lin(np.array(HEAD_SKIN)))
    st = _srgb_to_lin(_hex(skin_hex))
    bt = _srgb_to_lin(_hex(brow_hex))
    blum = _lum(_srgb_to_lin(np.array((0.17, 0.08, 0.08))))
    new = skin[..., None] * st * np.clip(ratio, 0.25, 1.35)[..., None]
    new += brow[..., None] * bt * np.clip(_lum(lin) / blum, 0.5, 1.6)[..., None]
    new += keep[..., None] * lin
    if beard is not None:
        bhex, amount, mask, _style = beard
        cover = (mask * amount * skin)[..., None]
        new = new * (1 - cover) + _srgb_to_lin(_hex(bhex)) * np.clip(ratio, 0.7, 1.2)[..., None] * cover
    new = np.clip(new, 0, 1)
    px[:, :, :3] = np.where(new <= 0.0031308, new * 12.92, 1.055 * np.power(new, 1 / 2.4) - 0.055)
    tag = f":{beard[3]}" if beard else ""
    im = bpy.data.images.new(f"head:{skin_hex}:{brow_hex}{tag}", W, H, alpha=False)
    im.pixels.foreach_set(px.ravel())
    im.pack()
    _recolour_cache[key] = im
    return im


def position_map(ob, faces, size, frame, umap=None):
    """Rest-pose position of every texel covered by `faces`, as (x from centre, depth behind the nose tip,
    height above the jaw line in 0.2 m units); NaN elsewhere. Lets painted details be placed by anatomy."""
    W, H = size
    cx, front, z0 = frame
    out = np.full((H, W, 3), np.nan, dtype=np.float32)
    me, mw = ob.data, ob.matrix_world
    uv = me.uv_layers.active.data
    for fi in faces:
        p = me.polygons[fi]
        li = list(p.loop_indices)
        for t in range(1, len(li) - 1):
            tri = (li[0], li[t], li[t + 1])
            uvs = np.array([uv[i].uv[:] for i in tri]) * (W, H)
            P = np.array([(mw @ me.vertices[me.loops[i].vertex_index].co)[:] for i in tri])
            P = np.stack([P[:, 0] - cx, P[:, 1] - front, umap(P[:, 2]) if umap else (P[:, 2] - z0) / 0.2], 1)
            x0, y0 = np.floor(uvs.min(0)).astype(int)
            x1, y1 = np.ceil(uvs.max(0)).astype(int)
            x0, y0, x1, y1 = max(x0, 0), max(y0, 0), min(x1, W - 1), min(y1, H - 1)
            if x1 < x0 or y1 < y0:
                continue
            gx, gy = np.meshgrid(np.arange(x0, x1 + 1) + 0.5, np.arange(y0, y1 + 1) + 0.5)
            (ax, ay), (bx, by), (qx, qy) = uvs
            den = (by - qy) * (ax - qx) + (qx - bx) * (ay - qy)
            if abs(den) < 1e-9:
                continue
            l0 = ((by - qy) * (gx - qx) + (qx - bx) * (gy - qy)) / den
            l1 = ((qy - ay) * (gx - qx) + (ax - qx) * (gy - qy)) / den
            l2 = 1 - l0 - l1
            inside = (l0 >= -0.02) & (l1 >= -0.02) & (l2 >= -0.02)
            vals = l0[..., None] * P[0] + l1[..., None] * P[1] + l2[..., None] * P[2]
            sub = out[y0 : y1 + 1, x0 : x1 + 1]
            sub[inside] = vals[inside]
    return out


def textured(name, image):
    m = bpy.data.materials.new(name)
    nt = m.node_tree
    p = nt.nodes["Principled BSDF"]
    p.inputs["Roughness"].default_value = 0.75
    p.inputs["Specular IOR Level"].default_value = 0.08
    tex = nt.nodes.new("ShaderNodeTexImage")
    tex.image = image
    tex.interpolation = "Linear"
    nt.links.new(tex.outputs["Color"], p.inputs["Base Color"])
    return m


class BaseCharacter:
    """Same surface as Character for render.py: build(), joints, and pose via poses.apply_base."""

    def __init__(self, spec, offset=(0.0, 0.0), body="male"):
        self.spec = spec
        self.app = spec["appearance"]
        self.kit = spec["kit"]
        self.offset = Vector((offset[0], offset[1], 0.0))
        self.path = os.path.join(BASES, f"{body}.fbx")
        mod = os.path.join(BASES, f"{body}-modular.blend")
        self.modular = os.path.exists(mod) and os.environ.get("PACK_HEAD", "fbx") == "modular"  # opt-in until the modular head out-scores the FBX one
        self.modular_path = mod
        self.head = None
        self.hair = None

    def build(self):
        before = set(bpy.data.objects)
        bpy.ops.import_scene.fbx(filepath=self.path)
        new = [o for o in bpy.data.objects if o not in before]
        self.arm = next(o for o in new if o.type == "ARMATURE")
        self.mesh = next(o for o in new if o.type == "MESH")
        self.arm.animation_data_clear()  # the export's one-frame "rest" action would fight our poses
        for pb in self.arm.pose.bones:
            pb.matrix_basis = Matrix.Identity(4)
        for o in new:
            if o.type not in ("ARMATURE", "MESH"):
                bpy.data.objects.remove(o)
        # Normalise: Z up, feet on the floor, HEIGHT tall, standing at offset.
        bpy.context.view_layer.update()
        zs = [(self.mesh.matrix_world @ v.co).z for v in self.mesh.data.vertices]
        s = HEIGHT / (max(zs) - min(zs))
        self.s = s
        if self.modular:
            self._load_modular()
        self.arm.scale = (s, s, s)
        self.arm.location = self.offset
        bpy.context.view_layer.update()
        for o in (self.arm, self.mesh, self.head, self.collar, self.hair):
            if o is not None:
                o.select_set(True)
        bpy.context.view_layer.objects.active = self.arm
        bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)
        for o in bpy.context.selected_objects:
            o.select_set(False)
        bpy.context.view_layer.update()
        self.facets = float(os.environ.get("PACK_FACET_ANGLE", "10"))
        if self.modular:
            self._taper_neck()
        self._materials()
        self._shading()
        self._haircut()
        self._face()
        self._accessories()
        self._proportions()
        self._number()
        self._joints()
        return self

    def _load_modular(self):
        """Swap the FBX's one-piece mesh for the modular body, collar, head and hair, on the FBX's own rig."""
        with bpy.data.libraries.load(self.modular_path) as (_src, dst):
            dst.objects = list(MODULAR_PARTS.values())
        hair_path = os.path.join(BASES, "hair-male.blend")
        hair = []
        if os.path.exists(hair_path):
            with bpy.data.libraries.load(hair_path) as (src, dst2):
                dst2.objects = [n for n in src.objects if n.startswith("hair:")]
            hair = list(dst2.objects)
        parts = dict(zip(MODULAR_PARTS, dst.objects))
        for ob in [*parts.values(), *hair]:
            bpy.context.scene.collection.objects.link(ob)
        bpy.context.view_layer.update()
        for ob in [*parts.values(), *hair]:
            # World placement from the file (the rig there sits at the origin, unrotated, unscaled).
            mw = ob.matrix_world.copy()
            ob.parent = None
            ob.matrix_parent_inverse.identity()
            ob.matrix_basis = mw
            for vg in ob.vertex_groups:
                if vg.name.startswith("mixamorig:"):
                    vg.name = MIXAMO[vg.name.split(":", 1)[1]]
            for m in list(ob.modifiers):
                ob.modifiers.remove(m)
            mod = ob.modifiers.new("rig", "ARMATURE")
            mod.object = self.arm
        bpy.context.view_layer.update()
        for ob in [*parts.values(), *hair]:
            # A plain local transform under the FBX rig (no parent inverse), as its own mesh had, so applying
            # the rig's scale and rotation later carries these parts exactly as it carries the body.
            mw = ob.matrix_basis.copy()
            ob.parent = self.arm
            ob.matrix_parent_inverse.identity()
            ob.matrix_basis = self.arm.matrix_world.inverted() @ mw
        old_rig = next((o for o in bpy.data.objects if o.type == "ARMATURE" and o is not self.arm and o.name.startswith("Male")), None)
        if old_rig is not None:
            bpy.data.objects.remove(old_rig)
        bpy.data.objects.remove(self.mesh)
        self.mesh, self.collar, self.head = parts["body"], parts["collar"], parts["head"]
        self.hairs = {o.name.split(":", 1)[1]: o for o in hair}
        style = self.app["hair"]["style"]
        keepname = "quiff" if "quiff" in self.hairs else next(iter(self.hairs), None)
        for name, o in self.hairs.items():
            if name != keepname or self.cut()[2]:
                bpy.data.objects.remove(o)
        self.hair = None if self.cut()[2] or keepname is None else self.hairs[keepname]
        self.hair_style = style
        bpy.context.view_layer.update()

    def _taper_neck(self):
        """Pull the body's neck stump in to the collar ring's width, flaring back out toward the shoulders, so the
        thinner modelled neck doesn't sit on a wider ledge."""
        me, mw = self.mesh.data, self.mesh.matrix_world
        inv = mw.inverted()
        a, b, cy = 0.041, 0.055, 0.009  # the collar ring: half-width, half-depth, centre (native)
        top, bottom = 0.764, 0.728
        for v in me.vertices:
            w = mw @ v.co
            n = self.native(w)
            if not (bottom < n.z <= top + 0.001) or abs(n.x) > 0.09:
                continue
            ex, ey = n.x / a, (n.y - cy) / b
            r = math.hypot(ex, ey)
            t = (top - n.z) / (top - bottom)  # 0 at the ring, 1 at the bottom of the stump
            limit = 1.0 + 0.6 * t * t
            if r > limit:
                k = limit / r
                n = Vector((n.x * k, cy + (n.y - cy) * k, n.z))
                v.co = inv @ (self.offset + n * self.s)
        bpy.context.view_layer.update()

    def native(self, w):
        """A rest-pose world point back in the rig's native units (where the modular head was measured)."""
        return (w - self.offset) / self.s

    def umap(self, z):
        """World height -> the old base's face-band height u, through the modular head's landmarks."""
        h = (np.asarray(z) - self.offset.z) / self.s
        h = (h - 0.771) / 0.2
        lo, hi = HEAD_H[0], HEAD_H[-1]
        u = np.interp(h, HEAD_H, OLD_U)
        u = np.where(h < lo, OLD_U[0] + (h - lo), u)
        return np.where(h > hi, OLD_U[-1] + (h - hi), u)

    def hz(self, u):
        """Height above the head bone, in world units, of the old base's face height u (eyes ~0.5, brows ~0.75)."""
        if not self.modular:
            return 0.2 * u
        return self.s * 0.2 * float(np.interp(u, OLD_U, HEAD_H))

    def _scalp(self, ob):
        """Head faces under the hair: crown, temples above the ears, and the back of the head down to the nape."""
        mw = ob.matrix_world
        out = []
        for p in ob.data.polygons:
            n = self.native(mw @ p.center)
            h = (n.z - 0.771) / 0.2
            out.append(h > 0.86 or (h > 0.68 and n.y > -0.04) or (h > 0.42 and n.y > 0.035))
        return out

    # -- surfaces ---------------------------------------------------------
    def _materials(self):
        me = self.mesh.data
        src = me.materials[0].node_tree.nodes
        img = next(n.image for n in src if n.type == "TEX_IMAGE")
        labels, self.paint = label_faces(self.mesh, img)
        self._trim(labels)
        self._wristbands(labels)
        a, k = self.app, self.kit
        skin_hex, hair_hex, brow_hex = self.colours()
        body = textured("base-body", recoloured(img, skin_hex, hair_hex, brow_hex))
        face = textured("base-face", recoloured(img, skin_hex, hair_hex, brow_hex, face=True))
        trim = M.flat("trim", M.tame(k["trim"]), rough=0.7, spec=0.12)
        for i, r in enumerate(labels):
            if r == "head":
                labels[i] = "skin" if self.modular else ("hair" if self.paint[i] == "hair" else "face")
        mats = {
            "face": face,
            "hair": M.flat("stubble", hair_hex, rough=0.85, spec=0.05) if self.cut()[2] else body,
            "skin": textured("base-limbs", recoloured(img, skin_hex, hair_hex, brow_hex, limb=True)),
            "shirt": M.patterned("shirt", M.tame(k["shirt"]), M.tame(k["trim"]), k.get("pattern", "plain"), spec=0.1, sheen=0.0, rough=0.75),
            "collar": trim,
            "shorts": M.flat("shorts", M.tame(k["shorts"]), rough=0.7, spec=0.12),
            "shorts-trim": trim if k["trim"].upper() != k["shorts"].upper() else M.flat("stripe", M.tame(k["shirt"]), rough=0.7, spec=0.12),
            "sock": M.flat("socks", M.tame(k["socks"]), rough=0.8, spec=0.1),
            "band": trim,
            "boot": M.flat("boot", k.get("boots", "#1E2233"), rough=0.6, spec=0.22),
            "sole": M.flat("sole", "#D9DDE6", rough=0.7, spec=0.15),
        }
        self.kit_regions = {"shirt", "collar", "shorts", "shorts-trim", "sock", "band"}
        fh = a.get("facialHair", "none")
        if fh != "none" and not self.modular:
            from .character import DYED, HAIR

            colour = a["hair"]["color"]
            natural = HAIR["dark-brown"] if colour in DYED else HAIR[colour]
            amount = 0.78 if fh == "stubble" else 0.9
            z0, front = self._head_frame()
            heads = [i for i, r in enumerate(labels) if r in ("face", "hair")]
            pm = position_map(self.mesh, heads, img.size, (self.offset.x, front, z0))
            mask = self.beard_mask(pm)
            mats["face"] = textured("base-face", recoloured(img, skin_hex, hair_hex, brow_hex, face=True, beard=(natural, amount, mask, fh)))
        if "wrist" in labels:
            mats["wrist"] = trim
        if self.modular:
            # The body's neck stump still carries the old head's painted chin shadow: give it the head's neck tone.
            for i, (poly, r) in enumerate(zip(me.polygons, labels)):
                n = self.native(self.mesh.matrix_world @ poly.center)
                if r == "skin" and n.z > 0.728 and abs(n.x) < 0.07:
                    labels[i] = "neck"
            self._modular_materials(mats, skin_hex, hair_hex, brow_hex)
            mats.pop("face", None)
            mats.pop("hair", None)
        me.materials.clear()
        order = list(dict.fromkeys(mats.values()))
        for m in order:
            me.materials.append(m)
        idx = {r: order.index(m) for r, m in mats.items()}
        self.kit_slots = {idx[r] for r in self.kit_regions}
        self.neck_slot = idx.get("neck")
        for poly, r in zip(me.polygons, labels):
            poly.material_index = idx[r]
        self.labels = labels

    def _modular_materials(self, mats, skin_hex, hair_hex, brow_hex):
        from .character import DYED, HAIR

        head = self.head
        himg = next(n.image for n in head.data.materials[0].node_tree.nodes if n.type == "TEX_IMAGE")
        beard = None
        fh = self.app.get("facialHair", "none")
        if fh != "none":
            colour = self.app["hair"]["color"]
            natural = HAIR["dark-brown"] if colour in DYED else HAIR[colour]
            z0, front = self._head_frame()
            pm = position_map(head, range(len(head.data.polygons)), himg.size, (self.offset.x, front, z0), umap=self.umap)
            mask = self.beard_mask(pm)
            if mask is not None:
                beard = (natural, 0.78 if fh == "stubble" else 0.9, mask, fh)
        face = textured("head-face", head_recoloured(himg, skin_hex, brow_hex, beard))
        buzz = self.cut()[2]
        scalp = M.flat("scalp", hair_hex if buzz else M.darken(hair_hex, 0.25), rough=0.85, spec=0.05)
        head.data.materials.clear()
        head.data.materials.append(face)
        head.data.materials.append(scalp)
        for poly, on in zip(head.data.polygons, self._scalp(head)):
            poly.material_index = 1 if on else 0
        # The collar ring and the body's neck stump: one flat skin, the tone the head paints its own neck.
        hm, hw = head.data, head.matrix_world
        uv = hm.uv_layers.active.data
        W, H = himg.size
        tex = np.array(face.node_tree.nodes["Image Texture"].image.pixels[:], dtype=np.float32).reshape(H, W, 4)[:, :, :3]
        cols = []
        for p in hm.polygons:
            if self.native(hw @ p.center).z < 0.79:
                c = sum((uv[i].uv for i in p.loop_indices), Vector((0, 0))) / p.loop_total
                cols.append(tex[min(H - 1, int(c.y * H)), min(W - 1, int(c.x * W))])
        neck_rgb = np.median(np.array(cols), axis=0) if cols else _hex(skin_hex)
        neck_hex = "#" + "".join(f"{int(round(float(c) * 255)):02X}" for c in neck_rgb)
        neck = M.flat("neck-skin", neck_hex, rough=0.75, spec=0.08)
        mats["neck"] = neck
        self.collar.data.materials.clear()
        self.collar.data.materials.append(neck)
        if self.hair is not None:
            self.hair.data.materials.clear()
            self.hair.data.materials.append(mats["hair"])

    def _trim(self, labels):
        """Kit trim: a collar ring and sleeve cuffs where the shirt meets skin, and a stripe down each shorts leg."""
        from mathutils.kdtree import KDTree

        me, mw = self.mesh.data, self.mesh.matrix_world
        centres = [mw @ p.center for p in me.polygons]
        cx = self.offset.x
        neck_z = self.bone_world("spine.004").z
        skin = [i for i, r in enumerate(labels) if r == "skin" or (r == "head" and centres[i].z < neck_z + 0.08)]
        tree = KDTree(len(skin))
        for n, i in enumerate(skin):
            tree.insert(centres[i], n)
        tree.balance()
        for i, r in enumerate(labels):
            if r != "shirt":
                continue
            c = centres[i]
            near = tree.find_range(c, 0.034)
            if not near:
                continue
            arm = abs(c.x - cx) > 0.2
            neck = c.z > neck_z - 0.07 and abs(c.x - cx) < 0.1
            if arm or neck:
                labels[i] = "collar"
        for i, (p, r) in enumerate(zip(me.polygons, labels)):
            if r == "shorts":
                n = mw.to_3x3() @ p.normal
                if abs(n.x) > 0.82 and n.x * (centres[i].x - cx) > 0:
                    labels[i] = "shorts-trim"

    def _head_frame(self):
        """(z0, nose tip y): heights on the face are u = (z - z0) / 0.2, measured on this base as chin ~0,
        mouth ~0.12, nose tip ~0.27, eyes 0.5-0.68, brows ~0.75, hairline ~0.9; depth d is behind the nose tip."""
        if getattr(self, "_frame", None):
            return self._frame
        src = self.head if self.modular else self.mesh
        me, mw = src.data, src.matrix_world
        z0 = self.bone_world("spine.005").z
        cx = self.offset.x
        pts = [mw @ v.co for v in me.vertices]
        if self.modular:
            front = min(p.y for p in pts if abs(p.x - cx) < 0.03)  # the nose tip is the head's frontmost point
        else:
            front = min(p.y for p in pts if abs(p.x - cx) < 0.03 and z0 + 0.03 < p.z < z0 + 0.1)
        self._frame = (z0, front)
        return self._frame

    def beard_mask(self, pm):
        """Soft 0..1 coverage of this player's facial hair over the face texture's position map."""
        fh = self.app.get("facialHair", "none")
        x, d, u = np.abs(pm[..., 0]), pm[..., 1], pm[..., 2]
        ok = np.isfinite(u)
        x, d, u = (np.nan_to_num(a, nan=9.0) for a in (x, d, u))

        def band(v, lo, hi, soft):
            return np.clip((v - lo) / soft, 0, 1) * np.clip((hi - v) / soft, 0, 1)

        front = np.clip((0.15 - d) / 0.03, 0, 1)
        moustache = band(u, 0.13, 0.225, 0.02) * np.clip((0.05 - x) / 0.012, 0, 1) * np.clip((0.07 - d) / 0.015, 0, 1)
        goatee = np.maximum(band(u, -0.25, 0.14, 0.02) * np.clip((0.036 - x) / 0.01, 0, 1), band(u, 0.0, 0.17, 0.02) * band(x, 0.035, 0.052, 0.006)) * front
        jaw = np.clip((0.19 - u) / 0.04, 0, 1) * band(u, -0.3, 9, 0.05) * front
        burns = np.clip((0.5 - u) / 0.05, 0, 1) * np.clip((x - 0.085) / 0.01, 0, 1) * np.clip((0.15 - d) / 0.02, 0, 1)
        full = np.maximum(np.clip((0.26 - u) / 0.04, 0, 1) * band(u, -0.3, 9, 0.05) * front, np.clip((0.58 - u) / 0.05, 0, 1) * np.clip((x - 0.08) / 0.01, 0, 1) * np.clip((0.15 - d) / 0.02, 0, 1))
        m = {
            "stubble": np.maximum(jaw, burns),
            "moustache": moustache,
            "goatee": np.maximum(goatee, moustache),
            "short-beard": np.maximum.reduce([jaw, burns, moustache]),
            "full-beard": np.maximum(full, moustache),
        }.get(fh)
        if m is not None and self.modular:
            m = m * np.clip((u + 0.06) / 0.05, 0, 1)  # this head carries its own neck: keep facial hair on the face
        return None if m is None else np.where(ok, m, 0.0)

    def _wristbands(self, labels):
        if self.app.get("accessory") != "wristbands":
            return
        me, mw = self.mesh.data, self.mesh.matrix_world
        for side in ("L", "R"):
            wx = self.bone_world(f"hand.{side}").x - self.offset.x
            for i, p in enumerate(me.polygons):
                x = (mw @ p.center).x - self.offset.x
                if labels[i] == "skin" and 0.0 < (abs(wx) - abs(x)) * (1 if x * wx > 0 else -1) < 0.05:
                    labels[i] = "wrist"

    def _accessories(self):
        acc = self.app.get("accessory", "none")
        if acc in ("none", "wristbands"):
            return
        from . import geo

        me, mw = self.mesh.data, self.mesh.matrix_world
        z0, front = self._head_frame()
        c = Vector((self.offset.x, self.offset.y, z0))
        top = max((mw @ v.co).z for v in me.vertices)
        trim = M.flat("band", self.kit["trim"], rough=0.6)
        obs = []
        if acc == "headband":
            obs.append(geo.torus("headband", c + Vector((0, 0.012, self.hz(0.86))), 0.118, 0.016, trim, None, seg=16, minor_seg=5, squash=1.0, rot=Euler((-0.2, 0, 0))))
        elif acc == "alice-band":
            # Traced over the hair's actual surface, ear to ear, so it sits on any cut.
            yb = self.offset.y + 0.01  # a little behind the hairline, where a band sits
            hub = Vector((self.offset.x, yb, z0 + self.hz(0.6)))
            hits = []
            for i in range(13):
                t = math.radians(-72 + 144 * i / 12)  # over the crown only, stopping above the temples
                d = Vector((math.sin(t), 0, math.cos(t)))
                p = self._surface(hub + d * 0.5, -d, None)
                hits.append((d, (p - hub).length if p is not None else None))
            # Smooth over spikes: the median of each hit and its neighbours, just proud of the surface.
            rs = [r for _d, r in hits]
            pts = []
            for i, (d, r) in enumerate(hits):
                near = sorted(x for x in rs[max(i - 1, 0) : i + 2] if x is not None)
                if near:
                    pts.append(hub + d * (near[len(near) // 2] + 0.005))
            if len(pts) > 3:
                obs.append(self._band(pts, 0.011, 0.006, trim))
        elif acc == "sports-glasses":
            ez = self.hz(0.57 if self.modular else 0.5)  # eye line
            arc = 0.34
            r = 0.116
            eye_front = front + (0.024 if self.modular else 0.028)  # the eyes sit behind the nose tip
            c2 = c + Vector((0, 0.01, ez))
            sq = (c2.y - eye_front + 0.012) / r
            obs.append(geo.torus("glasses", c2, r, 0.012, M.glass("#5A6A8A"), None, seg=14, minor_seg=4, arc=arc, squash=sq, rot=Euler((0, 0, -math.pi / 2 - arc * math.pi))))
            obs.append(geo.torus("glasses-arms", c2 + Vector((0, 0, 0.008)), r + 0.004, 0.005, M.flat("frame", M.INK, rough=0.3), None, seg=20, minor_seg=4, arc=0.9, squash=sq * 0.98, rot=Euler((0, 0, -math.pi / 2 - 0.9 * math.pi))))
        elif acc == "ear-stud":
            gold = M.glossy("gold", "#E8C15A")
            for sgn in (1, -1):
                obs.append(geo.blob("stud", c + Vector((sgn * (0.118 if self.modular else 0.128), 0.01, self.hz(0.4))), (0.007,) * 3, gold, None, seg=6, rings=4))
        for ob in obs:
            self._skin(ob, "spine.005")

    def colours(self):
        """Skin, hair and brow colours, with the hair kept readable against the skin."""
        from .character import DYED, HAIR, SKIN

        a = self.app
        skin = M.tame(SKIN[a["skin"]], 0.86)
        colour = a["hair"]["color"]
        hair = HAIR[colour]
        if self.cut()[2]:  # buzzed: the scalp shows through
            hair = M.mix_hex(hair, M.darken(skin, 0.35), 0.45)
        ls, lh = (float(_lum(_srgb_to_lin(_hex(c)))) for c in (skin, hair))
        if colour not in DYED and abs(ls - lh) < 0.06:
            hair = M.darken(hair, 0.4) if lh <= ls else M.mix_hex(hair, "#FFFFFF", 0.25)
        brow = "#2A1E19" if colour in DYED or colour in ("platinum",) else M.darken(HAIR[colour], 0.5)
        return skin, hair, brow

    def cut(self):
        """(how much of the base's hair volume above the skull to keep, margin, buzzed) for this style."""
        style = self.app["hair"]["style"]
        if style in ("shaved", "cornrows"):
            return 0.0, 0.022, True
        if style in ("crop", "fade", "curly-top", "braids"):
            return 0.3, 0.05, False
        return 1.0, 0.0, False

    def _shading(self):
        """Flat facets; with a facet angle, shallow folds shade as one plane and only real creases stay hard."""
        if self.hair is not None:
            self._facet(self.hair.data, set())
        self._facet(self.mesh.data, self.kit_slots, getattr(self, "neck_slot", None))

    def _facet(self, me, kit_slots, soft_slot=None):
        import bmesh

        if not self.facets:
            for poly in me.polygons:
                poly.use_smooth = False
            return
        bm = bmesh.new()
        bm.from_mesh(me)
        limit = math.radians(self.facets)
        for f in bm.faces:
            f.smooth = True
        for e in bm.edges:
            if len(e.link_faces) != 2:
                e.smooth = False
                continue
            a, b = e.link_faces
            lim = limit * 0.6 if a.material_index in kit_slots else limit  # cloth keeps more, crisper planes
            if soft_slot is not None and a.material_index == soft_slot:
                lim = math.radians(70)  # the neck stump's old folds would read as a ruff under the new jaw
            e.smooth = a.material_index == b.material_index and e.calc_face_angle(math.pi) < lim
        bm.to_mesh(me)
        bm.free()

    # -- shape ------------------------------------------------------------
    def _haircut(self):
        keep, margin, _buzz = self.cut()
        if keep >= 1.0:
            return
        if self.modular:
            if self.hair is None:
                return
            from mathutils.bvhtree import BVHTree

            hm, hw = self.head.data, self.head.matrix_world
            tree = BVHTree.FromPolygons([hw @ v.co for v in hm.vertices], [tuple(p.vertices) for p in hm.polygons])
            me, mw = self.hair.data, self.hair.matrix_world
            inv = mw.inverted()
            base = 0.006 + margin * 0.1  # what's left of the hair, over the scalp
            for v in me.vertices:
                w = mw @ v.co
                loc, n, _i, _d = tree.find_nearest(w)
                if loc is None:
                    continue
                above = (w - loc).dot(n)
                if above > base:
                    v.co = inv @ (loc + n * (base + (above - base) * keep))
            return
        me, mw = self.mesh.data, self.mesh.matrix_world
        inv = mw.inverted()
        top = self.bone_world("spine.005").z
        hair, skin = set(), set()
        for p, k in zip(me.polygons, self.paint):
            if (mw @ p.center).z < top + 0.05:
                continue
            if k in ("hair", "dark"):  # dark-shaded hair faces too, or they keep the old height
                hair.update(p.vertices)
            elif k == "skin":
                skin.update(p.vertices)
        # The skull under the hair, fitted by eye to this base: hairline verts sit on it.
        cen = Vector((self.offset.x, self.offset.y - 0.008, top + 0.097))
        radii = Vector((0.104, 0.098, 0.128))
        for v in hair - skin:
            w = mw @ me.vertices[v].co
            d = w - cen
            r = d.length
            e = 1 / math.sqrt(sum((d[i] / radii[i]) ** 2 for i in range(3)))
            re = r * e * (1 + margin)
            if r > re:
                me.vertices[v].co = inv @ (cen + d / r * (re + (r - re) * keep))

    def _face(self):
        """Face proportions from the appearance's face sliders (-1..1), as small vertex moves."""
        f = self.app.get("face", {})
        g = lambda k: 1.6 * float(f.get(k, 0.0))  # noqa: E731
        if self.modular:
            return self._face_modular(f)
        me, mw = self.mesh.data, self.mesh.matrix_world
        inv = mw.inverted()
        cx, cy = self.offset.x, self.offset.y
        z0, front = self._head_frame()
        for v in me.vertices:
            w = mw @ v.co
            u = (w.z - z0) / 0.2  # chin ~0, mouth ~0.12, nose ~0.27, eyes ~0.6, brows ~0.75, hairline ~0.9
            if u < -0.35 or u > 1.8 or abs(w.x - cx) > 0.2:
                continue
            x, y, z = w.x - cx, w.y - cy, w.z
            d = w.y - front
            if u < 0.25:
                x *= 1 + 0.08 * g("jawWidth") * min(1.0, (0.25 - u) / 0.25)
            if u < 0.08 and d < 0.08:
                z -= 0.012 * g("chinLength") * min(1.0, (0.08 - u) / 0.12)
            if u < 0.45:
                z -= 0.014 * g("faceLength") * min(1.0, (0.45 - u) / 0.45)
            if 0.28 < u < 0.52 and abs(x) > 0.05 and d < 0.1:
                x *= 1 + 0.045 * g("cheekbones")
            if abs(x) > 0.108 and 0.28 < u < 0.78:  # ears
                sgn = 1 if x > 0 else -1
                x = sgn * (0.108 + (abs(x) - 0.108) * (1 + 0.4 * g("earSize")))
            if abs(x) < 0.034 and 0.16 < u < 0.42 and d < 0.03:  # nose
                x *= 1 + 0.3 * g("noseWidth")
                y -= 0.007 * g("noseLength") * (1 - d / 0.03)
            if 0.66 < u < 0.84 and d < 0.06:  # brow ridge
                z += 0.007 * g("browHeight")
            v.co = inv @ Vector((x + cx, y + cy, z))

    def _face_modular(self, f):
        """The head's authored shape keys first, then the same slider moves as the old base, on mapped heights."""
        g = lambda k: float(f.get(k, 0.0))  # noqa: E731
        ob = self.head
        keys = ob.data.shape_keys
        if keys:
            for kb in keys.key_blocks[1:]:
                if kb.name.startswith("FaceShape"):  # square jaw: the wider-jawed half of the league
                    kb.value = float(np.clip(0.2 + 0.9 * g("jawWidth") + 0.3 * g("cheekbones"), 0, 1))
                elif kb.name.startswith("Features"):  # wide nose, full lips
                    kb.value = float(np.clip(0.9 * g("noseWidth") + 0.2, 0, 1))
            for o in bpy.context.selected_objects:
                o.select_set(False)
            bpy.context.view_layer.objects.active = ob
            ob.select_set(True)
            bpy.ops.object.shape_key_remove(all=True, apply_mix=True)
            ob.select_set(False)
        k = lambda n: 1.6 * g(n)  # noqa: E731
        me, mw = ob.data, ob.matrix_world
        inv = mw.inverted()
        cx, cy = self.offset.x, self.offset.y
        z0, front = self._head_frame()
        ws = [mw @ v.co for v in me.vertices]
        us = self.umap([w.z for w in ws])
        for v, w, u in zip(me.vertices, ws, us):
            x, y, z = w.x - cx, w.y - cy, w.z
            d = w.y - front
            if u < 0.25:
                x *= 1 + 0.06 * k("jawWidth") * min(1.0, (0.25 - u) / 0.25)
            if u < 0.08 and d < 0.08:
                z -= 0.01 * k("chinLength") * min(1.0, (0.08 - u) / 0.12)
            if u < 0.45:
                z -= 0.012 * k("faceLength") * min(1.0, (0.45 - u) / 0.45)
            if 0.28 < u < 0.52 and abs(x) > 0.05 and d < 0.1:
                x *= 1 + 0.04 * k("cheekbones")
            if abs(x) > 0.1 and 0.28 < u < 0.78:  # ears
                sgn = 1 if x > 0 else -1
                x = sgn * (0.1 + (abs(x) - 0.1) * (1 + 0.4 * k("earSize")))
            if abs(x) < 0.034 and 0.16 < u < 0.42 and d < 0.03:  # nose
                x *= 1 + 0.25 * k("noseWidth")
                y -= 0.006 * k("noseLength") * (1 - d / 0.03)
            if 0.66 < u < 0.84 and d < 0.06:  # brow ridge
                z += 0.006 * k("browHeight")
            v.co = inv @ Vector((x + cx, y + cy, z))

    def _proportions(self):
        """Heroic proportions over the base, plus the player's build, as bone scales."""
        b = self.app.get("build", {})
        g = lambda k: float(b.get(k, 0.0))  # noqa: E731
        for bone in self.arm.data.bones:
            # Each bone's scale shapes only its own region; the head's helper bone moves with the head.
            bone.inherit_scale = "FULL" if bone.name in ("headfront", "spine.006_end") else "NONE"
        sh, ms = g("shoulders"), g("mass")
        scales = {
            "spine.005": (1.18, 1.18, 1.18),  # head: heroic, whatever the build
            "spine.004": (1.18 + 0.05 * ms, 0.72, 1.18 + 0.05 * ms),  # neck: shorter, thicker
            "spine.003": (1.06 + 0.05 * sh, 1.0, 1.03 + 0.03 * ms),
            "spine.002": (1.04 + 0.04 * sh, 1.0, 1.03 + 0.03 * ms),
            "spine.001": (1.0 + 0.03 * ms, 1.0, 1.0 + 0.03 * ms),
            "shoulder.L": (1.0, 1.26 + 0.1 * max(sh, -0.5), 1.08), "shoulder.R": (1.0, 1.26 + 0.1 * max(sh, -0.5), 1.08),
            "upper_arm.L": (1.1 + 0.06 * ms, 0.96, 1.1 + 0.06 * ms), "upper_arm.R": (1.1 + 0.06 * ms, 0.96, 1.1 + 0.06 * ms),
            "forearm.L": (1.08 + 0.05 * ms, 0.9, 1.08 + 0.05 * ms), "forearm.R": (1.08 + 0.05 * ms, 0.9, 1.08 + 0.05 * ms),
            "hand.L": (1.15, 0.56, 1.3), "hand.R": (1.15, 0.56, 1.3),  # fingers pulled into a fist-like block
            "thigh.L": (1.05 + 0.04 * ms, 1.0, 1.05 + 0.04 * ms), "thigh.R": (1.05 + 0.04 * ms, 1.0, 1.05 + 0.04 * ms),
            "shin.L": (1.12 + 0.04 * ms, 1.0, 1.12 + 0.04 * ms), "shin.R": (1.12 + 0.04 * ms, 1.0, 1.12 + 0.04 * ms),
        }
        for name, sc in scales.items():
            if name in self.arm.pose.bones:
                self.arm.pose.bones[name].scale = sc
        h = 1 + 0.035 * g("height")
        self.arm.scale = (h, h, h)
        bpy.context.view_layer.update()

    def _number(self):
        """Shirt number front and back, wrapped onto the posed mesh."""
        n = str(self.spec["shirtNumber"])
        from .character import ink_on

        patterned = self.kit.get("pattern", "plain") != "plain"
        ink = ink_on(self.kit["shirt"], self.kit["trim"] if patterned else None)
        m = M.flat("number", ink, rough=0.5)
        font = bpy.data.fonts.load(FONT, check_existing=True)
        chest = self.bone_world("spine.003", head=True)
        cx = self.offset.x
        for side, (x, size, flip) in {"front": (cx, 0.19, False), "back": (cx, 0.24, True)}.items():
            cu = bpy.data.curves.new(f"number-{side}", "FONT")
            cu.body = n
            cu.font = font
            cu.size = size
            cu.align_x = "CENTER"
            cu.align_y = "CENTER"
            ob = bpy.data.objects.new(f"number-{side}", cu)
            bpy.context.scene.collection.objects.link(ob)
            ob.data.materials.append(m)
            z = chest.z - (0.02 if flip else 0.045)
            # Find the shirt's surface by casting at it from in front (or behind).
            d = Vector((0, 1, 0)) if not flip else Vector((0, -1, 0))
            start = Vector((x, self.offset.y - 0.5 * d.y, z))
            inv = self.mesh.matrix_world.inverted()
            hit, loc, _n, _i = self.mesh.ray_cast(inv @ start, (inv.to_3x3() @ d).normalized())
            surf = self.mesh.matrix_world @ loc if hit else Vector((x, self.offset.y - 0.15 * d.y, z))
            ob.location = surf - d * 0.004
            ob.rotation_euler = Euler((math.pi / 2, 0, math.pi if flip else 0))
            sub = ob.modifiers.new("dense", "SUBSURF")  # enough vertices to follow the chest's facets
            sub.subdivision_type = "SIMPLE"
            sub.levels = sub.render_levels = 4
            sw = ob.modifiers.new("onto-shirt", "SHRINKWRAP")
            sw.target = self.mesh
            sw.wrap_method = "NEAREST_SURFACEPOINT"
            sw.wrap_mode = "OUTSIDE_SURFACE"
            sw.offset = 0.003
            self._attach(ob, "spine.003")

    # -- rig --------------------------------------------------------------
    def bone_world(self, name, head=True):
        b = self.arm.data.bones[name]
        return self.arm.matrix_world @ (b.head_local if head else b.tail_local)

    def _band(self, pts, half_w, half_t, mat):
        """A flat strap through points (in the XZ plane), half_w wide along Y and half_t thick."""
        from . import geo

        verts, faces = [], []
        for i, p in enumerate(pts):
            a = pts[max(i - 1, 0)]
            b = pts[min(i + 1, len(pts) - 1)]
            t = (b - a).normalized()
            n = t.cross(Vector((0, 1, 0))).normalized()
            for dy, dn in ((-half_w, -half_t), (half_w, -half_t), (half_w, half_t), (-half_w, half_t)):
                verts.append(p + Vector((0, dy, 0)) + n * dn)
        for i in range(len(pts) - 1):
            for j in range(4):
                a, b = i * 4 + j, i * 4 + (j + 1) % 4
                faces.append((a, b, b + 4, a + 4))
        faces.append((0, 3, 2, 1))
        k = (len(pts) - 1) * 4
        faces.append((k, k + 1, k + 2, k + 3))
        return geo.mesh_object("alice-band", verts, faces, mat)

    def _surface(self, start, direction, default):
        """First hit on the body along a ray, in world space, against the current (edited) rest vertices."""
        from mathutils.bvhtree import BVHTree

        verts, polys = [], []
        for ob in (self.mesh, self.head, self.hair):
            if ob is None:
                continue
            me, mw = ob.data, ob.matrix_world
            k = len(verts)
            verts += [mw @ v.co for v in me.vertices]
            polys += [tuple(i + k for i in p.vertices) for p in me.polygons]
        tree = BVHTree.FromPolygons(verts, polys)
        loc, _n, _i, _d = tree.ray_cast(start, direction.normalized())
        if loc is None:
            return default if default is None or isinstance(default, Vector) else Vector((0, 0, default))
        return loc

    def _skin(self, ob, bone):
        """Deform a mesh rigidly with one bone, exactly as the body's own vertices on that bone move."""
        vg = ob.vertex_groups.new(name=bone)
        vg.add(range(len(ob.data.vertices)), 1.0, "REPLACE")
        mod = ob.modifiers.new("rig", "ARMATURE")
        mod.object = self.arm
        bpy.context.view_layer.update()
        ob.parent = self.arm  # so the build's overall height scale reaches it too, as it reaches the body
        ob.matrix_parent_inverse = self.arm.matrix_world.inverted()

    def _attach(self, ob, bone):
        bpy.context.view_layer.update()
        mw = ob.matrix_world.copy()
        ob.parent = self.arm
        ob.parent_type = "BONE"
        ob.parent_bone = bone
        bpy.context.view_layer.update()
        ob.matrix_world = mw

    def _joints(self):
        """Empties at our joint names, riding the rig, for framing."""
        self.joints = {}
        for ours, theirs in BONES.items():
            e = bpy.data.objects.new(f"j:{ours}", None)
            bpy.context.scene.collection.objects.link(e)
            e.location = self.bone_world(theirs)
            self._attach(e, theirs)
            self.joints[ours] = e

    def pose(self, rotations):
        """Rotations as the pose library writes them: world axes at an arms-down rest, per our joint."""
        pb = self.arm.pose.bones
        down = {"L": Matrix.Rotation(math.pi / 2, 3, "Y"), "R": Matrix.Rotation(-math.pi / 2, 3, "Y")}
        for ours, theirs in BONES.items():
            r = Euler(rotations.get(ours, (0, 0, 0)), "XYZ").to_matrix()
            side = ours[-1] if ours[-2:] in (".L", ".R") else None
            arm = ours.split(".")[0] in ("shoulder", "elbow", "wrist")
            if arm:
                C = down[side]
                if ours.startswith("shoulder"):
                    r = r @ C
                else:
                    r = C.inverted() @ r @ C
            elif r == Matrix.Identity(3):
                continue
            B = self.arm.data.bones[theirs].matrix_local.to_3x3()
            local = B.inverted() @ r @ B
            p = pb[theirs]
            p.rotation_mode = "QUATERNION"
            p.rotation_quaternion = local.to_quaternion()
        bpy.context.view_layer.update()

    def finish(self):
        pass
