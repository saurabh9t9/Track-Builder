import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  ChevronLeft,
  ChevronRight,
  FolderKanban,
  Hand,
  LocateFixed,
  Mountain,
  PenTool,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Upload,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { CurbStyle, Point2D, TrackConfig } from '../types/track';
import {
  buildTrackCurve3D,
  computeTrackMetrics,
  processFreehandToCircuit,
  STARTER_CIRCUITS,
} from '../utils/spline';

interface DrawCanvas2DProps {
  track: TrackConfig;
  savedCount: number;
  customCount?: number;
  onImportAssets: (files: FileList) => Promise<void>;
  onOpenSaved: () => void;
  onChangeTrack: (next: TrackConfig) => void;
  onEnter3D: () => void;
}

interface CanvasView {
  cx: number;
  cy: number;
  zoom: number;
}

const MIN_ZOOM_LEVEL = -300;
const MAX_ZOOM_LEVEL = 500;

// Smooth C1-continuous scale mapping:
// +100% -> 1.0x, +500% -> 5.0x, 0% -> 0.5x, -300% -> 0.2x (5x zoomed out)
function scaleFromLevel(level: number): number {
  const clamped = Math.max(MIN_ZOOM_LEVEL, Math.min(MAX_ZOOM_LEVEL, level));
  if (clamped >= 100) return clamped / 100;
  return 1 / (1 + (100 - clamped) / 100);
}

function levelFromScale(scale: number): number {
  if (scale >= 1) return Math.min(MAX_ZOOM_LEVEL, scale * 100);
  return Math.max(MIN_ZOOM_LEVEL, 200 - 100 / Math.max(0.05, scale));
}

const MIN_ZOOM = scaleFromLevel(MIN_ZOOM_LEVEL);
const MAX_ZOOM = scaleFromLevel(MAX_ZOOM_LEVEL);

function clampZoom(z: number): number {
  return Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, z));
}

export const DrawCanvas2D: React.FC<DrawCanvas2DProps> = ({
  track,
  savedCount,
  customCount = 0,
  onImportAssets,
  onOpenSaved,
  onChangeTrack,
  onEnter3D,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const assetInputRef = useRef<HTMLInputElement>(null);

  const [toolMode, setToolMode] = useState<'draw' | 'pan'>('draw');
  const [view, setView] = useState<CanvasView>({ cx: 0, cy: 0, zoom: 1 });
  const viewRef = useRef<CanvasView>({ cx: 0, cy: 0, zoom: 1 });

  const [isDrawing, setIsDrawing] = useState(false);
  const isDrawingRef = useRef(false);
  const [isPanning, setIsPanning] = useState(false);

  const rawStrokeRef = useRef<Point2D[]>([]);
  const [liveStroke, setLiveStroke] = useState<Point2D[]>([]);
  const [isDockOpen, setIsDockOpen] = useState(false);
  const [showPresets, setShowPresets] = useState(false);
  const [showTrackTune, setShowTrackTune] = useState(false);
  const [shortHint, setShortHint] = useState(false);

  // Active pointer tracking for 1-finger draw/pan + 2-finger pinch-zoom & pan
  const activePointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const panDragRef = useRef<{ pointerId: number; lastX: number; lastY: number } | null>(null);
  const pinchRef = useRef<{ dist: number; midX: number; midY: number } | null>(null);
  const spacePressedRef = useRef(false);

  const hasValidTrack = track.points.length >= 4;
  const metrics = hasValidTrack ? computeTrackMetrics(track) : null;

  const commitView = useCallback((next: CanvasView) => {
    const clamped: CanvasView = {
      cx: Math.max(-15, Math.min(15, next.cx)),
      cy: Math.max(-15, Math.min(15, next.cy)),
      zoom: clampZoom(next.zoom),
    };
    viewRef.current = clamped;
    setView(clamped);
  }, []);

  // Convert client pointer position to normalized drafting-board coordinates
  // respecting current canvas pan (cx, cy) and zoom.
  const clientToNormalized = useCallback((clientX: number, clientY: number): Point2D => {
    const canvas = canvasRef.current;
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    const minDim = Math.min(rect.width, rect.height);
    const baseScale = Math.max(1, minDim * 0.44);
    const v = viewRef.current;
    const scale = baseScale * v.zoom;
    const px = clientX - rect.left;
    const py = clientY - rect.top;
    return {
      x: v.cx + (px - rect.width * 0.5) / scale,
      y: v.cy + (py - rect.height * 0.5) / scale,
    };
  }, []);

  // Zoom smoothly anchored around a screen pixel (relative to canvas top-left)
  const zoomAtLocalPoint = useCallback(
    (factor: number, localX: number, localY: number) => {
      const container = containerRef.current;
      if (!container) return;
      const width = container.clientWidth;
      const height = container.clientHeight;
      if (width === 0 || height === 0) return;

      const baseScale = Math.max(1, Math.min(width, height) * 0.44);
      const oldV = viewRef.current;
      const oldScale = baseScale * oldV.zoom;
      const nextZoom = clampZoom(oldV.zoom * factor);
      const newScale = baseScale * nextZoom;

      const anchorWX = oldV.cx + (localX - width * 0.5) / oldScale;
      const anchorWY = oldV.cy + (localY - height * 0.5) / oldScale;

      commitView({
        cx: anchorWX - (localX - width * 0.5) / newScale,
        cy: anchorWY - (localY - height * 0.5) / newScale,
        zoom: nextZoom,
      });
    },
    [commitView],
  );

  // Pan by screen pixel delta
  const panByPixels = useCallback(
    (dx: number, dy: number) => {
      const container = containerRef.current;
      if (!container) return;
      const width = container.clientWidth;
      const height = container.clientHeight;
      if (width === 0 || height === 0) return;

      const baseScale = Math.max(1, Math.min(width, height) * 0.44);
      const v = viewRef.current;
      const scale = baseScale * v.zoom;
      commitView({
        cx: v.cx - dx / scale,
        cy: v.cy - dy / scale,
        zoom: v.zoom,
      });
    },
    [commitView],
  );

  // Fit current circuit cleanly inside viewport, or reset view to origin 100%
  const fitOrResetView = useCallback(
    (targetTrack: TrackConfig = track) => {
      const container = containerRef.current;
      if (!container || targetTrack.points.length < 4) {
        commitView({ cx: 0, cy: 0, zoom: 1 });
        return;
      }

      const width = container.clientWidth;
      const height = container.clientHeight;
      if (width === 0 || height === 0) {
        commitView({ cx: 0, cy: 0, zoom: 1 });
        return;
      }

      const sizeFactor = targetTrack.worldScale / 110;
      let meanX = 0;
      let meanY = 0;
      for (const p of targetTrack.points) {
        meanX += p.x;
        meanY += p.y;
      }
      meanX /= targetTrack.points.length;
      meanY /= targetTrack.points.length;

      let minX = Infinity;
      let maxX = -Infinity;
      let minY = Infinity;
      let maxY = -Infinity;
      for (const p of targetTrack.points) {
        const sx = meanX + (p.x - meanX) * sizeFactor;
        const sy = meanY + (p.y - meanY) * sizeFactor;
        if (sx < minX) minX = sx;
        if (sx > maxX) maxX = sx;
        if (sy < minY) minY = sy;
        if (sy > maxY) maxY = sy;
      }

      const spanX = Math.max(0.25, maxX - minX);
      const spanY = Math.max(0.25, maxY - minY);
      const baseScale = Math.max(1, Math.min(width, height) * 0.44);
      const fitZoomX = (width * 0.72) / (spanX * baseScale);
      const fitZoomY = (height * 0.72) / (spanY * baseScale);

      commitView({
        cx: (minX + maxX) * 0.5,
        cy: (minY + maxY) * 0.5,
        zoom: clampZoom(Math.min(fitZoomX, fitZoomY, 2.5)),
      });
    },
    [track, commitView],
  );

  // Auto-fit once on mount if returning from 3D with an existing track
  const didAutoFitRef = useRef(false);
  useEffect(() => {
    if (!didAutoFitRef.current && track.points.length >= 4) {
      didAutoFitRef.current = true;
      fitOrResetView(track);
    }
  }, [track, fitOrResetView]);

  // Draw the 2D drafting board + spline preview
  const renderCanvas = useCallback(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const width = container.clientWidth;
    const height = container.clientHeight;
    if (width === 0 || height === 0) return;

    if (canvas.width !== Math.round(width * dpr) || canvas.height !== Math.round(height * dpr)) {
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.save();
    ctx.scale(dpr, dpr);

    // 1. Deep warm carbon drafting background
    ctx.fillStyle = '#090A0E';
    ctx.fillRect(0, 0, width, height);

    const baseScale = Math.max(1, Math.min(width, height) * 0.44);
    const scale = baseScale * view.zoom;
    const halfW = width * 0.5;
    const halfH = height * 0.5;

    const toPx = (p: Point2D) => ({
      x: halfW + (p.x - view.cx) * scale,
      y: halfH + (p.y - view.cy) * scale,
    });

    // 2. Infinite Moving & Zooming Drafting Grid
    const worldStep =
      view.zoom < 0.3 ? 1.0 : view.zoom < 0.55 ? 0.5 : view.zoom > 2.2 ? 0.125 : 0.25;
    const minWX = view.cx - halfW / scale;
    const maxWX = view.cx + halfW / scale;
    const minWY = view.cy - halfH / scale;
    const maxWY = view.cy + halfH / scale;

    ctx.lineWidth = 1;
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.045)';
    ctx.beginPath();
    const startGX = Math.floor(minWX / worldStep) * worldStep;
    for (let gx = startGX; gx <= maxWX; gx += worldStep) {
      const px = halfW + (gx - view.cx) * scale;
      ctx.moveTo(px, 0);
      ctx.lineTo(px, height);
    }
    const startGY = Math.floor(minWY / worldStep) * worldStep;
    for (let gy = startGY; gy <= maxWY; gy += worldStep) {
      const py = halfH + (gy - view.cy) * scale;
      ctx.moveTo(0, py);
      ctx.lineTo(width, py);
    }
    ctx.stroke();

    // Major origin crosshairs (world 0, 0)
    const originPx = toPx({ x: 0, y: 0 });
    ctx.strokeStyle = 'rgba(249, 115, 22, 0.18)';
    ctx.beginPath();
    if (originPx.x >= -2 && originPx.x <= width + 2) {
      ctx.moveTo(originPx.x, 0);
      ctx.lineTo(originPx.x, height);
    }
    if (originPx.y >= -2 && originPx.y <= height + 2) {
      ctx.moveTo(0, originPx.y);
      ctx.lineTo(width, originPx.y);
    }
    ctx.stroke();

    // Subtle world origin scale ring
    ctx.strokeStyle = 'rgba(249, 115, 22, 0.12)';
    ctx.setLineDash([6, 8]);
    ctx.beginPath();
    ctx.arc(originPx.x, originPx.y, scale * 0.78, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);

    // 3. If user is actively drawing a freehand stroke
    if (liveStroke.length > 1) {
      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      // Outer road preview aura
      ctx.strokeStyle = 'rgba(245, 158, 11, 0.22)';
      ctx.lineWidth = Math.max(6, (track.width / 14) * 20 * view.zoom);
      ctx.beginPath();
      const first = toPx(liveStroke[0]);
      ctx.moveTo(first.x, first.y);
      for (let i = 1; i < liveStroke.length; i++) {
        const pt = toPx(liveStroke[i]);
        ctx.lineTo(pt.x, pt.y);
      }
      ctx.stroke();

      // Core smooth quadratic freehand trace line
      ctx.beginPath();
      ctx.moveTo(first.x, first.y);
      for (let i = 1; i < liveStroke.length - 1; i++) {
        const curr = toPx(liveStroke[i]);
        const next = toPx(liveStroke[i + 1]);
        const mx = (curr.x + next.x) * 0.5;
        const my = (curr.y + next.y) * 0.5;
        ctx.quadraticCurveTo(curr.x, curr.y, mx, my);
      }
      const last = toPx(liveStroke[liveStroke.length - 1]);
      ctx.lineTo(last.x, last.y);
      ctx.strokeStyle = '#F59E0B';
      ctx.lineWidth = 3.5;
      ctx.stroke();

      // Dashed auto-close indicator back to start point
      ctx.strokeStyle = 'rgba(248, 250, 252, 0.5)';
      ctx.lineWidth = 2;
      ctx.setLineDash([6, 6]);
      ctx.beginPath();
      ctx.moveTo(last.x, last.y);
      ctx.lineTo(first.x, first.y);
      ctx.stroke();
      ctx.setLineDash([]);

      // Start anchor dot
      ctx.fillStyle = '#EF4444';
      ctx.beginPath();
      ctx.arc(first.x, first.y, 7, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#F8FAFC';
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.restore();
    } else if (track.points.length >= 4) {
      // 4. Render smoothed closed circuit spline preview at exact drawn position & manual size scale
      const curve = buildTrackCurve3D({ ...track, elevationScale: 0 });
      const samples = 220;
      const sizeFactor = track.worldScale / 110;
      const roadPxWidth = Math.max(4, (track.width / 14) * (scale * 0.14));

      // Compute centroid in normalized space so manual Size scales uniformly keeping shape
      let meanX = 0;
      let meanY = 0;
      for (const p of track.points) {
        meanX += p.x;
        meanY += p.y;
      }
      meanX /= track.points.length;
      meanY /= track.points.length;

      const toScaledPx = (wx: number, wz: number) => {
        const nx = wx / track.worldScale;
        const ny = wz / track.worldScale;
        const sx = meanX + (nx - meanX) * sizeFactor;
        const sy = meanY + (ny - meanY) * sizeFactor;
        return toPx({ x: sx, y: sy });
      };

      const drawSplinePath = () => {
        ctx.beginPath();
        for (let i = 0; i <= samples; i++) {
          const p3 = curve.getPointAt(i / samples);
          const pt = toScaledPx(p3.x, p3.z);
          if (i === 0) ctx.moveTo(pt.x, pt.y);
          else ctx.lineTo(pt.x, pt.y);
        }
        ctx.closePath();
      };

      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      // Kerb outer rim
      if (track.curbStyle !== 'none') {
        drawSplinePath();
        ctx.strokeStyle =
          track.curbStyle === 'blue-white'
            ? '#2563EB'
            : track.curbStyle === 'yellow-black'
              ? '#EAB308'
              : '#DC2626';
        ctx.lineWidth = roadPxWidth + Math.max(3, 6 * view.zoom);
        ctx.stroke();
      }

      // Asphalt surface
      drawSplinePath();
      ctx.strokeStyle = '#252A34';
      ctx.lineWidth = roadPxWidth;
      ctx.stroke();

      // Inner racing centerline
      drawSplinePath();
      ctx.strokeStyle = 'rgba(248, 250, 252, 0.35)';
      ctx.lineWidth = 1.5;
      ctx.setLineDash([8, 8]);
      ctx.stroke();
      ctx.setLineDash([]);

      // Start/Finish gate perpendicular bar + direction arrow at exact start point
      const p0 = curve.getPointAt(0);
      const t0 = curve.getTangentAt(0).normalize();
      const nx = -t0.z;
      const nz = t0.x;
      const startPx = toScaledPx(p0.x, p0.z);
      const halfBar = roadPxWidth * 0.62;

      ctx.strokeStyle = '#EF4444';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(startPx.x - nx * halfBar, startPx.y - nz * halfBar);
      ctx.lineTo(startPx.x + nx * halfBar, startPx.y + nz * halfBar);
      ctx.stroke();

      // Forward direction chevron ahead of start
      const pAhead = curve.getPointAt(0.025);
      const aheadPx = toScaledPx(pAhead.x, pAhead.z);
      const angle = Math.atan2(t0.z, t0.x);
      ctx.save();
      ctx.translate(aheadPx.x, aheadPx.y);
      ctx.rotate(angle);
      ctx.fillStyle = '#F59E0B';
      ctx.beginPath();
      ctx.moveTo(8, 0);
      ctx.lineTo(-5, -5);
      ctx.lineTo(-5, 5);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }

    ctx.restore();
  }, [liveStroke, track, view]);

  useEffect(() => {
    renderCanvas();
  }, [renderCanvas]);

  useEffect(() => {
    const onResize = () => renderCanvas();
    window.addEventListener('resize', onResize);
    const el = containerRef.current;
    let observer: ResizeObserver | null = null;
    if (el && typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(() => renderCanvas());
      observer.observe(el);
    }
    return () => {
      window.removeEventListener('resize', onResize);
      observer?.disconnect();
    };
  }, [renderCanvas]);

  // Native non-passive wheel zoom + Space key temporary pan
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = canvas.getBoundingClientRect();
      const localX = e.clientX - rect.left;
      const localY = e.clientY - rect.top;
      // Smooth exponential wheel zoom (works well for both mouse notches & trackpad)
      const delta = Math.max(-180, Math.min(180, e.deltaY));
      const factor = Math.exp(-delta * 0.0018);
      zoomAtLocalPoint(factor, localX, localY);
    };
    canvas.addEventListener('wheel', onWheel, { passive: false });

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code === 'Space') spacePressedRef.current = true;
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') spacePressedRef.current = false;
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      canvas.removeEventListener('wheel', onWheel);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [zoomAtLocalPoint]);

  const finishStroke = useCallback(() => {
    if (!isDrawingRef.current) return;
    isDrawingRef.current = false;
    setIsDrawing(false);
    const processed = processFreehandToCircuit(rawStrokeRef.current);
    setLiveStroke([]);
    rawStrokeRef.current = [];
    if (processed.length >= 4) {
      setShortHint(false);
      onChangeTrack({
        ...track,
        points: processed,
        worldScale: 110,
        closed: true,
      });
    } else {
      setShortHint(true);
      window.setTimeout(() => setShortHint(false), 2200);
    }
  }, [onChangeTrack, track]);

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore synthetic pointer capture issues
    }
    activePointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    setShowPresets(false);
    setShowTrackTune(false);

    // 2+ fingers active => switch immediately to pinch-to-zoom + 2-finger pan
    if (activePointersRef.current.size >= 2) {
      if (isDrawingRef.current) {
        isDrawingRef.current = false;
        setIsDrawing(false);
        setLiveStroke([]);
        rawStrokeRef.current = [];
      }
      panDragRef.current = null;
      const pts = Array.from(activePointersRef.current.values());
      const dist = Math.max(10, Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y));
      pinchRef.current = {
        dist,
        midX: (pts[0].x + pts[1].x) * 0.5,
        midY: (pts[0].y + pts[1].y) * 0.5,
      };
      setIsPanning(true);
      return;
    }

    // Single pointer: pan if Move mode, middle/right mouse button, or Space held
    const wantsPan =
      toolMode === 'pan' ||
      spacePressedRef.current ||
      (e.pointerType === 'mouse' && (e.button === 1 || e.button === 2));

    if (wantsPan) {
      panDragRef.current = { pointerId: e.pointerId, lastX: e.clientX, lastY: e.clientY };
      setIsPanning(true);
      return;
    }

    if (e.button !== 0 && e.pointerType === 'mouse') return;

    const pt = clientToNormalized(e.clientX, e.clientY);
    rawStrokeRef.current = [pt];
    setLiveStroke([pt]);
    isDrawingRef.current = true;
    setIsDrawing(true);
    setShortHint(false);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (activePointersRef.current.has(e.pointerId)) {
      activePointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    }

    // 2-finger pinch zoom + pan
    if (activePointersRef.current.size >= 2 && pinchRef.current && canvasRef.current) {
      const pts = Array.from(activePointersRef.current.values());
      const dist = Math.max(10, Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y));
      const midX = (pts[0].x + pts[1].x) * 0.5;
      const midY = (pts[0].y + pts[1].y) * 0.5;

      const dx = midX - pinchRef.current.midX;
      const dy = midY - pinchRef.current.midY;
      if (Math.abs(dx) > 0.2 || Math.abs(dy) > 0.2) {
        panByPixels(dx, dy);
      }

      const factor = dist / pinchRef.current.dist;
      if (Math.abs(factor - 1) > 0.005) {
        const rect = canvasRef.current.getBoundingClientRect();
        zoomAtLocalPoint(factor, midX - rect.left, midY - rect.top);
      }

      pinchRef.current = { dist, midX, midY };
      return;
    }

    // 1-finger or mouse pan
    if (panDragRef.current && panDragRef.current.pointerId === e.pointerId) {
      const dx = e.clientX - panDragRef.current.lastX;
      const dy = e.clientY - panDragRef.current.lastY;
      panDragRef.current.lastX = e.clientX;
      panDragRef.current.lastY = e.clientY;
      panByPixels(dx, dy);
      return;
    }

    // Freehand drawing
    if (!isDrawingRef.current) return;
    const pt = clientToNormalized(e.clientX, e.clientY);
    const prev = rawStrokeRef.current[rawStrokeRef.current.length - 1];
    const minDist = Math.max(0.002, 0.006 / Math.max(1, viewRef.current.zoom));
    if (!prev || Math.hypot(pt.x - prev.x, pt.y - prev.y) > minDist) {
      rawStrokeRef.current.push(pt);
      setLiveStroke([...rawStrokeRef.current]);
    }
  };

  const handlePointerUpOrCancel = (e: React.PointerEvent<HTMLCanvasElement>) => {
    activePointersRef.current.delete(e.pointerId);
    if (activePointersRef.current.size < 2) {
      pinchRef.current = null;
    }
    if (panDragRef.current?.pointerId === e.pointerId) {
      panDragRef.current = null;
    }
    if (activePointersRef.current.size === 0) {
      setIsPanning(false);
    }
    if (isDrawingRef.current && activePointersRef.current.size === 0) {
      finishStroke();
    }
  };

  const handleClear = () => {
    isDrawingRef.current = false;
    setIsDrawing(false);
    setLiveStroke([]);
    rawStrokeRef.current = [];
    onChangeTrack({
      ...track,
      points: [],
    });
  };

  const handleApplyPreset = (presetId: string) => {
    const found = STARTER_CIRCUITS.find((p) => p.id === presetId);
    if (!found) return;
    const nextTrack: TrackConfig = {
      ...track,
      points: found.points,
      width: found.width,
      elevationScale: found.elevationScale,
      closed: true,
    };
    onChangeTrack(nextTrack);
    fitOrResetView(nextTrack);
    setShowPresets(false);
  };

  const zoomAtCenter = (factor: number) => {
    const container = containerRef.current;
    if (!container) return;
    zoomAtLocalPoint(factor, container.clientWidth * 0.5, container.clientHeight * 0.5);
  };

  const curbOptions: { id: CurbStyle; label: string }[] = [
    { id: 'red-white', label: 'GP Red' },
    { id: 'blue-white', label: 'Apex Blue' },
    { id: 'yellow-black', label: 'Street Gold' },
    { id: 'none', label: 'Clean Edge' },
  ];

  return (
    <div className="relative w-full h-full min-h-0 overflow-hidden bg-[#090A0E]">
      {/* Full-Bleed Drawing Surface */}
      <div ref={containerRef} className="relative w-full h-full min-h-0 overflow-hidden">
        <canvas
          ref={canvasRef}
          onContextMenu={(e) => e.preventDefault()}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUpOrCancel}
          onPointerCancel={handlePointerUpOrCancel}
          className={`absolute inset-0 w-full h-full block touch-none ${
            isPanning
              ? 'cursor-grabbing'
              : toolMode === 'pan'
                ? 'cursor-grab'
                : 'cursor-crosshair'
          }`}
        />

        {/* Minimal Empty State Hint (pointer-events-none so user can draw right over it) */}
        {!hasValidTrack && !isDrawing && (
          <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center px-4 text-center">
            <div className="rounded-xl glass-panel-2d px-3 py-1.5">
              <p className="font-display text-xs sm:text-sm font-bold tracking-tight text-white">
                {shortHint ? 'Draw a Bigger Loop' : 'Draw Your Circuit'}
              </p>
              <p className="mt-0.5 text-[10px] sm:text-[11px] text-slate-300">
                {shortHint
                  ? 'Drag a continuous loop & release'
                  : 'Sketch loop · Scroll/pinch zoom · 2-finger pan'}
              </p>
            </div>
          </div>
        )}

        {/* Compact Top-Left Live Track Telemetry Strip (below top-left brand chip) */}
        {hasValidTrack && metrics && (
          <div className="pointer-events-none fixed top-9 left-1.5 sm:top-10 sm:left-2.5 flex items-center gap-1.5 rounded-lg glass-panel-2d px-2 py-0.5 text-[10px] sm:text-[11px]">
            <div>
              <span className="text-slate-400">Len </span>
              <span className="font-mono-num font-semibold text-white">
                {metrics.lengthMeters}m
              </span>
            </div>
            <span className="text-orange-500/40" aria-hidden="true">·</span>
            <div>
              <span className="text-slate-400">Turns </span>
              <span className="font-mono-num font-semibold text-orange-400">
                {metrics.cornerCount}
              </span>
            </div>
            <span className="hidden sm:inline text-orange-500/40" aria-hidden="true">·</span>
            <div className="hidden sm:block">
              <span className="text-slate-400">W </span>
              <span className="font-mono-num font-semibold text-[#38BDF8]">
                {track.width}m
              </span>
            </div>
          </div>
        )}

        {/* Single Compact Top-Right Canvas Nav (Draw | Move + Zoom + Fit) */}
        <div className="fixed top-1.5 right-1.5 sm:top-2 sm:right-2.5 z-20 flex items-center gap-0.5 rounded-xl glass-panel-2d p-0.5">
          <button
            type="button"
            onClick={() => setToolMode('draw')}
            className={`inline-flex items-center gap-1 rounded-lg px-1.5 sm:px-2 py-1 text-[10px] sm:text-[11px] font-semibold transition-colors min-h-[26px] whitespace-nowrap ${
              toolMode === 'draw'
                ? 'cta-motorsport'
                : 'text-slate-300 hover:text-white'
            }`}
            title="Draw Track Mode"
          >
            <PenTool className="w-3 h-3" />
            <span>Draw</span>
          </button>
          <button
            type="button"
            onClick={() => setToolMode('pan')}
            className={`inline-flex items-center gap-1 rounded-lg px-1.5 sm:px-2 py-1 text-[10px] sm:text-[11px] font-semibold transition-colors min-h-[26px] whitespace-nowrap ${
              toolMode === 'pan'
                ? 'cta-motorsport'
                : 'text-slate-300 hover:text-white'
            }`}
            title="Move / Pan Canvas"
          >
            <Hand className="w-3 h-3" />
            <span>Move</span>
          </button>

          <div className="h-3.5 w-px bg-orange-500/25 mx-0.5" />

          <button
            type="button"
            onClick={() => zoomAtCenter(1 / 1.25)}
            disabled={view.zoom <= MIN_ZOOM + 0.002}
            className="rounded-lg p-1 text-slate-200 hover:bg-white/10 disabled:opacity-35 min-h-[26px] min-w-[24px] flex items-center justify-center"
            title="Zoom Out (min -300%)"
            aria-label="Zoom Out"
          >
            <ZoomOut className="w-3 h-3" />
          </button>
          <button
            type="button"
            onClick={() => fitOrResetView()}
            className="px-1 py-0.5 font-mono-num text-[10px] font-medium text-slate-100 hover:text-orange-400 min-h-[26px] min-w-[38px] text-center"
            title="Reset / Fit View (-300% to +500%)"
          >
            {Math.round(levelFromScale(view.zoom))}%
          </button>
          <button
            type="button"
            onClick={() => zoomAtCenter(1.25)}
            disabled={view.zoom >= MAX_ZOOM - 0.002}
            className="rounded-lg p-1 text-slate-200 hover:bg-white/10 disabled:opacity-35 min-h-[26px] min-w-[24px] flex items-center justify-center"
            title="Zoom In (max +500%)"
            aria-label="Zoom In"
          >
            <ZoomIn className="w-3 h-3" />
          </button>
          <button
            type="button"
            onClick={() => fitOrResetView()}
            className="rounded-lg p-1 text-[#38BDF8] hover:bg-white/10 min-h-[26px] min-w-[24px] flex items-center justify-center"
            title={hasValidTrack ? 'Center & Fit Track' : 'Reset Canvas View'}
            aria-label="Center and Fit View"
          >
            <LocateFixed className="w-3 h-3" />
          </button>
        </div>

        {/* Slim Left Scrollable Tune Drawer (Anchored right beside left vertical rail) */}
        {showTrackTune && (
          <aside className="fixed left-[64px] sm:left-[70px] bottom-1.5 sm:bottom-2 z-30 w-[196px] sm:w-[218px] max-h-[calc(100dvh-68px)] rounded-xl glass-panel-2d flex flex-col overflow-hidden">
            <div className="flex items-center justify-between px-2.5 py-1.5 border-b border-orange-500/25 shrink-0">
              <span className="font-display text-[11px] font-bold text-white">
                Track <span className="text-[#FF3B2F]">Tune</span>
              </span>
              <button
                type="button"
                onClick={() => setShowTrackTune(false)}
                className="rounded p-0.5 text-slate-400 hover:text-white flex items-center justify-center"
                aria-label="Close track tune"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto thin-scrollbar p-2 space-y-2 text-[10px] sm:text-[11px]">
              <label className="block space-y-0.5 text-slate-300">
                <div className="flex items-center justify-between">
                  <span>Track Size</span>
                  <span className="font-mono-num text-orange-400">
                    {(track.worldScale / 110).toFixed(1)}x
                  </span>
                </div>
                <input
                  type="range"
                  min={55}
                  max={242}
                  step={5.5}
                  value={track.worldScale}
                  onChange={(e) =>
                    onChangeTrack({ ...track, worldScale: Number(e.target.value) })
                  }
                  className="w-full accent-orange-500 cursor-pointer"
                />
              </label>

              <label className="block space-y-0.5 text-slate-300">
                <div className="flex items-center justify-between">
                  <span>Road Width</span>
                  <span className="font-mono-num text-slate-200">{track.width}m</span>
                </div>
                <input
                  type="range"
                  min={10}
                  max={22}
                  step={1}
                  value={track.width}
                  onChange={(e) =>
                    onChangeTrack({ ...track, width: Number(e.target.value) })
                  }
                  className="w-full accent-orange-500 cursor-pointer"
                />
              </label>

              <label className="block space-y-0.5 text-slate-300">
                <div className="flex items-center justify-between">
                  <span className="inline-flex items-center gap-1">
                    <Mountain className="w-3 h-3 text-[#38BDF8]" />
                    Hills Height
                  </span>
                  <span className="font-mono-num text-slate-200">{track.elevationScale}m</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={10}
                  step={0.5}
                  value={track.elevationScale}
                  onChange={(e) =>
                    onChangeTrack({ ...track, elevationScale: Number(e.target.value) })
                  }
                  className="w-full accent-orange-500 cursor-pointer"
                />
              </label>

              <div className="pt-1 border-t border-orange-500/20">
                <div className="text-[10px] text-slate-400 mb-1">Curb Style</div>
                <div className="grid grid-cols-2 gap-1">
                  {curbOptions.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => onChangeTrack({ ...track, curbStyle: opt.id })}
                      className={`px-1.5 py-1 rounded-lg text-[10px] font-medium min-h-[26px] whitespace-nowrap ${
                        track.curbStyle === opt.id
                          ? 'glass-btn-active'
                          : 'glass-btn text-slate-300 hover:text-white'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </aside>
        )}

        {/* Starter Presets Popover (Anchored right beside left vertical rail) */}
        {showPresets && (
          <div className="fixed left-[64px] sm:left-[70px] bottom-1.5 sm:bottom-2 z-30 w-[196px] sm:w-[218px] max-h-[calc(100dvh-68px)] overflow-y-auto thin-scrollbar rounded-xl glass-panel-2d p-1.5">
            <div className="flex items-center justify-between px-2 py-1 text-[11px] font-medium text-slate-300">
              <span>Starter Circuits</span>
              <button
                type="button"
                onClick={() => setShowPresets(false)}
                className="rounded p-0.5 text-slate-400 hover:text-white"
                aria-label="Close templates"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
            <div className="flex flex-col gap-1">
              {STARTER_CIRCUITS.map((preset) => (
                <button
                  key={preset.id}
                  onClick={() => handleApplyPreset(preset.id)}
                  className="flex items-center justify-between w-full rounded-lg px-2 py-1.5 text-left text-[11px] font-medium text-slate-100 hover:bg-orange-500/15 active:bg-orange-500/25 transition-colors min-h-[32px]"
                >
                  <span>{preset.name}</span>
                  <span className="font-mono-num text-[10px] text-[#38BDF8]">
                    {preset.width}m
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Collapsible Vertical Left-Aligned Drafting Dock (Matches GLB Models Handle) */}
      <input
        ref={assetInputRef}
        type="file"
        accept=".glb,.gltf,.obj,.stl,.fbx"
        multiple
        onChange={async (e) => {
          const files = e.target.files;
          if (files && files.length > 0) {
            await onImportAssets(files);
          }
          e.target.value = '';
        }}
        className="hidden"
      />
      {!isDockOpen ? (
        <button
          type="button"
          onClick={() => setIsDockOpen(true)}
          className="pointer-events-auto fixed left-0 bottom-3 sm:bottom-4 z-20 inline-flex items-center gap-1.5 rounded-r-xl border border-l-0 border-orange-500/35 bg-[#12141A]/94 px-3 py-1.5 text-[11px] font-medium text-slate-200 hover:text-white shadow-lg transition-colors whitespace-nowrap"
          title="Open Track Tools"
          aria-label="Open Track Tools"
        >
          <ChevronRight className="w-3.5 h-3.5 text-orange-400" />
          <span>Track Tools</span>
        </button>
      ) : (
        <div className="pointer-events-none fixed left-1.5 bottom-1.5 sm:left-2 sm:bottom-2 z-20">
          <div className="pointer-events-auto flex flex-col items-stretch gap-1 w-[54px] sm:w-[58px] rounded-xl glass-panel-2d p-1 max-h-[calc(100dvh-70px)] overflow-y-auto no-scrollbar">
            <button
              type="button"
              onClick={() => {
                setIsDockOpen(false);
                setShowPresets(false);
                setShowTrackTune(false);
              }}
              className="flex items-center justify-center gap-0.5 rounded-lg py-0.5 text-[9px] font-medium text-slate-300 hover:text-white hover:bg-white/10 transition-colors min-h-[22px]"
              title="Hide Track Tools"
              aria-label="Hide Track Tools"
            >
              <ChevronLeft className="w-3 h-3 text-slate-400" />
              <span>Hide</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setShowPresets(false);
                setShowTrackTune(false);
                assetInputRef.current?.click();
              }}
            className="flex flex-col items-center justify-center gap-0.5 rounded-lg glass-btn px-1 py-1 text-[9px] font-medium text-slate-100 min-h-[32px] whitespace-nowrap"
            title="Upload custom .glb, .gltf, .obj, .stl, or .fbx 3D assets"
          >
            <Upload className="w-3.5 h-3.5 text-[#38BDF8]" />
            <span>{customCount > 0 ? `Import(${customCount})` : 'Import'}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setShowPresets(false);
              setShowTrackTune(false);
              onOpenSaved();
            }}
            className="flex flex-col items-center justify-center gap-0.5 rounded-lg glass-btn px-1 py-1 text-[9px] font-medium text-slate-100 min-h-[32px] whitespace-nowrap"
            title="Saved Circuits"
          >
            <FolderKanban className="w-3.5 h-3.5 text-orange-400" />
            <span>{savedCount > 0 ? `Saved(${savedCount})` : 'Saved'}</span>
          </button>

          <button
            type="button"
            onClick={handleClear}
            disabled={!hasValidTrack}
            className="flex flex-col items-center justify-center gap-0.5 rounded-lg glass-btn px-1 py-1 text-[9px] font-medium text-slate-100 disabled:opacity-40 disabled:pointer-events-none min-h-[32px] whitespace-nowrap"
            title="Clear canvas and redraw"
            aria-label="Clear canvas"
          >
            {hasValidTrack ? (
              <Trash2 className="w-3.5 h-3.5 text-[#FF3B2F]" />
            ) : (
              <RotateCcw className="w-3.5 h-3.5 text-slate-400" />
            )}
            <span>Clear</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setShowPresets((v) => !v);
              setShowTrackTune(false);
            }}
            className={`flex flex-col items-center justify-center gap-0.5 rounded-lg px-1 py-1 text-[9px] font-medium min-h-[32px] whitespace-nowrap ${
              showPresets ? 'glass-btn-active' : 'glass-btn text-slate-100'
            }`}
            title="Starter Circuit Templates"
          >
            <Sparkles className="w-3.5 h-3.5 text-[#38BDF8]" />
            <span>Presets</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setShowTrackTune((v) => !v);
              setShowPresets(false);
            }}
            className={`flex flex-col items-center justify-center gap-0.5 rounded-lg px-1 py-1 text-[9px] font-medium min-h-[32px] whitespace-nowrap ${
              showTrackTune ? 'glass-btn-active' : 'glass-btn text-slate-100'
            }`}
            title="Track Size, Width, Hills & Curbs"
          >
            <SlidersHorizontal className="w-3.5 h-3.5 text-orange-400" />
            <span>Tune</span>
          </button>

          <button
            type="button"
            onClick={onEnter3D}
            disabled={!hasValidTrack}
            className="flex flex-col items-center justify-center gap-0.5 rounded-lg cta-motorsport px-1 py-1.5 text-[9px] font-bold active:scale-[0.98] disabled:opacity-40 disabled:pointer-events-none min-h-[34px] whitespace-nowrap"
            title="Build & Edit Track in 3D"
          >
            <ArrowRight className="w-3.5 h-3.5" />
            <span>Go 3D</span>
          </button>
          </div>
        </div>
      )}
    </div>
  );
};
