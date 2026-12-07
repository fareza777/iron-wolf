# Builds the "Beyond Chapter Zero" trailer level: night siege, volumetric fog, Tripo mechs.
import unreal, math, random

LOG = []
def log(*a):
    LOG.append(' '.join(str(x) for x in a))

MAP = '/Game/IronWolf/Maps/Trailer'
eas = unreal.get_editor_subsystem(unreal.EditorActorSubsystem)
les = unreal.get_editor_subsystem(unreal.LevelEditorSubsystem)
EAL = unreal.EditorAssetLibrary
MEL = unreal.MaterialEditingLibrary
tools = unreal.AssetToolsHelpers.get_asset_tools()

if EAL.does_asset_exist(MAP):
    les.load_level(MAP)
    for a in eas.get_all_level_actors():
        eas.destroy_actor(a)
else:
    les.new_level(MAP)

def setp(o, names, v):
    for n in names:
        try:
            o.set_editor_property(n, v); return True
        except Exception:
            pass
    log('no prop', names); return False

def V(x, y, z): return unreal.Vector(x * 100, y * 100, z * 100)  # meters -> cm
def R(pitch=0, yaw=0, roll=0): return unreal.Rotator(roll=roll, pitch=pitch, yaw=yaw)

def spawn(cls, loc, rot=None, label=None):
    a = eas.spawn_actor_from_class(cls, loc, rot or R())
    if label: a.set_actor_label(label)
    return a

def asset(n, cls_name):
    for p in EAL.list_assets('/Game/IronWolf/' + n, recursive=True):
        d = EAL.find_asset_data(p)
        if str(d.asset_class_path.asset_name) == cls_name:
            return EAL.load_asset(p)
    return None

def anim(n, clip):
    for p in EAL.list_assets('/Game/IronWolf/' + n, recursive=True):
        if p.split('.')[-1].endswith(clip) and str(EAL.find_asset_data(p).asset_class_path.asset_name) == 'AnimSequence':
            return EAL.load_asset(p)
    return None

def place_mesh(n, loc, yaw, target_size, by_height=True, label=None):
    m = asset(n, 'SkeletalMesh') or asset(n, 'StaticMesh')
    a = eas.spawn_actor_from_object(m, loc, R(yaw=yaw))
    o, ext = a.get_actor_bounds(False)
    size = ext.z * 2 if by_height else max(ext.x, ext.y) * 2
    s = target_size * 100 / max(size, 1)
    a.set_actor_scale3d(unreal.Vector(s, s, s))
    o, ext = a.get_actor_bounds(False)
    a.set_actor_location(unreal.Vector(loc.x, loc.y, loc.z + (loc.z - (o.z - ext.z))), False, False)
    if label: a.set_actor_label(label)
    return a

def play(a, n, clip, rate=1.0, start=0.0):
    an = anim(n, clip)
    if not an: log('missing anim', n, clip); return
    c = a.skeletal_mesh_component
    c.set_animation_mode(unreal.AnimationMode.ANIMATION_SINGLE_NODE)
    c.override_animation_data(an, True, True, start, rate)

# ---------- lighting & atmosphere
moon = spawn(unreal.DirectionalLight, V(0, 0, 50), R(pitch=-5, yaw=-100), 'Moon')
mc = moon.light_component
mc.set_intensity(5.0); mc.set_light_color(unreal.LinearColor(1.0, 0.62, 0.38))
setp(mc, ['atmosphere_sun_light', 'use_as_atmosphere_sun_light'], True)
setp(mc, ['cast_volumetric_shadow'], True)
setp(mc, ['volumetric_scattering_intensity'], 4.0)
spawn(unreal.SkyAtmosphere, V(0, 0, 0), label='Sky')
sky = spawn(unreal.SkyLight, V(0, 0, 10), label='SkyLight')
setp(sky.light_component, ['real_time_capture'], True)
sky.light_component.set_intensity(0.9)
fog = spawn(unreal.ExponentialHeightFog, V(0, 0, 0), label='Fog')
fc = fog.component
fc.set_editor_property('fog_density', 0.032)
fc.set_editor_property('fog_height_falloff', 0.25)
setp(fc, ['fog_inscattering_luminance', 'fog_inscattering_color'], unreal.LinearColor(0.16, 0.19, 0.28))
setp(fc, ['enable_volumetric_fog', 'volumetric_fog', 'b_enable_volumetric_fog'], True)
setp(fc, ['volumetric_fog_scattering_distribution'], 0.75)
setp(fc, ['volumetric_fog_extinction_scale'], 1.6)
ppv = spawn(unreal.PostProcessVolume, V(0, 0, 0), label='Post')
ppv.set_editor_property('unbound', True)
s = ppv.settings
for k, v in [('override_auto_exposure_method', True), ('auto_exposure_method', unreal.AutoExposureMethod.AEM_MANUAL),
             ('override_auto_exposure_bias', True), ('auto_exposure_bias', 10.3),
             ('override_bloom_intensity', True), ('bloom_intensity', 1.2),
             ('override_vignette_intensity', True), ('vignette_intensity', 0.55),
             ('override_film_grain_intensity', True), ('film_grain_intensity', 0.25),
             ('override_scene_fringe_intensity', True), ('scene_fringe_intensity', 0.6),
             ('override_color_saturation', True), ('color_saturation', unreal.Vector4(0.9, 0.9, 0.95, 1)),
             ('override_color_contrast', True), ('color_contrast', unreal.Vector4(1.12, 1.12, 1.12, 1)),
             ('override_motion_blur_amount', True), ('motion_blur_amount', 0.6)]:
    try: s.set_editor_property(k, v)
    except Exception as e: log('pp', k, e)
ppv.set_editor_property('settings', s)

# ---------- ground material from Poly Haven scans
def import_tex(f):
    dest = '/Game/IronWolf/Tex'
    name = f.split('/')[-1].split('.')[0]
    if EAL.does_asset_exist(dest + '/' + name): return EAL.load_asset(dest + '/' + name)
    t = unreal.AssetImportTask(); t.filename = f; t.destination_path = dest; t.automated = True; t.save = True
    tools.import_asset_tasks([t])
    return EAL.load_asset(dest + '/' + name)

base = 'C:/Crazy Games 2a/public/tex/'
td = import_tex(base + 'rocky_terrain_02_diff.jpg'); tn = import_tex(base + 'rocky_terrain_02_nor.jpg')
if tn: tn.set_editor_property('compression_settings', unreal.TextureCompressionSettings.TC_NORMALMAP); tn.set_editor_property('srgb', False)
mpath = '/Game/IronWolf/M_Ground'
mat = EAL.load_asset(mpath) if EAL.does_asset_exist(mpath) else tools.create_asset('M_Ground', '/Game/IronWolf', unreal.Material, unreal.MaterialFactoryNew())
MEL.delete_all_material_expressions(mat)
tc = MEL.create_material_expression(mat, unreal.MaterialExpressionTextureCoordinate, -600, 0)
tc.set_editor_property('u_tiling', 60.0); tc.set_editor_property('v_tiling', 60.0)
sd = MEL.create_material_expression(mat, unreal.MaterialExpressionTextureSample, -300, -100); sd.texture = td
sn = MEL.create_material_expression(mat, unreal.MaterialExpressionTextureSample, -300, 200); sn.texture = tn
sn.set_editor_property('sampler_type', unreal.MaterialSamplerType.SAMPLERTYPE_NORMAL)
mul = MEL.create_material_expression(mat, unreal.MaterialExpressionMultiply, -100, -100)
col = MEL.create_material_expression(mat, unreal.MaterialExpressionConstant3Vector, -300, -300); col.constant = unreal.LinearColor(0.45, 0.4, 0.36)
rough = MEL.create_material_expression(mat, unreal.MaterialExpressionConstant, -100, 100); rough.r = 0.92
MEL.connect_material_expressions(tc, '', sd, 'UVs'); MEL.connect_material_expressions(tc, '', sn, 'UVs')
MEL.connect_material_expressions(sd, 'RGB', mul, 'A'); MEL.connect_material_expressions(col, '', mul, 'B')
MEL.connect_material_property(mul, '', unreal.MaterialProperty.MP_BASE_COLOR)
MEL.connect_material_property(sn, 'RGB', unreal.MaterialProperty.MP_NORMAL)
MEL.connect_material_property(rough, '', unreal.MaterialProperty.MP_ROUGHNESS)
MEL.recompile_material(mat)
ground = eas.spawn_actor_from_object(EAL.load_asset('/Engine/BasicShapes/Plane'), V(0, 0, 0), R())
ground.set_actor_scale3d(unreal.Vector(400, 400, 1)); ground.set_actor_label('Ground')
ground.static_mesh_component.set_material(0, mat)

# ---------- city ruins & wrecks
random.seed(7)
for i in range(46):
    side = -1 if i % 2 else 1
    y = -120 + (i // 2) * 12 + random.uniform(-3, 3)
    x = side * random.uniform(24, 46)
    place_mesh('ruin_building', V(x, y, 0), random.choice([0, 90, 180, 270]) + random.uniform(-8, 8), random.uniform(20, 32), True, f'Ruin{i}')
for i, (x, y, yaw) in enumerate([(-10, 30, 30), (12, 60, -40), (-13, 95, 80), (14, -12, 10), (15, 112, 160)]):
    place_mesh('tank_wreck' if i % 2 else 'mech_wreck', V(x, y, 0), yaw, 10, False, f'Wreck{i}')
for i in range(8):
    place_mesh('container', V(random.choice([-1, 1]) * random.uniform(13, 20), random.uniform(10, 140), 0), random.uniform(0, 360), 12, False, f'Cont{i}')
place_mesh('factory_ruin', V(-60, 170, 0), 20, 60, False, 'Factory')

# fires: warm point lights scattered through the streets
for i in range(14):
    p = spawn(unreal.PointLight, V(random.choice([-1, 1]) * random.uniform(14, 28), random.uniform(-80, 170), random.uniform(1, 4)), label=f'Fire{i}')
    lc = p.light_component
    lc.set_intensity(random.uniform(800, 2200)); lc.set_editor_property('source_radius', 150); lc.set_light_color(unreal.LinearColor(1.0, 0.42, 0.12))
    lc.set_attenuation_radius(2200); setp(lc, ['volumetric_scattering_intensity'], 3.0)
# red enemy searchlights from the far end
for i, x in enumerate([-20, 0, 22]):
    sp = spawn(unreal.SpotLight, V(x, 200, 30), R(pitch=-10, yaw=-90 + (i - 1) * 8), f'Search{i}')
    c = sp.light_component
    c.set_intensity(250000); c.set_light_color(unreal.LinearColor(1.0, 0.15, 0.08))
    c.set_outer_cone_angle(9); c.set_attenuation_radius(40000); setp(c, ['volumetric_scattering_intensity'], 6.0)

# ---------- key/rim lights for hero shots
for i, (pos, rot, col, inten) in enumerate([
        (V(-14, -22, 14), R(pitch=-35, yaw=-60), (1.0, 0.55, 0.25), 600000),   # warm rim behind hero
        (V(18, -34, 6), R(pitch=-12, yaw=-160), (0.55, 0.65, 1.0), 180000),    # cool fill
        (V(-6, -80, 12), R(pitch=-30, yaw=60), (1.0, 0.5, 0.2), 500000),       # squad backlight
        (V(14, 128, 3), R(pitch=25, yaw=110), (1.0, 0.2, 0.1), 400000)]):      # red uplight on Warlord
    sp = spawn(unreal.SpotLight, pos, rot, f'KeyLight{i}')
    c = sp.light_component
    c.set_intensity(inten); c.set_light_color(unreal.LinearColor(*col)); c.set_outer_cone_angle(40); c.set_attenuation_radius(6000)
    setp(c, ['volumetric_scattering_intensity'], 2.0)

# ---------- mechs
hero = place_mesh('player_mech', V(0, -40, 0), 90, 11, True, 'Hero')
play(hero, 'player_mech', 'idle')
for i, (x, y) in enumerate([(-9, -52), (9, -55), (-16, -66), (16, -68)]):
    a = place_mesh('scout_mech', V(x, y, 0), 90, 9.5, True, f'Squad{i}')
    play(a, 'scout_mech', 'walk', 0.9, i * 0.37)
bosses = []
for i, (x, y) in enumerate([(0, 150), (-26, 170), (26, 175)]):
    b = place_mesh('boss_mech', V(x, y, 0), -90, 17 if i == 0 else 14, True, f'Warlord{i}')
    play(b, 'boss_mech', 'walk', 0.8, i * 0.5)
    bosses.append(b)
for i, (x, y) in enumerate([(-14, 130), (15, 135)]):
    place_mesh('hover_tank', V(x, y, 1.6), -90, 10, False, f'Tank{i}')

unreal.EditorLoadingAndSavingUtils.save_current_level()
log('actors', len(eas.get_all_level_actors()))
open('C:/Crazy Games 2a/tools/ue/out.txt', 'w').write('\n'.join(LOG))
