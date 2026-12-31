import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  Check,
  CheckCircle2,
  Copy,
  Filter,
  GitBranch,
  HeartHandshake,
  Loader2,
  RefreshCw,
  Search,
  Sparkles,
} from 'lucide-react';
import { getEntityMeta, PASSIVE_LIST, PASSIVE_MAP, WORK_META } from '../assets/entities';
import type { PalInstance } from '../types/palstudio';
import {
  type BfsBreedingRoute,
  type BreedingDataset,
  getPalAverageIv,
  runBfsBreedingSearch,
  type UniqueCombo,
} from '../utils/breedingEngine';
import { CondensationTab } from './breeding/CondensationTab';
import { IvMatrixTab } from './breeding/IvMatrixTab';
import { ElementIcon, EntitySprite } from './Sprites';

interface BreedingMeta {
  gender_prob: Record<string, { male: number; female: number }>;
  breedable_genders: Record<string, string>;
  display_names: Record<string, string>;
}

interface BreedingViewProps {
  pals: PalInstance[];
  hasSave: boolean;
  readOnlyMode?: boolean;
  onSelectPal?: (uid: string) => void;
  onUpdatePal?: (uid: string, patch: Partial<PalInstance>, description?: string) => void;
  onBatchNormalizeIvs?: (
    uids: string[],
    targetIvs: { hp: number; attack: number; defense: number },
  ) => void;
}

type BreedingMode = 'parents' | 'target' | 'path' | 'matrix' | 'condense';

function pairKey(a: string, b: string): string {
  return a <= b ? `${a}||${b}` : `${b}||${a}`;
}

export function BreedingView({
  pals,
  hasSave,
  readOnlyMode = false,
  onSelectPal,
  onUpdatePal,
  onBatchNormalizeIvs,
}: BreedingViewProps) {
  const [data, setData] = useState<BreedingDataset | null>(null);
  const [meta, setMeta] = useState<BreedingMeta | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [mode, setMode] = useState<BreedingMode>('parents');
  const [condenseTargetUid, setCondenseTargetUid] = useState<string | null>(null);

  const [parentA, setParentA] = useState<string>('Relaxaurus');
  const [parentB, setParentB] = useState<string>('Sparkit');
  const [parentAGender, setParentAGender] = useState<'Any' | 'Male' | 'Female'>('Any');
  const [parentBGender, setParentBGender] = useState<'Any' | 'Male' | 'Female'>('Any');

  const [targetChild, setTargetChild] = useState<string>('Anubis');
  const [searchParentA, setSearchParentA] = useState('');
  const [searchParentB, setSearchParentB] = useState('');
  const [searchTarget, setSearchTarget] = useState('');
  const [onlyOwned, setOnlyOwned] = useState(false);
  const [desiredPassives, setDesiredPassives] = useState<string[]>([]);
  const [passiveSearch, setPassiveSearch] = useState('');
  const [bfsMaxDepth, setBfsMaxDepth] = useState<number>(3);
  const [routeSort, setRouteSort] = useState<'score' | 'steps' | 'iv'>('score');
  const [copiedRouteIdx, setCopiedRouteIdx] = useState<number | null>(null);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const [bRes, mRes] = await Promise.all([
          fetch('/assets/data/breeding.json'),
          fetch('/assets/data/breeding_meta.json'),
        ]);
        if (!bRes.ok) throw new Error(`breeding.json HTTP ${bRes.status}`);
        const bJson = (await bRes.json()) as BreedingDataset;
        const mJson = mRes.ok ? ((await mRes.json()) as BreedingMeta) : null;
        if (cancelled) return;
        setData(bJson);
        setMeta(mJson);

        const keys = Object.keys(bJson.pal_info);
        if (!bJson.pal_info['Relaxaurus'] && bJson.pal_info['LazyDragon']) {
          setParentA('LazyDragon');
        }
        if (!bJson.pal_info['Sparkit'] && bJson.pal_info['ElecCat']) {
          setParentB('ElecCat');
        }
        if (!bJson.pal_info['Anubis'] && keys.length > 0) {
          setTargetChild(keys[0]);
        }
      } catch (err) {
        if (!cancelled) {
          setLoadError(err instanceof Error ? err.message : 'Failed loading breeding dataset');
        }
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, []);

  const ownedBySpecies = useMemo(() => {
    const map = new Map<string, PalInstance[]>();
    for (const p of pals) {
      const id = p.entityId;
      const list = map.get(id);
      if (list) list.push(p);
      else map.set(id, [p]);
      if (id.toUpperCase().startsWith('BOSS_')) {
        const base = id.slice(5);
        const bList = map.get(base);
        if (bList) bList.push(p);
        else map.set(base, [p]);
      }
    }
    return map;
  }, [pals]);

  const index = useMemo(() => {
    if (!data) return null;
    const palKeys = Object.keys(data.pal_info).sort((a, b) => {
      const na = meta?.display_names[a] || data.pal_info[a].name || a;
      const nb = meta?.display_names[b] || data.pal_info[b].name || b;
      return na.localeCompare(nb);
    });
    const formulaKeys = new Set(Object.keys(data.child_to_parents_formula));
    const eligible = palKeys
      .filter((k) => formulaKeys.has(k))
      .map((k) => ({
        id: k,
        rank: data.pal_info[k].combi_rank,
        prio: data.pal_info[k].combi_duplicate_priority,
      }));

    const uniqueExact = new Map<string, UniqueCombo[]>();
    for (const u of data.unique_combos) {
      const pk = pairKey(u.parent_a, u.parent_b);
      const list = uniqueExact.get(pk);
      if (list) list.push(u);
      else uniqueExact.set(pk, [u]);
    }
    return { palKeys, eligible, uniqueExact };
  }, [data, meta]);

  function getDisplayName(id: string): string {
    return meta?.display_names[id] || data?.pal_info[id]?.name || getEntityMeta(id).name || id;
  }

  function resolveChild(
    a: string,
    b: string,
    gA: 'Any' | 'Male' | 'Female' = 'Any',
    gB: 'Any' | 'Male' | 'Female' = 'Any',
  ): {
    childId: string;
    method: 'same_species' | 'unique' | 'formula';
    targetRank?: number;
    note?: string;
    genderedOptions?: UniqueCombo[];
  } | null {
    if (!data || !index || !data.pal_info[a] || !data.pal_info[b]) return null;
    if (a === b) {
      return { childId: a, method: 'same_species', note: 'Same-species parents always produce the same Pal.' };
    }
    const uniques = index.uniqueExact.get(pairKey(a, b));
    if (uniques && uniques.length > 0) {
      const hasGenderRule = uniques.some((u) => u.parent_a_gender || u.parent_b_gender);
      if (hasGenderRule) {
        const matched = uniques.find((u) => {
          const direct =
            u.parent_a === a &&
            u.parent_b === b &&
            (!u.parent_a_gender || gA === 'Any' || u.parent_a_gender === gA) &&
            (!u.parent_b_gender || gB === 'Any' || u.parent_b_gender === gB);
          const flipped =
            u.parent_a === b &&
            u.parent_b === a &&
            (!u.parent_a_gender || gB === 'Any' || u.parent_a_gender === gB) &&
            (!u.parent_b_gender || gA === 'Any' || u.parent_b_gender === gA);
          return direct || flipped;
        });
        const chosen = matched ?? uniques[0];
        return {
          childId: chosen.child,
          method: 'unique',
          genderedOptions: uniques,
          note: 'Special gender-dependent breeding combination.',
        };
      }
      return {
        childId: uniques[0].child,
        method: 'unique',
        note: 'Special unique breeding combination overrides CombiRank formula.',
      };
    }

    const rA = data.pal_info[a].combi_rank;
    const rB = data.pal_info[b].combi_rank;
    const targetRank = Math.floor((rA + rB + 1) / 2);
    let best = index.eligible[0];
    let bestDist = Math.abs(best.rank - targetRank);
    for (let i = 1; i < index.eligible.length; i++) {
      const cand = index.eligible[i];
      const dist = Math.abs(cand.rank - targetRank);
      if (dist < bestDist || (dist === bestDist && cand.prio > best.prio)) {
        best = cand;
        bestDist = dist;
      }
    }
    return {
      childId: best.id,
      method: 'formula',
      targetRank,
      note: `⌊(${rA} + ${rB} + 1) / 2⌋ = ${targetRank} → closest rank ${best.rank}`,
    };
  }

  const pairResult = useMemo(
    () => resolveChild(parentA, parentB, parentAGender, parentBGender),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [data, index, parentA, parentB, parentAGender, parentBGender],
  );

  const reversePairs = useMemo(() => {
    if (!data) return [];
    const uList = (data.child_to_parents_unique[targetChild] || []).map((p) => ({
      ...p,
      isUnique: true,
    }));
    const fList = (data.child_to_parents_formula[targetChild] || []).map((p) => ({
      ...p,
      isUnique: false,
    }));
    const merged = [...uList, ...fList];
    if (hasSave) {
      merged.sort((a, b) => {
        const aScore =
          ((ownedBySpecies.get(a.parent_a)?.length ?? 0) > 0 ? 1 : 0) +
          ((ownedBySpecies.get(a.parent_b)?.length ?? 0) > 0 ? 1 : 0);
        const bScore =
          ((ownedBySpecies.get(b.parent_a)?.length ?? 0) > 0 ? 1 : 0) +
          ((ownedBySpecies.get(b.parent_b)?.length ?? 0) > 0 ? 1 : 0);
        return bScore - aScore || Number(b.isUnique) - Number(a.isUnique);
      });
    }
    if (!onlyOwned || !hasSave) return merged;
    return merged.filter(
      (pr) => (ownedBySpecies.get(pr.parent_a)?.length ?? 0) > 0 && (ownedBySpecies.get(pr.parent_b)?.length ?? 0) > 0,
    );
  }, [data, targetChild, onlyOwned, hasSave, ownedBySpecies]);

  // Off-thread BFS search via Web Worker with synchronous fallback
  const [breedingPaths, setBreedingPaths] = useState<BfsBreedingRoute[]>([]);
  const [bfsRunning, setBfsRunning] = useState(false);
  const [bfsElapsedMs, setBfsElapsedMs] = useState<number | null>(null);
  const workerRef = useRef<Worker | null>(null);
  const reqIdRef = useRef(0);

  useEffect(() => {
    return () => {
      workerRef.current?.terminate();
      workerRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (!data || !index || !hasSave || mode !== 'path') {
      setBreedingPaths([]);
      setBfsRunning(false);
      return;
    }

    const reqId = ++reqIdRef.current;
    setBfsRunning(true);

    try {
      if (!workerRef.current) {
        workerRef.current = new Worker(new URL('../workers/breedingWorker.ts', import.meta.url), {
          type: 'module',
        });
      }
      const worker = workerRef.current;
      const ownedEntries = Array.from(ownedBySpecies.entries());

      const handleMsg = (ev: MessageEvent<{ requestId: number; results: BfsBreedingRoute[]; elapsedMs: number }>) => {
        if (ev.data.requestId !== reqIdRef.current) return;
        setBreedingPaths(ev.data.results);
        setBfsElapsedMs(ev.data.elapsedMs);
        setBfsRunning(false);
      };
      const handleErr = () => {
        if (reqId !== reqIdRef.current) return;
        const t0 = performance.now();
        const fallback = runBfsBreedingSearch(data, ownedBySpecies, targetChild, desiredPassives, bfsMaxDepth, 18);
        setBreedingPaths(fallback);
        setBfsElapsedMs(Math.round((performance.now() - t0) * 10) / 10);
        setBfsRunning(false);
      };

      worker.onmessage = handleMsg;
      worker.onerror = handleErr;
      worker.postMessage({
        requestId: reqId,
        dataset: data,
        ownedEntries,
        targetId: targetChild,
        desiredPassives,
        maxDepth: bfsMaxDepth,
        maxResults: 18,
      });
    } catch {
      const t0 = performance.now();
      const fallback = runBfsBreedingSearch(data, ownedBySpecies, targetChild, desiredPassives, bfsMaxDepth, 18);
      setBreedingPaths(fallback);
      setBfsElapsedMs(Math.round((performance.now() - t0) * 10) / 10);
      setBfsRunning(false);
    }
  }, [data, index, hasSave, mode, ownedBySpecies, targetChild, desiredPassives, bfsMaxDepth]);

  const sortedBreedingPaths = useMemo(() => {
    const copy = [...breedingPaths];
    if (routeSort === 'steps') {
      copy.sort((a, b) => a.steps.length - b.steps.length || b.totalScore - a.totalScore);
    } else if (routeSort === 'iv') {
      copy.sort((a, b) => {
        const ivA = a.steps.length ? Math.max(...a.steps.map((s) => s.avgIv)) : 0;
        const ivB = b.steps.length ? Math.max(...b.steps.map((s) => s.avgIv)) : 0;
        return ivB - ivA || b.totalScore - a.totalScore;
      });
    } else {
      copy.sort((a, b) => b.totalScore - a.totalScore || a.steps.length - b.steps.length);
    }
    return copy;
  }, [breedingPaths, routeSort]);

  function handleCopyRoute(bp: BfsBreedingRoute, idx: number) {
    const lines = [
      `PalForge Breeding Route → ${getDisplayName(targetChild)} (Score ${bp.totalScore}, ${bp.steps.length} step${bp.steps.length === 1 ? '' : 's'})`,
      ...bp.steps.map(
        (st, sIdx) =>
          `${sIdx + 1}. ${getDisplayName(st.a)} + ${getDisplayName(st.b)} → ${getDisplayName(st.child)} [${st.genderNote}, Avg IV ${st.avgIv.toFixed(1)}]`,
      ),
    ];
    void navigator.clipboard?.writeText(lines.join('\n')).then(() => {
      setCopiedRouteIdx(idx);
      setTimeout(() => setCopiedRouteIdx((prev) => (prev === idx ? null : prev)), 1500);
    });
  }

  const passiveMatches = useMemo(() => {
    if (!hasSave || desiredPassives.length === 0) return [];
    const want = new Set(desiredPassives);
    return pals
      .map((p) => {
        const matched = p.passives.filter((id) => want.has(id));
        return { pal: p, matched, count: matched.length };
      })
      .filter((x) => x.count > 0)
      .sort((a, b) => b.count - a.count || b.pal.level - a.pal.level)
      .slice(0, 12);
  }, [hasSave, pals, desiredPassives]);

  const filteredParentsA = useMemo(() => {
    if (!index) return [];
    const q = searchParentA.trim().toLowerCase();
    return index.palKeys.filter((k) => {
      if (onlyOwned && hasSave && !(ownedBySpecies.get(k)?.length)) return false;
      if (!q) return true;
      return `${getDisplayName(k)} ${k}`.toLowerCase().includes(q);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [index, searchParentA, onlyOwned, hasSave, ownedBySpecies]);

  const filteredParentsB = useMemo(() => {
    if (!index) return [];
    const q = searchParentB.trim().toLowerCase();
    return index.palKeys.filter((k) => {
      if (onlyOwned && hasSave && !(ownedBySpecies.get(k)?.length)) return false;
      if (!q) return true;
      return `${getDisplayName(k)} ${k}`.toLowerCase().includes(q);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [index, searchParentB, onlyOwned, hasSave, ownedBySpecies]);

  const filteredTargets = useMemo(() => {
    if (!index) return [];
    const q = searchTarget.trim().toLowerCase();
    return index.palKeys.filter((k) => {
      if (!q) return true;
      return `${getDisplayName(k)} ${k}`.toLowerCase().includes(q);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [index, searchTarget]);

  const filteredPassives = useMemo(() => {
    const q = passiveSearch.trim().toLowerCase();
    return PASSIVE_LIST.filter((ps) =>
      !q ? true : `${ps.name} ${ps.id} ${ps.description}`.toLowerCase().includes(q),
    ).slice(0, 30);
  }, [passiveSearch]);

  if (loadError) {
    return (
      <div className="mx-auto max-w-4xl px-4 py-10 sm:px-6">
        <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-6 text-sm text-rose-700 dark:text-rose-300">
          Could not load breeding dataset: {loadError}
        </div>
      </div>
    );
  }

  if (!data || !index) {
    return (
      <div className="flex min-h-[50vh] items-center justify-center gap-2.5 text-sm text-slate-500 dark:text-slate-400">
        <Loader2 className="h-4 w-4 animate-spin text-blue-500" />
        <span>Loading Palworld breeding table (303 Pals, 45k+ combinations)…</span>
      </div>
    );
  }

  const childMeta = pairResult ? getEntityMeta(pairResult.childId) : null;
  const childGenderProb = pairResult ? meta?.gender_prob[pairResult.childId] : null;
  const ownedChildCount = pairResult ? ownedBySpecies.get(pairResult.childId)?.length ?? 0 : 0;

  return (
    <div className="mx-auto max-w-[1440px] space-y-4 px-4 py-5 sm:px-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4 dark:border-[#222838] dark:bg-[#11151e]">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-600/15 text-blue-500">
            <HeartHandshake className="h-5 w-5" />
          </div>
          <div>
            <h1 className="font-display text-lg font-bold text-slate-900 dark:text-white">
              Breeding Calculator
            </h1>
            <p className="text-xs tabular-nums text-slate-500 dark:text-slate-400">
              {index.palKeys.length} breedable Pals · {data.unique_combos.length} unique combos
              {hasSave ? ` · Matched with ${pals.length} owned Pals` : ' · Open a save to match owned Pals'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {hasSave && (
            <button
              type="button"
              onClick={() => setOnlyOwned((v) => !v)}
              className={`inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md border px-2.5 text-xs font-medium transition-colors ${
                onlyOwned
                  ? 'border-emerald-500/60 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                  : 'border-slate-300 text-slate-600 hover:bg-slate-100 dark:border-[#2c3448] dark:text-slate-300 dark:hover:bg-[#1a2030]'
              }`}
            >
              <Filter className="h-3.5 w-3.5" />
              <span>Only My Save</span>
            </button>
          )}

          <div className="flex flex-wrap rounded-md border border-slate-300 bg-slate-100 p-0.5 dark:border-[#2c3448] dark:bg-[#171c28]">
            {(
              [
                { id: 'parents', label: 'Parents → Child' },
                { id: 'target', label: 'Target → Pairs' },
                { id: 'path', label: 'BFS Path Finder' },
                { id: 'matrix', label: 'IV / Stat Matrix' },
                { id: 'condense', label: 'Condensation Calc' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setMode(tab.id)}
                className={`h-7 shrink-0 whitespace-nowrap rounded px-2.5 text-xs font-semibold transition-colors ${
                  mode === tab.id
                    ? 'bg-white text-slate-900 shadow-sm dark:bg-[#232b3e] dark:text-white'
                    : 'text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Mode 1: Parent A + Parent B -> Child */}
      {mode === 'parents' && (
        <div className="grid gap-4 lg:grid-cols-[1fr_auto_1fr_auto_1.15fr] lg:items-stretch">
          {/* Parent A */}
          <div className="flex flex-col rounded-xl border border-slate-200 bg-white p-4 dark:border-[#222838] dark:bg-[#11151e]">
            <div className="mb-2 flex items-center justify-between gap-2">
              <span className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                Parent A
              </span>
              <select
                aria-label="Parent A gender"
                value={parentAGender}
                onChange={(e) => setParentAGender(e.target.value as 'Any' | 'Male' | 'Female')}
                className="h-6 rounded border border-slate-300 bg-slate-50 px-1.5 text-[11px] text-slate-700 dark:border-[#2c3448] dark:bg-[#171c28] dark:text-slate-200"
              >
                <option value="Any">Any Gender</option>
                <option value="Male">Male</option>
                <option value="Female">Female</option>
              </select>
            </div>
            <div className="mb-2 flex items-center gap-3">
              <EntitySprite entityId={parentA} sizeClass="w-14 h-14" />
              <div className="min-w-0">
                <div className="truncate font-display text-base font-bold text-slate-900 dark:text-white">
                  {getDisplayName(parentA)}
                </div>
                <div className="font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                  Rank {data.pal_info[parentA]?.combi_rank ?? '—'}
                  {hasSave ? ` · Owned ${ownedBySpecies.get(parentA)?.length ?? 0}` : ''}
                </div>
              </div>
            </div>
            <div className="relative mb-2">
              <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-400" />
              <input
                type="text"
                value={searchParentA}
                onChange={(e) => setSearchParentA(e.target.value)}
                placeholder="Search Parent A…"
                className="h-8 w-full rounded-md border border-slate-300 bg-slate-50 pl-8 pr-2 text-xs text-slate-900 focus:border-blue-500 focus:outline-none dark:border-[#2c3448] dark:bg-[#171c28] dark:text-white"
              />
            </div>
            <div className="max-h-60 space-y-1 overflow-y-auto pr-1">
              {filteredParentsA.map((k) => {
                const owned = ownedBySpecies.get(k)?.length ?? 0;
                return (
                  <button
                    key={k}
                    type="button"
                    onClick={() => setParentA(k)}
                    className={`flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs transition-colors ${
                      parentA === k
                        ? 'bg-blue-600/15 font-semibold text-blue-700 dark:text-blue-300'
                        : 'hover:bg-slate-100 dark:hover:bg-[#191f2e]'
                    }`}
                  >
                    <EntitySprite entityId={k} sizeClass="w-6 h-6" />
                    <span className="min-w-0 flex-1 truncate">{getDisplayName(k)}</span>
                    <span className="font-mono text-[10px] tabular-nums text-slate-400">
                      {data.pal_info[k].combi_rank}
                    </span>
                    {hasSave && owned > 0 && (
                      <span className="font-mono text-[10px] tabular-nums text-emerald-500">×{owned}</span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="hidden items-center justify-center lg:flex">
            <button
              type="button"
              title="Swap parents"
              onClick={() => {
                const tmp = parentA;
                setParentA(parentB);
                setParentB(tmp);
              }}
              className="flex h-8 w-8 items-center justify-center rounded-full border border-slate-300 bg-white text-slate-500 hover:text-blue-500 dark:border-[#2c3448] dark:bg-[#171c28] dark:text-slate-300"
            >
              <RefreshCw className="h-3.5 w-3.5" />
            </button>
          </div>

          {/* Parent B */}
          <div className="flex flex-col rounded-xl border border-slate-200 bg-white p-4 dark:border-[#222838] dark:bg-[#11151e]">
            <div className="mb-2 flex items-center justify-between gap-2">
              <span className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                Parent B
              </span>
              <select
                aria-label="Parent B gender"
                value={parentBGender}
                onChange={(e) => setParentBGender(e.target.value as 'Any' | 'Male' | 'Female')}
                className="h-6 rounded border border-slate-300 bg-slate-50 px-1.5 text-[11px] text-slate-700 dark:border-[#2c3448] dark:bg-[#171c28] dark:text-slate-200"
              >
                <option value="Any">Any Gender</option>
                <option value="Male">Male</option>
                <option value="Female">Female</option>
              </select>
            </div>
            <div className="mb-2 flex items-center gap-3">
              <EntitySprite entityId={parentB} sizeClass="w-14 h-14" />
              <div className="min-w-0">
                <div className="truncate font-display text-base font-bold text-slate-900 dark:text-white">
                  {getDisplayName(parentB)}
                </div>
                <div className="font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                  Rank {data.pal_info[parentB]?.combi_rank ?? '—'}
                  {hasSave ? ` · Owned ${ownedBySpecies.get(parentB)?.length ?? 0}` : ''}
                </div>
              </div>
            </div>
            <div className="relative mb-2">
              <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-400" />
              <input
                type="text"
                value={searchParentB}
                onChange={(e) => setSearchParentB(e.target.value)}
                placeholder="Search Parent B…"
                className="h-8 w-full rounded-md border border-slate-300 bg-slate-50 pl-8 pr-2 text-xs text-slate-900 focus:border-blue-500 focus:outline-none dark:border-[#2c3448] dark:bg-[#171c28] dark:text-white"
              />
            </div>
            <div className="max-h-60 space-y-1 overflow-y-auto pr-1">
              {filteredParentsB.map((k) => {
                const owned = ownedBySpecies.get(k)?.length ?? 0;
                return (
                  <button
                    key={k}
                    type="button"
                    onClick={() => setParentB(k)}
                    className={`flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs transition-colors ${
                      parentB === k
                        ? 'bg-blue-600/15 font-semibold text-blue-700 dark:text-blue-300'
                        : 'hover:bg-slate-100 dark:hover:bg-[#191f2e]'
                    }`}
                  >
                    <EntitySprite entityId={k} sizeClass="w-6 h-6" />
                    <span className="min-w-0 flex-1 truncate">{getDisplayName(k)}</span>
                    <span className="font-mono text-[10px] tabular-nums text-slate-400">
                      {data.pal_info[k].combi_rank}
                    </span>
                    {hasSave && owned > 0 && (
                      <span className="font-mono text-[10px] tabular-nums text-emerald-500">×{owned}</span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="hidden items-center justify-center lg:flex">
            <ArrowRight className="h-5 w-5 text-slate-400" />
          </div>

          {/* Child Result */}
          <div className="flex flex-col justify-between rounded-xl border border-blue-500/40 bg-white p-5 dark:bg-[#11151e]">
            {pairResult && childMeta ? (
              <div className="space-y-4">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold uppercase tracking-wide text-blue-600 dark:text-blue-400">
                    Offspring Result
                  </span>
                  <span className="font-mono text-[11px] uppercase tracking-wide text-slate-500 dark:text-slate-400">
                    {pairResult.method === 'unique'
                      ? 'Unique Combo'
                      : pairResult.method === 'same_species'
                        ? 'Same Species'
                        : 'Formula'}
                  </span>
                </div>

                <div className="flex items-center gap-4">
                  <EntitySprite entityId={pairResult.childId} sizeClass="w-20 h-20" />
                  <div className="min-w-0">
                    <div className="font-display text-2xl font-bold text-slate-900 dark:text-white">
                      {getDisplayName(pairResult.childId)}
                    </div>
                    <div className="mt-1 flex items-center gap-2">
                      {childMeta.elements.map((el) => (
                        <ElementIcon key={el} element={el} sizeClass="w-4 h-4" />
                      ))}
                      <span className="font-mono text-xs tabular-nums text-slate-500 dark:text-slate-400">
                        {childMeta.paldeckId} · Rank {data.pal_info[pairResult.childId]?.combi_rank ?? '—'}
                      </span>
                    </div>
                    {hasSave && (
                      <div className="mt-1 font-mono text-[11px] tabular-nums text-emerald-600 dark:text-emerald-400">
                        {ownedChildCount > 0 ? `Already in save (×${ownedChildCount})` : 'Not yet in save'}
                      </div>
                    )}
                  </div>
                </div>

                <p className="rounded-lg bg-slate-50 px-3 py-2 font-mono text-[11px] tabular-nums text-slate-600 dark:bg-[#161b27] dark:text-slate-300">
                  {pairResult.note}
                </p>

                {childGenderProb && (
                  <div className="flex items-center justify-between border-t border-slate-200 pt-3 text-xs tabular-nums text-slate-600 dark:border-[#222838] dark:text-slate-300">
                    <span>Offspring Gender Odds</span>
                    <span className="font-mono">
                      ♂ {Math.round(childGenderProb.male * 100)}% / ♀ {Math.round(childGenderProb.female * 100)}%
                    </span>
                  </div>
                )}

                {pairResult.genderedOptions && (
                  <div className="space-y-1 border-t border-slate-200 pt-3 dark:border-[#222838]">
                    <div className="text-[11px] font-semibold text-slate-500">Gender-Specific Outcomes:</div>
                    {pairResult.genderedOptions.map((opt, idx) => (
                      <div key={idx} className="font-mono text-[11px] text-slate-600 dark:text-slate-300">
                        {getDisplayName(opt.parent_a)} ({opt.parent_a_gender}) + {getDisplayName(opt.parent_b)} ({opt.parent_b_gender}) →{' '}
                        <span className="font-semibold text-blue-500">{getDisplayName(opt.child)}</span>
                      </div>
                    ))}
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-2 border-t border-slate-200 pt-3 dark:border-[#222838]">
                  {WORK_META.filter((w) => (childMeta.work[w.key] ?? 0) > 0).map((w) => (
                    <span
                      key={w.key}
                      className="inline-flex items-center gap-1 font-mono text-[11px] tabular-nums text-slate-600 dark:text-slate-300"
                    >
                      <img src={w.icon} alt={w.label} className="h-4 w-4" />
                      <span>{childMeta.work[w.key]}</span>
                    </span>
                  ))}
                </div>
              </div>
            ) : (
              <div className="text-sm text-slate-400">Select both parents to calculate offspring.</div>
            )}

            <button
              type="button"
              onClick={() => {
                if (pairResult) {
                  setTargetChild(pairResult.childId);
                  setMode('target');
                }
              }}
              className="mt-4 inline-flex h-8 w-full items-center justify-center gap-1.5 rounded-md border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-[#2c3448] dark:text-slate-200 dark:hover:bg-[#1a2030]"
            >
              <GitBranch className="h-3.5 w-3.5" />
              <span>See all pairs for {pairResult ? getDisplayName(pairResult.childId) : 'result'}</span>
            </button>
          </div>
        </div>
      )}

      {/* Mode 2 & 3: Target -> All Valid Pairs / Owned Path */}
      {(mode === 'target' || mode === 'path') && (
        <div className="grid gap-4 lg:grid-cols-[320px_1fr]">
          {/* Target Selector */}
          <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-[#222838] dark:bg-[#11151e]">
            <div className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
              Target Offspring
            </div>
            <div className="mb-3 flex items-center gap-3">
              <EntitySprite entityId={targetChild} sizeClass="w-12 h-12" />
              <div className="min-w-0">
                <div className="truncate font-display text-base font-bold text-slate-900 dark:text-white">
                  {getDisplayName(targetChild)}
                </div>
                <div className="font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                  Rank {data.pal_info[targetChild]?.combi_rank ?? '—'}
                </div>
              </div>
            </div>
            <div className="relative mb-2">
              <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-400" />
              <input
                type="text"
                value={searchTarget}
                onChange={(e) => setSearchTarget(e.target.value)}
                placeholder="Search target Pal…"
                className="h-8 w-full rounded-md border border-slate-300 bg-slate-50 pl-8 pr-2 text-xs text-slate-900 focus:border-blue-500 focus:outline-none dark:border-[#2c3448] dark:bg-[#171c28] dark:text-white"
              />
            </div>
            <div className="max-h-[420px] space-y-1 overflow-y-auto pr-1">
              {filteredTargets.map((k) => {
                const owned = ownedBySpecies.get(k)?.length ?? 0;
                return (
                  <button
                    key={k}
                    type="button"
                    onClick={() => setTargetChild(k)}
                    className={`flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs transition-colors ${
                      targetChild === k
                        ? 'bg-blue-600/15 font-semibold text-blue-700 dark:text-blue-300'
                        : 'hover:bg-slate-100 dark:hover:bg-[#191f2e]'
                    }`}
                  >
                    <EntitySprite entityId={k} sizeClass="w-6 h-6" />
                    <span className="min-w-0 flex-1 truncate">{getDisplayName(k)}</span>
                    <span className="font-mono text-[10px] tabular-nums text-slate-400">
                      {data.pal_info[k].combi_rank}
                    </span>
                    {hasSave && owned > 0 && (
                      <span className="font-mono text-[10px] tabular-nums text-emerald-500">
                        ×{owned}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Right Output Panel */}
          <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-[#222838] dark:bg-[#11151e]">
            {mode === 'target' ? (
              <>
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <h2 className="font-display text-base font-bold text-slate-900 dark:text-white">
                    Valid Pairs for {getDisplayName(targetChild)} ({reversePairs.length})
                  </h2>
                  {onlyOwned && hasSave && (
                    <span className="text-xs text-emerald-600 dark:text-emerald-400">
                      Filtered to pairs you already own
                    </span>
                  )}
                </div>
                {reversePairs.length === 0 ? (
                  <div className="rounded-lg border border-dashed border-slate-300 py-10 text-center text-xs text-slate-500 dark:border-[#2c3448] dark:text-slate-400">
                    {onlyOwned
                      ? 'No direct pairs found using only Pals currently in your save. Switch to Owned Path or disable Only My Save.'
                      : 'No breeding combinations produce this Pal.'}
                  </div>
                ) : (
                  <div className="grid max-h-[480px] gap-2 overflow-y-auto pr-1 sm:grid-cols-2">
                    {reversePairs.slice(0, 120).map((pr, idx) => {
                      const ownA = ownedBySpecies.get(pr.parent_a)?.length ?? 0;
                      const ownB = ownedBySpecies.get(pr.parent_b)?.length ?? 0;
                      return (
                        <button
                          key={`${pr.parent_a}-${pr.parent_b}-${idx}`}
                          type="button"
                          onClick={() => {
                            setParentA(pr.parent_a);
                            setParentB(pr.parent_b);
                            setMode('parents');
                          }}
                          className={`flex items-center justify-between gap-2 rounded-lg border p-2.5 text-left transition-colors ${
                            pr.isUnique
                              ? 'border-blue-500/45 bg-blue-500/5 hover:border-blue-500'
                              : 'border-slate-200 bg-slate-50/70 hover:border-slate-300 dark:border-[#222838] dark:bg-[#151a26] dark:hover:border-[#343e56]'
                          }`}
                        >
                          <div className="flex min-w-0 flex-1 items-center gap-2">
                            <EntitySprite entityId={pr.parent_a} sizeClass="w-8 h-8" />
                            <div className="min-w-0">
                              <div className="truncate text-xs font-semibold text-slate-900 dark:text-white">
                                {getDisplayName(pr.parent_a)}
                                {pr.parent_a_gender ? ` (${pr.parent_a_gender[0]})` : ''}
                              </div>
                              {hasSave && (
                                <div
                                  className={`font-mono text-[10px] tabular-nums ${
                                    ownA > 0 ? 'text-emerald-500' : 'text-slate-400'
                                  }`}
                                >
                                  {ownA > 0 ? `×${ownA} owned` : 'Missing'}
                                </div>
                              )}
                            </div>
                          </div>

                          <span className="text-xs font-bold text-slate-400">+</span>

                          <div className="flex min-w-0 flex-1 items-center justify-end gap-2 text-right">
                            <div className="min-w-0">
                              <div className="truncate text-xs font-semibold text-slate-900 dark:text-white">
                                {getDisplayName(pr.parent_b)}
                                {pr.parent_b_gender ? ` (${pr.parent_b_gender[0]})` : ''}
                              </div>
                              {hasSave && (
                                <div
                                  className={`font-mono text-[10px] tabular-nums ${
                                    ownB > 0 ? 'text-emerald-500' : 'text-slate-400'
                                  }`}
                                >
                                  {ownB > 0 ? `×${ownB} owned` : 'Missing'}
                                </div>
                              )}
                            </div>
                            <EntitySprite entityId={pr.parent_b} sizeClass="w-8 h-8" />
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}
              </>
            ) : (
              <>
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="font-display text-base font-bold text-slate-900 dark:text-white">
                      Scored BFS Routes to {getDisplayName(targetChild)}
                    </h2>
                    <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                      {bfsRunning
                        ? 'Searching in background worker…'
                        : `${sortedBreedingPaths.length} route${sortedBreedingPaths.length === 1 ? '' : 's'}${bfsElapsedMs !== null ? ` · ${bfsElapsedMs} ms` : ''} · passives · avg IV · gender`}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                    <label className="inline-flex h-7 items-center gap-1 rounded border border-slate-300 bg-slate-50 px-2 dark:border-[#2c3448] dark:bg-[#171c28]">
                      <span className="text-slate-500">Depth</span>
                      <select
                        aria-label="Max BFS breeding depth"
                        value={bfsMaxDepth}
                        onChange={(e) => setBfsMaxDepth(Number(e.target.value))}
                        className="bg-transparent font-mono font-semibold text-slate-800 focus:outline-none dark:text-slate-100"
                      >
                        <option value={2}>2</option>
                        <option value={3}>3</option>
                        <option value={4}>4</option>
                      </select>
                    </label>
                    <label className="inline-flex h-7 items-center gap-1 rounded border border-slate-300 bg-slate-50 px-2 dark:border-[#2c3448] dark:bg-[#171c28]">
                      <span className="text-slate-500">Sort</span>
                      <select
                        aria-label="Sort breeding routes"
                        value={routeSort}
                        onChange={(e) => setRouteSort(e.target.value as 'score' | 'steps' | 'iv')}
                        className="bg-transparent font-semibold text-slate-800 focus:outline-none dark:text-slate-100"
                      >
                        <option value="score">Best Score</option>
                        <option value="steps">Fewest Steps</option>
                        <option value="iv">Highest Avg IV</option>
                      </select>
                    </label>
                  </div>
                </div>
                {!hasSave ? (
                  <div className="rounded-lg border border-dashed border-slate-300 py-10 text-center text-xs text-slate-500 dark:border-[#2c3448] dark:text-slate-400">
                    Open a Palworld save file to run BFS breeding searches against your actual Palbox, Party, Base, and Dimension Storage.
                  </div>
                ) : bfsRunning ? (
                  <div className="flex items-center justify-center gap-2 rounded-lg border border-dashed border-slate-300 py-12 text-xs text-slate-500 dark:border-[#2c3448] dark:text-slate-400">
                    <Loader2 className="h-4 w-4 animate-spin text-blue-500" />
                    <span>Computing scored multi-step BFS routes off the main thread…</span>
                  </div>
                ) : sortedBreedingPaths.length === 0 ? (
                  <div className="rounded-lg border border-dashed border-slate-300 py-10 text-center text-xs text-slate-500 dark:border-[#2c3448] dark:text-slate-400">
                    No 1–{bfsMaxDepth} step breeding route found from your currently owned Pals. Try increasing max depth to 4.
                  </div>
                ) : sortedBreedingPaths[0].steps.length === 0 && sortedBreedingPaths[0].alreadyOwned ? (
                  <div className="flex items-center gap-2 rounded-lg border border-emerald-500/40 bg-emerald-500/10 p-4 text-sm text-emerald-700 dark:text-emerald-300">
                    <CheckCircle2 className="h-4 w-4 shrink-0" />
                    <span>
                      You already own {ownedBySpecies.get(targetChild)?.length ?? 0} {getDisplayName(targetChild)} in this save. Select target passives below to score breeding upgrades.
                    </span>
                  </div>
                ) : (
                  <div className="max-h-[500px] space-y-3 overflow-y-auto pr-1">
                    {sortedBreedingPaths.map((bp, idx) => (
                      <div
                        key={idx}
                        className="rounded-lg border border-slate-200 bg-slate-50/70 p-3 dark:border-[#222838] dark:bg-[#151a26]"
                      >
                        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                          <span className="font-mono text-[11px] font-semibold uppercase tracking-wide text-blue-600 dark:text-blue-400">
                            Route #{idx + 1} · {bp.steps.length} {bp.steps.length === 1 ? 'Step' : 'Steps'}
                            {bp.alreadyOwned ? ' (Upgrade)' : ''}
                          </span>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => handleCopyRoute(bp, idx)}
                              className="inline-flex h-6 items-center gap-1 rounded border border-slate-300 bg-white px-2 font-mono text-[10px] font-semibold text-slate-600 hover:border-blue-500 hover:text-blue-600 dark:border-[#2c3448] dark:bg-[#0f141e] dark:text-slate-300"
                            >
                              {copiedRouteIdx === idx ? (
                                <>
                                  <Check className="h-3 w-3 text-emerald-500" />
                                  Copied
                                </>
                              ) : (
                                <>
                                  <Copy className="h-3 w-3" />
                                  Copy
                                </>
                              )}
                            </button>
                            <span className="rounded border border-emerald-500/40 bg-emerald-500/10 px-2 py-0.5 font-mono text-[11px] font-bold tabular-nums text-emerald-700 dark:text-emerald-300">
                              Score {bp.totalScore}
                            </span>
                          </div>
                        </div>
                        <div className="space-y-2.5">
                          {bp.steps.map((st, sIdx) => (
                            <div
                              key={sIdx}
                              className="rounded-md border border-slate-200/80 bg-white p-2.5 dark:border-[#242c40] dark:bg-[#0f141e]"
                            >
                              <div className="flex flex-wrap items-center gap-2 text-xs">
                                <span className="font-mono text-[10px] text-slate-400">#{sIdx + 1}</span>
                                <span className="inline-flex items-center gap-1.5 font-semibold text-slate-900 dark:text-white">
                                  <EntitySprite entityId={st.a} sizeClass="w-6 h-6" />
                                  {getDisplayName(st.a)}
                                </span>
                                <span className="text-slate-400">+</span>
                                <span className="inline-flex items-center gap-1.5 font-semibold text-slate-900 dark:text-white">
                                  <EntitySprite entityId={st.b} sizeClass="w-6 h-6" />
                                  {getDisplayName(st.b)}
                                </span>
                                <ArrowRight className="h-3.5 w-3.5 text-slate-400" />
                                <span className="inline-flex items-center gap-1.5 font-semibold text-blue-600 dark:text-blue-400">
                                  <EntitySprite entityId={st.child} sizeClass="w-6 h-6" />
                                  {getDisplayName(st.child)}
                                </span>
                                {st.isUnique && (
                                  <span className="rounded border border-amber-500/40 bg-amber-500/10 px-1.5 py-0.5 font-mono text-[10px] uppercase text-amber-600 dark:text-amber-300">
                                    Unique
                                  </span>
                                )}
                                <span
                                  className={`ml-auto rounded border px-1.5 py-0.5 font-mono text-[10px] font-semibold ${
                                    st.genderValid
                                      ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-300'
                                      : 'border-amber-500/40 bg-amber-500/10 text-amber-600 dark:text-amber-300'
                                  }`}
                                >
                                  {st.genderNote}
                                </span>
                                <span className="font-mono text-[10px] tabular-nums text-slate-500 dark:text-slate-400">
                                  Avg IV {st.avgIv.toFixed(1)}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setParentA(st.a);
                                    setParentB(st.b);
                                    setMode('parents');
                                  }}
                                  title="Inspect this breeding step in Parents → Child calculator"
                                  className="rounded border border-blue-500/40 bg-blue-500/10 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-blue-600 hover:bg-blue-500/20 dark:text-blue-300"
                                >
                                  Load Step
                                </button>
                              </div>

                              {(st.bestPalA || st.bestPalB || st.matchedPassives.length > 0) && (
                                <div className="mt-2 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-2 text-[11px] dark:border-[#1e2535]">
                                  {st.bestPalA && (
                                    <button
                                      type="button"
                                      onClick={() => onSelectPal?.(st.bestPalA!.uid)}
                                      className="rounded border border-slate-200 bg-slate-50 px-2 py-0.5 font-mono text-[10px] text-slate-700 hover:border-blue-500 dark:border-[#2a3347] dark:bg-[#161c2a] dark:text-slate-300"
                                    >
                                      {st.bestPalA.nickname || getDisplayName(st.a)} ({st.bestPalA.gender[0]} · IV{' '}
                                      {getPalAverageIv(st.bestPalA).toFixed(0)})
                                    </button>
                                  )}
                                  {st.bestPalB && (
                                    <button
                                      type="button"
                                      onClick={() => onSelectPal?.(st.bestPalB!.uid)}
                                      className="rounded border border-slate-200 bg-slate-50 px-2 py-0.5 font-mono text-[10px] text-slate-700 hover:border-blue-500 dark:border-[#2a3347] dark:bg-[#161c2a] dark:text-slate-300"
                                    >
                                      {st.bestPalB.nickname || getDisplayName(st.b)} ({st.bestPalB.gender[0]} · IV{' '}
                                      {getPalAverageIv(st.bestPalB).toFixed(0)})
                                    </button>
                                  )}
                                  {desiredPassives.length > 0 && (
                                    <span className="ml-auto font-mono text-[10px] text-emerald-600 dark:text-emerald-400">
                                      Passives: {st.matchedPassives.length}/{desiredPassives.length}
                                      {st.matchedPassives.length > 0
                                        ? ` (${st.matchedPassives.map((id) => PASSIVE_MAP[id]?.name || id).join(', ')})`
                                        : ''}
                                    </span>
                                  )}
                                </div>
                              )}
                            </div>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      )}

      {/* Mode 4: Pillar 2 — IV / Stat Slider Matrix */}
      {mode === 'matrix' && (
        <IvMatrixTab
          pals={pals}
          hasSave={hasSave}
          readOnlyMode={readOnlyMode}
          onSelectPal={onSelectPal}
          onUpdatePal={onUpdatePal}
          onBatchNormalizeIvs={onBatchNormalizeIvs}
          onJumpToCondense={(uid) => {
            setCondenseTargetUid(uid);
            setMode('condense');
          }}
        />
      )}

      {/* Mode 5: Pillar 2 — Condensation Calculator */}
      {mode === 'condense' && (
        <CondensationTab
          pals={pals}
          hasSave={hasSave}
          initialTargetUid={condenseTargetUid}
          onSelectPal={onSelectPal}
          onUpdatePal={onUpdatePal}
        />
      )}

      {/* Passive Inheritance Planner */}
      <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-[#222838] dark:bg-[#11151e]">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-amber-500" />
            <h2 className="font-display text-sm font-bold text-slate-900 dark:text-white">
              Passive Inheritance Planner
            </h2>
            <span className="text-xs text-slate-500 dark:text-slate-400">
              Select up to 4 target passives to find carriers in your save
            </span>
          </div>
          {desiredPassives.length > 0 && (
            <button
              type="button"
              onClick={() => setDesiredPassives([])}
              className="text-xs font-medium text-slate-500 hover:text-rose-500"
            >
              Clear ({desiredPassives.length}/4)
            </button>
          )}
        </div>

        <div className="grid gap-4 lg:grid-cols-[1fr_1.2fr]">
          <div>
            <input
              type="text"
              value={passiveSearch}
              onChange={(e) => setPassiveSearch(e.target.value)}
              placeholder="Search passive skills (e.g. Legend, Demon God, Artisan)…"
              className="mb-2 h-8 w-full rounded-md border border-slate-300 bg-slate-50 px-3 text-xs text-slate-900 focus:border-blue-500 focus:outline-none dark:border-[#2c3448] dark:bg-[#171c28] dark:text-white"
            />
            <div className="flex max-h-36 flex-wrap gap-1.5 overflow-y-auto">
              {filteredPassives.map((ps) => {
                const active = desiredPassives.includes(ps.id);
                return (
                  <button
                    key={ps.id}
                    type="button"
                    onClick={() =>
                      setDesiredPassives((prev) =>
                        prev.includes(ps.id)
                          ? prev.filter((id) => id !== ps.id)
                          : prev.length < 4
                            ? [...prev, ps.id]
                            : prev,
                      )
                    }
                    className={`rounded-md border px-2 py-1 text-xs font-medium transition-colors ${
                      active
                        ? 'border-blue-500 bg-blue-600/15 text-blue-700 dark:text-blue-300'
                        : 'border-slate-200 text-slate-600 hover:bg-slate-100 dark:border-[#283044] dark:text-slate-300 dark:hover:bg-[#1a2030]'
                    }`}
                  >
                    {ps.name}
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            {!hasSave ? (
              <div className="rounded-lg border border-dashed border-slate-300 py-6 text-center text-xs text-slate-500 dark:border-[#2c3448] dark:text-slate-400">
                Open a save file to scan your Palbox &amp; Storage for passive carriers.
              </div>
            ) : desiredPassives.length === 0 ? (
              <div className="rounded-lg border border-dashed border-slate-300 py-6 text-center text-xs text-slate-500 dark:border-[#2c3448] dark:text-slate-400">
                Pick 1–4 passives on the left to highlight matching breeders in your save.
              </div>
            ) : passiveMatches.length === 0 ? (
              <div className="rounded-lg border border-dashed border-slate-300 py-6 text-center text-xs text-slate-500 dark:border-[#2c3448] dark:text-slate-400">
                None of your Pals currently carry the selected passives.
              </div>
            ) : (
              <div className="grid max-h-44 gap-1.5 overflow-y-auto sm:grid-cols-2">
                {passiveMatches.map(({ pal, matched, count }) => (
                  <button
                    key={pal.uid}
                    type="button"
                    onClick={() => onSelectPal?.(pal.uid)}
                    className="flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50/70 p-2 text-left hover:border-blue-500 dark:border-[#222838] dark:bg-[#151a26]"
                  >
                    <EntitySprite entityId={pal.entityId} instance={pal} sizeClass="w-8 h-8" />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-1">
                        <span className="truncate text-xs font-semibold text-slate-900 dark:text-white">
                          {pal.nickname || getEntityMeta(pal.entityId).name}
                        </span>
                        <span className="font-mono text-[10px] tabular-nums text-emerald-600 dark:text-emerald-400">
                          {count}/{desiredPassives.length}
                        </span>
                      </div>
                      <div className="truncate font-mono text-[10px] text-slate-500 dark:text-slate-400">
                        {matched.map((id) => PASSIVE_MAP[id]?.name || id).join(', ')}
                      </div>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
