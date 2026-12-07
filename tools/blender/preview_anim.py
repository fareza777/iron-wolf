import bpy, sys, math, os
from mathutils import Vector
argv=sys.argv[sys.argv.index('--')+1:]
src, outdir, frames_per = argv[0], argv[1], int(argv[2]) if len(argv)>2 else 6
os.makedirs(outdir, exist_ok=True)
bpy.ops.wm.read_homefile(use_empty=True)
bpy.ops.import_scene.gltf(filepath=src)
sc=bpy.context.scene
meshes=[o for o in sc.objects if o.type=='MESH' and (not any(o.type=='ARMATURE' for o in sc.objects) or any(m.type=='ARMATURE' for m in o.modifiers))]; arms=[o for o in sc.objects if o.type=='ARMATURE']
# world HDRI
w=bpy.data.worlds.new('W'); sc.world=w; w.use_nodes=True
nt=w.node_tree; env=nt.nodes.new('ShaderNodeTexEnvironment')
env.image=bpy.data.images.load(r'C:/Crazy Games 2a/public/env/sky_1k.hdr')
nt.links.new(env.outputs[0], nt.nodes['Background'].inputs[0]); nt.nodes['Background'].inputs[1].default_value=1.0
sun=bpy.data.objects.new('Sun', bpy.data.lights.new('Sun','SUN')); sun.data.energy=4; sun.rotation_euler=(math.radians(55),0,math.radians(35)); sc.collection.objects.link(sun)
# ground
bpy.ops.mesh.primitive_plane_add(size=50); g=bpy.context.active_object
m=bpy.data.materials.new('G'); m.use_nodes=True; m.node_tree.nodes['Principled BSDF'].inputs['Base Color'].default_value=(0.25,0.22,0.19,1); g.data.materials.append(m)
# bbox
def bbox():
    mn=Vector((1e9,)*3); mx=Vector((-1e9,)*3)
    dg=bpy.context.evaluated_depsgraph_get()
    for o in meshes:
        e=o.evaluated_get(dg)
        for c in e.bound_box:
            p=o.matrix_world@Vector(c); mn=Vector(map(min,mn,p)); mx=Vector(map(max,mx,p))
    return mn,mx
mn,mx=bbox(); size=max(mx-mn); ctr=(mn+mx)/2
cam=bpy.data.objects.new('Cam', bpy.data.cameras.new('Cam')); sc.collection.objects.link(cam); sc.camera=cam
cam.data.lens=50
d=size*1.9
cam.location=ctr+Vector((d*0.75,-d*0.9,size*0.15)); 
cam.rotation_euler=(ctr-cam.location).to_track_quat('-Z','Y').to_euler()
sc.render.engine='BLENDER_EEVEE' if 'BLENDER_EEVEE' in [e.identifier for e in bpy.types.RenderSettings.bl_rna.properties['engine'].enum_items] else 'BLENDER_EEVEE_NEXT'
sc.render.resolution_x=512; sc.render.resolution_y=512; sc.render.film_transparent=False
sc.view_settings.view_transform='AgX'
acts=list(bpy.data.actions)
print('ACTIONS',[a.name[:50] for a in acts], 'SIZE', tuple(round(x,3) for x in (mx-mn)))
if not arms or not acts:
    sc.render.filepath=os.path.join(outdir,'still.png'); bpy.ops.render.render(write_still=True)
else:
    arm=arms[0]
    if not arm.animation_data: arm.animation_data_create()
    for ai,a in enumerate(acts):
        arm.animation_data.action=a
        if hasattr(arm.animation_data,'action_slot') and a.slots: arm.animation_data.action_slot=a.slots[0]
        f0,f1=a.frame_range
        for i in range(frames_per):
            f=f0+(f1-f0)*i/max(1,frames_per-1); sc.frame_set(int(round(f)))
            hb=arm.pose.bones[0]; hp=arm.matrix_world@hb.head
            off=Vector((hp.x-ctr.x,hp.y-ctr.y,0)); cam.location=ctr+off+Vector((d*0.75,-d*0.9,size*0.15))
            sc.render.filepath=os.path.join(outdir,f'a{ai}_{i}.png'); bpy.ops.render.render(write_still=True)
