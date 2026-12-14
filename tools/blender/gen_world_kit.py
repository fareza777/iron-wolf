# AAA Battlefield & Industrial World Props Kit for IRON WOLF — Angelo 2.3.0 (Blender 5.3) + Cycles AO Bake
# Builds 7 grounded, detailed military/industrial props with Poly Haven PBR + Cycles EMIT AO/grime UV2 lightmaps:
#   pylon_tower, prop_bunker, prop_radar_van, prop_cargo_rack,
#   prop_blast_wall, prop_pipe_manifold, prop_flood_tower
# Run: "C:\Users\ASUS\AppData\Local\Programs\Angelo\Angelo.exe" -b --python tools/blender/gen_world_kit.py
import bpy, bmesh, os, math
from mathutils import Vector, Matrix

OUT = r'C:/Crazy Games 2a/tools/raw/world_kit.glb'
BAKE_DIR = r'C:/Crazy Games 2a/tools/raw/bake'
os.makedirs(BAKE_DIR, exist_ok=True)
PH = os.path.expanduser('~/AppData/Local/rust-blender-mcp/assets/polyhaven')
BAKE_SIZE = 512

bpy.ops.wm.read_homefile(use_empty=True)
sc = bpy.context.scene
sc.render.engine = 'CYCLES'
sc.cycles.device = 'CPU'
sc.cycles.samples = 16

def pbr(name, ph, metal=0.35, rough=0.65, tint=None):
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

def plain(name, color, rough, metal=0.4, emit=None):
    m = bpy.data.materials.new(name); m.use_nodes = True
    b = m.node_tree.nodes['Principled BSDF']
    b.inputs['Base Color'].default_value = (*color, 1)
    b.inputs['Roughness'].default_value = rough
    b.inputs['Metallic'].default_value = metal
    if emit:
        b.inputs['Emission Color'].default_value = (*emit[0], 1)
        b.inputs['Emission Strength'].default_value = emit[1]
    return m

# Balanced weathered military/industrial PBR palette (calibrated for aoMap^1.6 without crushing to black!)
BASE_MATS = {
    'concrete': pbr('wk_concrete', 'preconcrete_wall_001', metal=0.04, rough=0.86, tint=(0.64, 0.62, 0.58)),
    'conc_dk':  pbr('wk_conc_dk',  'concrete_layers_02',   metal=0.05, rough=0.84, tint=(0.46, 0.44, 0.42)),
    'steel':    pbr('wk_steel',    'metal_plate',          metal=0.64, rough=0.44, tint=(0.56, 0.58, 0.62)),
    'gunmetal': pbr('wk_gunmetal', 'metal_plate',          metal=0.58, rough=0.48, tint=(0.36, 0.38, 0.42)),
    'blue_stl': pbr('wk_blue_stl', 'blue_metal_plate',     metal=0.56, rough=0.48, tint=(0.48, 0.60, 0.68)),
    'olive':    pbr('wk_olive',    'green_metal_rust',     metal=0.34, rough=0.62, tint=(0.56, 0.60, 0.48)),
    'rust':     pbr('wk_rust',     'rusty_metal_02',       metal=0.48, rough=0.64, tint=(0.66, 0.52, 0.42)),
    'crimson':  pbr('wk_crimson',  'metal_plate',          metal=0.38, rough=0.54, tint=(0.62, 0.19, 0.14)),
    'hazard':   pbr('wk_hazard',   'metal_plate',          metal=0.28, rough=0.58, tint=(0.76, 0.56, 0.18)),
    'glow_amb': plain('wk_glow_amb', (0.30, 0.18, 0.04), 0.18, 0.0, ((1.0, 0.66, 0.22), 5.5)),
    'glow_red': plain('wk_glow_red', (0.28, 0.03, 0.02), 0.18, 0.0, ((1.0, 0.16, 0.08), 6.5)),
}

def make_grime_material():
    m = bpy.data.materials.new('wk_grime_bake'); m.use_nodes = True
    nt = m.node_tree; N = nt.nodes; L = nt.links
    for n in list(N): N.remove(n)
    out = N.new('ShaderNodeOutputMaterial'); em = N.new('ShaderNodeEmission')
    ao = N.new('ShaderNodeAmbientOcclusion'); ao.samples = 16; ao.inputs['Distance'].default_value = 1.6
    geo = N.new('ShaderNodeNewGeometry')
    def math_(op, a, b=None, v=None):
        n = N.new('ShaderNodeMath'); n.operation = op
        L.new(a, n.inputs[0])
        if b is not None: L.new(b, n.inputs[1])
        elif v is not None: n.inputs[1].default_value = v
        return n.outputs[0]
    def remap(a, f0, f1, t0, t1):
        n = N.new('ShaderNodeMapRange'); n.clamp = True
        L.new(a, n.inputs['Value']); n.inputs['From Min'].default_value = f0; n.inputs['From Max'].default_value = f1
        n.inputs['To Min'].default_value = t0; n.inputs['To Max'].default_value = t1
        return n.outputs[0]
    vm = N.new('ShaderNodeVectorMath'); vm.operation = 'MULTIPLY'
    L.new(geo.outputs['Position'], vm.inputs[0]); vm.inputs[1].default_value = (1.6, 1.6, 0.22)
    nz = N.new('ShaderNodeTexNoise'); nz.inputs['Scale'].default_value = 1.8; nz.inputs['Detail'].default_value = 5.0
    L.new(vm.outputs[0], nz.inputs['Vector'])
    sep = N.new('ShaderNodeSeparateXYZ'); L.new(geo.outputs['Position'], sep.inputs[0])
    f = remap(ao.outputs['AO'], 0.0, 1.0, 0.44, 1.0)
    f = math_('MULTIPLY', f, remap(nz.outputs['Fac'], 0.35, 0.72, 0.82, 1.0))
    f = math_('MULTIPLY', f, remap(sep.outputs['Z'], -0.2, 1.8, 0.74, 1.0))
    L.new(f, em.inputs['Color']); L.new(em.outputs[0], out.inputs['Surface'])
    return m

GRIME_MAT = make_grime_material()
GLTF_OCC = bpy.data.node_groups.new('glTF Material Output', 'ShaderNodeTree')
GLTF_OCC.interface.new_socket('Occlusion', in_out='INPUT', socket_type='NodeSocketFloat')

def make_ground_plane():
    bm = bmesh.new()
    bmesh.ops.create_grid(bm, x_segments=1, y_segments=1, size=48.0)
    me = bpy.data.meshes.new('_ao_ground')
    bm.to_mesh(me); bm.free()
    o = bpy.data.objects.new('_ao_ground', me)
    sc.collection.objects.link(o)
    return o

GROUND = make_ground_plane()

def merge_bm(dst, src, mat_idx):
    vmap = {v: dst.verts.new(v.co) for v in src.verts}
    for f in src.faces:
        nf = dst.faces.new([vmap[v] for v in f.verts])
        nf.material_index = mat_idx
        nf.smooth = f.smooth
    src.free()

def box(bm, c, s, rot=(0, 0, 0), mat=0, bev=0.06):
    sub = bmesh.new()
    m = Matrix.Translation(c) @ Matrix.Rotation(rot[2], 4, 'Z') @ Matrix.Rotation(rot[1], 4, 'Y') @ Matrix.Rotation(rot[0], 4, 'X') @ Matrix.Diagonal((s[0], s[1], s[2], 1))
    bmesh.ops.create_cube(sub, size=1.0, matrix=m)
    if bev > 0:
        bmesh.ops.bevel(sub, geom=list(sub.edges), offset=min(bev, min(s) * 0.22), segments=1, affect='EDGES', clamp_overlap=True)
    merge_bm(bm, sub, mat)

def cyl(bm, c, r1, r2, h, segs=12, rot=(0, 0, 0), mat=0, smooth=True):
    sub = bmesh.new()
    m = Matrix.Translation(c) @ Matrix.Rotation(rot[2], 4, 'Z') @ Matrix.Rotation(rot[1], 4, 'Y') @ Matrix.Rotation(rot[0], 4, 'X')
    bmesh.ops.create_cone(sub, cap_ends=True, cap_tris=False, segments=segs, radius1=r1, radius2=r2, depth=h, matrix=m)
    for f in sub.faces: f.smooth = smooth
    merge_bm(bm, sub, mat)

def strut(bm, p0, p1, thick=0.32, mat=0):
    v0, v1 = Vector(p0), Vector(p1)
    d = v1 - v0; L = d.length; mid = (v0 + v1) * 0.5
    q = Vector((0, 0, 1)).rotation_difference(d.normalized())
    sub = bmesh.new()
    m = Matrix.Translation(mid) @ q.to_matrix().to_4x4() @ Matrix.Diagonal((thick, thick, L, 1))
    bmesh.ops.create_cube(sub, size=1.0, matrix=m)
    merge_bm(bm, sub, mat)

def finish_and_bake(name, bm, mat_keys, uv_scale=0.30):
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
    for x in sc.objects:
        x.hide_render = (x is not bo) and (x is not GROUND)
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

objs = []

# ==============================================================================
# 1. pylon_tower — High-Voltage Steel Lattice Transmission Tower (100% welded, NO tacky blinking light!)
# ==============================================================================
bm = bmesh.new()
mkeys = ['rust', 'steel', 'concrete']
h = 36.0; bw, tw = 4.6, 1.15
for sx in (-1, 1):
    for sy in (-1, 1):
        box(bm, (sx * bw, sy * bw, 0.7), (1.45, 1.45, 1.4), mat=2, bev=0.08)
        strut(bm, (sx * bw, sy * bw, 1.2), (sx * tw, sy * tw, h), 0.36, mat=0)
# Horizontal & X-bracing welded cleanly on all 4 faces at every tier
levels = [6.5, 13.0, 19.5, 26.0, 32.5, 35.8]
prev_z, prev_w = 1.4, bw
for z in levels:
    t = z / h
    w = bw + (tw - bw) * t
    box(bm, (0, w, z), (w * 2, 0.24, 0.24), mat=0, bev=0)
    box(bm, (0, -w, z), (w * 2, 0.24, 0.24), mat=0, bev=0)
    box(bm, (w, 0, z), (0.24, w * 2, 0.24), mat=0, bev=0)
    box(bm, (-w, 0, z), (0.24, w * 2, 0.24), mat=0, bev=0)
    # Cross diagonals connecting previous ring cleanly to current ring
    strut(bm, (-prev_w, prev_w, prev_z), (w, w, z), 0.16, mat=0)
    strut(bm, (prev_w, -prev_w, prev_z), (-w, -w, z), 0.16, mat=0)
    strut(bm, (prev_w, prev_w, prev_z), (w, -w, z), 0.16, mat=0)
    strut(bm, (-prev_w, -prev_w, prev_z), (-w, w, z), 0.16, mat=0)
    prev_z, prev_w = z, w
# Two wide welded cross-arms with solid insulator strings
for z, span in ((26.0, 14.0), (33.5, 11.0)):
    box(bm, (0, 0, z), (span, 0.72, 0.72), mat=0, bev=0.04)
    box(bm, (0, 0, z + 0.85), (span * 0.78, 0.34, 0.34), mat=0, bev=0.02)
    for sx in (-1, 1):
        strut(bm, (sx * (tw + 0.4), 0, z + 2.2), (sx * (span * 0.48), 0, z + 0.2), 0.20, mat=0)
        cyl(bm, (sx * (span * 0.47), 0, z - 1.05), 0.22, 0.22, 1.75, segs=8, mat=1, smooth=True)
# Clean welded lightning spire cap (NO giant glowing red bulb!)
box(bm, (0, 0, h + 0.2), (2.5, 2.5, 0.4), mat=1, bev=0.04)
cyl(bm, (0, 0, h + 2.6), 0.18, 0.06, 4.6, segs=6, mat=1, smooth=False)
objs.append(finish_and_bake('pylon_tower', bm, mkeys, uv_scale=0.30))

# ==============================================================================
# 1B. prop_comms_tower — Solid Welded Military Radar & Comms Tower (NO floating parts, NO blinking red ball!)
# ==============================================================================
bm = bmesh.new()
mkeys = ['concrete', 'conc_dk', 'gunmetal', 'steel', 'rust']
# Solid anchored reinforced concrete base bunker (z=0..4.6m)
box(bm, (0, 0, 0.5), (9.4, 9.4, 1.0), mat=1, bev=0.12)
box(bm, (0, 0, 2.6), (8.2, 8.2, 3.6), mat=0, bev=0.14)
box(bm, (0, 0, 4.5), (8.6, 8.6, 0.5), mat=1, bev=0.08)
# 4 continuous tapered steel truss legs welded directly from roof (z=4.5) into upper deck (z=35.5)
th = 35.5; tb = 3.2; tt = 1.5
for sx in (-1, 1):
    for sy in (-1, 1):
        strut(bm, (sx * tb, sy * tb, 4.5), (sx * tt, sy * tt, th), 0.42, mat=2)
prev_z, prev_w = 4.5, tb
for z in (10.5, 16.5, 22.5, 28.5, 34.5):
    t = (z - 4.5) / (th - 4.5)
    w = tb + (tt - tb) * t
    box(bm, (0, w, z), (w * 2, 0.28, 0.28), mat=2, bev=0)
    box(bm, (0, -w, z), (w * 2, 0.28, 0.28), mat=2, bev=0)
    box(bm, (w, 0, z), (0.28, w * 2, 0.28), mat=2, bev=0)
    box(bm, (-w, 0, z), (0.28, w * 2, 0.28), mat=2, bev=0)
    strut(bm, (-prev_w, prev_w, prev_z), (w, w, z), 0.18, mat=4)
    strut(bm, (prev_w, -prev_w, prev_z), (-w, -w, z), 0.18, mat=4)
    strut(bm, (prev_w, prev_w, prev_z), (w, -w, z), 0.18, mat=4)
    strut(bm, (-prev_w, -prev_w, prev_z), (-w, w, z), 0.18, mat=4)
    prev_z, prev_w = z, w
# Solid welded upper electronics deck & parapet railing (z=35.2..37.2m)
box(bm, (0, 0, 35.5), (5.6, 5.6, 0.9), mat=2, bev=0.08)
box(bm, (0, 0.4, 37.2), (3.8, 3.4, 2.5), mat=3, bev=0.10)
for s in (-2.6, 2.6):
    box(bm, (0, s, 36.6), (5.4, 0.16, 0.16), mat=3, bev=0)
    box(bm, (s, 0, 36.6), (0.16, 5.4, 0.16), mat=3, bev=0)
# Solid welded mounting arm + parabolic radar dish bolted directly to the electronics housing
box(bm, (0, -1.6, 37.4), (1.1, 1.4, 1.1), mat=2, bev=0.05)
cyl(bm, (0, -2.4, 37.6), 2.4, 0.55, 1.0, segs=14, rot=(math.pi * 0.42, 0, 0), mat=3, smooth=True)
cyl(bm, (0, -3.1, 37.8), 0.12, 0.12, 1.4, segs=8, rot=(math.pi * 0.42, 0, 0), mat=2, smooth=True)
# Continuous central mast welded directly into the electronics cabin roof (z=38.4..46.5m — ZERO floating gap!)
cyl(bm, (0, 0.4, 42.4), 0.34, 0.12, 8.2, segs=8, mat=3, smooth=False)
for mz in (40.5, 43.2):
    box(bm, (0, 0.4, mz), (2.4, 0.18, 0.18), mat=2, bev=0)
objs.append(finish_and_bake('prop_comms_tower', bm, mkeys, uv_scale=0.25))

# ==============================================================================
# 2. prop_bunker — Reinforced Dominion Concrete Field Pillbox & Command Bunker
# ==============================================================================
bm = bmesh.new()
mkeys = ['concrete', 'conc_dk', 'gunmetal', 'steel', 'rust', 'hazard', 'glow_amb']
# Wide sloped concrete casemate plinth & thick overhanging blast roof
box(bm, (0, 0, 0.35), (10.2, 8.2, 0.7), mat=1, bev=0.10)
box(bm, (0, 0, 2.05), (9.0, 7.0, 3.0), mat=0, bev=0.16)
box(bm, (0, -0.35, 3.85), (9.8, 7.8, 0.85), mat=1, bev=0.14)
# Sloped outer concrete buttresses on corners
for sx in (-1, 1):
    for sy in (-1, 1):
        box(bm, (sx * 4.45, sy * 3.25, 1.75), (1.15, 1.35, 2.95), rot=(sy * -0.18, sx * 0.18, 0), mat=1, bev=0.08)
# Recessed armored front firing embrasure with steel shutters & warm interior tactical glow
box(bm, (0, -3.52, 2.45), (5.6, 0.65, 1.15), mat=2, bev=0.06)
box(bm, (0, -3.72, 2.45), (4.6, 0.12, 0.34), mat=6, bev=0.01)
for sx in (-1.5, 0.0, 1.5):
    box(bm, (sx, -3.76, 2.45), (0.22, 0.28, 0.92), mat=3, bev=0.02)
# Heavy bolted steel blast door on rear face
box(bm, (0, 3.55, 1.65), (2.2, 0.42, 2.5), mat=2, bev=0.05)
box(bm, (0, 3.74, 2.65), (1.8, 0.12, 0.22), mat=5, bev=0.02)
# Roof HVAC / diesel generator unit, protective sandbag parapet wall & whip comms masts
box(bm, (-2.2, 1.0, 4.75), (2.8, 2.1, 1.15), mat=4, bev=0.07)
for k in range(4):
    box(bm, (-2.9 + k * 0.45, -0.06, 4.75), (0.14, 0.18, 0.72), mat=3, bev=0.01)
box(bm, (2.2, -2.8, 4.58), (3.8, 0.65, 0.72), mat=0, bev=0.08)
cyl(bm, (3.4, 2.4, 6.2), 0.05, 0.09, 3.8, segs=6, mat=3, smooth=False)
cyl(bm, (3.9, 2.1, 5.7), 0.04, 0.07, 2.8, segs=6, mat=3, smooth=False)
objs.append(finish_and_bake('prop_bunker', bm, mkeys, uv_scale=0.28))

# ==============================================================================
# 3. prop_radar_van — Mobile Tactical Phased-Array Radar & Sensor Shelter
# ==============================================================================
bm = bmesh.new()
mkeys = ['olive', 'gunmetal', 'steel', 'rust', 'hazard', 'glow_amb', 'glow_red']
# Leveling outrigger skid pads + armored steel equipment shelter container
for sx in (-1, 1):
    for sy in (-1, 1):
        box(bm, (sx * 2.45, sy * 3.15, 0.22), (0.95, 0.95, 0.44), mat=1, bev=0.04)
        cyl(bm, (sx * 2.35, sy * 3.05, 0.72), 0.18, 0.18, 0.75, segs=8, mat=2, smooth=True)
box(bm, (0, 0, 2.05), (4.2, 6.8, 2.85), mat=0, bev=0.10)
# Corner steel reinforcement rails & side louver vents
for sx in (-2.12, 2.12):
    box(bm, (sx, 0, 0.72), (0.16, 6.8, 0.24), mat=1, bev=0.02)
    box(bm, (sx, 0, 3.38), (0.16, 6.8, 0.24), mat=1, bev=0.02)
    for k in range(5):
        box(bm, (sx, -1.6 + k * 0.45, 2.15), (0.14, 0.24, 1.15), mat=2, bev=0.01)
# Rear auxiliary generator pack & exhaust pipe
box(bm, (0, 3.85, 1.65), (2.8, 1.15, 1.85), mat=3, bev=0.06)
cyl(bm, (1.1, 4.15, 3.35), 0.14, 0.16, 2.2, segs=8, mat=3, smooth=True)
# Elevated armored pedestal + tilted multi-panel phased-array radar dish
cyl(bm, (0, -0.6, 4.35), 0.95, 0.72, 1.85, segs=10, mat=1, smooth=True)
box(bm, (0, -0.6, 5.45), (1.45, 1.65, 0.75), mat=2, bev=0.06)
box(bm, (0, -1.15, 6.95), (4.65, 0.42, 2.65), rot=(0.24, 0, 0.18), mat=2, bev=0.06)
box(bm, (0, -1.36, 6.95), (4.25, 0.14, 2.25), rot=(0.24, 0, 0.18), mat=1, bev=0.02)
# Hazard bumper stripe & status beacons
box(bm, (0, -3.44, 0.85), (3.8, 0.14, 0.28), mat=4, bev=0.02)
cyl(bm, (-1.65, -2.95, 3.75), 0.16, 0.16, 0.35, segs=8, mat=5, smooth=True)
cyl(bm, ( 1.85, -1.15, 8.45), 0.14, 0.14, 0.32, segs=8, mat=6, smooth=True)
objs.append(finish_and_bake('prop_radar_van', bm, mkeys, uv_scale=0.35))

# ==============================================================================
# 4. prop_cargo_rack — Armored Military Logistics Supply & Munitions Skid
# ==============================================================================
bm = bmesh.new()
mkeys = ['gunmetal', 'olive', 'steel', 'rust', 'hazard', 'crimson']
# Heavy welded flatrack skid base
box(bm, (0, 0, 0.22), (5.6, 3.8, 0.32), mat=0, bev=0.04)
for sy in (-1.65, 0.0, 1.65):
    box(bm, (0, sy, 0.08), (5.6, 0.26, 0.16), mat=3, bev=0.02)
# Corner steel containment stanchions
for sx in (-2.65, 2.65):
    for sy in (-1.75, 1.75):
        box(bm, (sx, sy, 1.35), (0.18, 0.18, 2.25), mat=0, bev=0.02)
# Stacked beveled military munitions crates & reinforced steel ammo cases
box(bm, (-1.25, -0.55, 1.05), (2.35, 1.85, 1.35), mat=1, bev=0.06)
box(bm, (-1.25,  1.02, 0.92), (2.15, 1.05, 1.08), mat=2, bev=0.05)
box(bm, (-1.15, -0.45, 2.12), (1.85, 1.45, 0.85), rot=(0, 0, 0.08), mat=1, bev=0.05)
box(bm, ( 1.35,  0.65, 1.02), (2.05, 1.65, 1.28), rot=(0, 0, -0.05), mat=0, bev=0.06)
# Twin upright industrial coolant/oil drums strapped in front-right bay
for dx in (0.95, 1.85):
    cyl(bm, (dx, -0.95, 1.12), 0.42, 0.42, 1.48, segs=12, mat=5, smooth=True)
    cyl(bm, (dx, -0.95, 1.12), 0.45, 0.45, 0.14, segs=12, mat=2, smooth=True)
# Hazard cargo banding
box(bm, (-1.25, -1.49, 1.05), (2.0, 0.08, 0.22), mat=4, bev=0.01)
box(bm, ( 1.35,  1.49, 1.02), (1.6, 0.08, 0.22), mat=4, bev=0.01)
objs.append(finish_and_bake('prop_cargo_rack', bm, mkeys, uv_scale=0.45))

# ==============================================================================
# 5. prop_blast_wall — Heavy Modular Concrete T-Wall Military Blast Barrier
# ==============================================================================
bm = bmesh.new()
mkeys = ['concrete', 'conc_dk', 'steel', 'hazard', 'rust']
# 2 segmented sloped T-wall reinforced concrete shields with heavy base footing
for sx in (-2.15, 2.15):
    # Broad heavy base footing
    box(bm, (sx, 0, 0.32), (4.1, 2.45, 0.64), mat=1, bev=0.08)
    # Tapered sloped main concrete blast shield slab
    box(bm, (sx, 0, 2.05), (3.95, 1.05, 3.15), mat=0, bev=0.10)
    box(bm, (sx, 0, 3.72), (3.85, 0.72, 0.32), mat=1, bev=0.06)
    # Bolted steel structural buttress ribs front & back
    for rx in (-1.25, 1.25):
        box(bm, (sx + rx, -0.68, 1.45), (0.36, 0.72, 2.25), rot=(0.24, 0, 0), mat=2, bev=0.03)
        box(bm, (sx + rx,  0.68, 1.45), (0.36, 0.72, 2.25), rot=(-0.24, 0, 0), mat=2, bev=0.03)
    # Top steel lifting lugs + subtle weathered hazard reflector strip
    for lx in (-1.35, 1.35):
        box(bm, (sx + lx, 0, 3.98), (0.28, 0.14, 0.28), mat=4, bev=0.02)
    box(bm, (sx, -0.55, 2.95), (2.4, 0.08, 0.24), mat=3, bev=0.01)
# Center steel splice clamp joining the two concrete sections
box(bm, (0, 0, 2.05), (0.48, 1.24, 2.85), mat=2, bev=0.04)
objs.append(finish_and_bake('prop_blast_wall', bm, mkeys, uv_scale=0.35))

# ==============================================================================
# 6. prop_pipe_manifold — Industrial Pump Valve Station & Heat Exchanger
# ==============================================================================
bm = bmesh.new()
mkeys = ['concrete', 'blue_stl', 'rust', 'steel', 'gunmetal', 'crimson']
# Concrete curb pad & steel grating deck
box(bm, (0, 0, 0.26), (7.2, 4.4, 0.52), mat=0, bev=0.08)
box(bm, (0, -0.2, 0.56), (6.4, 3.6, 0.12), mat=4, bev=0.02)
# 3 large horizontal pressure header pipes with bolted flanges & valve handwheels
for i, (py, pz, mk) in enumerate(((-0.95, 1.35, 1), (0.0, 1.75, 1), (0.95, 1.35, 2))):
    cyl(bm, (0, py, pz), 0.36, 0.36, 6.2, segs=12, rot=(0, math.pi * 0.5, 0), mat=mk, smooth=True)
    for px in (-2.4, -0.8, 0.8, 2.4):
        cyl(bm, (px, py, pz), 0.48, 0.48, 0.16, segs=12, rot=(0, math.pi * 0.5, 0), mat=4, smooth=True)
    # Pipe support stanchions
    for px in (-2.0, 2.0):
        box(bm, (px, py, pz * 0.5), (0.24, 0.42, pz - 0.35), mat=4, bev=0.02)
    # Red valve stem & handwheel on top
    vx = -0.35 + i * 0.75
    cyl(bm, (vx, py, pz + 0.55), 0.08, 0.08, 0.55, segs=8, mat=3, smooth=True)
    cyl(bm, (vx, py, pz + 0.85), 0.32, 0.32, 0.07, segs=10, mat=5, smooth=True)
# Vertical pressurized surge tank + twin heat-exchanger drums on right end
cyl(bm, (2.25, 0.85, 2.45), 0.92, 0.92, 3.6, segs=14, mat=2, smooth=True)
cyl(bm, (2.25, 0.85, 4.25), 0.86, 0.42, 0.48, segs=14, mat=3, smooth=True)
cyl(bm, (2.25, 0.85, 1.45), 0.98, 0.98, 0.22, segs=14, mat=4, smooth=True)
cyl(bm, (2.25, 0.85, 3.25), 0.98, 0.98, 0.22, segs=14, mat=4, smooth=True)
objs.append(finish_and_bake('prop_pipe_manifold', bm, mkeys, uv_scale=0.40))

# ==============================================================================
# 7. prop_flood_tower — Grounded Battlefield Generator Floodlight Mast
# ==============================================================================
bm = bmesh.new()
mkeys = ['gunmetal', 'hazard', 'steel', 'rust', 'glow_amb']
# Wheeled heavy diesel generator trailer with 4 deployed stabilizer jacks
box(bm, (0, 0, 0.95), (2.4, 3.4, 1.25), mat=0, bev=0.07)
box(bm, (0, 0, 1.62), (2.25, 3.25, 0.24), mat=1, bev=0.04)
for sx in (-1.35, 1.35):
    cyl(bm, (sx, 0.2, 0.52), 0.52, 0.52, 0.34, segs=12, rot=(0, math.pi * 0.5, 0), mat=0, smooth=True)
    for sy in (-1.55, 1.55):
        box(bm, (sx * 1.05, sy, 0.38), (0.28, 0.28, 0.76), mat=2, bev=0.02)
# Telescoping steel lattice floodlight mast (11.2m tall)
for sx in (-0.28, 0.28):
    for sy in (-0.28, 0.28):
        strut(bm, (sx, sy, 1.6), (sx * 0.65, sy * 0.65, 10.8), 0.09, mat=2)
for z in (3.5, 5.5, 7.5, 9.5):
    box(bm, (0, 0, z), (0.58, 0.58, 0.10), mat=3, bev=0)
# Top cross-bar with 4 grounded downward-angled sodium floodlight lamps!
box(bm, (0, 0, 11.0), (3.4, 0.24, 0.24), mat=0, bev=0.02)
for lx in (-1.35, -0.48, 0.48, 1.35):
    box(bm, (lx, -0.18, 11.15), (0.64, 0.42, 0.48), rot=(0.45, 0, 0), mat=0, bev=0.03)
    box(bm, (lx, -0.38, 11.06), (0.52, 0.08, 0.36), rot=(0.45, 0, 0), mat=4, bev=0.01)
objs.append(finish_and_bake('prop_flood_tower', bm, mkeys, uv_scale=0.45))

bpy.data.objects.remove(GROUND)
bpy.ops.object.select_all(action='DESELECT')
for o in objs: o.select_set(True)
bpy.ops.export_scene.gltf(
    filepath=OUT, export_format='GLB', use_selection=True, export_apply=True,
    export_materials='EXPORT', export_texcoords=True, export_normals=True, export_yup=True
)
print('Exported', OUT, os.path.getsize(OUT) // 1024, 'KB', [o.name for o in objs])
