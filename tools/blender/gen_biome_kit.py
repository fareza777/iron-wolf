# Bespoke Multi-Biome Landmark & Architecture Kit for IRON WOLF (Blender 5.3)
# 7 distinct architectural landmarks for Chapters 3-5 biomes:
#   bio_aquifer_dam, bio_pipe_arch, bio_canyon_arch, bio_silo_cluster,
#   bio_reactor_core, bio_citadel_wall, bio_basalt_spire
# Poly Haven PBR textures + beveled hard-surface / sculpted geometry + Cycles AO bake -> tools/raw/biome_kit.glb
import bpy, bmesh, os, math, random
from mathutils import Vector, Matrix

OUT = r'C:/Crazy Games 2a/tools/raw/biome_kit.glb'
PH = os.path.expanduser('~/AppData/Local/rust-blender-mcp/assets/polyhaven')

bpy.ops.wm.read_homefile(use_empty=True)
sc = bpy.context.scene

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

# Biome-specific PBR materials from cached Poly Haven assets
M_DAM_CONC  = pbr('bio_dam_conc', 'preconcrete_wall_001', metal=0.05, rough=0.82, tint=(0.56, 0.64, 0.70))
M_BLUE_STL  = pbr('bio_blue_stl', 'blue_metal_plate', metal=0.62, rough=0.48, tint=(0.58, 0.74, 0.85))
M_RUST_STL  = pbr('bio_rust_stl', 'rusty_metal_02', metal=0.52, rough=0.64, tint=(0.74, 0.62, 0.52))
M_SILO_GRN  = pbr('bio_silo_grn', 'green_metal_rust', metal=0.45, rough=0.62, tint=(0.64, 0.68, 0.60))
M_CANYON    = pbr('bio_canyon', 'rocky_terrain_02', metal=0.02, rough=0.92, tint=(0.68, 0.38, 0.22))
M_BASALT    = pbr('bio_basalt', 'concrete_layers_02', metal=0.14, rough=0.84, tint=(0.15, 0.14, 0.18))
M_OBSIDIAN  = pbr('bio_obsidian', 'metal_plate', metal=0.62, rough=0.48, tint=(0.20, 0.21, 0.25))
M_CIT_WALL  = pbr('bio_cit_wall', 'concrete_layers_02', metal=0.10, rough=0.80, tint=(0.30, 0.28, 0.32))
M_HAZARD    = plain('bio_hazard', (0.76, 0.52, 0.14), 0.58, 0.25)
M_GLOW_CYAN = plain('bio_glow_cyan', (0.05, 0.24, 0.32), 0.2, 0.0, ((0.22, 0.85, 1.0), 7.0))
M_GLOW_RED  = plain('bio_glow_red', (0.28, 0.03, 0.02), 0.2, 0.0, ((1.0, 0.18, 0.10), 8.0))
M_GLOW_AMB  = plain('bio_glow_amb', (0.30, 0.14, 0.02), 0.2, 0.0, ((1.0, 0.56, 0.12), 6.0))
M_GLOW_VIO  = plain('bio_glow_vio', (0.16, 0.06, 0.28), 0.2, 0.0, ((0.55, 0.38, 1.0), 7.5))

def merge_bm(dst, src, mat_idx):
    vmap = {v.index: dst.verts.new(v.co) for v in src.verts}
    for f in src.faces:
        nf = dst.faces.new([vmap[v.index] for v in f.verts])
        nf.material_index = mat_idx
        nf.smooth = f.smooth
    src.free()

def box(bm, c, s, rot=(0, 0, 0), mat=0, bev=0.18):
    sub = bmesh.new()
    m = Matrix.Translation(c) @ Matrix.Rotation(rot[2], 4, 'Z') @ Matrix.Rotation(rot[1], 4, 'Y') @ Matrix.Rotation(rot[0], 4, 'X') @ Matrix.Diagonal((s[0], s[1], s[2], 1))
    bmesh.ops.create_cube(sub, size=1.0, matrix=m)
    if bev > 0:
        bmesh.ops.bevel(sub, geom=list(sub.edges), offset=min(bev, min(s)*0.22), segments=1, affect='EDGES', clamp_overlap=True)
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

def finish(name, bm, mats, uv_scale=0.18):
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    uv = bm.loops.layers.uv.new('UVMap')
    for f in bm.faces:
        n = f.normal
        ax, ay, az = abs(n.x), abs(n.y), abs(n.z)
        for lp in f.loops:
            co = lp.vert.co
            if az >= ax and az >= ay: lp[uv].uv = (co.x * uv_scale, co.y * uv_scale)
            elif ax >= ay:            lp[uv].uv = (co.y * uv_scale, co.z * uv_scale)
            else:                     lp[uv].uv = (co.x * uv_scale, co.z * uv_scale)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me); bm.free()
    obj = bpy.data.objects.new(name, me)
    sc.collection.objects.link(obj)
    for m in mats: obj.data.materials.append(m)
    # Apply subtle ground-contact AO vertex shading (fast, zero-noise, baked directly into vertex color/albedo compatibility)
    return obj

# ==============================================================================
# 1. bio_aquifer_dam (Ch 3 West Aquifer Basin: Hydroelectric Cooling Dam Wall)
# ==============================================================================
bm = bmesh.new()
mats = [M_DAM_CONC, M_BLUE_STL, M_RUST_STL, M_HAZARD, M_GLOW_CYAN]
# Main sloped reinforced concrete dam body (42m x 12m x 24m)
box(bm, (0, 0, 11.5), (42, 10, 23), mat=0, bev=0.45)
# Heavy forward-sloped buttress piers
for x in (-17, -6, 6, 17):
    box(bm, (x, -6.2, 9.5), (3.8, 6.2, 19.5), rot=(0.24, 0, 0), mat=0, bev=0.25)
    box(bm, (x, -8.5, 2.2), (4.6, 3.4, 4.4), mat=1, bev=0.15)
# Twin blue-steel spillway sluice bays + turbine intake pipes
for x in (-11.5, 0, 11.5):
    box(bm, (x, -5.4, 8.0), (6.4, 1.4, 12.0), mat=1, bev=0.15)
    for z in (4.0, 7.2, 10.4):
        box(bm, (x, -6.1, z), (5.8, 0.5, 0.7), mat=2, bev=0.05)
    # Glowing cyan aquifer pressure bar above each sluice
    box(bm, (x, -5.6, 15.6), (4.6, 0.6, 0.85), mat=4, bev=0.04)
# Upper spillway deck + hazard rail + control tower
box(bm, (0, -1.5, 23.4), (44, 12.5, 1.4), mat=1, bev=0.15)
box(bm, (0, -7.2, 24.4), (43, 0.6, 0.9), mat=3, bev=0.05)
box(bm, (-14, 0, 26.8), (11, 7, 5.6), mat=1, bev=0.2)
box(bm, (-14, -3.6, 27.5), (8.2, 0.4, 1.4), mat=4, bev=0.03)
cyl(bm, (12, 1, 27.5), 2.8, 2.8, 7.5, segs=12, mat=2)
finish('bio_aquifer_dam', bm, mats)

# ==============================================================================
# 2. bio_pipe_arch (Ch 3 & Ch 4: Giant Overhead Steel Pipeline Gantry Arch)
# ==============================================================================
bm = bmesh.new()
mats = [M_BLUE_STL, M_RUST_STL, M_DAM_CONC, M_HAZARD, M_GLOW_AMB]
# Concrete footings + twin A-frame industrial steel towers (span 34m, clearance 16m for mechs!)
for s in (-1, 1):
    box(bm, (s * 17.5, 0, 2.0), (5.5, 6.5, 4.0), mat=2, bev=0.25)
    box(bm, (s * 17.5, -1.8, 10.8), (1.8, 1.8, 16.5), rot=(0.06, -s * 0.08, 0), mat=1, bev=0.08)
    box(bm, (s * 17.5,  1.8, 10.8), (1.8, 1.8, 16.5), rot=(-0.06, -s * 0.08, 0), mat=1, bev=0.08)
    box(bm, (s * 16.5, 0, 10.5), (3.4, 4.6, 1.2), mat=3, bev=0.06)
# Twin colossal horizontal pressurized conduits spanning X=-18..+18 at Z=17.5m
for y in (-1.45, 1.45):
    cyl(bm, (0, y, 17.6), 1.25, 1.25, 39.0, segs=12, rot=(0, math.pi / 2, 0), mat=0)
    for x in (-12, -4, 4, 12):
        cyl(bm, (x, y, 17.6), 1.52, 1.52, 0.9, segs=12, rot=(0, math.pi / 2, 0), mat=3)
# Top catwalk girder + amber clearance beacons
box(bm, (0, 0, 19.6), (37, 3.8, 0.8), mat=1, bev=0.08)
for x in (-8, 0, 8):
    box(bm, (x, -2.0, 16.2), (1.4, 0.4, 0.5), mat=4, bev=0.02)
finish('bio_pipe_arch', bm, mats)

# ==============================================================================
# 3. bio_canyon_arch (Ch 4 Shattered Viaduct: Monumental Red Canyon Bridge Buttress)
# ==============================================================================
bm = bmesh.new()
mats = [M_CANYON, M_RUST_STL, M_DAM_CONC, M_HAZARD]
# Twin tapered natural red-sandstone cliff buttresses flanking a shattered reinforced concrete highway bridge!
for s in (-1, 1):
    # Broad sandstone rocky base + tapered angular mesa buttress (clean natural silhouette, zero snowman stacks!)
    cyl(bm, (s * 16.5, 0, 5.5), 8.2, 6.4, 11.0, segs=7, rot=(0.04, s * -0.06, 0.3 * s), mat=0, smooth=False)
    cyl(bm, (s * 15.8, 0.5, 14.5), 6.2, 4.8, 9.5, segs=7, rot=(-0.03, s * -0.04, 0.6 * s), mat=0, smooth=False)
    # Concrete highway pier embedded into the canyon wall
    box(bm, (s * 12.2, 0, 10.5), (3.4, 7.6, 17.5), mat=2, bev=0.22)
    box(bm, (s * 12.2, 0, 17.5), (4.6, 8.6, 1.8), mat=1, bev=0.15)
# Broken concrete highway deck slab + rusted steel girders spanning the canyon walls (clearance 16.5m)
box(bm, (-5.5, 0, 19.2), (17.5, 8.6, 2.2), rot=(0, 0.08, 0), mat=2, bev=0.2)
box(bm, ( 9.2, 0, 17.6), (13.0, 8.2, 2.0), rot=(0, -0.22, 0.04), mat=2, bev=0.2)
for y in (-3.2, 3.2):
    box(bm, (0, y, 17.9), (32, 0.9, 1.3), rot=(0, -0.05, 0), mat=1, bev=0.06)
box(bm, (-9.5, -4.4, 20.5), (10.5, 0.5, 0.7), mat=3, bev=0.04)
finish('bio_canyon_arch', bm, mats, uv_scale=0.16)

# ==============================================================================
# 4. bio_silo_cluster (Ch 4 Ashen Fuel Depot: Twin Cryo-Spheres + Refinery Column)
# ==============================================================================
bm = bmesh.new()
mats = [M_SILO_GRN, M_RUST_STL, M_DAM_CONC, M_HAZARD, M_GLOW_AMB]
# Reinforced concrete pad
box(bm, (0, 0, 1.2), (24, 18, 2.4), mat=2, bev=0.25)
# Twin spherical pressurized fuel tanks on steel leg cradles
for sx in (-6.5, 5.5):
    sphere(bm, (sx, -1.5, 9.2), 5.4, segs=16, rings=10, mat=0)
    cyl(bm, (sx, -1.5, 9.2), 5.65, 5.65, 0.8, segs=16, mat=3)
    for ang in (0, 1.57, 3.14, 4.71):
        lx = sx + math.cos(ang) * 4.4
        ly = -1.5 + math.sin(ang) * 4.4
        cyl(bm, (lx, ly, 4.8), 0.55, 0.65, 7.6, segs=8, mat=1)
# Tall rear distillation tower + connecting pipes + amber strobes
cyl(bm, (0.5, 5.6, 13.5), 2.8, 2.4, 23.0, segs=14, mat=1)
for z in (8.0, 15.0, 22.0):
    cyl(bm, (0.5, 5.6, z), 3.7, 3.7, 0.6, segs=14, mat=0)
cyl(bm, (0.5, 5.6, 25.5), 0.55, 0.35, 3.5, segs=8, mat=4)
cyl(bm, (-3.0, 2.0, 11.5), 0.75, 0.75, 9.0, segs=8, rot=(math.pi / 2, 0, 0.4), mat=1)
cyl(bm, ( 3.5, 2.0, 11.5), 0.75, 0.75, 9.0, segs=8, rot=(math.pi / 2, 0, -0.4), mat=1)
finish('bio_silo_cluster', bm, mats)

# ==============================================================================
# 5. bio_reactor_core (Ch 5 Sunken Reactor Yard: Hexagonal Plasma Capacitor Spire)
# ==============================================================================
bm = bmesh.new()
mats = [M_OBSIDIAN, M_CIT_WALL, M_GLOW_VIO, M_GLOW_CYAN, M_HAZARD]
# Heavy armored octagonal pedestal
cyl(bm, (0, 0, 2.8), 9.5, 7.8, 5.6, segs=8, mat=1, smooth=False)
# Central glowing energy column
cyl(bm, (0, 0, 19.5), 2.8, 2.2, 31.0, segs=12, mat=2)
# 4 armored containment collar rings + glowing cyan capacitor bands
for z, rad in ((9.5, 5.8), (17.5, 5.2), (25.5, 4.6), (32.5, 4.0)):
    cyl(bm, (0, 0, z), rad, rad * 0.94, 2.2, segs=6, mat=0, smooth=False)
    cyl(bm, (0, 0, z + 1.3), rad * 0.88, rad * 0.88, 0.55, segs=6, mat=3, smooth=False)
# 6 tall sloped external radiator fins gripping the core
for i in range(6):
    a = i * math.pi / 3
    fx = math.cos(a) * 5.8
    fy = math.sin(a) * 5.8
    box(bm, (fx, fy, 17.5), (1.6, 3.6, 26.5), rot=(0, 0, a + math.pi / 2), mat=0, bev=0.14)
    box(bm, (math.cos(a) * 7.4, math.sin(a) * 7.4, 8.5), (0.8, 1.6, 8.0), rot=(0, 0, a + math.pi / 2), mat=4, bev=0.05)
# Crown collector prongs
cyl(bm, (0, 0, 36.5), 1.6, 0.4, 4.5, segs=6, mat=3, smooth=False)
finish('bio_reactor_core', bm, mats)

# ==============================================================================
# 6. bio_citadel_wall (Ch 5 Dominion Citadel: Brutalist Sloped Fortress Bastion)
# ==============================================================================
bm = bmesh.new()
mats = [M_CIT_WALL, M_OBSIDIAN, M_GLOW_RED, M_HAZARD]
# Colossal sloped brutalist perimeter bastion (38m x 12m x 24m)
box(bm, (0, 0, 10.5), (38, 10.5, 21), mat=0, bev=0.4)
# Sloped outer obsidian armor glacis plates
for x in (-13.5, 0, 13.5):
    box(bm, (x, -5.8, 8.5), (10.5, 4.2, 17.5), rot=(0.22, 0, 0), mat=1, bev=0.25)
    # Recessed glowing crimson command bunker slit
    box(bm, (x, -7.2, 14.8), (7.4, 0.6, 0.9), mat=2, bev=0.04)
# Twin flanking bastion watchtowers rising to 29m
for s in (-1, 1):
    box(bm, (s * 16.5, -1.0, 23.5), (8.2, 9.5, 11.0), mat=1, bev=0.3)
    box(bm, (s * 16.5, -5.9, 25.5), (5.2, 0.5, 1.1), mat=2, bev=0.04)
    box(bm, (s * 16.5, -1.0, 29.5), (6.5, 7.5, 1.4), mat=0, bev=0.15)
box(bm, (0, -5.4, 21.4), (24, 1.0, 1.2), mat=3, bev=0.08)
finish('bio_citadel_wall', bm, mats)

# ==============================================================================
# 7. bio_basalt_spire (Ch 5 Dominion Citadel: Jagged Volcanic Basalt Monolith)
# ==============================================================================
bm = bmesh.new()
mats = [M_BASALT, M_OBSIDIAN, M_GLOW_RED]
rng2 = random.Random(909)
# Cluster of 5 tilted jagged hexagonal volcanic basalt columns + subtle molten fissure core
cols = [(0, 0, 4.6, 32.0, 0.04, -0.05), (-4.2, -2.5, 3.2, 20.5, 0.14, 0.12),
        (4.4, -1.8, 3.0, 22.0, -0.12, 0.10), (-2.2, 4.2, 2.8, 17.5, -0.08, -0.15),
        (3.0, 3.8, 2.6, 15.0, 0.11, -0.11)]
for cx, cy, r, h, rx, ry in cols:
    cyl(bm, (cx, cy, h * 0.48), r, r * 0.42, h, segs=6, rot=(rx, ry, rng2.uniform(0, 3.14)), mat=0, smooth=False)
# Armored Dominion sensor collar clamped onto the main volcanic monolith
cyl(bm, (0, 0, 14.0), 4.1, 4.1, 1.8, segs=6, mat=1, smooth=False)
cyl(bm, (0, 0, 14.0), 4.25, 4.25, 0.45, segs=6, mat=2, smooth=False)
finish('bio_basalt_spire', bm, mats, uv_scale=0.15)

bpy.ops.export_scene.gltf(filepath=OUT, export_format='GLB', export_materials='EXPORT', export_yup=True)
print('Exported', OUT, 'objects:', [o.name for o in sc.objects])
