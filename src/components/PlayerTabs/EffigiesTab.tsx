import { useRef } from 'react';
import { AlertTriangle, Check, RotateCcw, Sparkles, Upload } from 'lucide-react';
import { EFFIGY_DEFS } from '../../data/palworldData';
import type { PlayerProfile } from '../../types/palstudio';

interface EffigiesTabProps {
  player: PlayerProfile;
  predatesEffigyTypes: boolean;
  onUpdatePlayer: (next: PlayerProfile) => void;
  onNotify: (msg: string) => void;
  onAttachPlayerFiles?: (files: File[]) => void;
}

export function EffigiesTab({
  player,
  predatesEffigyTypes,
  onUpdatePlayer,
  onNotify,
  onAttachPlayerFiles,
}: EffigiesTabProps) {
  const attachRef = useRef<HTMLInputElement>(null);
  const mode =
    player.effigyMode ??
    (player.playerDataSource === 'level_sav_only'
      ? 'unavailable'
      : Object.keys(player.effigies || {}).length > 0
        ? 'per_type'
        : 'legacy_count_only');

  if (mode === 'unavailable') {
    return (
      <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-6 text-center">
        <AlertTriangle className="mx-auto h-6 w-6 text-amber-600 dark:text-amber-400" />
        <h3 className="mt-2 font-display text-base font-semibold text-amber-900 dark:text-amber-200">
          Player Save File Required for Effigy Counts
        </h3>
        <p className="mx-auto mt-1.5 max-w-lg text-xs text-amber-800 dark:text-amber-300">
          Only <span className="font-mono">Level.sav</span> was loaded for <span className="font-semibold">{player.name}</span>. Palworld stores <span className="font-mono">RelicPossessNum</span> and effigy records inside <span className="font-mono">Players/&lt;UID&gt;.sav</span>.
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

  if (mode === 'legacy_count_only') {
    const relicCount = player.relicPossessNum ?? 0;
    return (
      <div className="space-y-4">
        <div className="flex items-start gap-2.5 rounded-lg border border-amber-500/35 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-800 dark:text-amber-300">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>
            This player save (<span className="font-mono">{player.playerSavFile || 'Players/*.sav'}</span>) only stores a single Lifmunk / Relic counter (<span className="font-mono">{player.rawPlayerFields?.relicLocation || 'RelicPossessNum'}</span>). Per-type effigy sliders are hidden so real save data is never overwritten with fabricated buckets.
          </span>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white/95 p-5 dark:border-[#232938] dark:bg-[#11151e]/95">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <div className="text-xs font-semibold text-slate-900 dark:text-white">
                Lifmunk Effigies Held / RelicPossessNum
              </div>
              <div className="mt-0.5 font-mono text-[11px] text-slate-500 dark:text-slate-400">
                Source: {player.rawPlayerFields?.relicLocation || 'SaveData.RelicPossessNum'}
              </div>
            </div>
            <input
              type="number"
              min={0}
              max={9999}
              value={relicCount}
              onChange={(e) =>
                onUpdatePlayer({
                  ...player,
                  relicPossessNum: Math.max(0, Number(e.target.value) || 0),
                })
              }
              className="h-10 w-28 rounded-md border border-slate-300 bg-white px-3 text-right font-mono text-xl font-bold tabular-nums text-slate-900 focus:border-blue-500 focus:outline-none dark:border-[#2c3448] dark:bg-[#171c28] dark:text-white"
            />
          </div>
        </div>
      </div>
    );
  }

  function setEffigy(id: string, max: number, value: number) {
    onUpdatePlayer({
      ...player,
      effigies: { ...player.effigies, [id]: Math.max(0, Math.min(max, value)) },
    });
  }

  function maxAll() {
    const next: Record<string, number> = {};
    for (const def of EFFIGY_DEFS) next[def.id] = def.max;
    onUpdatePlayer({ ...player, effigies: next });
    onNotify('All 13 effigy ranks maxed to their true game caps.');
  }

  function resetAll() {
    const next: Record<string, number> = {};
    for (const def of EFFIGY_DEFS) next[def.id] = 0;
    onUpdatePlayer({ ...player, effigies: next });
    onNotify('Reset all 13 effigy ranks to 0.');
  }

  const maxedCount = EFFIGY_DEFS.filter((def) => (player.effigies[def.id] ?? 0) >= def.max).length;

  return (
    <div className="space-y-4">
      {predatesEffigyTypes && (
        <div className="flex items-center gap-2.5 rounded-lg border border-amber-500/35 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-800 dark:text-amber-300">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <span>Per-type effigy records were not detected on all players in this save.</span>
        </div>
      )}

      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {EFFIGY_DEFS.map((eff) => {
          const val = player.effigies[eff.id] ?? 0;
          return (
            <div
              key={eff.id}
              className="rounded-xl border border-slate-200 bg-white/95 p-4 dark:border-[#232938] dark:bg-[#11151e]/95"
            >
              <div className="flex items-baseline justify-between gap-2">
                <div>
                  <span className="font-mono text-[11px] tabular-nums text-blue-600 dark:text-blue-400">
                    {eff.index}
                  </span>{' '}
                  <span className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                    {eff.name}
                  </span>
                </div>
                <span className="font-mono text-xs tabular-nums text-slate-500 dark:text-slate-400">
                  Rank {val} / {eff.max}
                </span>
              </div>

              <div className="mt-3 flex items-center gap-3">
                <input
                  type="range"
                  min={0}
                  max={eff.max}
                  value={val}
                  onChange={(e) => setEffigy(eff.id, eff.max, Number(e.target.value))}
                  className="studio-slider flex-1 bg-slate-200 dark:bg-[#1f2536]"
                />
                <span className="w-12 text-right font-mono text-xs tabular-nums text-slate-700 dark:text-slate-300">
                  {val}/{eff.max}
                </span>
              </div>
            </div>
          );
        })}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white/95 px-4 py-3 dark:border-[#232938] dark:bg-[#11151e]/95">
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={() => onNotify(`Applied effigy upgrades for ${player.name}.`)}
            className="inline-flex h-9 items-center gap-1.5 rounded-md bg-blue-600 px-4 text-xs font-semibold uppercase tracking-wide text-white hover:bg-blue-500 dark:bg-blue-500 dark:hover:bg-blue-400"
          >
            <Check className="h-3.5 w-3.5" />
            <span>Apply Effigies</span>
          </button>
          <span className="font-mono text-xs tabular-nums text-slate-500 dark:text-slate-400">
            <strong className="text-slate-900 dark:text-white">{maxedCount}</strong> / {EFFIGY_DEFS.length} maxed
          </span>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={resetAll}
            className="inline-flex h-9 items-center gap-1.5 rounded-md border border-rose-500/40 bg-rose-500/10 px-3 text-xs font-semibold uppercase tracking-wide text-rose-600 hover:bg-rose-500/20 dark:text-rose-300"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span>Reset (0)</span>
          </button>
          <button
            type="button"
            onClick={maxAll}
            className="inline-flex h-9 items-center gap-1.5 rounded-md border border-slate-300 bg-slate-50 px-4 text-xs font-semibold uppercase tracking-wide text-slate-800 hover:bg-slate-100 dark:border-[#2c3448] dark:bg-[#171c28] dark:text-slate-200 dark:hover:bg-[#1f2636]"
          >
            <Sparkles className="h-3.5 w-3.5" />
            <span>Max All</span>
          </button>
        </div>
      </div>
    </div>
  );
}
