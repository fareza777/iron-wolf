# Procedural Blender 5.3 Studio World Dressing & Canyon Cliff Kit for IRON WOLF.
# Outputs tools/raw/world_kit.glb (real-world metres, Poly Haven PBR, box UVs).
# Run: "C:/Program Files/Blender Foundation/Blender 5.3/blender.exe" -b --python tools/blender/gen_world_kit.py
import bpy, bmesh, os, math, random
from mathutils import Vector, Matrix, noise

OUT = r'C:/Crazy Games 2a/tools/raw/world_kit.glb'
PH = os.path.expanduser('~/AppData/Local/rust-blender-mcp/assets/polyhaven')

bpy.ops.wm.read_homefile(use_empty=True)
sc = bpy.context.scene

def pbr(name, ph, metal=0.0, rough_mul=1.0, tint=None):
    m = bpy.data.materials.new(name); m.use_nodes = True
    nt = m.node_tree; b = nt.nodes['Principled BSDF']
    res = '1k' if os.path.isdir(f'{PH}/{ph}/1k') else '2k'
    base = f'{PH}/{ph}/{res}/{ph}_'
    def img(suf, data):
        path = f'{base}{suf}_{res}.jpg'
        if not os.path.exists(path):
            return None
        n = nt.nodes.new('ShaderNodeTexImage')
        n.image = bpy.data.images.load(path, check_existing=True)
        if data: n.image.colorspace_settings.name = 'Non-Color'
        return n
    diff = img('diff', False)
    if diff:
        if tint:
            mix = nt.nodes.new('ShaderNodeMix')
            mix.data_type = 'RGBA'; mix.blend_type = 'MULTIPLY'; mix.inputs['Factor'].default_value = 1.0
            mix.inputs[7].default_value = (*tint, 1.0)
            nt.links.new(diff.outputs['Color'], mix.inputs[6])
            nt.links.new(mix.outputs[2], b.inputs['Base Color'])
        else:
            nt.links.new(diff.outputs['Color'], b.inputs['Base Color'])
    rough = img('rough', True)
    if rough:
        nt.links.new(rough.outputs['Color'], b.inputs['Roughness'])
    else:
        b.inputs['Roughness'].default_value = 0.85 * rough_mul
    nor = img('nor_gl', True)
    if nor:
        nm = nt.nodes.new('ShaderNodeNormalMap')
        nt.links.new(nor.outputs['Color'], nm.inputs['Color'])
        nt.links.new(nm.outputs['Normal'], b.inputs['Normal'])
    b.inputs['Metallic'].default_value = metal
    return m

def plain(name, color, rough, metal=0.0, emit=None):
    m = bpy.data.materials.new(name); m.use_nodes = True
    b = m.node_tree.nodes['Principled BSDF']
    b.inputs['Base Color'].default_value = (*color, 1)
    b.inputs['Roughness'].default_value = rough
    b.inputs['Metallic'].default_value = metal
    if emit:
        b.inputs['Emission Color'].default_value = (*emit[0], 1)
        b.inputs['Emission Strength'].default_value = emit[1]
    return m

MATS = {
    'cliff': pbr('wk_cliff', 'rocky_terrain_02', metal=0.0, tint=(0.62, 0.50, 0.40)),
    'rust': pbr('wk_rust', 'rusty_metal_02', metal=0.55),
    'steel': pbr('wk_steel', 'metal_plate', metal=0.65, tint=(0.68, 0.66, 0.64)),
    'paint': pbr('wk_paint', 'green_metal_rust', metal=0.25),
    'hazard': plain('wk_hazard', (0.72, 0.48, 0.12), 0.7, 0.15),
    'beacon': plain('wk_beacon', (0.2, 0.0, 0.0), 1.0, 0.0, ((1.0, 0.12, 0.05), 10.0)),
    'amber': plain('wk_amber', (0.2, 0.1, 0.0), 0.6, 0.0, ((1.0, 0.62, 0.18), 7.5)),
}

def box_uv(bm, scale=0.25):
    uv = bm.loops.layers.uv.verify()
    for f in bm.faces:
        n = f.normal
        ax, ay, az = abs(n.x), abs(n.y), abs(n.z)
        for l in f.loops:
            v = l.vert.co
            if az >= ax and az >= ay:
                l[uv].uv = (v.x * scale, v.y * scale)
            elif ax >= ay:
                l[uv].uv = (v.y * scale, v.z * scale)
            else:
                l[uv].uv = (v.x * scale, v.z * scale)

def finish(name, bm, mats, uv_scale=0.22):
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    box_uv(bm, uv_scale)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me); bm.free()
    for m in mats:
        me.materials.append(m)
    obj = bpy.data.objects.new(name, me)
    sc.collection.objects.link(obj)
    return obj

def add_box(bm, center, size, rot=(0, 0, 0), mat=0):
    m = Matrix.Translation(center) @ Matrix.Rotation(rot[2], 4, 'Z') @ Matrix.Rotation(rot[1], 4, 'Y') @ Matrix.Rotation(rot[0], 4, 'X') @ Matrix.Diagonal((size[0], size[1], size[2], 1))
    res = bmesh.ops.create_cube(bm, size=1.0, matrix=m)
    for v in res['verts']:
        for f in v.link_faces:
            f.material_index = mat

# 1. Stratified Canyon Cliff Mesas (cliff_mesa_a, cliff_mesa_b) - jagged rock outcrops around valley perimeter
def make_cliff(name, seed, rx, ry, h):
    R = random.Random(seed)
    bm = bmesh.new()
    # Stacked terraced angular rock rings
    rings = 7
    segs = 11
    verts_grid = []
    for iz in range(rings):
        t = iz / (rings - 1)
        z = t * h
        # Terraced mesa profile: wide base, steep stepped walls, jagged flat-ish crest
        rad_mul = (1.0 - t * 0.42) * (1.0 + 0.14 * math.sin(t * math.pi * 4.0))
        ring = []
        for iseg in range(segs):
            a = (iseg / segs) * math.pi * 2.0
            n = noise.noise(Vector((math.cos(a) * 1.4 + seed, math.sin(a) * 1.4, t * 2.8)))
            r_j = rad_mul * (0.78 + 0.44 * (n * 0.5 + 0.5))
            x = math.cos(a) * rx * r_j
            y = math.sin(a) * ry * r_j
            zj = z + (0.0 if iz == 0 else n * 3.8 * (1.0 - t * 0.4))
            ring.append(bm.verts.new((x, y, zj)))
        verts_grid.append(ring)
    for iz in range(rings - 1):
        for iseg in range(segs):
            jn = (iseg + 1) % segs
            bm.faces.new((verts_grid[iz][iseg], verts_grid[iz][jn], verts_grid[iz + 1][jn], verts_grid[iz + 1][iseg]))
    # Cap top with rugged peak
    top_c = bm.verts.new((R.uniform(-rx * 0.15, rx * 0.15), R.uniform(-ry * 0.15, ry * 0.15), h * 1.04))
    for iseg in range(segs):
        jn = (iseg + 1) % segs
        bm.faces.new((verts_grid[-1][iseg], verts_grid[-1][jn], top_c))
    for f in bm.faces:
        f.smooth = True
    finish(name, bm, [MATS['cliff']], uv_scale=0.06)

make_cliff('cliff_mesa_a', 11, 28, 18, 48)
make_cliff('cliff_mesa_b', 37, 22, 20, 62)

# 2. High-Voltage Transmission Pylon Tower (pylon_tower) - dramatic silhouetted steel lattice
def make_pylon():
    bm = bmesh.new()
    h = 38.0
    bw, tw = 4.6, 1.1
    # 4 corner legs
    for sx in (-1, 1):
        for sy in (-1, 1):
            p0 = Vector((sx * bw, sy * bw, 0))
            p1 = Vector((sx * tw, sy * tw, h))
            d = p1 - p0; L = d.length; mid = (p0 + p1) * 0.5
            q = Vector((0, 0, 1)).rotation_difference(d.normalized())
            m = Matrix.Translation(mid) @ q.to_matrix().to_4x4() @ Matrix.Diagonal((0.36, 0.36, L, 1))
            bmesh.ops.create_cube(bm, size=1.0, matrix=m)
    # Horizontal & X braces every 7m
    for k in range(5):
        t = (k + 1) / 5.5
        z = t * h
        w = bw + (tw - bw) * t
        add_box(bm, (0, w, z), (w * 2, 0.24, 0.24), mat=0)
        add_box(bm, (0, -w, z), (w * 2, 0.24, 0.24), mat=0)
        add_box(bm, (w, 0, z), (0.24, w * 2, 0.24), mat=0)
        add_box(bm, (-w, 0, z), (0.24, w * 2, 0.24), mat=0)
    # Two wide cross-arms for power cables
    for z, span in ((26.0, 14.0), (33.5, 11.0)):
        add_box(bm, (0, 0, z), (span, 0.7, 0.7), mat=0)
        add_box(bm, (0, 0, z + 0.9), (span * 0.8, 0.35, 0.35), mat=0)
        # Hanging insulator stubs
        for sx in (-1, 1):
            add_box(bm, (sx * (span * 0.47), 0, z - 1.1), (0.35, 0.35, 1.8), mat=1)
    # Top lightning mast + red aviation beacon
    add_box(bm, (0, 0, h + 2.5), (0.25, 0.25, 5.0), mat=0)
    add_box(bm, (0, 0, h + 5.2), (0.7, 0.7, 0.7), mat=2)
    finish('pylon_tower', bm, [MATS['rust'], MATS['steel'], MATS['beacon']], uv_scale=0.35)

make_pylon()

# 3. Ruined Highway 9 Overhead Sign Gantry (gantry_sign) - spans 28m across boulevard
def make_gantry():
    bm = bmesh.new()
    span = 28.0
    h = 15.8
    # Twin vertical truss pillars at x = +/- 14m
    for sx in (-1, 1):
        px = sx * (span * 0.5)
        for dy in (-0.8, 0.8):
            add_box(bm, (px, dy, h * 0.5), (0.48, 0.48, h), mat=0)
        for z in (3.0, 7.5, 12.0, 15.2):
            add_box(bm, (px, 0, z), (0.42, 1.8, 0.32), mat=0)
        # Concrete footing
        add_box(bm, (px, 0, 1.0), (1.8, 2.8, 2.0), mat=1)
    # Overhead truss beams
    for dz in (0.0, 1.9):
        for dy in (-0.75, 0.75):
            add_box(bm, (0, dy, h + dz), (span + 1.2, 0.36, 0.36), mat=0)
    for x in range(-12, 13, 3):
        add_box(bm, (x, 0, h + 0.95), (0.28, 1.6, 2.0), mat=0)
    # Tilted damaged highway signboards (one intact-ish, one hanging crooked!)
    add_box(bm, (-5.0, 1.05, h + 0.9), (9.5, 0.22, 3.2), rot=(0.04, 0.03, 0.0), mat=2)
    add_box(bm, (-5.0, 1.18, h + 2.3), (9.5, 0.08, 0.38), rot=(0.04, 0.03, 0.0), mat=3)
    add_box(bm, (6.2, 1.1, h + 0.3), (8.2, 0.22, 3.0), rot=(0.08, -0.18, 0.06), mat=2)
    # Overhead warning amber lamps
    for lx in (-7.5, -2.5, 5.5):
        add_box(bm, (lx, 1.45, h + 2.7), (1.0, 0.45, 0.25), mat=4)
    finish('gantry_sign', bm, [MATS['rust'], MATS['steel'], MATS['paint'], MATS['hazard'], MATS['amber']], uv_scale=0.32)

make_gantry()

# 4. Giant Tilted Industrial Crane (crane_wreck) - huge silhouette for Refinery & Rail Yard
def make_crane():
    bm = bmesh.new()
    # Heavy wheeled gantry base
    for sx in (-1, 1):
        add_box(bm, (sx * 5.0, 0, 1.2), (2.2, 10.0, 2.4), mat=1)
        add_box(bm, (sx * 4.4, 0, 7.5), (1.2, 1.2, 12.0), rot=(0, sx * 0.16, 0), mat=0)
    add_box(bm, (0, 0, 13.0), (8.2, 7.5, 3.2), mat=2)  # Machinery cab
    # Long angled jib boom (36m long, slightly battle-tilted!)
    boom_len = 36.0
    add_box(bm, (0, 12.0, 24.5), (2.2, boom_len, 2.0), rot=(0.56, 0.05, 0.0), mat=0)
    add_box(bm, (0, -7.5, 14.5), (4.6, 5.5, 3.6), mat=3)  # Counterweight hazard block
    # Top mast & warning beacon
    add_box(bm, (0, 0, 20.5), (1.1, 1.1, 12.0), mat=0)
    add_box(bm, (0, 27.0, 34.5), (0.9, 0.9, 0.9), mat=4)
    finish('crane_wreck', bm, [MATS['rust'], MATS['steel'], MATS['paint'], MATS['hazard'], MATS['beacon']], uv_scale=0.25)

make_crane()

# 5. Anti-Mech Steel Hedgehog Barricade (barricade_hedge) - street foreground detail
def make_barricade():
    bm = bmesh.new()
    for rot in ((0.78, 0.45, 0.0), (-0.78, 0.45, 2.09), (0.0, -0.78, 4.18)):
        add_box(bm, (0, 0, 1.45), (0.34, 0.34, 4.2), rot=rot, mat=0)
    add_box(bm, (0, 0, 1.45), (0.75, 0.75, 0.75), mat=1)
    finish('barricade_hedge', bm, [MATS['rust'], MATS['hazard']], uv_scale=0.6)

make_barricade()

bpy.ops.export_scene.gltf(filepath=OUT, export_format='GLB', export_materials='EXPORT', export_texcoords=True, export_normals=True)
print('Exported', OUT, os.path.getsize(OUT) // 1024, 'KB')
