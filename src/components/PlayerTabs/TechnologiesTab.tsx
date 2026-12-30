import { useMemo, useRef, useState } from 'react';
import { AlertTriangle, Lock, Search, Unlock, Upload, X } from 'lucide-react';
import { TECH_LIST } from '../../assets/entities';
import type { PlayerProfile } from '../../types/palstudio';

interface TechnologiesTabProps {
  player: PlayerProfile;
  onUpdatePlayer: (next: PlayerProfile) => void;
  onAttachPlayerFiles?: (files: File[]) => void;
}

export function TechnologiesTab({ player, onUpdatePlayer, onAttachPlayerFiles }: TechnologiesTabProps) {
  const [search, setSearch] = useState('');
  const [kindFilter, setKindFilter] = useState<'all' | 'standard' | 'ancient'>('all');
  const attachRef = useRef<HTMLInputElement>(null);
  const missingPlayerSav = player.playerDataSource === 'level_sav_only';
  const catalogIdSet = useMemo(() => new Set(TECH_LIST.map((t) => t.id)), []);
  const unlockedSet = useMemo(() => new Set(player.unlockedTechIds), [player.unlockedTechIds]);
  const unmappedIds = useMemo(
    () => player.unlockedTechIds.filter((id) => !catalogIdSet.has(id)),
    [player.unlockedTechIds, catalogIdSet],
  );

  const tiers = useMemo(() => {
    const q = search.trim().toLowerCase();
    const map = new Map<number, typeof TECH_LIST>();
    for (const tech of TECH_LIST) {
      if (kindFilter === 'standard' && tech.isAncient) continue;
      if (kindFilter === 'ancient' && !tech.isAncient) continue;
      if (q && !`${tech.name} ${tech.id} ${tech.category}`.toLowerCase().includes(q)) continue;
      const list = map.get(tech.level) ?? [];
      list.push(tech);
      map.set(tech.level, list);
    }
    return [...map.entries()].sort((a, b) => a[0] - b[0]);
  }, [search, kindFilter]);

  function toggleTech(techId: string) {
    const next = new Set(unlockedSet);
    if (next.has(techId)) next.delete(techId);
    else next.add(techId);
    onUpdatePlayer({ ...player, unlockedTechIds: [...next] });
  }

  if (missingPlayerSav) {
    return (
      <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-6 text-center">
        <AlertTriangle className="mx-auto h-6 w-6 text-amber-600 dark:text-amber-400" />
        <h3 className="mt-2 font-display text-base font-semibold text-amber-900 dark:text-amber-200">
          Player Save File Required for Technologies &amp; Points
        </h3>
        <p className="mx-auto mt-1.5 max-w-lg text-xs text-amber-800 dark:text-amber-300">
          Only <span className="font-mono">Level.sav</span> was loaded for <span className="font-semibold">{player.name}</span>. Palworld stores unlocked recipes, Technology Points, and Ancient Technology Points inside <span className="font-mono">Players/&lt;UID&gt;.sav</span>, so values are hidden rather than shown as fake zeros.
        </p>
        {onAttachPlayerFiles && (
          <div className="mt-4">
            <button
              type="button"
              onClick={() => attachRef.current?.click()}
              className="inline-flex h-9 items-center gap-2 rounded-md bg-blue-600 px-4 text-xs font-semibold text-white hover:bg-blue-500 dark:bg-blue-500"
            >
              <Upload className="h-3.5 w-3.5" />
              <span>Attach Players/*.sav</span>
            </button>
            <input
              ref={attachRef}
              type="file"
              multiple
              accept=".sav,.zip"
              className="hidden"
              onChange={(e) => {
                if (e.target.files?.length) onAttachPlayerFiles(Array.from(e.target.files));
                e.target.value = '';
              }}
            />
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Header points, search/filter & bulk lock/unlock */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-200 bg-white/95 px-5 py-3.5 dark:border-[#232938] dark:bg-[#11151e]/95">
        <div className="flex flex-wrap items-center gap-8">
          <div>
            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              Technology Points
            </div>
            <input
              type="number"
              min={0}
              max={999}
              value={player.techPoints}
              onChange={(e) =>
                onUpdatePlayer({ ...player, techPoints: Math.max(0, Number(e.target.value) || 0) })
              }
              className="w-20 bg-transparent font-mono text-2xl font-bold tabular-nums text-slate-900 focus:outline-none dark:text-white"
            />
          </div>
          <div>
            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              Ancient Technology Points
            </div>
            <input
              type="number"
              min={0}
              max={999}
              value={player.ancientTechPoints}
              onChange={(e) =>
                onUpdatePlayer({
                  ...player,
                  ancientTechPoints: Math.max(0, Number(e.target.value) || 0),
                })
              }
              className="w-20 bg-transparent font-mono text-2xl font-bold tabular-nums text-purple-600 focus:outline-none dark:text-purple-400"
            />
          </div>
          <div className="font-mono text-xs tabular-nums text-slate-500 dark:text-slate-400">
            Unlocked: <span className="font-bold text-slate-900 dark:text-white">{unlockedSet.size}</span> / {TECH_LIST.length}
            {unmappedIds.length > 0 && (
              <span className="ml-2 text-amber-600 dark:text-amber-400" title={unmappedIds.join(', ')}>
                (+{unmappedIds.length} unmapped preserved)
              </span>
            )}
            {player.playerSavFile && (
              <span className="ml-2 rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">
                {player.playerSavFile}
              </span>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search technologies…"
              className="h-8 w-44 rounded-md border border-slate-300 bg-white pl-8 pr-6 text-xs text-slate-900 focus:border-blue-500 focus:outline-none dark:border-[#2c3448] dark:bg-[#171c28] dark:text-white"
            />
            {search && (
              <button
                type="button"
                aria-label="Clear search"
                onClick={() => setSearch('')}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
              >
                <X className="h-3 w-3" />
              </button>
            )}
          </div>

          <div className="flex items-center rounded-md border border-slate-300 bg-slate-50 p-0.5 dark:border-[#2c3448] dark:bg-[#171c28]">
            {(['all', 'standard', 'ancient'] as const).map((k) => (
              <button
                key={k}
                type="button"
                onClick={() => setKindFilter(k)}
                className={`rounded px-2 py-1 text-[11px] font-semibold capitalize ${
                  kindFilter === k
                    ? 'bg-blue-600 text-white dark:bg-blue-500'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
                }`}
              >
                {k}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() =>
              onUpdatePlayer({ ...player, techPoints: 999, ancientTechPoints: 999 })
            }
            className="inline-flex h-8 items-center gap-1 rounded-md border border-purple-500/45 bg-purple-500/10 px-2.5 text-[11px] font-semibold text-purple-700 hover:bg-purple-500/20 dark:text-purple-300"
          >
            Max Pts (999)
          </button>
          <button
            type="button"
            onClick={() => {
              const next = new Set(unlockedSet);
              for (const tech of TECH_LIST) {
                if (tech.level <= player.level) next.add(tech.id);
              }
              onUpdatePlayer({ ...player, unlockedTechIds: [...next] });
            }}
            className="inline-flex h-8 items-center gap-1 rounded-md border border-emerald-500/45 bg-emerald-500/10 px-2.5 text-[11px] font-semibold text-emerald-700 hover:bg-emerald-500/20 dark:text-emerald-300"
          >
            Unlock ≤ Lv.{player.level}
          </button>
          <button
            type="button"
            onClick={() => onUpdatePlayer({ ...player, unlockedTechIds: [] })}
            className="inline-flex h-8 items-center gap-1.5 rounded-md border border-slate-300 bg-slate-50 px-3 text-xs font-semibold uppercase tracking-wide text-slate-700 hover:bg-slate-100 dark:border-[#2c3448] dark:bg-[#171c28] dark:text-slate-200 dark:hover:bg-[#1f2636]"
          >
            <Lock className="h-3.5 w-3.5" />
            <span>Lock All</span>
          </button>
          <button
            type="button"
            onClick={() =>
              onUpdatePlayer({ ...player, unlockedTechIds: TECH_LIST.map((t) => t.id) })
            }
            className="inline-flex h-8 items-center gap-1.5 rounded-md bg-blue-600 px-3 text-xs font-semibold uppercase tracking-wide text-white hover:bg-blue-500 dark:bg-blue-500 dark:hover:bg-blue-400"
          >
            <Unlock className="h-3.5 w-3.5" />
            <span>Unlock All</span>
          </button>
        </div>
      </div>

      {/* All level-tiered technology rows (no cap) */}
      {tiers.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 py-12 text-center text-xs text-slate-500 dark:border-[#2a3142] dark:text-slate-400">
          No technologies match your search or filter.
        </div>
      ) : (
        <div className="space-y-2.5">
          {tiers.map(([level, techs]) => {
            const allTierUnlocked = techs.every((t) => unlockedSet.has(t.id));
            return (
              <div
                key={level}
                className="flex flex-col gap-2 rounded-xl border border-slate-200 bg-white/90 p-3 dark:border-[#232938] dark:bg-[#11151e]/90 sm:flex-row sm:items-stretch"
              >
                <div className="flex shrink-0 flex-row items-center justify-between gap-2 rounded-md border border-slate-200 bg-slate-100 px-2 py-1.5 dark:border-[#272e3f] dark:bg-[#171c28] sm:w-14 sm:flex-col sm:justify-center">
                  <span className="font-mono text-base font-bold tabular-nums text-slate-700 dark:text-slate-200">
                    {level}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      const next = new Set(unlockedSet);
                      for (const t of techs) {
                        if (allTierUnlocked) next.delete(t.id);
                        else next.add(t.id);
                      }
                      onUpdatePlayer({ ...player, unlockedTechIds: [...next] });
                    }}
                    className="rounded border border-slate-300 bg-white px-1.5 py-0.5 text-[9px] font-bold uppercase text-slate-600 hover:border-blue-500 hover:text-blue-600 dark:border-[#343c52] dark:bg-[#11151e] dark:text-slate-300"
                  >
                    {allTierUnlocked ? 'Lock' : 'All'}
                  </button>
                </div>
                <div className="grid flex-1 grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
                {techs.map((tech) => {
                  const isUnlocked = unlockedSet.has(tech.id);
                  return (
                    <button
                      key={tech.id}
                      type="button"
                      onClick={() => toggleTech(tech.id)}
                      className={`flex flex-col justify-between rounded-lg border p-2 text-left transition-colors ${
                        isUnlocked
                          ? tech.isAncient
                            ? 'border-purple-500/60 bg-purple-600/15 dark:border-purple-400/50 dark:bg-purple-500/15'
                            : 'border-blue-500/60 bg-blue-600/12 dark:border-blue-400/50 dark:bg-blue-500/15'
                          : 'border-slate-200 bg-slate-50/70 opacity-65 hover:opacity-100 dark:border-[#232938] dark:bg-[#161a24]'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-1">
                        <span className="text-[10px] font-medium text-slate-500 dark:text-slate-400">
                          {tech.category}
                        </span>
                        <span className="font-mono text-[10px] font-semibold tabular-nums text-slate-500 dark:text-slate-400">
                          {tech.cost}
                        </span>
                      </div>
                      <div className="my-1.5 flex items-center justify-center">
                        <img
                          src={tech.icon}
                          alt={tech.name}
                          loading="lazy"
                          referrerPolicy="no-referrer"
                          onError={(e) => {
                            const img = e.currentTarget;
                            if (!img.dataset.fallbackApplied) {
                              img.dataset.fallbackApplied = '1';
                              img.src = '/assets/items/t_unknown_icon_normal.webp';
                            }
                          }}
                          className="h-10 w-10 object-contain"
                        />
                      </div>
                      <span className="line-clamp-1 text-center text-[11px] font-medium text-slate-800 dark:text-slate-100">
                        {tech.name}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
