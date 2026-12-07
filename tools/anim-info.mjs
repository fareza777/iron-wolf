import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptDecoder } from 'meshoptimizer';
await MeshoptDecoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({'meshopt.decoder': MeshoptDecoder});
const doc = await io.read(process.argv[2]);
const root = doc.getRoot();
console.log('nodes', root.listNodes().map(n=>n.getName()).join(','));
for (const a of root.listAnimations()) {
  console.log('== ', a.getName().slice(0,40));
  for (const c of a.listChannels()) {
    if (c.getTargetPath()!=='translation') continue;
    const out=c.getSampler().getOutput().getArray(); const n=out.length/3;
    const f=[out[0],out[1],out[2]], l=[out[(n-1)*3],out[(n-1)*3+1],out[(n-1)*3+2]];
    console.log('  T', c.getTargetNode().getName(), 'first', f.map(v=>v.toFixed(3)).join(','), 'last', l.map(v=>v.toFixed(3)).join(','));
  }
}
