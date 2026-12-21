"""The fixed studio: lighting rig, shot presets (cameras), backgrounds and render settings."""
import math
import os

import bpy
from mathutils import Vector

from . import geo, materials as M

# Mirrors SHOTS in packages/contracts/src/appearance.ts.
SHOTS = {
    "headshot": {"width": 1024, "height": 1024, "focal": 85, "az": 0.28},
    "half-body": {"width": 1200, "height": 1500, "focal": 70, "az": 0.3},
    "full-body": {"width": 1200, "height": 1800, "focal": 50, "az": 0.3},
    "three-quarter": {"width": 1600, "height": 1200, "focal": 50, "az": 0.52},
    "card": {"width": 900, "height": 1260, "focal": 70, "az": 0.3},
    # Internal: QA line-ups, not a contract shot.
    "sheet": {"width": 2800, "height": 1200, "focal": 50, "az": 0.0},
    "sheet-heads": {"width": 2800, "height": 640, "focal": 85, "az": 0.25},
}
FULL_BODY_FRAME = 1.95  # metres of frame height on full-body shots: fixed, so height differences show

CANVAS = "#FDFAF7"
STUDIO_WALL = "#6E7584"  # cool light grey, as in the concept sheet: white kit and pale skin still read
VIOLET = "#6552DD"


def reset():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    M.reset()


def settings(shot, preview=False, transparent=True):
    s = bpy.context.scene
    s.render.engine = "CYCLES"
    s.cycles.device = "CPU"
    s.cycles.samples = 24 if preview == True else (48 if preview == "review" else 128)  # noqa: E712
    s.cycles.seed = 0
    s.cycles.use_animated_seed = False
    s.cycles.use_denoising = True
    s.cycles.denoiser = "OPENIMAGEDENOISE"
    s.cycles.max_bounces = 6
    # Standard, not AgX/Filmic: kit and skin hex values must come out as the brand defines them.
    s.view_settings.view_transform = "Standard"
    try:
        s.view_settings.look = os.environ.get("PACK_LOOK", "Medium High Contrast")
    except TypeError:
        s.view_settings.look = "None"
    s.view_settings.exposure = float(os.environ.get("PACK_EXPOSURE", "-1.3"))  # measured: kit colours matched the reference here
    sh = SHOTS[shot]
    s.render.resolution_x, s.render.resolution_y = sh["width"], sh["height"]
    s.render.resolution_percentage = 50 if preview == True else 100  # noqa: E712
    s.render.film_transparent = transparent
    s.render.image_settings.file_format = "PNG"
    s.render.image_settings.color_mode = "RGBA" if transparent else "RGB"
    s.render.image_settings.color_depth = "16"
    world = bpy.data.worlds.new("studio")
    s.world = world
    bg = world.node_tree.nodes["Background"]
    bg.inputs["Color"].default_value = M.linear("#9A99A6")
    bg.inputs["Strength"].default_value = 0.12


def area(name, loc, target, energy, size, color="#FFFFFF", temp=None):
    ld = bpy.data.lights.new(name, "AREA")
    ld.energy = energy
    ld.size = size
    ld.shape = "DISK"
    if temp:
        ld.use_temperature = True
        ld.temperature = temp
    else:
        ld.color = M.linear(color)[:3]
    ob = bpy.data.objects.new(name, ld)
    bpy.context.scene.collection.objects.link(ob)
    ob.location = loc
    d = Vector(target) - Vector(loc)
    ob.rotation_euler = d.to_track_quat("-Z", "Y").to_euler()
    return ob


def lights(center, az):
    """Key 45° camera-left and 30° up (warm); neutral fill camera-right at about a third; cool rim behind."""
    c = Vector(center)

    def at(angle, elev, dist):
        return c + Vector((math.sin(angle) * math.cos(elev), -math.cos(angle) * math.cos(elev), math.sin(elev))) * dist

    area("key", at(az - math.radians(45), math.radians(30), 4.0), c, 720, 0.7, temp=5000)
    area("fill", at(az + math.radians(55), math.radians(10), 4.0), c, 150, 3.5, temp=7000)
    area("rim", at(az + math.radians(165), math.radians(30), 3.5), c + Vector((0, 0, 0.3)), 520, 0.8, temp=8200)


def camera(shot, lo, hi, x_extent, cx=0.0, az=None, fixed_height=None):
    """Frame world heights lo..hi (and x half-width x_extent) with the shot's lens; level camera."""
    sh = SHOTS[shot]
    az = sh["az"] if az is None else az
    aspect = sh["width"] / sh["height"]
    cd = bpy.data.cameras.new("cam")
    cd.lens = sh["focal"]
    cd.sensor_fit = "VERTICAL"
    cd.sensor_height = 24.0
    ob = bpy.data.objects.new("cam", cd)
    bpy.context.scene.collection.objects.link(ob)
    bpy.context.scene.camera = ob
    h = fixed_height if fixed_height else max(hi - lo, (2 * x_extent) / aspect)
    mid = (lo + h / 2) if fixed_height else (lo + hi) / 2
    dist = (h / 2) * sh["focal"] / 12.0
    target = Vector((cx, 0, mid))
    ob.location = target + Vector((math.sin(az), -math.cos(az), 0)) * dist
    ob.rotation_euler = (target - ob.location).to_track_quat("-Z", "Y").to_euler()
    cd.clip_end = dist * 4
    return ob, target, az


def backdrop(kind, cam_target):
    if kind == "transparent":
        v = [(-5, -5, 0), (5, -5, 0), (5, 5, 0), (-5, 5, 0)]
        ob = geo.mesh_object("floor", [Vector(p) for p in v], [(0, 1, 2, 3)], M.flat("floor", "#FFFFFF"))
        ob.is_shadow_catcher = True
        return
    if kind == "studio":
        # A flat canvas wall (emissive, so coloured lights never tint it) and a lit floor that
        # takes the contact shadows.
        wall = bpy.data.materials.new("canvas-wall")
        nt = wall.node_tree
        nt.nodes.remove(nt.nodes["Principled BSDF"])
        em = nt.nodes.new("ShaderNodeEmission")
        em.inputs["Color"].default_value = M.linear(STUDIO_WALL)
        em.inputs["Strength"].default_value = 1.2
        nt.links.new(em.outputs[0], nt.nodes["Material Output"].inputs["Surface"])
        geo.mesh_object("wall", [Vector(p) for p in ((-20, 4, -1), (20, 4, -1), (20, 4, 20), (-20, 4, 20))], [(0, 1, 2, 3)], wall)
        floor = M.flat("floor", "#5E6472", rough=1.0, spec=0.0)
        geo.mesh_object("floor", [Vector(p) for p in ((-20, -20, 0), (20, -20, 0), (20, 4, 0), (-20, 4, 0))], [(0, 1, 2, 3)], floor)
        return
    if kind == "pitch":
        grass = M.patterned("grass", "#3E9B4F", "#47A957", "stripes", scale=14.0)
        v = [(-30, -30, 0), (30, -30, 0), (30, 30, 0), (-30, 30, 0)]
        geo.mesh_object("pitch", [Vector(p) for p in v], [(0, 1, 2, 3)], grass)
        wall = [(-30, 12, 0), (30, 12, 0), (30, 12, 8), (-30, 12, 8)]
        geo.mesh_object("stand", [Vector(p) for p in wall], [(0, 1, 2, 3)], M.flat("stand", "#2D2B55", rough=1.0))
        cam = bpy.context.scene.camera
        cam.data.dof.use_dof = True
        cam.data.dof.focus_distance = (cam.location - cam_target).length
        cam.data.dof.aperture_fstop = 2.0
        return
    raise ValueError(f"unknown background {kind}")
