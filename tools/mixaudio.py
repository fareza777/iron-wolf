# Offline re-score: places every logged SFX event (time, volume, rate) onto a timeline and writes a WAV.
import json, sys, subprocess, numpy as np, os
run = sys.argv[1]; dur = float(sys.argv[2])
SR = 48000
data = json.load(open(f'{run}/events.json'))
cache = {}
def load(name, idx):
    key = (name, idx)
    if key in cache: return cache[key]
    multi = {'cannon': 3, 'explosion': 5, 'step': 4, 'hit_metal': 3, 'missile': 3, 'laser': 2}
    f = f'public/audio/{name}_{idx}.mp3' if name in multi else f'public/audio/{name}.mp3'
    raw = subprocess.run(['ffmpeg', '-loglevel', 'error', '-i', f, '-f', 'f32le', '-ac', '1', '-ar', str(SR), '-'], capture_output=True).stdout
    cache[key] = np.frombuffer(raw, dtype=np.float32).copy()
    return cache[key]
n = int(dur * SR) + SR
mix = np.zeros(n, np.float32)
for e in data['events']:
    s = load(e['name'], e['idx'])
    if e['rate'] != 1:
        idx = np.arange(0, len(s) - 1, e['rate']); s = np.interp(idx, np.arange(len(s)), s).astype(np.float32)
    start = int(e['t'] * SR)
    if start >= n: continue
    end = min(n, start + len(s))
    mix[start:end] += s[:end - start] * e['vol'] * 0.6
eng = load('engine_loop', 0)
bed = np.tile(eng, n // len(eng) + 1)[:n] * 0.12
mix += bed
peak = np.max(np.abs(mix)) or 1
mix = np.tanh(mix / max(1.0, peak * 0.6)) * 0.9
pcm = (mix * 32767).astype(np.int16)
import wave
with wave.open(f'{run}/audio.wav', 'wb') as w:
    w.setnchannels(1); w.setsampwidth(2); w.setframerate(SR); w.writeframes(pcm.tobytes())
print('events', len(data['events']), 'wav', f'{run}/audio.wav')
