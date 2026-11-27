import React, { useState } from 'react';
import {
  ArrowDownToLine,
  Box,
  ChevronDown,
  ChevronUp,
  Copy,
  Layers,
  Maximize2,
  Move,
  RotateCcw,
  RotateCw,
  Search,
  Shield,
  SlidersHorizontal,
  Trash2,
  X,
} from 'lucide-react';
import type {
  AssetCategory,
  GLBAssetCatalogItem,
  PlacedProp,
  TransformMode,
  TransformSpace,
} from '../types/track';

interface BottomAssetDockProps {
  catalog: GLBAssetCatalogItem[];
  isLoadingCatalog: boolean;
  isCollapsed: boolean;
  onToggleCollapse: () => void;
  activePlacementAssetId: string | null;
  onSelectPlacementAsset: (assetId: string | null) => void;
  onQuickPlaceCenter: (assetId: string) => void;
  freeBlendMode: boolean;
  onToggleFreeBlendMode: () => void;
  // Selected object transform controls
  selectedProp: PlacedProp | null;
  transformMode: TransformMode;
  transformSpace: TransformSpace;
  onChangeTransformMode: (mode: TransformMode) => void;
  onChangeTransformSpace: (space: TransformSpace) => void;
  onUpdateProp: (
    instanceId: string,
    position: [number, number, number],
    rotation: [number, number, number],
    scale: [number, number, number],
    flags?: Partial<Pick<PlacedProp, 'allowOverlap' | 'allowSink' | 'solidPhysics'>>,
  ) => void;
  onDuplicateProp: (instanceId: string) => void;
  onDeleteProp: (instanceId: string) => void;
  onDeselectProp: () => void;
}

const CATEGORIES: { id: AssetCategory; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'structures', label: 'Structures' },
  { id: 'safety', label: 'Safety' },
  { id: 'lighting', label: 'Lighting' },
  { id: 'scenery', label: 'Scenery' },
  { id: 'vehicles', label: 'Vehicles' },
  { id: 'custom', label: 'Custom' },
];

const RAD_TO_DEG = 180 / Math.PI;
const DEG_TO_RAD = Math.PI / 180;

export const BottomAssetDock: React.FC<BottomAssetDockProps> = ({
  catalog,
  isLoadingCatalog,
  isCollapsed,
  onToggleCollapse,
  activePlacementAssetId,
  onSelectPlacementAsset,
  onQuickPlaceCenter,
  freeBlendMode,
  onToggleFreeBlendMode,
  selectedProp,
  transformMode,
  transformSpace,
  onChangeTransformMode,
  onChangeTransformSpace,
  onUpdateProp,
  onDuplicateProp,
  onDeleteProp,
  onDeselectProp,
}) => {
  const [category, setCategory] = useState<AssetCategory>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [showExactInspector, setShowExactInspector] = useState(false);

  const normalizedQuery = searchQuery.trim().toLowerCase();
  const filteredCatalog = catalog.filter((item) => {
    if (category !== 'all' && item.category !== category) return false;
    if (normalizedQuery && !item.name.toLowerCase().includes(normalizedQuery)) return false;
    return true;
  });

  const rotateBy = (deltaDeg: number) => {
    if (!selectedProp) return;
    const nextRot: [number, number, number] = [
      selectedProp.rotation[0],
      selectedProp.rotation[1] + deltaDeg * DEG_TO_RAD,
      selectedProp.rotation[2],
    ];
    onUpdateProp(selectedProp.instanceId, selectedProp.position, nextRot, selectedProp.scale);
  };

  const setUniformScale = (s: number) => {
    if (!selectedProp) return;
    const clamped = Math.max(0.1, Math.min(30, s));
    onUpdateProp(
      selectedProp.instanceId,
      selectedProp.position,
      selectedProp.rotation,
      [clamped, clamped, clamped],
    );
  };

  const setBlendY = (yVal: number) => {
    if (!selectedProp) return;
    const clampedY = Math.max(-35, Math.min(35, yVal));
    onUpdateProp(
      selectedProp.instanceId,
      [selectedProp.position[0], clampedY, selectedProp.position[2]],
      selectedProp.rotation,
      selectedProp.scale,
      clampedY < 0 ? { allowSink: true } : undefined,
    );
  };

  const snapToGround = () => {
    if (!selectedProp) return;
    onUpdateProp(
      selectedProp.instanceId,
      [selectedProp.position[0], 0, selectedProp.position[2]],
      selectedProp.rotation,
      selectedProp.scale,
      { allowSink: false },
    );
  };

  const resetTransform = () => {
    if (!selectedProp) return;
    const meta = catalog.find((c) => c.id === selectedProp.assetId);
    const s = meta?.defaultScale ?? 1;
    onUpdateProp(
      selectedProp.instanceId,
      [selectedProp.position[0], 0, selectedProp.position[2]],
      [0, 0, 0],
      [s, s, s],
      { allowSink: false },
    );
  };

  const avgScale = selectedProp
    ? Number(((selectedProp.scale[0] + selectedProp.scale[1] + selectedProp.scale[2]) / 3).toFixed(2))
    : 1;
  const propOverlapFree = Boolean(selectedProp?.allowOverlap || freeBlendMode);
  const propSinkFree = Boolean(selectedProp?.allowSink || freeBlendMode);
  const propSolidPhysics = selectedProp?.solidPhysics !== false;

  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-0 z-30 flex flex-col items-center px-2 sm:px-4 pb-2">
      {/* Contextual Selected Prop Transform Bar */}
      {selectedProp && (
        <div className="pointer-events-auto mb-1.5 sm:mb-2 w-full max-w-4xl rounded-2xl glass-panel px-2.5 py-2 landscape-compact-dock">
          {/* Row 1: Title, Mode Switcher, and Done / Delete */}
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
              <span className="text-xs font-semibold text-orange-400 truncate max-w-[95px] sm:max-w-[160px]">
                {selectedProp.name}
              </span>
              <div className="flex items-center rounded-xl glass-well p-0.5 shrink-0">
                <button
                  type="button"
                  onClick={() => onChangeTransformMode('translate')}
                  className={`inline-flex items-center gap-1 px-2 sm:px-2.5 py-1 rounded-lg text-[11px] sm:text-xs font-semibold transition-colors min-h-[32px] whitespace-nowrap ${
                    transformMode === 'translate'
                      ? 'cta-motorsport'
                      : 'text-slate-300 hover:text-white'
                  }`}
                  title="Move (G)"
                >
                  <Move className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Move</span>
                </button>
                <button
                  type="button"
                  onClick={() => onChangeTransformMode('rotate')}
                  className={`inline-flex items-center gap-1 px-2 sm:px-2.5 py-1 rounded-lg text-[11px] sm:text-xs font-semibold transition-colors min-h-[32px] whitespace-nowrap ${
                    transformMode === 'rotate'
                      ? 'cta-motorsport'
                      : 'text-slate-300 hover:text-white'
                  }`}
                  title="Rotate (R)"
                >
                  <RotateCw className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Rotate</span>
                </button>
                <button
                  type="button"
                  onClick={() => onChangeTransformMode('scale')}
                  className={`inline-flex items-center gap-1 px-2 sm:px-2.5 py-1 rounded-lg text-[11px] sm:text-xs font-semibold transition-colors min-h-[32px] whitespace-nowrap ${
                    transformMode === 'scale'
                      ? 'cta-motorsport'
                      : 'text-slate-300 hover:text-white'
                  }`}
                  title="Size / Scale (S)"
                >
                  <Maximize2 className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Size</span>
                </button>
              </div>
            </div>

            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={() => setShowExactInspector((v) => !v)}
                className={`rounded-lg p-1.5 min-h-[34px] min-w-[34px] flex items-center justify-center ${
                  showExactInspector ? 'glass-btn-active' : 'glass-btn text-slate-200'
                }`}
                title="Exact Coordinates, Rotation & Axis Scale"
                aria-label="Exact Inspector"
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
              </button>

              <button
                type="button"
                onClick={() => onDeleteProp(selectedProp.instanceId)}
                className="rounded-lg border border-[#FF3B2F]/45 bg-[#FF3B2F]/15 p-1.5 text-red-200 hover:bg-[#FF3B2F] hover:text-white min-h-[34px] min-w-[34px] flex items-center justify-center transition-colors"
                title="Delete Object (Del)"
                aria-label="Delete Object"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>

              <button
                type="button"
                onClick={onDeselectProp}
                className="inline-flex items-center gap-1 rounded-lg glass-btn px-2 py-1 text-[11px] font-medium text-slate-100 min-h-[34px]"
                title="Done / Back to Models"
                aria-label="Deselect"
              >
                <X className="w-3.5 h-3.5" />
                <span className="md:hidden landscape-show-inline">Models</span>
              </button>
            </div>
          </div>

          {/* Row 2: Wide Thumb-Friendly Size + Sink Y Sliders & Scrollable Quick Actions */}
          <div className="mt-1.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1.5 sm:gap-2">
            <div className="grid grid-cols-2 sm:flex items-center gap-1.5 sm:gap-2">
              <label className="flex items-center gap-1.5 rounded-lg glass-well px-2 py-1 text-[11px] text-slate-300 min-h-[34px] whitespace-nowrap">
                <span>Size</span>
                <input
                  type="range"
                  min={0.2}
                  max={20}
                  step={0.1}
                  value={Math.min(20, avgScale)}
                  onChange={(e) => setUniformScale(Number(e.target.value))}
                  className="flex-1 min-w-0 sm:w-20 accent-orange-500 cursor-pointer"
                />
                <span className="font-mono-num w-8 text-right text-orange-400 shrink-0">
                  {avgScale.toFixed(1)}x
                </span>
              </label>

              <label
                className="flex items-center gap-1.5 rounded-lg glass-well px-2 py-1 text-[11px] text-slate-300 min-h-[34px] whitespace-nowrap"
                title="Blend / Sink object below or above terrain to hide undersides"
              >
                <span>Sink</span>
                <input
                  type="range"
                  min={-25}
                  max={20}
                  step={0.25}
                  value={Math.max(-25, Math.min(20, selectedProp.position[1]))}
                  onChange={(e) => setBlendY(Number(e.target.value))}
                  className="flex-1 min-w-0 sm:w-20 accent-orange-500 cursor-pointer"
                />
                <span className="font-mono-num w-9 text-right text-slate-200 shrink-0">
                  {selectedProp.position[1].toFixed(1)}m
                </span>
              </label>
            </div>

            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
              <button
                type="button"
                onClick={() => rotateBy(-45)}
                className="rounded-lg glass-btn px-2.5 py-1 text-[11px] font-mono-num text-slate-100 min-h-[34px] whitespace-nowrap shrink-0"
                title="Rotate -45°"
              >
                -45°
              </button>
              <button
                type="button"
                onClick={() => rotateBy(45)}
                className="rounded-lg glass-btn px-2.5 py-1 text-[11px] font-mono-num text-slate-100 min-h-[34px] whitespace-nowrap shrink-0"
                title="Rotate +45°"
              >
                +45°
              </button>

              <button
                type="button"
                onClick={() =>
                  onUpdateProp(
                    selectedProp.instanceId,
                    selectedProp.position,
                    selectedProp.rotation,
                    selectedProp.scale,
                    { allowOverlap: !propOverlapFree },
                  )
                }
                className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-medium min-h-[34px] whitespace-nowrap shrink-0 ${
                  propOverlapFree ? 'glass-btn-active' : 'glass-btn text-slate-200'
                }`}
                title="Toggle Free Overlap / Blending with nearby props"
              >
                <Layers className="w-3.5 h-3.5 text-[#38BDF8]" />
                <span>{propOverlapFree ? 'Blend' : 'No-Lap'}</span>
              </button>

              <button
                type="button"
                onClick={snapToGround}
                className="inline-flex items-center gap-1 rounded-lg glass-btn px-2.5 py-1 text-[11px] text-slate-100 min-h-[34px] whitespace-nowrap shrink-0"
                title="Snap to Surface (Road / Ground)"
              >
                <ArrowDownToLine className="w-3.5 h-3.5 text-orange-400" />
                <span className="sm:hidden">Snap</span>
              </button>

              <button
                type="button"
                onClick={() => onDuplicateProp(selectedProp.instanceId)}
                className="inline-flex items-center gap-1 rounded-lg glass-btn px-2.5 py-1 text-[11px] text-slate-100 min-h-[34px] whitespace-nowrap shrink-0"
                title="Duplicate"
              >
                <Copy className="w-3.5 h-3.5 text-[#38BDF8]" />
                <span className="sm:hidden">Dup</span>
              </button>
            </div>
          </div>

          {/* Expandable Exact Numeric Inspector (Position X/Y/Z, Rotation deg, Scale X/Y/Z) */}
          {showExactInspector && (
            <div className="mt-2 pt-2 border-t border-orange-500/20 max-h-[34dvh] overflow-y-auto thin-scrollbar grid grid-cols-1 sm:grid-cols-3 gap-2 text-[11px]">
              {/* Position */}
              <div className="rounded-xl glass-well p-2">
                <div className="flex items-center justify-between mb-1.5 text-slate-400">
                  <span>Position (m)</span>
                  <button
                    type="button"
                    onClick={() =>
                      onChangeTransformSpace(transformSpace === 'world' ? 'local' : 'world')
                    }
                    className="text-[10px] text-[#38BDF8] hover:underline"
                  >
                    {transformSpace === 'world' ? 'World Space' : 'Local Space'}
                  </button>
                </div>
                <div className="grid grid-cols-3 gap-1.5">
                  {(['X', 'Y', 'Z'] as const).map((axis, idx) => (
                    <label key={axis} className="flex flex-col gap-0.5">
                      <span className="text-[10px] text-slate-500">{axis}</span>
                      <input
                        type="number"
                        step={0.5}
                        value={Number(selectedProp.position[idx].toFixed(2))}
                        onChange={(e) => {
                          const next: [number, number, number] = [...selectedProp.position];
                          next[idx] = Number(e.target.value) || 0;
                          onUpdateProp(
                            selectedProp.instanceId,
                            next,
                            selectedProp.rotation,
                            selectedProp.scale,
                          );
                        }}
                        className="w-full rounded bg-[#14161D] border border-white/10 px-1.5 py-1 font-mono-num text-slate-100 focus:border-orange-500 outline-none"
                      />
                    </label>
                  ))}
                </div>
              </div>

              {/* Rotation (deg) */}
              <div className="rounded-xl glass-well p-2">
                <div className="mb-1.5 text-slate-400">Rotation (deg)</div>
                <div className="grid grid-cols-3 gap-1.5">
                  {(['Pitch', 'Yaw', 'Roll'] as const).map((axis, idx) => (
                    <label key={axis} className="flex flex-col gap-0.5">
                      <span className="text-[10px] text-slate-500">{axis}</span>
                      <input
                        type="number"
                        step={5}
                        value={Math.round(selectedProp.rotation[idx] * RAD_TO_DEG)}
                        onChange={(e) => {
                          const next: [number, number, number] = [...selectedProp.rotation];
                          next[idx] = (Number(e.target.value) || 0) * DEG_TO_RAD;
                          onUpdateProp(
                            selectedProp.instanceId,
                            selectedProp.position,
                            next,
                            selectedProp.scale,
                          );
                        }}
                        className="w-full rounded bg-[#14161D] border border-white/10 px-1.5 py-1 font-mono-num text-slate-100 focus:border-orange-500 outline-none"
                      />
                    </label>
                  ))}
                </div>
              </div>

              {/* Scale X/Y/Z + Reset */}
              <div className="rounded-xl glass-well p-2">
                <div className="flex items-center justify-between mb-1.5 text-slate-400">
                  <span>Scale (Axis)</span>
                  <button
                    type="button"
                    onClick={resetTransform}
                    className="inline-flex items-center gap-1 text-[10px] text-slate-300 hover:text-orange-400"
                  >
                    <RotateCcw className="w-2.5 h-2.5" />
                    Reset
                  </button>
                </div>
                <div className="grid grid-cols-3 gap-1.5">
                  {(['SX', 'SY', 'SZ'] as const).map((axis, idx) => (
                    <label key={axis} className="flex flex-col gap-0.5">
                      <span className="text-[10px] text-slate-500">{axis}</span>
                      <input
                        type="number"
                        step={0.2}
                        min={0.1}
                        max={30}
                        value={Number(selectedProp.scale[idx].toFixed(2))}
                        onChange={(e) => {
                          const next: [number, number, number] = [...selectedProp.scale];
                          next[idx] = Math.max(0.1, Math.min(30, Number(e.target.value) || 1));
                          onUpdateProp(
                            selectedProp.instanceId,
                            selectedProp.position,
                            selectedProp.rotation,
                            next,
                          );
                        }}
                        className="w-full rounded bg-[#14161D] border border-white/10 px-1.5 py-1 font-mono-num text-slate-100 focus:border-orange-500 outline-none"
                      />
                    </label>
                  ))}
                </div>
              </div>

              {/* Blending & Test-Drive Physics Options */}
              <div className="sm:col-span-3 flex flex-wrap items-center justify-between gap-2 rounded-xl glass-well px-2.5 py-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      onUpdateProp(
                        selectedProp.instanceId,
                        selectedProp.position,
                        selectedProp.rotation,
                        selectedProp.scale,
                        { allowOverlap: !propOverlapFree },
                      )
                    }
                    className={`rounded-lg border px-2 py-1 text-[11px] font-medium ${
                      propOverlapFree
                        ? 'border-orange-500/60 bg-orange-500/15 text-orange-300'
                        : 'border-white/10 bg-[#14161D] text-slate-300'
                    }`}
                  >
                    Overlap: {propOverlapFree ? 'Free Blend' : 'Blocked'}
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      onUpdateProp(
                        selectedProp.instanceId,
                        selectedProp.position,
                        selectedProp.rotation,
                        selectedProp.scale,
                        { allowSink: !propSinkFree },
                      )
                    }
                    className={`rounded-lg border px-2 py-1 text-[11px] font-medium ${
                      propSinkFree
                        ? 'border-orange-500/60 bg-orange-500/15 text-orange-300'
                        : 'border-white/10 bg-[#14161D] text-slate-300'
                    }`}
                  >
                    Ground Sink: {propSinkFree ? 'Free Y' : 'Surface Locked'}
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      onUpdateProp(
                        selectedProp.instanceId,
                        selectedProp.position,
                        selectedProp.rotation,
                        selectedProp.scale,
                        { solidPhysics: !propSolidPhysics },
                      )
                    }
                    className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-medium ${
                      propSolidPhysics
                        ? 'border-[#38BDF8]/50 bg-[#38BDF8]/15 text-[#7DD3FC]'
                        : 'border-white/10 bg-[#14161D] text-slate-400'
                    }`}
                  >
                    <Shield className="w-3 h-3" />
                    Drive Physics: {propSolidPhysics ? 'Solid' : 'Pass-Thru'}
                  </button>
                </div>
                <span className="text-[10px] text-slate-500">
                  Solid physics keeps above-ground parts hard in races &amp; test drives
                </span>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Collapse / Expand Dock Handle (Hidden on mobile/landscape while a prop is selected to avoid double-stacking) */}
      <div className={selectedProp ? 'hidden md:flex flex-col items-center w-full landscape-hide-when-selected' : 'flex flex-col items-center w-full'}>
        <button
          type="button"
          onClick={onToggleCollapse}
          className="pointer-events-auto inline-flex items-center gap-1.5 rounded-t-xl border border-b-0 border-orange-500/35 bg-[#12141A]/94 px-4 py-1 text-[11px] font-medium text-slate-200 hover:text-white transition-colors whitespace-nowrap"
        >
          {isCollapsed ? (
            <>
              <ChevronUp className="w-3.5 h-3.5 text-orange-400" />
              <span>GLB Models ({catalog.length})</span>
            </>
          ) : (
            <>
              <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
              <span>Hide Dock</span>
            </>
          )}
        </button>

        {/* Main Collapsible Bottom GLB Model Dock */}
        {!isCollapsed && (
          <div className="pointer-events-auto w-full max-w-5xl rounded-2xl glass-panel px-2.5 sm:px-3 py-2 sm:py-2.5 landscape-compact-dock">
            {/* Search Input Bar */}
            <div className="mb-1.5 sm:mb-2 flex items-center gap-1.5 rounded-xl glass-well px-2.5 h-7 sm:h-8 focus-within:border-orange-500/70 transition-colors">
              <Search className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape' && searchQuery) {
                    e.stopPropagation();
                    setSearchQuery('');
                  }
                }}
                placeholder="Search GLB models by name..."
                aria-label="Search GLB models by name"
                className="w-full min-w-0 bg-transparent text-xs text-slate-100 placeholder:text-slate-500 outline-none select-text"
              />
              {normalizedQuery && (
                <>
                  <span className="font-mono-num text-[10px] text-slate-400 shrink-0">
                    {filteredCatalog.length}
                  </span>
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    className="rounded p-0.5 text-slate-400 hover:text-white transition-colors shrink-0"
                    title="Clear search"
                    aria-label="Clear search"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </>
              )}
            </div>

            {/* Category Tabs + Free Blend */}
            <div className="flex items-center justify-between gap-1.5 sm:gap-2 mb-1.5 sm:mb-2">
              <div className="flex items-center gap-1 overflow-x-auto no-scrollbar min-w-0">
                {CATEGORIES.map((cat) => {
                  const count =
                    cat.id === 'all'
                      ? catalog.length
                      : catalog.filter((c) => c.category === cat.id).length;
                  if (cat.id === 'custom' && count === 0) return null;
                  return (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() => setCategory(cat.id)}
                      className={`px-2 sm:px-2.5 py-1 rounded-lg text-[11px] sm:text-xs font-semibold transition-colors whitespace-nowrap shrink-0 min-h-[32px] ${
                        category === cat.id
                          ? 'cta-motorsport'
                          : 'glass-btn text-slate-200'
                      }`}
                    >
                      {cat.label}
                    </button>
                  );
                })}
              </div>

              <div className="flex items-center gap-1 sm:gap-2 shrink-0">
                <button
                  type="button"
                  onClick={onToggleFreeBlendMode}
                  className={`inline-flex items-center gap-1 rounded-lg px-2 sm:px-2.5 py-1 text-[11px] sm:text-xs font-medium min-h-[32px] whitespace-nowrap ${
                    freeBlendMode ? 'glass-btn-active' : 'glass-btn text-slate-200'
                  }`}
                  title="Free Blend Mode: overlap & sink scenery below ground while keeping Test-Drive collisions solid"
                >
                  <Layers className="w-3.5 h-3.5 text-[#38BDF8]" />
                  <span className="hidden sm:inline">{freeBlendMode ? 'Free Blend' : 'Solid Snap'}</span>
                  <span className="sm:hidden">{freeBlendMode ? 'Blend' : 'Solid'}</span>
                </button>

                {activePlacementAssetId && (
                  <button
                    type="button"
                    onClick={() => onSelectPlacementAsset(null)}
                    className="hidden md:inline-flex items-center gap-1 rounded-lg glass-btn-active px-2.5 py-1 text-xs font-medium min-h-[32px] whitespace-nowrap"
                  >
                    <X className="w-3 h-3" />
                    <span>Cancel</span>
                  </button>
                )}
              </div>
            </div>

            {/* Horizontal Scrollable GLB Models Shelf */}
            {isLoadingCatalog ? (
              <div className="flex items-center justify-center h-20 sm:h-24 text-xs text-slate-400">
                Synthesizing binary .GLB models...
              </div>
            ) : filteredCatalog.length === 0 ? (
              <div className="flex items-center justify-center gap-2 h-20 sm:h-24 text-xs text-slate-400">
                <span>No models match &ldquo;{searchQuery.trim()}&rdquo;</span>
                {normalizedQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    className="rounded-lg glass-btn px-2 py-1 text-[11px] text-orange-300 hover:text-orange-200"
                  >
                    Clear
                  </button>
                )}
              </div>
            ) : (
              <div className="flex items-stretch gap-1.5 sm:gap-2 overflow-x-auto thin-scrollbar pb-1">
                {filteredCatalog.map((item) => {
                  const isActive = activePlacementAssetId === item.id;
                  return (
                    <div
                      key={item.id}
                      draggable
                      onDragStart={(e) => {
                        e.dataTransfer.setData('application/x-apexforge-asset', item.id);
                        e.dataTransfer.effectAllowed = 'copy';
                      }}
                      className={`group relative flex flex-col justify-between w-[92px] sm:w-[116px] shrink-0 rounded-xl border p-1.5 transition-all select-none landscape-compact-card ${
                        isActive
                          ? 'border-orange-500 bg-orange-500/18 shadow-[0_0_16px_rgba(249,115,22,0.25)]'
                          : 'border-orange-500/25 bg-[#15171F]/90 hover:border-orange-500/60 hover:bg-[#1C1F2A]'
                      }`}
                    >
                    {/* Click area to arm placement mode */}
                    <button
                      type="button"
                      onClick={() =>
                        onSelectPlacementAsset(isActive ? null : item.id)
                      }
                      onDoubleClick={() => onQuickPlaceCenter(item.id)}
                      className="flex flex-col items-center w-full text-left cursor-pointer"
                      title={`${item.name} (${item.fileName}) — Tap to place, or drag onto track`}
                    >
                      <div className="w-full h-[54px] sm:h-[62px] rounded-lg bg-[#090A0E] border border-white/5 flex items-center justify-center overflow-hidden landscape-compact-thumb">
                        {item.thumbnailUrl ? (
                          <img
                            src={item.thumbnailUrl}
                            alt={item.name}
                            referrerPolicy="no-referrer"
                            className="w-full h-full object-contain pointer-events-none"
                          />
                        ) : (
                          <Box className="w-6 h-6 text-slate-500" />
                        )}
                      </div>
                      <span className="mt-1.5 w-full truncate text-[11px] font-medium text-slate-100 leading-tight">
                        {item.name}
                      </span>
                    </button>

                    {/* Micro Footer: .glb tag */}
                    <div className="mt-1 flex items-center justify-between text-[10px] text-slate-400">
                      <span className="font-mono-num uppercase text-[9px] text-slate-400">
                        .glb
                      </span>
                    </div>
                  </div>
                );
              })}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
