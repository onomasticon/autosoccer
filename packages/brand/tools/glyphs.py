import sys, json
from fontTools.ttLib import TTFont
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen
D = sys.argv[1]; OUT = sys.argv[2]
FACES = {"condensed-italic": "BarlowCondensed-ExtraBoldItalic", "condensed": "BarlowCondensed-Bold", "semi-black": "BarlowSemiCondensed-Black"}
CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789&'.- "
out = {}
for key, name in FACES.items():
    f = TTFont(f"{D}/{name}.ttf"); gs = f.getGlyphSet(); cmap = f.getBestCmap(); upm = f["head"].unitsPerEm
    os2 = f["OS/2"]; cap = getattr(os2, "sCapHeight", 700) or 700
    glyphs = {}
    for ch in CHARS:
        g = cmap.get(ord(ch))
        if g is None: continue
        pen = SVGPathPen(gs, ntos=lambda v: ("%.1f" % v).rstrip("0").rstrip("."))
        # Flip y: font units with the baseline at 0 and cap height up -> SVG y down, scaled to cap height 100.
        s = 100 / cap
        tp = TransformPen(pen, (s, 0, 0, -s, 0, 0))
        gs[g].draw(tp)
        glyphs[ch] = {"a": round(gs[g].width * s, 1), "d": pen.getCommands()}
    out[key] = {"capHeight": 100, "glyphs": glyphs}
with open(OUT, "w") as fh:
    fh.write("// Generated from Barlow (SIL Open Font License 1.1, see ../fonts/OFL.txt) by tools/glyphs.py.\n")
    fh.write("// Outlines are scaled so cap height is 100 units, baseline at y=0 (y grows downward).\n")
    fh.write("export const GLYPHS = " + json.dumps(out, separators=(",", ":")) + " as const;\n")
print({k: len(v["glyphs"]) for k, v in out.items()})
