const up = await evaluate(`(async () => {
  const paths = ["assets/index-C6yGkjuG.js", "assets/index-D7Oorujt.css", "audio/cannon_0.mp3", "audio/cannon_1.mp3", "audio/cannon_2.mp3", "audio/drone_loop.mp3", "audio/enemy_shot.mp3", "audio/engine_loop.mp3", "audio/explosion_0.mp3", "audio/explosion_1.mp3", "audio/explosion_2.mp3", "audio/explosion_3.mp3", "audio/explosion_4.mp3", "audio/hit_metal_0.mp3", "audio/hit_metal_1.mp3", "audio/hit_metal_2.mp3", "audio/jumpjet_loop.mp3", "audio/laser_0.mp3", "audio/laser_1.mp3", "audio/missile_0.mp3", "audio/missile_1.mp3", "audio/missile_2.mp3", "audio/railgun_charge.mp3", "audio/servo.mp3", "audio/step_0.mp3", "audio/step_1.mp3", "audio/step_2.mp3", "audio/step_3.mp3", "audio/ui_beep.mp3", "audio/voice/v_boss_intro.mp3", "audio/voice/v_boss_p2.mp3", "audio/voice/v_hask_s10.mp3", "audio/voice/v_intro.mp3", "audio/voice/v_mara_s1.mp3", "audio/voice/v_mara_s3.mp3", "audio/voice/v_mara_s6.mp3", "audio/voice/v_mara_s8.mp3", "audio/voice/v_s10_korr.mp3", "audio/voice/v_s10_p2.mp3", "audio/voice/v_s10_win.mp3", "audio/voice/v_s1_tank.mp3", "audio/voice/v_s1_wreck.mp3", "audio/voice/v_s2_start.mp3", "audio/voice/v_s2_varn.mp3", "audio/voice/v_s3_ambush.mp3", "audio/voice/v_s3_ironclad.mp3", "audio/voice/v_s3_valve.mp3", "audio/voice/v_s4_aa.mp3", "audio/voice/v_s4_mara.mp3", "audio/voice/v_s6_start.mp3", "audio/voice/v_s7_viaduct.mp3", "audio/voice/v_s8_depot.mp3", "audio/voice/v_s9_mara.mp3", "audio/voice/v_s9_reactor.mp3", "audio/voice/v_win_hask.mp3", "audio/voice/v_win_mara.mp3", "env/sky_256.hdr", "env/sky_2k.webp", "favicon.ico", "favicon.png", "fonts/Rajdhani-Bold.woff2", "fonts/Rajdhani-Medium.woff2", "fonts/Teko.woff2", "icons/apple-touch-icon.png", "icons/icon-192.png", "icons/icon-512.png", "index.html", "manifest.webmanifest", "models/biome_kit.glb", "models/boss_mech.glb", "models/buildings.glb", "models/cockpit.glb", "models/combat_props.glb", "models/container.glb", "models/debris.glb", "models/drone.glb", "models/dropship_longnight.glb", "models/enemy_addons.glb", "models/gunship_vtol.glb", "models/highway_ruin.glb", "models/hover_tank.glb", "models/jersey_barrier.glb", "models/massive_kit.glb", "models/mech_wreck.glb", "models/player_mech.glb", "models/sandbags.glb", "models/scout_mech.glb", "models/sky_carrier.glb", "models/tank_wreck.glb", "models/world_kit.glb", "models/wrecked_car.glb", "og-cover.jpg", "playgama-bridge-config.json", "tex/aerial_asphalt_01_arm.webp", "tex/aerial_asphalt_01_diff.webp", "tex/aerial_asphalt_01_nor.webp", "tex/brown_mud_dry_arm.webp", "tex/brown_mud_dry_diff.webp", "tex/brown_mud_dry_nor.webp", "tex/rocky_terrain_02_arm.webp", "tex/rocky_terrain_02_diff.webp", "tex/rocky_terrain_02_nor.webp"];
  const dt = new DataTransfer();
  let done = 0, fail = [];
  for (const p of paths) {
    try {
      const r = await fetch('http://127.0.0.1:8850/' + p);
      if (!r.ok) { fail.push(p + ':' + r.status); continue; }
      const buf = await r.arrayBuffer();
      const f = new File([buf], p.split('/').pop());
      Object.defineProperty(f, 'webkitRelativePath', { value: p });
      dt.items.add(f);
      done++;
    } catch (e) { fail.push(p + ':' + e.message); }
  }
  const input = document.querySelectorAll('input[type=file]')[0];
  input.files = dt.files;
  input.dispatchEvent(new Event('change', { bubbles: true }));
  return { done, fail: fail.slice(0, 5), total: dt.files.length };
})()`);
log(JSON.stringify(up));
return up;