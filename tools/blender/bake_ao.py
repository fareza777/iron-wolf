# Cycles cavity/AO bake for a (skinned) Tripo GLB in its rest pose -> grayscale PNG on the model's own UVs.
#   blender -b --python tools/blender/bake_ao.py -- <in.glb> <out.png> [size=2048] [dist=0.04] [samples=48]
# `dist` is relative to the model height (cavity detail, not big-scale occlusion). build-assets.mjs multiplies the
# result into the base colour (`ao:` strength in its ASSETS table).
import bpy, sys, os

argv = sys.argv[sys.argv.index('--') + 1:]
src, out = argv[0], argv[1]
opt = dict(a.split('=') for a in argv[2:] if '=' in a)
SIZE = int(opt.get('size', 2048)); DIST = float(opt.get('dist', 0.04)); SAMPLES = int(opt.get('samples', 48))

bpy.ops.wm.read_homefile(use_empty=True)
bpy.ops.import_scene.gltf(filepath=src)
sc = bpy.context.scene
for a in [o for o in sc.objects if o.type == 'ARMATURE']:
    a.data.pose_position = 'REST'
meshes = [o for o in sc.objects if o.type == 'MESH']
bpy.context.view_layer.update()
h = max(max((o.matrix_world @ __import__('mathutils').Vector(c)).z for c in o.bound_box) for o in meshes) - \
    min(min((o.matrix_world @ __import__('mathutils').Vector(c)).z for c in o.bound_box) for o in meshes)

prefs = bpy.context.preferences.addons['cycles'].preferences
try:
    prefs.compute_device_type = 'ONEAPI'; prefs.refresh_devices()
    for d in prefs.devices: d.use = True
    sc.cycles.device = 'GPU'
except Exception as e:
    print('GPU setup failed', e)
sc.render.engine = 'CYCLES'; sc.cycles.samples = SAMPLES
if sc.world is None: sc.world = bpy.data.worlds.new('W')
sc.world.light_settings.distance = h * DIST

img = bpy.data.images.new('ao_bake', SIZE, SIZE, alpha=False)
for o in meshes:
    for m in o.data.materials:
        if not m: continue
        n = m.node_tree.nodes.new('ShaderNodeTexImage'); n.image = img; m.node_tree.nodes.active = n
bpy.ops.object.select_all(action='DESELECT')
for o in meshes: o.select_set(True)
bpy.context.view_layer.objects.active = meshes[0]
bpy.ops.object.bake(type='AO', margin=8)
os.makedirs(os.path.dirname(out), exist_ok=True)
img.filepath_raw = out; img.file_format = 'PNG'; img.save()
print('baked', src, '->', out, 'height', round(h, 3))
