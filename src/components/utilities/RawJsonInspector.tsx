/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Code2,
  Copy,
  Lock,
  RotateCcw,
  Save,
  Unlock,
} from 'lucide-react';
import type { PlayerProfile, WorldSaveState } from '../../types/palstudio';

interface RawJsonInspectorProps {
  world: WorldSaveState | null;
  activePlayer?: PlayerProfile;
  readOnlyMode?: boolean;
  onWorldReplaced: (nextWorld: WorldSaveState) => void;
  onNotify: (msg: string) => void;
}

type SliceKey = 'player' | 'guilds' | 'pals' | 'world';

function parseLineCol(text: string, errMsg: string): string | null {
  const posMatch = errMsg.match(/position\s+(\d+)/i);
  if (!posMatch) return null;
  const pos = Number(posMatch[1]);
  if (Number.isNaN(pos)) return null;
  const before = text.slice(0, pos);
  const lines = before.split('\n');
  return `Line ${lines.length}, Column ${lines[lines.length - 1].length + 1}`;
}

export function RawJsonInspector({
  world,
  activePlayer,
  readOnlyMode = false,
  onWorldReplaced,
  onNotify,
}: RawJsonInspectorProps) {
  const [slice, setSlice] = useState<SliceKey>('player');
  const [unlocked, setUnlocked] = useState(false);
  const [draftText, setDraftText] = useState('');
  const [copied, setCopied] = useState(false);

  const sourceObject = useMemo(() => {
    if (!world) return null;
    switch (slice) {
      case 'player':
        return activePlayer ?? world.players[0] ?? null;
      case 'guilds':
        return world.guilds;
      case 'pals':
        return world.pals.slice(0, 50);
      case 'world':
        return world;
    }
  }, [world, activePlayer, slice]);

  useEffect(() => {
    if (!sourceObject) {
      setDraftText('');
      return;
    }
    setDraftText(JSON.stringify(sourceObject, null, 2));
  }, [sourceObject]);

  const validation = useMemo(() => {
    if (!draftText.trim()) return { valid: false as const, error: 'JSON cannot be empty.', loc: null };
    try {
      const parsed = JSON.parse(draftText) as unknown;
      return { valid: true as const, parsed };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Invalid JSON syntax';
      return { valid: false as const, error: msg, loc: parseLineCol(draftText, msg) };
    }
  }, [draftText]);

  const effectiveLocked = readOnlyMode || !unlocked;

  const handleApply = () => {
    if (!world || effectiveLocked || !validation.valid) return;
    try {
      const val = validation.parsed;
      if (slice === 'player') {
        const pObj = val as PlayerProfile;
        if (!pObj || typeof pObj !== 'object' || !pObj.id) {
          onNotify('Invalid player JSON: missing id.');
          return;
        }
        onWorldReplaced({
          ...world,
          players: world.players.map((p) => (p.id === pObj.id ? pObj : p)),
        });
      } else if (slice === 'guilds') {
        if (!Array.isArray(val)) {
          onNotify('Invalid guilds JSON: expected an array.');
          return;
        }
        onWorldReplaced({ ...world, guilds: val });
      } else if (slice === 'pals') {
        if (!Array.isArray(val)) {
          onNotify('Invalid pals JSON: expected an array.');
          return;
        }
        const replacedMap = new Map(
          (val as Array<{ uid?: string }>).filter((p) => p?.uid).map((p) => [p.uid!, p]),
        );
        const merged = world.pals.map((p) => (replacedMap.get(p.uid) as typeof p | undefined) ?? p);
        onWorldReplaced({ ...world, pals: merged });
      } else {
        const wObj = val as WorldSaveState;
        if (!wObj || !Array.isArray(wObj.players) || !Array.isArray(wObj.pals)) {
          onNotify('Invalid world JSON: missing players or pals array.');
          return;
        }
        onWorldReplaced(wObj);
      }
      onNotify(`Staged raw JSON edit (${slice}) into workspace history (undoable).`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed applying JSON.');
    }
  };

  if (!world) {
    return (
      <div className="rounded-xl border border-dashed border-slate-300 bg-white/95 p-10 text-center text-xs text-slate-500 dark:border-[#2d3548] dark:bg-[#11151e]/95 dark:text-slate-400">
        Open a save file to inspect or safely edit normalized raw JSON slices.
      </div>
    );
  }

  return (
    <div className="space-y-4 rounded-xl border border-slate-200 bg-white/95 p-6 dark:border-[#232938] dark:bg-[#11151e]/95">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-white">
            <Code2 className="h-4 w-4 text-purple-500" />
            Guarded Raw Save JSON Inspector
          </h2>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Syntax-validated inspector locked by default. Unmapped save properties are preserved inside the Python bridge and staged edits support <code className="font-mono">Ctrl+Z</code>.
          </p>
        </div>

        <button
          type="button"
          disabled={readOnlyMode}
          onClick={() => setUnlocked((v) => !v)}
          className={`inline-flex h-8 items-center gap-1.5 rounded-lg border px-3 text-xs font-semibold transition-colors disabled:opacity-40 ${
            !effectiveLocked
              ? 'border-amber-500 bg-amber-500/15 text-amber-700 dark:text-amber-300'
              : 'border-slate-300 text-slate-600 hover:bg-slate-100 dark:border-[#2f384f] dark:text-slate-300'
          }`}
        >
          {effectiveLocked ? <Lock className="h-3.5 w-3.5" /> : <Unlock className="h-3.5 w-3.5" />}
          {readOnlyMode ? 'Global Read-Only' : effectiveLocked ? 'Unlock Editing' : 'Lock Inspector'}
        </button>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap rounded-md border border-slate-300 bg-slate-100 p-0.5 dark:border-[#2d3548] dark:bg-[#0d111a]">
          {(
            [
              ['player', 'Active Player'],
              ['guilds', 'Guilds & Bases'],
              ['pals', 'Pals (first 50)'],
              ['world', 'Full World'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setSlice(id)}
              className={`h-7 rounded px-2.5 text-xs font-semibold ${
                slice === id
                  ? 'bg-white text-slate-900 shadow-sm dark:bg-[#232b3e] dark:text-white'
                  : 'text-slate-500 hover:text-slate-900 dark:text-slate-400'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => {
              void navigator.clipboard?.writeText(draftText);
              setCopied(true);
              setTimeout(() => setCopied(false), 1500);
            }}
            className="inline-flex h-7 items-center gap-1 rounded border border-slate-300 px-2 text-[11px] font-medium hover:bg-slate-100 dark:border-[#2f384f]"
          >
            <Copy className="h-3 w-3" />
            {copied ? 'Copied' : 'Copy'}
          </button>
          <button
            type="button"
            onClick={() => setDraftText(JSON.stringify(sourceObject, null, 2))}
            className="inline-flex h-7 items-center gap-1 rounded border border-slate-300 px-2 text-[11px] font-medium hover:bg-slate-100 dark:border-[#2f384f]"
          >
            <RotateCcw className="h-3 w-3" />
            Revert
          </button>
        </div>
      </div>

      <textarea
        value={draftText}
        readOnly={effectiveLocked}
        spellCheck={false}
        onChange={(e) => setDraftText(e.target.value)}
        className={`h-[380px] w-full rounded-lg border p-3 font-mono text-[11px] leading-relaxed focus:outline-none ${
          !validation.valid
            ? 'border-rose-500/70 bg-rose-500/5 text-slate-900 dark:text-slate-100'
            : effectiveLocked
              ? 'border-slate-200 bg-slate-50 text-slate-700 dark:border-[#232938] dark:bg-[#0b0e16] dark:text-slate-300'
              : 'border-amber-500/60 bg-white text-slate-900 dark:bg-[#0b0e16] dark:text-white'
        }`}
      />

      <div className="flex flex-wrap items-center justify-between gap-2">
        {validation.valid ? (
          <div className="flex items-center gap-1.5 text-xs font-medium text-emerald-600 dark:text-emerald-400">
            <CheckCircle2 className="h-4 w-4" />
            Valid JSON syntax
          </div>
        ) : (
          <div className="flex items-center gap-1.5 text-xs font-medium text-rose-600 dark:text-rose-400">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span>
              {validation.loc ? `${validation.loc}: ` : ''}
              {validation.error}
            </span>
          </div>
        )}

        <button
          type="button"
          disabled={effectiveLocked || !validation.valid}
          onClick={handleApply}
          className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-purple-600 px-4 text-xs font-semibold text-white hover:bg-purple-500 disabled:cursor-not-allowed disabled:opacity-40"
        >
          <Save className="h-3.5 w-3.5" />
          Apply Staged JSON
        </button>
      </div>
    </div>
  );
}
