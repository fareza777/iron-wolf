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
