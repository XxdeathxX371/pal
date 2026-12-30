/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Circle,
  Lock,
  Play,
  RotateCcw,
  ScrollText,
  Search,
} from 'lucide-react';
import type { PlayerProfile, WorldSaveState } from '../../types/palstudio';

interface MissionMeta {
  quest_type?: string;
  disabled?: boolean;
  rewards?: { exp?: number };
}

interface MissionL10n {
  localized_name?: string;
  description?: string;
}

interface MissionManagerPanelProps {
  world: WorldSaveState | null;
  activePlayer?: PlayerProfile;
  readOnlyMode?: boolean;
  onWorldReplaced: (nextWorld: WorldSaveState) => void;
  onNotify: (msg: string) => void;
}

function cleanDescription(raw?: string): string {
  if (!raw) return '';
  return raw.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
}

export function MissionManagerPanel({
  world,
  activePlayer,
  readOnlyMode = false,
  onWorldReplaced,
  onNotify,
}: MissionManagerPanelProps) {
  const [missions, setMissions] = useState<Record<string, MissionMeta>>({});
  const [missionL10n, setMissionL10n] = useState<Record<string, MissionL10n>>({});
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'remaining' | 'completed'>('all');
  const [typeFilter, setTypeFilter] = useState<'all' | 'Main' | 'Sub'>('all');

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
    () => new Set(activePlayer?.completedMissionIds ?? []),
    [activePlayer?.completedMissionIds],
  );
  const orderedSet = useMemo(
    () => new Set(activePlayer?.orderedMissionIds ?? []),
    [activePlayer?.orderedMissionIds],
  );

  const rows = useMemo(() => {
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
        const type: 'Main' | 'Sub' = meta.quest_type === 'EPalQuestType::Main' ? 'Main' : 'Sub';
        return {
          id,
          name: l10n?.localized_name || id,
          description: cleanDescription(l10n?.description),
          type,
          status,
          exp: meta.rewards?.exp ?? 0,
        };
      })
      .filter((r) => {
        if (statusFilter !== 'all' && r.status !== statusFilter) return false;
        if (typeFilter !== 'all' && r.type !== typeFilter) return false;
        if (!q) return true;
        return `${r.name} ${r.id} ${r.description}`.toLowerCase().includes(q);
      })
      .sort((a, b) => {
        const order = { active: 0, remaining: 1, completed: 2 };
        return order[a.status] - order[b.status] || a.type.localeCompare(b.type) || a.name.localeCompare(b.name);
      });
  }, [visibleMissionIds, missions, missionL10n, completedSet, orderedSet, search, statusFilter, typeFilter]);

  const commitMissionLists = (completedIds: string[], orderedIds: string[], msg: string) => {
    if (!world || !activePlayer || readOnlyMode) return;
    onWorldReplaced({
      ...world,
      players: world.players.map((p) =>
        p.id === activePlayer.id
          ? { ...p, completedMissionIds: completedIds, orderedMissionIds: orderedIds }
          : p,
      ),
    });
    onNotify(msg);
  };

  const setMissionAction = (id: string, name: string, action: 'complete' | 'restart' | 'reset') => {
    if (!activePlayer || readOnlyMode) return;
    const nextCompleted = new Set(activePlayer.completedMissionIds ?? []);
    const nextOrdered = new Set(activePlayer.orderedMissionIds ?? []);
    if (action === 'complete') {
      nextCompleted.add(id);
      nextOrdered.delete(id);
    } else if (action === 'restart') {
      nextCompleted.delete(id);
      nextOrdered.add(id);
    } else {
      nextCompleted.delete(id);
      nextOrdered.delete(id);
    }
    const label = action === 'complete' ? 'Completed' : action === 'restart' ? 'Restarted' : 'Reset';
    commitMissionLists(Array.from(nextCompleted), Array.from(nextOrdered), `${label} "${name}" for ${activePlayer.name}.`);
  };

  if (!world || !activePlayer) {
    return (
      <div className="rounded-xl border border-dashed border-slate-300 bg-white/95 p-10 text-center text-xs text-slate-500 dark:border-[#2d3548] dark:bg-[#11151e]/95 dark:text-slate-400">
        Open a save file with at least one player to manage quest and mission flags.
      </div>
    );
  }

  return (
    <div className="space-y-4 rounded-xl border border-slate-200 bg-white/95 p-6 dark:border-[#232938] dark:bg-[#11151e]/95">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-white">
            <ScrollText className="h-4 w-4 text-amber-500" />
            Mission &amp; Quest Progress Manager — {activePlayer.name}
          </h2>
          <p className="mt-1 font-mono text-[11px] text-slate-500">
            {completedSet.size} completed · {orderedSet.size} active · {visibleMissionIds.length} total quests
          </p>
        </div>
        {readOnlyMode && (
          <span className="inline-flex items-center gap-1 rounded border border-amber-500/40 bg-amber-500/10 px-2 py-1 text-[11px] font-semibold text-amber-700 dark:text-amber-300">
            <Lock className="h-3 w-3" /> Read-Only
          </span>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-[220px] flex-1">
          <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search quest name, ID, or objective…"
            className="h-8 w-full rounded-md border border-slate-300 bg-slate-50 pl-8 pr-2 text-xs dark:border-[#2d3548] dark:bg-[#0d111a]"
          />
        </div>
        <select
          value={typeFilter}
          onChange={(e) => setTypeFilter(e.target.value as 'all' | 'Main' | 'Sub')}
          className="h-8 rounded-md border border-slate-300 bg-slate-50 px-2 text-xs dark:border-[#2d3548] dark:bg-[#0d111a]"
        >
          <option value="all">All Types</option>
          <option value="Main">Main Quests</option>
          <option value="Sub">Sub Quests</option>
        </select>
        <div className="flex rounded-md border border-slate-300 bg-slate-100 p-0.5 dark:border-[#2d3548] dark:bg-[#0d111a]">
          {(['all', 'active', 'remaining', 'completed'] as const).map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => setStatusFilter(st)}
              className={`h-7 rounded px-2 text-xs font-semibold capitalize ${
                statusFilter === st
                  ? 'bg-white text-slate-900 shadow-sm dark:bg-[#232b3e] dark:text-white'
                  : 'text-slate-500 hover:text-slate-900 dark:text-slate-400'
              }`}
            >
              {st}
            </button>
          ))}
        </div>
      </div>

      <div className="max-h-[460px] divide-y divide-slate-200 overflow-y-auto rounded-lg border border-slate-200 dark:divide-[#202636] dark:border-[#232938]">
        {rows.map((r) => (
          <div
            key={r.id}
            className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 text-xs hover:bg-slate-50 dark:hover:bg-[#171c28]"
          >
            <div className="flex min-w-0 flex-1 items-start gap-2.5">
              {r.status === 'completed' ? (
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-500" />
              ) : r.status === 'active' ? (
                <Circle className="mt-0.5 h-4 w-4 shrink-0 fill-blue-500/20 text-blue-500" />
              ) : (
                <Circle className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" />
              )}
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold text-slate-900 dark:text-white">{r.name}</span>
                  <span className="font-mono text-[10px] uppercase text-slate-400">{r.type}</span>
                  <span className="font-mono text-[10px] text-slate-400">{r.id}</span>
                </div>
                {r.description && (
                  <p className="mt-0.5 line-clamp-1 text-[11px] text-slate-500">{r.description}</p>
                )}
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                disabled={readOnlyMode || r.status === 'completed'}
                onClick={() => setMissionAction(r.id, r.name, 'complete')}
                className="inline-flex h-7 items-center gap-1 rounded border border-emerald-500/40 bg-emerald-500/10 px-2 text-[11px] font-semibold text-emerald-700 hover:bg-emerald-500/20 disabled:opacity-35 dark:text-emerald-300"
              >
                <CheckCircle2 className="h-3 w-3" />
                Complete
              </button>
              <button
                type="button"
                disabled={readOnlyMode || r.status === 'active'}
                onClick={() => setMissionAction(r.id, r.name, 'restart')}
                className="inline-flex h-7 items-center gap-1 rounded border border-blue-500/40 bg-blue-500/10 px-2 text-[11px] font-semibold text-blue-700 hover:bg-blue-500/20 disabled:opacity-35 dark:text-blue-300"
              >
                <Play className="h-3 w-3" />
                Restart
              </button>
              <button
                type="button"
                disabled={readOnlyMode || r.status === 'remaining'}
                onClick={() => setMissionAction(r.id, r.name, 'reset')}
                className="inline-flex h-7 items-center gap-1 rounded border border-slate-300 px-2 text-[11px] font-semibold text-slate-600 hover:bg-slate-100 disabled:opacity-35 dark:border-[#2f384f] dark:text-slate-300"
              >
                <RotateCcw className="h-3 w-3" />
                Reset
              </button>
            </div>
          </div>
        ))}
        {rows.length === 0 && (
          <div className="py-10 text-center text-xs text-slate-500">No quests match the current filters.</div>
        )}
      </div>
    </div>
  );
}
