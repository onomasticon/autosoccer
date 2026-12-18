/**
 * The three.js preview. Templates (parsed GLBs) are loaded once per file and never mutated; each player gets a
 * skeleton clone, its own materials and kit texture, and hair/beard meshes rebound to its skeleton by bone name.
 * Edits update morph influences, colours and rig transforms in place; only module or base swaps rebuild.
 */

import {
  type Body,
  type CharacterRecord,
  kitAtlas,
  kitPreset,
  materialTints,
  type Row,
  resolveRow,
  rowWeights,
  sourceFiles,
} from "@autosoccer/characters";
import {
  type Bone,
  Box3,
  Color,
  DataTexture,
  DirectionalLight,
  HemisphereLight,
  LinearFilter,
  LinearMipmapLinearFilter,
  type Material,
  type Mesh,
  type MeshStandardMaterial,
  NeutralToneMapping,
  type Object3D,
  PerspectiveCamera,
  Scene,
  Skeleton,
  type SkinnedMesh,
  SRGBColorSpace,
  type Texture,
  TextureLoader,
  Vector3,
  WebGLRenderer,
} from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { type GLTF, GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import * as SkeletonUtils from "three/addons/utils/SkeletonUtils.js";

const loader = new GLTFLoader();
const templates = new Map<string, Promise<GLTF>>();
export const assetUrl = (body: Body, file: string) => `${import.meta.env.BASE_URL}${body}/${file}`;
function template(body: Body, file: string) {
  const url = assetUrl(body, file);
  if (!templates.has(url)) templates.set(url, loader.loadAsync(url));
  return templates.get(url)!;
}

/** GLTFLoader strips characters such as ':' from node names (mixamorig:Head -> mixamorigHead). */
const sanitize = (name: string) => name.replace(/\s/g, "_").replace(/[[\].:/]/g, "");

function skinnedMeshes(root: Object3D): SkinnedMesh[] {
  const out: SkinnedMesh[] = [];
  root.traverse((o) => {
    if ((o as SkinnedMesh).isSkinnedMesh) out.push(o as SkinnedMesh);
  });
  return out;
}

const textureLoader = new TextureLoader();

class Player {
  readonly root: Object3D;
  private rig: Object3D;
  private bones = new Map<string, Bone>();
  private rest = new Map<Object3D, { p: Vector3; s: Vector3 }>();
  private base: SkinnedMesh[];
  private modules: { hair: SkinnedMesh[]; beard: SkinnedMesh[] } = { hair: [], beard: [] };
  private moduleFiles = { hair: null as string | null, beard: null as string | null };
  private materials = new Map<string, MeshStandardMaterial>();
  private kitKey = "";
  private kitTexture: Texture | null = null;

  constructor(
    readonly body: Body,
    readonly baseFile: string,
    gltf: GLTF,
  ) {
    this.root = SkeletonUtils.clone(gltf.scene);
    this.rig = this.root.children[0]!;
    this.root.traverse((o) => {
      if ((o as Bone).isBone) this.bones.set(o.name, o as Bone);
    });
    for (const o of [this.rig, ...this.bones.values()]) this.rest.set(o, { p: o.position.clone(), s: o.scale.clone() });
    this.base = skinnedMeshes(this.root);
    for (const m of this.base) this.own(m);
  }

  /** Give a mesh this player's copies of its materials (one copy per material name). */
  private own(mesh: Mesh) {
    const swap = (mat: Material) => {
      const name = mat.name;
      if (!this.materials.has(name)) this.materials.set(name, (mat as MeshStandardMaterial).clone());
      return this.materials.get(name)!;
    };
    mesh.material = Array.isArray(mesh.material) ? mesh.material.map(swap) : swap(mesh.material);
  }

  private async setModule(kind: "hair" | "beard", file: string | null) {
    if (this.moduleFiles[kind] === file) return;
    for (const m of this.modules[kind]) m.removeFromParent();
    this.modules[kind] = [];
    this.moduleFiles[kind] = file;
    if (!file) return;
    const gltf = await template(this.body, file);
    if (this.moduleFiles[kind] !== file) return; // superseded while loading
    const parent = this.base[0]!.parent!;
    for (const src of skinnedMeshes(gltf.scene)) {
      const bones = src.skeleton.bones.map((b) => {
        const mine = this.bones.get(b.name);
        if (!mine) throw new Error(`Module bone ${b.name} not in the player's rig`);
        return mine;
      });
      const mesh = src.clone() as SkinnedMesh;
      mesh.bind(new Skeleton(bones, src.skeleton.boneInverses), src.bindMatrix);
      this.own(mesh);
      parent.add(mesh);
      this.modules[kind].push(mesh);
    }
  }

  async apply(rec: CharacterRecord) {
    const row = resolveRow(rec);
    const files = sourceFiles(this.body, row);
    await Promise.all([this.setModule("hair", files.hair), this.setModule("beard", files.beard)]);
    this.pose(row);
    this.morphs(row);
    this.colours(rec, row);
    return row;
  }

  /** From rest each time: root scale once on the rig, shoulder offset on both upper-arm bones (native Y). */
  private pose(row: Row) {
    for (const [o, r] of this.rest) {
      o.position.copy(r.p);
      o.scale.copy(r.s);
    }
    this.rig.scale.setScalar(row.runtimeBody.rootScale);
    for (const side of ["Left", "Right"]) {
      const arm = this.bones.get(sanitize(`mixamorig:${side}Arm`));
      if (arm) arm.position.y += row.runtimeBody.armLocalYDelta;
    }
  }

  private morphs(row: Row) {
    const w = rowWeights(row);
    for (const m of [...this.base, ...this.modules.hair, ...this.modules.beard]) {
      const dict = m.morphTargetDictionary;
      const inf = m.morphTargetInfluences;
      if (!dict || !inf) continue;
      inf.fill(0); // clears weights left from the previous state
      for (const [name, i] of Object.entries(dict)) inf[i] = w[name] ?? 0;
    }
  }

  private colours(rec: CharacterRecord, row: Row) {
    const preset = kitPreset(rec.assignment.kit);
    const tints = materialTints(this.body, row, preset[6]);
    for (const [name, mat] of this.materials) {
      const t = tints[name];
      if (t) mat.color.setRGB(t[0], t[1], t[2]); // linear values, as glTF baseColorFactor
    }
    const uniform = this.materials.get("V13 Uniform");
    const { kit, number } = rec.assignment;
    const key = JSON.stringify([kit, number]);
    if (!uniform || key === this.kitKey) return;
    this.kitKey = key;
    let tex: Texture;
    if ("preset" in kit && number === preset[3]) {
      tex = textureLoader.load(assetUrl(this.body, `kit-${kit.preset}.png`));
    } else {
      const a = kitAtlas(this.body, preset, number);
      tex = new DataTexture(a.data, a.width, a.height);
      tex.generateMipmaps = true;
      tex.needsUpdate = true;
    }
    tex.flipY = false;
    tex.colorSpace = SRGBColorSpace;
    tex.magFilter = LinearFilter;
    tex.minFilter = LinearMipmapLinearFilter;
    tex.anisotropy = 8;
    this.kitTexture?.dispose();
    this.kitTexture = tex;
    uniform.map = tex;
    uniform.needsUpdate = true;
  }

  headWorld(out = new Vector3()) {
    const head = this.bones.get(sanitize("mixamorig:Head"));
    return head ? head.getWorldPosition(out) : out.set(0, 1.6, 0);
  }

  dispose() {
    this.root.removeFromParent();
    for (const m of this.materials.values()) m.dispose();
    this.kitTexture?.dispose();
  }
}

export type Framing = "full" | "back" | "face";

export class Viewer {
  private renderer: WebGLRenderer;
  private scene = new Scene();
  private camera = new PerspectiveCamera(28, 1, 0.05, 50);
  private controls: OrbitControls;
  private players: (Player | null)[] = [null, null];
  private pending: Promise<unknown>[] = [Promise.resolve(), Promise.resolve()];
  private framing: Framing = "full";
  private ro: ResizeObserver;

  constructor(private host: HTMLElement) {
    this.renderer = new WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.outputColorSpace = SRGBColorSpace;
    this.renderer.toneMapping = NeutralToneMapping;
    host.appendChild(this.renderer.domElement);
    this.scene.background = new Color("#5d6372");
    // Neutral studio light: soft sky fill, a key from front-left, a rim from behind.
    this.scene.add(new HemisphereLight("#ffffff", "#3a3f4c", 1.6));
    const key = new DirectionalLight("#ffffff", 2.4);
    key.position.set(-2, 3, 3);
    const fill = new DirectionalLight("#dfe6ff", 0.7);
    fill.position.set(3, 1.5, 2);
    const rim = new DirectionalLight("#ffffff", 1.2);
    rim.position.set(1, 2.5, -3);
    this.scene.add(key, fill, rim);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(host);
    this.resize();
    this.renderer.setAnimationLoop(() => {
      this.controls.update();
      this.renderer.render(this.scene, this.camera);
    });
  }

  private resize() {
    const { clientWidth: w, clientHeight: h } = this.host;
    if (!w || !h) return;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  /** Show a record in slot 0 (main) or 1 (comparison); null clears the slot. Calls are serialised per slot. */
  show(slot: 0 | 1, rec: CharacterRecord | null): Promise<Row | null> {
    const run = this.pending[slot]!.catch(() => {}).then(async () => {
      const current = this.players[slot];
      if (!rec) {
        current?.dispose();
        this.players[slot] = null;
        this.layout();
        return null;
      }
      const body = rec.identity.body;
      const baseFile = sourceFiles(body, resolveRow(rec)).base;
      let p = current;
      if (!p || p.body !== body || p.baseFile !== baseFile) {
        const gltf = await template(body, baseFile);
        p = new Player(body, baseFile, gltf);
        current?.dispose();
        this.players[slot] = p;
        this.scene.add(p.root);
        this.layout();
      }
      return p.apply(rec);
    });
    this.pending[slot] = run;
    return run;
  }

  private layout() {
    const both = this.players[0] && this.players[1];
    // Rest pose is a T: arm span is about the player's height, so stand them a full span apart.
    this.players[0]?.root.position.set(both ? -0.58 : 0, 0, 0);
    this.players[1]?.root.position.set(0.58, 0, 0);
    this.frame(this.framing);
  }

  frame(framing: Framing = this.framing) {
    this.framing = framing;
    const shown = this.players.filter((p): p is Player => p !== null);
    if (!shown.length) return;
    const box = new Box3();
    for (const p of shown) box.expandByObject(p.root);
    const size = box.getSize(new Vector3());
    const fov = (this.camera.fov * Math.PI) / 180;
    if (framing === "face") {
      // Head and shoulders: the view is about a third of the player's height, centred just above the head bone.
      const head = shown[0]!.headWorld();
      const target = head.add(new Vector3(0, size.y * 0.09, 0));
      this.controls.target.copy(target);
      this.camera.position.copy(target).add(new Vector3(0, 0, (size.y * 0.42) / 2 / Math.tan(fov / 2)));
    } else {
      const target = box.getCenter(new Vector3());
      const fit = Math.max(size.y, size.x / this.camera.aspect) * 1.12;
      this.controls.target.copy(target);
      const dist = fit / 2 / Math.tan(fov / 2);
      this.camera.position.set(target.x, target.y + 0.05, target.z + (framing === "back" ? -dist : dist));
    }
    this.camera.updateProjectionMatrix();
    this.controls.update();
  }

  screenshot(): string {
    this.renderer.render(this.scene, this.camera);
    return this.renderer.domElement.toDataURL("image/png");
  }

  dispose() {
    this.ro.disconnect();
    this.renderer.setAnimationLoop(null);
    for (const p of this.players) p?.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
