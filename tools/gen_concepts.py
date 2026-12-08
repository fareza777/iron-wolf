import os, json, urllib.request, sys
key = [l.split('=',1)[1].strip() for l in open('.env.local') if l.startswith('FAL_KEY=')][0]
STYLE = "AAA game concept art, production 3D character sheet render, single subject centered, full body fully visible head to feet, plain flat light grey studio background, soft even lighting, ultra detailed hard-surface sci-fi, PBR materials, sharp focus, no text, no watermark"
JOBS = {
 'player_mech': "Heavy bipedal battlemech 'Ironwolf', humanoid proportions, standing in neutral A-pose with arms slightly away from torso, legs straight shoulder width apart, front three-quarter view, boxy rugged armored torso with tinted cockpit canopy and glowing cyan visor slit, right forearm rotary autocannon, left forearm heavy laser cannon, twin shoulder missile pods, thick armored legs with hydraulic pistons and big flat feet, olive drab and gunmetal paint with chipped yellow hazard stripes, unit number 07 decals, battle-worn scratches and dust",
 'boss_mech': "Massive enemy assault battlemech 'Warlord', menacing hulking humanoid war machine, standing in neutral A-pose with arms slightly away from torso, legs apart, front three-quarter view, armored hunched chest, small head with glowing crimson visor, right arm huge rotary gatling cannon, left arm plasma lance cannon, twin shoulder rocket launcher boxes, spiked armor plates, gloss black and dark crimson paint with gold trim, battle scars",
 'scout_mech': "Light enemy scout battlemech 'Jackal', slim agile humanoid war machine, standing in neutral A-pose with arms slightly away from torso, legs apart, front three-quarter view, compact sharp angular armor, single glowing red sensor eye, twin machine gun forearms, small back thruster pack, reverse-angled armored shins, gunmetal black and crimson paint, worn edges",
 'hover_tank': "Enemy anti-gravity hover tank 'Razorback', three-quarter front view, low wide predatory wedge hull, no wheels no tracks, four glowing blue repulsor pads underneath, low turret with long twin railgun barrels, angular sloped armor plates, gunmetal black and crimson stripes, weathered metal",
 'drone': "Enemy attack drone gunship, three-quarter front view, compact armored insectoid body, four ducted fan rotors on short arms, chin-mounted rotary gun turret, single red sensor eye, gunmetal black and crimson paint, weathered metal",
}
ENV = ("Cinematic AAA video game key art, wide establishing shot, ruined desert megacity at golden-hour dusk, a lone olive and yellow battlemech with cyan visor standing on a cracked highway, collapsed skyscrapers and giant refinery spires on the horizon, burning wreckage, long shadows, bruised violet sky with molten orange sun, volumetric dust haze, epic scale, highly detailed, no text")
def gen(name, prompt, aspect):
    out = f'assets/concept/{name}.jpg'
    if os.path.exists(out): print('exists', out); return
    body = json.dumps({"prompt": prompt, "aspect_ratio": aspect, "num_images": 1, "output_format": "jpeg", "safety_tolerance": "5"}).encode()
    req = urllib.request.Request("https://fal.run/fal-ai/flux-pro/v1.1-ultra", data=body, headers={"Authorization": f"Key {key}", "Content-Type": "application/json"})
    r = json.load(urllib.request.urlopen(req, timeout=180))
    urllib.request.urlretrieve(r['images'][0]['url'], out); print('saved', out)
only = sys.argv[1:]
for n, p in JOBS.items():
    if not only or n in only: gen(n, f"{p}. {STYLE}", "1:1")
if not only or 'key_art' in only: gen('key_art', ENV, "16:9")
