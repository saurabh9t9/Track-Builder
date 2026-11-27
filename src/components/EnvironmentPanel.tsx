import React from 'react';
import {
  Cloud,
  Eye,
  EyeOff,
  LampFloor,
  Lightbulb,
  Moon,
  Mountain,
  Sun,
  Sunset,
  X,
} from 'lucide-react';
import type {
  BiomePreset,
  CurbStyle,
  EnvironmentConfig,
  GLBAssetCatalogItem,
  LightingPreset,
  TrackConfig,
} from '../types/track';

interface EnvironmentPanelProps {
  environment: EnvironmentConfig;
  track: TrackConfig;
  catalog: GLBAssetCatalogItem[];
  onChangeEnvironment: (next: EnvironmentConfig) => void;
  onChangeTrack: (next: TrackConfig) => void;
  onConvertMountainsToProps: () => void;
  onClose: () => void;
}

const LIGHTING_PRESETS: {
  id: LightingPreset;
  label: string;
  icon: React.ReactNode;
  defaults: Partial<EnvironmentConfig>;
}[] = [
  {
    id: 'day',
    label: 'Daylight',
    icon: <Sun className="w-3.5 h-3.5" />,
    defaults: { sunElevation: 52, exposure: 1.1, fogDensity: 0.0014, ambientBoost: 1.0, floodlightsOn: false },
  },
  {
    id: 'sunset',
    label: 'Sunset',
    icon: <Sunset className="w-3.5 h-3.5" />,
    defaults: { sunElevation: 12, exposure: 1.15, fogDensity: 0.0022, ambientBoost: 1.0, floodlightsOn: true },
  },
  {
    id: 'night',
    label: 'Night',
    icon: <Moon className="w-3.5 h-3.5" />,
    defaults: { sunElevation: 35, exposure: 1.25, fogDensity: 0.0026, ambientBoost: 1.15, floodlightsOn: true },
  },
  {
    id: 'overcast',
    label: 'Overcast',
    icon: <Cloud className="w-3.5 h-3.5" />,
    defaults: { sunElevation: 62, exposure: 1.0, fogDensity: 0.0032, ambientBoost: 1.2, floodlightsOn: false },
  },
  {
    id: 'studio',
    label: 'Studio',
    icon: <LampFloor className="w-3.5 h-3.5" />,
    defaults: { sunElevation: 60, exposure: 1.15, fogDensity: 0.0005, ambientBoost: 1.1, floodlightsOn: false },
  },
];

const BIOMES: { id: BiomePreset; label: string }[] = [
  { id: 'gp-turf', label: 'GP Turf' },
  { id: 'desert-canyon', label: 'Desert Canyon' },
  { id: 'night-tarmac', label: 'Night Tarmac' },
  { id: 'studio-concrete', label: 'Studio Slate' },
];

const CURBS: { id: CurbStyle; label: string }[] = [
  { id: 'red-white', label: 'Red/White' },
  { id: 'blue-white', label: 'Blue/White' },
  { id: 'yellow-black', label: 'Gold/Black' },
  { id: 'none', label: 'None' },
];

export const EnvironmentPanel: React.FC<EnvironmentPanelProps> = ({
  environment,
  track,
  catalog,
  onChangeEnvironment,
  onChangeTrack,
  onConvertMountainsToProps,
  onClose,
}) => {
  const showMountains = environment.showMountains !== false;
  const mountainCandidates = catalog.filter(
    (c) => c.isCustom || c.category === 'scenery',
  );
  const applyLightingPreset = (presetId: LightingPreset) => {
    const found = LIGHTING_PRESETS.find((p) => p.id === presetId);
    onChangeEnvironment({
      ...environment,
      lightingPreset: presetId,
      ...(found?.defaults ?? {}),
    });
  };

  return (
    <aside className="fixed left-2 top-2 bottom-2 z-40 w-[236px] sm:w-[272px] rounded-2xl glass-panel flex flex-col overflow-hidden">
      <div className="flex items-center justify-between px-3 py-2.5 border-b border-orange-500/25 shrink-0">
        <h3 className="font-display text-xs sm:text-sm font-bold text-white">
          Lighting &amp; <span className="text-[#FF3B2F]">Track</span>
        </h3>
        <button
          type="button"
          onClick={onClose}
          className="rounded-lg p-1 text-slate-400 hover:text-white hover:bg-white/10 min-h-[30px] min-w-[30px] flex items-center justify-center"
          aria-label="Close lighting panel"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto thin-scrollbar p-3 space-y-3.5">
        {/* Lighting Mood Presets */}
        <div>
          <div className="text-[11px] font-medium text-slate-400 mb-1.5">
            Atmosphere &amp; Lighting
          </div>
          <div className="grid grid-cols-2 gap-1.5">
            {LIGHTING_PRESETS.map((p) => {
              const active = environment.lightingPreset === p.id;
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => applyLightingPreset(p.id)}
                  className={`flex items-center justify-center gap-1 rounded-xl px-2 py-1.5 text-[11px] font-medium min-h-[34px] whitespace-nowrap ${
                    active ? 'glass-btn-active' : 'glass-btn text-slate-200'
                  }`}
                >
                  {p.icon}
                  <span>{p.label}</span>
                </button>
              );
            })}

            <button
              type="button"
              onClick={() =>
                onChangeEnvironment({
                  ...environment,
                  floodlightsOn: !environment.floodlightsOn,
                })
              }
              className={`flex items-center justify-center gap-1 rounded-xl px-2 py-1.5 text-[11px] font-medium min-h-[34px] whitespace-nowrap ${
                environment.floodlightsOn ? 'glass-btn-active' : 'glass-btn text-slate-200'
              }`}
            >
              <Lightbulb className="w-3.5 h-3.5 text-orange-400" />
              <span>Lights</span>
            </button>
          </div>
        </div>

        {/* Flexible Sun, Exposure & Fog Sliders */}
        <div className="space-y-2.5 text-[11px]">
          <label className="block space-y-1 text-slate-300">
            <div className="flex items-center justify-between">
              <span>Sun Angle</span>
              <span className="font-mono-num text-orange-400">{environment.sunAzimuth}°</span>
            </div>
            <input
              type="range"
              min={0}
              max={360}
              step={5}
              value={environment.sunAzimuth}
              onChange={(e) =>
                onChangeEnvironment({ ...environment, sunAzimuth: Number(e.target.value) })
              }
              className="w-full accent-orange-500 cursor-pointer"
            />
          </label>

          <label className="block space-y-1 text-slate-300">
            <div className="flex items-center justify-between">
              <span>Sun Height</span>
              <span className="font-mono-num text-slate-200">{environment.sunElevation}°</span>
            </div>
            <input
              type="range"
              min={5}
              max={85}
              step={1}
              value={environment.sunElevation}
              onChange={(e) =>
                onChangeEnvironment({ ...environment, sunElevation: Number(e.target.value) })
              }
              className="w-full accent-orange-500 cursor-pointer"
            />
          </label>

          <label className="block space-y-1 text-slate-300">
            <div className="flex items-center justify-between">
              <span>Exposure</span>
              <span className="font-mono-num text-slate-200">{environment.exposure.toFixed(2)}</span>
            </div>
            <input
              type="range"
              min={0.6}
              max={1.8}
              step={0.05}
              value={environment.exposure}
              onChange={(e) =>
                onChangeEnvironment({ ...environment, exposure: Number(e.target.value) })
              }
              className="w-full accent-orange-500 cursor-pointer"
            />
          </label>

          <label className="block space-y-1 text-slate-300">
            <div className="flex items-center justify-between">
              <span>Fog Haze</span>
              <span className="font-mono-num text-slate-200">
                {Math.round((environment.fogDensity / 0.006) * 100)}%
              </span>
            </div>
            <input
              type="range"
              min={0}
              max={0.006}
              step={0.0002}
              value={environment.fogDensity}
              onChange={(e) =>
                onChangeEnvironment({ ...environment, fogDensity: Number(e.target.value) })
              }
              className="w-full accent-orange-500 cursor-pointer"
            />
          </label>
        </div>

        {/* Terrain Biome */}
        <div className="pt-2.5 border-t border-orange-500/20">
          <div className="text-[11px] font-medium text-slate-400 mb-1.5">Terrain Biome</div>
          <div className="grid grid-cols-2 gap-1.5">
            {BIOMES.map((b) => (
              <button
                key={b.id}
                type="button"
                onClick={() => onChangeEnvironment({ ...environment, biome: b.id })}
                className={`rounded-xl px-2 py-1.5 text-[11px] font-medium min-h-[32px] whitespace-nowrap ${
                  environment.biome === b.id ? 'glass-btn-active' : 'glass-btn text-slate-200'
                }`}
              >
                {b.label}
              </button>
            ))}
          </div>
        </div>

        {/* Track Geometry Controls */}
        <div className="pt-2.5 border-t border-orange-500/20 space-y-2.5 text-[11px]">
          <div className="text-[11px] font-medium text-slate-400">Track Surface &amp; Size</div>

          <label className="block space-y-1 text-slate-300">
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
              onChange={(e) => onChangeTrack({ ...track, worldScale: Number(e.target.value) })}
              className="w-full accent-orange-500 cursor-pointer"
            />
          </label>

          <label className="block space-y-1 text-slate-300">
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
              onChange={(e) => onChangeTrack({ ...track, width: Number(e.target.value) })}
              className="w-full accent-orange-500 cursor-pointer"
            />
          </label>

          <label className="block space-y-1 text-slate-300">
            <div className="flex items-center justify-between">
              <span>Hills Height</span>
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

          <div className="grid grid-cols-2 gap-1.5 pt-0.5">
            {CURBS.map((c) => (
              <button
                key={c.id}
                type="button"
                onClick={() => onChangeTrack({ ...track, curbStyle: c.id })}
                className={`rounded-xl px-2 py-1.5 text-[11px] font-medium min-h-[32px] whitespace-nowrap ${
                  track.curbStyle === c.id ? 'glass-btn-active' : 'glass-btn text-slate-200'
                }`}
              >
                {c.label}
              </button>
            ))}
          </div>
        </div>

        {/* Horizon Mountains & Custom GLB Replacer */}
        <div className="pt-2.5 border-t border-orange-500/20 space-y-2.5 text-[11px]">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1.5 font-medium text-slate-200">
              <Mountain className="w-3.5 h-3.5 text-[#38BDF8]" />
              <span>Mountains</span>
            </div>
            <button
              type="button"
              onClick={() =>
                onChangeEnvironment({ ...environment, showMountains: !showMountains })
              }
              className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[10px] font-medium min-h-[28px] ${
                showMountains ? 'glass-btn-active' : 'glass-btn text-slate-400'
              }`}
            >
              {showMountains ? <Eye className="w-3 h-3" /> : <EyeOff className="w-3 h-3" />}
              <span>{showMountains ? 'Visible' : 'Hidden'}</span>
            </button>
          </div>

          <label className="flex flex-col gap-1 text-slate-300">
            <span className="text-[10px] text-slate-400">Mountain Ring GLB Model</span>
            <select
              value={environment.mountainAssetId ?? ''}
              onChange={(e) =>
                onChangeEnvironment({
                  ...environment,
                  showMountains: true,
                  mountainAssetId: e.target.value || null,
                })
              }
              className="w-full rounded-xl border border-orange-500/30 bg-[#0D0F14] px-2 py-1.5 text-[11px] text-slate-100 outline-none focus:border-orange-500"
            >
              <option value="">Default Horizon Peaks</option>
              {mountainCandidates.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.isCustom ? `★ Custom: ${item.name}` : item.name}
                </option>
              ))}
            </select>
          </label>

          {showMountains && (
            <>
              <label className="block space-y-1 text-slate-300">
                <div className="flex items-center justify-between">
                  <span>Mountain Size</span>
                  <span className="font-mono-num text-slate-200">
                    {(environment.mountainScale ?? 1.0).toFixed(1)}x
                  </span>
                </div>
                <input
                  type="range"
                  min={0.3}
                  max={3.5}
                  step={0.1}
                  value={environment.mountainScale ?? 1.0}
                  onChange={(e) =>
                    onChangeEnvironment({
                      ...environment,
                      mountainScale: Number(e.target.value),
                    })
                  }
                  className="w-full accent-orange-500 cursor-pointer"
                />
              </label>

              <label className="block space-y-1 text-slate-300">
                <div className="flex items-center justify-between">
                  <span>Ring Distance</span>
                  <span className="font-mono-num text-slate-200">
                    {environment.mountainDistance ?? 385}m
                  </span>
                </div>
                <input
                  type="range"
                  min={220}
                  max={480}
                  step={10}
                  value={environment.mountainDistance ?? 385}
                  onChange={(e) =>
                    onChangeEnvironment({
                      ...environment,
                      mountainDistance: Number(e.target.value),
                    })
                  }
                  className="w-full accent-orange-500 cursor-pointer"
                />
              </label>
            </>
          )}

          <button
            type="button"
            onClick={onConvertMountainsToProps}
            className="w-full rounded-xl cta-motorsport px-2.5 py-2 text-[11px] font-bold min-h-[36px]"
          >
            Spawn Editable Mountain Ring
          </button>
        </div>
      </div>
    </aside>
  );
};
