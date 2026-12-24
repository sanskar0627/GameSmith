import { AnimationClip, Box3, Group, Mesh, Object3D, SkinnedMesh, Vector3 } from "three";
import { GLTFLoader, type GLTF } from "three/examples/jsm/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";
import { clone as cloneSkinned } from "three/examples/jsm/utils/SkeletonUtils.js";

/**
 * Models from the GameSmith asset library (CC0 packs by Kenney and
 * Quaternius, baked into the sandbox: no network needed). Find ids with the
 * search_assets tool, then:
 *
 *   const cat = await loadModel("kenney-cube-pets/animal-cat", { height: 1.2 });
 *   scene.add(cat.scene);
 *   const mixer = new AnimationMixer(cat.scene);
 *   mixer.clipAction(cat.clip("run")!).play();
 *
 * Each id is downloaded once; every call returns a fresh clone (skinned
 * meshes included, via SkeletonUtils) that shares geometry and materials.
 * Write ids as plain string literals ("pack/name"): the publish build copies
 * only the models whose ids appear in the code.
 */

export type ModelOptions = {
  /** Scale uniformly so the model is this tall (world units). */
  height?: number;
  /** Or scale so its longest side is this long. */
  fit?: number;
  /** Put the bottom at y = 0 and center x/z (default true). */
  ground?: boolean;
  castShadow?: boolean;
  receiveShadow?: boolean;
  name?: string;
};

export type Model = {
  /** Add this to the scene. Its first child is the model (scaled and centered). */
  scene: Group;
  animations: AnimationClip[];
  /** A clip by name, case-insensitive; tries each name or pattern in order. */
  clip(...names: (string | RegExp)[]): AnimationClip | undefined;
  /** Size after scaling. */
  size: Vector3;
};

const cache = new Map<string, Promise<GLTF>>();
let loader: GLTFLoader | null = null;

/** URL of a library file (works in the preview and in published builds). */
export function assetUrl(id: string, kind: "model" | "thumb" = "model"): string {
  const base = import.meta.env.BASE_URL || "/";
  return `${base}gs-assets/${kind === "thumb" ? `thumbs/${id}.png` : `${id}.glb`}`;
}

function load(id: string): Promise<GLTF> {
  let pending = cache.get(id);
  if (!pending) {
    loader ??= new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
    pending = loader.loadAsync(assetUrl(id)).catch((error: unknown) => {
      cache.delete(id);
      throw new Error(`Could not load model "${id}" from the asset library (${(error as Error)?.message ?? error})`);
    });
    cache.set(id, pending);
  }
  return pending;
}

/** Starts downloading models early (e.g. behind the title screen). */
export function preloadModels(ids: string[]): Promise<void> {
  return Promise.all(ids.map((id) => load(id))).then(() => undefined);
}

export async function loadModel(id: string, options: ModelOptions = {}): Promise<Model> {
  const gltf = await load(id);
  const source = gltf.scene;
  let skinned = false;
  source.traverse((o) => {
    if ((o as SkinnedMesh).isSkinnedMesh) skinned = true;
  });
  const model = (skinned ? cloneSkinned(source) : source.clone(true)) as Object3D;
  model.traverse((o) => {
    if ((o as Mesh).isMesh) {
      o.castShadow = options.castShadow ?? false;
      o.receiveShadow = options.receiveShadow ?? false;
      // Skinned meshes are posed by animation: their bind-pose bounds are unreliable.
      if ((o as SkinnedMesh).isSkinnedMesh) o.frustumCulled = false;
    }
  });
  const box = new Box3().setFromObject(model);
  const size = box.getSize(new Vector3());
  let scale = 1;
  if (options.height && size.y > 0) scale = options.height / size.y;
  else if (options.fit) scale = options.fit / Math.max(size.x, size.y, size.z, 1e-6);
  model.scale.multiplyScalar(scale);
  if (options.ground !== false) {
    const center = box.getCenter(new Vector3());
    model.position.set(-center.x * scale, -box.min.y * scale, -center.z * scale);
  }
  const root = new Group();
  root.name = id;
  root.userData.gsName = options.name ?? id.split("/").pop() ?? id;
  root.userData.gsAsset = id;
  root.add(model);
  const animations = gltf.animations;
  return {
    scene: root,
    animations,
    size: size.multiplyScalar(scale),
    clip(...names) {
      for (const name of names) {
        const found =
          typeof name === "string"
            ? animations.find((a) => a.name.toLowerCase() === name.toLowerCase()) ??
              animations.find((a) => a.name.toLowerCase().split(/[|_\s-]/).includes(name.toLowerCase()))
            : animations.find((a) => name.test(a.name));
        if (found) return found;
      }
      return undefined;
    },
  };
}
