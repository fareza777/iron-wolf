# High-detail Hard-Surface Sci-Fi Military Combat Props for IRON WOLF (Blender 5.3).
# Builds: turret_base, turret_head (rotates cleanly on base), relay_beacon, fuel_barrel (3-tank armored rack).
# Poly Haven PBR textures + beveled hard-surface geometry -> tools/raw/combat_props.glb
# Run: "C:/Program Files/Blender Foundation/Blender 5.3/blender.exe" -b --python tools/blender/gen_combat_props.py
import bpy, bmesh, os, math
from mathutils import Vector, Matrix

OUT = r'C:/Crazy Games 2a/tools/raw/combat_props.glb'
PH = os.path.expanduser('~/AppData/Local/rust-blender-mcp/assets/polyhaven')

bpy.ops.wm.read_homefile(use_empty=True)
sc = bpy.context.scene

def pbr(name, ph, metal=0.4, rough=0.6, tint=None):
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

M_CONCRETE = pbr('cp_concrete', 'concrete_layers_02', metal=0.05, rough=0.88, tint=(0.62, 0.59, 0.56))
M_GUNMETAL = pbr('cp_gunmetal', 'metal_plate', metal=0.58, rough=0.52, tint=(0.24, 0.24, 0.26))
M_STEEL    = pbr('cp_steel', 'metal_plate', metal=0.68, rough=0.45, tint=(0.48, 0.48, 0.50))
M_CRIMSON  = pbr('cp_crimson', 'metal_plate', metal=0.35, rough=0.62, tint=(0.56, 0.14, 0.11))
M_FUELRED  = pbr('cp_fuelred', 'metal_plate', metal=0.30, rough=0.66, tint=(0.64, 0.19, 0.14))
M_HAZARD   = plain('cp_hazard', (0.72, 0.50, 0.14), 0.65, 0.20)
M_DARK     = plain('cp_dark', (0.06, 0.06, 0.07), 0.55, 0.72)
M_GLOW_RED = plain('cp_glow_red', (0.25, 0.02, 0.02), 0.2, 0.0, ((1.0, 0.14, 0.08), 8.5))
M_GLOW_AMB = plain('cp_glow_amb', (0.25, 0.12, 0.02), 0.2, 0.0, ((1.0, 0.52, 0.12), 5.5))

def merge_bm(dst, src, mat_idx):
    vmap = {}
    for v in src.verts:
        vmap[v.index] = dst.verts.new(v.co)
    for f in src.faces:
        nf = dst.faces.new([vmap[v.index] for v in f.verts])
        nf.material_index = mat_idx
        nf.smooth = f.smooth
    src.free()

def add_bevel_box(bm, center, size, rot=(0, 0, 0), mat=0, bev=0.08):
    sub = bmesh.new()
    m = Matrix.Translation(center) @ Matrix.Rotation(rot[2], 4, 'Z') @ Matrix.Rotation(rot[1], 4, 'Y') @ Matrix.Rotation(rot[0], 4, 'X') @ Matrix.Diagonal((size[0], size[1], size[2], 1))
    bmesh.ops.create_cube(sub, size=1.0, matrix=m)
    if bev > 0:
        bmesh.ops.bevel(sub, geom=list(sub.edges), offset=bev, segments=1, affect='EDGES', clamp_overlap=True)
    merge_bm(bm, sub, mat)

def add_cyl(bm, center, r1, r2, h, segs=12, rot=(0, 0, 0), mat=0, smooth=True):
    sub = bmesh.new()
    m = Matrix.Translation(center) @ Matrix.Rotation(rot[2], 4, 'Z') @ Matrix.Rotation(rot[1], 4, 'Y') @ Matrix.Rotation(rot[0], 4, 'X')
    bmesh.ops.create_cone(sub, cap_ends=True, cap_tris=False, segments=segs, radius1=r1, radius2=r2, depth=h, matrix=m)
    for f in sub.faces:
        f.smooth = smooth
    merge_bm(bm, sub, mat)

def finish_obj(name, bm, mats, uv_scale=0.35):
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    uv = bm.loops.layers.uv.verify()
    for f in bm.faces:
        n = f.normal; ax, ay, az = abs(n.x), abs(n.y), abs(n.z)
        for l in f.loops:
            v = l.vert.co
            l[uv].uv = (v.x * uv_scale, v.y * uv_scale) if (az >= ax and az >= ay) else (v.y * uv_scale, v.z * uv_scale) if ax >= ay else (v.x * uv_scale, v.z * uv_scale)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me); bm.free()
    for m in mats:
        me.materials.append(m)
    obj = bpy.data.objects.new(name, me)
    sc.collection.objects.link(obj)
    return obj

# =====================================================================
# 1. DOMINION AUTOMATED DEFENSE TURRET (turret_base + turret_head)
# Note: In Blender Z-up -> glTF Y-up, forward +Y in Blender becomes -Z, so we build facing -Y (which exports as +Z in Three.js!)
# =====================================================================
def make_turret():
    # --- Base bunker plinth (origin at ground y=0, collar top at z=2.85) ---
    bm = bmesh.new()
    mats = [M_CONCRETE, M_GUNMETAL, M_STEEL, M_CRIMSON, M_DARK, M_HAZARD]
    # Heavy octagonal sloped concrete foundation
    add_cyl(bm, (0, 0, 0.75), 3.6, 3.0, 1.5, segs=8, mat=0, smooth=False)
    # 4 corner angled armored buttress legs
    for i in range(4):
        a = i * math.pi * 0.5 + math.pi * 0.25
        cx, cy = math.cos(a) * 2.55, math.sin(a) * 2.55
        add_bevel_box(bm, (cx, cy, 1.05), (1.35, 0.95, 1.9), rot=(0.24, 0, a + math.pi * 0.5), mat=1, bev=0.08)
    # Armored octagonal mid-deck
    add_cyl(bm, (0, 0, 1.85), 2.75, 2.35, 0.75, segs=8, mat=1, smooth=False)
    # Recessed hazard trim collar + hydraulic slewing ring
    add_cyl(bm, (0, 0, 2.35), 2.15, 2.15, 0.24, segs=16, mat=5, smooth=True)
    add_cyl(bm, (0, 0, 2.68), 1.85, 1.95, 0.45, segs=16, mat=4, smooth=True)
    # 8 radial bolts/pistons around the turret ring
    for i in range(8):
        a = i * math.pi * 0.25
        add_cyl(bm, (math.cos(a) * 2.15, math.sin(a) * 2.15, 2.25), 0.14, 0.14, 0.75, segs=6, mat=2, smooth=False)
    finish_obj('turret_base', bm, mats, uv_scale=0.32)

    # --- Rotating angular stealth turret head (origin at pivot 0,0,0 -> placed at y=2.9 in Three.js, facing -Y => +Z in Three.js) ---
    bm = bmesh.new()
    hmats = [M_GUNMETAL, M_CRIMSON, M_STEEL, M_DARK, M_GLOW_RED, M_HAZARD]
    # Sleek sloped main armored hull
    add_bevel_box(bm, (0, 0.15, 0.75), (2.7, 3.6, 1.55), rot=(0.06, 0, 0), mat=0, bev=0.14)
    # Sloped upper glacis cap + crimson Dominion shoulder cheeks
    add_bevel_box(bm, (0, -0.1, 1.52), (2.1, 2.7, 0.48), rot=(0.12, 0, 0), mat=0, bev=0.10)
    for sx in (-1, 1):
        add_bevel_box(bm, (sx * 1.48, 0.2, 0.72), (0.52, 2.8, 1.22), rot=(0, sx * -0.22, 0), mat=1, bev=0.09)
        add_bevel_box(bm, (sx * 1.65, -0.35, 0.85), (0.16, 1.4, 0.24), rot=(0, sx * -0.22, 0), mat=5, bev=0.02)
    # Rear bustle ammo box + cooling radiator fins
    add_bevel_box(bm, (0, 2.25, 0.88), (2.0, 1.15, 1.1), rot=(-0.10, 0, 0), mat=3, bev=0.08)
    for k in range(5):
        add_bevel_box(bm, (-0.7 + k * 0.35, 2.82, 0.85), (0.08, 0.24, 0.78), mat=2, bev=0.01)
    # Recessed armored front gun mantlet + twin heavy shrouded barrels (pointing -Y => +Z in Three.js)
    add_bevel_box(bm, (0, -1.68, 0.75), (2.25, 0.65, 1.05), mat=3, bev=0.08)
    for sx in (-0.68, 0.68):
        # Armored barrel shroud
        add_bevel_box(bm, (sx, -2.55, 0.72), (0.48, 1.85, 0.56), mat=0, bev=0.06)
        # Inner steel barrel + muzzle brake
        add_cyl(bm, (sx, -3.75, 0.72), 0.16, 0.19, 2.4, segs=10, rot=(math.pi * 0.5, 0, 0), mat=2, smooth=True)
        add_cyl(bm, (sx, -4.95, 0.72), 0.24, 0.22, 0.55, segs=8, rot=(math.pi * 0.5, 0, 0), mat=3, smooth=False)
    # Top armored optical sensor pod with narrow recessed glowing crimson visor slit!
    add_bevel_box(bm, (0, -0.65, 1.98), (1.05, 1.25, 0.58), rot=(0.08, 0, 0), mat=3, bev=0.07)
    add_bevel_box(bm, (0, -1.25, 1.98), (0.76, 0.12, 0.20), mat=4, bev=0.01)  # Crimson sensor visor slit
    # Small twin comms whip antennae at rear
    for sx in (-0.8, 0.8):
        add_cyl(bm, (sx, 2.35, 2.15), 0.04, 0.07, 1.8, segs=6, rot=(-0.12, 0, 0), mat=2, smooth=False)
    finish_obj('turret_head', bm, hmats, uv_scale=0.45)

make_turret()

# =====================================================================
# 2. DOMINION C3 RELAY BEACON (relay_beacon) - Industrial Armored Tower
# =====================================================================
def make_relay():
    bm = bmesh.new()
    mats = [M_CONCRETE, M_GUNMETAL, M_STEEL, M_CRIMSON, M_DARK, M_GLOW_RED]
    # Heavy octagonal armored bunker base
    add_cyl(bm, (0, 0, 1.1), 4.6, 3.7, 2.2, segs=8, mat=0, smooth=False)
    add_cyl(bm, (0, 0, 2.5), 3.4, 2.9, 0.8, segs=8, mat=1, smooth=False)
    # 4 heavy angled steel structural legs cradling the central emitter column
    for i in range(4):
        a = i * math.pi * 0.5 + math.pi * 0.25
        cx, cy = math.cos(a) * 2.2, math.sin(a) * 2.2
        add_bevel_box(bm, (cx, cy, 6.2), (0.75, 1.15, 8.8), rot=(0.14, 0, a + math.pi * 0.5), mat=1, bev=0.07)
        add_bevel_box(bm, (math.cos(a) * 2.75, math.sin(a) * 2.75, 3.8), (0.55, 0.85, 2.6), rot=(0.25, 0, a + math.pi * 0.5), mat=3, bev=0.05)
    # Central armored generator core + cooling fins
    add_cyl(bm, (0, 0, 8.2), 1.45, 1.15, 11.4, segs=8, mat=4, smooth=False)
    for z in (4.5, 6.5, 8.5, 10.5, 12.5):
        add_cyl(bm, (0, 0, z), 2.15, 2.15, 0.32, segs=8, mat=2, smooth=False)
    # Recessed glowing crimson energy conduits (4 vertical strips)
    for i in range(4):
        a = i * math.pi * 0.5
        add_bevel_box(bm, (math.cos(a) * 1.38, math.sin(a) * 1.38, 9.2), (0.28, 0.34, 7.6), rot=(0, 0, a), mat=5, bev=0.02)
    # Upper crown dish housing & transmitter spire
    add_cyl(bm, (0, 0, 14.5), 2.4, 1.6, 1.6, segs=8, mat=1, smooth=False)
    add_cyl(bm, (0, 0, 17.5), 0.14, 0.38, 5.2, segs=6, mat=2, smooth=False)
    add_cyl(bm, (0, 0, 20.2), 0.45, 0.45, 0.55, segs=8, mat=5, smooth=True)
    finish_obj('relay_beacon', bm, mats, uv_scale=0.25)

make_relay()

# =====================================================================
# 3. INDUSTRIAL EXPLOSIVE FUEL TANK RACK (fuel_barrel) - 3-tank steel skid
# =====================================================================
def make_fuel_rack():
    bm = bmesh.new()
    mats = [M_DARK, M_FUELRED, M_STEEL, M_HAZARD, M_GLOW_AMB]
    # Heavy welded steel pallet skid base
    add_bevel_box(bm, (0, 0, 0.18), (3.1, 2.1, 0.36), mat=0, bev=0.04)
    # 3 horizontal pressurized industrial fuel cylinders stacked in a rugged steel roll-cage
    for sx, sy, sz in ((-0.72, 0, 0.92), (0.72, 0, 0.92), (0, 0, 1.98)):
        add_cyl(bm, (sx, sy, sz), 0.56, 0.56, 2.45, segs=12, rot=(math.pi * 0.5, 0, 0), mat=1, smooth=True)
        # End caps + valve bands
        add_cyl(bm, (sx, -1.24, sz), 0.42, 0.54, 0.18, segs=12, rot=(math.pi * 0.5, 0, 0), mat=2, smooth=True)
        add_cyl(bm, (sx, 1.24, sz), 0.54, 0.42, 0.18, segs=12, rot=(math.pi * 0.5, 0, 0), mat=2, smooth=True)
        for by in (-0.55, 0.55):
            add_cyl(bm, (sx, by, sz), 0.59, 0.59, 0.12, segs=12, rot=(math.pi * 0.5, 0, 0), mat=0, smooth=True)
    # Protective steel roll-cage frame posts & top rail
    for sx in (-1.45, 1.45):
        for sy in (-0.98, 0.98):
            add_bevel_box(bm, (sx, sy, 1.45), (0.14, 0.14, 2.55), mat=0, bev=0.02)
        add_bevel_box(bm, (sx, 0, 2.72), (0.14, 2.1, 0.14), mat=3, bev=0.02)
    for sy in (-0.98, 0.98):
        add_bevel_box(bm, (0, sy, 2.72), (3.0, 0.14, 0.14), mat=0, bev=0.02)
    # Small pulsing amber pressure-warning lamp on top manifold
    add_bevel_box(bm, (0, 0, 2.78), (0.45, 0.45, 0.25), mat=2, bev=0.03)
    add_cyl(bm, (0, 0, 3.04), 0.18, 0.18, 0.26, segs=8, mat=4, smooth=True)
    finish_obj('fuel_barrel', bm, mats, uv_scale=0.5)

make_fuel_rack()

bpy.ops.export_scene.gltf(filepath=OUT, export_format='GLB', export_materials='EXPORT', export_texcoords=True, export_normals=True)
print('Exported', OUT, os.path.getsize(OUT) // 1024, 'KB')
