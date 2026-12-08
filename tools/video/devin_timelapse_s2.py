# Renders the "Devin in action" timelapse segment from real session artifacts (prompt, tool calls, code, QA shots).
import os, glob, math
from PIL import Image, ImageDraw, ImageFont, ImageFilter

W, H, FPS = 1920, 1080, 30
DUR = float(os.environ.get('DUR', 9))
OUT = 'tools/video/timelapse_s2'
os.makedirs(OUT, exist_ok=True)
F = 'tools/video/fonts/'
mono = ImageFont.truetype('C:/Windows/Fonts/consola.ttf', 24)
mono_s = ImageFont.truetype('C:/Windows/Fonts/consola.ttf', 20)
head = ImageFont.truetype(F + 'Rajdhani-Bold.ttf', 34)
label = ImageFont.truetype(F + 'Rajdhani-Bold.ttf', 26)
AMBER = (255, 181, 71); BG = (14, 15, 18); PANEL = (24, 26, 31); DIM = (120, 125, 135); GREEN = (120, 220, 140)

PROMPT = ('"saya lihat bangunan2 awal itu jelek banget kaya gubuk, buat jauh lebih bagus dan detail ... '
          'gunakan Blender untuk props, tekstur, landmark, langit" — @F7Developer')
STEPS = [
    ('mcp  ', 'rust-blender session launch · import 9 Tripo props', 'done'),
    ('blend', 'Cycles AO bake x9 (ground plane) -> prop textures', 'done'),
    ('blend', 'Poly Haven boulders: decimate 98k -> 520 + normal bake', 'done'),
    ('blend', 'bmesh debris kit: fractured concrete + rebar', 'done'),
    ('blend', 'gen_buildings.py  panel block · brick shops · tower', 'done'),
    ('blend', 'blast damage: hanging slabs · rubble · scorch', 'done'),
    ('blend', 'grime lightmap bake -> glTF occlusion', 'done'),
    ('blend', 'refinery spires · tank farm · overpass', 'done'),
    ('code ', 'level.ts  multi-part kit · banded culling', 'done'),
    ('code ', 'atmosphere.ts  storm clouds · sun corona', 'done'),
    ('fix  ', 'NaN pixels -> black frames: sanitize pass', 'fixed'),
    ('test ', 'bench.mjs  draw calls 199 -> 75', 'PASS'),
    ('test ', 'qa.mjs full  -> MISSION COMPLETE · 0 errors', 'PASS'),
    ('git  ', 'push origin main', 'done'),
]
code = []
for f in ['tools/blender/gen_buildings.py', 'src/world/level.ts', 'src/world/atmosphere.ts', 'src/world/scatter.ts']:
    code += [l.rstrip(chr(10))[:78] for l in open(f, encoding='utf8')]
shots = [p for p in ['tools/qa-props/before/ruin_building.jpg', 'tools/qa-props/after4/factory.jpg', 'tools/video/tmp/s2/blender_kit.jpg',
                     'tools/qa-props/kit2/ruin_building.jpg', 'tools/qa-props/kit4_2/tower_c.jpg', 'tools/qa-props/lm1/overpass.jpg',
                     'tools/qa-props/sky3/street_level.jpg', 'tools/qa-full/26-end-screen.jpg'] if os.path.exists(p)]
thumbs = [Image.open(p).convert('RGB') for p in shots]
KW = {'const', 'let', 'if', 'for', 'return', 'new', 'this', 'class', 'import', 'export', 'function', 'private', 'async', 'await', 'else'}

def draw_code(d, x, y, lines, scroll):
    start = int(scroll)
    for i in range(18):
        ln = lines[(start + i) % len(lines)]
        first = ln.strip().split(' ')[0] if ln.strip() else ''
        c = (198, 120, 221) if first in KW else (DIM if ln.strip().startswith('//') else (205, 210, 220))
        d.text((x, y + i * 27), ln[:70], font=mono_s, fill=c)

n = int(DUR * FPS)
for fi in range(n):
    t = fi / n
    img = Image.new('RGB', (W, H), BG)
    d = ImageDraw.Draw(img)
    # top bar
    d.rectangle([0, 0, W, 64], fill=(20, 21, 25))
    d.text((32, 14), 'DEVIN', font=head, fill=AMBER)
    d.text((150, 20), 'session 2 · Iron Wolf · Blender MCP + Poly Haven + Three.js', font=label, fill=DIM)
    speed = '4x' if t > 0.15 else '2x'
    d.rounded_rectangle([W - 190, 14, W - 32, 50], 8, fill=(60, 40, 10))
    d.text((W - 172, 16), f'TIMELAPSE {speed}', font=label, fill=AMBER)
    # prompt panel
    d.rounded_rectangle([32, 88, 900, 250], 12, fill=PANEL)
    d.text((56, 100), 'PROMPT', font=label, fill=AMBER)
    words = PROMPT.split(' ')
    shown = words[:max(1, int(len(words) * min(1, t / 0.12)))]
    line, yy = '', 140
    for w in shown:
        if d.textlength(line + w, font=mono) > 820: d.text((56, yy), line, font=mono, fill=(235, 235, 235)); yy += 32; line = ''
        line += w + ' '
    d.text((56, yy), line, font=mono, fill=(235, 235, 235))
    # steps panel
    d.rounded_rectangle([32, 270, 900, 1048], 12, fill=PANEL)
    d.text((56, 282), 'TOOL CALLS', font=label, fill=AMBER)
    k = int(len(STEPS) * min(1, max(0, (t - 0.1) / 0.85)))
    for i, (tag, txt, st) in enumerate(STEPS[:k]):
        y = 325 + i * 50
        col = {'tripo': (120, 190, 255), 'blend': (255, 150, 60), 'code ': (200, 160, 255), 'test ': GREEN, 'fix  ': (255, 110, 90), 'ue5  ': (230, 230, 230), 'mcp  ': (120, 190, 255), 'git  ': (230, 230, 230)}[tag]
        d.text((56, y), tag.strip().upper(), font=mono, fill=col)
        d.text((150, y), txt[:52], font=mono, fill=(225, 225, 225))
        d.text((830, y), st, font=mono_s, fill=GREEN if st in ('PASS', 'done', 'fixed') else AMBER)
    # code panel
    d.rounded_rectangle([924, 88, W - 32, 640], 12, fill=PANEL)
    d.text((948, 100), 'EDITOR', font=label, fill=AMBER)
    draw_code(d, 948, 140, code, t * len(code) * 0.9)
    # QA screenshots flipping
    d.rounded_rectangle([924, 660, W - 32, 1048], 12, fill=PANEL)
    d.text((948, 672), 'QA ITERATIONS', font=label, fill=AMBER)
    if thumbs:
        idx = min(len(thumbs) - 1, int(t * len(thumbs)))
        th = thumbs[idx].copy(); th.thumbnail((920, 330))
        img.paste(th, (948 + (920 - th.width) // 2, 706 + (330 - th.height) // 2))
        d.text((1700, 672), f'{idx + 1}/{len(thumbs)}', font=label, fill=DIM)
    img.save(f'{OUT}/{fi:05d}.jpg', quality=90)
print('frames', n)
