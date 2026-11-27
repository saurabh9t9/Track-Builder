import * as THREE from 'three';
import type { BiomePreset, CurbStyle } from '../types/track';

function configureTexture(
  canvas: HTMLCanvasElement,
  maxAnisotropy: number,
  repeatX = 1,
  repeatY = 1,
  srgb = true,
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = Math.max(1, maxAnisotropy);
  tex.needsUpdate = true;
  return tex;
}

/**
 * Weathered motorsport asphalt with racing rubber groove, center dashed line,
 * and crisp white edge lines.
 */
export function createAsphaltTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  // Base dark tarmac
  ctx.fillStyle = '#252932';
  ctx.fillRect(0, 0, size, size);

  // Subtle darker racing line rubber groove in the center-left/right
  const groove = ctx.createLinearGradient(0, 0, size, 0);
  groove.addColorStop(0, '#272b34');
  groove.addColorStop(0.18, '#20242c');
  groove.addColorStop(0.5, '#1d2027');
  groove.addColorStop(0.82, '#20242c');
  groove.addColorStop(1, '#272b34');
  ctx.fillStyle = groove;
  ctx.fillRect(0, 0, size, size);

  // Aggregate tarmac grain
  for (let i = 0; i < 6500; i++) {
    const x = Math.random() * size;
    const y = Math.random() * size;
    const v = 26 + Math.floor(Math.random() * 34);
    ctx.fillStyle = `rgb(${v},${v + 2},${v + 5})`;
    ctx.fillRect(x, y, 2, 2);
  }

  // Outer white boundary edge lines (at U = 0.04 and U = 0.96)
  ctx.fillStyle = '#e2e8f0';
  ctx.fillRect(14, 0, 12, size);
  ctx.fillRect(size - 26, 0, 12, size);

  // Center subtle dashed racing centerline
  ctx.fillStyle = 'rgba(241, 245, 249, 0.35)';
  const dashCount = 4;
  const step = size / dashCount;
  for (let i = 0; i < dashCount; i++) {
    ctx.fillRect(size / 2 - 3, i * step + 18, 6, step * 0.48);
  }

  return configureTexture(canvas, maxAnisotropy, 1, 1, true);
}

/**
 * Procedural asphalt normal/roughness speckle map (linear space).
 */
export function createAsphaltRoughnessMap(maxAnisotropy: number): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#c8c8c8';
  ctx.fillRect(0, 0, size, size);

  for (let i = 0; i < 4000; i++) {
    const x = Math.random() * size;
    const y = Math.random() * size;
    const g = 145 + Math.floor(Math.random() * 90);
    ctx.fillStyle = `rgb(${g},${g},${g})`;
    ctx.fillRect(x, y, 2, 2);
  }

  return configureTexture(canvas, maxAnisotropy, 1, 1, false);
}

/**
 * Start/Finish checkered line + grid boxes texture.
 */
export function createStartGridTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#1b1e24';
  ctx.fillRect(0, 0, 512, 256);

  // Checkered strip in middle
  const cols = 16;
  const rows = 4;
  const cw = 460 / cols;
  const ch = 64 / rows;
  const startX = 26;
  const startY = 96;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      ctx.fillStyle = (r + c) % 2 === 0 ? '#f8fafc' : '#111827';
      ctx.fillRect(startX + c * cw, startY + r * ch, cw, ch);
    }
  }

  // Red start-line bar
  ctx.fillStyle = '#ef4444';
  ctx.fillRect(26, 86, 460, 6);
  ctx.fillRect(26, 164, 460, 6);

  return configureTexture(canvas, maxAnisotropy, 1, 1, true);
}

/**
 * Racing kerb striped texture.
 */
export function createCurbTexture(style: CurbStyle, maxAnisotropy: number): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;

  let colorA = '#dc2626';
  let colorB = '#f8fafc';
  if (style === 'blue-white') {
    colorA = '#2563eb';
    colorB = '#f8fafc';
  } else if (style === 'yellow-black') {
    colorA = '#eab308';
    colorB = '#1e293b';
  }

  const stripes = 8;
  const sh = 512 / stripes;
  for (let i = 0; i < stripes; i++) {
    ctx.fillStyle = i % 2 === 0 ? colorA : colorB;
    ctx.fillRect(0, i * sh, 128, sh);
  }

  // Subtle wear/edge shading
  const edge = ctx.createLinearGradient(0, 0, 128, 0);
  edge.addColorStop(0, 'rgba(0,0,0,0.22)');
  edge.addColorStop(0.2, 'rgba(0,0,0,0)');
  edge.addColorStop(0.8, 'rgba(0,0,0,0)');
  edge.addColorStop(1, 'rgba(0,0,0,0.25)');
  ctx.fillStyle = edge;
  ctx.fillRect(0, 0, 128, 512);

  return configureTexture(canvas, maxAnisotropy, 1, 1, true);
}

/**
 * Biome ground texture (turf, desert sand, dark tarmac apron, or architectural concrete).
 */
export function createTerrainTexture(
  biome: BiomePreset,
  maxAnisotropy: number,
  surfaceSize = 1800,
): THREE.CanvasTexture {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  if (biome === 'gp-turf') {
    ctx.fillStyle = '#2b4725';
    ctx.fillRect(0, 0, size, size);
    for (let i = 0; i < 8000; i++) {
      const r = Math.random();
      ctx.fillStyle =
        r < 0.45
          ? 'rgba(32, 56, 26, 0.35)'
          : r < 0.85
            ? 'rgba(58, 96, 46, 0.28)'
            : 'rgba(84, 124, 62, 0.2)';
      ctx.fillRect(Math.random() * size, Math.random() * size, 4, 4);
    }
  } else if (biome === 'desert-canyon') {
    ctx.fillStyle = '#9c734c';
    ctx.fillRect(0, 0, size, size);
    for (let i = 0; i < 5000; i++) {
      ctx.fillStyle = Math.random() > 0.5 ? 'rgba(130,86,52,0.3)' : 'rgba(195,152,106,0.28)';
      ctx.fillRect(Math.random() * size, Math.random() * size, 4, 2);
    }
  } else if (biome === 'night-tarmac') {
    ctx.fillStyle = '#141820';
    ctx.fillRect(0, 0, size, size);
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.08)';
    ctx.lineWidth = 2;
    for (let i = 0; i <= 4; i++) {
      const p = (i * size) / 4;
      ctx.beginPath();
      ctx.moveTo(p, 0);
      ctx.lineTo(p, size);
      ctx.moveTo(0, p);
      ctx.lineTo(size, p);
      ctx.stroke();
    }
  } else {
    // studio-concrete
    ctx.fillStyle = '#333944';
    ctx.fillRect(0, 0, size, size);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.09)';
    ctx.lineWidth = 2;
    for (let i = 0; i <= 4; i++) {
      const p = (i * size) / 4;
      ctx.beginPath();
      ctx.moveTo(p, 0);
      ctx.lineTo(p, size);
      ctx.moveTo(0, p);
      ctx.lineTo(size, p);
      ctx.stroke();
    }
  }

  const repeatCount = Math.max(10, Math.round(surfaceSize / 45));
  return configureTexture(canvas, maxAnisotropy, repeatCount, repeatCount, true);
}

/**
 * Motorsport sponsor graphic for gantry banners and billboards.
 */
export function createSponsorTexture(label: string, accent: string): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#0f172a';
  ctx.fillRect(0, 0, 512, 128);

  ctx.fillStyle = accent;
  ctx.fillRect(0, 0, 22, 128);
  ctx.fillRect(490, 0, 22, 128);

  ctx.fillStyle = '#f8fafc';
  ctx.font = 'bold 46px Oxanium, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, 256, 66);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Soft radial contact shadow decal texture.
 */
export function createContactShadowTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  const grad = ctx.createRadialGradient(size / 2, size / 2, 4, size / 2, size / 2, size / 2);
  grad.addColorStop(0, 'rgba(0, 0, 0, 0.65)');
  grad.addColorStop(0.55, 'rgba(0, 0, 0, 0.25)');
  grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}
