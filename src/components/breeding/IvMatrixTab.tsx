/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  CheckSquare,
  Eye,
  Lock,
  Search,
  SlidersHorizontal,
  Sparkles,
  Square,
  Star,
  Unlock,
} from 'lucide-react';
import { getEntityMeta, PASSIVE_MAP, WORK_META } from '../../assets/entities';
import type { PalInstance } from '../../types/palstudio';
import type { LockFlag } from '../../types/pendingChange';
import {
  buildCondenseReadinessMap,
  getPalAverageIv,
  getPalLockFlag,
} from '../../utils/breedingEngine';
import { EntitySprite } from '../Sprites';

interface IvMatrixTabProps {
  pals: PalInstance[];
  hasSave: boolean;
  readOnlyMode?: boolean;
  onSelectPal?: (uid: string) => void;
  onUpdatePal?: (uid: string, patch: Partial<PalInstance>, description?: string) => void;
  onBatchNormalizeIvs?: (
    uids: string[],
    targetIvs: { hp: number; attack: number; defense: number },
  ) => void;
  onJumpToCondense?: (uid: string) => void;
}

function estimateLiveStats(pal: PalInstance) {
  const meta = getEntityMeta(pal.entityId);
  const scaling = meta.scaling ?? { hp: 100, attack: 100, defense: 100 };
  const lv = Math.max(1, pal.level || 1);
  const rankMult = 1 + Math.max(0, Math.min(4, pal.rank || 0)) * 0.05;
  const ivHp = 1 + ((pal.ivs?.hp ?? 0) / 100) * 0.3;
  const ivAtk = 1 + ((pal.ivs?.attack ?? 0) / 100) * 0.3;
  const ivDef = 1 + ((pal.ivs?.defense ?? 0) / 100) * 0.3;
  const soulHpPct = (pal.souls?.hp ?? 0) * 3;
  const soulAtkPct = (pal.souls?.attack ?? 0) * 3;
  const soulDefPct = (pal.souls?.defense ?? 0) * 3;
  const soulWorkPct = (pal.souls?.workSpeed ?? 0) * 3;

  const estHp = Math.round((500 + scaling.hp * lv * 0.5) * ivHp * rankMult * (1 + soulHpPct / 100));
  const estAtk = Math.round((100 + scaling.attack * lv * 0.075) * ivAtk * rankMult * (1 + soulAtkPct / 100));
  const estDef = Math.round((50 + scaling.defense * lv * 0.075) * ivDef * rankMult * (1 + soulDefPct / 100));

  const overCapWork: Array<{ label: string; rank: number }> = [];
  for (const w of WORK_META) {
    const base = meta.work[w.key] ?? 0;
    const override = pal.workOverrides?.[w.key];
    const effective = override !== undefined ? override : base;
    if (effective > 10) {
      overCapWork.push({ label: w.label, rank: effective });
    }
  }

  return {
    estHp,
    estAtk,
    estDef,
    soulHpPct,
    soulAtkPct,
    soulDefPct,
    soulWorkPct,
    overCapWork,
  };
}

type SortKey = 'name' | 'gender' | 'lock' | 'hp' | 'attack' | 'defense' | 'avg' | 'rank' | 'ready';

const ROW_HEIGHT = 60;
const OVERSCAN = 6;
const VIEWPORT_HEIGHT = 500;

export function IvMatrixTab({
  pals,
  hasSave,
  readOnlyMode = false,
  onSelectPal,
  onUpdatePal,
  onBatchNormalizeIvs,
  onJumpToCondense,
}: IvMatrixTabProps) {
  const [search, setSearch] = useState('');
  const [containerFilter, setContainerFilter] = useState<string>('all');
  const [lockFilter, setLockFilter] = useState<'all' | LockFlag>('all');
  const [onlyReady, setOnlyReady] = useState(false);
  const [sortKey, setSortKey] = useState<SortKey>('avg');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');

  const [selectedUids, setSelectedUids] = useState<Set<string>>(() => new Set());
  const [targetHp, setTargetHp] = useState(100);
  const [targetAtk, setTargetAtk] = useState(100);
  const [targetDef, setTargetDef] = useState(100);
  const [dryRunOpen, setDryRunOpen] = useState(false);

  const [scrollTop, setScrollTop] = useState(0);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const lastSelectedUidRef = useRef<string | null>(null);

  const readinessMap = useMemo(() => buildCondenseReadinessMap(pals), [pals]);

  const filteredAndSorted = useMemo(() => {
    const q = search.trim().toLowerCase();
    const lockOrder: Record<LockFlag, number> = { favorite: 2, locked: 1, unlocked: 0 };

    const list = pals.filter((p) => {
      if (p.archived) return false;
      if (containerFilter !== 'all' && p.container !== containerFilter) return false;
      const flag = getPalLockFlag(p);
      if (lockFilter !== 'all' && flag !== lockFilter) return false;
      if (onlyReady && !readinessMap.get(p.uid)?.ready) return false;
      if (q) {
        const meta = getEntityMeta(p.entityId);
        const passiveText = p.passives.map((id) => PASSIVE_MAP[id]?.name || id).join(' ');
        const hay = `${p.nickname} ${meta.name} ${p.entityId} ${passiveText}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const mult = sortDir === 'asc' ? 1 : -1;
    list.sort((a, b) => {
      switch (sortKey) {
        case 'name': {
          const na = a.nickname || getEntityMeta(a.entityId).name || a.entityId;
          const nb = b.nickname || getEntityMeta(b.entityId).name || b.entityId;
          return na.localeCompare(nb) * mult;
        }
        case 'gender':
          return a.gender.localeCompare(b.gender) * mult;
        case 'lock':
          return (lockOrder[getPalLockFlag(a)] - lockOrder[getPalLockFlag(b)]) * mult;
        case 'hp':
          return ((a.ivs?.hp ?? 0) - (b.ivs?.hp ?? 0)) * mult;
        case 'attack':
          return ((a.ivs?.attack ?? 0) - (b.ivs?.attack ?? 0)) * mult;
        case 'defense':
          return ((a.ivs?.defense ?? 0) - (b.ivs?.defense ?? 0)) * mult;
        case 'avg':
          return (getPalAverageIv(a) - getPalAverageIv(b)) * mult;
        case 'rank':
          return ((a.rank ?? 0) - (b.rank ?? 0)) * mult;
        case 'ready': {
          const ra = readinessMap.get(a.uid);
          const rb = readinessMap.get(b.uid);
          const scoreA = ra?.ready ? 2 : (ra?.availableUnits ?? 0) > 0 ? 1 : 0;
          const scoreB = rb?.ready ? 2 : (rb?.availableUnits ?? 0) > 0 ? 1 : 0;
          return (scoreA - scoreB || (ra?.availableUnits ?? 0) - (rb?.availableUnits ?? 0)) * mult;
        }
      }
    });

    return list;
  }, [pals, search, containerFilter, lockFilter, onlyReady, sortKey, sortDir, readinessMap]);

  const totalHeight = filteredAndSorted.length * ROW_HEIGHT;
  const startIndex = Math.max(0, Math.floor(scrollTop / ROW_HEIGHT) - OVERSCAN);
  const endIndex = Math.min(
    filteredAndSorted.length,
    Math.ceil((scrollTop + VIEWPORT_HEIGHT) / ROW_HEIGHT) + OVERSCAN,
  );
  const visibleRows = filteredAndSorted.slice(startIndex, endIndex);
  const offsetY = startIndex * ROW_HEIGHT;

  const toggleSort = (key: SortKey) => {
    if (sortKey === key) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortKey(key);
      setSortDir(key === 'name' ? 'asc' : 'desc');
    }
  };

  const renderSortIcon = (key: SortKey) => {
    if (sortKey !== key) return null;
    return sortDir === 'asc' ? (
      <ArrowUp className="h-3 w-3 shrink-0 text-blue-500" />
    ) : (
      <ArrowDown className="h-3 w-3 shrink-0 text-blue-500" />
    );
  };

  const cycleLockFlag = (pal: PalInstance) => {
    if (!onUpdatePal || readOnlyMode) return;
    const cur = getPalLockFlag(pal);
    const next: LockFlag = cur === 'unlocked' ? 'locked' : cur === 'locked' ? 'favorite' : 'unlocked';
    onUpdatePal(
      pal.uid,
      { lockFlag: next, favorite: next === 'favorite' },
      `Set lock flag to ${next} for ${pal.nickname || getEntityMeta(pal.entityId).name}`,
    );
  };

  const toggleSelect = (uid: string, shiftKey = false) => {
    setSelectedUids((prev) => {
      const next = new Set(prev);
      if (shiftKey && lastSelectedUidRef.current) {
        const startIdx = filteredAndSorted.findIndex((p) => p.uid === lastSelectedUidRef.current);
        const endIdx = filteredAndSorted.findIndex((p) => p.uid === uid);
        if (startIdx !== -1 && endIdx !== -1) {
          const [lo, hi] = startIdx <= endIdx ? [startIdx, endIdx] : [endIdx, startIdx];
          for (let i = lo; i <= hi; i++) {
            next.add(filteredAndSorted[i].uid);
          }
          lastSelectedUidRef.current = uid;
          return next;
        }
      }
      if (next.has(uid)) next.delete(uid);
      else next.add(uid);
      lastSelectedUidRef.current = uid;
      return next;
    });
  };

  const allFilteredSelected =
    filteredAndSorted.length > 0 && filteredAndSorted.every((p) => selectedUids.has(p.uid));

  const toggleSelectAllFiltered = () => {
    setSelectedUids((prev) => {
      if (allFilteredSelected) {
        const next = new Set(prev);
        for (const p of filteredAndSorted) next.delete(p.uid);
        return next;
      }
      const next = new Set(prev);
      for (const p of filteredAndSorted) next.add(p.uid);
      return next;
    });
  };

  const selectedList = useMemo(
    () => pals.filter((p) => selectedUids.has(p.uid) && !p.archived),
    [pals, selectedUids],
  );

  const previewDiffs = useMemo(() => {
    return selectedList
      .map((p) => ({
        pal: p,
        oldHp: p.ivs?.hp ?? 0,
        oldAtk: p.ivs?.attack ?? 0,
        oldDef: p.ivs?.defense ?? 0,
        changed:
          (p.ivs?.hp ?? 0) !== targetHp ||
          (p.ivs?.attack ?? 0) !== targetAtk ||
          (p.ivs?.defense ?? 0) !== targetDef,
      }))
      .filter((d) => d.changed);
  }, [selectedList, targetHp, targetAtk, targetDef]);

  const handleApplyBatchNormalize = () => {
    if (!onBatchNormalizeIvs || readOnlyMode || previewDiffs.length === 0) return;
    onBatchNormalizeIvs(
      previewDiffs.map((d) => d.pal.uid),
      { hp: targetHp, attack: targetAtk, defense: targetDef },
    );
    setDryRunOpen(false);
  };

  if (!hasSave) {
    return (
      <div className="rounded-xl border border-dashed border-slate-300 bg-white py-14 text-center dark:border-[#2c3448] dark:bg-[#11151e]">
        <SlidersHorizontal className="mx-auto h-10 w-10 text-slate-400" />
        <h3 className="mt-3 text-sm font-semibold text-slate-900 dark:text-white">
          Open a save file to inspect the IV / Stat Matrix
        </h3>
        <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
          Compare HP, Attack, and Defense IVs, genders, lock flags, condense readiness, and passives side-by-side.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Filters & Batch Normalize Toolbar */}
      <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-[#222838] dark:bg-[#11151e]">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-[200px] flex-1">
            <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setScrollTop(0);
                if (scrollRef.current) scrollRef.current.scrollTop = 0;
              }}
              placeholder="Search Pal name, species, or passive…"
              className="h-8 w-full rounded-md border border-slate-300 bg-slate-50 pl-8 pr-2 text-xs text-slate-900 focus:border-blue-500 focus:outline-none dark:border-[#2c3448] dark:bg-[#171c28] dark:text-white"
            />
          </div>

          <select
            aria-label="Filter by container"
            value={containerFilter}
            onChange={(e) => setContainerFilter(e.target.value)}
            className="h-8 rounded-md border border-slate-300 bg-slate-50 px-2 text-xs text-slate-700 dark:border-[#2c3448] dark:bg-[#171c28] dark:text-slate-200"
          >
            <option value="all">All Containers</option>
            <option value="palbox">Palbox</option>
            <option value="party">Party</option>
            <option value="base">Base</option>
            <option value="dimension">Dimension</option>
            <option value="global">Global Storage</option>
          </select>

          <select
            aria-label="Filter by lock flag"
            value={lockFilter}
            onChange={(e) => setLockFilter(e.target.value as 'all' | LockFlag)}
            className="h-8 rounded-md border border-slate-300 bg-slate-50 px-2 text-xs text-slate-700 dark:border-[#2c3448] dark:bg-[#171c28] dark:text-slate-200"
          >
            <option value="all">All Lock States</option>
            <option value="unlocked">Unlocked</option>
            <option value="locked">Locked</option>
            <option value="favorite">Favorite</option>
          </select>

          <button
            type="button"
            onClick={() => setOnlyReady((v) => !v)}
            className={`inline-flex h-8 items-center gap-1.5 rounded-md border px-2.5 text-xs font-medium transition-colors ${
              onlyReady
                ? 'border-emerald-500/60 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                : 'border-slate-300 text-slate-600 hover:bg-slate-100 dark:border-[#2c3448] dark:text-slate-300 dark:hover:bg-[#1a2030]'
            }`}
          >
            <Sparkles className="h-3.5 w-3.5" />
            Condense Ready
          </button>

          <span className="ml-auto font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
            {filteredAndSorted.length} Pals · {selectedList.length} selected · Shift+Click range
          </span>
        </div>

        {/* Batch Normalize IVs Strip */}
        <div className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 pt-3 dark:border-[#222838]">
          <div className="flex flex-wrap items-center gap-3 text-xs">
            <span className="font-semibold text-slate-700 dark:text-slate-200">
              Batch Normalize Target IVs:
            </span>
            <label className="inline-flex items-center gap-1.5 font-mono text-[11px] text-slate-500 dark:text-slate-400">
              HP
              <input
                type="number"
                min={0}
                max={100}
                value={targetHp}
                onChange={(e) => setTargetHp(Math.max(0, Math.min(100, Number(e.target.value) || 0)))}
                className="h-7 w-14 rounded border border-slate-300 bg-slate-50 px-1.5 text-center text-xs text-slate-900 dark:border-[#2c3448] dark:bg-[#171c28] dark:text-white"
              />
            </label>
            <label className="inline-flex items-center gap-1.5 font-mono text-[11px] text-slate-500 dark:text-slate-400">
              ATK
              <input
                type="number"
                min={0}
                max={100}
                value={targetAtk}
                onChange={(e) => setTargetAtk(Math.max(0, Math.min(100, Number(e.target.value) || 0)))}
                className="h-7 w-14 rounded border border-slate-300 bg-slate-50 px-1.5 text-center text-xs text-slate-900 dark:border-[#2c3448] dark:bg-[#171c28] dark:text-white"
              />
            </label>
            <label className="inline-flex items-center gap-1.5 font-mono text-[11px] text-slate-500 dark:text-slate-400">
              DEF
              <input
                type="number"
                min={0}
                max={100}
                value={targetDef}
                onChange={(e) => setTargetDef(Math.max(0, Math.min(100, Number(e.target.value) || 0)))}
                className="h-7 w-14 rounded border border-slate-300 bg-slate-50 px-1.5 text-center text-xs text-slate-900 dark:border-[#2c3448] dark:bg-[#171c28] dark:text-white"
              />
            </label>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setTargetHp(100);
                setTargetAtk(100);
                setTargetDef(100);
              }}
              className="h-7 rounded border border-slate-300 px-2 text-[11px] font-medium text-slate-600 hover:bg-slate-100 dark:border-[#2c3448] dark:text-slate-300 dark:hover:bg-[#1a2030]"
            >
              Max 100
            </button>
            <button
              type="button"
              disabled={selectedList.length === 0 || !onBatchNormalizeIvs}
              onClick={() => setDryRunOpen((v) => !v)}
              className="inline-flex h-7 items-center gap-1.5 rounded bg-blue-600 px-3 text-xs font-semibold text-white hover:bg-blue-500 disabled:opacity-40"
            >
              <Eye className="h-3.5 w-3.5" />
              Dry-Run &amp; Normalize ({previewDiffs.length})
            </button>
          </div>
        </div>

        {/* Inline Dry-Run Diff Preview */}
        {dryRunOpen && (
          <div className="mt-3 rounded-lg border border-blue-500/40 bg-blue-500/5 p-3">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-semibold text-blue-700 dark:text-blue-300">
                Dry-Run Preview: {previewDiffs.length} of {selectedList.length} selected Pals will be staged into Pending Changes (undoable)
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setDryRunOpen(false)}
                  className="h-7 rounded border border-slate-300 px-2.5 text-[11px] font-medium text-slate-600 dark:border-[#2c3448] dark:text-slate-300"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={previewDiffs.length === 0 || readOnlyMode}
                  onClick={handleApplyBatchNormalize}
                  className="h-7 rounded bg-emerald-600 px-3 text-[11px] font-semibold text-white hover:bg-emerald-500 disabled:opacity-40"
                >
                  {readOnlyMode ? 'Locked (Read-Only)' : 'Stage Changes'}
                </button>
              </div>
            </div>
            {previewDiffs.length === 0 ? (
              <div className="text-xs text-slate-500 dark:text-slate-400">
                All selected Pals already match {targetHp}/{targetAtk}/{targetDef}.
              </div>
            ) : (
              <div className="grid max-h-36 gap-1.5 overflow-y-auto sm:grid-cols-2 lg:grid-cols-3">
                {previewDiffs.slice(0, 60).map((d) => (
                  <div
                    key={d.pal.uid}
                    className="flex items-center justify-between rounded border border-slate-200 bg-white px-2 py-1 text-[11px] dark:border-[#252c3d] dark:bg-[#0d111a]"
                  >
                    <span className="truncate font-medium text-slate-800 dark:text-slate-200">
                      {d.pal.nickname || getEntityMeta(d.pal.entityId).name}
                    </span>
                    <span className="ml-2 shrink-0 font-mono tabular-nums text-slate-500">
                      {d.oldHp}/{d.oldAtk}/{d.oldDef} →{' '}
                      <span className="font-semibold text-emerald-600 dark:text-emerald-400">
                        {targetHp}/{targetAtk}/{targetDef}
                      </span>
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Virtualized Sortable Matrix Table */}
      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-[#222838] dark:bg-[#11151e]">
        <div className="overflow-x-auto">
          <div className="min-w-[1220px]">
            {/* Sticky Header */}
            <div className="grid grid-cols-[36px_190px_64px_70px_124px_124px_124px_62px_180px_124px_1fr] items-center gap-2 border-b border-slate-200 bg-slate-50 px-3 py-2 text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:border-[#222838] dark:bg-[#151a26] dark:text-slate-400">
              <button
                type="button"
                aria-label="Select all filtered Pals"
                onClick={toggleSelectAllFiltered}
                className="flex h-6 w-6 items-center justify-center rounded hover:bg-slate-200 dark:hover:bg-[#232b3e]"
              >
                {allFilteredSelected ? (
                  <CheckSquare className="h-4 w-4 text-blue-500" />
                ) : (
                  <Square className="h-4 w-4" />
                )}
              </button>
              <button type="button" onClick={() => toggleSort('name')} className="flex items-center gap-1 text-left">
                Pal {renderSortIcon('name')}
              </button>
              <button type="button" onClick={() => toggleSort('gender')} className="flex items-center gap-1">
                Sex {renderSortIcon('gender')}
              </button>
              <button type="button" onClick={() => toggleSort('lock')} className="flex items-center gap-1">
                Lock {renderSortIcon('lock')}
              </button>
              <button type="button" onClick={() => toggleSort('hp')} className="flex items-center gap-1">
                HP IV {renderSortIcon('hp')}
              </button>
              <button type="button" onClick={() => toggleSort('attack')} className="flex items-center gap-1">
                ATK IV {renderSortIcon('attack')}
              </button>
              <button type="button" onClick={() => toggleSort('defense')} className="flex items-center gap-1">
                DEF IV {renderSortIcon('defense')}
              </button>
              <button type="button" onClick={() => toggleSort('avg')} className="flex items-center gap-1">
                Avg {renderSortIcon('avg')}
              </button>
              <div>Est. Stats / Souls</div>
              <button type="button" onClick={() => toggleSort('ready')} className="flex items-center gap-1">
                Condense {renderSortIcon('ready')}
              </button>
              <div>Passives</div>
            </div>

            {/* Virtualized Scroll Body */}
            <div
              ref={scrollRef}
              onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
              style={{ height: Math.min(VIEWPORT_HEIGHT, Math.max(120, totalHeight)) }}
              className="relative overflow-y-auto"
            >
              {filteredAndSorted.length === 0 ? (
                <div className="flex h-full items-center justify-center text-xs text-slate-500 dark:text-slate-400">
                  No Pals match the current filters.
                </div>
              ) : (
                <div style={{ height: totalHeight, position: 'relative' }}>
                  <div style={{ transform: `translateY(${offsetY}px)` }}>
                    {visibleRows.map((pal) => {
                      const meta = getEntityMeta(pal.entityId);
                      const flag = getPalLockFlag(pal);
                      const avg = getPalAverageIv(pal);
                      const live = estimateLiveStats(pal);
                      const tag = readinessMap.get(pal.uid);
                      const isSelected = selectedUids.has(pal.uid);

                      return (
                        <div
                          key={pal.uid}
                          style={{ height: ROW_HEIGHT }}
                          className={`grid grid-cols-[36px_190px_64px_70px_124px_124px_124px_62px_180px_124px_1fr] items-center gap-2 border-b border-slate-100 px-3 text-xs transition-colors dark:border-[#1c2231] ${
                            isSelected ? 'bg-blue-500/5' : 'hover:bg-slate-50 dark:hover:bg-[#161c29]'
                          }`}
                        >
                          <button
                            type="button"
                            aria-label={`Select ${pal.nickname || meta.name}`}
                            title="Click to toggle · Shift+Click to select a range"
                            onClick={(e) => toggleSelect(pal.uid, e.shiftKey)}
                            className="flex h-6 w-6 items-center justify-center rounded hover:bg-slate-200 dark:hover:bg-[#232b3e]"
                          >
                            {isSelected ? (
                              <CheckSquare className="h-4 w-4 text-blue-500" />
                            ) : (
                              <Square className="h-4 w-4 text-slate-400" />
                            )}
                          </button>

                          {/* Pal Name + Sprite */}
                          <button
                            type="button"
                            onClick={() => onSelectPal?.(pal.uid)}
                            className="flex min-w-0 items-center gap-2 text-left hover:text-blue-500"
                          >
                            <EntitySprite entityId={pal.entityId} instance={pal} sizeClass="w-8 h-8" />
                            <div className="min-w-0">
                              <div className="flex items-center gap-1 truncate font-semibold text-slate-900 dark:text-white">
                                <span className="truncate">{pal.nickname || meta.name}</span>
                                {live.overCapWork.length > 0 && (
                                  <span
                                    title={`Work suitability exceeds cap (>10): ${live.overCapWork.map((w) => `${w.label} Lv.${w.rank}`).join(', ')}`}
                                    className="inline-flex shrink-0 items-center text-amber-500"
                                  >
                                    <AlertTriangle className="h-3 w-3" />
                                  </span>
                                )}
                              </div>
                              <div className="truncate font-mono text-[10px] text-slate-500 dark:text-slate-400">
                                Lv.{pal.level} · ★{pal.rank} · {pal.container}
                              </div>
                            </div>
                          </button>

                          {/* Gender */}
                          <div
                            className={`font-mono text-xs font-semibold ${
                              pal.gender === 'Male'
                                ? 'text-sky-500'
                                : pal.gender === 'Female'
                                  ? 'text-pink-500'
                                  : 'text-slate-400'
                            }`}
                          >
                            {pal.gender === 'Male' ? '♂ M' : pal.gender === 'Female' ? '♀ F' : '—'}
                          </div>

                          {/* Lock Flag Cycler */}
                          <button
                            type="button"
                            disabled={readOnlyMode}
                            onClick={() => cycleLockFlag(pal)}
                            title="Click to cycle: Unlocked → Locked → Favorite (protected from condensation)"
                            className={`inline-flex h-7 items-center justify-center gap-1 rounded border px-1.5 text-[10px] font-semibold transition-colors disabled:opacity-50 ${
                              flag === 'favorite'
                                ? 'border-amber-500/50 bg-amber-500/15 text-amber-600 dark:text-amber-300'
                                : flag === 'locked'
                                  ? 'border-blue-500/50 bg-blue-500/15 text-blue-600 dark:text-blue-300'
                                  : 'border-slate-200 text-slate-400 hover:text-slate-600 dark:border-[#2a3245]'
                            }`}
                          >
                            {flag === 'favorite' ? (
                              <Star className="h-3 w-3 fill-current" />
                            ) : flag === 'locked' ? (
                              <Lock className="h-3 w-3" />
                            ) : (
                              <Unlock className="h-3 w-3" />
                            )}
                            <span className="capitalize">{flag === 'unlocked' ? 'Open' : flag}</span>
                          </button>

                          {/* HP IV Slider */}
                          <div className="flex items-center gap-1.5">
                            <input
                              type="range"
                              min={0}
                              max={100}
                              disabled={readOnlyMode}
                              aria-label="HP IV"
                              value={pal.ivs?.hp ?? 0}
                              onChange={(e) =>
                                onUpdatePal?.(
                                  pal.uid,
                                  { ivs: { ...pal.ivs, hp: Number(e.target.value) } },
                                  `Update HP IV for ${pal.nickname || meta.name}`,
                                )
                              }
                              className="h-1.5 w-16 accent-emerald-500 disabled:opacity-50"
                            />
                            <span className="w-7 text-right font-mono text-[11px] tabular-nums text-slate-700 dark:text-slate-200">
                              {pal.ivs?.hp ?? 0}
                            </span>
                          </div>

                          {/* ATK IV Slider */}
                          <div className="flex items-center gap-1.5">
                            <input
                              type="range"
                              min={0}
                              max={100}
                              disabled={readOnlyMode}
                              aria-label="Attack IV"
                              value={pal.ivs?.attack ?? 0}
                              onChange={(e) =>
                                onUpdatePal?.(
                                  pal.uid,
                                  { ivs: { ...pal.ivs, attack: Number(e.target.value) } },
                                  `Update ATK IV for ${pal.nickname || meta.name}`,
                                )
                              }
                              className="h-1.5 w-16 accent-rose-500 disabled:opacity-50"
                            />
                            <span className="w-7 text-right font-mono text-[11px] tabular-nums text-slate-700 dark:text-slate-200">
                              {pal.ivs?.attack ?? 0}
                            </span>
                          </div>

                          {/* DEF IV Slider */}
                          <div className="flex items-center gap-1.5">
                            <input
                              type="range"
                              min={0}
                              max={100}
                              disabled={readOnlyMode}
                              aria-label="Defense IV"
                              value={pal.ivs?.defense ?? 0}
                              onChange={(e) =>
                                onUpdatePal?.(
                                  pal.uid,
                                  { ivs: { ...pal.ivs, defense: Number(e.target.value) } },
                                  `Update DEF IV for ${pal.nickname || meta.name}`,
                                )
                              }
                              className="h-1.5 w-16 accent-sky-500 disabled:opacity-50"
                            />
                            <span className="w-7 text-right font-mono text-[11px] tabular-nums text-slate-700 dark:text-slate-200">
                              {pal.ivs?.defense ?? 0}
                            </span>
                          </div>

                          {/* Average IV */}
                          <div
                            className={`font-mono text-xs font-bold tabular-nums ${
                              avg >= 90
                                ? 'text-emerald-500'
                                : avg >= 70
                                  ? 'text-blue-500'
                                  : avg >= 40
                                    ? 'text-slate-600 dark:text-slate-300'
                                    : 'text-rose-500'
                            }`}
                          >
                            {avg.toFixed(1)}
                          </div>

                          {/* Live Estimated Stats & Soul % */}
                          <div className="font-mono text-[10px] leading-tight tabular-nums">
                            <div className="text-slate-800 dark:text-slate-200">
                              <span className="text-emerald-600 dark:text-emerald-400">HP {live.estHp}</span>
                              {' · '}
                              <span className="text-rose-600 dark:text-rose-400">A {live.estAtk}</span>
                              {' · '}
                              <span className="text-sky-600 dark:text-sky-400">D {live.estDef}</span>
                            </div>
                            <div className="text-[9px] text-slate-500 dark:text-slate-400">
                              Soul +{live.soulHpPct}%/+{live.soulAtkPct}%/+{live.soulDefPct}% (W +{live.soulWorkPct}%)
                            </div>
                            {live.overCapWork.length > 0 && (
                              <div className="flex items-center gap-0.5 text-[9px] font-semibold text-amber-600 dark:text-amber-400">
                                <AlertTriangle className="h-2.5 w-2.5" />
                                <span>Work &gt;10 ({live.overCapWork.map((w) => w.rank).join(',')})</span>
                              </div>
                            )}
                          </div>

                          {/* Condense Readiness Tag */}
                          <button
                            type="button"
                            onClick={() => onJumpToCondense?.(pal.uid)}
                            className={`inline-flex h-6 items-center justify-center rounded border px-1.5 font-mono text-[10px] font-semibold tabular-nums transition-colors ${
                              !tag || tag.currentRank >= 4
                                ? 'border-amber-500/40 bg-amber-500/10 text-amber-600 dark:text-amber-300'
                                : tag.ready
                                  ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                                  : 'border-slate-200 bg-slate-50 text-slate-500 dark:border-[#252c3d] dark:bg-[#151a26] dark:text-slate-400'
                            }`}
                            title={
                              tag && tag.excludedCount > 0
                                ? `${tag.excludedCount} locked/favorited excluded from fodder pool`
                                : 'Open in Condensation Calculator'
                            }
                          >
                            {!tag || tag.currentRank >= 4
                              ? 'MAX ★4'
                              : tag.ready
                                ? `Ready →★${tag.currentRank + 1} (${tag.availableUnits}/${tag.neededForNext})`
                                : `${tag.availableUnits}/${tag.neededForNext} fodder`}
                          </button>

                          {/* Passives */}
                          <div className="flex flex-wrap gap-1 overflow-hidden">
                            {pal.passives.length === 0 ? (
                              <span className="text-[10px] text-slate-400">—</span>
                            ) : (
                              pal.passives.slice(0, 4).map((pid) => (
                                <span
                                  key={pid}
                                  className="max-w-[115px] truncate rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[10px] font-medium text-slate-700 dark:border-[#2a3245] dark:bg-[#161c29] dark:text-slate-300"
                                  title={PASSIVE_MAP[pid]?.description || pid}
                                >
                                  {PASSIVE_MAP[pid]?.name || pid}
                                </span>
                              ))
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
