# IRON WOLF submission status (final, 2026-12-14)

Builds (fresh, 2026-12-14, all QA-passed gameplay, 0 console errors unless noted):
- dist/ -> iron-wolf-itch.zip (generic, no portal SDK)
- dist-crazygames/ -> iron-wolf-crazygames.zip (CrazyGames SDK v3 dynamic)
- dist-wavedash/ -> iron-wolf-wavedash.zip (Wavedash injected SDK hooks)
- dist-gamepix/ -> iron-wolf-gamepix.zip (GamePix v3 SDK in head, manual lifecycle)
- dist-playgama/ -> iron-wolf-playgama.zip (Playgama bridge + playgama-bridge-config.json)
- dist-rookiegamers/ -> iron-wolf-rookiegamers.zip (rg SDK, slug: iron-wolf)
- dist-opengame/ -> iron-wolf-opengame.zip (@opengamehq/sdk 0.5.1)

Zip size each ~17.2 MB. index.html at zip root. Verified.

## Portal status — FINAL
| Portal | Status | Link / notes |
|---|---|---|
| itch.io | **LIVE** | https://f7developer.itch.io/iron-wolf-kessel-front — published, boot verified in embed, 5 screenshots + cover + description |
| Wavedash | **LIVE** | verified public, metadata + cover + video complete |
| Playgama | **LIVE** | https://playgama.ai/play/4cvoacjmhjtywa — qualification DONE; media complete (3 screenshots + 44.7s trailer). Remaining: certification playthrough for form step + traffic start needs human in cabinet (ORG_LIMIT) |
| RookieGamers | **LIVE** | https://rookiegamers.com/play/iron-wolf — metadata polished: title "Iron Wolf: Kessel Front", blurb, 8 tags, key art (1280x720 crop), card color #e8930c, score name Salvage |
| CrazyGames | IN REVIEW | Game ID 227544, submitted, awaiting review |
| GamePix | IN REVIEW | my.gamepix.com/games/iron-wolf-kessel-front — status `review`, icon + cover + 17MB build all server-verified |
| Kongregate | BLOCKED on approval | account fajarmreza (password in OpenBot vault); developer application already SUBMITTED (Dec 11), waiting for Kongregate staff approval; game can only be submitted after approval via Developer Portal |
| OpenGame | POLICY-BLOCKED | do not retry |
| Astrocade | SKIP | needs mini/mobile version, not this build |
| Armor Games | SKIP | rejects AI games |

## Accounts used (all passwords in OpenBot vault)
- itch.io: F7Developer — https://itch.io/game/edit/5608052
- GamePix: existing account (recovered) — my.gamepix.com
- Kongregate: fajarmreza — registered Dec 11 2026
- RookieGamers: fajar M Reza (Google sign-in)
- CrazyGames / Wavedash / Playgama: existing org accounts

## Trailer asset
tools/video/out/iron_wolf_beyond_chapter_zero_trailer.mp4 — 44.7s, 1080p, 29MB, h264, non-fragmented faststart. Uploaded to Playgama; reusable for Kongregate application and other portals.
