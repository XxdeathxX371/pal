/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ClipboardPaste,
  Copy,
  Download,
  Loader2,
  RotateCcw,
  RotateCw,
  ShieldCheck,
  Upload,
  X,
} from 'lucide-react';
import { exportBaseBlueprint, pasteBaseBlueprint } from '../api/saveApi';
import type {
  BaseBlueprint,
  BlueprintBuildOptions,
  BlueprintCopyOptions,
  BlueprintPreset,
  TransformedBlueprintItem,
} from '../types/blueprint';
import type { WorldSaveState } from '../types/palstudio';
import {
  applyBlueprintExtrasToWorld,
  BLUEPRINT_BUILD_SAFEGUARD_DEFS,
  BLUEPRINT_COPY_OPTION_DEFS,
  BLUEPRINT_PRESET_OPTIONS,
  buildBlueprintFromGuildBase,
  buildOptionsFromCopyOptions,
  DEFAULT_BASE_RADIUS_CM,
  DEFAULT_BLUEPRINT_BUILD_OPTIONS,
  DEFAULT_CONFIGURED_OPTIONS,
  enrichBlueprintFromWorld,
  filterBlueprintForBuild,
  filterBlueprintForCopy,
  parseAndSanitizeBlueprint,
  regenerateBlueprintGuids,
  transformAndCheckBlueprint,
} from '../utils/blueprintEngine';
import { BlueprintPreview3D } from './BlueprintPreview3D';

interface BlueprintModalProps {
  world: WorldSaveState | null;
  initialMode?: 'export' | 'paste';
  initialBaseId?: string;
  inline?: boolean;
  onClose?: () => void;
  onWorldReplaced?: (nextWorld: WorldSaveState) => void;
  onNotify: (msg: string) => void;
}

const PREVIEW_SIZE = 440;
const PREVIEW_HALF = PREVIEW_SIZE / 2;
const VIEW_EXTENT_CM = 4200; // slightly wider than 3500cm base radius to reveal out-of-bounds items
const CM_TO_PX = (PREVIEW_HALF - 22) / VIEW_EXTENT_CM;

function triggerJsonDownload(obj: unknown, filename: string) {
  const blob = new Blob([JSON.stringify(obj, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function BlueprintModal({
  world,
  initialMode = 'export',
  initialBaseId,
  inline = false,
  onClose,
  onWorldReplaced,
  onNotify,
}: BlueprintModalProps) {
  const allBases = useMemo(() => {
    const out: Array<{
      guildId: string;
      guildName: string;
      baseId: string;
      baseIndex: number;
      name: string;
      origin: { x: number; y: number; z: number };
      storageContainers: Array<{
        key: string;
        label: string;
        slotCount: number;
        items?: { slotIndex: number; itemId: string; quantity: number }[];
      }>;
    }> = [];
    let runningBaseIndex = 0;
    for (const g of world?.guilds ?? []) {
      for (const b of g.bases ?? []) {
        runningBaseIndex += 1;
        out.push({
          guildId: g.id,
          guildName: g.name,
          baseId: b.baseId || b.id,
          baseIndex: runningBaseIndex,
          name: b.name,
          origin: {
            x: b.unrealX ?? b.coordX * 100,
            y: b.unrealY ?? b.coordY * 100,
            z: b.unrealZ ?? 0,
          },
          storageContainers: (b.storageContainers ?? []).map((sc) => ({
            key: sc.key,
            label: sc.label,
            slotCount: sc.slotCount,
            items: sc.slots?.map((s) => ({
              slotIndex: s.slotIndex,
              itemId: s.itemId,
              quantity: s.quantity,
            })),
          })),
        });
      }
    }
    return out;
  }, [world]);

  const [mode, setMode] = useState<'export' | 'paste'>(initialMode);
  const [sourceBaseId, setSourceBaseId] = useState(initialBaseId || allBases[0]?.baseId || '');
  const [targetBaseId, setTargetBaseId] = useState(initialBaseId || allBases[0]?.baseId || '');
  const [bpName, setBpName] = useState('');
  const [bpAuthor, setBpAuthor] = useState('PalForge');
  const [copyPreset, setCopyPreset] = useState<BlueprintPreset>('configured');
  const [copyOptions, setCopyOptions] = useState<BlueprintCopyOptions>({
    ...DEFAULT_CONFIGURED_OPTIONS,
  });
  const [showCopyToggles, setShowCopyToggles] = useState(true);
  const [exportedBp, setExportedBp] = useState<BaseBlueprint | null>(null);
  const [exportBusy, setExportBusy] = useState(false);
  const [exportErr, setExportErr] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  // Paste state
  const [loadedBp, setLoadedBp] = useState<BaseBlueprint | null>(null);
  const [buildOptions, setBuildOptions] = useState<BlueprintBuildOptions>({
    ...DEFAULT_BLUEPRINT_BUILD_OPTIONS,
  });
  const [showBuildToggles, setShowBuildToggles] = useState(true);
  const [pasteErr, setPasteErr] = useState<string | null>(null);
  const [pasteMsg, setPasteMsg] = useState<string | null>(null);
  const [yawDeg, setYawDeg] = useState(0);
  const [nudgeX, setNudgeX] = useState(0);
  const [nudgeY, setNudgeY] = useState(0);
  const [nudgeZ, setNudgeZ] = useState(0);
  const [hoveredItem, setHoveredItem] = useState<TransformedBlueprintItem | null>(null);
  const [confirmPaste, setConfirmPaste] = useState(false);
  const [pasteBusy, setPasteBusy] = useState(false);
  const [viewMode, setViewMode] = useState<'2d' | '3d' | 'split'>('split');
  const [snapCm, setSnapCm] = useState<number>(50);
  const fileRef = useRef<HTMLInputElement>(null);

  const selectedSourceBase = allBases.find((b) => b.baseId === sourceBaseId) ?? allBases[0] ?? null;
  const selectedTargetBase = allBases.find((b) => b.baseId === targetBaseId) ?? allBases[0] ?? null;

  const filteredBuildState = useMemo(() => {
    if (!loadedBp) return null;
    return filterBlueprintForBuild(loadedBp, buildOptions);
  }, [loadedBp, buildOptions]);

  const preview = useMemo(() => {
    if (!filteredBuildState) return null;
    return transformAndCheckBlueprint(filteredBuildState.blueprint, {
      yawDeg,
      nudgeX,
      nudgeY,
      nudgeZ,
      targetOrigin: selectedTargetBase?.origin ?? { x: 0, y: 0, z: 0 },
      baseRadiusCm: DEFAULT_BASE_RADIUS_CM,
    });
  }, [filteredBuildState, yawDeg, nudgeX, nudgeY, nudgeZ, selectedTargetBase]);

  const applyCopyPreset = (preset: BlueprintPreset) => {
    setCopyPreset(preset);
    setCopyOptions({ ...BLUEPRINT_PRESET_OPTIONS[preset] });
  };

  const toggleCopyOption = (key: keyof BlueprintCopyOptions) => {
    setCopyOptions((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const toggleBuildOption = (key: keyof BlueprintBuildOptions) => {
    setBuildOptions((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const handleExport = async () => {
    if (!selectedSourceBase) {
      setExportErr('No base camp available in the loaded save.');
      return;
    }
    setExportBusy(true);
    setExportErr(null);
    try {
      const targetName = bpName.trim() || `${selectedSourceBase.name} Blueprint`;
      let baseBp: BaseBlueprint;

      if (world?.sessionId) {
        const res = await exportBaseBlueprint({
          sessionId: world.sessionId,
          baseId: selectedSourceBase.baseId,
          blueprintName: targetName,
          author: bpAuthor.trim() || 'PalForge',
          options: copyOptions as unknown as Record<string, unknown>,
        });
        if (!res.ok) {
          throw new Error(res.error);
        }
        const sanitized = parseAndSanitizeBlueprint(res.blueprint);
        if (!sanitized.ok) throw new Error(sanitized.error);
        baseBp = sanitized.blueprint;
      } else {
        baseBp = {
          ...buildBlueprintFromGuildBase(
            targetName,
            selectedSourceBase.origin,
            selectedSourceBase.storageContainers,
          ),
          isSyntheticFallback: true,
          extractionWarning:
            'Offline preview only — load a save folder on the server to extract real base structures.',
        };
      }

      if (world) {
        baseBp = enrichBlueprintFromWorld(baseBp, world, {
          baseId: selectedSourceBase.baseId,
          baseIndex: selectedSourceBase.baseIndex,
          guildId: selectedSourceBase.guildId,
          name: selectedSourceBase.name,
        });
      }

      baseBp.blueprintName = targetName;
      baseBp.author = bpAuthor.trim() || 'PalForge';
      const filtered = filterBlueprintForCopy(baseBp, copyOptions, copyPreset);
      setExportedBp(filtered);
      if (filtered.isSyntheticFallback) {
        setExportErr(filtered.extractionWarning ?? 'Preview-only export without live structures.');
        onNotify(filtered.extractionWarning ?? 'Preview-only export created.');
      } else {
        onNotify(`Exported blueprint "${filtered.blueprintName}" (${copyPreset}).`);
      }
    } catch (err) {
      setExportErr(err instanceof Error ? err.message : 'Blueprint export failed.');
    } finally {
      setExportBusy(false);
    }
  };

  const handleImportFile = async (file: File | undefined) => {
    if (!file) return;
    setPasteErr(null);
    setPasteMsg(null);
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const res = parseAndSanitizeBlueprint(parsed);
      if (!res.ok) {
        setPasteErr(res.error);
        return;
      }
      setLoadedBp(res.blueprint);
      setBuildOptions((prev) => buildOptionsFromCopyOptions(res.blueprint, prev));
      setYawDeg(0);
      setNudgeX(0);
      setNudgeY(0);
      setNudgeZ(0);
      setConfirmPaste(false);
    } catch (err) {
      setPasteErr(err instanceof Error ? err.message : 'Could not parse Blueprint JSON file.');
    }
  };

  const handleConfirmPaste = async () => {
    if (!loadedBp || !selectedTargetBase) return;
    const { blueprint: filteredBp, skippedUnknownCount } = filterBlueprintForBuild(
      loadedBp,
      buildOptions,
    );
    const ownerId =
      world?.players.find((p) => p.guildId === selectedTargetBase.guildId)?.id ??
      world?.players[0]?.id ??
      'player-1';

    setConfirmPaste(false);
    setPasteBusy(true);
    setPasteErr(null);
    setPasteMsg(null);
    try {
      if (world?.sessionId) {
        const res = await pasteBaseBlueprint({
          sessionId: world.sessionId,
          targetBaseId: selectedTargetBase.baseId,
          blueprint: filteredBp,
          yawDeg,
          nudgeX,
          nudgeY,
          nudgeZ,
          buildOptions: buildOptions as unknown as Record<string, unknown>,
          world,
        });
        if (!res.ok) {
          throw new Error(res.error);
        }
        const baseWorld: WorldSaveState = res.world
          ? {
              ...res.world,
              sessionId: res.world.sessionId ?? world.sessionId,
              saveOrigin: res.world.saveOrigin ?? world.saveOrigin,
              backupPath: res.world.backupPath ?? world.backupPath,
              globalStoragePath: res.world.globalStoragePath ?? world.globalStoragePath,
            }
          : world;
        const applied = applyBlueprintExtrasToWorld(baseWorld, filteredBp, buildOptions, {
          guildId: selectedTargetBase.guildId,
          baseIndex: selectedTargetBase.baseIndex,
          ownerPlayerId: ownerId,
        });
        if (onWorldReplaced) {
          onWorldReplaced(applied.nextWorld);
        }
        const totalSkipped = skippedUnknownCount + (res.skippedUnknownCount ?? 0);
        const skipTxt = totalSkipped > 0 ? `, ${totalSkipped} unknown skipped` : '';
        setPasteMsg(
          `Pasted ${res.pastedCount}/${res.requestedCount} objects into ${selectedTargetBase.name} with ${res.regeneratedGuids} regenerated GUIDs${skipTxt} (backup saved).`,
        );
        onNotify(`Blueprint pasted into ${selectedTargetBase.name} with backup.`);
      } else {
        const regen = regenerateBlueprintGuids(filteredBp, selectedTargetBase.baseId);
        const total = regen.structures.length + regen.workstations.length + regen.storageGroups.length;
        if (world && onWorldReplaced) {
          const nextContainers = regen.storageGroups.map((st, idx) => ({
            id: st.newContainerId,
            key: st.containerKey || `storage_${idx}`,
            label: st.label || `Chest #${idx + 1}`,
            slotCount: st.slotCount || 24,
            slots: buildOptions.containerContents && st.items
              ? st.items.map((it) => ({
                  slotIndex: it.slotIndex,
                  itemId: it.itemId,
                  quantity: it.quantity,
                }))
              : [],
          }));
          const updatedWorld: WorldSaveState = {
            ...world,
            guilds: world.guilds.map((g) =>
              g.id !== selectedTargetBase.guildId
                ? g
                : {
                    ...g,
                    bases: g.bases.map((b) => {
                      if ((b.baseId || b.id) !== selectedTargetBase.baseId) return b;
                      return {
                        ...b,
                        storageContainers: buildOptions.replaceExistingStructures
                          ? nextContainers
                          : [...(b.storageContainers ?? []), ...nextContainers],
                      };
                    }),
                  },
            ),
          };
          const applied = applyBlueprintExtrasToWorld(updatedWorld, filteredBp, buildOptions, {
            guildId: selectedTargetBase.guildId,
            baseIndex: selectedTargetBase.baseIndex,
            ownerPlayerId: ownerId,
          });
          onWorldReplaced(applied.nextWorld);
        }
        setPasteMsg(
          `Applied ${total} objects to "${selectedTargetBase.name}"${skippedUnknownCount > 0 ? ` (${skippedUnknownCount} unknown skipped)` : ''}.`,
        );
      }
    } catch (err) {
      setPasteErr(err instanceof Error ? err.message : 'Blueprint paste failed.');
    } finally {
      setPasteBusy(false);
    }
  };

  const content = (
    <div className={inline ? 'space-y-4' : 'flex max-h-[90vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-[#252c3d] dark:bg-[#0f141e]'}>
      {/* Header */}
      <div className={`flex flex-wrap items-center justify-between gap-3 ${inline ? 'rounded-xl border border-slate-200 bg-white p-4 dark:border-[#222838] dark:bg-[#11151e]' : 'border-b border-slate-200 px-5 py-3.5 dark:border-[#222838]'}`}>
        <div>
          <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">
            Base Blueprint Copy / Paste
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Portable local-coordinate JSON with stripped ownership, 2D footprint preview, GUID regeneration, and collision checks.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <div className="flex rounded-md border border-slate-300 bg-slate-100 p-0.5 dark:border-[#2c3448] dark:bg-[#171c28]">
            <button
              type="button"
              onClick={() => setMode('export')}
              className={`inline-flex h-7 items-center gap-1.5 rounded px-2.5 text-xs font-semibold transition-colors ${
                mode === 'export'
                  ? 'bg-white text-slate-900 shadow-sm dark:bg-[#232b3e] dark:text-white'
                  : 'text-slate-500 hover:text-slate-900 dark:text-slate-400'
              }`}
            >
              <Download className="h-3.5 w-3.5" />
              Export
            </button>
            <button
              type="button"
              onClick={() => setMode('paste')}
              className={`inline-flex h-7 items-center gap-1.5 rounded px-2.5 text-xs font-semibold transition-colors ${
                mode === 'paste'
                  ? 'bg-white text-slate-900 shadow-sm dark:bg-[#232b3e] dark:text-white'
                  : 'text-slate-500 hover:text-slate-900 dark:text-slate-400'
              }`}
            >
              <ClipboardPaste className="h-3.5 w-3.5" />
              Paste &amp; Preview
            </button>
          </div>
          {!inline && onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Close blueprint modal"
              className="flex h-8 w-8 items-center justify-center rounded-md border border-slate-300 text-slate-500 hover:bg-slate-100 dark:border-[#2c3448] dark:text-slate-300 dark:hover:bg-[#1c2333]"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>

      {/* Body */}
      <div className={inline ? 'space-y-4' : 'overflow-y-auto p-5'}>
        {mode === 'export' ? (
          <div className="grid gap-4 lg:grid-cols-2">
            <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-4 dark:border-[#222838] dark:bg-[#11151e]">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                1. Export Base as Portable Blueprint
              </h3>
              {allBases.length === 0 ? (
                <div className="rounded-lg border border-dashed border-slate-300 p-6 text-center text-xs text-slate-500 dark:border-[#2c3448]">
                  Open a Palworld save with at least one Base Camp to export its layout.
                </div>
              ) : (
                <>
                  <div>
                    <label className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                      Source Base Camp
                    </label>
                    <select
                      value={selectedSourceBase?.baseId || ''}
                      onChange={(e) => setSourceBaseId(e.target.value)}
                      className="h-9 w-full rounded-md border border-slate-300 bg-slate-50 px-2.5 text-xs text-slate-900 dark:border-[#2c3448] dark:bg-[#171c28] dark:text-white"
                    >
                      {allBases.map((b) => (
                        <option key={b.baseId} value={b.baseId}>
                          {b.name} — {b.guildName} ({b.storageContainers.length} containers)
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div>
                      <label className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                        Blueprint Name
                      </label>
                      <input
                        type="text"
                        value={bpName}
                        onChange={(e) => setBpName(e.target.value)}
                        placeholder={selectedSourceBase ? `${selectedSourceBase.name} Blueprint` : 'My Base'}
                        className="h-9 w-full rounded-md border border-slate-300 bg-slate-50 px-2.5 text-xs text-slate-900 dark:border-[#2c3448] dark:bg-[#171c28] dark:text-white"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                        Author Tag
                      </label>
                      <input
                        type="text"
                        value={bpAuthor}
                        onChange={(e) => setBpAuthor(e.target.value)}
                        className="h-9 w-full rounded-md border border-slate-300 bg-slate-50 px-2.5 text-xs text-slate-900 dark:border-[#2c3448] dark:bg-[#171c28] dark:text-white"
                      />
                    </div>
                  </div>
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                        Copy Preset
                      </span>
                      <button
                        type="button"
                        onClick={() => setShowCopyToggles((v) => !v)}
                        className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-600 hover:underline dark:text-blue-400"
                      >
                        {showCopyToggles ? 'Hide toggles' : 'Show toggles'} (
                        {Object.values(copyOptions).filter(Boolean).length}/
                        {BLUEPRINT_COPY_OPTION_DEFS.length})
                        {showCopyToggles ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
                      </button>
                    </div>
                    <div className="grid grid-cols-3 gap-1.5">
                      {(
                        [
                          ['blueprint', 'Structure Only'],
                          ['configured', 'Configured'],
                          ['full', 'Full Migration'],
                        ] as const
                      ).map(([pId, pLabel]) => (
                        <button
                          key={pId}
                          type="button"
                          onClick={() => applyCopyPreset(pId)}
                          className={`h-8 rounded-md text-[11px] font-semibold transition-colors ${
                            copyPreset === pId
                              ? 'bg-blue-600 text-white shadow-sm'
                              : 'border border-slate-300 bg-slate-50 text-slate-700 hover:bg-slate-100 dark:border-[#2c3448] dark:bg-[#171c28] dark:text-slate-300'
                          }`}
                        >
                          {pLabel}
                        </button>
                      ))}
                    </div>
                  </div>

                  {showCopyToggles && (
                    <div className="max-h-56 space-y-2 overflow-y-auto rounded-lg border border-slate-200 bg-slate-50 p-3 dark:border-[#252c3d] dark:bg-[#0d111a]">
                      {BLUEPRINT_COPY_OPTION_DEFS.map((def) => (
                        <label
                          key={def.key}
                          className="flex cursor-pointer items-start gap-2 select-none"
                        >
                          <input
                            type="checkbox"
                            checked={copyOptions[def.key]}
                            onChange={() => toggleCopyOption(def.key)}
                            className="mt-0.5 h-3.5 w-3.5 shrink-0 accent-blue-600"
                          />
                          <span className="leading-snug">
                            <span className="block text-xs font-semibold text-slate-900 dark:text-white">
                              {def.label}
                            </span>
                            <span className="block text-[10px] text-slate-500 dark:text-slate-400">
                              {def.description}
                            </span>
                          </span>
                        </label>
                      ))}
                    </div>
                  )}

                  <div className="flex items-center gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/5 px-3 py-2 text-[11px] text-emerald-700 dark:text-emerald-300">
                    <ShieldCheck className="h-4 w-4 shrink-0" />
                    <span>
                      Computes <code className="font-mono">local_pos = world_pos - palbox_pos</code> and strips player/guild ownership UIDs automatically.
                    </span>
                  </div>
                  {exportErr && (
                    <div className="rounded-lg border border-red-500/40 bg-red-500/10 p-2.5 text-xs text-red-600 dark:text-red-300">
                      {exportErr}
                    </div>
                  )}
                  <button
                    type="button"
                    disabled={exportBusy}
                    onClick={handleExport}
                    className="inline-flex h-9 w-full items-center justify-center gap-2 rounded-lg bg-emerald-600 px-4 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
                  >
                    {exportBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
                    Extract Blueprint JSON
                  </button>
                </>
              )}
            </div>

            <div className="flex flex-col rounded-xl border border-slate-200 bg-white p-4 dark:border-[#222838] dark:bg-[#11151e]">
              <h3 className="mb-2 text-sm font-bold text-slate-900 dark:text-white">
                2. Export Summary
              </h3>
              {!exportedBp ? (
                <div className="flex flex-1 items-center justify-center rounded-lg border border-dashed border-slate-300 p-8 text-center text-xs text-slate-500 dark:border-[#2c3448]">
                  Click “Extract Blueprint JSON” to inspect and download your base layout.
                </div>
              ) : (
                <div className="space-y-3">
                  <div className="grid grid-cols-3 gap-2 text-center">
                    <div className="rounded-lg border border-sky-500/30 bg-sky-500/10 p-2.5">
                      <div className="font-mono text-lg font-bold text-sky-600 dark:text-sky-300">
                        {exportedBp.structures.length}
                      </div>
                      <div className="text-[10px] font-semibold uppercase text-slate-500">Structures</div>
                    </div>
                    <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-2.5">
                      <div className="font-mono text-lg font-bold text-amber-600 dark:text-amber-300">
                        {exportedBp.workstations.length}
                      </div>
                      <div className="text-[10px] font-semibold uppercase text-slate-500">Workstations</div>
                    </div>
                    <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-2.5">
                      <div className="font-mono text-lg font-bold text-emerald-600 dark:text-emerald-300">
                        {exportedBp.storageGroups?.length ?? 0}
                      </div>
                      <div className="text-[10px] font-semibold uppercase text-slate-500">Storage</div>
                    </div>
                  </div>
                  <div className="rounded-lg bg-slate-50 p-2.5 font-mono text-[11px] text-slate-600 dark:bg-[#0b0f17] dark:text-slate-300">
                    Origin Palbox: ({exportedBp.originOffset.x}, {exportedBp.originOffset.y}, {exportedBp.originOffset.z})
                    <br />
                    Ownership Stripped: {exportedBp.ownershipStripped ? 'Yes' : 'No'}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        triggerJsonDownload(
                          exportedBp,
                          `${exportedBp.blueprintName.replace(/[^a-z0-9_-]+/gi, '_').toLowerCase()}.blueprint.json`,
                        )
                      }
                      className="inline-flex h-8 flex-1 items-center justify-center gap-1.5 rounded-md bg-blue-600 px-3 text-xs font-semibold text-white hover:bg-blue-500"
                    >
                      <Download className="h-3.5 w-3.5" />
                      Download JSON
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          await navigator.clipboard.writeText(JSON.stringify(exportedBp, null, 2));
                          setCopied(true);
                          setTimeout(() => setCopied(false), 1800);
                        } catch {
                          onNotify('Could not copy JSON.');
                        }
                      }}
                      className="inline-flex h-8 items-center gap-1.5 rounded-md border border-slate-300 px-3 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-[#2c3448] dark:text-slate-200 dark:hover:bg-[#1a2030]"
                    >
                      {copied ? <Check className="h-3.5 w-3.5 text-emerald-500" /> : <Copy className="h-3.5 w-3.5" />}
                      {copied ? 'Copied' : 'Copy'}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setLoadedBp(exportedBp);
                        setBuildOptions((prev) => buildOptionsFromCopyOptions(exportedBp, prev));
                        setYawDeg(0);
                        setNudgeX(0);
                        setNudgeY(0);
                        setNudgeZ(0);
                        setMode('paste');
                      }}
                      className="inline-flex h-8 items-center gap-1.5 rounded-md border border-emerald-500/50 bg-emerald-500/10 px-3 text-xs font-semibold text-emerald-700 hover:bg-emerald-500/20 dark:text-emerald-300"
                    >
                      Send to Preview
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        ) : (
          <div className="grid gap-4 xl:grid-cols-[1fr_360px]">
            {/* Left: Synced 2D / 3D / Split View Dual Footprint Preview */}
            <div className="flex flex-col rounded-xl border border-slate-200 bg-white p-4 dark:border-[#222838] dark:bg-[#11151e]">
              {/* Floating viewport controls toolbar */}
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2">
                  <div className="flex rounded-md border border-slate-300 bg-slate-100 p-0.5 dark:border-[#2c3448] dark:bg-[#0d111a]">
                    {(
                      [
                        ['2d', '2D'],
                        ['3d', '3D'],
                        ['split', 'Split View'],
                      ] as const
                    ).map(([vm, label]) => (
                      <button
                        key={vm}
                        type="button"
                        onClick={() => setViewMode(vm)}
                        className={`h-6 rounded px-2.5 text-[11px] font-semibold transition-colors ${
                          viewMode === vm
                            ? 'bg-blue-600 text-white shadow-sm'
                            : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                  <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-600 dark:text-slate-300">
                    <span>Snap</span>
                    <select
                      value={snapCm}
                      onChange={(e) => setSnapCm(Number(e.target.value))}
                      className="h-6 rounded border border-slate-300 bg-slate-50 px-1.5 font-mono text-[10px] dark:border-[#2c3448] dark:bg-[#171c28] dark:text-white"
                    >
                      <option value={1}>1 cm</option>
                      <option value={25}>25 cm</option>
                      <option value={50}>50 cm</option>
                      <option value={100}>100 cm</option>
                      <option value={200}>200 cm</option>
                    </select>
                  </label>
                </div>
                <span className="font-mono text-[10px] text-slate-500 dark:text-slate-400">
                  {buildOptions.replaceExistingStructures ? 'Replace mode' : 'Merge mode'}
                  {filteredBuildState && filteredBuildState.skippedUnknownCount > 0
                    ? ` · ${filteredBuildState.skippedUnknownCount} unknown skipped`
                    : ''}
                </span>
              </div>

              <div className={viewMode === 'split' ? 'grid gap-3 md:grid-cols-2' : 'block'}>
                {viewMode !== '3d' && (
                  <div className="relative flex items-center justify-center overflow-hidden rounded-lg border border-slate-300 bg-[#0b111d] dark:border-[#252f44]">
                    <svg
                      viewBox={`0 0 ${PREVIEW_SIZE} ${PREVIEW_SIZE}`}
                      className="block h-[400px] w-full max-w-[440px]"
                    >
                      {/* Grid lines (every 1000cm = 10m) */}
                      {[-3000, -2000, -1000, 0, 1000, 2000, 3000].map((cm) => {
                        const p = PREVIEW_HALF + cm * CM_TO_PX;
                        return (
                          <g key={cm}>
                            <line
                              x1={p}
                              y1={0}
                              x2={p}
                              y2={PREVIEW_SIZE}
                              stroke={cm === 0 ? '#2b3b55' : '#182235'}
                              strokeWidth={cm === 0 ? 1.5 : 1}
                            />
                            <line
                              x1={0}
                              y1={p}
                              x2={PREVIEW_SIZE}
                              y2={p}
                              stroke={cm === 0 ? '#2b3b55' : '#182235'}
                              strokeWidth={cm === 0 ? 1.5 : 1}
                            />
                          </g>
                        );
                      })}

                      {/* Base camp 35m perimeter ring */}
                      <circle
                        cx={PREVIEW_HALF}
                        cy={PREVIEW_HALF}
                        r={DEFAULT_BASE_RADIUS_CM * CM_TO_PX}
                        fill="rgba(16, 185, 129, 0.05)"
                        stroke="#10b981"
                        strokeWidth={1.5}
                        strokeDasharray="6 4"
                      />

                      {/* Origin Palbox marker */}
                      <rect
                        x={PREVIEW_HALF - 5}
                        y={PREVIEW_HALF - 5}
                        width={10}
                        height={10}
                        rx={2}
                        fill="#38bdf8"
                        stroke="#e0f2fe"
                        strokeWidth={1}
                      />

                      {/* Transformed items */}
                      {preview?.items.map((item) => {
                        const cx = PREVIEW_HALF + item.localX * CM_TO_PX;
                        const cy = PREVIEW_HALF + item.localY * CM_TO_PX;
                        const r = Math.max(4, item.radiusCm * CM_TO_PX);
                        const hasWarn = Boolean(item.collision?.outOfBounds || item.collision?.overlappingWith?.length);
                        const hasHeight = Boolean(item.collision?.heightWarning);
                        const fill =
                          item.category === 'storage'
                            ? '#10b981'
                            : item.category === 'workstation'
                              ? '#f59e0b'
                              : '#38bdf8';
                        const yawRad = (item.yawRotation * Math.PI) / 180;
                        return (
                          <g
                            key={item.id}
                            onMouseEnter={() => setHoveredItem(item)}
                            onMouseLeave={() => setHoveredItem(null)}
                            className="cursor-pointer"
                          >
                            {hasHeight && (
                              <circle
                                cx={cx}
                                cy={cy}
                                r={r + 4}
                                fill="none"
                                stroke="#eab308"
                                strokeWidth={1.2}
                                strokeDasharray="2 2"
                              />
                            )}
                            <circle
                              cx={cx}
                              cy={cy}
                              r={r}
                              fill={hasWarn ? 'rgba(244,63,94,0.35)' : `${fill}44`}
                              stroke={hasWarn ? '#f43f5e' : fill}
                              strokeWidth={hasWarn || hoveredItem?.id === item.id ? 2 : 1.3}
                            />
                            <line
                              x1={cx}
                              y1={cy}
                              x2={cx + Math.cos(yawRad) * (r + 3)}
                              y2={cy + Math.sin(yawRad) * (r + 3)}
                              stroke={hasWarn ? '#fda4af' : '#ffffff'}
                              strokeWidth={1}
                            />
                          </g>
                        );
                      })}
                    </svg>

                    {hoveredItem && (
                      <div className="pointer-events-none absolute left-2 top-2 max-w-[260px] rounded-md border border-slate-700 bg-slate-950/95 px-2.5 py-1.5 text-[11px] text-slate-100 shadow-lg">
                        <div className="font-semibold">{hoveredItem.label}</div>
                        <div className="font-mono text-[10px] text-slate-400">
                          {hoveredItem.category} · Local ({hoveredItem.localX}, {hoveredItem.localY}, {hoveredItem.localZ}) · {Math.round(hoveredItem.yawRotation)}°
                        </div>
                        {hoveredItem.collision?.outOfBounds && (
                          <div className="text-[10px] font-semibold text-rose-400">Outside 35m base perimeter</div>
                        )}
                        {hoveredItem.collision?.overlappingWith && (
                          <div className="text-[10px] font-semibold text-rose-400">
                            Overlaps: {hoveredItem.collision.overlappingWith.slice(0, 2).join(', ')}
                          </div>
                        )}
                        {hoveredItem.collision?.heightWarning && (
                          <div className="text-[10px] font-semibold text-amber-400">
                            Height flag: {hoveredItem.collision.heightWarning} terrain offset
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}

                {viewMode !== '2d' && (
                  <BlueprintPreview3D
                    items={preview?.items ?? []}
                    active
                    height={400}
                    baseRadiusCm={DEFAULT_BASE_RADIUS_CM}
                    hoveredId={hoveredItem?.id ?? null}
                  />
                )}
              </div>

              <div className="mt-2.5 flex flex-wrap items-center justify-center gap-3 text-[10px] text-slate-500 dark:text-slate-400">
                <span className="inline-flex items-center gap-1">
                  <span className="h-2.5 w-2.5 rounded-full bg-sky-400" /> Structure
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="h-2.5 w-2.5 rounded-full bg-amber-400" /> Workstation
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="h-2.5 w-2.5 rounded-full bg-emerald-400" /> Storage
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="h-2.5 w-2.5 rounded-full border border-rose-500 bg-rose-500/40" /> Collision / OOB
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="h-2.5 w-2.5 rounded-full border border-dashed border-amber-400" /> Height delta
                </span>
              </div>
            </div>

            {/* Right: Controls, Collision Checks & Paste Commit */}
            <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-4 dark:border-[#222838] dark:bg-[#11151e]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  Load &amp; Position Blueprint
                </h3>
                <button
                  type="button"
                  onClick={() => fileRef.current?.click()}
                  className="inline-flex h-8 items-center gap-1.5 rounded-md border border-slate-300 bg-slate-50 px-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-[#2c3448] dark:bg-[#171c28] dark:text-slate-200"
                >
                  <Upload className="h-3.5 w-3.5" />
                  Load .blueprint.json
                </button>
                <input
                  ref={fileRef}
                  type="file"
                  accept=".json,application/json"
                  className="hidden"
                  onChange={(e) => {
                    void handleImportFile(e.target.files?.[0]);
                    e.target.value = '';
                  }}
                />
              </div>

              {loadedBp ? (
                <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs dark:border-[#252c3d] dark:bg-[#0d111a]">
                  <div className="font-semibold text-slate-900 dark:text-white">{loadedBp.blueprintName}</div>
                  <div className="font-mono text-[10px] text-slate-500">
                    {loadedBp.structures.length} structures · {loadedBp.workstations.length} workstations ·{' '}
                    {loadedBp.storageGroups?.length ?? 0} storage · By {loadedBp.author}
                  </div>
                  {(loadedBp.workerPals?.length ||
                    loadedBp.palboxPals?.length ||
                    loadedBp.dimensionPals?.length ||
                    loadedBp.guildChestItems?.length) ? (
                    <div className="mt-0.5 font-mono text-[10px] text-blue-600 dark:text-blue-300">
                      Extras:{' '}
                      {[
                        loadedBp.workerPals?.length ? `${loadedBp.workerPals.length} workers` : null,
                        loadedBp.palboxPals?.length ? `${loadedBp.palboxPals.length} palbox` : null,
                        loadedBp.dimensionPals?.length ? `${loadedBp.dimensionPals.length} DPS` : null,
                        loadedBp.viewingCagePals?.length ? `${loadedBp.viewingCagePals.length} viewing cage` : null,
                        loadedBp.guildChestItems?.length ? `${loadedBp.guildChestItems.length} guild chest` : null,
                        loadedBp.guildLabResearch?.length ? `${loadedBp.guildLabResearch.length} lab` : null,
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </div>
                  ) : null}
                </div>
              ) : (
                <div className="rounded-lg border border-dashed border-slate-300 p-4 text-center text-xs text-slate-500 dark:border-[#2c3448]">
                  Export a base first or load any portable <code className="font-mono">.blueprint.json</code> file.
                </div>
              )}

              <div>
                <label className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                  Target Base Camp
                </label>
                <select
                  value={selectedTargetBase?.baseId || ''}
                  onChange={(e) => setTargetBaseId(e.target.value)}
                  className="h-9 w-full rounded-md border border-slate-300 bg-slate-50 px-2.5 text-xs text-slate-900 dark:border-[#2c3448] dark:bg-[#171c28] dark:text-white"
                >
                  {allBases.length === 0 ? (
                    <option value="">No base camp loaded</option>
                  ) : (
                    allBases.map((b) => (
                      <option key={b.baseId} value={b.baseId}>
                        {b.name} — {b.guildName}
                      </option>
                    ))
                  )}
                </select>
              </div>

              {/* Build & Paste Options */}
              <div className="rounded-lg border border-slate-200 p-3 dark:border-[#252c3d]">
                <button
                  type="button"
                  onClick={() => setShowBuildToggles((v) => !v)}
                  className="flex w-full items-center justify-between text-xs font-semibold text-slate-700 dark:text-slate-200"
                >
                  <span>Build &amp; Paste Options</span>
                  <span className="inline-flex items-center gap-1 text-[11px] text-blue-600 dark:text-blue-400">
                    {showBuildToggles ? 'Hide' : 'Show'}
                    {showBuildToggles ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                  </span>
                </button>
                {showBuildToggles && (
                  <div className="mt-2.5 max-h-48 space-y-2 overflow-y-auto border-t border-slate-200 pt-2 dark:border-[#222838]">
                    {BLUEPRINT_BUILD_SAFEGUARD_DEFS.map((def) => (
                      <label
                        key={def.key}
                        className="flex cursor-pointer items-start gap-2 text-xs select-none"
                      >
                        <input
                          type="checkbox"
                          checked={buildOptions[def.key]}
                          onChange={() => toggleBuildOption(def.key)}
                          className="mt-0.5 h-3.5 w-3.5 shrink-0 accent-emerald-600"
                        />
                        <span className="leading-snug">
                          <span className="block text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
                            {def.label}
                          </span>
                          <span className="block text-[10px] text-slate-500 dark:text-slate-400">
                            {def.description}
                          </span>
                        </span>
                      </label>
                    ))}
                    <div className="grid grid-cols-1 gap-1.5 border-t border-slate-200 pt-2 dark:border-[#222838]">
                      {BLUEPRINT_COPY_OPTION_DEFS.filter((d) => d.key !== 'baseIdentity').map((def) => {
                        const k = def.key as keyof BlueprintBuildOptions;
                        return (
                          <label
                            key={def.key}
                            className="flex cursor-pointer items-center gap-2 text-[11px] text-slate-700 select-none dark:text-slate-200"
                          >
                            <input
                              type="checkbox"
                              checked={buildOptions[k]}
                              onChange={() => toggleBuildOption(k)}
                              className="h-3.5 w-3.5 shrink-0 accent-blue-600"
                            />
                            <span>{def.label}</span>
                          </label>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>

              {/* Rotation & Nudge */}
              <div className="space-y-2.5 rounded-lg border border-slate-200 p-3 dark:border-[#252c3d]">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-slate-700 dark:text-slate-200">
                    Yaw Rotation: <span className="font-mono text-blue-500">{yawDeg}°</span>
                  </span>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => setYawDeg((d) => (d + 270) % 360)}
                      className="rounded border border-slate-300 p-1 text-slate-600 hover:bg-slate-100 dark:border-[#2c3448] dark:text-slate-300"
                      title="Rotate -90°"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setYawDeg((d) => (d + 90) % 360)}
                      className="rounded border border-slate-300 p-1 text-slate-600 hover:bg-slate-100 dark:border-[#2c3448] dark:text-slate-300"
                      title="Rotate +90°"
                    >
                      <RotateCw className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setYawDeg(0);
                        setNudgeX(0);
                        setNudgeY(0);
                        setNudgeZ(0);
                      }}
                      className="rounded border border-slate-300 px-2 py-0.5 text-[10px] font-semibold text-slate-600 hover:bg-slate-100 dark:border-[#2c3448] dark:text-slate-300"
                    >
                      Reset
                    </button>
                  </div>
                </div>
                <input
                  type="range"
                  min={0}
                  max={359}
                  value={yawDeg}
                  onChange={(e) => setYawDeg(Number(e.target.value))}
                  className="h-1.5 w-full accent-blue-500"
                />

                <div className="grid grid-cols-3 gap-2 pt-1 text-[11px]">
                  <label className="space-y-1">
                    <span className="font-mono text-slate-500">Nudge X (cm)</span>
                    <input
                      type="number"
                      step={snapCm}
                      value={nudgeX}
                      onChange={(e) => setNudgeX(Number(e.target.value) || 0)}
                      className="h-8 w-full rounded border border-slate-300 bg-slate-50 px-2 font-mono text-xs text-slate-900 dark:border-[#2c3448] dark:bg-[#171c28] dark:text-white"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="font-mono text-slate-500">Nudge Y (cm)</span>
                    <input
                      type="number"
                      step={snapCm}
                      value={nudgeY}
                      onChange={(e) => setNudgeY(Number(e.target.value) || 0)}
                      className="h-8 w-full rounded border border-slate-300 bg-slate-50 px-2 font-mono text-xs text-slate-900 dark:border-[#2c3448] dark:bg-[#171c28] dark:text-white"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="font-mono text-slate-500">Nudge Z (cm)</span>
                    <input
                      type="number"
                      step={Math.max(1, Math.round(snapCm / 2))}
                      value={nudgeZ}
                      onChange={(e) => setNudgeZ(Number(e.target.value) || 0)}
                      className="h-8 w-full rounded border border-slate-300 bg-slate-50 px-2 font-mono text-xs text-slate-900 dark:border-[#2c3448] dark:bg-[#171c28] dark:text-white"
                    />
                  </label>
                </div>
              </div>

              {/* Collision Report */}
              {preview && (
                <div
                  className={`rounded-lg border p-3 text-xs ${
                    preview.summary.hasAnyWarning
                      ? 'border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-200'
                      : 'border-emerald-500/40 bg-emerald-500/10 text-emerald-800 dark:text-emerald-200'
                  }`}
                >
                  <div className="flex items-center gap-2 font-semibold">
                    {preview.summary.hasAnyWarning ? (
                      <AlertTriangle className="h-4 w-4 shrink-0" />
                    ) : (
                      <CheckCircle2 className="h-4 w-4 shrink-0" />
                    )}
                    <span>
                      {preview.summary.hasAnyWarning
                        ? 'Potential Terrain / Collision Flags Detected'
                        : 'Footprint Clear — No Collisions Detected'}
                    </span>
                  </div>
                  <div className="mt-1 font-mono text-[10px]">
                    Items: {preview.summary.totalItems} · Out-of-bounds: {preview.summary.outOfBoundsCount} · Overlaps:{' '}
                    {preview.summary.overlapCount} · Height flags: {preview.summary.heightWarningCount}
                  </div>
                </div>
              )}

              {pasteErr && (
                <div className="rounded-lg border border-red-500/40 bg-red-500/10 p-2.5 text-xs text-red-600 dark:text-red-300">
                  {pasteErr}
                </div>
              )}
              {pasteMsg && (
                <div className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 p-2.5 text-xs text-emerald-700 dark:text-emerald-300">
                  {pasteMsg}
                </div>
              )}

              {!confirmPaste ? (
                <button
                  type="button"
                  disabled={!loadedBp || !selectedTargetBase || pasteBusy}
                  onClick={() => setConfirmPaste(true)}
                  className="inline-flex h-9 w-full items-center justify-center gap-2 rounded-lg bg-emerald-600 px-4 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-40"
                >
                  {pasteBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <ClipboardPaste className="h-4 w-4" />}
                  Paste Blueprint &amp; Regenerate GUIDs
                </button>
              ) : (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-blue-500/40 bg-blue-500/10 p-2.5 text-xs">
                  <span className="font-medium text-blue-700 dark:text-blue-200">
                    Confirm backup + atomic paste of {preview?.summary.totalItems ?? 0} objects into {selectedTargetBase?.name}?
                  </span>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => setConfirmPaste(false)}
                      className="h-7 rounded border border-slate-300 px-2.5 text-[11px] font-semibold text-slate-700 dark:border-[#2c3448] dark:text-slate-200"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={handleConfirmPaste}
                      className="h-7 rounded bg-emerald-600 px-3 text-[11px] font-semibold text-white hover:bg-emerald-500"
                    >
                      Confirm Paste
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );

  if (inline) return content;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
      {content}
    </div>
  );
}
