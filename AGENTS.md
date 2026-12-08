# Crazy Games 2a — 3D vertical slice (Tripo Game Jam 1.5)

## Toolchain / MCP
- **Tripo Studio MCP** (server `tripo`, user scope, OAuth): `https://msapi.tripo3d.ai/mcp`. Skill in `.agents/skills/tripo-studio-mcp`. Re-auth: `devin mcp logout tripo && devin mcp login tripo`. Uses Studio credits; limited concurrent task slots.
- **Blender 5.3** via `game-mcp-gateway` (`blender__*`, socket 127.0.0.1:9876). Addon `blender_mcp` enabled in 5.3 prefs, auto-starts server on launch. Reinstall addon: `mcp-for-blender install-addon` (uvx is at `~/.local/bin/uvx.exe`, not on PATH).
- **Unreal Engine 5.8** via `game-mcp-gateway` (`unreal__*`), McpAutomationBridge plugin, WebSocket 127.0.0.1:8090. Gateway config `~/.mcporter/mcporter.json` points at project `C:\UEMCP-Test` (`UE_PROJECT_PATH`). First launch of a project compiles the plugin (~35 min on this 8-core laptop).
  Launch: `"C:/Program Files/Epic Games/UE_5.8/Engine/Binaries/Win64/UnrealEditor.exe" <project>.uproject`
- Godot 4.7.2 also available via gateway (`godot__*`).

## Game: IRON WOLF (Three.js, web — required by Tripo jam & CrazyGames)
- Dev: `npx vite` (port 5173). Typecheck: `npx tsc --noEmit`. Build: `npm run build` -> `dist/`.
- Assets: raw Tripo GLBs in `tools/raw` (gitignored) -> `node tools/build-assets.mjs [names]` -> `public/models/*.glb` (meshopt + webp, root motion stripped, `_rm` texture swizzled R/G -> G/B). `--ue` writes uncompressed GLBs to `tools/ue/` for Unreal Interchange.
- Tripo task/model IDs: `tools/tripo-tasks.json`.
- QA: `node tools/qa.mjs smoke|boss|full|title [outDir]` (headless Chrome, screenshots + console errors; `QAFLAGS=ao|nosun|noenv`). `python tools/sheet.py dir pattern cols out` makes contact sheets.
- Capture: `node tools/record.mjs out=... stage=N seconds=S [killBossAt=s hurtBossAt=s]` (fixed-step, autopilot, god mode) then `python tools/mixaudio.py <out> <seconds>` re-scores SFX offline.
- URL flags: `?qa` exposes `window.__qa`, `?record` fixed-step capture mode, `?autopilot`, `?ao` enables N8AO (off by default: artifacts).
- Gotchas: ToneMappingEffect must be its own EffectPass before contrast/saturation (negative values -> white blotches). DOF `focusDistance` is in world units. Use `later()` (src/core/schedule.ts) not setTimeout in gameplay.
- Unreal trailer: scripts in `tools/ue/` (import_assets, build_scene, sequence, render) run via `unreal__system_control` execute_python with `exec(open(path).read())`; MCP output is truncated, scripts write `tools/ue/out.txt`. MRQ output -> `tools/ue/render/<shot>/*.jpeg`.

## Handoff (state at end of session 1)
- Repo: https://github.com/fareza777/iron-wolf (branch `main`). Story/script: `docs/STORY.md`. Concept art: `assets/concept/`.
- Secrets: `.env.local` (gitignored) holds `ELEVENLABS_API_KEY` and `FAL_KEY`. Never print or commit them.
- Asset gen scripts: `tools/gen_concepts.py` (fal flux-pro ultra), `tools/gen_sfx.py` (ElevenLabs sound-generation). Tripo IDs for the v2 art: `tools/tripo-tasks-v2.json` (old v1 raws kept as `tools/raw/*_v1.glb`).
- Rig/anim: `src/game/procedural.ts` (MechRig): bind-pose based hinge gait, soles pinned to terrain (`soles`/`groundAdj`), combat-ready arm raise on `kick()`, torso recoil. Concept-art rigs are already A-pose; do NOT re-add T-pose arm drops.
- Render: `src/core/renderer.ts` (DPR up to 1.5, adaptive 0.75..1.5, N8AO default on, `?noao` to disable), `src/core/grade.ts` (separate convolution pass: CAS sharpen + split-tone grade).
- QA scripts: `tools/qa-overhaul.mjs` (FPS + screenshots, `QAFLAGS=...`), `tools/qa-arms.mjs`, `tools/qa-gait2.mjs`, `tools/qa.mjs full`. Last: ~47 fps headless 1280x720, mission completes, 0 console errors.
- Screen timelapse may still be recording via ffmpeg gdigrab to `G:\My Drive\F7 Developer - Content\Devin Promo\progress\`.
- rust-blender-mcp v0.5.0 installed (`devin mcp add -s user rust-blender -- rust-blender-mcp`, extension installed into Blender). Needs a fresh session to load; enable the MCP extension in Blender (N panel > MCP).

### Session 2: props/environment via rust-blender MCP (done)
- Blender work file: `tools/raw/props_work.blend` (gitignored, with the raw Tripo props, AO bake ground plane, debris kit).
- Cycles AO bakes (with a ground plane, GPU = Intel oneAPI, ~60 s each) in `tools/raw/bake/<src>_ao.png`; `build-assets.mjs` multiplies them into base colour (`ao:` strength per asset).
- Big structures (ruin_building/factory/highway) export 2048 base colour (other maps 1024), lighter simplify. `ruin_building_far` = low LOD for the skyline ring.
- `debris` = Blender kit: fractured concrete chunks with rebar (bmesh, Poly Haven concrete_layers_02 / rust_coarse_01) + Poly Haven namaqualand boulders decimated with baked normals. Used by `src/world/scatter.ts` (rubble piles on every large footprint + field rocks), banded per 100 m for culling, no shadows.
- Level props are split into 80 m bands (culling incl. shadow pass) and get a dusty tint near their base (`instBase` attribute, `repairTripoTexture(mat, 'prop', true)`). Placement samples 9 footprint points (lowest wins).
- A world-space detail-texture layer was tried and dropped: barely visible, cost 2-5 ms.
- Bench: `node tools/bench.mjs base [flag...]` (frozen time, fixed cameras, median frame ms; compare variants in one run, single runs are noisy). Props screenshots: `node tools/propshots.mjs <outDir>`. Last: ~21.4 ms vs 20.6 ms before this session (with Blender open).

### Session 2b: Blender city kit + landmarks + sky (done)
- `tools/blender/gen_buildings.py` (run headless: `"C:/Program Files/Blender Foundation/Blender 5.3/blender.exe" -b --python tools/blender/gen_buildings.py -- "C:/Crazy Games 2a/tools/raw" [--nobake]`) builds the city kit in real metres: `bld_block_a` (9-storey panel block), `bld_block_b` (brick shop block), `bld_tower_c` (concrete frame tower), landmarks `lm_spire` (refinery spire), `lm_tank`, `lm_tank_broken`, `lm_piperack`, `lm_overpass`. Blast ellipsoids carve damage (hanging slabs, rebar, rubble mounds, scorch). Poly Haven 1k tiling textures (from the rust-blender-mcp cache) with box UVs; a Cycles EMIT bake (AO x rain streaks x height dirt x scorch) goes into a second `lightmap` UV and is exported as glTF occlusion -> `tools/raw/buildings.glb` -> `node tools/build-assets.mjs buildings`.
- The guarded rust-blender exec blocks `exec`/`open`; long generators run headless from the shell, the MCP is used to open `tools/raw/buildings_work.blend` and `look`.
- Game: `Level` supports multi-part kit models (`KIT`, `LANDMARKS`, `KIT_FOOT` footprints, origin at ground centre, scale 1). Kit materials use `repairTripoTexture(mat, 'city', true)` (grime = aoMap^1.6 multiplied into albedo + base dust). Shadowless skyline ring uses kit blocks in one band. Overpass colliders are added manually (`addOverpass`).
- Tripo `ruin_building` is no longer loaded (files still in public/models).
- Sky shader: procedural storm-cloud deck with sunlit rims, sun corona, horizon fire glow (hash without sin: D3D precision). `SanitizeEffect` pass before DOF/bloom kills NaN pixels (intermittent black frames).
- Bench last: ~24 ms median frame (headless, Blender + screen recording running).

- Session-2 promo: `node tools/record.mjs out=tools/capture/s2_stage0 stage=0 seconds=36` (+ stage1, boss with hurtBossAt/killBossAt), `python tools/mixaudio.py <dir> <s>`, `blender -b --python tools/blender/render_diorama.py -- tools/video/tmp/diorama frames=120`, `DUR=8 python tools/video/devin_timelapse_s2.py`, `python tools/video/make_promo_s2.py` -> `G:/My Drive/F7 Developer - Content/Devin Promo/iron_wolf_devin_clip_city.mp4` (+ `_caption.txt`). Do not run interactive Blender rendering during capture (GPU reset killed a capture).
- Raw desktop recordings (`progress/devin_s2_*.mp4`) capture the whole screen incl. private apps (WhatsApp); never use them in public videos without manual review/cropping.

### Session 2c: movement, mech look, weapons VFX, cockpit (done)
- Gait (`src/game/procedural.ts`): planted-foot stepping with sagittal two-bone IK (hinge knees). Feet stay fixed in the world during stance, swing on an arc to a Raibert-style landing spot (velocity lead), corrective steps when idle/turning, pelvis drops when a foot is out of reach. Segment angles are measured each frame (body lean changes them). `node tools/gaitshots.mjs` logs foot height/slip + side shots.
- Intro feet sinking: cinematic mode never set `grounded` (player.ts) and the old sole-pin accumulated while airborne. Fixed; `node tools/introshots.mjs` logs foot heights during the drop.
- Mechs: Blender cavity AO bake (`tools/blender/bake_ao.py`, rest pose) multiplied into base colour (`ao:` in build-assets); 'mech' shader clamps roughness >= 0.5 and metalness (painted armour, not chrome), weak neutral rim, bind-pose dust on feet/shins. Hero/boss decimation lighter (ratio 0.85 / 0.75). `node tools/mechshots.mjs`.
- Lasers/railguns: `src/vfx/beam.ts` pooled camera-facing HDR ribbons (white core, glow, flowing pulses); sustained beams use a `key`. `fx.laserHit` = molten spot, sparks, smoke, burn decals.
- Lock-on: SVG target designator in index.html/style.css (brackets close in with `progress`, spinning ring, progress arc, LOCK tag, info plate).
- Cockpit: `tools/blender/gen_cockpit.py` -> `cockpit.glb` (AO lightmap); `src/game/cockpit.ts` swaps live canvas MFDs onto `mfd_l/c/r` (needs `keepAttr` in build-assets so prune keeps their UVs; canvas `flipY=false`). Cockpit point lights must stay tiny (inverse-square at 0.3 m). 2D radar/status/weapons hide in cockpit view. `COCKPIT=1 node tools/weaponshots.mjs <dir>`.
- Terrain rock/mud textures upgraded to Poly Haven 2k.

### Session 2d: city detail, objective marker, jets, aim (done)
- City kit: window sills/lintels, AC units, downpipes, roof water tanks + neon billboards, coloured balcony panels, shop neon signs; new variants `bld_block_c` (12-storey plaster point block), `bld_shops` (2-storey shop strip), `lm_hall` (steel portal-frame factory hall, replaces Tripo `factory_ruin`, no longer loaded). Second row of blocks behind the avenue. Small/simple kit lightmaps are 1024 (`occSmall`).
- Objective: `src/vfx/objective.ts` ground hologram + far-only light column; HUD `#obj-marker` diamond with distance, pinned to screen edges with an arrow. The old yellow beam is gone.
- Black-frame bug: `pow(x<0)`/`atan(0,0)` in a shader gave NaN on D3D and the sanitize pass did not catch it; clamp shader inputs. Repro script pattern: hold Space, 8 screenshots, check mean brightness.
- Jump jets: `src/vfx/jet.ts` plume meshes (blue core, shock diamonds, orange tail) on feet + back vents via `MechBody.setJetting`; `Player.jetBlast` = nozzle glow, smoke, sparks, ground dust ring and blue under-light when low. `node tools/jetshots.mjs`.
- Aim: smoothed convergence point, light aim assist (~2.5 deg cone, reticle turns red), faster torso tracking, gun arms yaw/pitch toward the aim (`MechRig.aimYaw`).
- Bench last: ~25 ms median (headless, iGPU).

### Next steps (user requests not done yet)
2. World: landmarks from the script (giant refinery spires, overpass), denser city dressing, more dramatic sky.
3. More cinematic mech walk/run (consider pro animation clips) and keep cockpit mode (V) polished.
4. Recover FPS toward 55-60 (p95 spikes ~38 ms).
5. Re-record gameplay + Devin promo clip + jam trailer only after the user approves (`tools/record.mjs`, `tools/video/make_promo.py`, `tools/video/make_trailer.py`).
