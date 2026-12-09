import * as THREE from 'three';
import type { Assets } from '../core/assets';
import type { Effects } from '../vfx/effects';
import type { Audio } from '../core/audio';
import { heightAt } from '../world/terrain';

export type ArmorZoneId = 'shoulderL' | 'shoulderR' | 'chest' | 'armL' | 'armR' | 'legL' | 'legR';

interface FlyingPlate {
  mesh: THREE.Object3D;
  vel: THREE.Vector3;
  spin: THREE.Vector3;
  life: number;
  bounces: number;
  smokeT: number;
}

/** Scene-level physics pool for sheared-off 3D mech armor plates tumbling across the battlefield. */
export class DetachedArmorPool {
  private plates: FlyingPlate[] = [];
  constructor(private scene: THREE.Scene) {}

  launch(plate: THREE.Object3D, worldPos: THREE.Vector3, worldQuat: THREE.Quaternion, worldScale: THREE.Vector3, impulse: THREE.Vector3) {
    const clone = plate.clone(true);
    clone.visible = true;
    clone.position.copy(worldPos);
    clone.quaternion.copy(worldQuat);
    clone.scale.copy(worldScale);
    // Slightly scorch detached armor chunk so it reads as blasted wreckage
    clone.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) {
        const mat = (m.material as THREE.MeshStandardMaterial).clone();
        mat.color.multiplyScalar(0.55);
        mat.roughness = 0.85;
        m.material = mat;
        m.castShadow = true;
      }
    });
    this.scene.add(clone);
    this.plates.push({
      mesh: clone,
      vel: impulse.clone(),
      spin: new THREE.Vector3((Math.random() - 0.5) * 9, (Math.random() - 0.5) * 9, (Math.random() - 0.5) * 9),
      life: 24,
      bounces: 0,
      smokeT: 0,
    });
    // Cap active fallen plates to keep memory & draw calls lean
    if (this.plates.length > 26) {
      const old = this.plates.shift()!;
      this.scene.remove(old.mesh);
    }
  }

  update(dt: number, fx: Effects) {
    for (let i = this.plates.length - 1; i >= 0; i--) {
      const p = this.plates[i];
      p.life -= dt;
      if (p.life <= 0) {
        this.scene.remove(p.mesh);
        this.plates.splice(i, 1);
        continue;
      }
      if (p.bounces < 4) {
        p.vel.y -= 24 * dt;
        p.mesh.position.addScaledVector(p.vel, dt);
        p.mesh.rotation.x += p.spin.x * dt;
        p.mesh.rotation.y += p.spin.y * dt;
        p.mesh.rotation.z += p.spin.z * dt;
        const gh = heightAt(p.mesh.position.x, p.mesh.position.z) + 0.35;
        if (p.mesh.position.y <= gh) {
          p.mesh.position.y = gh;
          p.vel.y = Math.abs(p.vel.y) * 0.36;
          p.vel.x *= 0.52; p.vel.z *= 0.52;
          p.spin.multiplyScalar(0.45);
          p.bounces++;
          if (p.bounces === 1) {
            fx.dust.spawn({ pos: p.mesh.position.clone(), vel: new THREE.Vector3(0, 1.5, 0), life: 1.2, size: 2.2, sizeEnd: 6.5, color: 0x7d6b56, alpha: 0.55, alphaEnd: 0, drag: 2 });
          }
        }
        p.smokeT -= dt;
        if (p.smokeT <= 0 && p.vel.lengthSq() > 6) {
          p.smokeT = 0.06;
          fx.smoke.spawn({ pos: p.mesh.position.clone(), vel: new THREE.Vector3(0, 1.5, 0), life: 1.1, size: 1.0, sizeEnd: 3.4, color: 0x1e1a16, alpha: 0.55, alphaEnd: 0, drag: 1.2 });
          fx.sparks.spawn({ pos: p.mesh.position.clone(), vel: p.vel.clone().multiplyScalar(-0.2).add(new THREE.Vector3((Math.random() - 0.5) * 8, 3, (Math.random() - 0.5) * 8)), life: 0.3, size: 0.16, color: 0xffe080, colorEnd: 0xff4010, alpha: 2.0, alphaEnd: 0, gravity: 18, stretch: 0.05 });
        }
      } else if (p.life < 2) {
        p.mesh.position.y -= dt * 0.4;
      }
    }
  }
}

interface ArmorZone {
  id: ArmorZoneId;
  label: string;
  bone: THREE.Bone;
  plate: THREE.Object3D;
  endo: THREE.Object3D;
  hp: number;
  maxHp: number;
  broken: boolean;
  sparkT: number;
}

const _wp = new THREE.Vector3();
const _wq = new THREE.Quaternion();
const _ws = new THREE.Vector3();
const _imp = new THREE.Vector3();

/**
 * Modular 6-zone breakable 3D reactive armor system attached to a mech's skeleton bones.
 * Plates shear off as rigid-body debris when depleted, exposing glowing inner endoskeleton + continuous sparks & smoke.
 */
export class ModularArmor {
  zones: ArmorZone[] = [];
  private pool: DetachedArmorPool;

  constructor(
    assets: Assets,
    pool: DetachedArmorPool,
    getBone: (name: string) => THREE.Bone | undefined,
    height: number,
    modelScale: number,
    faction: 'compact' | 'dominion' | 'ironclad',
    mechMaxHp: number,
  ) {
    this.pool = pool;
    const kit = assets.get('armor_kit')?.scene;
    if (!kit) return;

    const invS = 1 / modelScale;
    const u = height * invS; // 1 mech-height unit in bone-local space
    const armorTint = faction === 'compact' ? 0x868a62 : faction === 'ironclad' ? 0x4e2d28 : 0x2a272a;
    const hazardTint = faction === 'compact' ? 0xe09c28 : faction === 'ironclad' ? 0xe86020 : 0xd4221a;

    const clonePart = (name: string, isEndo = false) => {
      const src = kit.getObjectByName(name);
      if (!src) return new THREE.Group();
      const obj = src.clone(true);
      obj.traverse((o) => {
        const m = o as THREE.Mesh;
        if (!m.isMesh) return;
        const mat = (m.material as THREE.MeshStandardMaterial).clone();
        if (!isEndo) {
          if (/plate/.test(mat.name)) { mat.color.setHex(armorTint); mat.roughness = 0.62; mat.metalness = 0.38; }
          else if (/hazard/.test(mat.name)) { mat.color.setHex(hazardTint); }
        }
        mat.envMapIntensity = 0.65;
        m.material = mat;
        m.castShadow = !isEndo;
        m.receiveShadow = true;
      });
      return obj;
    };

    // Note: Tripo biped bone space faces +X forward, +Y up, +Z right (model is rotated -90 deg Y at root)
    // Sleek, tight-fitting reactive plates hugging shoulders, chest, gauntlets, and shins (leaves hero spine/jet vents 100% crisp & unobstructed!)
    const specs: {
      id: ArmorZoneId; label: string; bone: string; fallback: string; part: string;
      pos: [number, number, number]; rot: [number, number, number]; scale: [number, number, number]; hpFrac: number;
    }[] = [
      { id: 'shoulderL', label: 'LEFT SHOULDER', bone: 'L_Clavicle', fallback: 'L_Upperarm', part: 'plate_shoulder', pos: [0, 0.045 * u, -0.045 * u], rot: [0, Math.PI, 0], scale: [0.105 * u, 0.105 * u, 0.105 * u], hpFrac: 0.22 },
      { id: 'shoulderR', label: 'RIGHT SHOULDER', bone: 'R_Clavicle', fallback: 'R_Upperarm', part: 'plate_shoulder', pos: [0, 0.045 * u, 0.045 * u], rot: [0, 0, 0], scale: [0.105 * u, 0.105 * u, 0.105 * u], hpFrac: 0.22 },
      { id: 'chest', label: 'CHEST ARMOR', bone: 'Spine02', fallback: 'Spine01', part: 'plate_chest', pos: [0.105 * u, 0.02 * u, 0], rot: [0, Math.PI * 0.5, 0], scale: [0.13 * u, 0.13 * u, 0.13 * u], hpFrac: 0.28 },
      { id: 'armL', label: 'LEFT GAUNTLET', bone: 'L_Forearm', fallback: 'L_Upperarm', part: 'plate_shin', pos: [0.03 * u, 0, -0.02 * u], rot: [0, 0, Math.PI * 0.5], scale: [0.095 * u, 0.095 * u, 0.095 * u], hpFrac: 0.20 },
      { id: 'armR', label: 'RIGHT GAUNTLET', bone: 'R_Forearm', fallback: 'R_Upperarm', part: 'plate_shin', pos: [0.03 * u, 0, 0.02 * u], rot: [0, Math.PI, -Math.PI * 0.5], scale: [0.095 * u, 0.095 * u, 0.095 * u], hpFrac: 0.20 },
      { id: 'legL', label: 'LEFT LEG ARMOR', bone: 'L_Calf', fallback: 'L_Thigh', part: 'plate_shin', pos: [0.055 * u, -0.02 * u, 0], rot: [0, Math.PI * 0.5, 0], scale: [0.125 * u, 0.125 * u, 0.125 * u], hpFrac: 0.24 },
      { id: 'legR', label: 'RIGHT LEG ARMOR', bone: 'R_Calf', fallback: 'R_Thigh', part: 'plate_shin', pos: [0.055 * u, -0.02 * u, 0], rot: [0, Math.PI * 0.5, 0], scale: [0.125 * u, 0.125 * u, 0.125 * u], hpFrac: 0.24 },
    ];

    for (const sp of specs) {
      const bone = getBone(sp.bone) ?? getBone(sp.fallback);
      if (!bone) continue;
      const plate = clonePart(sp.part, false);
      plate.position.set(...sp.pos);
      plate.rotation.set(...sp.rot);
      plate.scale.set(...sp.scale);
      bone.add(plate);

      const endo = clonePart('endo_core', true);
      endo.position.set(sp.pos[0] * 0.82, sp.pos[1], sp.pos[2] * 0.82);
      endo.rotation.set(...sp.rot);
      endo.scale.set(sp.scale[0] * 0.85, sp.scale[1] * 0.85, sp.scale[2] * 0.85);
      endo.visible = false;
      bone.add(endo);

      const maxHp = Math.max(85, Math.round(mechMaxHp * sp.hpFrac));
      this.zones.push({ id: sp.id, label: sp.label, bone, plate, endo, hp: maxHp, maxHp, broken: false, sparkT: Math.random() * 0.4 });
    }
  }

  /** Apply localized damage to whichever armor plate is nearest `worldAt`. Returns exposed/break info. */
  damageAt(worldAt: THREE.Vector3, amount: number, fx: Effects, audio: Audio): { exposed: boolean; broken?: { id: ArmorZoneId; label: string } } {
    if (!this.zones.length) return { exposed: false };
    let best: ArmorZone | null = null, bestD = Infinity;
    for (const z of this.zones) {
      z.plate.getWorldPosition(_wp);
      const d = _wp.distanceToSquared(worldAt);
      if (d < bestD) { bestD = d; best = z; }
    }
    if (!best) return { exposed: false };
    if (best.broken) {
      // Hitting an exposed endoskeleton sparks violently and yields bonus damage!
      best.endo.getWorldPosition(_wp);
      fx.electricArc(_wp, 7);
      return { exposed: true };
    }
    best.hp -= amount;
    if (best.hp <= 0) {
      best.broken = true;
      best.plate.getWorldPosition(_wp);
      best.plate.getWorldQuaternion(_wq);
      best.plate.getWorldScale(_ws);
      best.plate.visible = false;
      best.endo.visible = true;

      // Launch detached armor plate outward away from mech center with dramatic spin!
      _imp.subVectors(_wp, worldAt).normalize();
      if (_imp.lengthSq() < 0.01) _imp.set(Math.random() - 0.5, 0.5, Math.random() - 0.5).normalize();
      _imp.multiplyScalar(14 + Math.random() * 9);
      _imp.y = 8 + Math.random() * 7;
      this.pool.launch(best.plate, _wp, _wq, _ws, _imp);

      // Shear explosion + electric short-circuit burst!
      fx.explosion(_wp.clone(), 0.55, { debris: 5, ground: false });
      fx.electricArc(_wp, 18);
      audio.play('explosion', { pos: _wp, volume: 0.85, rate: 1.35, range: 200 });
      audio.play('hit_metal', { pos: _wp, volume: 1.0, rate: 0.65, range: 160 });
      return { exposed: false, broken: { id: best.id, label: best.label } };
    }
    return { exposed: false };
  }

  /** Continuous localized electrical short-circuits & smoke rising from every broken armor joint! */
  update(dt: number, fx: Effects) {
    for (const z of this.zones) {
      if (!z.broken) continue;
      z.sparkT -= dt;
      if (z.sparkT > 0) continue;
      z.sparkT = 0.14 + Math.random() * 0.28;
      z.endo.getWorldPosition(_wp);
      if (Math.random() < 0.55) fx.electricArc(_wp, 4);
      fx.smoke.spawn({
        pos: _wp.clone(), vel: new THREE.Vector3((Math.random() - 0.5) * 1.5, 2.5 + Math.random() * 2, (Math.random() - 0.5) * 1.5),
        life: 1.2, size: 0.9, sizeEnd: 3.2, color: 0x1e1a16, alpha: 0.52, alphaEnd: 0, drag: 1.2,
      });
    }
  }

  /** Reattach all armor plates intact (on respawn / emergency revive). */
  restoreAll() {
    for (const z of this.zones) {
      z.hp = z.maxHp;
      z.broken = false;
      z.plate.visible = true;
      z.endo.visible = false;
    }
  }

  get damagedLeg(): 'L' | 'R' | null {
    const l = this.zones.find((z) => z.id === 'legL')?.broken;
    const r = this.zones.find((z) => z.id === 'legR')?.broken;
    if (l && !r) return 'L';
    if (r && !l) return 'R';
    return l && r ? 'L' : null;
  }
}
