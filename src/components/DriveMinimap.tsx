import React, { useMemo } from 'react';
import type { DriveTelemetry, TrackConfig } from '../types/track';
import { buildTrackCurve3D } from '../utils/spline';

interface DriveMinimapProps {
  track: TrackConfig;
  telemetry: DriveTelemetry;
}

interface MinimapGeometry {
  pathD: string;
  startTick: { x1: number; y1: number; x2: number; y2: number };
  minX: number;
  minZ: number;
  scale: number;
  offsetX: number;
  offsetY: number;
}

const VIEW_SIZE = 100;
const PADDING = 13;

export const DriveMinimap: React.FC<DriveMinimapProps> = ({ track, telemetry }) => {
  const geometry = useMemo<MinimapGeometry | null>(() => {
    if (track.points.length < 3) return null;

    const curve = buildTrackCurve3D(track);
    const segments = 128;
    const sampled: { x: number; z: number }[] = [];

    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;

    for (let i = 0; i < segments; i++) {
      const p = curve.getPointAt(i / segments);
      sampled.push({ x: p.x, z: p.z });
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.z < minZ) minZ = p.z;
      if (p.z > maxZ) maxZ = p.z;
    }

    const spanX = Math.max(10, maxX - minX);
    const spanZ = Math.max(10, maxZ - minZ);
    const usable = VIEW_SIZE - PADDING * 2;
    const scale = usable / Math.max(spanX, spanZ);
    const offsetX = PADDING + (usable - spanX * scale) * 0.5;
    const offsetY = PADDING + (usable - spanZ * scale) * 0.5;

    const toSvg = (wx: number, wz: number) => ({
      x: offsetX + (wx - minX) * scale,
      y: offsetY + (wz - minZ) * scale,
    });

    const parts: string[] = [];
    for (let i = 0; i < sampled.length; i++) {
      const pt = toSvg(sampled[i].x, sampled[i].z);
      parts.push(`${i === 0 ? 'M' : 'L'}${pt.x.toFixed(2)},${pt.y.toFixed(2)}`);
    }
    parts.push('Z');

    // Start/finish perpendicular tick at t = 0
    const startPt3D = curve.getPointAt(0);
    const startTan3D = curve.getTangentAt(0).normalize();
    const startSvg = toSvg(startPt3D.x, startPt3D.z);
    // Perpendicular to (tan.x, tan.z) in 2D map space
    const nx = -startTan3D.z;
    const ny = startTan3D.x;
    const tickHalf = 4.6;

    return {
      pathD: parts.join(' '),
      startTick: {
        x1: startSvg.x - nx * tickHalf,
        y1: startSvg.y - ny * tickHalf,
        x2: startSvg.x + nx * tickHalf,
        y2: startSvg.y + ny * tickHalf,
      },
      minX,
      minZ,
      scale,
      offsetX,
      offsetY,
    };
  }, [track]);

  if (!geometry) return null;

  const rawX = geometry.offsetX + (telemetry.playerX - geometry.minX) * geometry.scale;
  const rawY = geometry.offsetY + (telemetry.playerZ - geometry.minZ) * geometry.scale;
  const clampedX = Math.max(5, Math.min(VIEW_SIZE - 5, rawX));
  const clampedY = Math.max(5, Math.min(VIEW_SIZE - 5, rawY));
  const isOutOfBounds = Math.abs(rawX - clampedX) > 0.5 || Math.abs(rawY - clampedY) > 0.5;

  // Map 3D yaw (0 => +Z, pi/2 => +X) to SVG angle (0 deg => up / -Y)
  const arrowDeg =
    (Math.atan2(Math.sin(telemetry.playerYaw), -Math.cos(telemetry.playerYaw)) * 180) / Math.PI;

  return (
    <div
      className="pointer-events-none fixed top-12 right-2 sm:top-14 sm:right-3 md:top-auto md:bottom-4 md:right-4 z-20 w-[94px] h-[94px] sm:w-[116px] sm:h-[116px] md:w-[138px] md:h-[138px] rounded-2xl glass-panel p-1.5 landscape-minimap"
      aria-label="Circuit Minimap"
    >
      <svg
        viewBox={`0 0 ${VIEW_SIZE} ${VIEW_SIZE}`}
        className="w-full h-full overflow-visible"
        role="img"
        aria-label="Circuit spline minimap"
      >
        {/* Outer track halo */}
        <path
          d={geometry.pathD}
          fill="none"
          stroke="rgba(255, 255, 255, 0.14)"
          strokeWidth={6.5}
          strokeLinejoin="round"
          strokeLinecap="round"
        />
        {/* Asphalt circuit spline */}
        <path
          d={geometry.pathD}
          fill="none"
          stroke="#cbd5e1"
          strokeWidth={3.1}
          strokeLinejoin="round"
          strokeLinecap="round"
        />
        {/* Start / Finish gate marker */}
        <line
          x1={geometry.startTick.x1}
          y1={geometry.startTick.y1}
          x2={geometry.startTick.x2}
          y2={geometry.startTick.y2}
          stroke="#FF3B2F"
          strokeWidth={2.4}
          strokeLinecap="round"
        />

        {/* Player live position & heading chevron */}
        <g transform={`translate(${clampedX.toFixed(2)}, ${clampedY.toFixed(2)})`}>
          <circle
            r={isOutOfBounds ? 5.2 : 6.2}
            fill={telemetry.onTrack ? 'rgba(249, 115, 22, 0.28)' : 'rgba(56, 189, 248, 0.28)'}
          />
          <g transform={`rotate(${arrowDeg.toFixed(1)})`}>
            <polygon
              points="0,-5.4 4.1,4.2 0,2.1 -4.1,4.2"
              fill={telemetry.onTrack ? '#F97316' : '#38BDF8'}
              stroke="#ffffff"
              strokeWidth={1.1}
              strokeLinejoin="round"
            />
          </g>
        </g>
      </svg>
    </div>
  );
};
