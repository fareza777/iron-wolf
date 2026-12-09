# Procedural Blender 5.3 Modular Breakable Armor Plating & Exposed Endoskeleton Kit for IRON WOLF.
# Outputs tools/raw/armor_kit.glb (real bevelled hard-surface armor plates + inner mechanical frames).
# Run: "C:/Program Files/Blender Foundation/Blender 5.3/blender.exe" -b --python tools/blender/gen_armor_kit.py
import bpy, bmesh, os, math
from mathutils import Vector, Matrix

OUT = r'C:/Crazy Games 2a/tools/raw/armor_kit.glb'
PH = os.path.expanduser('~/AppData/Local/rust-blender-mcp/assets/polyhaven')

bpy.ops.wm.read_homefile(use_empty=True)
sc = bpy.context.scene

def pbr(name, ph, metal=0.45, rough=0.55, tint=None):
    m = bpy.data.materials.new(name); m.use_nodes = True
    nt = m.node_tree; b = nt.nodes['Principled BSDF']
    base = f'{PH}/{ph}/1k/{ph}_'
    def img(suf, data):
        p = base + suf + '_1k.jpg'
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

def plain(name, color, rough, metal=0.6, emit=None):
    m = bpy.data.materials.new(name); m.use_nodes = True
    b = m.node_tree.nodes['Principled BSDF']
    b.inputs['Base Color'].default_value = (*color, 1)
    b.inputs['Roughness'].default_value = rough
    b.inputs['Metallic'].default_value = metal
    if emit:
        b.inputs['Emission Color'].default_value = (*emit[0], 1)
        b.inputs['Emission Strength'].default_value = emit[1]
    return m

# Shared sleek military armor PBR materials (tinted cleanly per faction at runtime in Three.js)
MAT_ARMOR = plain('arm_plate', (0.85, 0.85, 0.82), 0.56, 0.35)
MAT_TRIM = plain('arm_trim', (0.16, 0.16, 0.17), 0.52, 0.62)
MAT_HAZARD = plain('arm_hazard', (0.82, 0.58, 0.14), 0.58, 0.25)
MAT_FRAME = plain('arm_endo', (0.08, 0.08, 0.09), 0.50, 0.78)
MAT_CORE = plain('arm_core', (0.15, 0.04, 0.02), 0.4, 0.2, ((1.0, 0.38, 0.08), 6.0))

def bevel_box(bm, center, size, rot=(0, 0, 0), mat=0, bev=0.06):
    m = Matrix.Translation(center) @ Matrix.Rotation(rot[2], 4, 'Z') @ Matrix.Rotation(rot[1], 4, 'Y') @ Matrix.Rotation(rot[0], 4, 'X') @ Matrix.Diagonal((size[0], size[1], size[2], 1))
    res = bmesh.ops.create_cube(bm, size=1.0, matrix=m)
    verts = res['verts']
    edges = list({e for v in verts for e in v.link_edges})
    bmesh.ops.bevel(bm, geom=edges, offset=bev, segments=1, affect='EDGES', clamp_overlap=True)
    for f in bm.faces:
        if any(v in verts for v in f.verts) or f.material_index == 0:
            pass
    # Assign material to newly created faces cleanly via pass-through helper
    return bm

def build_part(name, boxes, mats):
    bm = bmesh.new()
    for center, size, rot, mat_idx, bev in boxes:
        sub = bmesh.new()
        m = Matrix.Translation(center) @ Matrix.Rotation(rot[2], 4, 'Z') @ Matrix.Rotation(rot[1], 4, 'Y') @ Matrix.Rotation(rot[0], 4, 'X') @ Matrix.Diagonal((size[0], size[1], size[2], 1))
        bmesh.ops.create_cube(sub, size=1.0, matrix=m)
        if bev > 0:
            bmesh.ops.bevel(sub, geom=list(sub.edges), offset=bev, segments=1, affect='EDGES', clamp_overlap=True)
        for f in sub.faces:
            f.material_index = mat_idx
        # Copy into main bm
        vmap = {}
        for v in sub.verts:
            vmap[v.index] = bm.verts.new(v.co)
        for f in sub.faces:
            nf = bm.faces.new([vmap[v.index] for v in f.verts])
            nf.material_index = f.material_index
        sub.free()
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    uv = bm.loops.layers.uv.verify()
    for f in bm.faces:
        n = f.normal; ax, ay, az = abs(n.x), abs(n.y), abs(n.z)
        for l in f.loops:
            v = l.vert.co
            l[uv].uv = (v.x * 0.9, v.y * 0.9) if (az >= ax and az >= ay) else (v.y * 0.9, v.z * 0.9) if ax >= ay else (v.x * 0.9, v.z * 0.9)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me); bm.free()
    for m in mats:
        me.materials.append(m)
    obj = bpy.data.objects.new(name, me)
    sc.collection.objects.link(obj)
    return obj

# All parts normalized around 1.0 unit scale (scaled cleanly to mech.height in Three.js)
# 1. Heavy Angled Shoulder Pauldron (plate_shoulder)
build_part('plate_shoulder', [
    ((0, 0, 0.14), (1.05, 0.95, 0.28), (0.0, 0.12, 0.0), 0, 0.06),
    ((0.46, 0, -0.18), (0.24, 0.88, 0.72), (0.0, -0.22, 0.0), 0, 0.05),
    ((0.0, 0.44, -0.02), (0.86, 0.16, 0.36), (0.18, 0.0, 0.0), 1, 0.03),
    ((0.52, 0, 0.02), (0.14, 0.72, 0.14), (0.0, -0.22, 0.0), 2, 0.02),  # Hazard stripe rib
    ((0.0, -0.44, -0.02), (0.86, 0.16, 0.34), (-0.18, 0.0, 0.0), 1, 0.03),
], [MAT_ARMOR, MAT_TRIM, MAT_HAZARD])

# 2. Front Reactive Chest Armor Plate (plate_chest)
build_part('plate_chest', [
    ((0, 0, 0), (1.15, 0.34, 0.88), (-0.18, 0.0, 0.0), 0, 0.06),
    ((0, 0.14, 0.26), (0.85, 0.16, 0.28), (-0.28, 0.0, 0.0), 1, 0.03),
    ((-0.44, 0.12, -0.06), (0.24, 0.18, 0.54), (-0.18, 0.0, 0.12), 2, 0.03),
    ((0.44, 0.12, -0.06), (0.24, 0.18, 0.54), (-0.18, 0.0, -0.12), 2, 0.03),
], [MAT_ARMOR, MAT_TRIM, MAT_HAZARD])

# 3. Rear Reactor Armored Shroud (plate_back)
build_part('plate_back', [
    ((0, 0, 0), (1.05, 0.36, 0.92), (0.12, 0.0, 0.0), 0, 0.06),
    ((-0.36, -0.16, 0.14), (0.24, 0.22, 0.56), (0.08, 0.0, 0.0), 1, 0.03),
    ((0.36, -0.16, 0.14), (0.24, 0.22, 0.56), (0.08, 0.0, 0.0), 1, 0.03),
    ((0, -0.18, -0.22), (0.72, 0.14, 0.18), (0.12, 0.0, 0.0), 2, 0.02),
], [MAT_ARMOR, MAT_TRIM, MAT_HAZARD])

# 4. Heavy Knee & Shin Guard (plate_shin)
build_part('plate_shin', [
    ((0, 0.08, 0.26), (0.58, 0.28, 0.42), (-0.25, 0.0, 0.0), 0, 0.05),   # Angled kneecap
    ((0, 0.02, -0.22), (0.52, 0.24, 0.68), (0.06, 0.0, 0.0), 0, 0.04),   # Lower shin plate
    ((0, 0.14, 0.02), (0.44, 0.10, 0.12), (0.0, 0.0, 0.0), 2, 0.02),     # Hazard strip
    ((-0.26, -0.04, -0.12), (0.12, 0.26, 0.56), (0.0, 0.0, 0.15), 1, 0.02),
    ((0.26, -0.04, -0.12), (0.12, 0.26, 0.56), (0.0, 0.0, -0.15), 1, 0.02),
], [MAT_ARMOR, MAT_TRIM, MAT_HAZARD])

# 5. Exposed Mechanical Endoskeleton Socket (endo_core) - revealed with sparks & glowing conduits when armor shears off!
build_part('endo_core', [
    ((0, 0, 0), (0.62, 0.34, 0.54), (0, 0, 0), 0, 0.03),
    ((-0.18, 0.14, 0.0), (0.10, 0.14, 0.48), (0.1, 0.0, 0.0), 1, 0.01),
    ((0.18, 0.14, 0.0), (0.10, 0.14, 0.48), (-0.1, 0.0, 0.0), 1, 0.01),
    ((0, 0.16, 0.02), (0.24, 0.12, 0.22), (0, 0, 0), 2, 0.02),  # Glowing damaged conduit core!
], [MAT_FRAME, MAT_TRIM, MAT_CORE])

bpy.ops.export_scene.gltf(filepath=OUT, export_format='GLB', export_materials='EXPORT', export_texcoords=True, export_normals=True)
print('Exported', OUT, os.path.getsize(OUT) // 1024, 'KB')
