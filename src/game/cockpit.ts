import * as THREE from 'three';

/**
 * Real 3D armored MechWarrior cockpit frame attached to the camera in first-person mode (V key).
 * Uses low-poly gunmetal canopy struts + glowing holographic dashboard accents with subtle inertia sway.
 */
export class Cockpit3D {
  readonly group = new THREE.Group();
  private swayX = 0;
  private swayY = 0;
  private heatGlow: THREE.MeshBasicMaterial;
  private alertGlow: THREE.MeshBasicMaterial;

  constructor(camera: THREE.Camera) {
    const metal = new THREE.MeshStandardMaterial({ color: 0x1e2024, roughness: 0.55, metalness: 0.78 });
    const trim = new THREE.MeshStandardMaterial({ color: 0x33373d, roughness: 0.45, metalness: 0.85 });
    const amber = new THREE.MeshBasicMaterial({ color: new THREE.Color(0xffb547).multiplyScalar(1.6), toneMapped: false });
    const cyan = new THREE.MeshBasicMaterial({ color: new THREE.Color(0x55d8ff).multiplyScalar(0.9), toneMapped: false });
    this.heatGlow = new THREE.MeshBasicMaterial({ color: new THREE.Color(0xff8830).multiplyScalar(1.2), toneMapped: false });
    this.alertGlow = new THREE.MeshBasicMaterial({ color: new THREE.Color(0x223322), toneMapped: false });

    const box = (w: number, h: number, d: number, mat: THREE.Material, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
      m.position.set(x, y, z); m.rotation.set(rx, ry, rz); m.renderOrder = 10;
      this.group.add(m); return m;
    };

    // Lower armored dashboard console hood
    box(1.5, 0.16, 0.5, metal, 0, -0.56, -0.86, 0.3, 0, 0);
    box(1.2, 0.03, 0.1, trim, 0, -0.47, -0.8, 0.3, 0, 0);
    // Left & right angled canopy armor pillars (classic MechWarrior octagonal glass framing)
    box(0.035, 1.1, 0.08, metal, -0.86, 0.02, -0.82, 0, 0.3, -0.16);
    box(0.035, 1.1, 0.08, metal, 0.86, 0.02, -0.82, 0, -0.3, 0.16);
    // Outer wing struts

    // Upper canopy header brow
    box(1.8, 0.06, 0.18, metal, 0, 0.58, -0.8, -0.2, 0, 0);

    // Glowing holographic MFD instrument bezels on lower console
    box(0.16, 0.06, 0.012, trim, -0.44, -0.5, -0.78, -0.5, 0.22, 0);
    box(0.13, 0.04, 0.014, cyan, -0.44, -0.5, -0.776, -0.5, 0.22, 0);
    box(0.16, 0.06, 0.012, trim, 0.44, -0.5, -0.78, -0.5, -0.22, 0);
    box(0.13, 0.04, 0.014, this.heatGlow, 0.44, -0.5, -0.776, -0.5, -0.22, 0);
    // Center strip indicators & overhead status LEDs
    box(0.22, 0.008, 0.01, amber, 0, -0.475, -0.76, 0, 0, 0);
    box(0.04, 0.01, 0.01, this.alertGlow, -0.24, 0.53, -0.76, 0, 0, 0);
    box(0.04, 0.01, 0.01, this.alertGlow, 0.24, 0.53, -0.76, 0, 0, 0);

    // Subtle interior cockpit fill light so struts read as dark machined steel
    const light = new THREE.PointLight(0xffb060, 0.45, 2.2);
    light.position.set(0, -0.1, -0.35);
    this.group.add(light);

    this.group.visible = false;
    camera.add(this.group);
  }

  setVisible(v: boolean) { this.group.visible = v; }

  update(dt: number, mouseDX: number, speed: number, heatFrac: number, lowArmor: boolean) {
    if (!this.group.visible) return;
    this.swayX += (THREE.MathUtils.clamp(-mouseDX * 0.0005, -0.025, 0.025) - this.swayX) * Math.min(1, dt * 8);
    const bob = speed > 0.5 ? Math.sin(performance.now() * 0.008) * 0.008 : 0;
    this.swayY += (bob - this.swayY) * Math.min(1, dt * 10);
    this.group.position.set(this.swayX, this.swayY, 0);
    this.group.rotation.z = this.swayX * 1.4;
    // Heat & armor warning glow feedback on cockpit console
    const hCol = heatFrac > 0.7 ? 0xff2a14 : 0xffa840;
    this.heatGlow.color.setHex(hCol).multiplyScalar(0.9 + heatFrac * 1.4);
    if (lowArmor && Math.sin(performance.now() * 0.012) > 0) this.alertGlow.color.setHex(0xff2010).multiplyScalar(3.0);
    else this.alertGlow.color.setHex(0x1f3a26);
  }
}
