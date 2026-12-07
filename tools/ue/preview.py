import unreal
eas = unreal.get_editor_subsystem(unreal.EditorActorSubsystem)
def V(x, y, z): return unreal.Vector(x * 100, y * 100, z * 100)
SHOTS = {
    'A_legion': (V(2, 40, 2.2), V(0, 150, 9)),
    'B_hero': (V(14, -22, 4), V(0, -40, 8)),
    'C_squad': (V(-4, -10, 3), V(0, -55, 6)),
    'D_warlord': (V(8, 120, 4), V(0, 150, 13)),
}
for a in eas.get_all_level_actors():
    if a.get_actor_label().startswith('PreviewCam'): eas.destroy_actor(a)
cams = []
for name, (pos, tgt) in SHOTS.items():
    cam = eas.spawn_actor_from_class(unreal.CineCameraActor, pos, unreal.MathLibrary.find_look_at_rotation(pos, tgt))
    cam.set_actor_label('PreviewCam_' + name)
    cc = cam.get_cine_camera_component(); cc.current_focal_length = 28.0
    fs = cc.focus_settings; fs.manual_focus_distance = (tgt - pos).length(); cc.focus_settings = fs
    cams.append((name, cam))
state = {'i': 0, 'wait': 0, 'h': None}
def tick(dt):
    if state['wait'] > 0: state['wait'] -= 1; return
    if state['i'] >= len(cams):
        unreal.unregister_slate_post_tick_callback(state['h']); return
    name, cam = cams[state['i']]
    unreal.AutomationLibrary.take_high_res_screenshot(1280, 720, 'C:/Crazy Games 2a/tools/ue/prev_' + name + '.png', camera=cam)
    state['i'] += 1; state['wait'] = 30
state['h'] = unreal.register_slate_post_tick_callback(tick)
