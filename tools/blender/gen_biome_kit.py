# AAA Multi-Biome Architectural Landmark Kit for IRON WOLF — Angelo 2.3.0 (Blender 5.3) + Cycles AO Bake
# 7 bespoke biome landmarks for Chapters 3-5 with real Poly Haven PBR + Cycles EMIT AO/rain-streak UV2 occlusion lightmaps:
#   bio_aquifer_dam, bio_pipe_arch, bio_canyon_arch, bio_silo_cluster,
#   bio_reactor_core, bio_citadel_wall, bio_basalt_spire
# Run: "C:\Users\ASUS\AppData\Local\Programs\Angelo\Angelo.exe" -b --python tools/blender/gen_biome_kit.py
import bpy, bmesh, os, math, random
from mathutils import Vector, Matrix, noise

OUT = r'C:/Crazy Games 2a/tools/raw/biome_kit.glb'
BAKE_DIR = r'C:/Crazy Games 2a/tools/raw/bake'
os.makedirs(BAKE_DIR, exist_ok=True)
PH = os.path.expanduser('~/AppData/Local/rust-blender-mcp/assets/polyhaven')
BAKE_SIZE = 512

bpy.ops.wm.read_homefile(use_empty=True)
sc = bpy.context.scene
sc.render.engine = 'CYCLES'
sc.cycles.device = 'CPU'
sc.cycles.samples = 16

def pbr(name, ph, metal=0.25, rough=0.72, tint=None):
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

# Grounded, weathered industrial & natural PBR palette (textured hazard/steel, restrained crisp glows!)
BASE_MATS = {
    'dam_conc':  pbr('bio_dam_conc', 'preconcrete_wall_001', metal=0.04, rough=0.86, tint=(0.50, 0.56, 0.60)),
    'wet_conc':  pbr('bio_wet_conc', 'concrete_layers_02',   metal=0.06, rough=0.72, tint=(0.30, 0.36, 0.40)),
    'blue_stl':  pbr('bio_blue_stl', 'blue_metal_plate',     metal=0.60, rough=0.50, tint=(0.44, 0.56, 0.64)),
    'rust_stl':  pbr('bio_rust_stl', 'rusty_metal_02',       metal=0.52, rough=0.64, tint=(0.62, 0.48, 0.38)),
    'dark_stl':  pbr('bio_dark_stl', 'metal_plate',          metal=0.68, rough=0.46, tint=(0.18, 0.19, 0.22)),
    'silo_grn':  pbr('bio_silo_grn', 'green_metal_rust',     metal=0.46, rough=0.62, tint=(0.52, 0.56, 0.48)),
    'canyon':    pbr('bio_canyon',   'rocky_terrain_02',     metal=0.02, rough=0.94, tint=(0.62, 0.34, 0.20)),
    'basalt':    pbr('bio_basalt',   'rocky_terrain_02',     metal=0.10, rough=0.88, tint=(0.14, 0.13, 0.16)),
    'obsidian':  pbr('bio_obsidian', 'metal_plate',          metal=0.62, rough=0.46, tint=(0.27, 0.28, 0.33)),
    'cit_wall':  pbr('bio_cit_wall', 'concrete_layers_02',   metal=0.08, rough=0.84, tint=(0.34, 0.33, 0.36)),
    'copper':    pbr('bio_copper',   'rusty_metal_02',       metal=0.64, rough=0.48, tint=(0.64, 0.36, 0.20)),
    'hazard':    pbr('bio_hazard',   'metal_plate',          metal=0.28, rough=0.64, tint=(0.58, 0.42, 0.14)),
    'glow_cyan': plain('bio_glow_cyan', (0.04, 0.20, 0.28), 0.20, 0.0, ((0.18, 0.65, 0.82), 2.4)),
    'glow_red':  plain('bio_glow_red',  (0.24, 0.02, 0.02), 0.20, 0.0, ((0.92, 0.18, 0.08), 3.0)),
    'glow_amb':  plain('bio_glow_amb',  (0.26, 0.12, 0.02), 0.20, 0.0, ((0.95, 0.48, 0.12), 2.8)),
    'glow_vio':  plain('bio_glow_vio',  (0.12, 0.05, 0.24), 0.20, 0.0, ((0.40, 0.30, 0.82), 2.6)),
}

def make_grime_material():
    m = bpy.data.materials.new('bio_grime_bake'); m.use_nodes = True
    nt = m.node_tree; N = nt.nodes; L = nt.links
    for n in list(N): N.remove(n)
    out = N.new('ShaderNodeOutputMaterial'); em = N.new('ShaderNodeEmission')
    ao = N.new('ShaderNodeAmbientOcclusion'); ao.samples = 16; ao.inputs['Distance'].default_value = 3.2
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
    # Vertical rain & runoff streaks stretched along Z
    vm = N.new('ShaderNodeVectorMath'); vm.operation = 'MULTIPLY'
    L.new(geo.outputs['Position'], vm.inputs[0]); vm.inputs[1].default_value = (1.1, 1.1, 0.09)
    nz = N.new('ShaderNodeTexNoise'); nz.inputs['Scale'].default_value = 0.65; nz.inputs['Detail'].default_value = 6.0
    L.new(vm.outputs[0], nz.inputs['Vector'])
    sep = N.new('ShaderNodeSeparateXYZ'); L.new(geo.outputs['Position'], sep.inputs[0])
    f = remap(ao.outputs['AO'], 0.0, 1.0, 0.20, 1.0)
    f = math_('MULTIPLY', f, remap(nz.outputs['Fac'], 0.36, 0.72, 0.66, 1.0))
    f = math_('MULTIPLY', f, remap(sep.outputs['Z'], -0.5, 4.5, 0.56, 1.0))
    L.new(f, em.inputs['Color']); L.new(em.outputs[0], out.inputs['Surface'])
    return m

GRIME_MAT = make_grime_material()
GLTF_OCC = bpy.data.node_groups.new('glTF Material Output', 'ShaderNodeTree')
GLTF_OCC.interface.new_socket('Occlusion', in_out='INPUT', socket_type='NodeSocketFloat')

def make_ground_plane():
    bm = bmesh.new()
    bmesh.ops.create_grid(bm, x_segments=1, y_segments=1, size=90.0)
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

def box(bm, c, s, rot=(0, 0, 0), mat=0, bev=0.16):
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

def sphere(bm, c, r, segs=16, rings=10, mat=0):
    sub = bmesh.new()
    bmesh.ops.create_uvsphere(sub, u_segments=segs, v_segments=rings, radius=r, matrix=Matrix.Translation(c))
    for f in sub.faces: f.smooth = True
    merge_bm(bm, sub, mat)

def rock_column(bm, c, r_bot, r_top, h, segs=7, rings=5, rot=(0, 0, 0), mat=0, amp=0.9, strata=0.45, seed=0):
    """Organic faceted rock/cliff column with horizontal sedimentary strata & noise crags (never smooth toy cylinders!)."""
    sub = bmesh.new()
    m = Matrix.Translation(c) @ Matrix.Rotation(rot[2], 4, 'Z') @ Matrix.Rotation(rot[1], 4, 'Y') @ Matrix.Rotation(rot[0], 4, 'X')
    # Build stacked ring vertices manually so we can displace each ring organically
    ring_verts = []
    for j in range(rings + 1):
        t = j / rings
        z = -h * 0.5 + t * h
        rad = r_bot * (1 - t) + r_top * t
        # Sedimentary shelf steps
        shelf = 1.0 + math.sin(t * math.pi * 4.5 + seed) * strata * 0.16
        rv = []
        for i in range(segs):
            a = (i / segs) * math.pi * 2 + (j % 2) * 0.12
            p_local = Vector((math.cos(a) * rad * shelf, math.sin(a) * rad * shelf, z))
            n_val = noise.noise(Vector((p_local.x * 0.18 + seed, p_local.y * 0.18, p_local.z * 0.22)))
            p_local.x += math.cos(a) * n_val * amp
            p_local.y += math.sin(a) * n_val * amp
            if j == rings:
                p_local.z += noise.noise(Vector((i * 1.3 + seed, seed, 2.1))) * (amp * 0.85)
            rv.append(sub.verts.new(m @ p_local))
        ring_verts.append(rv)
    for j in range(rings):
        for i in range(segs):
            ni = (i + 1) % segs
            f = sub.faces.new((ring_verts[j][i], ring_verts[j][ni], ring_verts[j + 1][ni], ring_verts[j + 1][i]))
            f.smooth = False
    # Cap top & bottom
    sub.faces.new(list(reversed(ring_verts[0]))).smooth = False
    sub.faces.new(ring_verts[-1]).smooth = False
    merge_bm(bm, sub, mat)

def finish_and_bake(name, bm, mat_keys, uv_scale=0.16):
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
    bpy.ops.uv.smart_project(angle_limit=math.radians(62), island_margin=0.003, area_weight=0.0, scale_to_bounds=True)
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
# 1. bio_aquifer_dam (Ch 3 West Aquifer Basin: Hydroelectric Cooling Dam Wall)
# ==============================================================================
bm = bmesh.new()
mkeys = ['dam_conc', 'wet_conc', 'blue_stl', 'rust_stl', 'dark_stl', 'hazard', 'glow_cyan']
# Main stepped concrete dam body + dark water-stained lower apron
box(bm, (0, 0, 12.0), (42, 9.6, 22.8), mat=0, bev=0.35)
box(bm, (0, -2.0, 2.6), (43.5, 11.5, 5.2), mat=1, bev=0.25)
# 5 heavy sloped hydrodynamic concrete buttress piers with rusty waterline collars & floodgate guides
for x in (-18.5, -9.2, 0.0, 9.2, 18.5):
    box(bm, (x, -5.8, 10.2), (3.1, 6.2, 20.8), rot=(0.24, 0, 0), mat=0, bev=0.22)
    box(bm, (x, -8.2, 2.4),  (3.8, 3.6, 4.8),  mat=1, bev=0.14)
    # Vertical steel hoist stanchion rising above deck
    box(bm, (x, -4.8, 25.4), (0.85, 0.85, 4.2), mat=4, bev=0.06)
# 4 recessed steel spillway sluice gates with horizontal reinforcing ribs & drainage culverts
for x in (-13.85, -4.6, 4.6, 13.85):
    box(bm, (x, -4.9, 8.6), (5.8, 1.1, 13.2), mat=4, bev=0.12)
    for z in (3.8, 6.6, 9.4, 12.2):
        box(bm, (x, -5.5, z), (5.6, 0.42, 0.55), mat=2, bev=0.04)
    # Recessed narrow cyan hydro-pressure telemetry strip
    box(bm, (x, -5.2, 16.4), (3.8, 0.32, 0.34), mat=6, bev=0.02)
    # Overhead steel winch hoist beam between piers
    box(bm, (x, -4.8, 27.1), (8.6, 0.72, 0.78), mat=3, bev=0.05)
# Upper roadway deck, parapet coping, control bridge & twin rusted cooling intake towers
box(bm, (0, -1.2, 23.6), (44.5, 12.2, 1.3), mat=2, bev=0.14)
box(bm, (0, -6.9, 24.5), (43.5, 0.48, 0.75), mat=5, bev=0.04)
box(bm, (-13.5, 0.5, 26.8), (11.5, 7.2, 5.4), mat=2, bev=0.18)
box(bm, (-13.5, -3.2, 27.4), (8.2, 0.25, 0.72), mat=6, bev=0.02)
box(bm, (-13.5, 0.5, 29.8), (12.2, 7.8, 0.65), mat=4, bev=0.08)
for cx in (10.5, 15.8):
    cyl(bm, (cx, 1.2, 27.6), 2.1, 2.0, 7.4, segs=12, mat=3)
    cyl(bm, (cx, 1.2, 29.8), 2.35, 2.35, 0.45, segs=12, mat=4)
objs.append(finish_and_bake('bio_aquifer_dam', bm, mkeys, uv_scale=0.15))

# ==============================================================================
# 2. bio_pipe_arch (Ch 3 & Ch 4: Heavy Industrial Overhead Pipeline Gantry Arch)
# ==============================================================================
bm = bmesh.new()
mkeys = ['blue_stl', 'rust_stl', 'dam_conc', 'dark_stl', 'hazard', 'glow_amb']
# Reinforced concrete footings + steel truss A-frame towers (34m span, 16m mech clearance!)
for s in (-1, 1):
    box(bm, (s * 17.5, 0, 1.8), (5.6, 6.6, 3.6), mat=2, bev=0.22)
    for sy in (-2.0, 2.0):
        box(bm, (s * 17.5, sy, 10.6), (1.35, 1.35, 16.4), rot=(sy * 0.03, -s * 0.07, 0), mat=3, bev=0.06)
    # Cross-bracing steel diagonals & mid maintenance platform
    for z in (6.5, 11.5, 15.0):
        box(bm, (s * 16.9, 0, z), (1.6, 4.4, 0.55), mat=1, bev=0.04)
    box(bm, (s * 16.5, 0, 9.0), (2.4, 4.5, 0.45), rot=(0.62, 0, 0), mat=3, bev=0.03)
    box(bm, (s * 17.1, 0, 4.2), (3.8, 4.8, 0.65), mat=4, bev=0.04)
# Twin colossal pressurized steel pipelines spanning X=-19..+19 at Z=17.4m with dark bolted flange collars
for y in (-1.48, 1.48):
    cyl(bm, (0, y, 17.4), 1.22, 1.22, 39.2, segs=14, rot=(0, math.pi / 2, 0), mat=0)
    for x in (-13, -6.5, 0, 6.5, 13):
        cyl(bm, (x, y, 17.4), 1.46, 1.46, 0.55, segs=14, rot=(0, math.pi / 2, 0), mat=3)
# Overhead steel truss bridge girder + catwalk + subtle amber clearance lamps
box(bm, (0, 0, 19.3), (37.5, 3.6, 0.65), mat=1, bev=0.06)
for y in (-1.75, 1.75):
    box(bm, (0, y, 20.55), (37.0, 0.16, 0.18), mat=3, bev=0.02)
    for x in (-14, -7, 0, 7, 14):
        box(bm, (x, y, 19.95), (0.18, 0.18, 1.25), mat=3, bev=0.02)
for x in (-8, 0, 8):
    box(bm, (x, -1.9, 16.1), (0.85, 0.22, 0.28), mat=5, bev=0.02)
objs.append(finish_and_bake('bio_pipe_arch', bm, mkeys, uv_scale=0.18))

# ==============================================================================
# 3. bio_canyon_arch (Ch 4 Shattered Viaduct: Stratified Red Canyon Bridge Buttress)
# ==============================================================================
bm = bmesh.new()
mkeys = ['canyon', 'rust_stl', 'dam_conc', 'dark_stl', 'hazard']
# Twin organic noise-displaced stratified red-sandstone cliff buttresses flanking shattered highway viaduct
rock_column(bm, (-17.2,  0.2,  9.5), 9.4, 5.6, 20.5, segs=8, rings=6, rot=(0.03,  0.07, 0.4), mat=0, amp=1.35, strata=0.8, seed=1.7)
rock_column(bm, (-19.8, -3.4,  6.2), 6.2, 3.8, 13.5, segs=7, rings=4, rot=(0.08,  0.05, 1.2), mat=0, amp=1.05, strata=0.7, seed=4.1)
rock_column(bm, ( 17.0, -0.3,  9.8), 9.2, 5.4, 21.0, segs=8, rings=6, rot=(-0.04, -0.06, 0.9), mat=0, amp=1.35, strata=0.8, seed=7.3)
rock_column(bm, ( 20.2,  3.1,  5.8), 5.8, 3.6, 12.8, segs=7, rings=4, rot=(-0.06, -0.05, 2.1), mat=0, amp=0.95, strata=0.6, seed=9.5)
# Heavy concrete bridge piers & capitals anchored into the canyon sandstone
for s in (-1, 1):
    box(bm, (s * 11.8, 0, 9.8),  (3.2, 7.6, 18.2), mat=2, bev=0.20)
    box(bm, (s * 11.8, 0, 17.6), (4.5, 8.8, 1.7),  mat=3, bev=0.14)
# Broken concrete highway deck slabs with Jersey parapets & exposed rusted steel box girders (16m clearance!)
box(bm, (-5.8, 0, 19.3), (17.2, 8.6, 1.9), rot=(0, 0.06, 0), mat=2, bev=0.18)
box(bm, ( 8.8, 0, 17.7), (13.4, 8.2, 1.8), rot=(0, -0.22, 0.04), mat=2, bev=0.18)
for y in (-3.9, 3.9):
    box(bm, (-5.8, y, 20.6), (16.8, 0.55, 0.95), rot=(0, 0.06, 0), mat=2, bev=0.06)
    box(bm, ( 8.8, y, 18.9), (12.8, 0.55, 0.90), rot=(0, -0.22, 0.04), mat=2, bev=0.06)
for y in (-2.9, 2.9):
    box(bm, (0, y, 17.9), (31.5, 0.85, 1.25), rot=(0, -0.05, 0), mat=1, bev=0.05)
box(bm, (-9.8, -4.3, 20.4), (7.8, 0.35, 0.52), mat=4, bev=0.04)
objs.append(finish_and_bake('bio_canyon_arch', bm, mkeys, uv_scale=0.14))

# ==============================================================================
# 4. bio_silo_cluster (Ch 4 Ashen Fuel Depot: Pressurized Cryo-Spheres & Cracking Tower)
# ==============================================================================
bm = bmesh.new()
mkeys = ['silo_grn', 'rust_stl', 'dam_conc', 'dark_stl', 'hazard', 'glow_amb']
# Reinforced concrete bund wall & raised foundation pad
box(bm, (0, 0, 0.9), (24.5, 18.5, 1.8), mat=2, bev=0.20)
for sy in (-8.8, 8.8): box(bm, (0, sy, 2.1), (24.5, 0.75, 1.2), mat=2, bev=0.08)
for sx in (-11.8, 11.8): box(bm, (sx, 0, 2.1), (0.75, 17.0, 1.2), mat=2, bev=0.08)
# Twin pressurized industrial cryo-spheres with dark equatorial flange, steel legs & cross-bracing
for sx in (-6.4, 5.6):
    sphere(bm, (sx, -1.6, 9.2), 5.3, segs=18, rings=11, mat=0)
    cyl(bm, (sx, -1.6, 9.2), 5.55, 5.55, 0.62, segs=18, mat=3)
    cyl(bm, (sx, -1.6, 9.2), 5.62, 5.62, 0.18, segs=18, mat=4)
    # Top pressure relief dome & ladder cage
    cyl(bm, (sx, -1.6, 14.7), 1.05, 0.95, 0.85, segs=10, mat=1)
    for k in range(6):
        a = k * math.pi / 3
        lx = sx + math.cos(a) * 4.55
        ly = -1.6 + math.sin(a) * 4.55
        cyl(bm, (lx, ly, 4.9), 0.42, 0.48, 7.6, segs=8, mat=1)
# Tall rear fractional cracking tower with service rings, external pipe runs & flare pilot tip
cyl(bm, (0.4, 5.4, 13.8), 2.75, 2.25, 24.0, segs=14, mat=1)
for z in (7.5, 13.5, 19.5, 24.2):
    cyl(bm, (0.4, 5.4, z), 3.65, 3.65, 0.45, segs=14, mat=3)
cyl(bm, (0.4, 5.4, 26.6), 0.42, 0.28, 3.2, segs=8, mat=3)
cyl(bm, (0.4, 5.4, 28.3), 0.32, 0.20, 0.55, segs=8, mat=5)
# Connecting pressurized pipe manifold between spheres and cracking column
for sx, ang in ((-3.0, 0.42), (3.4, -0.42)):
    cyl(bm, (sx, 2.0, 11.4), 0.62, 0.62, 8.8, segs=10, rot=(math.pi / 2, 0, ang), mat=3)
    cyl(bm, (sx, 2.0, 11.4), 0.82, 0.82, 0.45, segs=10, rot=(math.pi / 2, 0, ang), mat=1)
objs.append(finish_and_bake('bio_silo_cluster', bm, mkeys, uv_scale=0.16))

# ==============================================================================
# 5. bio_reactor_core (Ch 5 Sunken Reactor Yard: Brutalist Armored Containment Pylon)
# Overhauled: dark obsidian/steel armored cage with crisp narrow energy slits — NO giant glowing flat blocks!
# ==============================================================================
bm = bmesh.new()
mkeys = ['obsidian', 'cit_wall', 'dark_stl', 'copper', 'glow_vio', 'glow_cyan']
# Heavy sloped octagonal concrete & obsidian containment pedestal
cyl(bm, (0, 0, 2.6), 9.6, 7.6, 5.2, segs=8, mat=1, smooth=False)
cyl(bm, (0, 0, 5.6), 7.2, 6.5, 1.4, segs=8, mat=0, smooth=False)
# Armored dark inner reactor shaft (glow peeks ONLY through narrow vertical slits!)
cyl(bm, (0, 0, 19.8), 2.55, 2.15, 29.0, segs=12, mat=2, smooth=False)
# 6 narrow vertical glowing plasma window slits recessed between heavy armor ribs
for i in range(6):
    a = i * math.pi / 3 + math.pi / 6
    box(bm, (math.cos(a) * 2.45, math.sin(a) * 2.45, 19.5), (0.34, 0.34, 24.5), rot=(0, 0, a), mat=4, bev=0.02)
# 4 heavy hexagonal obsidian containment collar rings with thin cyan magnetic coil lines & copper busbars
for z, rad in ((9.8, 5.7), (17.2, 5.2), (24.6, 4.7), (31.4, 4.1)):
    cyl(bm, (0, 0, z), rad, rad * 0.94, 2.3, segs=6, mat=0, smooth=False)
    cyl(bm, (0, 0, z + 1.25), rad * 0.86, rad * 0.86, 0.24, segs=6, mat=5, smooth=False)
    cyl(bm, (0, 0, z - 1.25), rad * 0.90, rad * 0.90, 0.34, segs=6, mat=3, smooth=False)
# 6 tall sloped armored radiator buttress fins gripping the containment shaft
for i in range(6):
    a = i * math.pi / 3
    ca, sa = math.cos(a), math.sin(a)
    box(bm, (ca * 5.6, sa * 5.6, 17.5), (1.35, 3.4, 26.2), rot=(0, 0, a + math.pi / 2), mat=0, bev=0.14)
    # Copper cooling conduits running along outer edge of each buttress
    cyl(bm, (ca * 7.35, sa * 7.35, 13.5), 0.36, 0.36, 17.5, segs=8, mat=3, smooth=True)
    # Lower concrete anchor gusset
    box(bm, (ca * 7.2, sa * 7.2, 5.2), (1.8, 2.4, 6.8), rot=(0, 0, a + math.pi / 2), mat=1, bev=0.10)
# Crown dark collector cage & welded armored steel cap (zero floating cone!)
cyl(bm, (0, 0, 34.4), 3.4, 2.2, 2.8, segs=6, mat=2, smooth=False)
cyl(bm, (0, 0, 36.4), 1.6, 0.5, 2.4, segs=6, mat=0, smooth=False)
objs.append(finish_and_bake('bio_reactor_core', bm, mkeys, uv_scale=0.15))

# ==============================================================================
# 6. bio_citadel_wall (Ch 5 Dominion Citadel: Brutalist Obsidian War-Fortress Bastion)
# ==============================================================================
bm = bmesh.new()
mkeys = ['cit_wall', 'obsidian', 'dark_stl', 'rust_stl', 'glow_red']
# Colossal sloped brutalist fortress core (38m x 12m x 22m)
box(bm, (0, 0, 10.8), (38.5, 10.6, 21.6), mat=0, bev=0.35)
# 4 massive sloped obsidian armor glacis ribs dividing deep recessed bunker embrasures
for x in (-15.5, -5.2, 5.2, 15.5):
    box(bm, (x, -5.8, 9.5), (4.6, 5.2, 19.6), rot=(0.24, 0, 0), mat=1, bev=0.22)
    box(bm, (x, -7.8, 3.0), (5.2, 3.0, 6.0),  mat=2, bev=0.15)
# 3 recessed armored embrasure bays with narrow crimson tactical slits & heavy dark-steel blast gates
for x in (-10.35, 0.0, 10.35):
    box(bm, (x, -5.4, 15.2), (5.4, 1.2, 2.2), mat=2, bev=0.08)
    box(bm, (x, -5.9, 15.2), (4.6, 0.24, 0.36), mat=4, bev=0.02)
    box(bm, (x, -5.4, 4.5),  (4.8, 1.0, 7.6), mat=2, bev=0.08)
    box(bm, (x, -5.9, 4.5),  (4.2, 0.22, 0.45), mat=1, bev=0.03)
# Upper parapet battlements + twin flanking watchtower bastions with radar masts
box(bm, (0, -5.2, 22.0), (26.0, 1.4, 1.8), mat=1, bev=0.10)
for s in (-1, 1):
    box(bm, (s * 16.2, -0.8, 24.4), (8.4, 9.6, 10.6), mat=1, bev=0.25)
    box(bm, (s * 16.2, -5.7, 26.2), (4.6, 0.28, 0.48), mat=4, bev=0.02)
    box(bm, (s * 16.2, -0.8, 30.2), (7.2, 8.2, 1.2),  mat=0, bev=0.14)
    cyl(bm, (s * 16.2,  1.2, 33.4), 0.24, 0.42, 5.6, segs=6, mat=2, smooth=False)
objs.append(finish_and_bake('bio_citadel_wall', bm, mkeys, uv_scale=0.14))

# ==============================================================================
# 7. bio_basalt_spire (Ch 5 Dominion Citadel: Organic Jagged Columnar Basalt Monolith)
# ==============================================================================
bm = bmesh.new()
mkeys = ['basalt', 'obsidian', 'dark_stl', 'glow_red']
# 10 organic noise-displaced sheared hexagonal volcanic basalt columns (natural jagged silhouette!)
cols = [
    ( 0.0,  0.0, 4.8, 2.1, 33.0,  0.04, -0.05, 1.1),
    (-4.4, -2.6, 3.6, 1.8, 22.5,  0.14,  0.10, 2.3),
    ( 4.6, -1.9, 3.4, 1.7, 24.0, -0.11,  0.11, 3.7),
    (-2.4,  4.4, 3.2, 1.6, 19.0, -0.08, -0.14, 5.1),
    ( 3.2,  4.1, 3.0, 1.5, 16.5,  0.10, -0.10, 6.4),
    (-6.2,  2.1, 2.8, 1.4, 13.0,  0.18, -0.06, 7.8),
    ( 6.0,  2.2, 2.7, 1.3, 12.2, -0.16, -0.08, 8.9),
    ( 0.4, -5.5, 3.1, 1.6, 14.5,  0.15,  0.04, 10.2),
    (-1.5, -1.2, 2.4, 1.1, 27.5,  0.06,  0.07, 11.6),
]
for cx, cy, rb, rt, h, rx, ry, sd in cols:
    rock_column(bm, (cx, cy, h * 0.46), rb, rt, h, segs=6, rings=5, rot=(rx, ry, sd), mat=0, amp=0.55, strata=0.45, seed=sd)
# Compact dark Dominion tectonic sensor clamp around main spire with thin red telemetry slit
cyl(bm, (0, 0, 14.2), 4.05, 3.95, 1.65, segs=6, mat=1, smooth=False)
cyl(bm, (0, 0, 14.2), 4.18, 4.18, 0.24, segs=6, mat=3, smooth=False)
objs.append(finish_and_bake('bio_basalt_spire', bm, mkeys, uv_scale=0.14))

bpy.data.objects.remove(GROUND)
bpy.ops.object.select_all(action='DESELECT')
for o in objs: o.select_set(True)
bpy.ops.export_scene.gltf(
    filepath=OUT, export_format='GLB', use_selection=True, export_apply=True,
    export_materials='EXPORT', export_texcoords=True, export_normals=True, export_yup=True
)
print('Exported', OUT, os.path.getsize(OUT) // 1024, 'KB', [o.name for o in objs])
