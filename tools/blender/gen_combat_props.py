# AAA Hard-Surface Military Combat Props for IRON WOLF — Angelo 2.3.0 (Blender 5.3) + Cycles AO Bake
# Builds: turret_base, turret_head (rotates cleanly on base), relay_beacon, fuel_barrel (3-tank armored skid).
# Poly Haven PBR textures + beveled hard-surface geometry + Cycles EMIT AO/grime UV2 lightmap -> tools/raw/combat_props.glb
# Run: "C:\Users\ASUS\AppData\Local\Programs\Angelo\Angelo.exe" -b --python tools/blender/gen_combat_props.py
import bpy, bmesh, os, math
from mathutils import Vector, Matrix

OUT = r'C:/Crazy Games 2a/tools/raw/combat_props.glb'
BAKE_DIR = r'C:/Crazy Games 2a/tools/raw/bake'
os.makedirs(BAKE_DIR, exist_ok=True)
PH = os.path.expanduser('~/AppData/Local/rust-blender-mcp/assets/polyhaven')
BAKE_SIZE = 512

bpy.ops.wm.read_homefile(use_empty=True)
sc = bpy.context.scene
sc.render.engine = 'CYCLES'
sc.cycles.device = 'CPU'
sc.cycles.samples = 16

def pbr(name, ph, metal=0.45, rough=0.58, tint=None):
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

# Weathered, grounded military PBR palette (no flat toy plastic!)
BASE_MATS = {
    'concrete': pbr('cp_concrete', 'preconcrete_wall_001', metal=0.04, rough=0.86, tint=(0.64, 0.62, 0.58)),
    'gunmetal': pbr('cp_gunmetal', 'metal_plate',          metal=0.58, rough=0.46, tint=(0.40, 0.42, 0.46)),
    'slate':    pbr('cp_slate',    'blue_metal_plate',     metal=0.54, rough=0.48, tint=(0.48, 0.54, 0.60)),
    'steel':    pbr('cp_steel',    'metal_plate',          metal=0.68, rough=0.38, tint=(0.66, 0.68, 0.72)),
    'rust':     pbr('cp_rust',     'rusty_metal_02',       metal=0.46, rough=0.64, tint=(0.64, 0.50, 0.40)),
    'crimson':  pbr('cp_crimson',  'metal_plate',          metal=0.36, rough=0.54, tint=(0.64, 0.18, 0.14)),
    'fuelred':  pbr('cp_fuelred',  'rusty_metal_02',       metal=0.32, rough=0.56, tint=(0.76, 0.24, 0.16)),
    'hazard':   pbr('cp_hazard',   'metal_plate',          metal=0.28, rough=0.58, tint=(0.74, 0.54, 0.16)),
    'dark':     pbr('cp_dark',     'metal_plate',          metal=0.65, rough=0.46, tint=(0.24, 0.25, 0.28)),
    'brass':    pbr('cp_brass',    'metal_plate',          metal=0.72, rough=0.38, tint=(0.76, 0.60, 0.28)),
    'glow_red': plain('cp_glow_red', (0.28, 0.02, 0.02), 0.18, 0.0, ((1.0, 0.16, 0.08), 8.0)),
    'glow_amb': plain('cp_glow_amb', (0.28, 0.14, 0.02), 0.18, 0.0, ((1.0, 0.55, 0.12), 5.5)),
}

def make_grime_material():
    m = bpy.data.materials.new('cp_grime_bake'); m.use_nodes = True
    nt = m.node_tree; N = nt.nodes; L = nt.links
    for n in list(N): N.remove(n)
    out = N.new('ShaderNodeOutputMaterial'); em = N.new('ShaderNodeEmission')
    ao = N.new('ShaderNodeAmbientOcclusion'); ao.samples = 16; ao.inputs['Distance'].default_value = 1.15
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
        return n.outputs['Result']
    vm = N.new('ShaderNodeVectorMath'); vm.operation = 'MULTIPLY'
    L.new(geo.outputs['Position'], vm.inputs[0]); vm.inputs[1].default_value = (2.2, 2.2, 0.35)
    nz = N.new('ShaderNodeTexNoise'); nz.inputs['Scale'].default_value = 2.6; nz.inputs['Detail'].default_value = 5.0
    L.new(vm.outputs[0], nz.inputs['Vector'])
    sep = N.new('ShaderNodeSeparateXYZ'); L.new(geo.outputs['Position'], sep.inputs[0])
    f = remap(ao.outputs['AO'], 0.0, 1.0, 0.44, 1.0)
    f = math_('MULTIPLY', f, remap(nz.outputs['Fac'], 0.35, 0.72, 0.84, 1.0))
    f = math_('MULTIPLY', f, remap(sep.outputs['Z'], -0.2, 1.4, 0.78, 1.0))
    L.new(f, em.inputs['Color']); L.new(em.outputs[0], out.inputs['Surface'])
    return m

GRIME_MAT = make_grime_material()
GLTF_OCC = bpy.data.node_groups.new('glTF Material Output', 'ShaderNodeTree')
GLTF_OCC.interface.new_socket('Occlusion', in_out='INPUT', socket_type='NodeSocketFloat')

# Ground blocker plane for realistic contact shadow AO during baking
def make_ground_plane():
    bm = bmesh.new()
    bmesh.ops.create_grid(bm, x_segments=1, y_segments=1, size=24.0)
    me = bpy.data.meshes.new('_ao_ground')
    bm.to_mesh(me); bm.free()
    o = bpy.data.objects.new('_ao_ground', me)
    sc.collection.objects.link(o)
    return o

GROUND = make_ground_plane()

def merge_bm(dst, src, mat_idx):
    vmap = {v.index: dst.verts.new(v.co) for v in src.verts}
    for f in src.faces:
        nf = dst.faces.new([vmap[v.index] for v in f.verts])
        nf.material_index = mat_idx
        nf.smooth = f.smooth
    src.free()

def add_box(bm, center, size, rot=(0, 0, 0), mat=0, bev=0.06):
    sub = bmesh.new()
    m = Matrix.Translation(center) @ Matrix.Rotation(rot[2], 4, 'Z') @ Matrix.Rotation(rot[1], 4, 'Y') @ Matrix.Rotation(rot[0], 4, 'X') @ Matrix.Diagonal((size[0], size[1], size[2], 1))
    bmesh.ops.create_cube(sub, size=1.0, matrix=m)
    if bev > 0:
        bmesh.ops.bevel(sub, geom=list(sub.edges), offset=min(bev, min(size) * 0.24), segments=1, affect='EDGES', clamp_overlap=True)
    merge_bm(bm, sub, mat)

def add_cyl(bm, center, r1, r2, h, segs=12, rot=(0, 0, 0), mat=0, smooth=True):
    sub = bmesh.new()
    m = Matrix.Translation(center) @ Matrix.Rotation(rot[2], 4, 'Z') @ Matrix.Rotation(rot[1], 4, 'Y') @ Matrix.Rotation(rot[0], 4, 'X')
    bmesh.ops.create_cone(sub, cap_ends=True, cap_tris=False, segments=segs, radius1=r1, radius2=r2, depth=h, matrix=m)
    for f in sub.faces: f.smooth = smooth
    merge_bm(bm, sub, mat)

def add_sphere(bm, center, r, segs=12, rings=8, mat=0, scale=(1, 1, 1)):
    sub = bmesh.new()
    m = Matrix.Translation(center) @ Matrix.Diagonal((scale[0], scale[1], scale[2], 1))
    bmesh.ops.create_uvsphere(sub, u_segments=segs, v_segments=rings, radius=r, matrix=m)
    for f in sub.faces: f.smooth = True
    merge_bm(bm, sub, mat)

def finish_and_bake(name, bm, mat_keys, uv_scale=0.35, use_ground=True):
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    uv = bm.loops.layers.uv.new('UVMap')
    for f in bm.faces:
        n = f.normal; ax, ay, az = abs(n.x), abs(n.y), abs(n.z)
        for l in f.loops:
            v = l.vert.co
            l[uv].uv = (v.x * uv_scale, v.y * uv_scale) if (az >= ax and az >= ay) else (v.y * uv_scale, v.z * uv_scale) if ax >= ay else (v.x * uv_scale, v.z * uv_scale)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me); bm.free()
    cloned_mats = []
    for k in mat_keys:
        cm = BASE_MATS[k].copy()
        cm.name = f'{name}_{k}'
        me.materials.append(cm)
        cloned_mats.append((k, cm))
    obj = bpy.data.objects.new(name, me)
    sc.collection.objects.link(obj)

    # Create UV2 lightmap & bake Cycles EMIT AO+grime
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
        x.hide_render = (x is not bo) and not (use_ground and x is GROUND)
    bpy.ops.object.select_all(action='DESELECT'); bo.select_set(True); bpy.context.view_layer.objects.active = bo
    sc.render.bake.margin = 6
    bpy.ops.object.bake(type='EMIT', margin=6)
    img.filepath_raw = f'{BAKE_DIR}/{name}_dirt.png'; img.file_format = 'PNG'; img.save()
    bpy.data.objects.remove(bo)
    for x in sc.objects: x.hide_render = False

    obj.data.uv_layers.active = obj.data.uv_layers['UVMap']
    obj.data.uv_layers['UVMap'].active_render = True

    # Wire baked AO/grime to glTF Occlusion on all non-glow materials
    img.colorspace_settings.name = 'Non-Color'
    for k, m in cloned_mats:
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

# =====================================================================
# 1. DOMINION AUTOMATED DEFENSE TURRET (turret_base + turret_head)
# Note: Blender -Y becomes Three.js +Z forward!
# =====================================================================
def make_turret():
    # --- Armored Casemate Bunker Plinth ---
    bm = bmesh.new()
    mkeys = ['concrete', 'gunmetal', 'steel', 'crimson', 'dark', 'hazard', 'rust']
    # Wide beveled concrete foundation slab + sloped octagonal bunker casemate
    add_cyl(bm, (0, 0, 0.25), 3.95, 3.80, 0.50, segs=8, mat=0, smooth=False)
    add_cyl(bm, (0, 0, 1.05), 3.45, 2.80, 1.25, segs=8, mat=0, smooth=False)
    # 4 heavy sloped steel buttress legs with hydraulic damper struts & bolted anchor pads
    for i in range(4):
        a = i * math.pi * 0.5 + math.pi * 0.25
        ca, sa = math.cos(a), math.sin(a)
        add_box(bm, (ca * 3.10, sa * 3.10, 0.40), (1.35, 1.15, 0.55), rot=(0, 0, a), mat=4, bev=0.06)
        add_box(bm, (ca * 2.55, sa * 2.55, 1.18), (1.15, 1.05, 1.95), rot=(0.28, 0, a + math.pi * 0.5), mat=1, bev=0.08)
        # Hydraulic strut alongside buttress
        add_cyl(bm, (ca * 2.95, sa * 2.95, 1.25), 0.16, 0.16, 1.45, segs=8, rot=(0.28, 0, a + math.pi * 0.5), mat=2, smooth=True)
    # 4 recessed armored radiator vents between buttresses
    for i in range(4):
        a = i * math.pi * 0.5
        ca, sa = math.cos(a), math.sin(a)
        add_box(bm, (ca * 2.90, sa * 2.90, 0.95), (1.25, 0.45, 0.72), rot=(0.18, 0, a + math.pi * 0.5), mat=4, bev=0.04)
        for rz in (0.76, 0.95, 1.14):
            add_box(bm, (ca * 3.08, sa * 3.08, rz), (1.05, 0.14, 0.08), rot=(0, 0, a + math.pi * 0.5), mat=6, bev=0.01)
    # Armored octagonal mid-deck + weathered hazard collar + toothed turret slewing ring
    add_cyl(bm, (0, 0, 1.92), 2.72, 2.38, 0.65, segs=8, mat=1, smooth=False)
    add_cyl(bm, (0, 0, 2.32), 2.22, 2.22, 0.18, segs=16, mat=5, smooth=True)
    add_cyl(bm, (0, 0, 2.66), 1.88, 1.98, 0.52, segs=16, mat=4, smooth=True)
    for i in range(12):
        a = i * math.pi / 6
        add_box(bm, (math.cos(a) * 2.02, math.sin(a) * 2.02, 2.55), (0.20, 0.22, 0.36), rot=(0, 0, a), mat=2, bev=0.02)
    b_obj = finish_and_bake('turret_base', bm, mkeys, uv_scale=0.35, use_ground=True)

    # --- Rotating Angular Stealth CIWS Turret Head (pivot at 0,0,0 -> sits at y=2.85) ---
    bm = bmesh.new()
    hkeys = ['gunmetal', 'crimson', 'steel', 'dark', 'glow_red', 'hazard', 'slate', 'rust']
    # Sloped faceted armored core chassis + tapered upper roof cowl
    add_box(bm, (0, 0.18, 0.78), (2.55, 3.45, 1.38), rot=(0.05, 0, 0), mat=0, bev=0.14)
    add_box(bm, (0, -0.05, 1.48), (1.95, 2.55, 0.44), rot=(0.14, 0, 0), mat=6, bev=0.10)
    # Angled side reactive armor cheek plates + crimson faction stripe + side ammo feed drums
    for sx in (-1, 1):
        add_box(bm, (sx * 1.44, 0.22, 0.74), (0.48, 2.75, 1.12), rot=(0, sx * -0.26, 0), mat=1, bev=0.08)
        add_box(bm, (sx * 1.62, -0.35, 0.88), (0.14, 1.25, 0.20), rot=(0, sx * -0.26, 0), mat=5, bev=0.02)
        # Side ammunition drum magazine
        add_cyl(bm, (sx * 1.38, 1.35, 0.62), 0.52, 0.52, 0.68, segs=12, rot=(0, math.pi * 0.5, 0), mat=3, smooth=True)
        add_cyl(bm, (sx * 1.72, 1.35, 0.62), 0.32, 0.32, 0.14, segs=10, rot=(0, math.pi * 0.5, 0), mat=2, smooth=True)
    # Rear generator bustle + twin exhaust stacks + recessed cooling radiator louvers
    add_box(bm, (0, 2.18, 0.88), (2.05, 1.05, 1.06), rot=(-0.10, 0, 0), mat=3, bev=0.08)
    for k in range(6):
        add_box(bm, (-0.75 + k * 0.30, 2.72, 0.86), (0.07, 0.22, 0.76), mat=2, bev=0.01)
    for sx in (-0.72, 0.72):
        add_cyl(bm, (sx, 2.45, 1.48), 0.14, 0.16, 0.65, segs=8, rot=(-0.35, 0, 0), mat=7, smooth=True)
    # Armored front trunnion mantlet + twin heavy fluted autocannon barrels (facing -Y => +Z)
    add_box(bm, (0, -1.62, 0.76), (2.28, 0.68, 1.04), mat=3, bev=0.08)
    for sx in (-0.66, 0.66):
        # Armored gun cradle & hydraulic recoil piston under barrel
        add_box(bm, (sx, -2.52, 0.76), (0.50, 1.92, 0.56), mat=0, bev=0.06)
        add_cyl(bm, (sx, -2.85, 0.42), 0.12, 0.12, 1.75, segs=8, rot=(math.pi * 0.5, 0, 0), mat=7, smooth=True)
        # Main heavy barrel + thermal sleeve + slotted octagonal muzzle brake
        add_cyl(bm, (sx, -3.72, 0.76), 0.17, 0.21, 2.55, segs=10, rot=(math.pi * 0.5, 0, 0), mat=2, smooth=True)
        add_cyl(bm, (sx, -3.20, 0.76), 0.24, 0.24, 0.62, segs=8, rot=(math.pi * 0.5, 0, 0), mat=3, smooth=False)
        add_cyl(bm, (sx, -5.02, 0.76), 0.25, 0.22, 0.60, segs=8, rot=(math.pi * 0.5, 0, 0), mat=3, smooth=False)
    # Armored EO/IR optical targeting turret on roof with crisp narrow crimson sensor visor
    add_box(bm, (0, -0.58, 1.94), (1.08, 1.32, 0.56), rot=(0.06, 0, 0), mat=3, bev=0.07)
    add_box(bm, (0, -1.22, 1.94), (0.78, 0.10, 0.16), mat=4, bev=0.01)
    # Secondary side laser rangefinder lens housing
    add_cyl(bm, (0.62, -0.82, 1.94), 0.16, 0.16, 0.48, segs=10, rot=(math.pi * 0.5, 0, 0), mat=2, smooth=True)
    # Twin comms whip masts at rear
    for sx in (-0.82, 0.82):
        add_cyl(bm, (sx, 2.28, 2.05), 0.03, 0.06, 1.75, segs=6, rot=(-0.14, 0, 0), mat=2, smooth=False)
    h_obj = finish_and_bake('turret_head', bm, hkeys, uv_scale=0.45, use_ground=False)
    return [b_obj, h_obj]

# =====================================================================
# 2. DOMINION C3 RELAY BEACON (relay_beacon) — Armored Industrial Comms Tower
# =====================================================================
def make_relay():
    bm = bmesh.new()
    mkeys = ['concrete', 'gunmetal', 'steel', 'crimson', 'dark', 'glow_red', 'rust', 'hazard']
    # Brutalist octagonal concrete bunker plinth + access blast door + cable conduits
    add_cyl(bm, (0, 0, 0.45), 5.05, 4.75, 0.90, segs=8, mat=0, smooth=False)
    add_cyl(bm, (0, 0, 1.55), 4.45, 3.65, 1.65, segs=8, mat=0, smooth=False)
    add_cyl(bm, (0, 0, 2.65), 3.35, 2.95, 0.72, segs=8, mat=1, smooth=False)
    # Armored access blast hatch on front face
    add_box(bm, (0, -3.95, 1.25), (1.85, 0.75, 2.05), rot=(0.15, 0, 0), mat=4, bev=0.06)
    add_box(bm, (0, -4.30, 2.08), (1.45, 0.14, 0.24), mat=7, bev=0.02)
    # 4 tapered heavy skeletal buttress legs with diagonal steel cross-braces
    for i in range(4):
        a = i * math.pi * 0.5 + math.pi * 0.25
        ca, sa = math.cos(a), math.sin(a)
        add_box(bm, (ca * 2.25, sa * 2.25, 6.6), (0.72, 1.08, 9.6), rot=(0.13, 0, a + math.pi * 0.5), mat=1, bev=0.07)
        add_box(bm, (ca * 2.85, sa * 2.85, 3.8), (0.58, 0.85, 2.8), rot=(0.24, 0, a + math.pi * 0.5), mat=3, bev=0.05)
        # Side armor collar plates at mid-height
        add_box(bm, (ca * 1.95, sa * 1.95, 11.4), (0.92, 0.45, 1.45), rot=(-0.10, 0, a + math.pi * 0.5), mat=6, bev=0.04)
    # Central armored generator core + stacked octagonal ceramic insulator collars
    add_cyl(bm, (0, 0, 8.6), 1.42, 1.12, 12.2, segs=8, mat=4, smooth=False)
    for z, rad in ((4.6, 2.15), (6.8, 2.08), (9.0, 2.00), (11.2, 1.92), (13.2, 1.85)):
        add_cyl(bm, (0, 0, z), rad, rad * 0.94, 0.36, segs=8, mat=2, smooth=False)
    # 4 narrow recessed crimson plasma conduits caged by dark steel guard bars
    for i in range(4):
        a = i * math.pi * 0.5
        ca, sa = math.cos(a), math.sin(a)
        add_box(bm, (ca * 1.32, sa * 1.32, 9.2), (0.18, 0.24, 7.8), rot=(0, 0, a), mat=5, bev=0.02)
        add_box(bm, (ca * 1.56, sa * 1.56, 9.2), (0.08, 0.14, 8.2), rot=(0, 0, a), mat=4, bev=0.01)
    # Upper C3 transceiver deck + canted parabolic microwave dish + aviation mast
    add_cyl(bm, (0, 0, 14.8), 2.55, 1.85, 1.45, segs=8, mat=1, smooth=False)
    add_cyl(bm, (0, 0, 15.8), 1.65, 1.25, 0.85, segs=8, mat=6, smooth=False)
    # Side parabolic dish
    add_cyl(bm, (0, -2.05, 15.6), 1.55, 0.42, 0.72, segs=12, rot=(math.pi * 0.38, 0, 0), mat=2, smooth=True)
    add_cyl(bm, (0, -2.45, 15.8), 0.10, 0.10, 1.15, segs=6, rot=(math.pi * 0.38, 0, 0), mat=4, smooth=True)
    # Spire & tip strobe
    add_cyl(bm, (0, 0, 18.2), 0.14, 0.36, 4.8, segs=6, mat=2, smooth=False)
    add_cyl(bm, (0, 0, 20.6), 0.34, 0.34, 0.44, segs=8, mat=5, smooth=True)
    return [finish_and_bake('relay_beacon', bm, mkeys, uv_scale=0.25, use_ground=True)]

# =====================================================================
# 3. PRESSURIZED VOLATILE FUEL TANK SKID (fuel_barrel)
# =====================================================================
def make_fuel_rack():
    bm = bmesh.new()
    mkeys = ['dark', 'fuelred', 'steel', 'hazard', 'glow_amb', 'brass', 'rust']
    # Heavy welded I-beam forklift pallet skid base
    add_box(bm, (0, 0, 0.22), (3.15, 2.15, 0.18), mat=0, bev=0.03)
    for sy in (-0.88, 0.0, 0.88):
        add_box(bm, (0, sy, 0.08), (3.15, 0.22, 0.16), mat=6, bev=0.02)
    # 3 horizontal pressurized industrial fuel cylinders with domed end caps, saddles & brass valves
    for sx, sy, sz in ((-0.74, 0, 0.94), (0.74, 0, 0.94), (0, 0, 2.00)):
        add_cyl(bm, (sx, sy, sz), 0.55, 0.55, 2.35, segs=14, rot=(math.pi * 0.5, 0, 0), mat=1, smooth=True)
        add_sphere(bm, (sx, -1.16, sz), 0.54, segs=12, rings=8, mat=1, scale=(1, 0.45, 1))
        add_sphere(bm, (sx,  1.16, sz), 0.54, segs=12, rings=8, mat=1, scale=(1, 0.45, 1))
        # Steel clamping bands & tank cradles
        for by in (-0.65, 0.65):
            add_cyl(bm, (sx, by, sz), 0.59, 0.59, 0.14, segs=14, rot=(math.pi * 0.5, 0, 0), mat=0, smooth=True)
        # Front brass valve cap & manifold stem
        add_cyl(bm, (sx, -1.42, sz), 0.14, 0.14, 0.18, segs=8, rot=(math.pi * 0.5, 0, 0), mat=5, smooth=True)
        add_cyl(bm, (sx, -1.52, sz), 0.22, 0.22, 0.05, segs=10, rot=(math.pi * 0.5, 0, 0), mat=2, smooth=True)
    # Interconnecting top pressure pipe manifold
    add_cyl(bm, (0, -1.38, 1.48), 0.07, 0.07, 1.55, segs=8, rot=(0, math.pi * 0.5, 0), mat=5, smooth=True)
    # Rugged tubular steel roll-cage frame with diagonal corner gussets
    for sx in (-1.48, 1.48):
        for sy in (-0.98, 0.98):
            add_box(bm, (sx, sy, 1.48), (0.13, 0.13, 2.52), mat=0, bev=0.02)
        add_box(bm, (sx, 0, 2.74), (0.14, 2.10, 0.14), mat=3, bev=0.02)
        add_box(bm, (sx, 0, 1.48), (0.10, 1.90, 0.10), rot=(0.68, 0, 0), mat=6, bev=0.01)
    for sy in (-0.98, 0.98):
        add_box(bm, (0, sy, 2.74), (3.06, 0.14, 0.14), mat=0, bev=0.02)
    # Pressure-warning beacon housing on top rail
    add_box(bm, (0, 0, 2.82), (0.42, 0.42, 0.22), mat=2, bev=0.03)
    add_cyl(bm, (0, 0, 3.04), 0.15, 0.15, 0.22, segs=8, mat=4, smooth=True)
    return [finish_and_bake('fuel_barrel', bm, mkeys, uv_scale=0.52, use_ground=True)]

objs = make_turret() + make_relay() + make_fuel_rack()

bpy.data.objects.remove(GROUND)
bpy.ops.object.select_all(action='DESELECT')
for o in objs: o.select_set(True)
bpy.ops.export_scene.gltf(
    filepath=OUT, export_format='GLB', use_selection=True, export_apply=True,
    export_materials='EXPORT', export_texcoords=True, export_normals=True, export_yup=True
)
print('Exported', OUT, os.path.getsize(OUT) // 1024, 'KB', [o.name for o in objs])
