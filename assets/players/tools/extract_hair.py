"""Lift the generated base's sculpted hair off male.fbx as a hair module fitted to the modular head.

    blender -b --factory-startup -P assets/players/tools/extract_hair.py -- <modular.blend> <out.blend>

Both files share the rig's native coordinates, so the hair is cut in place, then pushed just outside the
new head's surface (and its edge pulled onto the scalp) so the skull never shows through or pokes out.
"""
import os
import sys

import bpy
import bmesh
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree

HERE = os.path.dirname(os.path.abspath(__file__))
FBX = os.path.join(os.path.dirname(HERE), "base", "male.fbx")
HAIR = (0.33, 0.20, 0.15)
DARK = (0.05, 0.05, 0.06)
SKIN = (0.88, 0.55, 0.35)
args = sys.argv[sys.argv.index("--") + 1 :]
modular, out = args[0], args[1]

bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.fbx(filepath=FBX)
arm = next(o for o in bpy.context.scene.objects if o.type == "ARMATURE")
body = next(o for o in bpy.context.scene.objects if o.type == "MESH")
arm.animation_data_clear()
for pb in arm.pose.bones:
    pb.matrix_basis.identity()
bpy.context.view_layer.update()

with bpy.data.libraries.load(modular) as (src, dst):
    dst.objects = ["Male_Head_Modular_RigFit"]
head = dst.objects[0]
bpy.context.scene.collection.objects.link(head)
bpy.context.view_layer.update()
hw = head.matrix_world
tree = BVHTree.FromPolygons([hw @ v.co for v in head.data.vertices], [tuple(p.vertices) for p in head.data.polygons])

img = next(n.image for n in body.data.materials[0].node_tree.nodes if n.type == "TEX_IMAGE")
W, H = img.size
px = np.array(img.pixels[:], dtype=np.float32).reshape(H, W, 4)[:, :, :3]
anchors = np.array([HAIR, DARK, SKIN])
mw = body.matrix_world
uv = body.data.uv_layers.active.data
keep = []
for p in body.data.polygons:
    c = sum((uv[i].uv for i in p.loop_indices), Vector((0, 0))) / p.loop_total
    col = px[min(H - 1, int(c.y * H)), min(W - 1, int(c.x * W))]
    k = int(np.argmin(((anchors - col) ** 2).sum(-1)))
    w = mw @ p.center
    # Hair-painted faces above the brows and off the face, plus everything over the crown (all hair on this base).
    if (k in (0, 1) and w.z > 0.86 and (w.z > 0.893 or w.y > -0.035)) or w.z > 0.925:
        keep.append(p.index)

# Cut the hair out as its own object, in world (rig-native) coordinates.
bm = bmesh.new()
bm.from_mesh(body.data)
bm.transform(mw)
bm.faces.ensure_lookup_table()
keepset = set(keep)
bmesh.ops.delete(bm, geom=[f for f in bm.faces if f.index not in keepset], context="FACES")
# Drop small islands (stray brow or eyelash bits that met the colour rule).
islands, seen = [], set()
for f in bm.faces:
    if f in seen:
        continue
    stack, isl = [f], []
    seen.add(f)
    while stack:
        g = stack.pop()
        isl.append(g)
        for e in g.edges:
            for h in e.link_faces:
                if h not in seen:
                    seen.add(h)
                    stack.append(h)
    islands.append(isl)
big = max(len(i) for i in islands)
bmesh.ops.delete(bm, geom=[f for i in islands if len(i) < 0.05 * big for f in i], context="FACES")
bmesh.ops.delete(bm, geom=[v for v in bm.verts if not v.link_faces], context="VERTS")

# Fit: the whole surface (faces and edges, not just vertices) at least `clear` outside the new head, the lift
# smoothed so the hair keeps its shape; the open edge pulled down onto the scalp.
clear = 0.005
edge = {v for e in bm.edges if e.is_boundary for v in e.verts}
bm.verts.index_update()
for _ in range(8):
    lift = {}
    samples = [(f.calc_center_median(), f.verts) for f in bm.faces]
    samples += [((e.verts[0].co + e.verts[1].co) / 2, e.verts) for e in bm.edges]
    samples += [(v.co.copy(), [v]) for v in bm.verts]
    for p, vs in samples:
        loc, n, _i, _d = tree.find_nearest(p)
        if loc is None:
            continue
        deficit = clear - (p - loc).dot(n)
        if deficit > 0:
            for v in vs:
                if v not in edge and deficit > lift.get(v, (0, None))[0]:
                    lift[v] = (deficit, n.copy())
    if not lift:
        break
    for v, (d, n) in lift.items():
        v.co += n * d
    # Spread each lift onto the neighbours so tufts move together instead of denting.
    for v in list(lift):
        d, n = lift[v]
        for e in v.link_edges:
            o = e.other_vert(v)
            if o not in lift and o not in edge:
                o.co += n * d * 0.5
for v in edge:
    loc, n, _i, _d = tree.find_nearest(v.co)
    if loc is not None:
        v.co = loc + n * 0.0015

me = bpy.data.meshes.new("hair:quiff")
bm.to_mesh(me)
bm.free()
me.materials.append(body.data.materials[0])
ob = bpy.data.objects.new("hair:quiff", me)
bpy.context.scene.collection.objects.link(ob)
ob.vertex_groups.new(name="mixamorig:Head").add(range(len(me.vertices)), 1.0, "REPLACE")
img.pack()
print("hair module:", len(me.vertices), "verts", len(me.polygons), "faces")
for o in list(bpy.data.objects):
    if o is not ob:
        bpy.data.objects.remove(o)
for c in (bpy.data.meshes, bpy.data.armatures):
    for d in list(c):
        if d.users == 0:
            c.remove(d)
bpy.ops.wm.save_as_mainfile(filepath=out, compress=True)
