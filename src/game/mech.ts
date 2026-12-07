import * as THREE from 'three';
import type { GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';
import { repairTripoTexture } from '../world/level';

const Y = new THREE.Vector3(0, 1, 0);
const q1 = new THREE.Quaternion(), q2 = new THREE.Quaternion(), q3 = new THREE.Quaternion();
const v1 = new THREE.Vector3();

/** Skinned, animated mech body shared by the player, scouts and the boss. */
export class MechBody {
  readonly root = new THREE.Group();
  readonly model: THREE.Object3D;
  readonly mixer: THREE.AnimationMixer;
  readonly actions = new Map<string, THREE.AnimationAction>();
  readonly height: number;
  torsoYaw = 0;
  private bones = new Map<string, THREE.Bone>();
  private mats: THREE.MeshStandardMaterial[] = [];
  private flashT = 0;
  private feet: { bone: THREE.Bone; up: boolean }[] = [];
  private footMin = Infinity;
  onFootstep?: (pos: THREE.Vector3) => void;
  private loco = { idle: 1, walk: 0, run: 0 };
  private oneShot: string | null = null;
  private waist?: THREE.Bone;
  private waistRest = new THREE.Quaternion();

  constructor(gltf: GLTF, height: number, opts: { tint?: number; emissive?: number } = {}) {
    this.model = cloneSkinned(gltf.scene);
    const box = new THREE.Box3().setFromObject(this.model);
    const size = box.getSize(new THREE.Vector3());
    const s = height / size.y;
    this.model.scale.setScalar(s);
    this.model.position.y = -box.min.y * s;
    this.height = height;
    this.root.add(this.model);
    this.model.traverse((o) => {
      const b = o as THREE.Bone;
      if (b.isBone) this.bones.set(b.name, b);
      const m = o as THREE.SkinnedMesh;
      if (m.isMesh) {
        m.castShadow = true; m.receiveShadow = true; m.frustumCulled = false;
        const mat = (m.material as THREE.MeshStandardMaterial).clone();
        if (opts.tint !== undefined) mat.color.multiply(new THREE.Color(opts.tint));
        mat.emissive = new THREE.Color(opts.emissive ?? 0x000000);
        mat.envMapIntensity = 0.45;
        mat.color.multiplyScalar(0.72);
        repairTripoTexture(mat, 'mech');
        m.material = mat; this.mats.push(mat);
      }
    });
    this.mixer = new THREE.AnimationMixer(this.model);
    for (const clip of gltf.animations) {
      const a = this.mixer.clipAction(clip);
      if (['idle', 'walk', 'run'].includes(clip.name)) { a.play(); a.setEffectiveWeight(clip.name === 'idle' ? 1 : 0); }
      else { a.setLoop(THREE.LoopOnce, 1); a.clampWhenFinished = true; }
      this.actions.set(clip.name, a);
    }
    this.waist = this.bones.get('Waist') ?? this.bones.get('Spine01');
    if (this.waist) this.waistRest.copy(this.waist.quaternion);
    for (const n of ['L_Foot', 'R_Foot']) { const b = this.bones.get(n); if (b) this.feet.push({ bone: b, up: false }); }
  }

  bone(name: string) { return this.bones.get(name); }

  boneWorld(name: string, out = new THREE.Vector3()) {
    const b = this.bones.get(name);
    return b ? b.getWorldPosition(out) : out.copy(this.root.position).setY(this.root.position.y + this.height * 0.7);
  }

  /** speed in m/s mapped onto idle/walk/run weights; time scales keep feet roughly planted. */
  setLocomotion(speed: number, walkSpeed: number, runSpeed: number, dt: number) {
    if (this.oneShot) return;
    const t = { idle: 0, walk: 0, run: 0 };
    if (speed < 0.5) t.idle = 1;
    else if (speed < walkSpeed) { const k = speed / walkSpeed; t.idle = 1 - k; t.walk = k; }
    else { const k = Math.min(1, (speed - walkSpeed) / (runSpeed - walkSpeed)); t.walk = 1 - k; t.run = k; }
    const blend = 1 - Math.exp(-dt * 6);
    for (const k of ['idle', 'walk', 'run'] as const) {
      this.loco[k] += (t[k] - this.loco[k]) * blend;
      const a = this.actions.get(k);
      if (a) a.setEffectiveWeight(this.loco[k]);
    }
    const walk = this.actions.get('walk'), run = this.actions.get('run');
    if (walk) walk.timeScale = THREE.MathUtils.clamp(speed / walkSpeed, 0.6, 1.3);
    if (run) run.timeScale = THREE.MathUtils.clamp(speed / runSpeed, 0.7, 1.15);
  }

  playOnce(name: string, fade = 0.3) {
    const a = this.actions.get(name);
    if (!a) return 0;
    this.oneShot = name;
    for (const [k, other] of this.actions) if (k !== name) other.fadeOut(fade);
    a.reset().setEffectiveWeight(1).fadeIn(fade).play();
    return a.getClip().duration;
  }

  endOneShot(fade = 0.4) {
    if (!this.oneShot) return;
    this.actions.get(this.oneShot)?.fadeOut(fade);
    for (const k of ['idle', 'walk', 'run']) { const a = this.actions.get(k); if (a) { a.reset().play(); a.fadeIn(fade); } }
    this.oneShot = null;
  }

  flash(amount = 1) { this.flashT = Math.max(this.flashT, amount); }

  update(dt: number) {
    const waist = this.waist;
    if (waist) waist.quaternion.copy(this.waistRest); // mixer overrides this if the waist is animated
    this.mixer.update(dt);
    // torso twist about world up, applied on the waist so legs keep their heading
    if (waist && Math.abs(this.torsoYaw) > 1e-4) {
      this.root.updateMatrixWorld(true);
      waist.parent!.getWorldQuaternion(q1);
      q2.setFromAxisAngle(Y, this.torsoYaw);
      q3.copy(q1).invert().multiply(q2).multiply(q1);
      waist.quaternion.premultiply(q3);
    }
    this.root.updateMatrixWorld(true);
    if (this.flashT > 0) {
      this.flashT = Math.max(0, this.flashT - dt * 5);
      for (const m of this.mats) m.emissiveIntensity = 1, m.emissive.setRGB(this.flashT * 0.35, this.flashT * 0.12, this.flashT * 0.03);
    }
    if (this.onFootstep && !this.oneShot) {
      for (const f of this.feet) {
        const y = f.bone.getWorldPosition(v1).y - this.root.position.y;
        this.footMin = Math.min(this.footMin + dt * 0.02, y);
        const contact = y < this.footMin + this.height * 0.025;
        if (contact && f.up) this.onFootstep(v1.clone());
        if (y > this.footMin + this.height * 0.05) f.up = true; else if (contact) f.up = false;
      }
    }
  }

  setVisible(v: boolean) { this.model.visible = v; }
  darken() { for (const m of this.mats) { m.color.multiplyScalar(0.25); m.roughness = 1; } }
}
