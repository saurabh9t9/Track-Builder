import * as THREE from 'three';
import type { Point2D, TrackConfig, TrackMetrics } from '../types/track';

/**
 * Resample a raw polyline by minimum point spacing so jittery freehand
 * mouse/touch movements become clean, uniformly spaced samples.
 */
export function resampleStroke(points: Point2D[], minDistance = 0.025): Point2D[] {
  if (points.length < 2) return points;
  const out: Point2D[] = [points[0]];
  let last = points[0];
  for (let i = 1; i < points.length; i++) {
    const p = points[i];
    const dx = p.x - last.x;
    const dy = p.y - last.y;
    if (Math.hypot(dx, dy) >= minDistance) {
      out.push(p);
      last = p;
    }
  }
  return out;
}

/**
 * Ramer-Douglas-Peucker simplification for closed or open polylines.
 */
function perpendicularDistance(p: Point2D, a: Point2D, b: Point2D): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return Math.hypot(p.x - a.x, p.y - a.y);
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq));
  const projX = a.x + t * dx;
  const projY = a.y + t * dy;
  return Math.hypot(p.x - projX, p.y - projY);
}

export function rdpSimplify(points: Point2D[], epsilon: number): Point2D[] {
  if (points.length < 3) return points;
  let maxDist = 0;
  let index = 0;
  const end = points.length - 1;
  for (let i = 1; i < end; i++) {
    const d = perpendicularDistance(points[i], points[0], points[end]);
    if (d > maxDist) {
      maxDist = d;
      index = i;
    }
  }
  if (maxDist > epsilon) {
    const left = rdpSimplify(points.slice(0, index + 1), epsilon);
    const right = rdpSimplify(points.slice(index), epsilon);
    return [...left.slice(0, -1), ...right];
  }
  return [points[0], points[end]];
}

/**
 * Chaikin corner-cutting pass for closed loops, producing organic racing bends.
 */
export function smoothClosedLoop(points: Point2D[], iterations = 2): Point2D[] {
  let pts = [...points];
  for (let iter = 0; iter < iterations; iter++) {
    if (pts.length < 3) break;
    const next: Point2D[] = [];
    for (let i = 0; i < pts.length; i++) {
      const p0 = pts[i];
      const p1 = pts[(i + 1) % pts.length];
      next.push({
        x: 0.75 * p0.x + 0.25 * p1.x,
        y: 0.75 * p0.y + 0.25 * p1.y,
      });
      next.push({
        x: 0.25 * p0.x + 0.75 * p1.x,
        y: 0.25 * p0.y + 0.75 * p1.y,
      });
    }
    pts = next;
  }
  return pts;
}

/**
 * Computes total polyline arc length.
 */
function polylineLength(points: Point2D[], closed = false): number {
  if (points.length < 2) return 0;
  let len = 0;
  for (let i = 1; i < points.length; i++) {
    len += Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y);
  }
  if (closed && points.length > 2) {
    len += Math.hypot(points[0].x - points[points.length - 1].x, points[0].y - points[points.length - 1].y);
  }
  return len;
}

/**
 * Uniformly resamples a closed polyline to exactly `count` evenly spaced points along arc length.
 */
function resampleClosedByArcLength(points: Point2D[], count: number): Point2D[] {
  if (points.length < 3) return points;
  const closedPts = [...points, points[0]];
  const cumDist: number[] = [0];
  for (let i = 1; i < closedPts.length; i++) {
    const d = Math.hypot(
      closedPts[i].x - closedPts[i - 1].x,
      closedPts[i].y - closedPts[i - 1].y,
    );
    cumDist.push(cumDist[i - 1] + d);
  }
  const totalLen = cumDist[cumDist.length - 1];
  if (totalLen < 1e-5) return points;

  const out: Point2D[] = [];
  let segIdx = 0;
  for (let k = 0; k < count; k++) {
    const target = (k / count) * totalLen;
    while (segIdx < cumDist.length - 2 && cumDist[segIdx + 1] < target) {
      segIdx++;
    }
    const d0 = cumDist[segIdx];
    const d1 = cumDist[segIdx + 1];
    const span = Math.max(1e-6, d1 - d0);
    const t = (target - d0) / span;
    const p0 = closedPts[segIdx];
    const p1 = closedPts[segIdx + 1];
    out.push({
      x: p0.x + (p1.x - p0.x) * t,
      y: p0.y + (p1.y - p0.y) * t,
    });
  }
  return out;
}

/**
 * Shrink-free Taubin closed-loop smoothing (lambda > 0 smooths jitter, mu < 0 restores volume).
 * Gently anchors index 0 (0.2x weight) so the start/end seam closes smoothly without sharp V-kinks
 * while keeping the track's start point and drawn scale intact.
 */
function taubinSmoothClosed(points: Point2D[], passes = 3): Point2D[] {
  let pts = [...points];
  const n = pts.length;
  if (n < 5) return pts;

  const smoothStep = (input: Point2D[], factor: number): Point2D[] => {
    const out: Point2D[] = new Array(n);
    for (let i = 0; i < n; i++) {
      const prev = input[(i - 1 + n) % n];
      const curr = input[i];
      const succ = input[(i + 1) % n];
      const avgX = 0.5 * (prev.x + succ.x);
      const avgY = 0.5 * (prev.y + succ.y);
      const weight = i === 0 ? 0.35 : 1.0;
      out[i] = {
        x: curr.x + factor * weight * (avgX - curr.x),
        y: curr.y + factor * weight * (avgY - curr.y),
      };
    }
    return out;
  };

  for (let p = 0; p < passes; p++) {
    pts = smoothStep(pts, 0.48);
    pts = smoothStep(pts, -0.45);
  }
  return pts;
}

/**
 * Takes a raw freehand stroke, preserves its exact drawn position, size, and start point,
 * trims any tail overlap past the start point, and applies shrink-free smoothing.
 */
export function processFreehandToCircuit(rawPoints: Point2D[]): Point2D[] {
  if (rawPoints.length < 4) return [];

  // Resample lightly to remove duplicate stationary points
  const pts = resampleStroke(rawPoints, 0.01);
  if (pts.length < 4) return [];

  const totalOpenLen = polylineLength(pts, false);
  if (totalOpenLen < 0.12) return [];

  // Trim trailing overlap if user drew past the start point
  const start = pts[0];
  while (pts.length > 8) {
    const tail = pts[pts.length - 1];
    if (Math.hypot(tail.x - start.x, tail.y - start.y) < 0.035) {
      pts.pop();
    } else {
      break;
    }
  }

  // Uniformly resample into 48 closed-loop control points starting at pts[0],
  // then apply shrink-free Taubin smoothing so size & start point remain exact.
  const uniform = resampleClosedByArcLength(pts, 48);
  return taubinSmoothClosed(uniform, 2);
}

/**
 * Deterministic organic elevation height along normalized track t in [0..1].
 */
export function computeTrackElevation(t: number, elevationScale: number): number {
  if (elevationScale <= 0.05) return 0;
  const angle = t * Math.PI * 2;
  // Smooth periodic waves so start/end match with C1 continuity
  const wave =
    Math.sin(angle * 2 - 0.5) * 0.55 +
    Math.cos(angle * 3 + 0.8) * 0.3 +
    Math.sin(angle + 1.2) * 0.15;
  // Normalize wave slightly above 0 so road never dips below ground plane
  return Math.max(0, (wave + 1.0) * 0.5 * elevationScale);
}

/**
 * Converts a TrackConfig into a smooth closed 3D CatmullRomCurve3.
 */
export function buildTrackCurve3D(config: TrackConfig): THREE.CatmullRomCurve3 {
  const { points, worldScale, elevationScale } = config;
  const pts3D: THREE.Vector3[] = [];
  const count = points.length;

  for (let i = 0; i < count; i++) {
    const p = points[i];
    const t = i / count;
    const y = computeTrackElevation(t, elevationScale);
    pts3D.push(new THREE.Vector3(p.x * worldScale, y, p.y * worldScale));
  }

  const curve = new THREE.CatmullRomCurve3(pts3D, true, 'centripetal', 0.5);
  return curve;
}

/**
 * Computes user-facing track metrics (length in meters, sharp corners, elevation gain).
 */
export function computeTrackMetrics(config: TrackConfig): TrackMetrics {
  if (config.points.length < 3) {
    return {
      lengthMeters: 0,
      cornerCount: 0,
      widthMeters: config.width,
      elevationGainMeters: 0,
    };
  }

  const curve = buildTrackCurve3D(config);
  const lengthMeters = Math.round(curve.getLength());

  // Count significant direction changes along 64 samples
  const samples = 64;
  let cornerCount = 0;
  let inCorner = false;
  let minY = Infinity;
  let maxY = -Infinity;

  for (let i = 0; i < samples; i++) {
    const t0 = i / samples;
    const t1 = ((i + 1) % samples) / samples;
    const pos = curve.getPointAt(t0);
    minY = Math.min(minY, pos.y);
    maxY = Math.max(maxY, pos.y);

    const tan0 = curve.getTangentAt(t0);
    const tan1 = curve.getTangentAt(t1);
    const angle = tan0.angleTo(tan1);
    if (angle > 0.16) {
      if (!inCorner) {
        cornerCount++;
        inCorner = true;
      }
    } else if (angle < 0.08) {
      inCorner = false;
    }
  }

  return {
    lengthMeters,
    cornerCount: Math.max(2, cornerCount),
    widthMeters: config.width,
    elevationGainMeters: Math.round(Math.max(0, maxY - minY)),
  };
}

/**
 * Samples N evenly spaced points on the track curve for fast closest-point queries.
 */
export interface TrackSample {
  t: number;
  position: THREE.Vector3;
  tangent: THREE.Vector3;
  right: THREE.Vector3;
}

export function sampleTrackLUT(curve: THREE.CatmullRomCurve3, segments = 240): TrackSample[] {
  const lut: TrackSample[] = [];
  const up = new THREE.Vector3(0, 1, 0);
  for (let i = 0; i < segments; i++) {
    const t = i / segments;
    const position = curve.getPointAt(t);
    const tangent = curve.getTangentAt(t).normalize();
    const right = new THREE.Vector3().crossVectors(tangent, up).normalize();
    lut.push({ t, position, tangent, right });
  }
  return lut;
}

export function findClosestTrackSample(
  pos: THREE.Vector3,
  lut: TrackSample[],
): { sample: TrackSample; index: number; distSq: number } {
  let bestIdx = 0;
  let bestDistSq = Infinity;
  for (let i = 0; i < lut.length; i++) {
    const p = lut[i].position;
    const dx = pos.x - p.x;
    const dz = pos.z - p.z;
    const dSq = dx * dx + dz * dz;
    if (dSq < bestDistSq) {
      bestDistSq = dSq;
      bestIdx = i;
    }
  }
  return { sample: lut[bestIdx], index: bestIdx, distSq: bestDistSq };
}

/**
 * Starter circuit presets for instant inspiration on the 2D canvas.
 */
export interface StarterCircuitPreset {
  id: string;
  name: string;
  points: Point2D[];
  width: number;
  elevationScale: number;
}

export const STARTER_CIRCUITS: StarterCircuitPreset[] = [
  {
    id: 'grand-prix',
    name: 'Grand Prix Loop',
    width: 14,
    elevationScale: 2.5,
    points: [
      { x: -0.65, y: 0.42 },
      { x: -0.15, y: 0.46 },
      { x: 0.48, y: 0.44 },
      { x: 0.72, y: 0.25 },
      { x: 0.68, y: -0.05 },
      { x: 0.35, y: -0.12 },
      { x: 0.18, y: -0.35 },
      { x: 0.45, y: -0.62 },
      { x: 0.1, y: -0.72 },
      { x: -0.35, y: -0.58 },
      { x: -0.55, y: -0.25 },
      { x: -0.78, y: -0.08 },
      { x: -0.8, y: 0.24 },
    ],
  },
  {
    id: 'technical-s',
    name: 'Technical Chicane',
    width: 13,
    elevationScale: 4.5,
    points: [
      { x: -0.72, y: 0.5 },
      { x: -0.2, y: 0.56 },
      { x: 0.32, y: 0.52 },
      { x: 0.68, y: 0.32 },
      { x: 0.58, y: 0.02 },
      { x: 0.2, y: 0.12 },
      { x: -0.02, y: -0.15 },
      { x: 0.38, y: -0.35 },
      { x: 0.65, y: -0.58 },
      { x: 0.12, y: -0.7 },
      { x: -0.42, y: -0.55 },
      { x: -0.35, y: -0.15 },
      { x: -0.74, y: -0.05 },
      { x: -0.82, y: 0.26 },
    ],
  },
  {
    id: 'speed-bowl',
    name: 'High-Speed Tri-Oval',
    width: 17,
    elevationScale: 1.5,
    points: [
      { x: -0.5, y: 0.52 },
      { x: 0.0, y: 0.56 },
      { x: 0.5, y: 0.52 },
      { x: 0.78, y: 0.22 },
      { x: 0.74, y: -0.24 },
      { x: 0.4, y: -0.52 },
      { x: 0.0, y: -0.44 },
      { x: -0.4, y: -0.52 },
      { x: -0.74, y: -0.24 },
      { x: -0.78, y: 0.22 },
    ],
  },
];
