/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import {
  AlertTriangle,
  CheckCircle2,
  CloudOff,
  FileWarning,
  Layers,
  Lock,
  RefreshCw,
  ShieldCheck,
  X,
} from 'lucide-react';
import type { PalInstance, PlayerProfile, WorldSaveState } from '../types/palstudio';
import type { SaveConflictReport } from '../types/pendingChange';
import type { WorldDiffSummary } from '../utils/saveDiff';

interface InspectorDrawerProps {
  world: WorldSaveState | null;
  activePlayer?: PlayerProfile;
  selectedPal?: PalInstance | null;
  worldDiff: WorldDiffSummary;
  conflictReport: SaveConflictReport | null;
  conflictChecking: boolean;
  readOnlyMode: boolean;
  onRecheckConflict: () => void;
  onOpenDiffModal: () => void;
  onOpenIntegrity: () => void;
  onClose: () => void;
}

export function computeAccuracyCounts(world: WorldSaveState | null) {
  if (!world) {
    return {
      players: 0,
      bases: 0,
      structures: 0,
      chestItems: 0,
      pals: 0,
      unmappedRaw: 0,
      warnings: [] as string[],
      rawFallbacks: [] as string[],
    };
  }
  const players = world.players.length;
  let bases = 0;
  let chestItems = 0;
  for (const g of world.guilds) {
    chestItems += (g.guildChest ?? []).reduce((sum, s) => sum + (s.quantity > 0 ? 1 : 0), 0);
    for (const b of g.bases ?? []) {
      bases += 1;
      for (const sc of b.storageContainers ?? []) {
        chestItems += (sc.slots ?? []).reduce((sum, s) => sum + (s.quantity > 0 ? 1 : 0), 0);
      }
    }
  }
  const diag = world.diagnostics;
  const structures = diag?.counts?.baseCamps
    ? Math.max(bases, (diag.counts.itemContainersTotal ?? 0) + diag.counts.baseCamps)
    : bases;
  const pals = world.pals.length;
  const rawFallbacks = diag?.rawFallbacks ?? [];
  const unmappedRaw = diag?.counts?.rawFallbacks ?? rawFallbacks.length;
  const warnings = diag?.warnings ?? [];
  return { players, bases, structures, chestItems, pals, unmappedRaw, warnings, rawFallbacks };
}

export function InspectorDrawer({
  world,
  activePlayer,
  selectedPal,
  worldDiff,
  conflictReport,
  conflictChecking,
  readOnlyMode,
  onRecheckConflict,
  onOpenDiffModal,
  onOpenIntegrity,
  onClose,
}: InspectorDrawerProps) {
  const acc = computeAccuracyCounts(world);
  const hasConflict = Boolean(conflictReport?.hasConflict);

  return (
    <aside
      aria-label="Inspector Drawer"
      className="sticky top-11 flex h-[calc(100vh-2.75rem)] w-80 shrink-0 flex-col border-l border-slate-200 bg-white/95 backdrop-blur-md dark:border-[#1e2330] dark:bg-[#0d1017]/95"
    >
      <div className="flex h-10 shrink-0 items-center justify-between border-b border-slate-200 px-3.5 dark:border-[#1e2330]">
        <div className="flex items-center gap-2 text-xs font-bold tracking-wide text-slate-800 dark:text-slate-100">
          <Layers className="h-3.5 w-3.5 text-blue-500" />
          <span>Inspector</span>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close Inspector"
          className="rounded p-1 text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-[#1a1f2c] dark:hover:text-white"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      <div className="flex-1 space-y-4 overflow-y-auto p-3.5 text-xs">
        {/* Status & Conflict Check */}
        <section className="space-y-2 rounded-lg border border-slate-200 bg-slate-50 p-3 dark:border-[#232938] dark:bg-[#11151e]">
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              File Safety &amp; Sync
            </span>
            {world?.sessionId && (
              <button
                type="button"
                disabled={conflictChecking}
                onClick={onRecheckConflict}
                className="inline-flex items-center gap-1 rounded border border-slate-300 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600 hover:bg-slate-200 disabled:opacity-50 dark:border-[#2d3548] dark:text-slate-300 dark:hover:bg-[#1c2333]"
              >
                <RefreshCw className={`h-2.5 w-2.5 ${conflictChecking ? 'animate-spin' : ''}`} />
                Check
              </button>
            )}
          </div>
          <div className="flex flex-wrap gap-1.5">
            {readOnlyMode ? (
              <span className="inline-flex items-center gap-1 rounded border border-amber-500/40 bg-amber-500/15 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-amber-700 dark:text-amber-300">
                <Lock className="h-2.5 w-2.5" /> Read-Only
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 rounded border border-emerald-500/40 bg-emerald-500/10 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">
                <ShieldCheck className="h-2.5 w-2.5" /> Writes Guarded
              </span>
            )}
            {hasConflict ? (
              <span className="inline-flex items-center gap-1 rounded border border-rose-500/50 bg-rose-500/15 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-rose-700 dark:text-rose-300">
                <CloudOff className="h-2.5 w-2.5" /> External Conflict ({conflictReport?.changedFiles.length})
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 rounded border border-sky-500/35 bg-sky-500/10 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-sky-700 dark:text-sky-300">
                <CheckCircle2 className="h-2.5 w-2.5" /> No Cloud Drift
              </span>
            )}
          </div>
          {hasConflict && (
            <div className="rounded border border-rose-500/35 bg-rose-500/10 p-2 font-mono text-[10px] text-rose-700 dark:text-rose-300">
              {conflictReport?.changedFiles.map((f) => (
                <div key={f.relativePath}>
                  [{f.reason.toUpperCase()}] {f.relativePath}
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Import Accuracy Reconciliation */}
        <section className="space-y-2 rounded-lg border border-slate-200 bg-slate-50 p-3 dark:border-[#232938] dark:bg-[#11151e]">
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Import Accuracy Summary
            </span>
            {world && (
              <button
                type="button"
                onClick={onOpenIntegrity}
                className="text-[10px] font-semibold text-blue-600 hover:underline dark:text-blue-400"
              >
                Scan GUIDs
              </button>
            )}
          </div>
          {!world ? (
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Open a full save folder to see exact parsed entity reconciliation counts.
            </p>
          ) : (
            <div className="grid grid-cols-2 gap-1.5 font-mono tabular-nums">
              {[
                ['Players', acc.players],
                ['Bases', acc.bases],
                ['Containers', acc.structures],
                ['Chest Items', acc.chestItems],
                ['Total Pals', acc.pals],
                ['Unmapped Raw', acc.unmappedRaw],
              ].map(([label, val]) => (
                <div
                  key={String(label)}
                  className="rounded border border-slate-200 bg-white px-2 py-1.5 dark:border-[#232938] dark:bg-[#0b0e15]"
                >
                  <div className="text-[9px] uppercase text-slate-500 dark:text-slate-400">{label}</div>
                  <div
                    className={`text-sm font-bold ${
                      label === 'Unmapped Raw' && Number(val) > 0
                        ? 'text-amber-500'
                        : 'text-slate-900 dark:text-white'
                    }`}
                  >
                    {val}
                  </div>
                </div>
              ))}
            </div>
          )}
          {acc.rawFallbacks.length > 0 && (
            <div className="rounded border border-amber-500/35 bg-amber-500/10 p-2 text-[10px] text-amber-800 dark:text-amber-200">
              <div className="mb-0.5 flex items-center gap-1 font-semibold">
                <FileWarning className="h-3 w-3 shrink-0" />
                Preserved Verbatim (Read-Only)
              </div>
              <div className="max-h-20 overflow-y-auto font-mono">
                {acc.rawFallbacks.slice(0, 6).join(', ')}
              </div>
            </div>
          )}
          {acc.warnings.length > 0 && (
            <div className="rounded border border-amber-500/30 bg-amber-500/5 p-2 text-[10px] text-amber-700 dark:text-amber-300">
              <div className="mb-0.5 flex items-center gap-1 font-semibold">
                <AlertTriangle className="h-3 w-3 shrink-0" />
                Warnings ({acc.warnings.length})
              </div>
              <div className="max-h-20 overflow-y-auto space-y-0.5">
                {acc.warnings.slice(0, 4).map((w, i) => (
                  <div key={i}>{w}</div>
                ))}
              </div>
            </div>
          )}
        </section>

        {/* Pending Changes / Field-Level Diffs */}
        <section className="space-y-2 rounded-lg border border-slate-200 bg-slate-50 p-3 dark:border-[#232938] dark:bg-[#11151e]">
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Pending Diffs ({worldDiff.count})
            </span>
            {world && worldDiff.count > 0 && (
              <button
                type="button"
                onClick={onOpenDiffModal}
                className="text-[10px] font-semibold text-blue-600 hover:underline dark:text-blue-400"
              >
                Review &amp; Save
              </button>
            )}
          </div>
          {worldDiff.count === 0 ? (
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              No unstaged edits. Every modification is queued for diff review before atomic save.
            </p>
          ) : (
            <div className="max-h-52 space-y-1.5 overflow-y-auto">
              {worldDiff.changes.slice(0, 25).map((chg, idx) => (
                <div
                  key={`${chg.category}-${chg.label}-${idx}`}
                  className="rounded border border-slate-200 bg-white px-2 py-1.5 dark:border-[#232938] dark:bg-[#0b0e15]"
                >
                  <div className="flex items-center justify-between gap-1">
                    <span className="truncate font-semibold text-slate-900 dark:text-white">
                      {chg.label}
                    </span>
                    <span className="rounded bg-blue-500/15 px-1 font-mono text-[9px] uppercase text-blue-600 dark:text-blue-300">
                      {chg.category}
                    </span>
                  </div>
                  <div className="mt-0.5 text-[10px] text-slate-500 dark:text-slate-400">
                    {chg.detail}
                  </div>
                </div>
              ))}
              {worldDiff.changes.length > 25 && (
                <div className="text-center font-mono text-[10px] text-slate-400">
                  +{worldDiff.changes.length - 25} more edits
                </div>
              )}
            </div>
          )}
        </section>

        {/* Selected Entity Details */}
        <section className="space-y-1.5 rounded-lg border border-slate-200 bg-slate-50 p-3 dark:border-[#232938] dark:bg-[#11151e]">
          <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            Selected Entity
          </span>
          {selectedPal ? (
            <div className="space-y-1 font-mono text-[10px] tabular-nums">
              <div className="font-sans text-xs font-bold text-slate-900 dark:text-white">
                {selectedPal.nickname || selectedPal.entityId} (Lv.{selectedPal.level})
              </div>
              <div className="text-slate-500 dark:text-slate-400">
                UID: {selectedPal.uid.slice(0, 13)}…
              </div>
              <div className="text-slate-500 dark:text-slate-400">
                IVs: HP {selectedPal.ivs.hp} / ATK {selectedPal.ivs.attack} / DEF {selectedPal.ivs.defense}
              </div>
              <div className="text-slate-500 dark:text-slate-400">
                Container: {selectedPal.container} #{selectedPal.slotIndex + 1}
              </div>
            </div>
          ) : activePlayer ? (
            <div className="space-y-1 font-mono text-[10px] tabular-nums">
              <div className="font-sans text-xs font-bold text-slate-900 dark:text-white">
                {activePlayer.name} (Lv.{activePlayer.level})
              </div>
              <div className="text-slate-500 dark:text-slate-400">
                UID: {activePlayer.playerUid.slice(0, 13)}…
              </div>
              <div className="text-slate-500 dark:text-slate-400">
                Bag: {activePlayer.inventory.length} · Tech: {activePlayer.unlockedTechIds.length}
              </div>
            </div>
          ) : (
            <p className="text-[11px] text-slate-500 dark:text-slate-400">None selected.</p>
          )}
        </section>

        {/* Keyboard Shortcuts */}
        <section className="rounded-lg border border-slate-200 bg-slate-50 p-2.5 font-mono text-[10px] text-slate-500 dark:border-[#232938] dark:bg-[#11151e] dark:text-slate-400">
          <div className="flex flex-wrap gap-x-3 gap-y-1">
            <span><kbd className="rounded border border-slate-300 px-1 dark:border-[#343c52]">Ctrl+Z</kbd> Undo</span>
            <span><kbd className="rounded border border-slate-300 px-1 dark:border-[#343c52]">Ctrl+Y</kbd> Redo</span>
            <span><kbd className="rounded border border-slate-300 px-1 dark:border-[#343c52]">Ctrl+K</kbd> Jump</span>
            <span><kbd className="rounded border border-slate-300 px-1 dark:border-[#343c52]">Esc</kbd> Close</span>
          </div>
        </section>
      </div>
    </aside>
  );
}
