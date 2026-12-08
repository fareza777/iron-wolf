# ElevenLabs sound effects -> public/audio (one generation per sound; variants via ffmpeg pitch shift)
import json, os, subprocess, urllib.request
key = [l.split('=',1)[1].strip() for l in open('.env.local') if l.startswith('ELEVENLABS_API_KEY=')][0]
os.makedirs('tools/raw/sfx', exist_ok=True)
SFX = {
 'cannon':  ("Heavy mech autocannon single shot, deep punchy 30mm cannon blast with metallic mechanical clack and short tail, close range, cinematic", 1.0),
 'explosion': ("Massive cinematic explosion, deep sub bass boom, fiery blast with debris and rumbling tail, war movie", 3.0),
 'step':    ("Giant 100 ton robot mech footstep, heavy metal foot slamming into dirt and concrete, deep thud with hydraulic hiss, ground shake", 1.2),
 'missile': ("Rocket missile launch whoosh, sharp ignition burst and fast receding rocket hiss", 1.2),
 'laser':   ("Powerful sci-fi heavy laser beam firing, sustained electric energy hum with crackle, 1 second", 1.2),
 'hit_metal': ("Bullet impact on thick metal armor plate, sharp metallic clang with sparks", 0.6),
 'railgun_charge': ("Sci-fi railgun charging up, rising electric whine building to a peak", 1.6),
 'enemy_shot': ("Sci-fi plasma blaster shot, short zap with low thump", 0.5),
 'engine_loop': ("Low continuous mech reactor engine hum, deep idling turbine drone, seamless loop", 4.0),
 'drone_loop': ("Small military attack drone hovering, buzzing ducted fan rotors, seamless loop", 3.0),
 'jumpjet_loop': ("Jet thruster continuous roar, powerful rocket booster burn, seamless loop", 3.0),
 'servo':   ("Heavy mech hydraulic servo whir and pneumatic hiss, robotic joint movement", 1.0),
 'ui_beep': ("Military cockpit HUD target lock beep, clean digital confirmation tone", 0.5),
}
def gen(name, text, dur):
    out = f'tools/raw/sfx/{name}.mp3'
    if os.path.exists(out): return out
    body = json.dumps({"text": text, "duration_seconds": max(0.5, dur), "prompt_influence": 0.5}).encode()
    req = urllib.request.Request("https://api.elevenlabs.io/v1/sound-generation", data=body, headers={"xi-api-key": key, "Content-Type": "application/json", "Accept": "audio/mpeg"})
    open(out, 'wb').write(urllib.request.urlopen(req, timeout=120).read()); print('gen', name); return out
VARIANTS = {'cannon': 3, 'explosion': 5, 'step': 4, 'hit_metal': 3, 'missile': 3, 'laser': 2}
for name, (text, dur) in SFX.items():
    src = gen(name, text, dur)
    n = VARIANTS.get(name)
    targets = [(f'public/audio/{name}_{i}.mp3', [1.0, 0.92, 1.08, 0.86, 1.14][i]) for i in range(n)] if n else [(f'public/audio/{name}.mp3', 1.0)]
    for path, rate in targets:
        subprocess.run(['ffmpeg', '-loglevel', 'error', '-y', '-i', src, '-af', f'asetrate=44100*{rate},aresample=44100,loudnorm=I=-16:TP=-1.5', '-ac', '1', '-b:a', '112k', path], check=True)
print('done')
