# Session-2 "Devin for Indie Devs" clip: Blender-built city, landmarks and storm sky (1080p H.264/AAC).
import os, subprocess
from PIL import Image, ImageDraw, ImageFont

OUT_DIR = r'G:/My Drive/F7 Developer - Content/Devin Promo'
os.makedirs(OUT_DIR, exist_ok=True)
T = 'tools/video/tmp/s2/promo'; os.makedirs(T, exist_ok=True)
F = 'tools/video/fonts/'
BOSS = 'tools/capture/s2_boss'; S0 = 'tools/capture/s2_stage0'; S1 = 'tools/capture/s2_stage1'; OLD = 'tools/capture/full'
W, H = 1920, 1080

def font(size, weight='SemiBold'):
    f = ImageFont.truetype(F + 'Teko[wght].ttf', size)
    try: f.set_variation_by_name(weight)
    except Exception: pass
    return f
raj = lambda s: ImageFont.truetype(F + 'Rajdhani-Bold.ttf', s)

def overlay(name, lines, pos='top', box=True):
    img = Image.new('RGBA', (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    y = 70 if pos == 'top' else (H - 70 - sum(l[1] + 14 for l in lines)) if pos == 'bottom' else (H - sum(l[1] + 14 for l in lines)) // 2
    for text, size, color, fnt in lines:
        f = fnt(size)
        tw = d.textlength(text, font=f)
        x = (W - tw) / 2
        if box:
            d.rectangle([x - 34, y - 6, x + tw + 34, y + size + 10], fill=(0, 0, 0, 175))
        d.text((x + 3, y + 3), text, font=f, fill=(0, 0, 0, 200))
        d.text((x, y), text, font=f, fill=color)
        y += size + 22
    p = f'{T}/{name}.png'; img.save(p); return p

AMBER = (255, 181, 71, 255); WHITE = (255, 255, 255, 255)
ov_hook = overlay('hook', [('Letting @devinai build my indie game', 104, WHITE, font)], 'top')
ov_devin = overlay('devin', [('1. Prompted @devinai: "make the city way better"', 78, AMBER, font)], 'bottom')
ov_blend = overlay('blend', [('It modeled a whole ruined city in Blender (MCP)', 80, AMBER, font)], 'bottom')
ov_before = overlay('before', [('BEFORE', 120, (255, 90, 70, 255), font)], 'top')
ov_after = overlay('after', [('AFTER', 120, (120, 230, 140, 255), font)], 'top')
ov_live = overlay('live', [('2. Live in-game result!', 96, AMBER, font)], 'top')
ov_outro = overlay('outro', [('IRON WOLF', 230, AMBER, lambda s: font(s, 'Bold')), ('CHAPTER ZERO', 64, WHITE, font),
                             ('Built with @devinai  •  F7 Developer', 70, WHITE, font),
                             ('Three.js  •  Blender  •  Poly Haven  •  Tripo AI', 40, (200, 200, 200, 255), raj)], 'center', box=False)

def run(args):
    r = subprocess.run(['ffmpeg', '-loglevel', 'error', '-y'] + args, capture_output=True, text=True)
    if r.returncode: raise SystemExit(r.stderr)

def clip(name, frames_dir, start, dur, audio, ov=None, zoom=1.0, fade_in=0, fade_out=0, vol=1.0, fps=30, pattern='%05d.jpg', first=0):
    """Cut [start, start+dur) from an image-sequence capture + its re-scored audio, with optional overlay/zoom."""
    vf = [f'scale={int(W * zoom)}:{int(H * zoom)}', f'crop={W}:{H}'] if zoom != 1 else []
    if fade_in: vf.append(f'fade=t=in:st=0:d={fade_in}')
    if fade_out: vf.append(f'fade=t=out:st={dur - fade_out}:d={fade_out}')
    vchain = ','.join(vf) or 'null'
    inputs = ['-framerate', str(fps), '-start_number', str(first + int(start * fps)), '-i', f'{frames_dir}/{pattern}']
    if audio: inputs += ['-ss', str(start), '-t', str(dur), '-i', audio]
    else: inputs += ['-f', 'lavfi', '-t', str(dur), '-i', 'anullsrc=r=48000:cl=mono']
    fc = f'[0:v]{vchain}[v0]'
    if ov:
        inputs += ['-i', ov]; fc += f';[v0][2:v]overlay=0:0[v]'
    else: fc += ';[v0]null[v]'
    fc += f';[1:a]volume={vol},aresample=48000,aformat=channel_layouts=stereo[a]'
    out = f'{T}/{name}.mp4'
    run(inputs + ['-filter_complex', fc, '-map', '[v]', '-map', '[a]', '-t', str(dur), '-r', '30', '-c:v', 'libx264', '-preset', 'medium', '-crf', '17', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '192k', out])
    return out

def still(name, img, dur, ov=None):
    out = f'{T}/{name}.mp4'
    args = ['-loop', '1', '-t', str(dur), '-i', img, '-f', 'lavfi', '-t', str(dur), '-i', 'anullsrc=r=48000:cl=stereo']
    fc = f'[0:v]scale={W}:{H}:force_original_aspect_ratio=increase,crop={W}:{H},zoompan=z=\'1+0.02*on/{dur * 30}\':d={int(dur * 30)}:s={W}x{H}:fps=30[v0]'
    if ov: args += ['-i', ov]; fc += ';[v0][2:v]overlay=0:0[v]'
    else: fc += ';[v0]null[v]'
    run(args + ['-filter_complex', fc, '-map', '[v]', '-map', '1:a', '-t', str(dur), '-c:v', 'libx264', '-preset', 'medium', '-crf', '17', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '192k', out])
    return out

parts = [
    clip('p0_hook', f'{BOSS}/frames', 14.8, 3.0, f'{BOSS}/audio.wav', ov_hook, zoom=1.05),
    clip('p1_devin', 'tools/video/timelapse_s2', 0, 8.0, None, ov_devin),
    clip('p2_blender', 'tools/video/tmp/diorama', 0, 3.6, None, ov_blend, pattern='%04d.jpg', first=1),
    clip('p3_before', f'{OLD}/frames', 30.0, 2.0, f'{OLD}/audio.wav', ov_before),
    clip('p4_after_a', f'{S0}/frames', 12.0, 4.0, f'{S0}/audio.wav', ov_after),
    clip('p4_after_b', f'{S1}/frames', 2.0, 3.5, f'{S1}/audio.wav', ov_live),
    clip('p4_after_c', f'{BOSS}/frames', 3.0, 3.5, f'{BOSS}/audio.wav', ov_live),
    clip('p5_fight', f'{BOSS}/frames', 8.0, 2.5, f'{BOSS}/audio.wav', ov_live),
    clip('p6_outro', f'{BOSS}/frames', 21.0, 4.5, f'{BOSS}/audio.wav', ov_outro, fade_out=1.0, vol=0.6),
]
lst = f'{T}/list.txt'
open(lst, 'w').write(''.join(f"file '{os.path.abspath(p)}'\n" for p in parts))
final = f'{OUT_DIR}/iron_wolf_devin_clip_city.mp4'
run(['-f', 'concat', '-safe', '0', '-i', lst, '-c:v', 'libx264', '-preset', 'slow', '-crf', '18', '-pix_fmt', 'yuv420p', '-r', '30',
     '-c:a', 'aac', '-b:a', '192k', '-af', 'loudnorm=I=-14:TP=-1.5:LRA=11', '-movflags', '+faststart', final])
print('wrote', final)
