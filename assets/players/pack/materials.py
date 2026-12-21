"""Flat Pop Arcade materials. Colours are sRGB hex in the spec; Blender wants linear."""
import bpy

INK = "#20203B"


def linear(hexcol, a=1.0):
    h = hexcol.lstrip("#")
    out = []
    for i in (0, 2, 4):
        c = int(h[i : i + 2], 16) / 255
        out.append(c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4)
    return (*out, a)


def mix_hex(a, b, t):
    pa = [int(a.lstrip("#")[i : i + 2], 16) for i in (0, 2, 4)]
    pb = [int(b.lstrip("#")[i : i + 2], 16) for i in (0, 2, 4)]
    return "#" + "".join(f"{round(x + (y - x) * t):02X}" for x, y in zip(pa, pb))


def darken(hexcol, t):
    return mix_hex(hexcol, "#000000", t)


_cache = {}


def reset():
    _cache.clear()


def tame(hexcol, top=0.86):
    """Cap a kit colour's brightness so whites keep their facets under the key light."""
    r, g, b = (int(hexcol[i : i + 2], 16) / 255 for i in (1, 3, 5))
    v = max(r, g, b)
    if v <= top:
        return hexcol
    k = top / v
    return "#%02X%02X%02X" % tuple(round(c * k * 255) for c in (r, g, b))


def flat(name, hexcol, rough=0.62, spec=0.35, sheen=0.0):
    key = (name, hexcol, rough, spec, sheen)
    if key in _cache:
        return _cache[key]
    m = bpy.data.materials.new(f"{name}:{hexcol}")
    p = m.node_tree.nodes["Principled BSDF"]
    p.inputs["Base Color"].default_value = linear(hexcol)
    p.inputs["Roughness"].default_value = rough
    p.inputs["Specular IOR Level"].default_value = spec
    if sheen:
        p.inputs["Sheen Weight"].default_value = sheen
    _cache[key] = m
    return m


def skin(hexcol):
    m = flat("skin", tame(hexcol, 0.8), rough=0.7, spec=0.2)
    return m


def glossy(name, hexcol):
    return flat(name, hexcol, rough=0.18, spec=0.6)


def glass(hexcol):
    key = ("glass", hexcol)
    if key in _cache:
        return _cache[key]
    m = bpy.data.materials.new(f"glass:{hexcol}")
    p = m.node_tree.nodes["Principled BSDF"]
    p.inputs["Base Color"].default_value = linear(hexcol)
    p.inputs["Roughness"].default_value = 0.08
    p.inputs["Specular IOR Level"].default_value = 0.8
    p.inputs["Alpha"].default_value = 0.38
    _cache[key] = m
    return m


def patterned(name, base_hex, trim_hex, pattern, scale=1.0, spec=0.3, sheen=0.15, rough=0.6):
    """Shirt material: the pattern is computed from object coordinates, so no mask textures are needed.

    The torso object's origin is at the waist, X to the player's left, Z up. Patterns read on the front
    and back alike: stripes and pinstripes run vertically, hoops horizontally, halves split at X = 0, the
    sash runs from the left shoulder to the right hip.
    """
    key = ("pat", name, base_hex, trim_hex, pattern, scale, spec, sheen, rough)
    if key in _cache:
        return _cache[key]
    m = bpy.data.materials.new(f"{name}:{pattern}:{base_hex}:{trim_hex}")
    nt = m.node_tree
    p = nt.nodes["Principled BSDF"]
    p.inputs["Roughness"].default_value = rough
    p.inputs["Specular IOR Level"].default_value = spec
    p.inputs["Sheen Weight"].default_value = sheen
    if pattern == "plain":
        p.inputs["Base Color"].default_value = linear(base_hex)
        _cache[key] = m
        return m
    n, l = nt.nodes, nt.links
    tc = n.new("ShaderNodeTexCoord")
    sep = n.new("ShaderNodeSeparateXYZ")
    l.new(tc.outputs["Object"], sep.inputs[0])
    x, z = sep.outputs["X"], sep.outputs["Z"]

    def math(op, a, b=None, clamp=False):
        node = n.new("ShaderNodeMath")
        node.operation = op
        node.use_clamp = clamp
        for i, v in enumerate((a, b)):
            if v is None:
                continue
            if isinstance(v, (int, float)):
                node.inputs[i].default_value = v
            else:
                l.new(v, node.inputs[i])
        return node.outputs[0]

    s = scale
    if pattern in ("stripes", "pinstripe"):
        period, width = (0.085 * s, 0.5) if pattern == "stripes" else (0.032 * s, 0.16)
        fac = math("LESS_THAN", math("FRACT", math("DIVIDE", math("ADD", x, period * 0.25), period)), width)
    elif pattern == "hoops":
        period = 0.11 * s
        fac = math("LESS_THAN", math("FRACT", math("DIVIDE", z, period)), 0.45)
    elif pattern == "halves":
        fac = math("GREATER_THAN", x, 0.0)
    elif pattern == "sash":
        # Band around the line x = z - 0.13: high on the left shoulder, low on the right hip.
        d = math("ABSOLUTE", math("SUBTRACT", x, math("SUBTRACT", z, 0.13 * s)))
        fac = math("LESS_THAN", d, 0.055 * s)
    else:
        fac = 0.0
    mix = n.new("ShaderNodeMix")
    mix.data_type = "RGBA"
    l.new(fac, mix.inputs["Factor"])
    mix.inputs["A"].default_value = linear(base_hex)
    mix.inputs["B"].default_value = linear(trim_hex)
    l.new(mix.outputs["Result"], p.inputs["Base Color"])
    _cache[key] = m
    return m
