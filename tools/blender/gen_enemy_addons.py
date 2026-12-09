# Hard-Surface Enemy Upgrade Attachments Kit for IRON WOLF (Blender 5.3)
# Mounts onto existing enemies to create distinct tactical archetypes & boss silhouettes:
#   addon_aegis_ring  -> Aegis Support Drone hexagonal cyan shield emitter halo
#   addon_mortar_pod  -> Siege Mortar Tank twin artillery mortar turret pod
#   addon_siege_pods  -> Apex Dreadnought Siegebreaker twin shoulder 6-tube siege pods
#   addon_siege_crest -> Apex Dreadnought Siegebreaker crimson-gold armored command crown
import bpy, bmesh, os, math
from mathutils import Vector, Matrix

OUT = r'C:/Crazy Games 2a/tools/raw/enemy_addons.glb'
PH = os.path.expanduser('~/AppData/Local/rust-blender-mcp/assets/polyhaven')

bpy.ops.wm.read_homefile(use_empty=True)
sc = bpy.context.scene

def pbr(name, ph, metal=0.6, rough=0.48, tint=None):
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

M_DARK   = pbr('ea_dark', 'metal_plate', metal=0.68, rough=0.45, tint=(0.20, 0.21, 0.25))
M_STEEL  = pbr('ea_steel', 'blue_metal_plate', metal=0.65, rough=0.44, tint=(0.45, 0.56, 0.65))
M_CRIM   = pbr('ea_crim', 'metal_plate', metal=0.45, rough=0.52, tint=(0.62, 0.12, 0.10))
M_HAZ    = plain('ea_haz', (0.82, 0.56, 0.14), 0.52, 0.30)
M_G_CYAN = plain('ea_glow_cyan', (0.04, 0.24, 0.32), 0.2, 0.0, ((0.28, 0.90, 1.0), 8.5))
M_G_AMB  = plain('ea_glow_amb', (0.30, 0.15, 0.02), 0.2, 0.0, ((1.0, 0.58, 0.12), 7.0))
M_G_RED  = plain('ea_glow_red', (0.30, 0.03, 0.02), 0.2, 0.0, ((1.0, 0.18, 0.08), 8.0))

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
        bmesh.ops.bevel(sub, geom=list(sub.edges), offset=min(bev, min(s)*0.22), segments=1, affect='EDGES', clamp_overlap=True)
    merge_bm(bm, sub, mat)

def cyl(bm, c, r1, r2, h, segs=10, rot=(0, 0, 0), mat=0, smooth=True):
    sub = bmesh.new()
    m = Matrix.Translation(c) @ Matrix.Rotation(rot[2], 4, 'Z') @ Matrix.Rotation(rot[1], 4, 'Y') @ Matrix.Rotation(rot[0], 4, 'X')
    bmesh.ops.create_cone(sub, cap_ends=True, cap_tris=False, segments=segs, radius1=r1, radius2=r2, depth=h, matrix=m)
    for f in sub.faces: f.smooth = smooth
    merge_bm(bm, sub, mat)

def finish(name, bm, mats, uv_scale=0.5):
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
    return obj

# 1. addon_aegis_ring (Hexagonal armored cyan shield generator halo for Aegis Drone, radius ~2.6m)
bm = bmesh.new()
mats = [M_STEEL, M_DARK, M_G_CYAN]
for i in range(6):
    a = i * math.pi / 3
    nx, ny = math.cos(a) * 2.55, math.sin(a) * 2.55
    box(bm, (nx, ny, 0.2), (1.65, 0.42, 0.52), rot=(0, 0, a + math.pi / 2), mat=0, bev=0.05)
    box(bm, (math.cos(a) * 2.85, math.sin(a) * 2.85, 0.2), (0.55, 0.18, 0.65), rot=(0, 0, a + math.pi / 2), mat=2, bev=0.02)
    box(bm, (math.cos(a) * 1.45, math.sin(a) * 1.45, 0.05), (1.3, 0.22, 0.24), rot=(0, 0, a), mat=1, bev=0.02)
cyl(bm, (0, 0, -0.55), 0.72, 0.45, 0.85, segs=8, mat=2, smooth=False)
finish('addon_aegis_ring', bm, mats)

# 2. addon_mortar_pod (Heavy twin angled siege mortar turret rack for Mortar Tank)
bm = bmesh.new()
mats = [M_DARK, M_CRIM, M_HAZ, M_G_AMB]
box(bm, (0, 0, 0.55), (3.4, 3.6, 1.1), mat=0, bev=0.08)
box(bm, (0, -0.3, 1.15), (3.6, 2.4, 0.45), mat=1, bev=0.06)
for sx in (-1.05, 1.05):
    # Angled 45-deg heavy mortar cannon barrel
    cyl(bm, (sx, 0.9, 2.35), 0.56, 0.46, 3.6, segs=12, rot=(-0.68, 0, 0), mat=0)
    cyl(bm, (sx, 1.9, 3.5), 0.62, 0.58, 0.55, segs=12, rot=(-0.68, 0, 0), mat=2)
    box(bm, (sx, -1.35, 1.25), (0.85, 1.1, 1.0), mat=2, bev=0.05)
box(bm, (0, 1.8, 0.7), (1.4, 0.25, 0.35), mat=3, bev=0.02)
finish('addon_mortar_pod', bm, mats)

# 3. addon_siege_pods (Colossal twin shoulder missile racks for Apex Dreadnought Siegebreaker, unit-scale ~1m)
bm = bmesh.new()
mats = [M_DARK, M_CRIM, M_HAZ, M_G_RED]
for sx in (-0.34, 0.34):
    # Angled heavy armored launcher housing
    box(bm, (sx, 0.0, 0.22), (0.24, 0.30, 0.26), rot=(0.12, -sx * 0.25, 0), mat=0, bev=0.02)
    box(bm, (sx, -0.02, 0.35), (0.26, 0.28, 0.05), rot=(0.12, -sx * 0.25, 0), mat=1, bev=0.01)
    # 6 missile tube ports on front face
    for rx in (-0.06, 0.0, 0.06):
        for rz in (0.17, 0.26):
            cyl(bm, (sx + rx, 0.16, rz), 0.025, 0.025, 0.08, segs=8, rot=(math.pi / 2, 0, 0), mat=3)
    # Shoulder armor fin
    box(bm, (sx + (0.14 if sx > 0 else -0.14), -0.02, 0.24), (0.04, 0.28, 0.30), rot=(0.1, 0, 0), mat=2, bev=0.008)
# Central dorsal reactor spine fin
box(bm, (0, -0.16, 0.24), (0.10, 0.22, 0.34), rot=(-0.22, 0, 0), mat=1, bev=0.015)
finish('addon_siege_pods', bm, mats, uv_scale=2.0)

# 4. addon_siege_crest (Regal obsidian-gold armored V-crest command crown for Siegebreaker Head)
bm = bmesh.new()
mats = [M_DARK, M_HAZ, M_G_AMB]
box(bm, (0, 0.02, 0.10), (0.18, 0.16, 0.06), mat=0, bev=0.01)
for s in (-1, 1):
    box(bm, (s * 0.11, 0.04, 0.18), (0.04, 0.06, 0.18), rot=(0.2, s * 0.45, 0), mat=1, bev=0.008)
box(bm, (0, 0.10, 0.13), (0.06, 0.04, 0.08), mat=2, bev=0.005)
finish('addon_siege_crest', bm, mats, uv_scale=4.0)

bpy.ops.export_scene.gltf(filepath=OUT, export_format='GLB', export_materials='EXPORT', export_yup=True)
print('Exported', OUT, 'objects:', [o.name for o in sc.objects])
