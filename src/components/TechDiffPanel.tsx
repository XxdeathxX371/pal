/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useMemo, useRef, useState } from 'react';
import {
  CheckSquare,
  GitCompare,
  Loader2,
  MapPin,
  Merge,
  ScrollText,
  Search,
  ShieldCheck,
  Sparkles,
  Square,
  Upload,
} from 'lucide-react';
import { uploadSaveFiles } from '../api/saveApi';
import { ITEM_MAP } from '../assets/entities';
import type { WorldSaveState } from '../types/palstudio';
import { computeUnlockDiff, mergeUnlocksIntoWorld } from '../utils/saveUnlockDiff';

interface TechDiffPanelProps {
  activeWorld: WorldSaveState | null;
  onMergeIntoActiveWorld: (nextWorld: WorldSaveState, summaryMsg: string) => void;
  onNotify: (msg: string) => void;
}

type DiffCategory = 'technologies' | 'schematics' | 'fastTravel';
type BucketView = 'onlyInSource' | 'inBoth' | 'onlyInTarget';

function formatUnlockLabel(category: DiffCategory, id: string): string {
  if (category === 'schematics' && ITEM_MAP[id]?.name) {
    return `${ITEM_MAP[id].name} (${id})`;
  }
  return id.replace(/_/g, ' ');
}

export function TechDiffPanel({
  activeWorld,
  onMergeIntoActiveWorld,
  onNotify,
}: TechDiffPanelProps) {
  const [sourceWorld, setSourceWorld] = useState<WorldSaveState | null>(null);
  const [sourceBusy, setSourceBusy] = useState(false);
  const [sourceErr, setSourceErr] = useState<string | null>(null);
  const [sourcePlayerId, setSourcePlayerId] = useState('');
  const [targetPlayerId, setTargetPlayerId] = useState('');

  const [category, setCategory] = useState<DiffCategory>('technologies');
  const [bucket, setBucket] = useState<BucketView>('onlyInSource');
  const [search, setSearch] = useState('');

  const [selectedTech, setSelectedTech] = useState<Set<string>>(() => new Set());
  const [selectedSchematics, setSelectedSchematics] = useState<Set<string>>(() => new Set());
  const [selectedFt, setSelectedFt] = useState<Set<string>>(() => new Set());

  const srcInputRef = useRef<HTMLInputElement>(null);

  const sourcePlayer = useMemo(
    () => sourceWorld?.players.find((p) => p.id === sourcePlayerId) ?? sourceWorld?.players[0] ?? null,
    [sourceWorld, sourcePlayerId],
  );
  const targetPlayer = useMemo(
    () => activeWorld?.players.find((p) => p.id === targetPlayerId) ?? activeWorld?.players[0] ?? null,
    [activeWorld, targetPlayerId],
  );

  const diff = useMemo(
    () => computeUnlockDiff(sourceWorld, sourcePlayer, activeWorld, targetPlayer),
    [sourceWorld, sourcePlayer, activeWorld, targetPlayer],
  );

  const currentSelection =
    category === 'technologies'
      ? selectedTech
      : category === 'schematics'
        ? selectedSchematics
        : selectedFt;

  const setCurrentSelection = (next: Set<string>) => {
    if (category === 'technologies') setSelectedTech(next);
    else if (category === 'schematics') setSelectedSchematics(next);
    else setSelectedFt(next);
  };

  const visibleIds = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = diff[category][bucket];
    if (!q) return list;
    return list.filter((id) => formatUnlockLabel(category, id).toLowerCase().includes(q) || id.toLowerCase().includes(q));
  }, [diff, category, bucket, search]);

  const totalSelected = selectedTech.size + selectedSchematics.size + selectedFt.size;

  const handleLoadSourceSave = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setSourceBusy(true);
    setSourceErr(null);
    try {
      const list = Array.from(files);
      const res = await uploadSaveFiles(list, 'steam');
      if (!res.ok) throw new Error(res.error);
      setSourceWorld(res.world);
      setSourcePlayerId(res.world.players[0]?.id ?? '');
      setSelectedTech(new Set());
      setSelectedSchematics(new Set());
      setSelectedFt(new Set());
      onNotify(`Loaded source save "${res.world.worldName}" in read-only diff mode.`);
    } catch (err) {
      setSourceErr(err instanceof Error ? err.message : 'Failed loading source save.');
    } finally {
      setSourceBusy(false);
    }
  };

  const toggleItem = (id: string) => {
    if (bucket !== 'onlyInSource') return;
    const next = new Set(currentSelection);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setCurrentSelection(next);
  };

  const selectAllVisible = () => {
    if (bucket !== 'onlyInSource') return;
    const next = new Set(currentSelection);
    for (const id of visibleIds) next.add(id);
    setCurrentSelection(next);
  };

  const handleMerge = () => {
    if (!activeWorld || !targetPlayer || totalSelected === 0) return;
    const nextWorld = mergeUnlocksIntoWorld(activeWorld, targetPlayer.id, {
      technologies: Array.from(selectedTech),
      schematics: Array.from(selectedSchematics),
      fastTravel: Array.from(selectedFt),
    });
    const summary = `Merged ${selectedTech.size} technologies, ${selectedSchematics.size} schematics, and ${selectedFt.size} fast-travel markers into ${targetPlayer.name} (Pal roster untouched).`;
    setSelectedTech(new Set());
    setSelectedSchematics(new Set());
    setSelectedFt(new Set());
    onMergeIntoActiveWorld(nextWorld, summary);
  };

  return (
    <div className="space-y-4">
      {/* Side-by-Side Save Pickers */}
      <div className="grid gap-4 lg:grid-cols-2">
        {/* Source Save (Read-Only) */}
        <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-[#222838] dark:bg-[#11151e]">
          <div className="mb-2 flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-blue-600 dark:text-blue-400">
              <GitCompare className="h-3.5 w-3.5" />
              Source Save (Read-Only)
            </span>
            <button
              type="button"
              disabled={sourceBusy}
              onClick={() => srcInputRef.current?.click()}
              className="inline-flex h-8 items-center gap-1.5 rounded-md bg-blue-600 px-3 text-xs font-semibold text-white hover:bg-blue-500 disabled:opacity-50"
            >
              {sourceBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />}
              Load Source Save
            </button>
            <input
              ref={srcInputRef}
              type="file"
              multiple
              webkitdirectory=""
              className="hidden"
              onChange={(e) => {
                void handleLoadSourceSave(e.target.files);
                e.target.value = '';
              }}
            />
          </div>

          {sourceErr && (
            <div className="mb-2 rounded border border-red-500/40 bg-red-500/10 p-2 text-xs text-red-600 dark:text-red-300">
              {sourceErr}
            </div>
          )}

          {sourceWorld ? (
            <div className="space-y-2">
              <div className="text-xs font-semibold text-slate-900 dark:text-white">
                {sourceWorld.worldName} ({sourceWorld.players.length} players)
              </div>
              <select
                value={sourcePlayer?.id || ''}
                onChange={(e) => setSourcePlayerId(e.target.value)}
                className="h-8 w-full rounded border border-slate-300 bg-slate-50 px-2 text-xs text-slate-900 dark:border-[#2c3448] dark:bg-[#171c28] dark:text-white"
              >
                {sourceWorld.players.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} — {p.unlockedTechIds.length} techs · {p.unlockedFastTravelIds?.length ?? 0} FT
                  </option>
                ))}
              </select>
            </div>
          ) : (
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Upload a reference save folder to compare unlocked technologies, schematics, and fast-travel markers without modifying either save.
            </p>
          )}
        </div>

        {/* Target Save (Active Workspace) */}
        <div className="rounded-xl border border-emerald-500/35 bg-white p-4 dark:bg-[#11151e]">
          <div className="mb-2 flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-emerald-600 dark:text-emerald-400">
              <ShieldCheck className="h-3.5 w-3.5" />
              Target Save (Active Session)
            </span>
            <span className="rounded border border-emerald-500/40 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">
              Pal Roster Protected
            </span>
          </div>

          {activeWorld ? (
            <div className="space-y-2">
              <div className="text-xs font-semibold text-slate-900 dark:text-white">
                {activeWorld.worldName} ({activeWorld.pals.length} Pals preserved untouched)
              </div>
              <select
                value={targetPlayer?.id || ''}
                onChange={(e) => setTargetPlayerId(e.target.value)}
                className="h-8 w-full rounded border border-slate-300 bg-slate-50 px-2 text-xs text-slate-900 dark:border-[#2c3448] dark:bg-[#171c28] dark:text-white"
              >
                {activeWorld.players.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} — {p.unlockedTechIds.length} techs · {p.unlockedFastTravelIds?.length ?? 0} FT
                  </option>
                ))}
              </select>
            </div>
          ) : (
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Open a save on the Home screen first to use it as the merge target.
            </p>
          )}
        </div>
      </div>

      {/* Category Summary Cards */}
      <div className="grid gap-3 sm:grid-cols-3">
        {(
          [
            { id: 'technologies', label: 'Technologies', icon: Sparkles, data: diff.technologies },
            { id: 'schematics', label: 'Schematics / Recipes', icon: ScrollText, data: diff.schematics },
            { id: 'fastTravel', label: 'Fast-Travel Markers', icon: MapPin, data: diff.fastTravel },
          ] as const
        ).map((cat) => {
          const Icon = cat.icon;
          const active = category === cat.id;
          return (
            <button
              key={cat.id}
              type="button"
              onClick={() => setCategory(cat.id)}
              className={`rounded-xl border p-3.5 text-left transition-colors ${
                active
                  ? 'border-blue-500 bg-blue-500/10'
                  : 'border-slate-200 bg-white hover:bg-slate-50 dark:border-[#222838] dark:bg-[#11151e] dark:hover:bg-[#161c29]'
              }`}
            >
              <div className="flex items-center gap-2 text-xs font-bold text-slate-900 dark:text-white">
                <Icon className="h-4 w-4 text-blue-500" />
                <span>{cat.label}</span>
              </div>
              <div className="mt-2 flex items-center gap-3 font-mono text-[11px] tabular-nums">
                <span className="text-emerald-600 dark:text-emerald-400">+{cat.data.onlyInSource.length} new</span>
                <span className="text-slate-500">{cat.data.inBoth.length} shared</span>
                <span className="text-amber-600 dark:text-amber-400">{cat.data.onlyInTarget.length} target-only</span>
              </div>
            </button>
          );
        })}
      </div>

      {/* Checklist & Merge Action Bar */}
      <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-[#222838] dark:bg-[#11151e]">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex rounded-md border border-slate-300 bg-slate-100 p-0.5 dark:border-[#2c3448] dark:bg-[#171c28]">
              {(
                [
                  { id: 'onlyInSource', label: `Only in Source (${diff[category].onlyInSource.length})` },
                  { id: 'inBoth', label: `In Both (${diff[category].inBoth.length})` },
                  { id: 'onlyInTarget', label: `Only in Target (${diff[category].onlyInTarget.length})` },
                ] as const
              ).map((b) => (
                <button
                  key={b.id}
                  type="button"
                  onClick={() => setBucket(b.id)}
                  className={`h-7 rounded px-2.5 text-[11px] font-semibold transition-colors ${
                    bucket === b.id
                      ? 'bg-white text-slate-900 shadow-sm dark:bg-[#232b3e] dark:text-white'
                      : 'text-slate-500 hover:text-slate-900 dark:text-slate-400'
                  }`}
                >
                  {b.label}
                </button>
              ))}
            </div>

            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-400" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Filter IDs…"
                className="h-8 w-44 rounded-md border border-slate-300 bg-slate-50 pl-8 pr-2 text-xs text-slate-900 dark:border-[#2c3448] dark:bg-[#171c28] dark:text-white"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {bucket === 'onlyInSource' && visibleIds.length > 0 && (
              <>
                <button
                  type="button"
                  onClick={selectAllVisible}
                  className="h-8 rounded border border-slate-300 px-2.5 text-[11px] font-semibold text-slate-600 hover:bg-slate-100 dark:border-[#2c3448] dark:text-slate-300"
                >
                  Select Visible ({visibleIds.length})
                </button>
                <button
                  type="button"
                  onClick={() => setCurrentSelection(new Set())}
                  className="h-8 rounded border border-slate-300 px-2.5 text-[11px] font-semibold text-slate-600 hover:bg-slate-100 dark:border-[#2c3448] dark:text-slate-300"
                >
                  Clear
                </button>
              </>
            )}

            <button
              type="button"
              disabled={!activeWorld || !targetPlayer || totalSelected === 0}
              onClick={handleMerge}
              className="inline-flex h-8 items-center gap-1.5 rounded-md bg-emerald-600 px-3 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-40"
            >
              <Merge className="h-3.5 w-3.5" />
              Merge Selected ({totalSelected})
            </button>
          </div>
        </div>

        {!sourceWorld ? (
          <div className="rounded-lg border border-dashed border-slate-300 py-10 text-center text-xs text-slate-500 dark:border-[#2c3448]">
            Load a Source Save above to compute side-by-side differences.
          </div>
        ) : visibleIds.length === 0 ? (
          <div className="rounded-lg border border-dashed border-slate-300 py-10 text-center text-xs text-slate-500 dark:border-[#2c3448]">
            No entries in this category/filter.
          </div>
        ) : (
          <div className="grid max-h-[340px] gap-1.5 overflow-y-auto pr-1 sm:grid-cols-2 lg:grid-cols-3">
            {visibleIds.slice(0, 300).map((id) => {
              const checked = currentSelection.has(id);
              const canSelect = bucket === 'onlyInSource';
              return (
                <button
                  key={id}
                  type="button"
                  disabled={!canSelect}
                  onClick={() => toggleItem(id)}
                  className={`flex items-center gap-2 rounded-lg border px-2.5 py-2 text-left text-xs transition-colors ${
                    checked
                      ? 'border-emerald-500 bg-emerald-500/10 text-emerald-800 dark:text-emerald-200'
                      : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 disabled:opacity-75 dark:border-[#222838] dark:bg-[#151a26] dark:text-slate-300'
                  }`}
                >
                  {canSelect &&
                    (checked ? (
                      <CheckSquare className="h-4 w-4 shrink-0 text-emerald-500" />
                    ) : (
                      <Square className="h-4 w-4 shrink-0 text-slate-400" />
                    ))}
                  <span className="min-w-0 truncate font-mono text-[11px]">
                    {formatUnlockLabel(category, id)}
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
