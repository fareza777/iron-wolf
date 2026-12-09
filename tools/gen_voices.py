"""Generate compact military cockpit radio voice lines for IRON WOLF via ElevenLabs + ffmpeg bandpass."""
import os, json, subprocess, urllib.request, urllib.error, tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "public" / "audio" / "voice"
OUT.mkdir(parents=True, exist_ok=True)

# Load ELEVENLABS_API_KEY from .env.local without printing it
api_key = os.environ.get("ELEVENLABS_API_KEY", "")
env_file = ROOT / ".env.local"
if not api_key and env_file.exists():
    for line in env_file.read_text(encoding="utf-8").splitlines():
        if line.startswith("ELEVENLABS_API_KEY="):
            api_key = line.split("=", 1)[1].strip().strip('"').strip("'")
            break

if not api_key:
    print("NO_API_KEY")
    raise SystemExit(1)

# Pick reliable premade voices from the account
req = urllib.request.Request(
    "https://api.elevenlabs.io/v1/voices",
    headers={"xi-api-key": api_key, "Accept": "application/json"},
)
with urllib.request.urlopen(req, timeout=20) as r:
    voices = json.loads(r.read().decode("utf-8")).get("voices", [])

def pick_voice(preferred_names, gender_hint, exclude=()):
    for pref in preferred_names:
        for v in voices:
            if v["voice_id"] in exclude: continue
            if pref.lower() in v.get("name", "").lower():
                return v["voice_id"], v["name"]
    for v in voices:
        if v["voice_id"] in exclude: continue
        lbl = json.dumps(v.get("labels", {})).lower()
        if gender_hint in lbl:
            return v["voice_id"], v["name"]
    return voices[0]["voice_id"], voices[0]["name"]

v_hask, n_hask = pick_voice(["Adam", "Bill", "George", "Brian"], "male")
v_mara, n_mara = pick_voice(["Rachel", "Sarah", "Jessica", "Alice", "Charlotte"], "female", exclude=(v_hask,))
v_varn, n_varn = pick_voice(["Callum", "Clyde", "Charlie", "Harry"], "male", exclude=(v_hask, v_mara))
v_korr, n_korr = pick_voice(["Daniel", "George", "Bill", "Brian", "Eric", "Roger", "Chris"], "male", exclude=(v_hask, v_mara, v_varn))

print(f"Selected voices -> HASK: {n_hask}, MARA: {n_mara}, VARN: {n_varn}, KORR: {n_korr}")

LINES = [
    ("v_intro", v_hask, "Seventh Lance is gone, Mara. Kessel Refinery falls tonight unless you hold it. Hot-drop live!"),
    ("v_s1_wreck", v_hask, "Wolf-Four is down by the overpass. Shoot those red fuel racks for chain blasts — clear the checkpoint!"),
    ("v_s1_tank", v_hask, "Razorback Hover Tank rolling in. Lock missiles on right click, or switch to Rail-Rifle on two!"),
    ("v_s2_start", v_hask, "Dominion jammers are up in the East Rail Yard. Push east and wreck all three Relay Beacons!"),
    ("v_s2_varn", v_varn, "One rusted relic from Seventh Lance? Amusing. Send the Ironclad to the refinery gate."),
    ("v_s3_ambush", v_hask, "Ambush! Jackal Scout Mechs flanking from the refinery! Hold the yard!"),
    ("v_s3_valve", v_hask, "Hold the coolant valve for fifteen seconds to vent their pressure grid — keep moving!"),
    ("v_s3_ironclad", v_hask, "Heavy seismic contact! An Ironclad Siege Mech is guarding the north gate! Aim for the head to stagger it!"),
    ("v_s4_aa", v_hask, "Long Night is taking heavy flak! We have to pull out of orbit — you are on your own, Wolf-One!"),
    ("v_s4_mara", v_mara, "Copy, Command. Get clear. I will finish this."),
    ("v_boss_intro", v_varn, "Kessel belongs to me, little wolf."),
    ("v_boss_p2", v_varn, "Enough games! Burn in the ash!"),
    ("v_win_hask", v_hask, "Kessel is ours! Mara... the Dominion has a hundred more of those."),
    ("v_win_mara", v_mara, "Then send me a hundred more targets."),
    # Chapter 2: Iron Tide (Sectors 6-10)
    ("v_s6_start", v_hask, "Warlord is scrap, but General Korr just seized the West Aquifer Basin! Wreck all three pressure pumps before they poison Kessel's water!"),
    ("v_s7_viaduct", v_korr, "Varn was reckless. Let us see how your relic handles my hunter pack in the Shattered Viaduct."),
    ("v_s8_depot", v_hask, "Push into the Ashen Fuel Depot, Mara! Detonate all four fuel silos — starve their drop fleet!"),
    ("v_s9_reactor", v_hask, "Long Night is back on approach, but Korr's anti-air grid has the sky locked! Destroy those three shield nodes!"),
    ("v_s9_mara", v_mara, "Shield grid is down. Drop the resupply — I am heading for the Citadel."),
    ("v_s10_korr", v_korr, "You burned my relays, my pumps, and my fuel. Now face Siegebreaker at the Dominion Citadel!"),
    ("v_s10_p2", v_korr, "Full reactor output! Tear Wolf-One apart!"),
    ("v_s10_win", v_hask, "Siegebreaker is down! All ten sectors of Kessel are free! Outstanding work, Captain Mara!"),
    # Extra Mara <-> Hask story banter lines across Chapters 1-5
    ("v_mara_s1", v_mara, "I see Wolf-Four. Rest easy, Davin. I have the highway."),
    ("v_mara_s3", v_mara, "Watch the shield drones, Hask — taking them out first."),
    ("v_mara_s6", v_mara, "Flooded canyon ahead. I will drop Korr's pumps myself."),
    ("v_mara_s8", v_mara, "Four fuel silos, one match. Stand back, Command."),
    ("v_hask_s10", v_hask, "Dominion Citadel ahead, Mara. Use Aegis Shield on F when Siegebreaker fires its thermal beam!"),
]

FORCE_REGEN = {"v_s7_viaduct", "v_s10_korr", "v_s10_p2"}
for key, vid, text in LINES:
    out_path = OUT / f"{key}.mp3"
    if key not in FORCE_REGEN and out_path.exists() and out_path.stat().st_size > 2000:
        print(f"skip {key} (exists)")
        continue
    payload = json.dumps({
        "text": text,
        "model_id": "eleven_turbo_v2_5",
        "voice_settings": {"stability": 0.52, "similarity_boost": 0.78, "style": 0.25},
    }).encode("utf-8")
    req = urllib.request.Request(
        f"https://api.elevenlabs.io/v1/text-to-speech/{vid}?output_format=mp3_44100_128",
        data=payload,
        headers={"xi-api-key": api_key, "Content-Type": "application/json", "Accept": "audio/mpeg"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            raw = r.read()
    except urllib.error.HTTPError as e:
        print(f"HTTP error on {key}: {e.code}")
        break

    with tempfile.NamedTemporaryFile(suffix=".mp3", delete=False) as tf:
        tf.write(raw)
        tmp_in = tf.name
    try:
        # Apply crisp military cockpit radio bandpass filter + mono 48kbps compact encoding
        subprocess.run([
            "ffmpeg", "-y", "-hide_banner", "-loglevel", "error",
            "-i", tmp_in,
            "-af", "highpass=f=360,lowpass=f=3400,acompressor=threshold=-16dB:ratio=3.5:attack=5:release=60,volume=1.18",
            "-ac", "1", "-b:a", "48k", str(out_path),
        ], check=True)
        print(f"ok {key}: {out_path.stat().st_size // 1024} KB")
    finally:
        try:
            os.unlink(tmp_in)
        except OSError:
            pass
