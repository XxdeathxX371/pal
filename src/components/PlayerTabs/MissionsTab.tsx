import { useEffect, useMemo, useState } from 'react';
import { CheckCircle2, Circle, Lock, Search, Unlock } from 'lucide-react';
import type { PlayerProfile } from '../../types/palstudio';

interface MissionMeta {
  quest_type?: string;
  disabled?: boolean;
  rewards?: { exp?: number };
}

interface MissionL10n {
  localized_name?: string;
  description?: string;
}

interface MissionsTabProps {
  player: PlayerProfile;
  onUpdateMissions: (completedIds: string[], orderedIds: string[]) => void;
}

function cleanDescription(raw?: string): string {
  if (!raw) return '';
  return raw.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
}

export function MissionsTab({ player, onUpdateMissions }: MissionsTabProps) {
  const [missions, setMissions] = useState<Record<string, MissionMeta>>({});
  const [missionL10n, setMissionL10n] = useState<Record<string, MissionL10n>>({});
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<'all' | 'active' | 'remaining' | 'completed'>('all');

  useEffect(() => {
    let cancelled = false;
    async function load() {
      const [mRes, lRes] = await Promise.all([
        fetch('/assets/data/missions.json'),
        fetch('/assets/data/l10n/en/missions.json'),
      ]);
      if (cancelled) return;
      if (mRes.ok) setMissions((await mRes.json()) as Record<string, MissionMeta>);
      if (lRes.ok) setMissionL10n((await lRes.json()) as Record<string, MissionL10n>);
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, []);

  const visibleMissionIds = useMemo(
    () =>
      Object.entries(missions)
        .filter(([, meta]) => !meta.disabled && meta.quest_type !== 'EPalQuestType::Hidden')
        .map(([id]) => id),
    [missions],
  );

  const completedSet = useMemo(
    () => new Set(player.completedMissionIds ?? []),
    [player.completedMissionIds],
  );
  const orderedSet = useMemo(
    () => new Set(player.orderedMissionIds ?? []),
    [player.orderedMissionIds],
  );

  const missionRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return visibleMissionIds
      .map((id) => {
        const meta = missions[id] ?? {};
        const l10n = missionL10n[id];
        const status: 'completed' | 'active' | 'remaining' = completedSet.has(id)
          ? 'completed'
          : orderedSet.has(id)
            ? 'active'
            : 'remaining';
        return {
          id,
          name: l10n?.localized_name || id,
          description: cleanDescription(l10n?.description),
          type: meta.quest_type === 'EPalQuestType::Main' ? 'Main' : 'Sub',
          exp: meta.rewards?.exp ?? 0,
          status,
        };
      })
      .filter((row) => {
        if (filter !== 'all' && row.status !== filter) return false;
        if (!q) return true;
        return `${row.name} ${row.id} ${row.description}`.toLowerCase().includes(q);
      })
      .sort((a, b) => {
        const rank = { active: 0, remaining: 1, completed: 2 };
        return rank[a.status] - rank[b.status] || a.type.localeCompare(b.type) || a.name.localeCompare(b.name);
      });
  }, [visibleMissionIds, missions, missionL10n, completedSet, orderedSet, filter, search]);

  const totalVisible = visibleMissionIds.length;
  const completedCount = useMemo(
    () => visibleMissionIds.filter((id) => completedSet.has(id)).length,
    [visibleMissionIds, completedSet],
  );

  function handleUnlockAll() {
    if (visibleMissionIds.length === 0) return;
    const mergedCompleted = Array.from(
      new Set([...(player.completedMissionIds ?? []), ...visibleMissionIds]),
    );
    const completedLookup = new Set(mergedCompleted);
    const nextOrdered = (player.orderedMissionIds ?? []).filter((id) => !completedLookup.has(id));
    onUpdateMissions(mergedCompleted, nextOrdered);
  }

  function handleLockAll() {
    const visibleLookup = new Set(visibleMissionIds);
    const nextCompleted = (player.completedMissionIds ?? []).filter((id) => !visibleLookup.has(id));
    const nextOrdered = (player.orderedMissionIds ?? []).filter((id) => !visibleLookup.has(id));
    onUpdateMissions(nextCompleted, nextOrdered);
  }

  function toggleMission(id: string) {
    const nextCompleted = new Set(player.completedMissionIds ?? []);
    const nextOrdered = new Set(player.orderedMissionIds ?? []);
    if (nextCompleted.has(id)) {
      nextCompleted.delete(id);
    } else {
      nextCompleted.add(id);
      nextOrdered.delete(id);
    }
    onUpdateMissions(Array.from(nextCompleted), Array.from(nextOrdered));
  }

  return (
    <div className="rounded-xl border border-slate-200 bg-white/95 p-4 dark:border-[#232938] dark:bg-[#11151e]/95">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="font-display text-base font-bold text-slate-900 dark:text-white">
            Missions — {player.name}
          </h2>
          <p className="font-mono text-xs tabular-nums text-slate-500 dark:text-slate-400">
            {completedCount}/{totalVisible} completed · {orderedSet.size} in progress ·{' '}
            {Math.max(0, totalVisible - completedCount)} remaining
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={totalVisible === 0 || completedCount === totalVisible}
            onClick={handleUnlockAll}
            className="inline-flex h-8 items-center gap-1.5 rounded-md bg-emerald-600 px-3 text-xs font-semibold text-white transition-colors hover:bg-emerald-500 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Unlock className="h-3.5 w-3.5" />
            <span>Unlock All</span>
          </button>
          <button
            type="button"
            disabled={totalVisible === 0 || (completedCount === 0 && orderedSet.size === 0)}
            onClick={handleLockAll}
            className="inline-flex h-8 items-center gap-1.5 rounded-md border border-rose-500/45 bg-rose-500/10 px-3 text-xs font-semibold text-rose-600 transition-colors hover:bg-rose-500/20 disabled:cursor-not-allowed disabled:opacity-40 dark:text-rose-300"
          >
            <Lock className="h-3.5 w-3.5" />
            <span>Lock All</span>
          </button>

          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search missions…"
              className="h-8 w-52 rounded-md border border-slate-300 bg-slate-50 pl-8 pr-2 text-xs text-slate-900 focus:border-blue-500 focus:outline-none dark:border-[#2c3448] dark:bg-[#171c28] dark:text-white"
            />
          </div>

          <div className="flex rounded-md border border-slate-300 bg-slate-100 p-0.5 dark:border-[#2c3448] dark:bg-[#171c28]">
            {(['all', 'active', 'remaining', 'completed'] as const).map((f) => (
              <button
                key={f}
                type="button"
                onClick={() => setFilter(f)}
                className={`h-7 shrink-0 whitespace-nowrap rounded px-2 text-xs font-semibold capitalize ${
                  filter === f
                    ? 'bg-white text-slate-900 shadow-sm dark:bg-[#232b3e] dark:text-white'
                    : 'text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
                }`}
              >
                {f}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="max-h-[600px] divide-y divide-slate-200 overflow-y-auto rounded-lg border border-slate-200 dark:divide-[#202636] dark:border-[#222838]">
        {missionRows.map((m) => (
          <button
            key={m.id}
            type="button"
            onClick={() => toggleMission(m.id)}
            title={m.status === 'completed' ? 'Click to lock mission' : 'Click to mark completed'}
            className="flex w-full items-start justify-between gap-3 px-3.5 py-2.5 text-left text-xs transition-colors hover:bg-slate-50 dark:hover:bg-[#171c28]"
          >
            <div className="flex min-w-0 items-start gap-2.5">
              {m.status === 'completed' ? (
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-500" />
              ) : m.status === 'active' ? (
                <Circle className="mt-0.5 h-4 w-4 shrink-0 fill-blue-500/20 text-blue-500" />
              ) : (
                <Circle className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" />
              )}
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={`font-semibold ${
                      m.status === 'completed'
                        ? 'text-slate-500 line-through dark:text-slate-400'
                        : 'text-slate-900 dark:text-white'
                    }`}
                  >
                    {m.name}
                  </span>
                  <span className="font-mono text-[10px] uppercase text-slate-400">{m.type}</span>
                </div>
                {m.description && (
                  <p className="mt-0.5 line-clamp-2 text-[11px] text-slate-500 dark:text-slate-400">
                    {m.description}
                  </p>
                )}
              </div>
            </div>

            <div className="shrink-0 text-right font-mono text-[11px] tabular-nums">
              <div
                className={
                  m.status === 'completed'
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : m.status === 'active'
                      ? 'text-blue-600 dark:text-blue-400'
                      : 'text-slate-400'
                }
              >
                {m.status === 'completed' ? 'Done' : m.status === 'active' ? 'In Progress' : 'Open'}
              </div>
              {m.exp > 0 && (
                <div className="text-[10px] text-slate-400">{m.exp.toLocaleString()} XP</div>
              )}
            </div>
          </button>
        ))}
        {missionRows.length === 0 && (
          <div className="py-10 text-center text-xs text-slate-500 dark:text-slate-400">
            No missions match this filter.
          </div>
        )}
      </div>
    </div>
  );
}
