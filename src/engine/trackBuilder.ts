import * as THREE from 'three';
import type { BiomePreset, TrackConfig } from '../types/track';
import {
  createAsphaltRoughnessMap,
  createAsphaltTexture,
  createCurbTexture,
  createTerrainTexture,
} from './proceduralTextures';
import { buildTrackCurve3D, sampleTrackLUT, type TrackSample } from '../utils/spline';
import {
  computeSurfaceMetricsForTrack,
  getEmbankmentSkirtSpread,
  type TrackSurfaceMetrics,
} from './physicsColliders';

export interface BuiltTrackResult {
  group: THREE.Group;
  curve: THREE.CatmullRomCurve3;
  lut: TrackSample[];
  roadMesh: THREE.Mesh;
  terrainMesh: THREE.Mesh;
  surfaceMeshes: THREE.Mesh[];
  totalLength: number;
  surfaceSize: number;
  worldBoundaryRadius: number;
  trackExtent: number;
  dispose: () => void;
}

/**
 * Generates an indexed ribbon BufferGeometry along a closed 3D spline.
 */
function buildRibbonGeometry(
  lut: TrackSample[],
  leftOffset: number,
  rightOffset: number,
  yOffset: number,
  uTile: number,
  vTilePerMeter: number,
  totalLength: number,
): THREE.BufferGeometry {
  const n = lut.length;
  const ringCount = n + 1; // Duplicate seam vertex for clean closed UV loop
  const positions = new Float32Array(ringCount * 2 * 3);
  const uvs = new Float32Array(ringCount * 2 * 2);
  const indices: number[] = [];

  for (let i = 0; i <= n; i++) {
    const sample = lut[i % n];
    const p = sample.position;
    const r = sample.right;

    const lx = p.x + r.x * leftOffset;
    const ly = p.y + yOffset;
    const lz = p.z + r.z * leftOffset;

    const rx = p.x + r.x * rightOffset;
    const ry = p.y + yOffset;
    const rz = p.z + r.z * rightOffset;

    const baseV = i * 2;
    positions[baseV * 3 + 0] = lx;
    positions[baseV * 3 + 1] = ly;
    positions[baseV * 3 + 2] = lz;

    positions[(baseV + 1) * 3 + 0] = rx;
    positions[(baseV + 1) * 3 + 1] = ry;
    positions[(baseV + 1) * 3 + 2] = rz;

    const vCoord = (i / n) * totalLength * vTilePerMeter;
    uvs[baseV * 2 + 0] = 0;
    uvs[baseV * 2 + 1] = vCoord;
    uvs[(baseV + 1) * 2 + 0] = uTile;
    uvs[(baseV + 1) * 2 + 1] = vCoord;

    if (i < n) {
      const a = baseV;
      const b = baseV + 1;
      const c = baseV + 2;
      const d = baseV + 3;
      indices.push(a, b, c);
      indices.push(b, d, c);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  return geo;
}

/**
 * Generates a raised sloped embankment / shoulder underneath elevated track segments
 * so elevated tracks never look like paper-thin floating ribbons.
 */
function buildEmbankmentGeometry(lut: TrackSample[], halfWidth: number): THREE.BufferGeometry {
  const n = lut.length;
  const ringCount = n + 1;
  // 4 verts per ring: outer-left ground, inner-left road edge, inner-right road edge, outer-right ground
  const positions = new Float32Array(ringCount * 4 * 3);
  const indices: number[] = [];

  for (let i = 0; i <= n; i++) {
    const s = lut[i % n];
    const p = s.position;
    const r = s.right;
    const base = i * 4;
    const skirtSpread = getEmbankmentSkirtSpread(p.y);
    const innerY = Math.max(-0.02, p.y + 0.04);

    const verts = [
      [p.x - r.x * (halfWidth + skirtSpread), -0.02, p.z - r.z * (halfWidth + skirtSpread)],
      [p.x - r.x * halfWidth, innerY, p.z - r.z * halfWidth],
      [p.x + r.x * halfWidth, innerY, p.z + r.z * halfWidth],
      [p.x + r.x * (halfWidth + skirtSpread), -0.02, p.z + r.z * (halfWidth + skirtSpread)],
    ];

    for (let k = 0; k < 4; k++) {
      positions[(base + k) * 3 + 0] = verts[k][0];
      positions[(base + k) * 3 + 1] = verts[k][1];
      positions[(base + k) * 3 + 2] = verts[k][2];
    }

    if (i < n) {
      // Left slope quad
      indices.push(base + 0, base + 1, base + 4);
      indices.push(base + 1, base + 5, base + 4);
      // Right slope quad
      indices.push(base + 2, base + 3, base + 6);
      indices.push(base + 3, base + 7, base + 6);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

export interface MountainOptions {
  showMountains?: boolean;
  mountainScale?: number;
  mountainDistance?: number;
  customMountainTemplate?: THREE.Group | null;
}

/**
 * Builds distant horizon terrain hills / perimeter ridge ring so the world
 * blends naturally into horizon fog, or populates the ring using a user-selected GLB model.
 */
function buildHorizonPerimeter(
  biome: BiomePreset,
  options: MountainOptions = {},
  surfaceMetrics?: TrackSurfaceMetrics,
): {
  group: THREE.Group;
  disposables: Array<{ dispose: () => void }>;
} {
  const group = new THREE.Group();
  const disposables: Array<{ dispose: () => void }> = [];

  if (options.showMountains === false) {
    return { group, disposables };
  }

  const mScale = options.mountainScale ?? 1.0;
  const sliderRatio = (options.mountainDistance ?? 385) / 385;
  const baseDist = surfaceMetrics
    ? Math.round(
        THREE.MathUtils.clamp(
          surfaceMetrics.defaultMountainDistance * sliderRatio,
          surfaceMetrics.trackExtent + 28,
          surfaceMetrics.surfaceSize * 0.44,
        ),
      )
    : options.mountainDistance ?? 385;
  const distScale = THREE.MathUtils.clamp(baseDist / 385, 0.45, 2.4);
  const spreadSpan = Math.round(75 * distScale);
  const coneSpreadSpan = Math.round(110 * distScale);

  if (options.customMountainTemplate) {
    const template = options.customMountainTemplate;
    const box = new THREE.Box3().setFromObject(template);
    const size = new THREE.Vector3();
    box.getSize(size);
    const maxDim = Math.max(size.x, size.y, size.z, 1);
    const normFactor = (32 * distScale) / maxDim;

    const count = 28;
    for (let i = 0; i < count; i++) {
      const clone = template.clone(true);
      const angle = (i / count) * Math.PI * 2 + (i % 3) * 0.05;
      const dist = baseDist + ((i * 29) % Math.max(12, spreadSpan));
      const variance = 0.72 + ((i * 19) % 10) * 0.075;
      const s = normFactor * mScale * variance;
      clone.scale.set(s * (1.05 + (i % 3) * 0.12), s, s * (1.0 + ((i + 1) % 3) * 0.12));
      // Slightly sink bases (-1.2m) so custom GLB mountains blend smoothly into the terrain
      clone.position.set(Math.cos(angle) * dist, -1.2 * mScale * distScale, Math.sin(angle) * dist);
      clone.rotation.set(0, angle + (i * 1.1) % (Math.PI * 2), 0);
      group.add(clone);
    }
    return { group, disposables };
  }

  const ridgeColor =
    biome === 'gp-turf'
      ? 0x243b20
      : biome === 'desert-canyon'
        ? 0x855c3c
        : biome === 'night-tarmac'
          ? 0x161b26
          : 0x2b303a;

  const ridgeMat = new THREE.MeshStandardMaterial({
    color: ridgeColor,
    roughness: 0.92,
    metalness: 0.02,
  });
  disposables.push(ridgeMat);

  // Use a single InstancedMesh for 42 subtle perimeter hills far outside the track
  const hillGeo = new THREE.ConeGeometry(1, 1, 7);
  disposables.push(hillGeo);
  const count = 42;
  const inst = new THREE.InstancedMesh(hillGeo, ridgeMat, count);
  inst.receiveShadow = true;

  const dummy = new THREE.Object3D();
  for (let i = 0; i < count; i++) {
    const angle = (i / count) * Math.PI * 2 + (i % 3) * 0.04;
    const dist = baseDist + ((i * 37) % Math.max(16, coneSpreadSpan));
    const radius = (48 + ((i * 23) % 45)) * mScale * distScale;
    const height =
      (biome === 'studio-concrete' ? 4 + (i % 5) * 1.5 : 18 + ((i * 19) % 30)) *
      mScale *
      distScale;
    dummy.position.set(Math.cos(angle) * dist, height * 0.42 - 1, Math.sin(angle) * dist);
    dummy.rotation.set(0, angle, 0);
    dummy.scale.set(radius, height, radius * 0.78);
    dummy.updateMatrix();
    inst.setMatrixAt(i, dummy.matrix);
  }
  inst.instanceMatrix.needsUpdate = true;
  inst.computeBoundingSphere();
  group.add(inst);

  return { group, disposables };
}

export function buildTrackSceneObjects(
  config: TrackConfig,
  biome: BiomePreset,
  maxAnisotropy: number,
  mountainOptions?: MountainOptions,
): BuiltTrackResult {
  const group = new THREE.Group();
  group.name = 'ApexTrackAssembly';

  const disposables: Array<{ dispose: () => void }> = [];
  const curve = buildTrackCurve3D(config);
  const totalLength = Math.max(40, curve.getLength());
  const segments = Math.min(360, Math.max(180, Math.round(totalLength * 0.6)));
  const lut = sampleTrackLUT(curve, segments);

  const halfW = config.width * 0.5;
  const curbWidth = config.curbStyle === 'none' ? 0 : 1.15;

  let maxTrackAxis = 20;
  for (let i = 0; i < lut.length; i++) {
    const p = lut[i].position;
    maxTrackAxis = Math.max(maxTrackAxis, Math.abs(p.x), Math.abs(p.z));
  }
  const trackExtent = maxTrackAxis + halfW + curbWidth + 12;
  const surfaceMetrics = computeSurfaceMetricsForTrack(totalLength, trackExtent);

  // 1. Surrounding Terrain Plane sized dynamically from track length
  const terrainTex = createTerrainTexture(biome, maxAnisotropy, surfaceMetrics.surfaceSize);
  disposables.push(terrainTex);
  const terrainGeo = new THREE.PlaneGeometry(surfaceMetrics.surfaceSize, surfaceMetrics.surfaceSize);
  terrainGeo.rotateX(-Math.PI / 2);
  disposables.push(terrainGeo);

  const terrainMat = new THREE.MeshStandardMaterial({
    map: terrainTex,
    roughness: biome === 'night-tarmac' ? 0.48 : 0.92,
    metalness: biome === 'night-tarmac' ? 0.18 : 0.02,
  });
  disposables.push(terrainMat);

  const terrainMesh = new THREE.Mesh(terrainGeo, terrainMat);
  terrainMesh.position.y = -0.02;
  terrainMesh.receiveShadow = true;
  terrainMesh.name = 'GroundTerrain';
  group.add(terrainMesh);

  // 2. Track Embankment / Runoff Shoulder
  const shoulderGeo = buildEmbankmentGeometry(lut, halfW + curbWidth);
  disposables.push(shoulderGeo);
  const shoulderMat = new THREE.MeshStandardMaterial({
    color: biome === 'desert-canyon' ? 0x7c5b3e : biome === 'gp-turf' ? 0x454d40 : 0x262b34,
    roughness: 0.95,
    metalness: 0.02,
    side: THREE.DoubleSide,
  });
  disposables.push(shoulderMat);
  const shoulderMesh = new THREE.Mesh(shoulderGeo, shoulderMat);
  shoulderMesh.receiveShadow = true;
  group.add(shoulderMesh);

  // 3. Main Racing Asphalt Ribbon
  const asphaltTex = createAsphaltTexture(maxAnisotropy);
  const asphaltRough = createAsphaltRoughnessMap(maxAnisotropy);
  disposables.push(asphaltTex, asphaltRough);

  const roadGeo = buildRibbonGeometry(lut, -halfW, halfW, 0.08, 1, 0.085, totalLength);
  disposables.push(roadGeo);

  const roadMat = new THREE.MeshStandardMaterial({
    map: asphaltTex,
    roughnessMap: asphaltRough,
    roughness: biome === 'night-tarmac' ? 0.45 : 0.78,
    metalness: biome === 'night-tarmac' ? 0.12 : 0.04,
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  disposables.push(roadMat);

  const roadMesh = new THREE.Mesh(roadGeo, roadMat);
  roadMesh.receiveShadow = true;
  roadMesh.name = 'RaceAsphaltSurface';
  group.add(roadMesh);

  const surfaceMeshes: THREE.Mesh[] = [terrainMesh, shoulderMesh, roadMesh];

  // 4. Left & Right Apex Kerbs
  if (config.curbStyle !== 'none') {
    const curbTex = createCurbTexture(config.curbStyle, maxAnisotropy);
    disposables.push(curbTex);

    const curbMat = new THREE.MeshStandardMaterial({
      map: curbTex,
      roughness: 0.65,
      metalness: 0.05,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    disposables.push(curbMat);

    const leftCurbGeo = buildRibbonGeometry(
      lut,
      -(halfW + curbWidth),
      -halfW,
      0.1,
      1,
      0.18,
      totalLength,
    );
    const rightCurbGeo = buildRibbonGeometry(
      lut,
      halfW,
      halfW + curbWidth,
      0.1,
      1,
      0.18,
      totalLength,
    );
    disposables.push(leftCurbGeo, rightCurbGeo);

    const leftCurb = new THREE.Mesh(leftCurbGeo, curbMat);
    const rightCurb = new THREE.Mesh(rightCurbGeo, curbMat);
    leftCurb.receiveShadow = true;
    rightCurb.receiveShadow = true;
    group.add(leftCurb, rightCurb);
    surfaceMeshes.push(leftCurb, rightCurb);
  }

  // 5. Natural Horizon Perimeter Hills
  const perimeter = buildHorizonPerimeter(biome, mountainOptions, surfaceMetrics);
  group.add(perimeter.group);
  disposables.push(...perimeter.disposables);

  return {
    group,
    curve,
    lut,
    roadMesh,
    terrainMesh,
    surfaceMeshes,
    totalLength,
    surfaceSize: surfaceMetrics.surfaceSize,
    worldBoundaryRadius: surfaceMetrics.worldBoundaryRadius,
    trackExtent: surfaceMetrics.trackExtent,
    dispose: () => {
      disposables.forEach((d) => d.dispose());
    },
  };
}
