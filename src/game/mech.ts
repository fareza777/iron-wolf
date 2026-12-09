import * as THREE from 'three';
import type { GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';
import { repairTripoTexture, type MechScorchUniforms } from '../world/level';
import { MechRig } from './procedural';
import { JetPlumes } from '../vfx/jet';
import { ModularArmor, type DetachedArmorPool, type ArmorZoneId } from './armor';
import type { Assets } from '../core/assets';
import type { Effects } from '../vfx/effects';
import type { Audio } from '../core/audio';
import { heightAt } from '../world/terrain';

let contactShadowTex: THREE.CanvasTexture | null = null;
function getContactShadowTex() {
  if (contactShadowTex) return contactShadowTex;
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(64, 64, 6, 64, 64, 62);
  g.addColorStop(0, 'rgba(0,0,0,0.68)');
  g.addColorStop(0.55, 'rgba(0,0,0,0.34)');
  g.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = g; ctx.fillRect(0, 0, 128, 128);
  contactShadowTex = new THREE.CanvasTexture(c);
  return contactShadowTex;
}

const _localHit = new THREE.Vector3();

/** Skinned, mechanically animated battlemech body with modular breakable 3D armor, molten scorch shader, and contact shadow. */
export class MechBody {
  readonly root = new THREE.Group();
  readonly tilt = new THREE.Group();
  readonly model: THREE.Object3D;
  readonly mixer: THREE.AnimationMixer;
  readonly actions = new Map<string, THREE.AnimationAction>();
  readonly height: number;
  readonly rig: MechRig;
  armor: ModularArmor | null = null;
  torsoYaw = 0;
  onFootstep?: (pos: THREE.Vector3, leg: number) => void;

  private bones = new Map<string, THREE.Bone>();
  private mats: THREE.MeshStandardMaterial[] = [];
  private scorch: MechScorchUniforms;
  private hitSlot = 0;
  private shadowMesh: THREE.Mesh;
  private flashT = 0;
  private oneShot: string | null = null;
  private vel = new THREE.Vector3();
  private grounded = true;
  private runSpeed = 14;
  private jetMat?: THREE.MeshBasicMaterial;
  private visorMat?: THREE.MeshBasicMaterial;
  private heatMat?: THREE.MeshBasicMaterial;
  private enraged = false;
  private plumes = new JetPlumes(4);
  private jetOn = false;
  private _n = new THREE.Vector3();
  private _d = new THREE.Vector3();

  constructor(
    gltf: GLTF,
    height: number,
    opts: {
      tint?: number; visorColor?: number; friendly?: boolean;
      assets?: Assets; armorPool?: DetachedArmorPool; faction?: 'compact' | 'dominion' | 'ironclad'; maxHp?: number;
    } = {},
  ) {
    this.model = cloneSkinned(gltf.scene);
    const box = new THREE.Box3().setFromObject(this.model);
    const size = box.getSize(new THREE.Vector3());
    const s = height / size.y;
    this.model.scale.setScalar(s);
    this.model.position.y = -box.min.y * s;
    this.height = height;
    this.tilt.add(this.model);
    this.root.add(this.tilt);

    this.scorch = {
      uHits: { value: [new THREE.Vector4(), new THREE.Vector4(), new THREE.Vector4(), new THREE.Vector4()] },
      uWear: { value: 0 },
    };

    this.model.traverse((o) => {
      const b = o as THREE.Bone;
      if (b.isBone) this.bones.set(b.name, b);
      const m = o as THREE.SkinnedMesh;
      if (m.isMesh) {
        m.castShadow = true; m.receiveShadow = true; m.frustumCulled = false;
        const mat = (m.material as THREE.MeshStandardMaterial).clone();
        if (opts.tint !== undefined) mat.color.multiply(new THREE.Color(opts.tint));
        mat.emissive = new THREE.Color(0x000000);
        mat.envMapIntensity = 0.72;
        mat.color.multiply(new THREE.Color(opts.friendly ? 0xd6d6ce : 0xd2cec8));
        if (mat.normalMap) mat.normalScale.set(1.8, 1.8);
        m.geometry.computeBoundingBox();
        const gb = m.geometry.boundingBox!;
        const gh = gb.max.y - gb.min.y;
        repairTripoTexture(mat, 'mech', false, [gb.min.y + gh * 0.02, gb.min.y + gh * 0.24], this.scorch);
        m.material = mat;
        this.mats.push(mat);
      }
    });

    this.mixer = new THREE.AnimationMixer(this.model);
    for (const clip of gltf.animations) {
      const a = this.mixer.clipAction(clip);
      if (!['idle', 'walk', 'run'].includes(clip.name)) {
        a.setLoop(THREE.LoopOnce, 1);
        a.clampWhenFinished = true;
      }
      this.actions.set(clip.name, a);
    }

    // Tripo biped rigs face local +X; rotate -90° around Y so local +X becomes +Z (forward).
    const yaw = -Math.PI / 2;
    const c = Math.cos(yaw), sn = Math.sin(yaw);
    const px = this.model.position.x, pz = this.model.position.z;
    this.model.position.x = px * c + pz * sn;
    this.model.position.z = -px * sn + pz * c;
    this.model.rotation.y = yaw;
    this.root.updateMatrixWorld(true);

    this.rig = new MechRig(this.root, this.tilt, (n) => this.bones.get(n), height);
    this.rig.onStep = (p, leg) => this.onFootstep?.(p, leg);

    this.attachGlows(opts.visorColor ?? (opts.friendly ? 0x6ce8ff : 0xff2a1a), s);
    this.root.add(this.plumes.group);

    // Attach 6-zone modular breakable 3D armor plates + exposed mechanical endoskeleton!
    if (opts.assets && opts.armorPool) {
      this.armor = new ModularArmor(
        opts.assets, opts.armorPool, (n) => this.bones.get(n),
        height, s, opts.faction ?? (opts.friendly ? 'compact' : 'dominion'), opts.maxHp ?? 1000,
      );
    }

    // Ground contact shadow disc (grounds every mech crisply even without real-time N8AO)
    const shMat = new THREE.MeshBasicMaterial({ map: getContactShadowTex(), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 });
    this.shadowMesh = new THREE.Mesh(new THREE.PlaneGeometry(height * 0.95, height * 0.95).rotateX(-Math.PI / 2), shMat);
    this.shadowMesh.renderOrder = 1;
    this.root.add(this.shadowMesh);
  }

  private attachGlows(visorColor: number, modelScale: number) {
    const invS = 1 / modelScale;
    const visorBone = this.bones.get('Head') ?? this.bones.get('Spine02');
    if (visorBone) {
      this.visorMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(visorColor).multiplyScalar(2.4), toneMapped: false });
      const visor = new THREE.Mesh(new THREE.SphereGeometry(0.022 * this.height * invS, 8, 6), this.visorMat);
      visor.scale.set(0.7, 0.45, 1.5);
      visorBone.add(visor);
    }
    const backBone = this.bones.get('Spine02') ?? this.bones.get('Spine01');
    if (backBone) {
      this.jetMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0xff9a3a).multiplyScalar(1.3), toneMapped: false });
      const g = new THREE.SphereGeometry(0.028 * this.height * invS, 8, 6);
      for (const side of [-1, 1]) {
        const vent = new THREE.Mesh(g, this.jetMat);
        vent.position.set(-0.085 * this.height * invS, 0.015 * this.height * invS, side * 0.075 * this.height * invS);
        backBone.add(vent);
      }
      this.heatMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0x221008), toneMapped: false });
      const slit = new THREE.Mesh(new THREE.BoxGeometry(0.03 * this.height * invS, 0.06 * this.height * invS, 0.14 * this.height * invS), this.heatMat);
      slit.position.set(-0.095 * this.height * invS, 0.065 * this.height * invS, 0);
      backBone.add(slit);
    }
  }

  /** Record a real-time impact: stamps glowing molten battle-scorch crater on shader AND damages/detaches modular 3D armor plates! */
  recordImpact(worldAt: THREE.Vector3, dmg: number, hpFrac: number, fx: Effects, audio: Audio): { exposed: boolean; broken?: { id: ArmorZoneId; label: string } } {
    this.scorch.uWear.value = THREE.MathUtils.clamp(1 - hpFrac, 0, 1);
    _localHit.copy(worldAt);
    this.model.worldToLocal(_localHit);
    const slot = this.scorch.uHits.value[this.hitSlot++ % 4];
    slot.set(_localHit.x, _localHit.y, _localHit.z, 1.0);
    if (!this.armor) return { exposed: false };
    const res = this.armor.damageAt(worldAt, dmg, fx, audio);
    this.rig.damagedLeg = this.armor.damagedLeg;
    return res;
  }

  /** Reset all armor plates, battle scorch craters, and limp state (on spawn/revive). */
  restoreArmor() {
    this.armor?.restoreAll();
    this.rig.damagedLeg = null;
    this.scorch.uWear.value = 0;
    for (const h of this.scorch.uHits.value) h.set(0, 0, 0, 0);
  }

  setHeatGlow(heat: number) {
    if (!this.heatMat || this.enraged) return;
    const f = THREE.MathUtils.clamp((heat - 35) / 65, 0, 1);
    if (f <= 0.01) this.heatMat.color.setRGB(0.14, 0.12, 0.1);
    else this.heatMat.color.setRGB(0.4 + f * 3.4, 0.15 + f * 1.1 * (1 - f * 0.55), 0.04 + (f > 0.7 ? (f - 0.7) * 0.5 : 0));
  }

  setEnraged(on: boolean) {
    this.enraged = on;
    if (this.visorMat && on) this.visorMat.color.setHex(0xff1a10).multiplyScalar(4.2);
    if (this.heatMat && on) this.heatMat.color.setHex(0xff2a10).multiplyScalar(3.6);
  }

  setJetting(on: boolean) {
    this.jetOn = on;
    if (!this.jetMat) return;
    if (on) this.jetMat.color.set(0x7fe8ff).multiplyScalar(3.5);
    else this.jetMat.color.set(0xff8a30).multiplyScalar(1.2);
  }

  bone(name: string) { return this.bones.get(name); }

  boneWorld(name: string, out = new THREE.Vector3()) {
    const b = this.bones.get(name);
    return b ? b.getWorldPosition(out) : out.copy(this.root.position).setY(this.root.position.y + this.height * 0.7);
  }

  weaponTip(side: 'R' | 'L', out = new THREE.Vector3()) {
    this.boneWorld(`${side}_Hand`, out);
    const fwd = new THREE.Vector3(Math.sin(this.root.rotation.y + this.torsoYaw), 0, Math.cos(this.root.rotation.y + this.torsoYaw));
    return out.addScaledVector(fwd, this.height * 0.12);
  }

  setLocomotion(_speed: number, _walkSpeed: number, runSpeed: number, _dt: number) {
    this.runSpeed = runSpeed;
  }

  playOnce(name: string, fade = 0.25) {
    const a = this.actions.get(name);
    if (!a) return 0;
    this.oneShot = name;
    this.rig.enabled = false;
    this.mixer.stopAllAction();
    a.reset().setEffectiveWeight(1).fadeIn(fade).play();
    return a.getClip().duration;
  }

  endOneShot(_fade = 0.3) {
    this.mixer.stopAllAction();
    this.oneShot = null;
    this.rig.enabled = true;
    this.rig.reset();
  }

  setMotion(vel: THREE.Vector3, grounded: boolean) { this.vel.copy(vel); this.grounded = grounded; }
  placeFeet() { this.root.updateMatrixWorld(true); this.rig.reset(); }
  flash(amount = 1) { this.flashT = Math.max(this.flashT, amount); }

  update(dt: number, fx?: Effects) {
    if (this.oneShot) {
      this.mixer.update(dt);
      this.root.updateMatrixWorld(true);
    } else {
      this.rig.update(dt, this.vel, this.grounded, this.torsoYaw, this.runSpeed);
    }
    this.updatePlumes(dt);
    if (fx) this.armor?.update(dt, fx);

    // Cool molten impact scorch rims slowly while keeping dark permanent carbon scars (w floor = 0.14)
    for (const h of this.scorch.uHits.value) {
      if (h.w > 0.14) h.w = Math.max(0.14, h.w - dt * 0.15);
    }

    // Pin contact shadow to ground height beneath mech (fades smoothly while airborne on jump jets)
    const gh = heightAt(this.root.position.x, this.root.position.z);
    const alt = Math.max(0, this.root.position.y - gh);
    this.shadowMesh.position.y = gh - this.root.position.y + 0.14;
    const shScale = Math.max(0.45, 1 - alt / 24);
    this.shadowMesh.scale.setScalar(shScale);
    (this.shadowMesh.material as THREE.MeshBasicMaterial).opacity = Math.max(0.12, 0.85 - alt / 22);

    if (this.flashT > 0) {
      this.flashT = Math.max(0, this.flashT - dt * 6);
      for (const m of this.mats) {
        m.emissiveIntensity = 1;
        m.emissive.setRGB(this.flashT * 0.45, this.flashT * 0.16, this.flashT * 0.04);
      }
    }
  }

  private updatePlumes(dt: number) {
    this.plumes.update(dt, this.jetOn ? 1 : 0);
    if (!this.plumes.group.visible) return;
    const h = this.height;
    const rake = this._d.set(-this.vel.x * 0.025, -1, -this.vel.z * 0.025).normalize();
    ['L_Foot', 'R_Foot'].forEach((b, i) => {
      this.boneWorld(b, this._n); this._n.y -= h * 0.06;
      this.plumes.set(i, this._n, rake, h * 0.075, h * 0.55);
    });
    const back = this.bones.get('Spine02');
    if (back) {
      const yaw = this.root.rotation.y + this.torsoYaw;
      const bk = new THREE.Vector3(-Math.sin(yaw), 0, -Math.cos(yaw));
      for (const [i, side] of [[2, -1], [3, 1]] as [number, number][]) {
        back.getWorldPosition(this._n);
        this._n.addScaledVector(bk, h * 0.11).add(new THREE.Vector3(Math.cos(yaw) * side * h * 0.075, h * 0.02, -Math.sin(yaw) * side * h * 0.075));
        this.plumes.set(i, this._n, bk.clone().multiplyScalar(0.55).add(rake).normalize(), h * 0.05, h * 0.38);
      }
    }
  }

  setVisible(v: boolean) {
    this.model.visible = v;
    this.shadowMesh.visible = v;
    this.plumes.group.visible = v && this.plumes.thrust > 0.02;
  }

  darken() {
    for (const m of this.mats) { m.color.multiplyScalar(0.22); m.roughness = 1; }
    if (this.visorMat) this.visorMat.color.setHex(0x110000);
    if (this.jetMat) this.jetMat.color.setHex(0x000000);
  }
}
