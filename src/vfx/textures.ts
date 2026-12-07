import * as THREE from 'three';
import { noise2 } from '../core/noise';

function canvasTex(size: number, draw: (ctx: CanvasRenderingContext2D, img: ImageData) => void, srgb = true) {
  const c = document.createElement('canvas'); c.width = c.height = size;
  const ctx = c.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  draw(ctx, img);
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter;
  return t;
}

function fbmT(x: number, y: number, seed: number, oct = 5) {
  let s = 0, a = 0.5, f = 1, n = 0;
  for (let i = 0; i < oct; i++) { s += a * noise2(x * f + seed * 17.3, y * f - seed * 9.1); n += a; a *= 0.5; f *= 2.1; }
  return s / n;
}

/** 2x2 atlas of billowy puffs. `core` > 0 brightens the center for flames. */
function puffAtlas(size: number, core: number) {
  return canvasTex(size, (ctx, img) => {
    const half = size / 2;
    for (let fy = 0; fy < 2; fy++) for (let fx = 0; fx < 2; fx++) {
      const seed = fy * 2 + fx + core * 10;
      for (let y = 0; y < half; y++) for (let x = 0; x < half; x++) {
        const u = (x / half) * 2 - 1, v = (y / half) * 2 - 1;
        const r = Math.hypot(u, v);
        const n = fbmT(u * 2.6 + 5, v * 2.6 + 5, seed);
        const edge = 1 - THREE.MathUtils.smoothstep(r + (n - 0.5) * 0.7, 0.35, 0.95);
        let a = Math.max(0, edge) * (0.55 + n * 0.75);
        a = Math.min(1, a);
        const shade = core > 0 ? 1 : 0.62 + n * 0.5 - v * 0.18;
        const coreGlow = core > 0 ? Math.max(0, 1 - r * 1.4) * core : 0;
        const i = ((fy * half + y) * size + fx * half + x) * 4;
        img.data[i] = Math.min(255, (shade + coreGlow) * 255);
        img.data[i + 1] = Math.min(255, (shade + coreGlow * 0.8) * 255);
        img.data[i + 2] = Math.min(255, (shade + coreGlow * 0.6) * 255);
        img.data[i + 3] = a * 255;
      }
    }
    ctx.putImageData(img, 0, 0);
  });
}

export function makeTextures() {
  const glow = canvasTex(128, (ctx) => {
    const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
    g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.18, 'rgba(255,255,255,0.85)');
    g.addColorStop(0.45, 'rgba(255,255,255,0.25)'); g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, 128, 128);
  });
  const spark = canvasTex(64, (ctx) => {
    const g = ctx.createLinearGradient(0, 32, 64, 32);
    g.addColorStop(0, 'rgba(255,255,255,0)'); g.addColorStop(0.5, 'rgba(255,255,255,1)'); g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g; ctx.fillRect(0, 26, 64, 12);
    const g2 = ctx.createLinearGradient(0, 26, 0, 38);
    ctx.globalCompositeOperation = 'destination-in';
    g2.addColorStop(0, 'rgba(0,0,0,0)'); g2.addColorStop(0.5, 'rgba(0,0,0,1)'); g2.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g2; ctx.fillRect(0, 26, 64, 12);
  });
  const ring = canvasTex(256, (ctx) => {
    const g = ctx.createRadialGradient(128, 128, 60, 128, 128, 128);
    g.addColorStop(0, 'rgba(255,255,255,0)'); g.addColorStop(0.7, 'rgba(255,255,255,0.0)');
    g.addColorStop(0.88, 'rgba(255,255,255,0.9)'); g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, 256, 256);
  });
  const scorch = canvasTex(256, (ctx, img) => {
    for (let y = 0; y < 256; y++) for (let x = 0; x < 256; x++) {
      const u = x / 128 - 1, v = y / 128 - 1, r = Math.hypot(u, v);
      const n = fbmT(u * 3, v * 3, 3);
      const a = Math.max(0, 1 - THREE.MathUtils.smoothstep(r + (n - 0.5) * 0.6, 0.2, 0.95)) * 0.92;
      const i = (y * 256 + x) * 4;
      img.data[i] = img.data[i + 1] = img.data[i + 2] = 8 + n * 25; img.data[i + 3] = a * 255;
    }
    ctx.putImageData(img, 0, 0);
  });
  return { smoke: puffAtlas(256, 0), fire: puffAtlas(256, 0.9), glow, spark, ring, scorch };
}
export type VfxTextures = ReturnType<typeof makeTextures>;
