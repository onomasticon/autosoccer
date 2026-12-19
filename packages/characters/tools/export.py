"""Run with Blender 4.3 in background mode. Writes both body sets."""
from pathlib import Path
import bpy,json,struct
root=Path(__file__).resolve().parents[1]
def save(path,mesh):
 bpy.ops.object.select_all(action='DESELECT')
 for q in [mesh,o.parent]:q.select_set(True)
 bpy.context.view_layer.objects.active=mesh
 bpy.ops.export_scene.gltf(filepath=str(path),export_format='GLB',use_selection=True,export_morph=True,export_morph_normal=True,export_animations=False,export_try_sparse_sk=True,export_try_omit_sparse_sk=True)
 raw=path.read_bytes()
 g=json.loads(raw[20:20+struct.unpack_from('<I',raw,12)[0]])
 assert len(g['meshes'])==1 and len(g['skins'])==1
 assert not any(g['meshes'][0].get('weights',[]))
for body in ['male','female']:
 D=root/'assets'/body
 bpy.ops.wm.open_mainfile(filepath=str(root/'blender'/f'auto-soccer-{body}-kits-v13.blend'),use_scripts=False)
 ns={'__name__':'__main__'};exec(bpy.data.texts['Run V13 kits.py'].as_string(),ns)
 s=bpy.context.scene
 o=bpy.data.objects[body.title()+'_Player_Customizable']
 for key in ['Height','Build','Shoulder width','Muscularity','Hair style','Facial hair']:o[key]=0
 for k in list(o.data.shape_keys.key_blocks)[1:]:
  if not k.name.startswith('Body_'):k.value=0
 o.update_tag();bpy.context.view_layer.update()
 for group,num in [('outfield',0),('keeper',2)]:
  s.k13_preset=list(ns['presets'])[num]
  bpy.ops.as13.kit(mode='Preset')
  save(D/(group+'.glb'),o)
 for prefix,key in [('Hair_','Hair style'),('Beard_','Facial hair')]:
  for q in sorted([q for q in s.objects if q.name.startswith(prefix)],key=lambda q:q.name):
   o[key]=int(q.name.split('_')[1]);o.update_tag();bpy.context.view_layer.update()
   save(D/(q.name+'.glb'),q)
  o[key]=0;o.update_tag();bpy.context.view_layer.update()
