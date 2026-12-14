# AAA Massive Warfare 3D Asset Kit for IRON WOLF — Angelo 2.3.0 (Blender 5.3) + Cycles AO Bake
# Builds 4 purpose-engineered military aerospace/warfare models with Poly Haven PBR + Cycles EMIT AO UV2 lightmaps:
#   gunship_vtol  -> Dominion Heavy Assault Gunship VTOL (facing -Y => +Z in Three.js)
#   drop_pod      -> Orbital Kinetic Assault Drop-Pod (grounded at z=0)
#   sky_carrier   -> Colossal Distant Dominion Orbital Battlecruiser / Sky-Carrier
#   ammo_cache    -> Destructible Volatile Munitions & Warhead Cache Skid (grounded at z=0)
# Run: "C:\Users\ASUS\AppData\Local\Programs\Angelo\Angelo.exe" -b --python tools/blender/gen_massive_kit.py
import bpy, bmesh, os, math
from mathutils import Vector, Matrix

OUT = r'C:/Crazy Games 2a/tools/raw/massive_kit.glb'
BAKE_DIR = r'C:/Crazy Games 2a/tools/raw/bake'
os.makedirs(BAKE_DIR, exist_ok=True)
PH = os.path.expanduser('~/AppData/Local/rust-blender-mcp/assets/polyhaven')
BAKE_SIZE = 512

bpy.ops.wm.read_homefile(use_empty=True)
sc = bpy.context.scene
sc.render.engine = 'CYCLES'
sc.cycles.device = 'CPU'
sc.cycles.samples = 16

def pbr(name, ph, metal=0.45, rough=0.52, tint=None):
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

# Balanced weathered aerospace/military PBR palette (calibrated for aoMap^1.6 — crisp metallic readability!)
BASE_MATS = {
    'gunmetal': pbr('mk_gunmetal', 'metal_plate',      metal=0.62, rough=0.44, tint=(0.38, 0.40, 0.44)),
    'slate':    pbr('mk_slate',    'blue_metal_plate', metal=0.58, rough=0.46, tint=(0.44, 0.50, 0.58)),
    'dark':     pbr('mk_dark',     'metal_plate',      metal=0.68, rough=0.42, tint=(0.24, 0.25, 0.28)),
    'steel':    pbr('mk_steel',    'metal_plate',      metal=0.72, rough=0.36, tint=(0.64, 0.66, 0.70)),
    'crimson':  pbr('mk_crimson',  'metal_plate',      metal=0.40, rough=0.52, tint=(0.64, 0.18, 0.14)),
    'olive':    pbr('mk_olive',    'green_metal_rust', metal=0.36, rough=0.60, tint=(0.56, 0.60, 0.48)),
    'rust':     pbr('mk_rust',     'rusty_metal_02',   metal=0.50, rough=0.62, tint=(0.60, 0.46, 0.36)),
    'hazard':   pbr('mk_hazard',   'metal_plate',      metal=0.30, rough=0.56, tint=(0.78, 0.56, 0.16)),
    'glass':    plain('mk_glass',    (0.04, 0.07, 0.11), 0.08, 0.88, ((0.06, 0.16, 0.24), 0.45)),
    'glow_red': plain('mk_glow_red', (0.28, 0.03, 0.02), 0.18, 0.0,  ((1.0, 0.18, 0.08), 6.0)),
    'glow_amb': plain('mk_glow_amb', (0.30, 0.16, 0.02), 0.18, 0.0,  ((1.0, 0.58, 0.14), 5.5)),
    'glow_cyn': plain('mk_glow_cyn', (0.04, 0.22, 0.34), 0.18, 0.0,  ((0.22, 0.80, 1.0), 4.8)),
}

def make_grime_material():
    m = bpy.data.materials.new('mk_grime_bake'); m.use_nodes = True
    nt = m.node_tree; N = nt.nodes; L = nt.links
    for n in list(N): N.remove(n)
    out = N.new('ShaderNodeOutputMaterial'); em = N.new('ShaderNodeEmission')
    ao = N.new('ShaderNodeAmbientOcclusion'); ao.samples = 16; ao.inputs['Distance'].default_value = 1.4
    geo = N.new('ShaderNodeNewGeometry')
    nz = N.new('ShaderNodeTexNoise'); nz.inputs['Scale'].default_value = 2.4; nz.inputs['Detail'].default_value = 4.0
    L.new(geo.outputs['Position'], nz.inputs['Vector'])
    def remap(a, f0, f1, t0, t1):
        n = N.new('ShaderNodeMapRange'); n.clamp = True
        L.new(a, n.inputs['Value']); n.inputs['From Min'].default_value = f0; n.inputs['From Max'].default_value = f1
        n.inputs['To Min'].default_value = t0; n.inputs['To Max'].default_value = t1
        return n.outputs['Result']
    mul = N.new('ShaderNodeMath'); mul.operation = 'MULTIPLY'
    L.new(remap(ao.outputs['AO'], 0.0, 1.0, 0.45, 1.0), mul.inputs[0])
    L.new(remap(nz.outputs['Fac'], 0.35, 0.72, 0.86, 1.0), mul.inputs[1])
    L.new(mul.outputs[0], em.inputs['Color']); L.new(em.outputs[0], out.inputs['Surface'])
    return m

GRIME_MAT = make_grime_material()
GLTF_OCC = bpy.data.node_groups.new('glTF Material Output', 'ShaderNodeTree')
GLTF_OCC.interface.new_socket('Occlusion', in_out='INPUT', socket_type='NodeSocketFloat')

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
        bmesh.ops.bevel(sub, geom=list(sub.edges), offset=min(bev, min(s) * 0.24), segments=1, affect='EDGES', clamp_overlap=True)
    merge_bm(bm, sub, mat)

def cyl(bm, c, r1, r2, h, segs=12, rot=(0, 0, 0), mat=0, smooth=True):
    sub = bmesh.new()
    m = Matrix.Translation(c) @ Matrix.Rotation(rot[2], 4, 'Z') @ Matrix.Rotation(rot[1], 4, 'Y') @ Matrix.Rotation(rot[0], 4, 'X')
    bmesh.ops.create_cone(sub, cap_ends=True, cap_tris=False, segments=segs, radius1=r1, radius2=r2, depth=h, matrix=m)
    for f in sub.faces: f.smooth = smooth
    merge_bm(bm, sub, mat)

def finish_and_bake(name, bm, mat_keys, uv_scale=0.35):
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
        if 'glow' in k or k == 'glass': continue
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
# 1. gunship_vtol — Sleek Angular Stealth Assault Gunship VTOL (facing -Y => +Z in Three.js)
# Pointed aerospace fuselage, smoked-glass canopy + thin crimson HUD slit, cylindrical VTOL nacelles, rocket pods!
# ==============================================================================
bm = bmesh.new()
mkeys = ['gunmetal', 'slate', 'dark', 'steel', 'crimson', 'glass', 'glow_cyn', 'glow_amb', 'glow_red']
# Sleek tapered stealth fuselage (dead-straight symmetric aerospace silhouette — ZERO Z-twist!)
cyl(bm, (0, -4.4, -0.15), 1.12, 0.22, 3.8, segs=12, rot=(math.pi * 0.52, 0, 0), mat=0, smooth=True)
box(bm, (0, -0.4,  0.15), (2.25, 5.8, 1.85), mat=0, bev=0.28)
box(bm, (0, -1.6, -0.58), (1.75, 4.2, 0.55), rot=(-0.06, 0, 0), mat=2, bev=0.14)
# Tandem smoked-glass stealth cockpit canopy + thin recessed crimson HUD optic strip
cyl(bm, (0, -2.55, 0.88), 0.78, 0.36, 3.0, segs=12, rot=(math.pi * 0.44, 0, 0), mat=5, smooth=True)
box(bm, (0, -3.55, 0.72), (0.92, 0.14, 0.12), rot=(-0.22, 0, 0), mat=8, bev=0.02)
# Dorsal armored turbine spine + twin angled jet exhaust nozzles
box(bm, (0,  0.95, 1.24), (1.55, 4.4, 0.82), mat=1, bev=0.18)
for sx in (-0.58, 0.58):
    cyl(bm, (sx, 3.35, 1.08), 0.32, 0.24, 1.5, segs=12, rot=(math.pi * 0.5, 0, 0), mat=2, smooth=True)
    cyl(bm, (sx, 4.08, 1.08), 0.20, 0.20, 0.18, segs=12, rot=(math.pi * 0.5, 0, 0), mat=7, smooth=True)
# Sleek tapered rear tail boom + swept twin V-tail stealth stabilizers
cyl(bm, (0, 5.4, 0.52), 0.92, 0.42, 5.6, segs=12, rot=(math.pi * 0.48, 0, 0), mat=0, smooth=True)
for sx in (-1, 1):
    box(bm, (sx * 1.25, 7.65, 1.48), (0.18, 2.35, 2.25), rot=(-0.32, sx * 0.44, 0), mat=4, bev=0.04)
    box(bm, (sx * 1.65, 7.45, 0.35), (1.85, 1.15, 0.16), rot=(0, sx * -0.08, sx * 0.22), mat=1, bev=0.03)
# Swept thin stealth stub-wings + cylindrical aerodynamic wingtip VTOL turbofan pods + 7-tube rocket pods
for sx in (-1, 1):
    box(bm, (sx * 3.15, -0.25, 0.52), (4.45, 2.05, 0.32), rot=(0, sx * -0.08, sx * -0.18), mat=1, bev=0.06)
    box(bm, (sx * 2.35, -0.30, 0.72), (1.95, 1.35, 0.08), rot=(0, sx * -0.08, sx * -0.18), mat=4, bev=0.02)
    # Sleek cylindrical/octagonal aerodynamic VTOL turbofan engine pod (NO chunky square wingtip box!)
    nx, ny, nz = sx * 5.25, -0.55, 0.42
    cyl(bm, (nx, ny, nz), 0.88, 0.72, 3.55, segs=10, rot=(math.pi * 0.54, 0, 0), mat=0, smooth=True)
    cyl(bm, (nx, ny - 1.65, nz + 0.16), 0.62, 0.78, 0.45, segs=10, rot=(math.pi * 0.54, 0, 0), mat=2, smooth=True)
    # Ventral VTOL lift exhaust nozzle & crisp cyan thrust glow
    cyl(bm, (nx, ny + 0.25, nz - 0.82), 0.58, 0.44, 0.48, segs=12, rot=(0.15, 0, 0), mat=2, smooth=True)
    cyl(bm, (nx, ny + 0.28, nz - 1.04), 0.42, 0.36, 0.16, segs=12, rot=(0.15, 0, 0), mat=6, smooth=True)
    box(bm, (sx * 6.18, ny, nz + 0.12), (0.14, 0.52, 0.14), mat=8, bev=0.02)
    # Cylindrical under-wing 7-tube rocket pod
    cyl(bm, (sx * 2.75, -0.55, -0.26), 0.46, 0.42, 2.35, segs=10, rot=(math.pi * 0.5, 0, 0), mat=2, smooth=True)
    cyl(bm, (sx * 2.75, -1.75, -0.26), 0.36, 0.36, 0.18, segs=10, rot=(math.pi * 0.5, 0, 0), mat=3, smooth=True)
# Chin-mounted twin rotary autocannon turret + FLIR optic sensor pod
cyl(bm, (0, -3.95, -0.78), 0.54, 0.44, 0.52, segs=12, mat=2, smooth=True)
for sx in (-0.28, 0.28):
    cyl(bm, (sx, -5.35, -0.84), 0.09, 0.11, 2.55, segs=8, rot=(math.pi * 0.5, 0, 0), mat=3, smooth=True)
cyl(bm, (0, -5.65, -0.28), 0.24, 0.20, 0.28, segs=10, rot=(math.pi * 0.5, 0, 0), mat=8, smooth=True)
objs.append(finish_and_bake('gunship_vtol', bm, mkeys, uv_scale=0.85))

# ==============================================================================
# 2. drop_pod — Dominion Orbital Kinetic Assault Drop-Pod (grounded at z=0)
# ==============================================================================
bm = bmesh.new()
mkeys = ['gunmetal', 'dark', 'steel', 'crimson', 'hazard', 'glow_amb']
# Heavy ablative heat-shield kinetic impact base cone (z=0..1.1)
cyl(bm, (0, 0, 0.55), 1.45, 2.05, 1.1, segs=6, mat=1, smooth=False)
# Armored hexagonal main troop/mech bay fuselage (z=1.1..4.2)
cyl(bm, (0, 0, 2.65), 1.98, 1.62, 3.1, segs=6, mat=0, smooth=False)
# 6 heavy external structural armor ribs + deployed upper retro-thruster airbrake fins
for i in range(6):
    a = i * math.pi / 3
    ca, sa = math.cos(a), math.sin(a)
    box(bm, (ca * 1.82, sa * 1.82, 2.65), (0.36, 0.48, 2.85), rot=(0, 0.12, a), mat=1, bev=0.04)
    # Crimson Dominion armor panel on alternating faces
    if i % 2 == 0:
        a2 = a + math.pi / 6
        box(bm, (math.cos(a2) * 1.66, math.sin(a2) * 1.66, 2.65), (0.14, 1.15, 2.15), rot=(0, 0.12, a2), mat=3, bev=0.02)
    # Upper retro-brake fin angled outward
    box(bm, (ca * 1.85, sa * 1.85, 4.55), (0.26, 0.72, 1.55), rot=(0, -0.44, a), mat=2, bev=0.03)
# Upper retro-rocket crown & glowing molten thermal re-entry ring
cyl(bm, (0, 0, 4.65), 1.55, 1.05, 1.05, segs=6, mat=1, smooth=False)
cyl(bm, (0, 0, 1.15), 2.06, 2.06, 0.24, segs=6, mat=5, smooth=False)
cyl(bm, (0, 0, 5.35), 0.72, 0.42, 0.55, segs=6, mat=4, smooth=False)
objs.append(finish_and_bake('drop_pod', bm, mkeys, uv_scale=0.45))

# ==============================================================================
# 3. sky_carrier — Colossal Distant Dominion Orbital Stealth Battlecruiser
# Sleek tapered arrowhead dreadnought silhouette high in the distant storm clouds!
# ==============================================================================
bm = bmesh.new()
mkeys = ['dark', 'gunmetal', 'slate', 'crimson', 'glow_cyn', 'glow_red']
# Sleek symmetrical tiered dreadnought wedge prow (pointing -Y) + armored central flight hull
box(bm, (0,  16,  0), (34, 68, 12), mat=0, bev=1.6)
box(bm, (0, -32,  0), (24, 42, 10), mat=0, bev=1.4)
box(bm, (0, -64, -0.5), (15, 32, 8.5), mat=0, bev=1.2)
box(bm, (0, -88, -1.0), (8,  22, 6.5), mat=1, bev=0.8)
box(bm, (0, -10,  7), (20, 74,  5), mat=1, bev=1.0)
# Swept stealth wing sponsons with narrow crimson hangar bay strips
for sx in (-1, 1):
    box(bm, (sx * 24,  20, -1), (22, 58, 8.5), rot=(0, sx * 0.10, sx * -0.28), mat=1, bev=1.2)
    box(bm, (sx * 33,  26,  0), (3.5, 42, 4.0), rot=(0, 0, sx * -0.28), mat=3, bev=0.4)
    box(bm, (sx * 34.2, 26, -0.8), (0.6, 28, 1.1), rot=(0, 0, sx * -0.28), mat=5, bev=0.1)
    # Recessed compact ventral thruster rings (sleek subtle glow, NOT giant white discs!)
    for py in (-4, 34):
        cyl(bm, (sx * 16, py, -7.2), 5.2, 4.0, 3.2, segs=12, mat=0, smooth=False)
        cyl(bm, (sx * 16, py, -8.9), 3.2, 2.8, 0.8, segs=12, mat=4, smooth=True)
# Sleek raked rear command bridge tower + dorsal comms spine
box(bm, (0, 32, 13), (12, 26, 12), rot=(-0.12, 0, 0), mat=2, bev=0.9)
box(bm, (0, 29, 21), (15, 11,  6), mat=0, bev=0.6)
box(bm, (0, 23.2, 21), (11, 0.6, 1.2), mat=5, bev=0.1)
cyl(bm, (0, 36, 32), 0.9, 1.8, 15, segs=6, mat=1, smooth=False)
objs.append(finish_and_bake('sky_carrier', bm, mkeys, uv_scale=0.08))

# ==============================================================================
# 4. ammo_cache — Destructible Dominion Volatile Munitions & Warhead Cache Skid
# ==============================================================================
bm = bmesh.new()
mkeys = ['dark', 'olive', 'steel', 'hazard', 'crimson', 'glow_amb']
# Heavy welded military steel pallet skid base
box(bm, (0, 0, 0.22), (3.8, 2.8, 0.30), mat=0, bev=0.04)
for sy in (-1.15, 0.0, 1.15):
    box(bm, (0, sy, 0.08), (3.8, 0.24, 0.16), mat=2, bev=0.02)
# 4 armored missile warhead canisters clamped in a 2x2 angled launch cradle
for sx in (-0.88, 0.88):
    for sy in (-0.62, 0.62):
        cyl(bm, (sx, sy, 1.25), 0.34, 0.34, 2.15, segs=12, rot=(0.24, 0, 0), mat=1, smooth=True)
        # Tapered crimson explosive warhead nose cone + hazard collar band
        cyl(bm, (sx, sy - 0.29, 2.48), 0.33, 0.08, 0.56, segs=12, rot=(0.24, 0, 0), mat=4, smooth=True)
        cyl(bm, (sx, sy - 0.18, 2.02), 0.37, 0.37, 0.18, segs=12, rot=(0.24, 0, 0), mat=3, smooth=True)
# Armored central detonator & power bus box + pulsing amber beacon
box(bm, (0, 0, 1.05), (0.85, 2.25, 1.35), mat=0, bev=0.05)
box(bm, (0, -1.14, 1.05), (0.68, 0.12, 0.24), mat=3, bev=0.01)
cyl(bm, (0, 0, 1.92), 0.18, 0.18, 0.34, segs=8, mat=5, smooth=True)
# Outer steel corner crash bars
for sx in (-1.75, 1.75):
    for sy in (-1.25, 1.25):
        box(bm, (sx, sy, 1.15), (0.14, 0.14, 1.85), mat=2, bev=0.02)
objs.append(finish_and_bake('ammo_cache', bm, mkeys, uv_scale=0.50))

bpy.ops.object.select_all(action='DESELECT')
for o in objs: o.select_set(True)
bpy.ops.export_scene.gltf(
    filepath=OUT, export_format='GLB', use_selection=True, export_apply=True,
    export_materials='EXPORT', export_texcoords=True, export_normals=True, export_yup=True
)
print('Exported', OUT, os.path.getsize(OUT) // 1024, 'KB', [o.name for o in objs])
