"""Render players from RenderSpecs (packages/contracts/src/appearance.ts).

    blender -b --factory-startup -P assets/players/render.py -- jobs.json out/ [--preview]
    blender -b --factory-startup -P assets/players/render.py -- --list

jobs.json: {"jobs": [{"out": "name", "specs": [RenderSpec, ...], "shot"?: Shot}]}
One spec renders one player. Several specs render a line-up (a squad sheet) side by side, framed
with the first spec's shot (or `shot`), pose and background per player.
"""
import json
import os
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import bpy  # noqa: E402
from mathutils import Vector  # noqa: E402

from pack import catalog, poses, scene  # noqa: E402
from pack.base import BaseCharacter  # noqa: E402
from pack.kit import KitCharacter  # noqa: E402
from pack.character import Character  # noqa: E402

HERE = os.path.dirname(os.path.abspath(__file__))
VERSION = open(os.path.join(HERE, "VERSION")).read().strip()
SPACING = 0.95


def bounds(objs):
    lo = Vector((1e9, 1e9, 1e9))
    hi = Vector((-1e9, -1e9, -1e9))
    for ob in objs:
        if ob.type not in ("MESH", "FONT"):
            continue
        for corner in ob.bound_box:
            w = ob.matrix_world @ Vector(corner)
            lo = Vector(map(min, lo, w))
            hi = Vector(map(max, hi, w))
    return lo, hi


def frame(shot, chars, objs):
    lo, hi = bounds(objs)
    top = hi.z
    jz = lambda n: min(c.joints[n].matrix_world.translation.z for c in chars)  # noqa: E731
    xs = (lo.x, hi.x)
    cx = (xs[0] + xs[1]) / 2
    half = (xs[1] - xs[0]) / 2 + 0.06
    if shot == "headshot":
        return dict(lo=jz("neck") - 0.07, hi=top + 0.035, x_extent=0.0, cx=cx)
    if shot == "half-body":
        return dict(lo=jz("pelvis") - 0.06, hi=top + 0.05, x_extent=half, cx=cx)
    if shot == "card":
        return dict(lo=jz("pelvis") - 0.24, hi=top + 0.13, x_extent=half, cx=cx)
    if shot == "three-quarter":
        return dict(lo=jz("knee.L") - 0.02, hi=top + 0.08, x_extent=half, cx=cx)
    if shot == "sheet-heads":
        return dict(lo=jz("neck") - 0.1, hi=top + 0.03, x_extent=half, cx=cx)
    if shot == "sheet":
        return dict(lo=-0.06, hi=top + 0.06, x_extent=half, cx=cx)
    if shot == "full-body":
        return dict(lo=-scene.FULL_BODY_FRAME * 0.06, hi=None, x_extent=half, cx=cx, fixed_height=scene.FULL_BODY_FRAME)
    raise ValueError(shot)


def run_job(job, outdir, preview):
    specs = job["specs"]
    shot = job.get("shot") or specs[0]["shot"]
    background = specs[0].get("background", "transparent")
    for spec in specs:
        spec["shot"] = spec.get("shot") or shot
    scene.reset()
    scene.settings(shot, preview=preview, transparent=background == "transparent")
    chars = []
    n = len(specs)
    for i, spec in enumerate(specs):
        if spec.get("assetPack") and spec["assetPack"].split(".")[0] != VERSION.split(".")[0]:
            raise ValueError(f"spec wants asset pack {spec['assetPack']}, this is {VERSION}")
        catalog.check(spec)
        x = (i - (n - 1) / 2) * SPACING
        use_base = os.environ.get("PACK_BASE", "1") != "0" and spec["appearance"].get("body") != "female"
        body = spec["appearance"].get("body", "male")
        if use_base and os.environ.get("PACK_KIT", "1") != "0" and KitCharacter.available(body):
            cls = KitCharacter
        else:
            cls = BaseCharacter if use_base else Character
        ch = cls(spec, offset=(x, 0.0)).build()
        poses.apply(ch, spec["pose"])
        chars.append(ch)
    bpy.context.view_layer.update()
    for name in filter(None, os.environ.get("PACK_HIDE", "").split(",")):  # debugging aid
        for o in bpy.context.scene.objects:
            if o.name.split(".")[0] == name:
                o.hide_render = True
    objs = [o for o in bpy.context.scene.objects]
    f = frame(shot, chars, objs)
    fixed = f.pop("fixed_height", None)
    cam, target, az = scene.camera(shot, f["lo"], f["hi"] if f["hi"] is not None else f["lo"] + fixed, f["x_extent"], cx=f["cx"], fixed_height=fixed)
    scene.lights(target, az)
    scene.backdrop(background, target)
    path = os.path.join(outdir, f"{job['out']}.png")
    bpy.context.scene.render.filepath = path
    t0 = time.time()
    bpy.ops.render.render(write_still=True)
    print(f"[players] {path} ({time.time() - t0:.1f}s)", flush=True)


def main():
    argv = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
    if "--list" in argv:
        print(json.dumps({"assetPack": VERSION, **catalog.supported()}))
        return
    preview = "review" if "--review" in argv else ("--preview" in argv)
    args = [a for a in argv if not a.startswith("--")]
    jobs_path, outdir = args[0], args[1]
    os.makedirs(outdir, exist_ok=True)
    with open(jobs_path) as fh:
        jobs = json.load(fh)["jobs"]
    for job in jobs:
        run_job(job, outdir, preview)


main()
