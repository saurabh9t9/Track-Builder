import * as THREE from 'three';
import type { TrackSample } from '../utils/spline';

export type TrackSurfaceType = 'road' | 'curb' | 'shoulder' | 'terrain';

export interface SurfaceSample {
  height: number;
  surfaceType: TrackSurfaceType;
  distFromCenter: number;
  closestIndex: number;
  tangent: THREE.Vector3;
}

export function getEmbankmentSkirtSpread(elevationY: number): number {
  return 4.5 + Math.max(0, elevationY) * 0.65;
}

/**
 * Samples the exact continuous height (meters) of the road, curb, sloped embankment,
 * or surrounding terrain at world (x, z), matching trackBuilder.ts geometry.
 * Optional referenceY resolves crossing overpasses by preferring the surface closest to current Y.
 */
export function sampleTrackSurfaceAt(
  x: number,
  z: number,
  lut: TrackSample[],
  trackWidth: number,
  hasCurbs: boolean,
  referenceY?: number,
): SurfaceSample {
  const fallbackTan = new THREE.Vector3(0, 0, 1);
  if (!lut || lut.length === 0) {
    return {
      height: 0,
      surfaceType: 'terrain',
      distFromCenter: Infinity,
      closestIndex: 0,
      tangent: fallbackTan,
    };
  }

  const n = lut.length;
  const halfW = trackWidth * 0.5;
  const curbW = hasCurbs ? 1.15 : 0;
  const edgeW = halfW + curbW;

  let bestScore = Infinity;
  let bestDist = Infinity;
  let bestCy = 0;
  let bestIdx = 0;
  let bestU = 0;

  for (let i = 0; i < n; i++) {
    const a = lut[i].position;
    const b = lut[(i + 1) % n].position;
    const abX = b.x - a.x;
    const abZ = b.z - a.z;
    const abLenSq = abX * abX + abZ * abZ;

    let u = 0;
    if (abLenSq > 1e-6) {
      u = THREE.MathUtils.clamp(((x - a.x) * abX + (z - a.z) * abZ) / abLenSq, 0, 1);
    }

    const cx = a.x + abX * u;
    const cz = a.z + abZ * u;
    const cy = a.y + (b.y - a.y) * u;
    const dist = Math.hypot(x - cx, z - cz);

    // When referenceY is provided and the point lies within a track cross-section,
    // weight vertical proximity so upper overpasses and ground-level underpasses stay distinct.
    const outerLimit = edgeW + getEmbankmentSkirtSpread(cy);
    let score = dist;
    if (referenceY !== undefined && dist <= outerLimit) {
      score = dist * 0.25 + Math.abs(cy - referenceY) * 2.5;
    } else if (referenceY !== undefined) {
      score = dist + outerLimit;
    }

    if (score < bestScore) {
      bestScore = score;
      bestDist = dist;
      bestCy = cy;
      bestIdx = i;
      bestU = u;
    }
  }

  const t0 = lut[bestIdx].tangent;
  const t1 = lut[(bestIdx + 1) % n].tangent;
  const tangent = new THREE.Vector3().lerpVectors(t0, t1, bestU).normalize();

  const skirtSpread = getEmbankmentSkirtSpread(bestCy);
  const outerW = edgeW + skirtSpread;

  if (bestDist <= halfW) {
    return {
      height: bestCy + 0.08,
      surfaceType: 'road',
      distFromCenter: bestDist,
      closestIndex: bestIdx,
      tangent,
    };
  }
  if (hasCurbs && bestDist <= edgeW) {
    return {
      height: bestCy + 0.1,
      surfaceType: 'curb',
      distFromCenter: bestDist,
      closestIndex: bestIdx,
      tangent,
    };
  }
  if (bestDist <= outerW) {
    const alpha = THREE.MathUtils.clamp((bestDist - edgeW) / skirtSpread, 0, 1);
    const shoulderTop = Math.max(-0.02, bestCy + 0.04);
    return {
      height: THREE.MathUtils.lerp(shoulderTop, 0, alpha),
      surfaceType: 'shoulder',
      distFromCenter: bestDist,
      closestIndex: bestIdx,
      tangent,
    };
  }

  return {
    height: 0,
    surfaceType: 'terrain',
    distFromCenter: bestDist,
    closestIndex: bestIdx,
    tangent,
  };
}

export interface LocalOBB {
  offsetX: number;
  offsetZ: number;
  halfW: number;
  halfD: number;
  minY: number;
  maxY: number;
}

export interface WorldOBB {
  cx: number;
  cz: number;
  halfW: number;
  halfD: number;
  cosY: number; // cos(yaw)
  sinY: number; // sin(yaw)
  minY: number;
  maxY: number;
  instanceId: string;
}

const localBoxCache = new Map<string, LocalOBB[]>();

export function getCachedLocalColliders(assetId: string): LocalOBB[] {
  return (
    localBoxCache.get(assetId) ?? [
      { offsetX: 0, offsetZ: 0, halfW: 1.5, halfD: 1.5, minY: 0, maxY: 2 },
    ]
  );
}

/**
 * Helper: expands an XZ min/max tracker for triangle vertices & edge intersections inside [yLow, yHigh].
 */
function accumulateTriangleInBand(
  v0: THREE.Vector3,
  v1: THREE.Vector3,
  v2: THREE.Vector3,
  yLow: number,
  yHigh: number,
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number; hit: boolean },
) {
  const triMinY = Math.min(v0.y, v1.y, v2.y);
  const triMaxY = Math.max(v0.y, v1.y, v2.y);
  if (triMaxY < yLow - 1e-4 || triMinY > yHigh + 1e-4) return;

  const verts = [v0, v1, v2];
  for (const v of verts) {
    if (v.y >= yLow - 1e-4 && v.y <= yHigh + 1e-4) {
      bounds.minX = Math.min(bounds.minX, v.x);
      bounds.maxX = Math.max(bounds.maxX, v.x);
      bounds.minZ = Math.min(bounds.minZ, v.z);
      bounds.maxZ = Math.max(bounds.maxZ, v.z);
      bounds.hit = true;
    }
  }

  const edges: Array<[THREE.Vector3, THREE.Vector3]> = [
    [v0, v1],
    [v1, v2],
    [v2, v0],
  ];
  for (const planeY of [yLow, yHigh]) {
    for (const [a, b] of edges) {
      const da = a.y - planeY;
      const db = b.y - planeY;
      if ((da < 0 && db > 0) || (da > 0 && db < 0)) {
        const t = (planeY - a.y) / (b.y - a.y);
        const ix = a.x + (b.x - a.x) * t;
        const iz = a.z + (b.z - a.z) * t;
        bounds.minX = Math.min(bounds.minX, ix);
        bounds.maxX = Math.max(bounds.maxX, ix);
        bounds.minZ = Math.min(bounds.minZ, iz);
        bounds.maxZ = Math.max(bounds.maxZ, iz);
        bounds.hit = true;
      }
    }
  }
}

/**
 * Extracts solid ground-level and height-sliced local OBBs from any 3D GLB group.
 * - For overhead arches (`gantry_arch`, `footbridge`), extracts ground-level pillars so cars drive under spans.
 * - For tall/tapered assets (mountains, trees, rocks, custom GLBs), slices geometry into 5 horizontal
 *   elevation bands so sinking a mountain/rock into the terrain leaves ONLY its exposed above-ground silhouette solid!
 */
export function extractLocalColliders(assetId: string, group: THREE.Group): LocalOBB[] {
  const cached = localBoxCache.get(assetId);
  if (cached) return cached;

  group.updateMatrixWorld(true);
  const invRoot = new THREE.Matrix4().copy(group.matrixWorld).invert();
  const colliders: LocalOBB[] = [];

  // For arch/bridge structures, extract per-mesh ground-level boxes so spans stay drive-under
  const isArchLike = assetId === 'gantry_arch' || assetId === 'footbridge';

  if (isArchLike) {
    group.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        const mesh = obj as THREE.Mesh;
        if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
        const geoBox = mesh.geometry.boundingBox;
        if (!geoBox) return;

        const mat = new THREE.Matrix4().multiplyMatrices(invRoot, mesh.matrixWorld);
        const box = geoBox.clone().applyMatrix4(mat);
        if (box.min.y < 2.3) {
          const size = new THREE.Vector3();
          const center = new THREE.Vector3();
          box.getSize(size);
          box.getCenter(center);
          colliders.push({
            offsetX: center.x,
            offsetZ: center.z,
            halfW: Math.max(0.3, size.x * 0.5),
            halfD: Math.max(0.3, size.z * 0.5),
            minY: box.min.y,
            maxY: box.max.y,
          });
        }
      }
    });
  }

  if (colliders.length === 0) {
    const fullBox = new THREE.Box3();
    const meshEntries: Array<{ mesh: THREE.Mesh; mat: THREE.Matrix4 }> = [];
    group.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        const mesh = obj as THREE.Mesh;
        if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
        const geoBox = mesh.geometry.boundingBox;
        if (!geoBox) return;
        const mat = new THREE.Matrix4().multiplyMatrices(invRoot, mesh.matrixWorld);
        const box = geoBox.clone().applyMatrix4(mat);
        fullBox.union(box);
        meshEntries.push({ mesh, mat });
      }
    });

    if (meshEntries.length > 0 && !fullBox.isEmpty()) {
      const totalH = fullBox.max.y - fullBox.min.y;
      if (totalH >= 2.0) {
        // Slice geometry into 5 vertical height bands so sunk mountains / conical peaks / trees
        // collide accurately at whichever slice sits above ground!
        const numBands = 5;
        const bands = Array.from({ length: numBands }, (_, bi) => ({
          yLow: fullBox.min.y + (bi / numBands) * totalH,
          yHigh: fullBox.min.y + ((bi + 1) / numBands) * totalH,
          minX: Infinity,
          maxX: -Infinity,
          minZ: Infinity,
          maxZ: -Infinity,
          hit: false,
        }));

        const vA = new THREE.Vector3();
        const vB = new THREE.Vector3();
        const vC = new THREE.Vector3();

        for (const { mesh, mat } of meshEntries) {
          const posAttr = mesh.geometry.getAttribute('position');
          if (!posAttr) continue;
          const idx = mesh.geometry.getIndex();
          const triCount = idx ? Math.floor(idx.count / 3) : Math.floor(posAttr.count / 3);
          const stride = Math.max(1, Math.floor(triCount / 3000));

          for (let t = 0; t < triCount; t += stride) {
            const i0 = idx ? idx.getX(t * 3) : t * 3;
            const i1 = idx ? idx.getX(t * 3 + 1) : t * 3 + 1;
            const i2 = idx ? idx.getX(t * 3 + 2) : t * 3 + 2;
            vA.fromBufferAttribute(posAttr, i0).applyMatrix4(mat);
            vB.fromBufferAttribute(posAttr, i1).applyMatrix4(mat);
            vC.fromBufferAttribute(posAttr, i2).applyMatrix4(mat);

            for (const b of bands) {
              accumulateTriangleInBand(vA, vB, vC, b.yLow, b.yHigh, b);
            }
          }
        }

        for (const b of bands) {
          if (!b.hit) continue;
          const halfW = Math.max(0.35, (b.maxX - b.minX) * 0.5);
          const halfD = Math.max(0.35, (b.maxZ - b.minZ) * 0.5);
          colliders.push({
            offsetX: (b.minX + b.maxX) * 0.5,
            offsetZ: (b.minZ + b.maxZ) * 0.5,
            halfW,
            halfD,
            minY: b.yLow,
            maxY: b.yHigh,
          });
        }
      }

      if (colliders.length === 0) {
        const size = new THREE.Vector3();
        const center = new THREE.Vector3();
        fullBox.getSize(size);
        fullBox.getCenter(center);
        colliders.push({
          offsetX: center.x,
          offsetZ: center.z,
          halfW: Math.max(0.45, size.x * 0.5),
          halfD: Math.max(0.45, size.z * 0.5),
          minY: fullBox.min.y,
          maxY: fullBox.max.y,
        });
      }
    } else {
      colliders.push({
        offsetX: 0,
        offsetZ: 0,
        halfW: 1.5,
        halfD: 1.5,
        minY: 0,
        maxY: 2,
      });
    }
  }

  localBoxCache.set(assetId, colliders);
  return colliders;
}

/**
 * Converts local OBBs of a placed prop into world-space XZ oriented bounding boxes.
 */
export function buildWorldOBBs(
  instanceId: string,
  localBoxes: LocalOBB[],
  pos: [number, number, number],
  rotY: number,
  scale: [number, number, number],
): WorldOBB[] {
  const cosY = Math.cos(rotY);
  const sinY = Math.sin(rotY);
  const sx = Math.abs(scale[0]);
  const sy = Math.abs(scale[1]);
  const sz = Math.abs(scale[2]);

  return localBoxes.map((lb) => {
    const lx = lb.offsetX * sx;
    const lz = lb.offsetZ * sz;
    // Rotate local offset by yaw around Y
    const wx = pos[0] + lx * cosY + lz * sinY;
    const wz = pos[2] - lx * sinY + lz * cosY;

    return {
      cx: wx,
      cz: wz,
      halfW: lb.halfW * sx,
      halfD: lb.halfD * sz,
      cosY,
      sinY,
      minY: pos[1] + lb.minY * sy,
      maxY: pos[1] + lb.maxY * sy,
      instanceId,
    };
  });
}

/**
 * 2D Separating Axis Theorem (SAT) test between two WorldOBBs.
 * Returns the Minimum Translation Vector (pushX, pushZ) to move box A out of box B,
 * or null if separated.
 */
export function testOBBOverlap(a: WorldOBB, b: WorldOBB, padding = 0.25): [number, number] | null {
  // Check vertical overlap first
  if (a.maxY <= b.minY + 0.05 || b.maxY <= a.minY + 0.05) {
    return null;
  }

  // 4 axes: A's local X & Z, B's local X & Z
  const axes: Array<[number, number]> = [
    [a.cosY, -a.sinY],
    [a.sinY, a.cosY],
    [b.cosY, -b.sinY],
    [b.sinY, b.cosY],
  ];

  const dx = a.cx - b.cx;
  const dz = a.cz - b.cz;

  let minOverlap = Infinity;
  let bestAxisX = 1;
  let bestAxisZ = 0;

  for (const [ax, az] of axes) {
    const projDist = Math.abs(dx * ax + dz * az);

    const aAxisX_x = a.cosY;
    const aAxisX_z = -a.sinY;
    const aAxisZ_x = a.sinY;
    const aAxisZ_z = a.cosY;

    const bAxisX_x = b.cosY;
    const bAxisX_z = -b.sinY;
    const bAxisZ_x = b.sinY;
    const bAxisZ_z = b.cosY;

    const rA =
      (a.halfW + padding * 0.5) * Math.abs(aAxisX_x * ax + aAxisX_z * az) +
      (a.halfD + padding * 0.5) * Math.abs(aAxisZ_x * ax + aAxisZ_z * az);

    const rB =
      (b.halfW + padding * 0.5) * Math.abs(bAxisX_x * ax + bAxisX_z * az) +
      (b.halfD + padding * 0.5) * Math.abs(bAxisZ_x * ax + bAxisZ_z * az);

    const overlap = rA + rB - projDist;
    if (overlap <= 0) {
      return null; // Separating axis found -> no collision!
    }

    if (overlap < minOverlap) {
      minOverlap = overlap;
      // Ensure push direction moves A away from B
      const sign = dx * ax + dz * az >= 0 ? 1 : -1;
      bestAxisX = ax * sign;
      bestAxisZ = az * sign;
    }
  }

  return [bestAxisX * minOverlap, bestAxisZ * minOverlap];
}

export const WORLD_BOUNDARY_RADIUS = 450;

export interface TrackSurfaceMetrics {
  surfaceSize: number;
  worldBoundaryRadius: number;
  defaultMountainDistance: number;
  trackExtent: number;
}

/**
 * Computes 3D ground surface dimensions, playable arena bounds, and horizon ring distance
 * proportionally from the built track's length and outer spatial extent.
 */
export function computeSurfaceMetricsForTrack(
  totalLength: number,
  trackExtent: number,
): TrackSurfaceMetrics {
  const safeLength = Math.max(40, totalLength);
  const safeExtent = Math.max(30, trackExtent);
  const minPlayableHalf = safeExtent + 48;

  // Scale terrain size directly from track length while guaranteeing comfortable margin outside the circuit
  const surfaceSize = Math.round(
    THREE.MathUtils.clamp(
      Math.max(safeLength * 2.6, minPlayableHalf * 3.2),
      480,
      6400,
    ),
  );

  const worldBoundaryRadius = Math.round(
    Math.max(minPlayableHalf, surfaceSize * 0.28),
  );

  const defaultMountainDistance = Math.round(
    THREE.MathUtils.clamp(
      worldBoundaryRadius * 0.86,
      safeExtent + 32,
      surfaceSize * 0.43,
    ),
  );

  return {
    surfaceSize,
    worldBoundaryRadius,
    defaultMountainDistance,
    trackExtent: safeExtent,
  };
}

/**
 * Clamps a prop inside the playable terrain bounds and optionally resolves solid overlap
 * against all other placed props (skipped when `allowOverlap` is true for scenery blending).
 */
export function resolvePropPlacementAndBounds(
  candidatePos: [number, number, number],
  candidateRotY: number,
  candidateScale: [number, number, number],
  candidateLocalBoxes: LocalOBB[],
  otherWorldBoxes: WorldOBB[],
  minGroundY = 0,
  allowOverlap = false,
  boundaryRadius = WORLD_BOUNDARY_RADIUS,
): [number, number, number] {
  let x = candidatePos[0];
  let y = Math.max(minGroundY, candidatePos[1]);
  let z = candidatePos[2];

  // Clamp inside playable arena bounds accounting for object's own extent
  let maxHalf = 1.5;
  for (const lb of candidateLocalBoxes) {
    const ext = Math.max(
      Math.abs(lb.offsetX) + lb.halfW * Math.abs(candidateScale[0]),
      Math.abs(lb.offsetZ) + lb.halfD * Math.abs(candidateScale[2]),
    );
    maxHalf = Math.max(maxHalf, ext);
  }
  const boundLimit = Math.max(20, boundaryRadius - Math.min(80, maxHalf));

  x = THREE.MathUtils.clamp(x, -boundLimit, boundLimit);
  z = THREE.MathUtils.clamp(z, -boundLimit, boundLimit);

  if (allowOverlap || otherWorldBoxes.length === 0) {
    return [x, y, z];
  }

  // Iterative solid push-out resolution against all other placed props
  for (let iter = 0; iter < 4; iter++) {
    let moved = false;
    const candWorld = buildWorldOBBs(
      '__candidate__',
      candidateLocalBoxes,
      [x, y, z],
      candidateRotY,
      candidateScale,
    );

    for (const cBox of candWorld) {
      for (const oBox of otherWorldBoxes) {
        const mtv = testOBBOverlap(cBox, oBox, 0.35);
        if (mtv) {
          x = THREE.MathUtils.clamp(x + mtv[0], -boundLimit, boundLimit);
          z = THREE.MathUtils.clamp(z + mtv[1], -boundLimit, boundLimit);
          moved = true;
        }
      }
    }
    if (!moved) break;
  }

  return [x, y, z];
}

/**
 * Resolves solid hard collisions between the driven car (approximated as dual front/rear spheres)
 * and all placed WorldOBBs + outer world perimeter during Test-Drive mode.
 */
export function resolveCarPhysicsCollisions(
  carPos: THREE.Vector3,
  carYaw: number,
  carSpeed: number,
  worldBoxes: WorldOBB[],
  boundaryRadius = WORLD_BOUNDARY_RADIUS,
): { speed: number; yaw: number; collided: boolean } {
  let speed = carSpeed;
  let yaw = carYaw;
  let collided = false;

  const carRadius = 1.25;
  const fwdX = Math.sin(yaw);
  const fwdZ = Math.cos(yaw);
  const velX = fwdX * speed;
  const velZ = fwdZ * speed;

  // Two spheres along car chassis (front & rear bumper) for accurate rectangular car collision
  const bumperOffsets = [1.2, -1.2];

  for (let iter = 0; iter < 2; iter++) {
    for (const offset of bumperOffsets) {
      const sx = carPos.x + fwdX * offset;
      const sz = carPos.z + fwdZ * offset;

      for (const box of worldBoxes) {
        // Ignore overhead arches above car roof height (car height ~1.4m)
        if (box.minY > carPos.y + 1.55 || box.maxY < carPos.y - 0.5) continue;

        // Transform sphere center into box's local XZ space
        const dx = sx - box.cx;
        const dz = sz - box.cz;
        const localX = dx * box.cosY - dz * box.sinY;
        const localZ = dx * box.sinY + dz * box.cosY;

        // Closest point inside OBB
        const clampedX = THREE.MathUtils.clamp(localX, -box.halfW, box.halfW);
        const clampedZ = THREE.MathUtils.clamp(localZ, -box.halfD, box.halfD);

        let diffX = localX - clampedX;
        let diffZ = localZ - clampedZ;
        let distSq = diffX * diffX + diffZ * diffZ;

        if (distSq < carRadius * carRadius) {
          collided = true;
          let pushLocalX = 0;
          let pushLocalZ = 0;
          let normalLocalX = 0;
          let normalLocalZ = 0;

          if (distSq > 1e-6) {
            const dist = Math.sqrt(distSq);
            const pen = carRadius - dist;
            normalLocalX = diffX / dist;
            normalLocalZ = diffZ / dist;
            pushLocalX = normalLocalX * pen;
            pushLocalZ = normalLocalZ * pen;
          } else {
            // Center is inside box: push out toward nearest face
            const penX = box.halfW - Math.abs(localX) + carRadius;
            const penZ = box.halfD - Math.abs(localZ) + carRadius;
            if (penX < penZ) {
              normalLocalX = localX >= 0 ? 1 : -1;
              pushLocalX = normalLocalX * penX;
            } else {
              normalLocalZ = localZ >= 0 ? 1 : -1;
              pushLocalZ = normalLocalZ * penZ;
            }
          }

          // Transform push & normal back to world XZ
          const pushWorldX = pushLocalX * box.cosY + pushLocalZ * box.sinY;
          const pushWorldZ = -pushLocalX * box.sinY + pushLocalZ * box.cosY;
          const nx = normalLocalX * box.cosY + normalLocalZ * box.sinY;
          const nz = -normalLocalX * box.sinY + normalLocalZ * box.cosY;

          carPos.x += pushWorldX;
          carPos.z += pushWorldZ;

          // Hard inelastic impact + wall-slide response
          const vn = velX * nx + velZ * nz;
          if (vn < 0) {
            // Head-on vs glancing scrape
            const impactAlignment = Math.abs(fwdX * nx + fwdZ * nz);
            if (impactAlignment > 0.68 && Math.abs(speed) > 6) {
              // Solid hard crash bounce back
              speed = -speed * 0.25;
            } else {
              // Wall-scrape: damp speed & deflect steering along barrier tangent
              speed *= 0.84;
              const cross = fwdX * nz - fwdZ * nx;
              yaw += Math.sign(cross) * 0.045;
            }
          }
        }
      }
    }
  }

  // Hard outer arena perimeter wall so car never goes out of bounds
  const bound = Math.max(20, boundaryRadius - 2);
  if (Math.abs(carPos.x) > bound) {
    carPos.x = THREE.MathUtils.clamp(carPos.x, -bound, bound);
    speed *= -0.25;
    collided = true;
  }
  if (Math.abs(carPos.z) > bound) {
    carPos.z = THREE.MathUtils.clamp(carPos.z, -bound, bound);
    speed *= -0.25;
    collided = true;
  }

  return { speed, yaw, collided };
}
