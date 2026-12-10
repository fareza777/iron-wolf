# AAA Hard-Surface Enemy Upgrade Attachments Kit — Angelo 2.3.0 (Blender 5.3) + Cycles AO Bake
# Builds clean, purpose-engineered tactical upgrades (ZERO boxy bolted-on boss plates!):
#   addon_aegis_ring  -> Aegis Support Drone sleek aerospace titanium 6-node cyan shield shroud
#   addon_mortar_pod  -> Siege Mortar Tank sloped ERA armored self-propelled artillery turret
# Run: "C:\Users\ASUS\AppData\Local\Programs\Angelo\Angelo.exe" -b --python tools/blender/gen_enemy_addons.py
import bpy, bmesh, os, math
from mathutils import Vector, Matrix

OUT = r'C:/Crazy Games 2a/tools/raw/enemy_addons.glb'
BAKE_DIR = r'C:/Crazy Games 2a/tools/raw/bake'
os.makedirs(BAKE_DIR, exist_ok=True)
PH = os.path.expanduser('~/AppData/Local/rust-blender-mcp/assets/polyhaven')
BAKE_SIZE = 512

bpy.ops.wm.read_homefile(use_empty=True)
sc = bpy.context.scene
sc.render.engine = 'CYCLES'
sc.cycles.device = 'CPU'
sc.cycles.samples = 16

def pbr(name, ph, metal=0.6, rough=0.46, tint=None):
    m = bpy.data.materials.new(name); m.use_nodes = True
    nt = m.node_tree; b = nt.nodes['Principled BSDF']
    res = '1k' if os.path.isdir(f'{PH}/{ph}/1k') else '2k'
    base = f'{PH}/{ph}/{res}/{ph}_'
    def img(suf, data):
        p = f'{base}{suf}_{res}.jpg'
        if not os.path.exists(p): return None
        n = nt.nodes.new('ShaderNodeTexImage'); n.image = bpy.data.images.load(p, check_existing=True)
        if data: n.image.colorspace_settings.name = 'Non-Color'
        return n
    diff = img('diff', False)
    if diff:
        if tint:
            mix = nt.nodes.new('ShaderNodeMix'); mix.data_type = 'RGBA'; mix.blend_type = 'MULTIPLY'
            mix.inputs['Factor'].default_value = 1.0; mix.inputs[7].default_value = (*tint, 1.0)
            nt.links.new(diff.outputs['Color'], mix.inputs[6])
            nt.links.new(mix.outputs[2], b.inputs['Base Color'])
        else:
            nt.links.new(diff.outputs['Color'], b.inputs['Base Color'])
    elif tint:
        b.inputs['Base Color'].default_value = (*tint, 1.0)
    nor = img('nor_gl', True)
    if nor:
        nm = nt.nodes.new('ShaderNodeNormalMap'); nt.links.new(nor.outputs['Color'], nm.inputs['Color'])
        nt.links.new(nm.outputs['Normal'], b.inputs['Normal'])
    b.inputs['Roughness'].default_value = rough
    b.inputs['Metallic'].default_value = metal
    return m

def plain(name, color, rough, metal=0.5, emit=None):
    m = bpy.data.materials.new(name); m.use_nodes = True
    b = m.node_tree.nodes['Principled BSDF']
    b.inputs['Base Color'].default_value = (*color, 1)
    b.inputs['Roughness'].default_value = rough
    b.inputs['Metallic'].default_value = metal
    if emit:
        b.inputs['Emission Color'].default_value = (*emit[0], 1)
        b.inputs['Emission Strength'].default_value = emit[1]
    return m

BASE_MATS = {
    'dark':      pbr('ea_dark',      'metal_plate',      metal=0.62, rough=0.44, tint=(0.34, 0.36, 0.40)),
    'titanium':  pbr('ea_titanium',  'blue_metal_plate', metal=0.60, rough=0.40, tint=(0.54, 0.68, 0.78)),
    'steel':     pbr('ea_steel',     'metal_plate',      metal=0.68, rough=0.36, tint=(0.68, 0.70, 0.74)),
    'ochre':     pbr('ea_ochre',     'rusty_metal_02',   metal=0.42, rough=0.56, tint=(0.68, 0.54, 0.36)),
    'crim':      pbr('ea_crim',      'metal_plate',      metal=0.38, rough=0.50, tint=(0.66, 0.18, 0.14)),
    'rust':      pbr('ea_rust',      'rusty_metal_02',   metal=0.48, rough=0.62, tint=(0.60, 0.46, 0.36)),
    'glow_cyan': plain('ea_glow_cyan', (0.04, 0.24, 0.34), 0.18, 0.0, ((0.26, 0.88, 1.0), 7.5)),
    'glow_amb':  plain('ea_glow_amb',  (0.28, 0.14, 0.02), 0.18, 0.0, ((1.0, 0.56, 0.12), 6.5)),
}

def make_grime_material():
    m = bpy.data.materials.new('ea_grime_bake'); m.use_nodes = True
    nt = m.node_tree; N = nt.nodes; L = nt.links
    for n in list(N): N.remove(n)
    out = N.new('ShaderNodeOutputMaterial'); em = N.new('ShaderNodeEmission')
    ao = N.new('ShaderNodeAmbientOcclusion'); ao.samples = 16; ao.inputs['Distance'].default_value = 0.85
    geo = N.new('ShaderNodeNewGeometry')
    nz = N.new('ShaderNodeTexNoise'); nz.inputs['Scale'].default_value = 3.5; nz.inputs['Detail'].default_value = 4.0
    L.new(geo.outputs['Position'], nz.inputs['Vector'])
    def remap(a, f0, f1, t0, t1):
        n = N.new('ShaderNodeMapRange'); n.clamp = True
        L.new(a, n.inputs['Value']); n.inputs['From Min'].default_value = f0; n.inputs['From Max'].default_value = f1
        n.inputs['To Min'].default_value = t0; n.inputs['To Max'].default_value = t1
        return n.outputs['Result']
    mul = N.new('ShaderNodeMath'); mul.operation = 'MULTIPLY'
    L.new(remap(ao.outputs['AO'], 0.0, 1.0, 0.46, 1.0), mul.inputs[0])
    L.new(remap(nz.outputs['Fac'], 0.35, 0.72, 0.88, 1.0), mul.inputs[1])
    L.new(mul.outputs[0], em.inputs['Color']); L.new(em.outputs[0], out.inputs['Surface'])
    return m

GRIME_MAT = make_grime_material()
GLTF_OCC = bpy.data.node_groups.new('glTF Material Output', 'ShaderNodeTree')
GLTF_OCC.interface.new_socket('Occlusion', in_out='INPUT', socket_type='NodeSocketFloat')

def merge_bm(dst, src, mat_idx):
    vmap = {v.index: dst.verts.new(v.co) for v in src.verts}
    for f in src.faces:
        nf = dst.faces.new([vmap[v.index] for v in f.verts])
        nf.material_index = mat_idx
        nf.smooth = f.smooth
    src.free()

def box(bm, c, s, rot=(0, 0, 0), mat=0, bev=0.04):
    sub = bmesh.new()
    m = Matrix.Translation(c) @ Matrix.Rotation(rot[2], 4, 'Z') @ Matrix.Rotation(rot[1], 4, 'Y') @ Matrix.Rotation(rot[0], 4, 'X') @ Matrix.Diagonal((s[0], s[1], s[2], 1))
    bmesh.ops.create_cube(sub, size=1.0, matrix=m)
    if bev > 0:
        bmesh.ops.bevel(sub, geom=list(sub.edges), offset=min(bev, min(s) * 0.24), segments=1, affect='EDGES', clamp_overlap=True)
    merge_bm(bm, sub, mat)

def cyl(bm, c, r1, r2, h, segs=12, rot=(0, 0, 0), mat=0, smooth=True):
    sub = bmesh.new()
    m = Matrix.Translation(c) @ Matrix.Rotation(rot[2], 4, 'Z') @ Matrix.Rotation(rot[1], 4, 'Y') @ Matrix.Rotation(rot[0], 4, 'X')
    bmesh.ops.create_cone(sub, cap_ends=True, cap_tris=False, segments=segs, radius1=r1, radius2=r2, depth=h, matrix=m)
    for f in sub.faces: f.smooth = smooth
    merge_bm(bm, sub, mat)

def finish_and_bake(name, bm, mat_keys, uv_scale=0.5):
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    uv = bm.loops.layers.uv.new('UVMap')
    for f in bm.faces:
        n = f.normal; ax, ay, az = abs(n.x), abs(n.y), abs(n.z)
        for lp in f.loops:
            co = lp.vert.co
            if az >= ax and az >= ay: lp[uv].uv = (co.x * uv_scale, co.y * uv_scale)
            elif ax >= ay:            lp[uv].uv = (co.y * uv_scale, co.z * uv_scale)
            else:                     lp[uv].uv = (co.x * uv_scale, co.z * uv_scale)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me); bm.free()
    cloned = []
    for k in mat_keys:
        cm = BASE_MATS[k].copy(); cm.name = f'{name}_{k}'
        me.materials.append(cm); cloned.append((k, cm))
    obj = bpy.data.objects.new(name, me)
    sc.collection.objects.link(obj)

    lm = obj.data.uv_layers.new(name='lightmap')
    obj.data.uv_layers.active = lm
    bpy.ops.object.select_all(action='DESELECT'); obj.select_set(True); bpy.context.view_layer.objects.active = obj
    bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.uv.smart_project(angle_limit=math.radians(62), island_margin=0.004, area_weight=0.0, scale_to_bounds=True)
    bpy.ops.object.mode_set(mode='OBJECT')

    img = bpy.data.images.new(f'{name}_dirt', BAKE_SIZE, BAKE_SIZE, alpha=False)
    img.generated_color = (1, 1, 1, 1)
    bo = obj.copy(); bo.data = obj.data.copy(); sc.collection.objects.link(bo)
    bo.data.materials.clear(); bo.data.materials.append(GRIME_MAT)
    nt = GRIME_MAT.node_tree
    tn = nt.nodes.get('bake_target') or nt.nodes.new('ShaderNodeTexImage'); tn.name = 'bake_target'; tn.image = img
    nt.nodes.active = tn
    for x in sc.objects: x.hide_render = (x is not bo)
    bpy.ops.object.select_all(action='DESELECT'); bo.select_set(True); bpy.context.view_layer.objects.active = bo
    sc.render.bake.margin = 6
    bpy.ops.object.bake(type='EMIT', margin=6)
    img.filepath_raw = f'{BAKE_DIR}/{name}_dirt.png'; img.file_format = 'PNG'; img.save()
    bpy.data.objects.remove(bo)
    for x in sc.objects: x.hide_render = False

    obj.data.uv_layers.active = obj.data.uv_layers['UVMap']
    obj.data.uv_layers['UVMap'].active_render = True
    img.colorspace_settings.name = 'Non-Color'
    for k, m in cloned:
        if 'glow' in k: continue
        mnt = m.node_tree
        uvn = mnt.nodes.new('ShaderNodeUVMap'); uvn.uv_map = 'lightmap'
        tex = mnt.nodes.new('ShaderNodeTexImage'); tex.image = img
        mnt.links.new(uvn.outputs['UV'], tex.inputs['Vector'])
        sp = mnt.nodes.new('ShaderNodeSeparateColor'); mnt.links.new(tex.outputs['Color'], sp.inputs['Color'])
        gn = mnt.nodes.new('ShaderNodeGroup'); gn.node_tree = GLTF_OCC
        mnt.links.new(sp.outputs['Red'], gn.inputs['Occlusion'])
    tris = sum(len(p.vertices) - 2 for p in obj.data.polygons)
    print(f'Built & baked {name}: {tris} tris')
    return obj

# ==============================================================================
# 1. addon_aegis_ring — Sleek Aerospace Titanium 6-Node Shield Emitter Halo
# ==============================================================================
bm = bmesh.new()
mkeys = ['titanium', 'dark', 'steel', 'glow_cyan']
R = 2.72
for i in range(6):
    a = i * math.pi / 3
    a_mid = a + math.pi / 6
    # Sleek tapered outer airfoil cowling segment (tilted inward 18 deg for stealth satellite silhouette)
    box(bm, (math.cos(a) * R, math.sin(a) * R, 0.16), (1.72, 0.24, 0.34), rot=(0.30, 0, a + math.pi / 2), mat=0, bev=0.04)
    # Recessed precision crystal projector node on outer face
    box(bm, (math.cos(a) * (R + 0.16), math.sin(a) * (R + 0.16), 0.18), (0.62, 0.10, 0.14), rot=(0.30, 0, a + math.pi / 2), mat=3, bev=0.01)
    # Twin fine triangulated aerospace suspension arms linking inner collar to each node
    box(bm, (math.cos(a) * (R * 0.56), math.sin(a) * (R * 0.56), 0.10), (1.42, 0.11, 0.10), rot=(0, 0.08, a), mat=1, bev=0.015)
    # Corner coupler fin between segments
    box(bm, (math.cos(a_mid) * (R * 0.94), math.sin(a_mid) * (R * 0.94), 0.16), (0.34, 0.34, 0.42), rot=(0, 0, a_mid), mat=2, bev=0.04)
# Ventral focusing lens cone (projects the cyan shield tether beam)
cyl(bm, (0, 0, -0.52), 0.62, 0.38, 0.42, segs=12, mat=1, smooth=True)
cyl(bm, (0, 0, -0.78), 0.34, 0.18, 0.26, segs=12, mat=3, smooth=True)
obj_aegis = finish_and_bake('addon_aegis_ring', bm, mkeys, uv_scale=0.65)

# ==============================================================================
# 2. addon_mortar_pod — Armored Self-Propelled Artillery (SPA) Turret
# Note: In Blender -Y => Three.js +Z forward! Barrels point forward-up (-Y, +Z)!
# ==============================================================================
bm = bmesh.new()
mkeys = ['dark', 'ochre', 'steel', 'crim', 'rust', 'glow_amb']
# Low-profile slewing turret ring collar (seats flush onto HoverTank roof)
cyl(bm, (0, 0, 0.16), 1.95, 1.85, 0.36, segs=16, mat=0, smooth=True)
# Sloped trapezoidal armored SPA turret hull
box(bm, (0, 0.15, 0.72), (3.15, 3.65, 1.02), rot=(0.04, 0, 0), mat=1, bev=0.10)
box(bm, (0, -0.15, 1.24), (2.45, 2.55, 0.36), rot=(0.10, 0, 0), mat=0, bev=0.08)
# Sloped ERA (Explosive Reactive Armor) side cheek blocks
for sx in (-1, 1):
    for sy in (-0.85, 0.05, 0.95):
        box(bm, (sx * 1.66, sy, 0.72), (0.28, 0.76, 0.78), rot=(0, sx * -0.22, 0), mat=3, bev=0.03)
    # Rear bustle ammo magazine box & exhaust louvers
    box(bm, (sx * 0.95, 2.15, 0.85), (1.05, 0.88, 0.82), rot=(-0.08, 0, 0), mat=0, bev=0.06)
# Twin heavy elevation-angled (42 deg) rifled howitzer barrels pointing forward-up (-Y, +Z)
for sx in (-0.78, 0.78):
    # Armored gun cradle mantlet
    box(bm, (sx, -1.05, 1.28), (0.72, 1.15, 0.76), rot=(0.74, 0, 0), mat=0, bev=0.06)
    # Main tapered howitzer barrel + thermal shroud + slotted muzzle brake
    cyl(bm, (sx, -2.05, 2.25), 0.36, 0.28, 3.45, segs=12, rot=(0.74, 0, 0), mat=2, smooth=True)
    cyl(bm, (sx, -1.52, 1.74), 0.44, 0.40, 1.15, segs=10, rot=(0.74, 0, 0), mat=0, smooth=False)
    cyl(bm, (sx, -3.18, 3.34), 0.38, 0.36, 0.56, segs=8,  rot=(0.74, 0, 0), mat=0, smooth=False)
    # Twin hydraulic recoil recuperator cylinders beneath barrel
    cyl(bm, (sx, -1.68, 1.48), 0.11, 0.11, 1.65, segs=8,  rot=(0.74, 0, 0), mat=4, smooth=True)
# Compact counter-battery radar dish & commander's cupola on rear roof
cyl(bm, (-0.75, 1.25, 1.52), 0.45, 0.40, 0.32, segs=10, mat=0, smooth=True)
box(bm, (0.72, 1.35, 1.78), (0.92, 0.14, 0.52), rot=(0.25, 0, -0.35), mat=2, bev=0.02)
cyl(bm, (0.72, 1.35, 1.48), 0.12, 0.14, 0.35, segs=8, mat=0, smooth=True)
# Slim recessed amber fire-control optic strip on front glacis
box(bm, (0, -1.68, 0.86), (1.05, 0.12, 0.16), mat=5, bev=0.01)
obj_mortar = finish_and_bake('addon_mortar_pod', bm, mkeys, uv_scale=0.45)

objs = [obj_aegis, obj_mortar]
bpy.ops.object.select_all(action='DESELECT')
for o in objs: o.select_set(True)
bpy.ops.export_scene.gltf(
    filepath=OUT, export_format='GLB', use_selection=True, export_apply=True,
    export_materials='EXPORT', export_texcoords=True, export_normals=True, export_yup=True
)
print('Exported', OUT, os.path.getsize(OUT) // 1024, 'KB', [o.name for o in objs])
