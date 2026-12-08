# Procedural MechWarrior-style cockpit for the first-person view (V). Pilot eye at the origin, forward +Y, up +Z (Blender);
# glTF maps forward to -Z, matching the camera. Screens are named mfd_l / mfd_c / mfd_r with 0..1 UVs for live canvases.
#   "C:/Program Files/Blender Foundation/Blender 5.3/blender.exe" -b --python tools/blender/gen_cockpit.py -- [outdir] [--nobake]
import bpy, bmesh, sys, os, math, random
from mathutils import Vector, Matrix

argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
OUT = next((a for a in argv if not a.startswith('--')), r'C:/Crazy Games 2a/tools/raw')
BAKE = '--nobake' not in argv
PH = os.path.expanduser('~/AppData/Local/rust-blender-mcp/assets/polyhaven')
R = random.Random(7)
bpy.ops.wm.read_homefile(use_empty=True)
sc = bpy.context.scene

def pbr(name, ph, tint=(1, 1, 1), rough=None, metal=0.6):
    m = bpy.data.materials.new(name); nt = m.node_tree; b = nt.nodes['Principled BSDF']
    base = f'{PH}/{ph}/1k/{ph}_'
    def img(suf, data):
        n = nt.nodes.new('ShaderNodeTexImage'); n.image = bpy.data.images.load(base + suf + '_1k.jpg', check_existing=True)
        if data: n.image.colorspace_settings.name = 'Non-Color'
        return n
    d = img('diff', False)
    mix = nt.nodes.new('ShaderNodeMix'); mix.data_type = 'RGBA'; mix.blend_type = 'MULTIPLY'; mix.inputs['Factor'].default_value = 1
    nt.links.new(d.outputs['Color'], mix.inputs['A']); mix.inputs['B'].default_value = (*tint, 1)
    nt.links.new(mix.outputs['Result'], b.inputs['Base Color'])
    nt.links.new(img('rough', True).outputs['Color'], b.inputs['Roughness'])
    nm = nt.nodes.new('ShaderNodeNormalMap'); nt.links.new(img('nor_gl', True).outputs['Color'], nm.inputs['Color'])
    nt.links.new(nm.outputs['Normal'], b.inputs['Normal'])
    b.inputs['Metallic'].default_value = metal
    return m

def plain(name, color, rough=0.6, metal=0.0, emit=None):
    m = bpy.data.materials.new(name); b = m.node_tree.nodes['Principled BSDF']
    b.inputs['Base Color'].default_value = (*color, 1); b.inputs['Roughness'].default_value = rough; b.inputs['Metallic'].default_value = metal
    if emit: b.inputs['Emission Color'].default_value = (*emit[0], 1); b.inputs['Emission Strength'].default_value = emit[1]
    return m

MATS = {
    'frame': pbr('ck_frame', 'metal_plate', (0.36, 0.37, 0.38), metal=0.7),
    'panel': pbr('ck_panel', 'blue_metal_plate', (0.32, 0.33, 0.34), metal=0.5),
    'rubber': plain('ck_rubber', (0.025, 0.025, 0.027), 0.9),
    'dark': plain('ck_dark', (0.03, 0.032, 0.035), 0.5, 0.6),
    'hazard': plain('ck_hazard', (0.75, 0.52, 0.06), 0.55),
    'screen': plain('ck_screen', (0.0, 0.0, 0.0), 0.15, 0.0, ((0.05, 0.4, 0.5), 1.0)),
    'led_a': plain('ck_led_amber', (0.1, 0.05, 0), 0.4, 0, ((1.0, 0.6, 0.15), 8.0)),
    'led_g': plain('ck_led_green', (0, 0.1, 0.05), 0.4, 0, ((0.25, 1.0, 0.45), 6.0)),
    'led_r': plain('ck_led_red', (0.1, 0, 0), 0.4, 0, ((1.0, 0.12, 0.06), 8.0)),
    'led_c': plain('ck_led_cyan', (0, 0.06, 0.1), 0.4, 0, ((0.3, 0.85, 1.0), 6.0)),
}
SL = list(MATS)
TILE = {'frame': 0.6, 'panel': 0.5, 'rubber': 0.3, 'dark': 0.5, 'hazard': 0.3, 'screen': 1, 'led_a': 1, 'led_g': 1, 'led_r': 1, 'led_c': 1}

bm = bmesh.new(); uvl = bm.loops.layers.uv.new('UVMap')
def faces_uv(fs, mat):
    t = 1.0 / TILE[mat]
    for f in fs:
        f.material_index = SL.index(mat)
        n = f.normal; ax = max(range(3), key=lambda i: abs(n[i]))
        for l in f.loops:
            p = l.vert.co; u, v = ((p.y, p.z), (p.x, p.z), (p.x, p.y))[ax]
            l[uvl].uv = (u * t + 0.3 * ax, v * t + 0.2 * ax)

def box(size, mat, M):
    sx, sy, sz = size
    vs = [bm.verts.new(M @ Vector(((i & 4 and 1 or -1) * sx / 2, (i & 2 and 1 or -1) * sy / 2, (i & 1 and 1 or -1) * sz / 2))) for i in range(8)]
    q = [(0, 1, 3, 2), (4, 6, 7, 5), (0, 4, 5, 1), (2, 3, 7, 6), (0, 2, 6, 4), (1, 5, 7, 3)]
    fs = [bm.faces.new([vs[i] for i in k]) for k in q]
    bmesh.ops.recalc_face_normals(bm, faces=fs); faces_uv(fs, mat)
    return fs

def cyl(r, L, mat, M, segs=10):
    res = bmesh.ops.create_cone(bm, cap_ends=True, segments=segs, radius1=r, radius2=r, depth=L, matrix=M)
    fs = list({f for v in res['verts'] for f in v.link_faces}); faces_uv(fs, mat)

def frame_at(pos, fwd, up=(0, 0, 1)):
    """Matrix whose local Y points along fwd, Z roughly up."""
    y = Vector(fwd).normalized(); x = y.cross(Vector(up)).normalized(); z = x.cross(y)
    M = Matrix((x, y, z)).transposed().to_4x4(); M.translation = Vector(pos); return M

def beam(p0, p1, w, h, mat, up=(0, 0, 1)):
    p0, p1 = Vector(p0), Vector(p1); d = p1 - p0
    box((w, d.length, h), mat, frame_at((p0 + p1) / 2, d, up))

def facing_eye(pos, tilt=0.0):
    """Frame whose local -Y looks at the pilot (panels face the eye), tilted back by `tilt` rad."""
    p = Vector(pos); toEye = (-p).normalized()
    M = frame_at(p, -toEye)
    return M @ Matrix.Rotation(tilt, 4, 'X')

def screen_quad(name, M, w, h):
    """Separate object so the game can swap a live canvas onto it."""
    sb = bmesh.new(); suv = sb.loops.layers.uv.new('UVMap')
    vs = [sb.verts.new(M @ Vector(c)) for c in ((-w / 2, -0.004, -h / 2), (w / 2, -0.004, -h / 2), (w / 2, -0.004, h / 2), (-w / 2, -0.004, h / 2))]
    f = sb.faces.new(vs)
    for l, uv in zip(f.loops, ((0, 0), (1, 0), (1, 1), (0, 1))): l[suv].uv = uv
    f.normal_update()
    if f.normal.dot(-M.translation) < 0: f.normal_flip()
    me = bpy.data.meshes.new(name); sb.to_mesh(me); sb.free(); me.materials.append(MATS['screen'])
    o = bpy.data.objects.new(name, me); sc.collection.objects.link(o); return o

# ---- dashboard: curved console arc wrapping the pilot
segs = 9
for k in range(segs):
    a0 = math.radians(-62 + k * 124 / segs); a1 = math.radians(-62 + (k + 1) * 124 / segs); am = (a0 + a1) / 2
    r = 0.86; w = 2 * r * math.sin((a1 - a0) / 2) + 0.01
    pos = (math.sin(am) * r, math.cos(am) * r, -0.52)
    M = frame_at(pos, (math.sin(am), math.cos(am), 0))
    box((w, 0.34, 0.36), 'panel', M @ Matrix.Translation((0, 0.1, -0.12)))                 # body
    box((w, 0.42, 0.05), 'frame', M @ Matrix.Translation((0, -0.02, 0.07)) @ Matrix.Rotation(-0.55, 4, 'X'))  # sloped top
    box((w, 0.04, 0.05), 'rubber', M @ Matrix.Translation((0, -0.2, 0.13)))               # padded lip
    if k % 2 == 0: box((0.012, 0.42, 0.012), 'hazard', M @ Matrix.Translation((w / 2 - 0.02, -0.02, 0.1)) @ Matrix.Rotation(-0.55, 4, 'X'))

# ---- three MFD screens on the sloped dash with bezels, button columns and status LEDs
screens = []
for name, ang, w, h in (('mfd_l', -33, 0.3, 0.2), ('mfd_c', 0, 0.38, 0.22), ('mfd_r', 33, 0.3, 0.2)):
    a = math.radians(ang); r = 0.72
    pos = Vector((math.sin(a) * r, math.cos(a) * r, -0.25))
    M = facing_eye(pos, -0.15)
    box((w + 0.07, 0.035, h + 0.07), 'dark', M @ Matrix.Translation((0, 0.02, 0)))
    box((w + 0.09, 0.02, 0.025), 'frame', M @ Matrix.Translation((0, 0.0, h / 2 + 0.045)))
    for side in (-1, 1):
        for j in range(4):
            box((0.022, 0.018, 0.022), 'rubber', M @ Matrix.Translation((side * (w / 2 + 0.024), -0.012, -h / 2 + 0.03 + j * (h - 0.04) / 3)))
    for j in range(5):
        box((0.014, 0.01, 0.008), R.choice(['led_a', 'led_g', 'led_g', 'led_c', 'led_r']), M @ Matrix.Translation((-w / 2 + 0.02 + j * 0.03, -0.012, -h / 2 - 0.022)))
    screens.append(screen_quad(name, M, w, h))

# ---- canopy: armoured A-pillars, brow, side frames, centre top strut, cable runs and bolts
for s in (-1, 1):
    lo, hi = (s * 1.02, 0.78, -0.3), (s * 0.7, 1.0, 0.62)
    beam(lo, hi, 0.1, 0.09, 'frame')
    beam((lo[0] + s * 0.03, lo[1] + 0.04, lo[2]), (hi[0] + s * 0.03, hi[1] + 0.04, hi[2]), 0.14, 0.05, 'panel')
    for t in (0.15, 0.4, 0.65, 0.9):
        p = Vector(lo).lerp(Vector(hi), t)
        cyl(0.012, 0.03, 'dark', frame_at(p + Vector((0, -0.055, 0)), (0, -1, 0)), 6)
    # cable bundle riding the pillar
    for c in range(3):
        off = Vector((s * (0.06 + c * 0.022), -0.06, 0))
        beam(Vector(lo) + off, Vector(hi) + off, 0.016, 0.016, 'rubber')
    # outer side window frame and lower side console
    beam((s * 1.35, 0.4, -0.32), (s * 1.12, 0.66, 0.55), 0.12, 0.09, 'frame')
    beam(hi, (s * 1.12, 0.66, 0.55), 0.1, 0.08, 'frame')
    box((0.42, 0.7, 0.34), 'panel', Matrix.Translation((s * 0.82, 0.05, -0.72)) @ Matrix.Rotation(-s * 0.35, 4, 'Z'))
    box((0.4, 0.66, 0.04), 'frame', Matrix.Translation((s * 0.8, 0.04, -0.54)) @ Matrix.Rotation(-s * 0.35, 4, 'Z') @ Matrix.Rotation(0.2, 4, 'X'))
    for j in range(6):
        box((0.03, 0.02, 0.012), R.choice(['led_a', 'led_g', 'led_r', 'led_c']), Matrix.Translation((s * (0.7 + (j % 3) * 0.07), -0.05 + (j // 3) * 0.08, -0.51)) @ Matrix.Rotation(-s * 0.35, 4, 'Z'))
brow0, brow1 = (-0.76, 1.0, 0.66), (0.76, 1.0, 0.66)
beam(brow0, brow1, 0.14, 0.12, 'frame', up=(0, -0.3, 1))
beam((-0.74, 0.96, 0.75), (0.74, 0.96, 0.75), 0.2, 0.05, 'panel')
for k in range(12):
    x = -0.55 + k * 0.1
    box((0.05, 0.01, 0.03), 'hazard' if k % 2 else 'dark', Matrix.Translation((x, 0.93, 0.605)) @ Matrix.Rotation(0.6, 4, 'Z'))
beam((0, 1.0, 0.72), (0, 0.5, 1.05), 0.08, 0.07, 'frame')
# overhead switch panel (peeks into view at the top edge) with warning lamps
box((0.9, 0.5, 0.06), 'panel', Matrix.Translation((0, 0.45, 0.82)) @ Matrix.Rotation(0.5, 4, 'X'))
for j in range(8):
    box((0.035, 0.03, 0.02), 'led_r' if j in (0, 7) else 'led_a' if j % 3 == 0 else 'rubber', Matrix.Translation((-0.35 + j * 0.1, 0.62, 0.72)) @ Matrix.Rotation(0.5, 4, 'X'))

# ---- throttle (left) and joystick (right) between the side consoles and the dash
cyl(0.03, 0.22, 'dark', Matrix.Translation((-0.48, 0.3, -0.6)) @ Matrix.Rotation(0.5, 4, 'X'))
box((0.07, 0.1, 0.06), 'rubber', Matrix.Translation((-0.48, 0.36, -0.49)))
box((0.14, 0.32, 0.03), 'frame', Matrix.Translation((-0.48, 0.28, -0.7)))
cyl(0.026, 0.24, 'dark', Matrix.Translation((0.48, 0.28, -0.6)) @ Matrix.Rotation(-0.25, 4, 'X'))
cyl(0.035, 0.11, 'rubber', Matrix.Translation((0.48, 0.31, -0.47)) @ Matrix.Rotation(-0.25, 4, 'X'), 10)
box((0.02, 0.02, 0.02), 'led_r', Matrix.Translation((0.48, 0.33, -0.41)))
cyl(0.09, 0.04, 'frame', Matrix.Translation((0.48, 0.25, -0.72)), 12)

# ---- build object, lightmap UVs, AO bake into an occlusion texture
me = bpy.data.meshes.new('cockpit'); bm.to_mesh(me); bm.free()
for k in SL: me.materials.append(MATS[k])
ck = bpy.data.objects.new('cockpit', me); sc.collection.objects.link(ck)
print('cockpit tris', sum(len(p.vertices) - 2 for p in me.polygons))
lm = me.uv_layers.new(name='lightmap'); me.uv_layers.active = lm
bpy.ops.object.select_all(action='DESELECT'); ck.select_set(True); bpy.context.view_layer.objects.active = ck
bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT')
bpy.ops.uv.smart_project(angle_limit=math.radians(60), island_margin=0.003, scale_to_bounds=True)
bpy.ops.object.mode_set(mode='OBJECT')
img = bpy.data.images.new('cockpit_ao', 1024, 1024, alpha=False); img.generated_color = (1, 1, 1, 1)
os.makedirs(f'{OUT}/bake', exist_ok=True)
if BAKE:
    prefs = bpy.context.preferences.addons['cycles'].preferences
    try:
        prefs.compute_device_type = 'ONEAPI'; prefs.refresh_devices()
        for d in prefs.devices: d.use = True
        sc.cycles.device = 'GPU'
    except Exception: pass
    sc.render.engine = 'CYCLES'; sc.cycles.samples = 64
    if sc.world is None: sc.world = bpy.data.worlds.new('W')
    sc.world.light_settings.distance = 0.25
    for m in MATS.values():
        n = m.node_tree.nodes.new('ShaderNodeTexImage'); n.image = img; m.node_tree.nodes.active = n
    bpy.ops.object.bake(type='AO', margin=6)
    img.filepath_raw = f'{OUT}/bake/cockpit_ao.png'; img.file_format = 'PNG'; img.save()
else:
    p = f'{OUT}/bake/cockpit_ao.png'
    if os.path.exists(p): img = bpy.data.images.load(p)
me.uv_layers.active = me.uv_layers['UVMap']
g = bpy.data.node_groups.new('glTF Material Output', 'ShaderNodeTree')
g.interface.new_socket('Occlusion', in_out='INPUT', socket_type='NodeSocketFloat')
img.colorspace_settings.name = 'Non-Color'
for m in MATS.values():
    if m.name == 'ck_screen': continue
    nt = m.node_tree
    for n in [n for n in nt.nodes if n.type == 'TEX_IMAGE' and n.image == img]: nt.nodes.remove(n)
    uvn = nt.nodes.new('ShaderNodeUVMap'); uvn.uv_map = 'lightmap'
    tn = nt.nodes.new('ShaderNodeTexImage'); tn.image = img; nt.links.new(uvn.outputs['UV'], tn.inputs['Vector'])
    sp = nt.nodes.new('ShaderNodeSeparateColor'); nt.links.new(tn.outputs['Color'], sp.inputs['Color'])
    gn = nt.nodes.new('ShaderNodeGroup'); gn.node_tree = g; nt.links.new(sp.outputs['Red'], gn.inputs['Occlusion'])
bpy.ops.object.select_all(action='DESELECT')
for o in [ck] + screens: o.select_set(True)
bpy.ops.export_scene.gltf(filepath=f'{OUT}/cockpit.glb', export_format='GLB', use_selection=True, export_apply=True)
bpy.ops.wm.save_as_mainfile(filepath=f'{OUT}/cockpit_work.blend')
print('done cockpit')
