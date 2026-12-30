/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useMemo, useState } from 'react';
import { CheckCircle2, Lock, Search, ShieldCheck, Star, Unlock } from 'lucide-react';
import { getEntityMeta } from '../../assets/entities';
import type { PalInstance } from '../../types/palstudio';
import type { LockFlag } from '../../types/pendingChange';
import {
  calculateCondensation,
  CONDENSE_STEP_COST,
  getFodderUnits,
  getPalAverageIv,
  getPalLockFlag,
  normalizeSpeciesId,
} from '../../utils/breedingEngine';
import { EntitySprite } from '../Sprites';

interface CondensationTabProps {
  pals: PalInstance[];
  hasSave: boolean;
  initialTargetUid?: string | null;
  onSelectPal?: (uid: string) => void;
  onUpdatePal?: (uid: string, patch: Partial<PalInstance>, description?: string) => void;
}

export function CondensationTab({
  pals,
  hasSave,
  initialTargetUid,
  onSelectPal,
  onUpdatePal,
}: CondensationTabProps) {
  const [search, setSearch] = useState('');
  const [selectedUid, setSelectedUid] = useState<string | null>(initialTargetUid ?? null);
  const [desiredRank, setDesiredRank] = useState<number>(4);

  const activePals = useMemo(() => pals.filter((p) => !p.archived), [pals]);

  const speciesCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const p of activePals) {
      const k = normalizeSpeciesId(p.entityId);
      map.set(k, (map.get(k) ?? 0) + 1);
    }
    return map;
  }, [activePals]);

  const filteredCandidates = useMemo(() => {
    const q = search.trim().toLowerCase();
    return activePals
      .filter((p) => {
        if (!q) return true;
        const meta = getEntityMeta(p.entityId);
        return `${p.nickname} ${meta.name} ${p.entityId}`.toLowerCase().includes(q);
      })
      .sort((a, b) => {
        const ca = speciesCounts.get(normalizeSpeciesId(a.entityId)) ?? 0;
        const cb = speciesCounts.get(normalizeSpeciesId(b.entityId)) ?? 0;
        if (cb !== ca) return cb - ca;
        if (b.rank !== a.rank) return b.rank - a.rank;
        return getPalAverageIv(b) - getPalAverageIv(a);
      });
  }, [activePals, search, speciesCounts]);

  const effectiveTarget = useMemo(() => {
    if (selectedUid) {
      const found = activePals.find((p) => p.uid === selectedUid);
      if (found) return found;
    }
    if (initialTargetUid) {
      const found = activePals.find((p) => p.uid === initialTargetUid);
      if (found) return found;
    }
    return filteredCandidates[0] ?? null;
  }, [selectedUid, initialTargetUid, activePals, filteredCandidates]);

  const breakdown = useMemo(() => {
    if (!effectiveTarget) return null;
    return calculateCondensation(effectiveTarget, activePals, desiredRank);
  }, [effectiveTarget, activePals, desiredRank]);

  const cycleLockFlag = (pal: PalInstance) => {
    if (!onUpdatePal) return;
    const cur = getPalLockFlag(pal);
    const next: LockFlag = cur === 'unlocked' ? 'locked' : cur === 'locked' ? 'favorite' : 'unlocked';
    onUpdatePal(
      pal.uid,
      { lockFlag: next, favorite: next === 'favorite' },
      `Set lock flag to ${next} for ${pal.nickname || getEntityMeta(pal.entityId).name}`,
    );
  };

  if (!hasSave) {
    return (
      <div className="rounded-xl border border-dashed border-slate-300 bg-white py-14 text-center dark:border-[#2c3448] dark:bg-[#11151e]">
        <ShieldCheck className="mx-auto h-10 w-10 text-slate-400" />
        <h3 className="mt-3 text-sm font-semibold text-slate-900 dark:text-white">
          Open a save file to calculate condensation fodder
        </h3>
        <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
          Computes exact fodder requirements per star rank while automatically protecting locked and favorited Pals.
        </p>
      </div>
    );
  }

  return (
    <div className="grid gap-4 lg:grid-cols-[320px_1fr]">
      {/* Left: Recipient Pal Picker */}
      <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-[#222838] dark:bg-[#11151e]">
        <div className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
          Recipient Pal
        </div>
        <div className="relative mb-2">
          <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search your Pals…"
            className="h-8 w-full rounded-md border border-slate-300 bg-slate-50 pl-8 pr-2 text-xs text-slate-900 focus:border-blue-500 focus:outline-none dark:border-[#2c3448] dark:bg-[#171c28] dark:text-white"
          />
        </div>
        <div className="max-h-[480px] space-y-1 overflow-y-auto pr-1">
          {filteredCandidates.slice(0, 150).map((p) => {
            const meta = getEntityMeta(p.entityId);
            const active = effectiveTarget?.uid === p.uid;
            const totalSame = speciesCounts.get(normalizeSpeciesId(p.entityId)) ?? 1;
            const flag = getPalLockFlag(p);
            return (
              <button
                key={p.uid}
                type="button"
                onClick={() => setSelectedUid(p.uid)}
                className={`flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs transition-colors ${
                  active
                    ? 'bg-blue-600/15 font-semibold text-blue-700 dark:text-blue-300'
                    : 'hover:bg-slate-100 dark:hover:bg-[#191f2e]'
                }`}
              >
                <EntitySprite entityId={p.entityId} instance={p} sizeClass="w-7 h-7" />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1 truncate">
                    <span className="truncate">{p.nickname || meta.name}</span>
                    {flag === 'favorite' && <Star className="h-3 w-3 shrink-0 fill-amber-400 text-amber-400" />}
                    {flag === 'locked' && <Lock className="h-3 w-3 shrink-0 text-blue-400" />}
                  </div>
                  <div className="font-mono text-[10px] text-slate-500 dark:text-slate-400">
                    ★{p.rank} · IV {getPalAverageIv(p).toFixed(0)} · ×{totalSame} owned
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Right: Breakdown & Protected/Eligible Fodder Pools */}
      <div className="space-y-4">
        {!breakdown ? (
          <div className="rounded-xl border border-dashed border-slate-300 bg-white p-10 text-center text-xs text-slate-500 dark:border-[#2c3448] dark:bg-[#11151e]">
            No Pals found in this save.
          </div>
        ) : (
          <>
            {/* Summary Card */}
            <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-[#222838] dark:bg-[#11151e]">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div className="flex items-center gap-3">
                  <EntitySprite
                    entityId={breakdown.target.entityId}
                    instance={breakdown.target}
                    sizeClass="w-14 h-14"
                  />
                  <div>
                    <button
                      type="button"
                      onClick={() => onSelectPal?.(breakdown.target.uid)}
                      className="font-display text-xl font-bold text-slate-900 hover:text-blue-500 dark:text-white"
                    >
                      {breakdown.target.nickname || getEntityMeta(breakdown.target.entityId).name}
                    </button>
                    <div className="font-mono text-xs text-slate-500 dark:text-slate-400">
                      Current: ★{breakdown.currentRank} · Avg IV {getPalAverageIv(breakdown.target).toFixed(1)} ·{' '}
                      <span className="text-emerald-600 dark:text-emerald-400">
                        {breakdown.availableUnits} fodder units available
                      </span>{' '}
                      ({breakdown.excludedProtected.length} protected excluded)
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-2 text-xs">
                  <span className="font-semibold text-slate-500 dark:text-slate-400">Target Star:</span>
                  {[1, 2, 3, 4].map((r) => (
                    <button
                      key={r}
                      type="button"
                      onClick={() => setDesiredRank(r)}
                      className={`h-8 rounded-md border px-2.5 font-mono text-xs font-semibold transition-colors ${
                        desiredRank === r
                          ? 'border-amber-500 bg-amber-500/15 text-amber-600 dark:text-amber-300'
                          : 'border-slate-300 text-slate-600 hover:bg-slate-100 dark:border-[#2c3448] dark:text-slate-300'
                      }`}
                    >
                      ★{r}
                    </button>
                  ))}
                </div>
              </div>

              {/* Official Step Requirements Grid */}
              <div className="mt-4 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                {[0, 1, 2, 3].map((from) => {
                  const to = from + 1;
                  const cost = CONDENSE_STEP_COST[from];
                  const done = breakdown.currentRank >= to;
                  const stepInfo = breakdown.perRankSteps.find((s) => s.fromRank === from);
                  const achievable = done || Boolean(stepInfo?.achievable);
                  return (
                    <div
                      key={from}
                      className={`rounded-lg border p-3 ${
                        done
                          ? 'border-amber-500/40 bg-amber-500/10'
                          : achievable && to <= desiredRank
                            ? 'border-emerald-500/50 bg-emerald-500/10'
                            : 'border-slate-200 bg-slate-50 dark:border-[#222838] dark:bg-[#151a26]'
                      }`}
                    >
                      <div className="flex items-center justify-between text-[11px] font-semibold">
                        <span>
                          ★{from} → ★{to}
                        </span>
                        {done ? (
                          <CheckCircle2 className="h-3.5 w-3.5 text-amber-500" />
                        ) : stepInfo?.achievable ? (
                          <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" />
                        ) : null}
                      </div>
                      <div className="mt-1 font-mono text-lg font-bold tabular-nums text-slate-900 dark:text-white">
                        {done ? 'Done' : `${cost}`}
                      </div>
                      <div className="font-mono text-[10px] text-slate-500 dark:text-slate-400">
                        {done
                          ? 'Reached'
                          : stepInfo
                            ? `Cumul. ${stepInfo.cumulativeFromCurrent} needed`
                            : 'Beyond target'}
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Overall Status Bar */}
              {breakdown.currentRank < breakdown.targetRank && (
                <div className="mt-4">
                  <div className="mb-1 flex items-center justify-between font-mono text-[11px] tabular-nums">
                    <span className="text-slate-600 dark:text-slate-300">
                      Progress to ★{breakdown.targetRank}: {breakdown.availableUnits} / {breakdown.neededTotalToTarget}{' '}
                      base units
                    </span>
                    <span
                      className={
                        breakdown.readyForTargetRank
                          ? 'font-semibold text-emerald-600 dark:text-emerald-400'
                          : 'font-semibold text-amber-600 dark:text-amber-400'
                      }
                    >
                      {breakdown.readyForTargetRank
                        ? `Ready (+${breakdown.availableUnits - breakdown.neededTotalToTarget} surplus)`
                        : `Need ${breakdown.shortfallForTarget} more`}
                    </span>
                  </div>
                  <div className="h-2 overflow-hidden rounded-full bg-slate-200 dark:bg-[#1f2636]">
                    <div
                      className={`h-full transition-all ${
                        breakdown.readyForTargetRank ? 'bg-emerald-500' : 'bg-blue-500'
                      }`}
                      style={{
                        width: `${Math.min(
                          100,
                          breakdown.neededTotalToTarget > 0
                            ? (breakdown.availableUnits / breakdown.neededTotalToTarget) * 100
                            : 100,
                        )}%`,
                      }}
                    />
                  </div>
                </div>
              )}
            </div>

            {/* Eligible vs Protected Lists */}
            <div className="grid gap-4 xl:grid-cols-2">
              {/* Eligible Unlocked Fodder */}
              <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-[#222838] dark:bg-[#11151e]">
                <div className="mb-3 flex items-center justify-between">
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                    Eligible Fodder ({breakdown.availableFodder.length})
                  </h3>
                  <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                    Lowest IV &amp; non-party first
                  </span>
                </div>
                {breakdown.availableFodder.length === 0 ? (
                  <div className="rounded-lg border border-dashed border-slate-300 py-8 text-center text-xs text-slate-500 dark:border-[#2c3448]">
                    No unlocked same-species fodder available.
                  </div>
                ) : (
                  <div className="max-h-72 space-y-1.5 overflow-y-auto pr-1">
                    {breakdown.availableFodder.map((p) => (
                      <div
                        key={p.uid}
                        className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50/70 px-2.5 py-2 text-xs dark:border-[#222838] dark:bg-[#151a26]"
                      >
                        <button
                          type="button"
                          onClick={() => onSelectPal?.(p.uid)}
                          className="flex min-w-0 flex-1 items-center gap-2 text-left hover:text-blue-500"
                        >
                          <EntitySprite entityId={p.entityId} instance={p} sizeClass="w-7 h-7" />
                          <div className="min-w-0">
                            <div className="truncate font-semibold text-slate-900 dark:text-white">
                              {p.nickname || getEntityMeta(p.entityId).name}
                            </div>
                            <div className="font-mono text-[10px] text-slate-500 dark:text-slate-400">
                              Lv.{p.level} · ★{p.rank} ({getFodderUnits(p)}u) · IV {getPalAverageIv(p).toFixed(0)} ·{' '}
                              {p.container}
                            </div>
                          </div>
                        </button>
                        <button
                          type="button"
                          onClick={() => cycleLockFlag(p)}
                          title="Protect (lock) this Pal from condensation"
                          className="inline-flex h-7 items-center gap-1 rounded border border-slate-300 px-2 text-[10px] font-semibold text-slate-600 hover:border-blue-500 hover:text-blue-500 dark:border-[#2c3448] dark:text-slate-300"
                        >
                          <Unlock className="h-3 w-3" />
                          Protect
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Excluded Protected Pals */}
              <div className="rounded-xl border border-emerald-500/30 bg-white p-4 dark:bg-[#11151e]">
                <div className="mb-3 flex items-center justify-between">
                  <h3 className="flex items-center gap-1.5 text-sm font-bold text-slate-900 dark:text-white">
                    <ShieldCheck className="h-4 w-4 text-emerald-500" />
                    Auto-Excluded Protected ({breakdown.excludedProtected.length})
                  </h3>
                  <span className="font-mono text-[11px] text-emerald-600 dark:text-emerald-400">
                    Safe from fodder
                  </span>
                </div>
                {breakdown.excludedProtected.length === 0 ? (
                  <div className="rounded-lg border border-dashed border-slate-300 py-8 text-center text-xs text-slate-500 dark:border-[#2c3448]">
                    No locked or favorited same-species Pals.
                  </div>
                ) : (
                  <div className="max-h-72 space-y-1.5 overflow-y-auto pr-1">
                    {breakdown.excludedProtected.map((p) => {
                      const flag = getPalLockFlag(p);
                      return (
                        <div
                          key={p.uid}
                          className="flex items-center justify-between gap-2 rounded-lg border border-emerald-500/25 bg-emerald-500/5 px-2.5 py-2 text-xs"
                        >
                          <button
                            type="button"
                            onClick={() => onSelectPal?.(p.uid)}
                            className="flex min-w-0 flex-1 items-center gap-2 text-left hover:text-blue-500"
                          >
                            <EntitySprite entityId={p.entityId} instance={p} sizeClass="w-7 h-7" />
                            <div className="min-w-0">
                              <div className="flex items-center gap-1 truncate font-semibold text-slate-900 dark:text-white">
                                <span className="truncate">{p.nickname || getEntityMeta(p.entityId).name}</span>
                                {flag === 'favorite' ? (
                                  <Star className="h-3 w-3 shrink-0 fill-amber-400 text-amber-400" />
                                ) : (
                                  <Lock className="h-3 w-3 shrink-0 text-blue-400" />
                                )}
                              </div>
                              <div className="font-mono text-[10px] text-slate-500 dark:text-slate-400">
                                Lv.{p.level} · ★{p.rank} · IV {getPalAverageIv(p).toFixed(0)} · {flag}
                              </div>
                            </div>
                          </button>
                          <button
                            type="button"
                            onClick={() => cycleLockFlag(p)}
                            title="Cycle lock flag"
                            className="inline-flex h-7 items-center gap-1 rounded border border-slate-300 px-2 text-[10px] font-semibold text-slate-600 hover:bg-slate-100 dark:border-[#2c3448] dark:text-slate-300"
                          >
                            {flag === 'locked' ? 'Favorite' : 'Unlock'}
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
