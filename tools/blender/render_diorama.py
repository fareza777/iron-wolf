# Orbit render of the procedural city kit for promo footage (needs tools/raw/buildings_work.blend from gen_buildings.py).
#   blender -b --python tools/blender/render_diorama.py -- <outdir> [frames=150] [res=1920x1080]
import bpy, bmesh, sys, os, math
from mathutils import Vector

argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
OUT = argv[0] if argv else r'C:/Crazy Games 2a/tools/video/tmp/diorama'
FRAMES = int(next((a.split('=')[1] for a in argv if a.startswith('frames=')), 150))
RW, RH = map(int, next((a.split('=')[1] for a in argv if a.startswith('res=')), '1920x1080').split('x'))
os.makedirs(OUT, exist_ok=True)
bpy.ops.wm.open_mainfile(filepath=r'C:/Crazy Games 2a/tools/raw/buildings_work.blend')
sc = bpy.context.scene; D = bpy.data.objects

lay = {'bld_block_a': ((0, 0, 0), 0), 'bld_block_b': ((44, 20, 0), -0.5), 'bld_tower_c': ((-42, 14, 0), 0.35),
       'lm_overpass': ((0, -36, 0), 0), 'lm_spire': ((18, 98, 0), 0.3), 'lm_tank': ((64, 64, 0), 0),
       'lm_tank_broken': ((-32, 72, 0), 1), 'lm_piperack': ((46, 54, 0), 0.6)}
for n, (p, r) in lay.items():
    D[n].location = p; D[n].rotation_euler = (0, 0, r)

# baked grime multiplied into albedo (the game does the same in its 'city' shader)
for m in bpy.data.materials:
    nt = m.node_tree
    if not nt: continue
    N = nt.nodes; b = N.get('Principled BSDF')
    dirt = [x for x in N if x.type == 'TEX_IMAGE' and x.image and x.image.name.endswith('_dirt')]
    if not dirt or not b: continue
    pw = N.new('ShaderNodeMath'); pw.operation = 'POWER'; nt.links.new(dirt[0].outputs['Color'], pw.inputs[0]); pw.inputs[1].default_value = 1.6
    mix = N.new('ShaderNodeMix'); mix.data_type = 'RGBA'; mix.blend_type = 'MULTIPLY'; mix.inputs['Factor'].default_value = 1.0
    bc = b.inputs['Base Color']
    if bc.links: nt.links.new(bc.links[0].from_socket, mix.inputs['A'])
    else: mix.inputs['A'].default_value = bc.default_value
    nt.links.new(pw.outputs[0], mix.inputs['B']); nt.links.new(mix.outputs['Result'], bc)

w = bpy.data.worlds.new('W'); sc.world = w
nt = w.node_tree; env = nt.nodes.new('ShaderNodeTexEnvironment')
env.image = bpy.data.images.load(r'C:/Crazy Games 2a/public/env/sky_1k.hdr')
nt.links.new(env.outputs[0], nt.nodes['Background'].inputs[0]); nt.nodes['Background'].inputs[1].default_value = 0.65
sun = bpy.data.objects.new('Sun', bpy.data.lights.new('Sun', 'SUN')); sun.data.energy = 4.0; sun.data.color = (1, 0.7, 0.46)
sun.data.angle = 0.03; sun.rotation_euler = (math.radians(68), 0, math.radians(-40)); sc.collection.objects.link(sun)
me = bpy.data.meshes.new('Ground'); bm = bmesh.new(); bmesh.ops.create_grid(bm, x_segments=1, y_segments=1, size=600); bm.to_mesh(me)
g = bpy.data.objects.new('Ground', me); sc.collection.objects.link(g)
gm = bpy.data.materials.new('Gm'); gb = gm.node_tree.nodes['Principled BSDF']
gb.inputs['Base Color'].default_value = (0.18, 0.13, 0.095, 1); gb.inputs['Roughness'].default_value = 1; me.materials.append(gm)

cam = bpy.data.objects.new('Cam', bpy.data.cameras.new('Cam')); cam.data.lens = 30; sc.collection.objects.link(cam); sc.camera = cam
tgt = bpy.data.objects.new('Tgt', None); tgt.location = (6, 24, 18); sc.collection.objects.link(tgt)
tc = cam.constraints.new('TRACK_TO'); tc.target = tgt; tc.track_axis = 'TRACK_NEGATIVE_Z'; tc.up_axis = 'UP_Y'
sc.frame_start, sc.frame_end = 1, FRAMES
for f in (1, FRAMES):
    a = math.radians(-120 + (f - 1) / max(1, FRAMES - 1) * 75)
    cam.location = (6 + math.cos(a) * 150, 24 + math.sin(a) * 150, 34 if f == 1 else 58)
    cam.keyframe_insert('location', frame=f)
for fc in cam.animation_data.action.fcurves if hasattr(cam.animation_data.action, 'fcurves') else []:
    for k in fc.keyframe_points: k.interpolation = 'BEZIER'

sc.render.engine = 'BLENDER_EEVEE'
sc.render.resolution_x, sc.render.resolution_y = RW, RH
sc.render.image_settings.file_format = 'JPEG'; sc.render.image_settings.quality = 92
sc.view_settings.view_transform = 'AgX'; sc.view_settings.look = 'AgX - Medium High Contrast'
try:
    sc.eevee.taa_render_samples = 32; sc.eevee.use_shadows = True
except Exception: pass
sc.render.filepath = OUT + '/'
bpy.ops.render.render(animation=True)
print('rendered', FRAMES, 'frames to', OUT)
