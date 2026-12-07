# "Beyond Chapter Zero" jam trailer: labelled current gameplay + labelled UE5 future-concept shots.
import os, subprocess, glob, wave
import numpy as np
from PIL import Image, ImageDraw, ImageFont

OUT = 'tools/video/out'; T = 'tools/video/tmp_tr'
os.makedirs(OUT, exist_ok=True); os.makedirs(T, exist_ok=True)
F = 'tools/video/fonts/'; W, H = 1920, 1080; SR = 48000
BOSS = 'tools/capture/boss'; UE = 'tools/ue/render'

def teko(size, weight='SemiBold'):
    f = ImageFont.truetype(F + 'Teko[wght].ttf', size)
    try: f.set_variation_by_name(weight)
    except Exception: pass
    return f
raj = lambda s: ImageFont.truetype(F + 'Rajdhani-Bold.ttf', s)
AMBER = (255, 181, 71, 255); WHITE = (255, 255, 255, 255); GREY = (200, 200, 200, 255)

def card(name, tag, lines, center=False, bg=False):
    img = Image.new('RGBA', (W, H), (0, 0, 0, 255 if bg else 0)); d = ImageDraw.Draw(img)
    if tag:
        d.rectangle([48, 44, 48 + d.textlength(tag, font=raj(30)) + 36, 92], fill=(0, 0, 0, 170))
        d.rectangle([48, 44, 54, 92], fill=AMBER)
        d.text((68, 50), tag, font=raj(30), fill=WHITE)
    if lines:
        total = sum(s + 18 for _, s, _, _ in lines)
        y = (H - total) // 2 if center else H - 150 - total
        for text, size, color, fnt in lines:
            f = fnt(size); tw = d.textlength(text, font=f)
            x = (W - tw) / 2 if center else 80
            d.text((x + 3, y + 3), text, font=f, fill=(0, 0, 0, 180)); d.text((x, y), text, font=f, fill=color)
            y += size + 18
    p = f'{T}/{name}.png'; img.save(p); return p

def run(a):
    r = subprocess.run(['ffmpeg', '-loglevel', 'error', '-y'] + a, capture_output=True, text=True)
    if r.returncode: raise SystemExit(r.stderr)

def seg(name, pattern, start_num, dur, fps, ov, audio=None, a_start=0, fade=0.4):
    out = f'{T}/{name}.mp4'
    args = ['-framerate', str(fps), '-start_number', str(start_num), '-i', pattern]
    if audio: args += ['-ss', str(a_start), '-t', str(dur), '-i', audio]
    else: args += ['-f', 'lavfi', '-t', str(dur), '-i', 'anullsrc=r=48000:cl=stereo']
    args += ['-i', ov]
    fc = (f'[0:v]scale={W}:{H},fps=30,fade=t=in:st=0:d={fade},fade=t=out:st={dur - fade}:d={fade}[b];[b][2:v]overlay=0:0[v];'
          f'[1:a]aresample={SR},aformat=channel_layouts=stereo,afade=t=in:d=0.2,afade=t=out:st={dur - 0.3}:d=0.3[a]')
    run(args + ['-filter_complex', fc, '-map', '[v]', '-map', '[a]', '-t', str(dur), '-c:v', 'libx264', '-crf', '17', '-preset', 'medium', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '192k', out])
    return out

def black(name, dur, ov):
    out = f'{T}/{name}.mp4'
    run(['-loop', '1', '-t', str(dur), '-i', ov, '-f', 'lavfi', '-t', str(dur), '-i', 'anullsrc=r=48000:cl=stereo',
         '-vf', f'scale={W}:{H},fps=30,fade=t=in:st=0:d=0.5,fade=t=out:st={dur - 0.5}:d=0.5,format=yuv420p', '-map', '0:v', '-map', '1:a', '-t', str(dur),
         '-c:v', 'libx264', '-crf', '17', '-c:a', 'aac', out])
    return out

def ue_audio(path, dur, steps_every=None, booms=()):
    """Cinematic bed for UE shots: low drone + heavy footsteps + distant explosions from the game's SFX."""
    n = int(dur * SR); t = np.arange(n) / SR
    mix = (np.sin(2 * np.pi * 41.2 * t) * 0.18 + np.sin(2 * np.pi * 61.7 * t) * 0.1 + np.sin(2 * np.pi * 82.4 * t + np.sin(t * 0.7)) * 0.06) * np.minimum(1, t / 1.2)
    def load(f):
        raw = subprocess.run(['ffmpeg', '-loglevel', 'error', '-i', f, '-f', 'f32le', '-ac', '1', '-ar', str(SR), '-'], capture_output=True).stdout
        return np.frombuffer(raw, np.float32)
    def put(s, at, v):
        i = int(at * SR); e = min(n, i + len(s))
        if i < n: mix[i:e] += s[:e - i] * v
    if steps_every:
        k = 0; at = 0.4
        while at < dur: put(load(f'public/audio/step_{k % 4}.mp3'), at, 0.9); at += steps_every; k += 1
    for i, at in enumerate(booms): put(load(f'public/audio/explosion_{i % 5}.mp3'), at, 0.7)
    mix = np.tanh(mix * 1.2) * 0.85
    with wave.open(path, 'wb') as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(SR); w.writeframes((mix * 32767).astype(np.int16).tobytes())
    return path

CUR = 'CURRENT GAMEPLAY  ·  playable in browser  ·  Tripo AI assets'
FUT = 'FUTURE CONCEPT  ·  NOT GAMEPLAY  ·  Unreal Engine 5 render of Tripo assets'
parts = [
    black('t00', 3.0, card('c00', None, [('F7 DEVELOPER PRESENTS', 64, GREY, teko), ('made with Tripo AI + Devin', 40, AMBER, raj)], center=True, bg=True)),
    seg('t01', f'{BOSS}/frames/%05d.jpg', int(6.8 * 30), 4.0, 30, card('c01', CUR, [('CHAPTER ZERO', 96, AMBER, teko), ('Kessel Front', 44, WHITE, raj)]), f'{BOSS}/audio.wav', 6.8),
    seg('t02', f'{BOSS}/frames/%05d.jpg', int(13.0 * 30), 3.5, 30, card('c02', CUR, [('Pilot a 100-ton war machine', 64, WHITE, teko)]), f'{BOSS}/audio.wav', 13.0),
    seg('t03', f'{BOSS}/frames/%05d.jpg', int(22.5 * 30), 3.5, 30, card('c03', CUR, [('Missiles. Lasers. Jump jets.', 64, WHITE, teko)]), f'{BOSS}/audio.wav', 22.5),
    seg('t04', f'{BOSS}/frames/%05d.jpg', int(28.4 * 30), 3.5, 30, card('c04', CUR, [('Bring down the WARLORD', 64, WHITE, teko)]), f'{BOSS}/audio.wav', 28.4),
    black('t05', 3.5, card('c05', None, [('BEYOND CHAPTER ZERO', 110, AMBER, teko), ('future concept — not current gameplay', 40, GREY, raj)], center=True, bg=True)),
]
ue_shots = [('S1_Legion', 6.0, 'The Legion marches on Halvard', 1.0, (0.6, 3.5), 0),
            ('S3_Squad', 5.0, 'Rebuild the Pack', 0.7, (), 0),
            ('S2_Hero', 4.8, 'One pilot. One last stand.', None, (1.5, 3.8), 28),
            ('S4_Warlord', 2.9, 'The Warlords are many', 1.3, (1.6,), 50)]
for i, (s, dur, line, steps, booms, skip) in enumerate(ue_shots):
    a = ue_audio(f'{T}/ue_{s}.wav', dur, steps, booms)
    first = sorted(glob.glob(f'{UE}/{s}/*.jpeg'))[0]
    start = int(os.path.basename(first).split('.')[0]) + skip
    parts.append(seg(f't1{i}', f'{UE}/{s}/%05d.jpeg', start, dur, 24, card(f'cu{i}', FUT, [(line, 64, WHITE, teko)]), a, 0, 0.5))
parts.append(black('t20', 5.0, card('c20', None, [('IRON WOLF', 200, AMBER, lambda s: teko(s, 'Bold')), ('CHAPTER ONE: IRON TIDE', 60, WHITE, teko),
                                                  ('Play Chapter Zero now — in your browser', 40, GREY, raj)], center=True, bg=True)))
lst = f'{T}/list.txt'
open(lst, 'w').write(''.join(f"file '{os.path.abspath(p)}'\n" for p in parts))
final = f'{OUT}/iron_wolf_beyond_chapter_zero_trailer.mp4'
run(['-f', 'concat', '-safe', '0', '-i', lst, '-c:v', 'libx264', '-preset', 'slow', '-crf', '18', '-pix_fmt', 'yuv420p', '-r', '30',
     '-c:a', 'aac', '-b:a', '192k', '-af', 'loudnorm=I=-14:TP=-1.5:LRA=11', '-movflags', '+faststart', final])
print('wrote', final)
