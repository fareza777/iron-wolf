# Crazy Games 2a — 3D vertical slice (Tripo Game Jam 1.5)

## Toolchain / MCP
- **Tripo Studio MCP** (server `tripo`, user scope, OAuth): `https://msapi.tripo3d.ai/mcp`. Skill in `.agents/skills/tripo-studio-mcp`. Re-auth: `devin mcp logout tripo && devin mcp login tripo`. Uses Studio credits; limited concurrent task slots.
- **Blender 5.3** via `game-mcp-gateway` (`blender__*`, socket 127.0.0.1:9876). Addon `blender_mcp` enabled in 5.3 prefs, auto-starts server on launch. Reinstall addon: `mcp-for-blender install-addon` (uvx is at `~/.local/bin/uvx.exe`, not on PATH).
- **Unreal Engine 5.8** via `game-mcp-gateway` (`unreal__*`), McpAutomationBridge plugin, WebSocket 127.0.0.1:8090. Gateway config `~/.mcporter/mcporter.json` points at project `C:\UEMCP-Test` (`UE_PROJECT_PATH`). First launch of a project compiles the plugin (~35 min on this 8-core laptop).
  Launch: `"C:/Program Files/Epic Games/UE_5.8/Engine/Binaries/Win64/UnrealEditor.exe" <project>.uproject`
- Godot 4.7.2 also available via gateway (`godot__*`).
