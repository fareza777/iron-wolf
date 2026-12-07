import unreal
EAL = unreal.EditorAssetLibrary
eas = unreal.get_editor_subsystem(unreal.EditorActorSubsystem)
tools = unreal.AssetToolsHelpers.get_asset_tools()
FPS = 24
def V(x, y, z): return unreal.Vector(x * 100, y * 100, z * 100)
def find(label):
    for a in eas.get_all_level_actors():
        if a.get_actor_label() == label: return a
def key_transform(binding, frames, n, scale=1.0):
    tr = binding.add_track(unreal.MovieScene3DTransformTrack)
    sec = tr.add_section(); sec.set_range(0, n)
    ch = sec.get_all_channels()
    for f, loc, rot in frames:
        vals = [loc.x, loc.y, loc.z, rot.roll, rot.pitch, rot.yaw, scale, scale, scale]
        for i in range(min(9, len(ch))): ch[i].add_key(unreal.FrameNumber(f), vals[i])
# shot: name, seconds, camera keyframes [(t, pos, target)], movers [(label, (dx,dy) meters over the shot)], focal
EXPO = {'S1_Legion': 9.5, 'S2_Hero': 11.2, 'S3_Squad': 11.4, 'S4_Warlord': 10.8}
SHOTS = [
    ('S1_Legion', 6, [(0, V(5, 88, 1.4), V(0, 150, 11)), (6, V(2, 98, 2.2), V(0, 142, 12))], [('Warlord0', (0, -10)), ('Warlord1', (0, -9)), ('Warlord2', (0, -9)), ('Tank0', (0, -14)), ('Tank1', (0, -14))], 32),
    ('S2_Hero', 6, [(0, V(16, -30, 2.5), V(0, -40, 8)), (6, V(10, -24, 5), V(0, -40, 9))], [], 28),
    ('S3_Squad', 5, [(0, V(12, -74, 2.2), V(0, -62, 6)), (5, V(11, -62, 2.8), V(-2, -52, 6))], [('Squad0', (0, 12)), ('Squad1', (0, 12)), ('Squad2', (0, 12)), ('Squad3', (0, 12))], 24),
    ('S4_Warlord', 5, [(0, V(3, 127, 2.2), V(0, 150, 15)), (5, V(2, 131, 2.8), V(0, 144, 16))], [('Warlord0', (0, -8))], 35),
]
made = []
for name, secs, cam_keys, movers, focal in SHOTS:
    path = '/Game/IronWolf/Cine/' + name
    if EAL.does_asset_exist(path): EAL.delete_asset(path)
    seq = tools.create_asset(name, '/Game/IronWolf/Cine', unreal.LevelSequence, unreal.LevelSequenceFactoryNew())
    n = secs * FPS
    seq.set_display_rate(unreal.FrameRate(FPS, 1)); seq.set_playback_start(0); seq.set_playback_end(n)
    old = find('Cam_' + name)
    if old: eas.destroy_actor(old)
    cam = eas.spawn_actor_from_class(unreal.CineCameraActor, cam_keys[0][1])
    cam.set_actor_label('Cam_' + name)
    cc = cam.get_cine_camera_component(); cc.current_focal_length = focal; cc.current_aperture = 2.8
    fs = cc.focus_settings; fs.manual_focus_distance = (cam_keys[0][2] - cam_keys[0][1]).length(); cc.focus_settings = fs
    pps = cc.post_process_settings
    pps.override_auto_exposure_bias = True; pps.auto_exposure_bias = EXPO.get(name, 10.0)
    cc.post_process_settings = pps; cc.post_process_blend_weight = 1.0
    cb = seq.add_possessable(cam)
    key_transform(cb, [(int(t * FPS) if t < secs else n, p, unreal.MathLibrary.find_look_at_rotation(p, tg)) for t, p, tg in cam_keys], n)
    cut = seq.add_track(unreal.MovieSceneCameraCutTrack); cs = cut.add_section(); cs.set_range(0, n)
    cs.set_camera_binding_id(seq.get_binding_id(cb))
    for label, (dx, dy) in movers:
        a = find(label)
        if not a: continue
        b = seq.add_possessable(a)
        p0 = a.get_actor_location(); r0 = a.get_actor_rotation()
        key_transform(b, [(0, p0, r0), (n, unreal.Vector(p0.x + dx * 100, p0.y + dy * 100, p0.z), r0)], n, a.get_actor_scale3d().x)
    EAL.save_loaded_asset(seq)
    made.append(path)
unreal.EditorLoadingAndSavingUtils.save_current_level()
open('C:/Crazy Games 2a/tools/ue/out.txt', 'w').write('sequences ' + ', '.join(made))
