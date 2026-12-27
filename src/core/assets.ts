import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';

export const MODEL_NAMES = [
  'player_mech', 'boss_mech', 'scout_mech', 'hover_tank', 'drone', 'wrecked_car', 'container',
  'mech_wreck', 'tank_wreck', 'highway_ruin', 'jersey_barrier', 'sandbags', 'debris', 'buildings', 'cockpit',
  'world_kit', 'combat_props', 'biome_kit', 'enemy_addons', 'massive_kit',
  'gunship_vtol', 'sky_carrier', 'dropship_longnight',
] as const;
export type ModelName = (typeof MODEL_NAMES)[number];

/** Quantized Tripo normals can contain zero vectors -> NaN lighting. Replace them with valid normals. */
function sanitizeNormals(geo: THREE.BufferGeometry) {
  const n = geo.attributes.normal as THREE.BufferAttribute | undefined;
  if (!n) { geo.computeVertexNormals(); return; }
  let bad = 0;
  for (let i = 0; i < n.count; i++) {
    const x = n.getX(i), y = n.getY(i), z = n.getZ(i);
    const l = x * x + y * y + z * z;
    if (!(l > 1e-4) || !Number.isFinite(l)) { n.setXYZ(i, 0, 1, 0); bad++; }
  }
  if (bad) n.needsUpdate = true;
}

/** Retry transient CDN/network failures (they do happen on real user connections). */
async function retry<T>(fn: () => Promise<T>, tries = 3): Promise<T> {
  let lastErr: unknown;
  for (let i = 0; i < tries; i++) {
    try { return await fn(); } catch (e) {
      lastErr = e;
      if (i + 1 < tries) await new Promise((r) => setTimeout(r, 400 * (i + 1)));
    }
  }
  throw lastErr;
}

export class Assets {
  models = new Map<string, GLTF>();
  textures = new Map<string, THREE.Texture>();
  envHDR!: THREE.DataTexture;
  private gltf = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  private tex = new THREE.TextureLoader();

  async load(gl: THREE.WebGLRenderer, onProgress: (f: number) => void) {
    const jobs: Promise<void>[] = [];
    let done = 0, total = 0;
    const track = <T>(p: Promise<T>) => { total++; return p.then((v) => { onProgress(++done / total); return v; }); };

    const isMobile = /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent);
    const maxAniso = Math.min(isMobile ? 4 : 8, gl.capabilities.getMaxAnisotropy());
    for (const n of MODEL_NAMES) {
      jobs.push(track(retry(() => this.gltf.loadAsync(`models/${n}.glb`)).then((g) => {
        g.scene.traverse((o) => {
          const m = o as THREE.Mesh;
          if (m.isMesh) {
            m.castShadow = true; m.receiveShadow = true; sanitizeNormals(m.geometry);
            const mat = m.material as THREE.MeshStandardMaterial;
            for (const t of [mat.map, mat.normalMap, mat.roughnessMap, mat.metalnessMap]) if (t) t.anisotropy = maxAniso;
          }
        });
        this.models.set(n, g);
      }).catch(() => console.warn('missing model', n))));
    }
    const texList = [
      'rocky_terrain_02_diff', 'rocky_terrain_02_nor', 'rocky_terrain_02_arm',
      'brown_mud_dry_diff', 'brown_mud_dry_nor', 'brown_mud_dry_arm',
      'aerial_asphalt_01_diff', 'aerial_asphalt_01_nor', 'aerial_asphalt_01_arm',
    ];
    for (const t of texList) {
      jobs.push(track(retry(() => this.tex.loadAsync(`tex/${t}.webp`)).then((tx) => {
        tx.wrapS = tx.wrapT = THREE.RepeatWrapping;
        tx.anisotropy = maxAniso;
        if (t.endsWith('_diff')) tx.colorSpace = THREE.SRGBColorSpace;
        this.textures.set(t, tx);
      })));
    }
    jobs.push(track(retry(() => this.tex.loadAsync('env/sky_2k.webp')).then((tx) => {
      tx.colorSpace = THREE.SRGBColorSpace; tx.mapping = THREE.EquirectangularReflectionMapping; this.textures.set('sky', tx);
    })));
    jobs.push(track(retry(() => new HDRLoader().loadAsync('env/sky_256.hdr')).then((tx) => {
      tx.mapping = THREE.EquirectangularReflectionMapping; this.envHDR = tx;
    })));
    await Promise.all(jobs);
  }

  get(name: ModelName) { return this.models.get(name); }
}
