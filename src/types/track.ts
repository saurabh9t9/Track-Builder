export type AppStage = 'draw' | 'edit' | 'drive';

export type TransformMode = 'translate' | 'rotate' | 'scale';

export type TransformSpace = 'world' | 'local';

export type CurbStyle = 'red-white' | 'blue-white' | 'yellow-black' | 'none';

export type BiomePreset = 'gp-turf' | 'desert-canyon' | 'night-tarmac' | 'studio-concrete';

export type LightingPreset = 'day' | 'sunset' | 'night' | 'overcast' | 'studio';

export type CameraPreset = 'orbit' | 'top' | 'side' | 'front' | 'trackside' | 'focus';

export type AssetCategory =
  | 'all'
  | 'structures'
  | 'safety'
  | 'lighting'
  | 'scenery'
  | 'vehicles'
  | 'custom';

export interface Point2D {
  x: number; // Normalized [-1..1] around canvas center
  y: number; // Normalized [-1..1] around canvas center
}

export interface TrackConfig {
  points: Point2D[]; // Normalized closed-loop control points
  width: number; // World units (meters), e.g., 10 to 22
  curbStyle: CurbStyle;
  elevationScale: number; // 0 = flat, up to 12m hills
  worldScale: number; // Multiplier from normalized [-1..1] to meters (e.g. 110m radius)
  closed: boolean;
}

export interface EnvironmentConfig {
  lightingPreset: LightingPreset;
  biome: BiomePreset;
  sunAzimuth: number; // 0..360 deg
  sunElevation: number; // 3..85 deg
  exposure: number; // 0.6..1.8
  fogDensity: number; // 0..0.008
  ambientBoost: number; // 0.4..2.0
  floodlightsOn: boolean;
  showMountains?: boolean; // default true
  mountainAssetId?: string | null; // null = built-in procedural peaks, or any catalog/custom GLB id
  mountainScale?: number; // 0.3..3.5
  mountainDistance?: number; // 220..480
}

export interface GLBAssetCatalogItem {
  id: string;
  name: string;
  category: Exclude<AssetCategory, 'all'>;
  description: string;
  fileName: string;
  glbBuffer: ArrayBuffer;
  glbUrl: string;
  thumbnailUrl: string;
  defaultScale: number;
  footprintRadius: number;
  isCustom?: boolean;
}

export interface PlacedProp {
  instanceId: string;
  assetId: string;
  name: string;
  position: [number, number, number];
  rotation: [number, number, number]; // Radians (Euler XYZ)
  scale: [number, number, number];
  snapToGround?: boolean;
  allowOverlap?: boolean; // When true, prop can intersect/blend freely with other props during editing
  allowSink?: boolean; // When true, prop Y can sink below road/terrain surface to hide undersides
  solidPhysics?: boolean; // Default true: hard solid collision in Test-Drive mode
}

export interface TrackMetrics {
  lengthMeters: number;
  cornerCount: number;
  widthMeters: number;
  elevationGainMeters: number;
}

export interface DriveTelemetry {
  speedKmh: number;
  lap: number;
  currentLapMs: number;
  bestLapMs: number | null;
  onTrack: boolean;
  cameraMode: 'chase' | 'hood';
  playerX: number;
  playerZ: number;
  playerYaw: number;
}

export interface SavedProject {
  id: string;
  name: string;
  updatedAt: number;
  track: TrackConfig;
  environment: EnvironmentConfig;
  props: PlacedProp[];
}
