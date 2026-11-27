import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Camera,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Pencil,
  Play,
  Redo2,
  Save,
  Sliders,
  Undo2,
  X,
} from 'lucide-react';
import type {
  AppStage,
  CameraPreset,
  DriveTelemetry,
  EnvironmentConfig,
  GLBAssetCatalogItem,
  PlacedProp,
  SavedProject,
  TrackConfig,
  TransformMode,
  TransformSpace,
} from './types/track';
import { glbFactory } from './engine/glbFactory';
import {
  buildWorldOBBs,
  computeSurfaceMetricsForTrack,
  getCachedLocalColliders,
  resolvePropPlacementAndBounds,
  sampleTrackSurfaceAt,
  WORLD_BOUNDARY_RADIUS,
  type TrackSurfaceMetrics,
  type WorldOBB,
} from './engine/physicsColliders';
import { buildTrackCurve3D, sampleTrackLUT, type TrackSample } from './utils/spline';
import { DrawCanvas2D } from './components/DrawCanvas2D';
import { Viewport3D, type Viewport3DHandle } from './components/Viewport3D';
import { BottomAssetDock } from './components/BottomAssetDock';
import { DriveMinimap } from './components/DriveMinimap';
import { EnvironmentPanel } from './components/EnvironmentPanel';
import { ProjectModal } from './components/ProjectModal';

const STORAGE_KEY = 'apexforge_3d_projects_v1';
const AUTOSAVE_KEY = 'turbo_drifter_autosave_v1';
const AUTOSAVE_INTERVAL_MS = 60_000;

const INITIAL_TRACK: TrackConfig = {
  points: [],
  width: 14,
  curbStyle: 'red-white',
  elevationScale: 2.5,
  worldScale: 110,
  closed: true,
};

const INITIAL_ENV: EnvironmentConfig = {
  lightingPreset: 'day',
  biome: 'gp-turf',
  sunAzimuth: 42,
  sunElevation: 52,
  exposure: 1.1,
  fogDensity: 0.0008,
  ambientBoost: 1.0,
  floodlightsOn: false,
  showMountains: true,
  mountainAssetId: null,
  mountainScale: 1.0,
  mountainDistance: 385,
};

function formatLapTime(ms: number): string {
  const totalSeconds = Math.max(0, ms / 1000);
  const mins = Math.floor(totalSeconds / 60);
  const secs = Math.floor(totalSeconds % 60);
  const hundredths = Math.floor((ms % 1000) / 10);
  return `${mins}:${secs.toString().padStart(2, '0')}.${hundredths
    .toString()
    .padStart(2, '0')}`;
}

interface AutoSavedWorkspace {
  version: 1;
  updatedAt: number;
  stage: AppStage;
  projectName: string;
  track: TrackConfig;
  environment: EnvironmentConfig;
  props: PlacedProp[];
  freeBlendMode: boolean;
}

interface InitialWorkspace extends AutoSavedWorkspace {
  restored: boolean;
}

function loadAutoSavedWorkspace(): InitialWorkspace {
  const fallback: InitialWorkspace = {
    version: 1,
    updatedAt: 0,
    stage: 'draw',
    projectName: 'Grand Prix Circuit',
    track: INITIAL_TRACK,
    environment: INITIAL_ENV,
    props: [],
    freeBlendMode: false,
    restored: false,
  };

  try {
    const raw = localStorage.getItem(AUTOSAVE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<AutoSavedWorkspace> | null;
    if (!parsed || typeof parsed !== 'object') return fallback;

    const validTrack =
      parsed.track &&
      typeof parsed.track === 'object' &&
      Array.isArray(parsed.track.points)
        ? { ...INITIAL_TRACK, ...parsed.track }
        : INITIAL_TRACK;

    const validEnv =
      parsed.environment && typeof parsed.environment === 'object'
        ? { ...INITIAL_ENV, ...parsed.environment }
        : INITIAL_ENV;

    const validProps = Array.isArray(parsed.props) ? parsed.props : [];
    const hasContent = validTrack.points.length >= 4 || validProps.length > 0;
    if (!hasContent) return fallback;

    const restoredStage: AppStage =
      validTrack.points.length >= 4 && (parsed.stage === 'edit' || parsed.stage === 'drive')
        ? 'edit'
        : 'draw';

    return {
      version: 1,
      updatedAt: typeof parsed.updatedAt === 'number' ? parsed.updatedAt : Date.now(),
      stage: restoredStage,
      projectName:
        typeof parsed.projectName === 'string' && parsed.projectName.trim()
          ? parsed.projectName
          : 'Grand Prix Circuit',
      track: validTrack,
      environment: validEnv,
      props: validProps,
      freeBlendMode: Boolean(parsed.freeBlendMode),
      restored: true,
    };
  } catch {
    return fallback;
  }
}

export default function App() {
  const [initialWorkspace] = useState<InitialWorkspace>(loadAutoSavedWorkspace);
  const [stage, setStage] = useState<AppStage>(initialWorkspace.stage);
  const [track, setTrack] = useState<TrackConfig>(initialWorkspace.track);
  const [environment, setEnvironment] = useState<EnvironmentConfig>(initialWorkspace.environment);

  // GLB Asset Catalog
  const [catalog, setCatalog] = useState<GLBAssetCatalogItem[]>([]);
  const [isLoadingCatalog, setIsLoadingCatalog] = useState(true);

  // Placed 3D GLB Props + Undo/Redo History
  const [propsList, setPropsList] = useState<PlacedProp[]>(initialWorkspace.props);
  const [undoStack, setUndoStack] = useState<PlacedProp[][]>([]);
  const [redoStack, setRedoStack] = useState<PlacedProp[][]>([]);

  // Selection, Placement & Transform Controls
  const [selectedPropId, setSelectedPropId] = useState<string | null>(null);
  const [placementAssetId, setPlacementAssetId] = useState<string | null>(null);
  const [transformMode, setTransformMode] = useState<TransformMode>('translate');
  const [transformSpace, setTransformSpace] = useState<TransformSpace>('world');
  const [isDockCollapsed, setIsDockCollapsed] = useState(true);
  const [isTopMenuOpen, setIsTopMenuOpen] = useState(false);
  const [isLeftRailOpen, setIsLeftRailOpen] = useState(false);
  const [activeCamPreset, setActiveCamPreset] = useState<CameraPreset>('orbit');
  const [freeBlendMode, setFreeBlendMode] = useState(initialWorkspace.freeBlendMode);

  // Popovers & Modals
  const [showEnvPanel, setShowEnvPanel] = useState(false);
  const [showProjectModal, setShowProjectModal] = useState(false);
  const [projectName, setProjectName] = useState(initialWorkspace.projectName);
  const [savedProjects, setSavedProjects] = useState<SavedProject[]>(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      return raw ? (JSON.parse(raw) as SavedProject[]) : [];
    } catch {
      return [];
    }
  });

  // Test-Drive Telemetry
  const [telemetry, setTelemetry] = useState<DriveTelemetry>({
    speedKmh: 0,
    lap: 1,
    currentLapMs: 0,
    bestLapMs: null,
    onTrack: true,
    cameraMode: 'chase',
    playerX: 0,
    playerZ: 0,
    playerYaw: 0,
  });

  // Toast feedback
  const [toast, setToast] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const viewportRef = useRef<Viewport3DHandle>(null);

  const notify = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 2600);
  }, []);

  // Notify once if an autosaved workspace was restored
  useEffect(() => {
    if (initialWorkspace.restored) {
      notify(`Restored autosaved "${initialWorkspace.projectName}"`);
    }
  }, [initialWorkspace.restored, initialWorkspace.projectName, notify]);

  // Keep latest workspace state in a ref for periodic 60s & unload auto-saves
  const workspaceRef = useRef({
    stage,
    projectName,
    track,
    environment,
    propsList,
    freeBlendMode,
  });
  workspaceRef.current = {
    stage,
    projectName,
    track,
    environment,
    propsList,
    freeBlendMode,
  };

  const persistAutoSave = useCallback(() => {
    const snap = workspaceRef.current;
    try {
      if (snap.track.points.length < 4 && snap.propsList.length === 0) {
        localStorage.removeItem(AUTOSAVE_KEY);
        return;
      }
      const payload: AutoSavedWorkspace = {
        version: 1,
        updatedAt: Date.now(),
        stage: snap.stage === 'drive' ? 'edit' : snap.stage,
        projectName: snap.projectName,
        track: snap.track,
        environment: snap.environment,
        props: snap.propsList,
        freeBlendMode: snap.freeBlendMode,
      };
      localStorage.setItem(AUTOSAVE_KEY, JSON.stringify(payload));
    } catch {
      // Ignore storage quota or private-mode errors
    }
  }, []);

  // Immediate auto-save upon major state changes (prop placement/edit/delete, track points, stage, name, blend mode)
  const hasMountedAutoSaveRef = useRef(false);
  useEffect(() => {
    if (!hasMountedAutoSaveRef.current) {
      hasMountedAutoSaveRef.current = true;
      return;
    }
    persistAutoSave();
  }, [
    propsList,
    track.points,
    track.curbStyle,
    stage,
    projectName,
    freeBlendMode,
    persistAutoSave,
  ]);

  // Debounced auto-save for rapid slider tuning (track size/width/hills & lighting/environment)
  const hasMountedTuningSaveRef = useRef(false);
  useEffect(() => {
    if (!hasMountedTuningSaveRef.current) {
      hasMountedTuningSaveRef.current = true;
      return;
    }
    const timer = window.setTimeout(() => {
      persistAutoSave();
    }, 500);
    return () => window.clearTimeout(timer);
  }, [track.width, track.elevationScale, track.worldScale, environment, persistAutoSave]);

  // Periodic 60-second auto-save + tab-hide / unload safety flush
  useEffect(() => {
    const intervalId = window.setInterval(persistAutoSave, AUTOSAVE_INTERVAL_MS);
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        persistAutoSave();
      }
    };
    window.addEventListener('beforeunload', persistAutoSave);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      window.clearInterval(intervalId);
      window.removeEventListener('beforeunload', persistAutoSave);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [persistAutoSave]);

  // Initialize procedural binary GLB catalog once at startup
  useEffect(() => {
    let mounted = true;
    glbFactory
      .initialize()
      .then((items) => {
        if (!mounted) return;
        setCatalog(items);
        setIsLoadingCatalog(false);
      })
      .catch(() => {
        if (mounted) setIsLoadingCatalog(false);
      });
    return () => {
      mounted = false;
    };
  }, []);

  // Commit a prop list change onto the undo stack
  const commitPropsChange = useCallback(
    (updater: (prev: PlacedProp[]) => PlacedProp[]) => {
      setPropsList((prev) => {
        const next = updater(prev);
        setUndoStack((u) => [...u.slice(-29), prev]);
        setRedoStack([]);
        return next;
      });
    },
    [],
  );

  const handleUndo = useCallback(() => {
    setUndoStack((u) => {
      if (u.length === 0) return u;
      const previous = u[u.length - 1];
      setPropsList((curr) => {
        setRedoStack((r) => [...r, curr]);
        return previous;
      });
      setSelectedPropId(null);
      return u.slice(0, -1);
    });
  }, []);

  const handleRedo = useCallback(() => {
    setRedoStack((r) => {
      if (r.length === 0) return r;
      const restored = r[r.length - 1];
      setPropsList((curr) => {
        setUndoStack((u) => [...u, curr]);
        return restored;
      });
      setSelectedPropId(null);
      return r.slice(0, -1);
    });
  }, []);

  // Cached continuous track LUT & length-scaled surface metrics for height & bounds queries
  const trackLutRef = useRef<TrackSample[]>([]);
  const surfaceMetricsRef = useRef<TrackSurfaceMetrics>({
    surfaceSize: 1800,
    worldBoundaryRadius: WORLD_BOUNDARY_RADIUS,
    defaultMountainDistance: 385,
    trackExtent: 120,
  });
  useEffect(() => {
    if (track.points.length < 3) {
      trackLutRef.current = [];
      return;
    }
    const prevLut = trackLutRef.current;
    const curve = buildTrackCurve3D(track);
    const totalLength = Math.max(40, curve.getLength());
    const segments = Math.min(360, Math.max(180, Math.round(totalLength * 0.6)));
    const nextLut = sampleTrackLUT(curve, segments);
    trackLutRef.current = nextLut;

    const halfW = track.width * 0.5;
    const curbWidth = track.curbStyle === 'none' ? 0 : 1.15;
    let maxTrackAxis = 20;
    for (let i = 0; i < nextLut.length; i++) {
      const p = nextLut[i].position;
      maxTrackAxis = Math.max(maxTrackAxis, Math.abs(p.x), Math.abs(p.z));
    }
    const trackExtent = maxTrackAxis + halfW + curbWidth + 12;
    surfaceMetricsRef.current = computeSurfaceMetricsForTrack(totalLength, trackExtent);

    // Keep grounded props resting cleanly on the road/embankment/ground when Hills Height or Track Size changes
    const hasCurbs = track.curbStyle !== 'none';
    setPropsList((prev) => {
      if (prev.length === 0) return prev;
      let changed = false;
      const next = prev.map((prop) => {
        if (prop.allowSink) return prop;
        const oldSurfY =
          prevLut.length > 0
            ? sampleTrackSurfaceAt(
                prop.position[0],
                prop.position[2],
                prevLut,
                track.width,
                hasCurbs,
                prop.position[1],
              ).height
            : 0;
        const newSurfY = sampleTrackSurfaceAt(
          prop.position[0],
          prop.position[2],
          nextLut,
          track.width,
          hasCurbs,
          prop.position[1],
        ).height;
        const wasGrounded = Math.abs(prop.position[1] - oldSurfY) < 0.35;
        const nextY = wasGrounded ? newSurfY : Math.max(newSurfY, prop.position[1]);
        if (Math.abs(nextY - prop.position[1]) > 1e-4) {
          changed = true;
          return {
            ...prop,
            position: [prop.position[0], nextY, prop.position[2]] as [number, number, number],
          };
        }
        return prop;
      });
      return changed ? next : prev;
    });
  }, [track]);

  // Transition from 2D drawing canvas to 3D Editor
  const handleEnter3D = useCallback(() => {
    if (track.points.length < 4) return;
    setStage('edit');

    // On first entry with no placed models yet, place a Start Gantry Arch aligned to the start line
    if (propsList.length === 0 && catalog.some((c) => c.id === 'gantry_arch')) {
      const curve = buildTrackCurve3D(track);
      const startPos = curve.getPointAt(0);
      const startTan = curve.getTangentAt(0).normalize();
      const yaw = Math.atan2(startTan.x, startTan.z);
      const scaleFactor = Number((track.width / 14).toFixed(2));
      const gantry: PlacedProp = {
        instanceId: `prop_${Date.now()}`,
        assetId: 'gantry_arch',
        name: 'Start Gantry Arch',
        position: [startPos.x, startPos.y + 0.08, startPos.z],
        rotation: [0, yaw, 0],
        scale: [scaleFactor, scaleFactor, scaleFactor],
      };
      setPropsList([gantry]);
    }
  }, [track, propsList.length, catalog]);

  const buildOtherWorldBoxes = useCallback(
    (list: PlacedProp[], excludeId?: string): WorldOBB[] => {
      const boxes: WorldOBB[] = [];
      for (const p of list) {
        if (excludeId && p.instanceId === excludeId) continue;
        boxes.push(
          ...buildWorldOBBs(
            p.instanceId,
            getCachedLocalColliders(p.assetId),
            p.position,
            p.rotation[1],
            p.scale,
          ),
        );
      }
      return boxes;
    },
    [],
  );

  // Place a GLB model at world coordinates (solid by default, or blending/sinking in Free Blend mode)
  const handlePlaceAssetAt = useCallback(
    (assetId: string, position: [number, number, number], rotationY: number) => {
      const meta = catalog.find((c) => c.id === assetId);
      if (!meta) return;
      const s = meta.defaultScale;
      const localBoxes = getCachedLocalColliders(assetId);
      const hasCurbs = track.curbStyle !== 'none';
      const isBlend = freeBlendMode;
      commitPropsChange((prev) => {
        const others = isBlend ? [] : buildOtherWorldBoxes(prev);
        const surf = sampleTrackSurfaceAt(
          position[0],
          position[2],
          trackLutRef.current,
          track.width,
          hasCurbs,
          position[1],
        );
        const minY = isBlend ? -40 : surf.height;
        const resolvedXZ = resolvePropPlacementAndBounds(
          position,
          rotationY,
          [s, s, s],
          localBoxes,
          others,
          minY,
          isBlend,
          surfaceMetricsRef.current.worldBoundaryRadius,
        );
        const finalSurf = sampleTrackSurfaceAt(
          resolvedXZ[0],
          resolvedXZ[2],
          trackLutRef.current,
          track.width,
          hasCurbs,
          resolvedXZ[1],
        );
        const finalMinY = isBlend ? -40 : finalSurf.height;
        const resolvedPos: [number, number, number] = [
          resolvedXZ[0],
          Math.max(finalMinY, resolvedXZ[1]),
          resolvedXZ[2],
        ];
        const instance: PlacedProp = {
          instanceId: `prop_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          assetId,
          name: meta.name,
          position: resolvedPos,
          rotation: [0, rotationY, 0],
          scale: [s, s, s],
          allowOverlap: isBlend,
          allowSink: isBlend,
          solidPhysics: true,
        };
        setSelectedPropId(instance.instanceId);
        return [...prev, instance];
      });
      setPlacementAssetId(null);
    },
    [catalog, commitPropsChange, buildOtherWorldBoxes, track.width, track.curbStyle, freeBlendMode],
  );

  // Double-click quick place near track center / start area
  const handleQuickPlaceCenter = useCallback(
    (assetId: string) => {
      const offsetX = (Math.random() - 0.5) * 18;
      const offsetZ = (Math.random() - 0.5) * 18;
      const surf = sampleTrackSurfaceAt(
        offsetX,
        offsetZ,
        trackLutRef.current,
        track.width,
        track.curbStyle !== 'none',
      );
      handlePlaceAssetAt(assetId, [offsetX, surf.height, offsetZ], 0);
    },
    [handlePlaceAssetAt, track.width, track.curbStyle],
  );

  // Commit transform changes (Move / Rotate / Scale / Blend Flags) with surface & bounds clamping
  const handleCommitPropTransform = useCallback(
    (
      instanceId: string,
      position: [number, number, number],
      rotation: [number, number, number],
      scale: [number, number, number],
      flags?: Partial<Pick<PlacedProp, 'allowOverlap' | 'allowSink' | 'solidPhysics'>>,
    ) => {
      const clampedScale: [number, number, number] = [
        Math.max(0.1, Math.min(30, scale[0])),
        Math.max(0.1, Math.min(30, scale[1])),
        Math.max(0.1, Math.min(30, scale[2])),
      ];
      const hasCurbs = track.curbStyle !== 'none';
      commitPropsChange((prev) => {
        const target = prev.find((p) => p.instanceId === instanceId);
        if (!target) return prev;
        const allowOverlap = (flags?.allowOverlap ?? target.allowOverlap ?? false) || freeBlendMode;
        const allowSink = (flags?.allowSink ?? target.allowSink ?? false) || freeBlendMode;
        const solidPhysics = flags?.solidPhysics ?? target.solidPhysics ?? true;

        const others = allowOverlap ? [] : buildOtherWorldBoxes(prev, instanceId);
        const surf = sampleTrackSurfaceAt(
          position[0],
          position[2],
          trackLutRef.current,
          track.width,
          hasCurbs,
          position[1],
        );
        const minY = allowSink ? -40 : surf.height;
        const resolvedXZ = resolvePropPlacementAndBounds(
          position,
          rotation[1],
          clampedScale,
          getCachedLocalColliders(target.assetId),
          others,
          minY,
          allowOverlap,
          surfaceMetricsRef.current.worldBoundaryRadius,
        );
        const finalSurf = sampleTrackSurfaceAt(
          resolvedXZ[0],
          resolvedXZ[2],
          trackLutRef.current,
          track.width,
          hasCurbs,
          resolvedXZ[1],
        );
        const finalMinY = allowSink ? -40 : finalSurf.height;
        const resolvedPos: [number, number, number] = [
          resolvedXZ[0],
          Math.max(finalMinY, resolvedXZ[1]),
          resolvedXZ[2],
        ];
        return prev.map((p) =>
          p.instanceId === instanceId
            ? {
                ...p,
                position: resolvedPos,
                rotation,
                scale: clampedScale,
                allowOverlap: flags?.allowOverlap ?? p.allowOverlap,
                allowSink: flags?.allowSink ?? p.allowSink,
                solidPhysics,
              }
            : p,
        );
      });
    },
    [commitPropsChange, buildOtherWorldBoxes, track.width, track.curbStyle, freeBlendMode],
  );

  const handleDuplicateProp = useCallback(
    (instanceId: string) => {
      const source = propsList.find((p) => p.instanceId === instanceId);
      if (!source) return;
      const hasCurbs = track.curbStyle !== 'none';
      const allowOverlap = Boolean(source.allowOverlap || freeBlendMode);
      const allowSink = Boolean(source.allowSink || freeBlendMode);
      commitPropsChange((prev) => {
        const others = allowOverlap ? [] : buildOtherWorldBoxes(prev);
        const candX = source.position[0] + 6;
        const candZ = source.position[2] + 6;
        const surf = sampleTrackSurfaceAt(
          candX,
          candZ,
          trackLutRef.current,
          track.width,
          hasCurbs,
          source.position[1],
        );
        const minY = allowSink ? -40 : surf.height;
        const resolvedXZ = resolvePropPlacementAndBounds(
          [candX, allowSink ? source.position[1] : surf.height, candZ],
          source.rotation[1],
          source.scale,
          getCachedLocalColliders(source.assetId),
          others,
          minY,
          allowOverlap,
          surfaceMetricsRef.current.worldBoundaryRadius,
        );
        const finalSurf = sampleTrackSurfaceAt(
          resolvedXZ[0],
          resolvedXZ[2],
          trackLutRef.current,
          track.width,
          hasCurbs,
          resolvedXZ[1],
        );
        const finalMinY = allowSink ? -40 : finalSurf.height;
        const resolvedPos: [number, number, number] = [
          resolvedXZ[0],
          Math.max(finalMinY, resolvedXZ[1]),
          resolvedXZ[2],
        ];
        const dup: PlacedProp = {
          ...source,
          instanceId: `prop_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          position: resolvedPos,
        };
        setSelectedPropId(dup.instanceId);
        return [...prev, dup];
      });
    },
    [propsList, commitPropsChange, buildOtherWorldBoxes, track.width, track.curbStyle, freeBlendMode],
  );

  // Convert horizon mountain ring into individually editable, blendable, sinkable GLB props
  const handleConvertMountainsToProps = useCallback(() => {
    const chosenId = environment.mountainAssetId ?? 'mountain_peak';
    const meta = catalog.find((c) => c.id === chosenId) ?? catalog.find((c) => c.id === 'mountain_peak');
    if (!meta) return;

    const ringCount = 16;
    const metrics = surfaceMetricsRef.current;
    const sliderRatio = (environment.mountainDistance ?? 385) / 385;
    const baseRadius = Math.round(
      Math.max(
        metrics.trackExtent + 28,
        Math.min(metrics.worldBoundaryRadius * 0.92, metrics.defaultMountainDistance * sliderRatio),
      ),
    );
    const mScale = environment.mountainScale ?? 1.0;
    const distScale = Math.max(0.45, Math.min(2.4, baseRadius / 385));
    const normScale = Math.max(0.5, ((18 * distScale) / Math.max(1.5, meta.footprintRadius)) * mScale);

    const spawned: PlacedProp[] = [];
    for (let i = 0; i < ringCount; i++) {
      const angle = (i / ringCount) * Math.PI * 2;
      const dist = baseRadius + ((i * 23) % 38) - 19;
      const variance = 0.8 + ((i * 17) % 7) * 0.1;
      const s = Number((normScale * variance).toFixed(2));
      spawned.push({
        instanceId: `mtn_${Date.now()}_${i}`,
        assetId: meta.id,
        name: meta.name,
        position: [
          Number((Math.cos(angle) * dist).toFixed(2)),
          -1.5,
          Number((Math.sin(angle) * dist).toFixed(2)),
        ],
        rotation: [0, angle + (i * 0.9) % Math.PI, 0],
        scale: [s, s * (0.9 + (i % 3) * 0.15), s],
        allowOverlap: true,
        allowSink: true,
        solidPhysics: true,
      });
    }

    commitPropsChange((prev) => [...prev, ...spawned]);
    setEnvironment((env) => ({ ...env, showMountains: false }));
    setFreeBlendMode(true);
    setShowEnvPanel(false);
    setSelectedPropId(spawned[0]?.instanceId ?? null);
    notify(`Spawned ${ringCount} editable "${meta.name}" mountains (Free Blend ON)`);
  }, [environment, catalog, commitPropsChange, notify]);

  const handleDeleteProp = useCallback(
    (instanceId: string) => {
      commitPropsChange((prev) => prev.filter((p) => p.instanceId !== instanceId));
      setSelectedPropId((curr) => (curr === instanceId ? null : curr));
    },
    [commitPropsChange],
  );

  const handleImportCustomAssets = useCallback(
    async (files: FileList) => {
      const importedNames: string[] = [];
      let lastError = '';
      for (const file of Array.from(files)) {
        try {
          const item = await glbFactory.importCustomGLB(file);
          importedNames.push(item.name);
        } catch (err) {
          console.error('Failed to import 3D asset:', file.name, err);
          lastError = err instanceof Error ? err.message : String(err);
        }
      }
      if (importedNames.length > 0) {
        setCatalog(glbFactory.getCatalog());
        notify(
          importedNames.length === 1
            ? `Uploaded "${importedNames[0]}" — ready in 3D GLB Models`
            : `Uploaded ${importedNames.length} assets — ready in 3D GLB Models`,
        );
      } else if (lastError) {
        notify(lastError.slice(0, 90));
      } else {
        notify('Could not parse selected 3D asset (.glb, .gltf, .obj, .stl, .fbx)');
      }
    },
    [notify],
  );

  const handleSaveProject = useCallback(
    (name: string) => {
      const entry: SavedProject = {
        id: `proj_${Date.now()}`,
        name,
        updatedAt: Date.now(),
        track,
        environment,
        props: propsList,
      };
      const updated = [entry, ...savedProjects.filter((p) => p.name !== name)].slice(0, 12);
      setSavedProjects(updated);
      setProjectName(name);
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(updated));
      } catch {
        // Ignore storage quota errors
      }
      notify(`Saved "${name}"`);
    },
    [track, environment, propsList, savedProjects, notify],
  );

  const handleLoadProject = useCallback(
    (proj: SavedProject) => {
      setTrack(proj.track);
      setEnvironment(proj.environment);
      setPropsList(proj.props);
      setUndoStack([]);
      setRedoStack([]);
      setSelectedPropId(null);
      setProjectName(proj.name);
      setStage('edit');
      setShowProjectModal(false);
      notify(`Loaded "${proj.name}"`);
    },
    [notify],
  );

  const handleDeleteProject = useCallback(
    (id: string) => {
      const updated = savedProjects.filter((p) => p.id !== id);
      setSavedProjects(updated);
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(updated));
      } catch {
        // Ignore
      }
    },
    [savedProjects],
  );

  // Global keyboard shortcuts for 3D Editor
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (stage !== 'edit') return;
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        setShowProjectModal(true);
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        handleRedo();
        return;
      }

      switch (e.key.toLowerCase()) {
        case 'g':
          setTransformMode('translate');
          break;
        case 'r':
          setTransformMode('rotate');
          break;
        case 's':
          setTransformMode('scale');
          break;
        case 'h':
          setIsDockCollapsed((v) => !v);
          break;
        case 'escape':
          setPlacementAssetId(null);
          setSelectedPropId(null);
          setShowEnvPanel(false);
          setIsTopMenuOpen(false);
          setIsLeftRailOpen(false);
          break;
        case 'delete':
        case 'backspace':
          if (selectedPropId) {
            e.preventDefault();
            handleDeleteProp(selectedPropId);
          }
          break;
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [stage, selectedPropId, handleUndo, handleRedo, handleDeleteProp]);

  const selectedProp = propsList.find((p) => p.instanceId === selectedPropId) ?? null;

  const triggerCamera = (preset: CameraPreset) => {
    setActiveCamPreset(preset);
    viewportRef.current?.triggerCameraPreset(preset);
  };

  const viewButtons: { id: CameraPreset; label: string; title: string }[] = [
    { id: 'orbit', label: '3D', title: '3D Overview' },
    { id: 'top', label: 'Top', title: 'Top Map View' },
    { id: 'side', label: 'Side', title: 'Side Elevation View' },
    { id: 'front', label: 'Front', title: 'Front Elevation View' },
    selectedProp
      ? { id: 'focus', label: 'Focus', title: 'Focus Selected Object' }
      : { id: 'trackside', label: 'Track', title: 'Trackside Start View' },
  ];

  return (
    <div className="relative w-full h-full overflow-hidden bg-[#090A0E] select-none">
      {/* Full-Screen Workspace Canvas */}
      <main className="relative w-full h-full overflow-hidden">
        {stage === 'draw' ? (
          <DrawCanvas2D
            track={track}
            savedCount={savedProjects.length}
            customCount={catalog.filter((c) => c.isCustom).length}
            onImportAssets={handleImportCustomAssets}
            onOpenSaved={() => setShowProjectModal(true)}
            onChangeTrack={setTrack}
            onEnter3D={() => {
              setIsTopMenuOpen(false);
              handleEnter3D();
            }}
          />
        ) : (
          <>
            <Viewport3D
              ref={viewportRef}
              stage={stage}
              track={track}
              environment={environment}
              propsList={propsList}
              selectedPropId={selectedPropId}
              placementAssetId={placementAssetId}
              transformMode={transformMode}
              transformSpace={transformSpace}
              freeBlendMode={freeBlendMode}
              onSelectProp={setSelectedPropId}
              onPlaceAssetAt={handlePlaceAssetAt}
              onCommitPropTransform={handleCommitPropTransform}
              onTelemetryUpdate={setTelemetry}
              onExitDrive={() => setStage('edit')}
            />

            {/* Left Vertical Collapsible Rail: Undo / Redo & Camera Views (3D, Top, Side, Front, Focus/Track) */}
            {stage === 'edit' && !showEnvPanel && (
              !isLeftRailOpen ? (
                <button
                  type="button"
                  onClick={() => setIsLeftRailOpen(true)}
                  className="fixed left-0 top-1/2 -translate-y-1/2 z-30 flex flex-col items-center gap-1.5 rounded-r-xl border border-l-0 border-orange-500/35 bg-[#12141A]/94 px-1.5 py-2.5 text-slate-200 hover:text-white shadow-lg transition-colors"
                  title="Open Undo / Redo & Camera Views"
                  aria-label="Open Undo, Redo and Camera Views"
                >
                  <ChevronRight className="w-3.5 h-3.5 text-orange-400" />
                  <Camera className="w-3.5 h-3.5 text-[#38BDF8]" />
                  <Undo2 className="w-3 h-3 text-slate-400" />
                </button>
              ) : (
                <aside className="fixed left-1.5 top-1/2 -translate-y-1/2 z-30 w-10 rounded-xl glass-panel p-1 flex flex-col items-center gap-0.5 max-h-[calc(100dvh-20px)] overflow-y-auto no-scrollbar">
                  <button
                    type="button"
                    onClick={() => setIsLeftRailOpen(false)}
                    className="w-full rounded-lg py-0.5 text-slate-400 hover:text-white hover:bg-white/10 flex items-center justify-center"
                    title="Collapse Left Tools"
                    aria-label="Collapse Left Tools"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                  </button>

                  <button
                    type="button"
                    onClick={handleUndo}
                    disabled={undoStack.length === 0}
                    className="w-8 h-7 rounded-lg glass-btn text-slate-200 disabled:opacity-30 disabled:pointer-events-none flex items-center justify-center"
                    title="Undo (Ctrl+Z)"
                    aria-label="Undo"
                  >
                    <Undo2 className="w-3.5 h-3.5" />
                  </button>

                  <button
                    type="button"
                    onClick={handleRedo}
                    disabled={redoStack.length === 0}
                    className="w-8 h-7 rounded-lg glass-btn text-slate-200 disabled:opacity-30 disabled:pointer-events-none flex items-center justify-center"
                    title="Redo (Ctrl+Y)"
                    aria-label="Redo"
                  >
                    <Redo2 className="w-3.5 h-3.5" />
                  </button>

                  <div className="w-6 h-px bg-orange-500/25 my-0.5" />

                  {viewButtons.map((v) => {
                    const active = activeCamPreset === v.id;
                    return (
                      <button
                        key={v.id}
                        type="button"
                        onClick={() => triggerCamera(v.id)}
                        className={`w-8 py-1 rounded-lg text-[9px] font-semibold flex flex-col items-center justify-center transition-colors ${
                          active
                            ? 'glass-btn-active'
                            : 'glass-btn text-slate-200'
                        }`}
                        title={v.title}
                      >
                        {v.label}
                      </button>
                    );
                  })}
                </aside>
              )
            )}

            {/* Quick Placement Cancel Chip */}
            {stage === 'edit' && placementAssetId && (
              <button
                type="button"
                onClick={() => setPlacementAssetId(null)}
                className="fixed top-2 right-2 z-30 inline-flex items-center gap-1 rounded-xl glass-btn-active px-2.5 py-1.5 text-[11px] font-semibold min-h-[34px] shadow-lg"
              >
                <X className="w-3.5 h-3.5" />
                <span>Cancel</span>
              </button>
            )}

            {/* Bottom GLB Asset Tray & Contextual Object Transform Controls */}
            {stage === 'edit' && !showEnvPanel && (
              <BottomAssetDock
                catalog={catalog}
                isLoadingCatalog={isLoadingCatalog}
                isCollapsed={isDockCollapsed}
                onToggleCollapse={() => setIsDockCollapsed((v) => !v)}
                activePlacementAssetId={placementAssetId}
                onSelectPlacementAsset={setPlacementAssetId}
                onQuickPlaceCenter={handleQuickPlaceCenter}
                freeBlendMode={freeBlendMode}
                onToggleFreeBlendMode={() => {
                  setFreeBlendMode((prev) => {
                    const next = !prev;
                    notify(
                      next
                        ? 'Free Blend ON: overlap & sink scenery freely (Drive physics stays solid)'
                        : 'Solid Snap ON: props enforce surface & non-overlapping spacing',
                    );
                    return next;
                  });
                }}
                selectedProp={selectedProp}
                transformMode={transformMode}
                transformSpace={transformSpace}
                onChangeTransformMode={setTransformMode}
                onChangeTransformSpace={setTransformSpace}
                onUpdateProp={handleCommitPropTransform}
                onDuplicateProp={handleDuplicateProp}
                onDeleteProp={handleDeleteProp}
                onDeselectProp={() => setSelectedPropId(null)}
              />
            )}

            {/* Left Scrollable Lighting & Track Studio Drawer */}
            {stage === 'edit' && showEnvPanel && (
              <EnvironmentPanel
                environment={environment}
                track={track}
                catalog={catalog}
                onChangeEnvironment={setEnvironment}
                onChangeTrack={setTrack}
                onConvertMountainsToProps={handleConvertMountainsToProps}
                onClose={() => setShowEnvPanel(false)}
              />
            )}
          </>
        )}

        {/* Top-Left Brand Corner (Draw Stage) */}
        {stage === 'draw' && (
          <div className="pointer-events-none fixed top-1.5 left-1.5 sm:top-2 sm:left-2.5 z-30 inline-flex items-center gap-1.5 rounded-xl glass-panel-2d px-2 py-1">
            <span className="flex items-center gap-0.5 shrink-0" aria-hidden="true">
              <span className="block w-2 h-1 -skew-x-[24deg] bg-[#FF3B2F] rounded-[1px]" />
              <span className="block w-2 h-1 -skew-x-[24deg] bg-[#1EA7FF] rounded-[1px]" />
              <span className="block w-1 h-1 -skew-x-[24deg] bg-slate-100 rounded-[1px]" />
            </span>
            <span className="font-display text-xs sm:text-sm font-bold tracking-tight whitespace-nowrap">
              <span className="text-white">Turbo</span>{' '}
              <span className="text-[#FF3B2F]">Drifter</span>
            </span>
          </div>
        )}

        {/* Top-Left Pull-Down Studio Handle & Menu (Edit Stage) */}
        {stage === 'edit' && (
          !isTopMenuOpen ? (
            <button
              type="button"
              onClick={() => setIsTopMenuOpen(true)}
              className="fixed top-0 left-2 z-30 inline-flex items-center gap-1.5 rounded-b-xl border border-t-0 border-orange-500/35 bg-[#12141A]/94 px-2.5 py-1 text-[11px] font-medium text-slate-200 hover:text-white shadow-lg transition-colors whitespace-nowrap"
              title="Open Studio Menu"
            >
              <span className="flex items-center gap-0.5 shrink-0" aria-hidden="true">
                <span className="block w-2 h-1 -skew-x-[24deg] bg-[#FF3B2F] rounded-[1px]" />
                <span className="block w-2 h-1 -skew-x-[24deg] bg-[#1EA7FF] rounded-[1px]" />
                <span className="block w-1 h-1 -skew-x-[24deg] bg-slate-100 rounded-[1px]" />
              </span>
              <span className="font-display font-bold tracking-tight">
                <span className="text-white">Turbo</span>{' '}
                <span className="text-[#FF3B2F]">Drifter</span>
              </span>
              <ChevronDown className="w-3.5 h-3.5 text-orange-400" />
            </button>
          ) : (
            <header className="fixed top-1.5 left-1.5 sm:left-2.5 z-40 max-w-[calc(100vw-16px)] rounded-2xl glass-panel px-2 py-1 flex items-center gap-1 sm:gap-1.5 overflow-x-auto no-scrollbar">
              <div className="hidden sm:flex items-center gap-1.5 pr-1.5 border-r border-orange-500/25 shrink-0">
                <div className="flex items-center gap-0.5" aria-hidden="true">
                  <span className="block w-2 h-1 -skew-x-[24deg] bg-[#FF3B2F] rounded-[1px]" />
                  <span className="block w-2 h-1 -skew-x-[24deg] bg-[#1EA7FF] rounded-[1px]" />
                  <span className="block w-1 h-1 -skew-x-[24deg] bg-slate-100 rounded-[1px]" />
                </div>
                <span className="font-display text-xs font-bold tracking-tight whitespace-nowrap">
                  <span className="text-white">Turbo</span>{' '}
                  <span className="text-[#FF3B2F]">Drifter</span>
                </span>
              </div>

              <button
                type="button"
                onClick={() => {
                  setIsTopMenuOpen(false);
                  setShowEnvPanel(false);
                  setSelectedPropId(null);
                  setPlacementAssetId(null);
                  setStage('draw');
                }}
                className="inline-flex items-center justify-center gap-1 rounded-xl glass-btn px-2 py-1 text-[11px] font-medium text-slate-100 min-h-[30px] whitespace-nowrap shrink-0"
                title="Redraw 2D Circuit"
              >
                <Pencil className="w-3 h-3 text-orange-400" />
                <span>Redraw</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setShowEnvPanel((v) => !v);
                  setIsTopMenuOpen(false);
                  setIsLeftRailOpen(false);
                }}
                className={`inline-flex items-center justify-center gap-1 rounded-xl px-2 py-1 text-[11px] font-medium min-h-[30px] whitespace-nowrap shrink-0 ${
                  showEnvPanel ? 'glass-btn-active' : 'glass-btn text-slate-100'
                }`}
                title="Open Left Scrollable Lighting & Track Panel"
              >
                <Sliders className="w-3 h-3 text-[#38BDF8]" />
                <span>Lighting</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setIsTopMenuOpen(false);
                  setShowProjectModal(true);
                }}
                className="inline-flex items-center justify-center gap-1 rounded-xl glass-btn px-2 py-1 text-[11px] font-medium text-slate-100 min-h-[30px] whitespace-nowrap shrink-0"
                title="Save & Load Tracks (Ctrl+S)"
              >
                <Save className="w-3 h-3 text-orange-400" />
                <span>Save</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setIsTopMenuOpen(false);
                  setShowEnvPanel(false);
                  setSelectedPropId(null);
                  setPlacementAssetId(null);
                  setStage('drive');
                }}
                className="inline-flex items-center gap-1 rounded-xl cta-motorsport px-2.5 py-1 text-[11px] font-bold active:scale-[0.98] min-h-[30px] whitespace-nowrap shrink-0"
              >
                <Play className="w-3 h-3 fill-current" />
                <span>Drive</span>
              </button>

              <button
                type="button"
                onClick={() => setIsTopMenuOpen(false)}
                className="rounded-xl p-1 text-slate-400 hover:text-white hover:bg-white/10 min-h-[28px] min-w-[28px] flex items-center justify-center shrink-0"
                title="Collapse Header"
                aria-label="Collapse Header"
              >
                <ChevronUp className="w-3.5 h-3.5" />
              </button>
            </header>
          )
        )}

        {/* Drive Mode Compact Top-Left Telemetry Strip + Corner Circuit Minimap */}
        {stage === 'drive' && (
          <>
            <div className="pointer-events-none fixed top-2 left-2 sm:top-3 sm:left-3 z-20 flex items-center gap-2 sm:gap-3 rounded-xl glass-panel px-2.5 sm:px-3.5 py-1.5 text-xs max-w-[calc(100vw-190px)] overflow-hidden">
              <div className="flex items-baseline gap-1 shrink-0">
                <span className="font-display text-sm sm:text-base font-bold font-mono-num text-orange-400">
                  {telemetry.speedKmh}
                </span>
                <span className="text-[10px] text-slate-400">km/h</span>
              </div>
              <span className="text-orange-500/40 shrink-0" aria-hidden="true">·</span>
              <div className="shrink-0">
                <span className="text-slate-400">L</span>
                <span className="font-mono-num font-semibold text-white">
                  {telemetry.lap}
                </span>
              </div>
              <span className="text-orange-500/40 shrink-0" aria-hidden="true">·</span>
              <div className="font-mono-num font-semibold text-slate-100 shrink-0">
                {formatLapTime(telemetry.currentLapMs)}
              </div>
              {telemetry.bestLapMs !== null && (
                <>
                  <span className="hidden sm:inline text-orange-500/40 shrink-0" aria-hidden="true">·</span>
                  <div className="hidden sm:block text-[#38BDF8] font-mono-num shrink-0">
                    Best {formatLapTime(telemetry.bestLapMs)}
                  </div>
                </>
              )}
            </div>

            <DriveMinimap track={track} telemetry={telemetry} />
          </>
        )}

        {/* Static Notification Toast */}
        {toast && (
          <div className="pointer-events-none fixed top-11 left-1/2 -translate-x-1/2 z-50 max-w-[calc(100vw-24px)] sm:max-w-md rounded-xl glass-panel px-3.5 py-2 text-center text-xs font-medium text-slate-100">
            {toast}
          </div>
        )}
      </main>

      {/* Save / Load Modal */}
      {showProjectModal && (
        <ProjectModal
          projects={savedProjects}
          currentName={projectName}
          canSaveCurrent={track.points.length >= 4}
          onSaveProject={handleSaveProject}
          onLoadProject={handleLoadProject}
          onDeleteProject={handleDeleteProject}
          onClose={() => setShowProjectModal(false)}
        />
      )}
    </div>
  );
}
