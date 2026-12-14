// Raw Tripo GLBs (tools/raw) -> optimized web GLBs (public/models)
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { textureCompress, meshopt, prune, dedup, resample, dequantize, weld, simplify } from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';
import sharp from 'sharp';
import { mat4, vec3 } from 'gl-matrix';
import fs from 'node:fs';

const ASSETS = {
  player_mech: { src: 'player_mech_anim', tex: 2048, ratio: 0.85, q: 92, ao: 0.6 },
  boss_mech: { src: 'boss_mech_anim', tex: 2048, ratio: 0.75, q: 92, ao: 0.6 },
  scout_mech: { src: 'scout_mech_anim', tex: 2048, ratio: 0.6, q: 90, ao: 0.6 },
  hover_tank: { src: 'hover_tank', tex: 2048, ratio: 0.45, q: 90, ao: 0.55 },
  drone: { src: 'drone', tex: 1024, ratio: 0.45, q: 90, ao: 0.55 },
  // ao: strength of the Blender-baked ground/cavity AO (tools/raw/bake/<src>_ao.png) multiplied into base colour
  ruin_building: { src: 'ruin_building', tex: 2048, ratio: 0.24, ao: 0.7, q: 88 },
  ruin_building_far: { src: 'ruin_building', tex: 512, ratio: 0.07, ao: 0.7 },
  wrecked_car: { src: 'wrecked_car', tex: 1024, ratio: 0.18, ao: 0.6 },
  container: { src: 'container', tex: 1024, ratio: 0.2, ao: 0.6, q: 90 },
  mech_wreck: { src: 'mech_wreck', tex: 1024, ratio: 0.22, ao: 0.6, q: 90 },
  tank_wreck: { src: 'tank_wreck', tex: 1024, ratio: 0.22, ao: 0.6, q: 90 },
  highway_ruin: { src: 'highway_ruin', tex: 2048, ratio: 0.2, ao: 0.7, q: 88 },
  factory_ruin: { src: 'factory_ruin', tex: 2048, ratio: 0.25, ao: 0.7, q: 88 },
  jersey_barrier: { src: 'jersey_barrier', tex: 512, ratio: 0.08, ao: 0.5 },
  sandbags: { src: 'sandbags', tex: 512, ratio: 0.10, ao: 0.5 },
  // Blender debris kit (tools/raw/props_work.blend): fractured concrete + rebar, decimated Poly Haven boulders
  debris: { src: 'debris', tex: 512, q: 80 },
  // Blender city kit (tools/blender/gen_buildings.py): tiling Poly Haven PBR + baked grime/AO lightmaps (occlusion slot)
  buildings: { src: 'buildings', tex: 512, occ: 1024, q: 78, occSmall: /^(lm_tank|lm_piperack|lm_hall|lm_overpass|bld_shops|bld_block_b)/ },
  // Blender cockpit (tools/blender/gen_cockpit.py): AO lightmap in the occlusion slot, live MFD screens swapped in at runtime
  cockpit: { src: 'cockpit', tex: 1024, occ: 512, q: 82, keepAttr: true },
  // Blender studio world dressing (pylons), combat props, multi-biome landmarks, and enemy upgrade attachments
  world_kit: { src: 'world_kit', tex: 512, occ: 512, q: 82 },
  combat_props: { src: 'combat_props', tex: 512, occ: 512, q: 82 },
  biome_kit: { src: 'biome_kit', tex: 512, occ: 512, q: 80 },
  enemy_addons: { src: 'enemy_addons', tex: 512, occ: 512, q: 82 },
  massive_kit: { src: 'massive_kit', tex: 512, occ: 512, q: 82 },
  // Tripo Studio HD v3.5 aircraft models (generated from studio concept art)
  gunship_vtol: { src: 'gunship_vtol', tex: 1024, ratio: 0.42, q: 88 },
  sky_carrier: { src: 'sky_carrier', tex: 1024, ratio: 0.34, q: 86 },
  dropship_longnight: { src: 'dropship_longnight', tex: 1024, ratio: 0.42, q: 88 },
};
const CLIP_NAMES = [
  [/standing still/i, 'idle'], [/walking/i, 'walk'], [/running/i, 'run'],
  [/hit by a massive explosion/i, 'death'], [/spreads both arms/i, 'intro'],
];
const LOOPING = new Set(['idle', 'walk', 'run']);

await MeshoptDecoder.ready; await MeshoptEncoder.ready; await MeshoptSimplifier.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS)
  .registerDependencies({ 'meshopt.decoder': MeshoptDecoder, 'meshopt.encoder': MeshoptEncoder });

// Remove horizontal (world XZ) root drift from the hip track so locomotion is in-place;
// gameplay code drives actual movement. Vertical bob is preserved.
function stripRootMotion(anim, name) {
  for (const ch of anim.listChannels()) {
    const node = ch.getTargetNode();
    if (ch.getTargetPath() !== 'translation' || !/^(Hip|Hips|Pelvis)$/i.test(node.getName())) continue;
    const parent = node.getParentNode();
    const pm = parent ? parent.getWorldMatrix() : mat4.create();
    const inv = mat4.invert(mat4.create(), pm);
    const out = ch.getSampler().getOutput(); const arr = out.getArray().slice(); const n = arr.length / 3;
    const world = []; for (let i = 0; i < n; i++) world.push(vec3.transformMat4(vec3.create(), arr.subarray(i * 3, i * 3 + 3), pm));
    const first = world[0], last = world[n - 1];
    for (let i = 0; i < n; i++) {
      const w = world[i];
      if (LOOPING.has(name)) { const t = n > 1 ? i / (n - 1) : 0; w[0] -= first[0] + (last[0] - first[0]) * t; w[2] -= first[2] + (last[2] - first[2]) * t; w[0] += first[0]; w[2] += first[2]; }
      else if (name !== 'death') { w[0] = first[0]; w[2] = first[2]; }
      const l = vec3.transformMat4(vec3.create(), w, inv); arr.set(l, i * 3);
    }
    out.setArray(arr);
  }
}

const ue = process.argv.includes('--ue');
const only = process.argv.slice(2).filter((a) => !a.startsWith('--'));
for (const [key, cfg] of Object.entries(ASSETS)) {
  if (only.length && !only.includes(key)) continue;
  const src = `tools/raw/${cfg.src}.glb`;
  if (!fs.existsSync(src)) { console.log('skip (missing)', key); continue; }
  const doc = await io.read(src);
  // Tripo animated exports pack roughness in R and metalness in G; glTF expects G=roughness, B=metalness.
  for (const tex of doc.getRoot().listTextures()) {
    if (!/_rm$/.test(tex.getName())) continue;
    const { data, info } = await sharp(Buffer.from(tex.getImage())).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    const out = Buffer.alloc(info.width * info.height * 3);
    for (let i = 0, j = 0; i < data.length; i += info.channels, j += 3) { out[j] = 255; out[j + 1] = data[i]; out[j + 2] = data[i + 1]; }
    tex.setImage(new Uint8Array(await sharp(out, { raw: { width: info.width, height: info.height, channels: 3 } }).png().toBuffer())).setMimeType('image/png');
    console.log('  swizzled', tex.getName());
  }
  const aoPath = `tools/raw/bake/${cfg.src}_ao.png`;
  if (cfg.ao && fs.existsSync(aoPath)) {
    for (const mat of doc.getRoot().listMaterials()) {
      const tex = mat.getBaseColorTexture();
      if (!tex) continue;
      const { data, info } = await sharp(Buffer.from(tex.getImage())).removeAlpha().raw().toBuffer({ resolveWithObject: true });
      const ao = await sharp(aoPath).resize(info.width, info.height).extractChannel(0).raw().toBuffer();
      const out = Buffer.alloc(info.width * info.height * 3);
      for (let i = 0; i < ao.length; i++) {
        const f = 1 - cfg.ao + cfg.ao * (ao[i] / 255);
        for (let c = 0; c < 3; c++) out[i * 3 + c] = data[i * info.channels + c] * f;
      }
      tex.setImage(new Uint8Array(await sharp(out, { raw: { width: info.width, height: info.height, channels: 3 } }).png().toBuffer())).setMimeType('image/png');
      console.log('  baked AO into', tex.getName());
    }
  }
  for (const anim of doc.getRoot().listAnimations()) {
    const m = CLIP_NAMES.find(([re]) => re.test(anim.getName()));
    const name = m ? m[1] : anim.getName();
    anim.setName(name); stripRootMotion(anim, name);
  }
  if (ue) {
    // Unreal Interchange: no meshopt/quantization/webp
    for (const ext of doc.getRoot().listExtensionsUsed()) ext.dispose();
    await doc.transform(dequantize(), dedup(), prune(), textureCompress({ encoder: sharp, targetFormat: 'png', resize: [2048, 2048] }));
    fs.mkdirSync('tools/ue', { recursive: true });
    await io.write(`tools/ue/${key}.glb`, doc);
    console.log('ue', key, (fs.statSync(`tools/ue/${key}.glb`).size / 1024 / 1024).toFixed(2), 'MB');
    continue;
  }
  // keepAttributes: the cockpit MFD quads need their UVs although their Blender material has no texture
  const transforms = [dedup(), prune({ keepAttributes: !!cfg.keepAttr }), resample()];
  if (cfg.ratio && cfg.ratio < 1) {
    transforms.push(weld(), simplify({ simplifier: MeshoptSimplifier, ratio: cfg.ratio, error: 0.015 }));
  }
  transforms.push(
    textureCompress({ encoder: sharp, targetFormat: 'webp', resize: [cfg.tex, cfg.tex], quality: cfg.q ?? 86, slots: /^baseColorTexture$/ }),
    textureCompress({ encoder: sharp, targetFormat: 'webp', resize: [cfg.occ ?? Math.min(cfg.tex, 1024), cfg.occ ?? Math.min(cfg.tex, 1024)], quality: cfg.occ ? 55 : cfg.q ?? 86, slots: /^occlusionTexture$/ }),
    textureCompress({ encoder: sharp, targetFormat: 'webp', resize: [Math.min(cfg.tex, 1024), Math.min(cfg.tex, 1024)], quality: cfg.q ?? 86, slots: /^(?!baseColorTexture$|occlusionTexture$).*$/ }),
    // simple shapes don't need 1k grime lightmaps
    ...(cfg.occSmall ? [textureCompress({ encoder: sharp, targetFormat: 'webp', resize: [512, 512], quality: 52, pattern: cfg.occSmall })] : []),
    // thin rebar never shows more than a few texels
    textureCompress({ encoder: sharp, targetFormat: 'webp', resize: [256, 256], quality: 80, pattern: /^rust_coarse/ }),
    meshopt({ encoder: MeshoptEncoder, level: 'medium' }),
  );
  await doc.transform(...transforms);
  let tris = 0;
  for (const m of doc.getRoot().listMeshes()) for (const p of m.listPrimitives()) {
    const idx = p.getIndices();
    tris += idx ? idx.getCount() / 3 : p.getAttribute('POSITION').getCount() / 3;
  }
  fs.mkdirSync('public/models', { recursive: true });
  await io.write(`public/models/${key}.glb`, doc);
  console.log(key.padEnd(15), `${Math.round(tris).toString().padStart(6)} tris`, (fs.statSync(`public/models/${key}.glb`).size / 1024 / 1024).toFixed(2), 'MB', doc.getRoot().listAnimations().map(a => a.getName()).join(','));
}
