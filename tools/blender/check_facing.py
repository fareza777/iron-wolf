import bpy, sys, math
from mathutils import Vector

bpy.ops.wm.read_homefile(use_empty=True)
sc = bpy.context.scene
sc.render.engine = 'BLENDER_EEVEE' if 'BLENDER_EEVEE' in [e.identifier for e in bpy.types.RenderSettings.bl_rna.properties['engine'].enum_items] else 'BLENDER_EEVEE_NEXT'
sc.render.resolution_x = 512; sc.render.resolution_y = 512
w = bpy.data.worlds.new('W'); sc.world = w; w.use_nodes = True; w.node_tree.nodes['Background'].inputs[0].default_value = (0.3, 0.3, 0.35, 1)
sun = bpy.data.objects.new('S', bpy.data.lights.new('S', 'SUN')); sun.data.energy = 3; sun.rotation_euler = (0.6, 0.2, 0.4); sc.collection.objects.link(sun)

def add_bar(name, loc, scale, col):
    bpy.ops.mesh.primitive_cube_add(size=1, location=loc); o = bpy.context.active_object; o.scale = scale; o.name = name
    m = bpy.data.materials.new(name); m.use_nodes = True; m.node_tree.nodes['Principled BSDF'].inputs['Base Color'].default_value = (*col, 1); o.data.materials.append(m)

# glTF +X = Blender +X, glTF +Z = Blender -Y, glTF +Y = Blender +Z
for name in ['hover_tank', 'drone']:
    for o in list(sc.objects):
        if o.type == 'MESH' or o.type == 'EMPTY' or o.type == 'ARMATURE': bpy.data.objects.remove(o, do_unlink=True)
    bpy.ops.import_scene.gltf(filepath=f'C:/Crazy Games 2a/tools/raw/{name}_plain.glb')
    # RED bar along glTF +X (Blender +X), GREEN bar along glTF +Z (Blender -Y)
    add_bar('glTF_+X', (0.6, 0, 0), (1.0, 0.04, 0.04), (1, 0, 0))
    add_bar('glTF_+Z', (0, -0.6, 0), (0.04, 1.0, 0.04), (0, 1, 0))
    cam = bpy.data.objects.get('Cam') or bpy.data.objects.new('Cam', bpy.data.cameras.new('Cam'))
    if cam.name not in sc.collection.objects: sc.collection.objects.link(cam)
    sc.camera = cam
    cam.location = Vector((1.5, -1.5, 1.8)); cam.rotation_euler = (Vector((0,0,0)) - cam.location).to_track_quat('-Z', 'Y').to_euler()
    sc.render.filepath = f'C:/Crazy Games 2a/tools/renders/face_{name}.png'
    bpy.ops.render.render(write_still=True)
