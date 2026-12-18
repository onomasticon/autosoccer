// Node reference for this specific set of Blender exports, not a general glTF importer.
import fs from 'node:fs';
import assert from 'node:assert/strict';
import {createGenerator} from './generator.mjs';
const load=f=>fs.readFileSync(new URL('../assets/'+f,import.meta.url));
const json=f=>JSON.parse(load(f+'.json'));
export const kits=Object.entries(json('Kits'));
export function setup(body){
 assert(['male','female'].includes(body));
 const config=json(body+'/config');
 return {config,controls:json(body+'/controls'),modules:json(body+'/modules'),...createGenerator(config)};
}
export function unpack(raw){
 assert.equal(raw.toString('ascii',0,4),'glTF');
 assert.equal(raw.readUInt32LE(8),raw.length);
 const end=20+raw.readUInt32LE(12);
 return [JSON.parse(raw.toString('utf8',20,end)),raw.subarray(end+8)];
}
function pack(g,bin){
 g.buffers[0].byteLength=bin.length;
 const j=Buffer.from(JSON.stringify(g)),pad=Buffer.alloc((-j.length)&3,32);
 const header=Buffer.alloc(20),chunk=Buffer.alloc(8);
 header.write('glTF');header.writeUInt32LE(2,4);
 header.writeUInt32LE(28+j.length+pad.length+bin.length,8);
 header.writeUInt32LE(j.length+pad.length,12);header.write('JSON',16);
 chunk.writeUInt32LE(bin.length);chunk.write('BIN',4);
 return Buffer.concat([header,j,pad,chunk,bin]);
}
function bindBytes(g,bin){
 const a=g.accessors[g.skins[0].inverseBindMatrices],v=g.bufferViews[a.bufferView];
 const start=(v.byteOffset||0)+(a.byteOffset||0);
 return bin.subarray(start,start+a.count*64);
}
function merge(g,bin,m,bytes){
 // Joint indices can be reused because every module is exported from the same rest rig.
 assert.deepEqual(m.skins[0].joints,g.skins[0].joints);
 for(const i of m.skins[0].joints)assert.deepEqual(m.nodes[i],g.nodes[i]);
 assert.ok(bindBytes(g,bin).equals(bindBytes(m,bytes)));
 assert(!m.images && !m.textures && m.meshes.length===1);
 const va=g.bufferViews.length,aa=g.accessors.length,ma=g.materials.length;
 for(const v of m.bufferViews)v.byteOffset=(v.byteOffset||0)+bin.length;
 for(const a of m.accessors){
  if(a.bufferView!=null)a.bufferView+=va;
  if(a.sparse){a.sparse.indices.bufferView+=va;a.sparse.values.bufferView+=va}
 }
 const mesh=m.meshes[0];
 for(const p of mesh.primitives){
  p.material+=ma;if(p.indices!=null)p.indices+=aa;
  for(const group of [p.attributes,...(p.targets||[])])for(const k in group)group[k]+=aa;
 }
 g.bufferViews.push(...m.bufferViews);g.accessors.push(...m.accessors);g.materials.push(...m.materials);
 const node=m.nodes.find(n=>n.mesh===0);node.mesh=g.meshes.length;node.skin=0;
 g.nodes[g.scenes[0].nodes[0]].children.push(g.nodes.length);g.nodes.push(node);g.meshes.push(mesh);
 g.extensionsUsed=[...new Set([...(g.extensionsUsed||[]),...(m.extensionsUsed||[])])];
 return Buffer.concat([bin,bytes]);
}
export function assemble(body,row,kit=0,png){
 const {controls,modules}=setup(body),props=row.properties;
 assert(Number.isInteger(kit)&&kits[kit]);
 const preset=kits[kit][1],keeper=preset[2]==='Goalkeeper';
 assert.equal(keeper,row.role==='GK','Match the kit to the role');
 const read=name=>unpack(load(body+'/'+name));
 let [g,bin]=read(keeper?'keeper.glb':'outfield.glb');
 for(const [key,id] of [['Hair',props['Hair style']],['Beard',props['Facial hair']]]){
  assert(Number.isInteger(id)&&id>=0&&id<modules[key].length);
  if(id)bin=merge(g,bin,...read(modules[key][id]));
 }
 const weights={...row.weights,...row.runtimeBody.weights};
 for(const k in weights)assert(g.meshes[0].extras.targetNames.includes(k),k);
 for(const m of g.meshes)m.weights=m.extras.targetNames.map(k=>weights[k]??0);
 const rig=g.nodes[g.scenes[0].nodes[0]];
 rig.scale=Array(3).fill(row.runtimeBody.rootScale);
 for(const side of ['Left','Right']){
  const arm=g.nodes.find(n=>n.name==='mixamorig:'+side+'Arm');
  arm.translation[1]+=row.runtimeBody.armLocalYDelta;
 }
 const hair=props['Hair colour'],brow=props['Brow colour']||hair;
 const beard=controls.hairColours[(props['Beard colour']||brow)-1].AS_Hair;
 const skin=controls.skinTones[props['Skin tone']-1].AS_Skin;
 const tint={...controls.hairColours[hair-1],AS_Brows:controls.hairColours[brow-1].AS_Brows,
  AS_Skin:skin,AS_Beard:beard,AS_Stubble:skin.map((v,i)=>.36*v+.64*beard[i]),
  'Keeper gloves':preset[6].match(/../g).map(h=>parseInt(h,16)/255).map(c=>c<=.04045?c/12.92:((c+.055)/1.055)**2.4)};
 for(const m of g.materials){
  const p=m.pbrMetallicRoughness;
  if(tint[m.name])p.baseColorFactor=[...tint[m.name],1];
  if(m.name==='V13 Uniform'){
   const im=g.images[g.textures[p.baseColorTexture.index].source];
   const image=png??load(body+'/kit-'+kit+'.png');
   assert(image.readUInt32BE(0)===0x89504e47);
   im.mimeType='image/png';im.bufferView=g.bufferViews.length;
   g.bufferViews.push({buffer:0,byteOffset:bin.length,byteLength:image.length});
   bin=Buffer.concat([bin,image,Buffer.alloc((-image.length)&3)]);
  }
 }
 return pack(g,bin);
}
