import React, { useState } from 'react';
import {
  Check,
  FolderOpen,
  Save,
  Trash2,
  X,
} from 'lucide-react';
import type { SavedProject } from '../types/track';

interface ProjectModalProps {
  projects: SavedProject[];
  currentName: string;
  canSaveCurrent: boolean;
  onSaveProject: (name: string) => void;
  onLoadProject: (project: SavedProject) => void;
  onDeleteProject: (id: string) => void;
  onClose: () => void;
}

export const ProjectModal: React.FC<ProjectModalProps> = ({
  projects,
  currentName,
  canSaveCurrent,
  onSaveProject,
  onLoadProject,
  onDeleteProject,
  onClose,
}) => {
  const [nameInput, setNameInput] = useState(currentName || 'My GP Circuit');
  const [justSaved, setJustSaved] = useState(false);

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSaveCurrent) return;
    const trimmed = nameInput.trim() || 'Untitled Circuit';
    onSaveProject(trimmed);
    setJustSaved(true);
    window.setTimeout(() => setJustSaved(false), 1800);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-2.5 sm:p-4">
      <div className="w-full max-w-md max-h-[90dvh] overflow-y-auto thin-scrollbar rounded-2xl glass-panel-2d p-3.5 sm:p-5">
        <div className="flex items-center justify-between pb-2.5 sm:pb-3 border-b border-orange-500/25">
          <h2 className="font-display text-sm sm:text-base font-bold text-white">
            Save &amp; Manage <span className="text-[#FF3B2F]">Circuits</span>
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:text-white hover:bg-white/10 min-h-[34px] min-w-[34px] flex items-center justify-center"
            aria-label="Close"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* 1. Primary Save Track Section */}
        <div className="mt-3 sm:mt-4 rounded-xl border border-orange-500/35 bg-orange-500/10 p-3 sm:p-3.5">
          <div className="text-xs font-semibold text-orange-300 mb-2">
            Save Current Track Design
          </div>
          <form onSubmit={handleSave} className="flex items-center gap-2">
            <input
              type="text"
              value={nameInput}
              onChange={(e) => setNameInput(e.target.value)}
              placeholder="Enter circuit name..."
              disabled={!canSaveCurrent}
              className="flex-1 min-w-0 rounded-xl border border-orange-500/30 bg-[#090A0E] px-3 py-2 text-xs text-white placeholder:text-slate-500 focus:border-orange-500 outline-none min-h-[40px] disabled:opacity-50"
            />
            <button
              type="submit"
              disabled={!canSaveCurrent}
              className="inline-flex items-center gap-1.5 rounded-xl cta-motorsport px-3 sm:px-3.5 py-2 text-xs font-bold disabled:opacity-40 disabled:pointer-events-none min-h-[40px] whitespace-nowrap shrink-0"
            >
              {justSaved ? (
                <>
                  <Check className="w-3.5 h-3.5" />
                  <span>Saved</span>
                </>
              ) : (
                <>
                  <Save className="w-3.5 h-3.5" />
                  <span>Save</span>
                </>
              )}
            </button>
          </form>
          {!canSaveCurrent && (
            <p className="mt-1.5 text-[11px] text-slate-400">
              Draw a closed track first to enable saving.
            </p>
          )}
        </div>

        {/* 2. Saved Circuits Library */}
        <div className="mt-3.5 sm:mt-4">
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-medium text-slate-400">
              Saved Tracks ({projects.length})
            </span>
          </div>

          {projects.length === 0 ? (
            <div className="rounded-xl glass-well py-4 sm:py-5 text-center text-xs text-slate-500 px-3">
              No saved tracks yet. Name your circuit and tap Save above.
            </div>
          ) : (
            <div className="max-h-48 landscape-modal-list overflow-y-auto thin-scrollbar space-y-1.5">
              {projects.map((proj) => (
                <div
                  key={proj.id}
                  className="flex items-center justify-between gap-2 rounded-xl border border-orange-500/25 bg-[#14161D]/90 px-3 py-2"
                >
                  <div className="min-w-0">
                    <div className="truncate text-xs font-semibold text-slate-100">
                      {proj.name}
                    </div>
                    <div className="text-[11px] text-slate-400 font-mono-num">
                      {proj.props.length} models · {new Date(proj.updatedAt).toLocaleDateString()}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => onLoadProject(proj)}
                      className="inline-flex items-center gap-1 rounded-lg glass-btn px-2.5 py-1.5 text-xs font-medium text-white hover:text-orange-300 min-h-[34px]"
                    >
                      <FolderOpen className="w-3 h-3 text-[#38BDF8]" />
                      <span>Open</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeleteProject(proj.id)}
                      className="rounded-lg p-1.5 text-slate-400 hover:text-[#FF3B2F] hover:bg-[#FF3B2F]/10 min-h-[34px] min-w-[34px] flex items-center justify-center"
                      title="Delete saved track"
                      aria-label="Delete saved track"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
