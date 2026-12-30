/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Backpack,
  Box,
  Lock,
  Plus,
  Sparkles,
} from 'lucide-react';
import { ENTITY_LIST, getEntityMeta } from '../../assets/entities';
import { getPalXpForLevel } from '../../data/palworldData';
import type { InventorySlot, PalInstance, PlayerProfile, WorldSaveState } from '../../types/palstudio';
import { generateFreshGuid } from '../../utils/saveDiff';

interface SlotInjectorPanelProps {
  world: WorldSaveState | null;
  activePlayer?: PlayerProfile;
  readOnlyMode?: boolean;
  onWorldReplaced: (nextWorld: WorldSaveState) => void;
  onNotify: (msg: string) => void;
}

const LOADOUT_PRESETS: Array<{
  id: string;
  label: string;
  description: string;
  items: Array<{ itemId: string; quantity: number }>;
}> = [
  {
    id: 'builder',
    label: 'Base Builder Kit',
    description: 'High-volume Wood, Stone, Ingot, Refined Ingot, and Paldium Fragments.',
    items: [
      { itemId: 'Wood', quantity: 9999 },
      { itemId: 'Stone', quantity: 9999 },
      { itemId: 'CopperIngot', quantity: 2000 },
      { itemId: 'IronIngot', quantity: 2000 },
      { itemId: 'PalItem_PaldiumFragment', quantity: 1000 },
    ],
  },
  {
    id: 'capture',
    label: 'Capture & Travel Pack',
    description: 'Ultimate Spheres, Mega Glider supply, and Cakes for breeding farms.',
    items: [
      { itemId: 'PalSphere_Ultimate', quantity: 200 },
      { itemId: 'PalSphere_Legend', quantity: 200 },
      { itemId: 'Cake', quantity: 500 },
    ],
  },
  {
    id: 'souls',
    label: 'Pal Enhancement Kit',
    description: 'Small, Medium, and Large Pal Souls plus Technical Manuals.',
    items: [
      { itemId: 'PalCrystal_Ex', quantity: 500 },
      { itemId: 'PalUpgradeStone', quantity: 500 },
      { itemId: 'PalUpgradeStone2', quantity: 500 },
      { itemId: 'PalUpgradeStone3', quantity: 500 },
    ],
  },
];

export function SlotInjectorPanel({
  world,
  activePlayer,
  readOnlyMode = false,
  onWorldReplaced,
  onNotify,
}: SlotInjectorPanelProps) {
  const [speciesId, setSpeciesId] = useState('Anubis');
  const [nickname, setNickname] = useState('');
  const [level, setLevel] = useState(50);
  const [rank, setRank] = useState(0);
  const [ivVal, setIvVal] = useState(100);
  const [targetContainer, setTargetContainer] = useState<'palbox' | 'party' | 'dimension'>('palbox');
  const [gender, setGender] = useState<'Male' | 'Female'>('Male');

  const [capacityDraft, setCapacityDraft] = useState<number>(world?.palboxCapacity ?? 480);
  const [confirmShrink, setConfirmShrink] = useState(false);

  const palboxPals = useMemo(
    () => (world?.pals ?? []).filter((p) => p.container === 'palbox' && !p.archived),
    [world?.pals],
  );
  const highestOccupiedSlot = useMemo(
    () => palboxPals.reduce((max, p) => Math.max(max, p.slotIndex), -1),
    [palboxPals],
  );
  const pCountAboveDraft = useMemo(
    () => palboxPals.filter((p) => p.slotIndex >= capacityDraft).length,
    [palboxPals, capacityDraft],
  );
  const shrinkWarning = Boolean(world) && capacityDraft < highestOccupiedSlot + 1;

  const findNextEmptySlot = (container: 'palbox' | 'party' | 'dimension'): number => {
    const used = new Set(
      (world?.pals ?? []).filter((p) => p.container === container && !p.archived).map((p) => p.slotIndex),
    );
    let idx = 0;
    while (used.has(idx)) idx += 1;
    return idx;
  };

  const handleInjectPal = () => {
    if (!world || readOnlyMode) return;
    const slotIndex = findNextEmptySlot(targetContainer);
    if (targetContainer === 'palbox' && slotIndex >= world.palboxCapacity) {
      onNotify(`Palbox is full (${world.palboxCapacity} slots). Expand capacity first.`);
      return;
    }
    const meta = getEntityMeta(speciesId);
    const estHp = Math.round((500 + (meta.scaling?.hp ?? 100) * level * 0.5) * (1 + (ivVal / 100) * 0.3));
    const newPal: PalInstance = {
      uid: generateFreshGuid(),
      entityId: speciesId,
      nickname: nickname.trim(),
      level,
      xp: getPalXpForLevel(level),
      rank,
      gender,
      isAlpha: false,
      isLucky: false,
      hp: estHp,
      maxHp: estHp,
      hunger: 100,
      san: 100,
      friendship: 50,
      slotIndex,
      container: targetContainer,
      ownerPlayerId: activePlayer?.id ?? world.players[0]?.id ?? 'player-1',
      ivs: { hp: ivVal, attack: ivVal, defense: ivVal },
      souls: { hp: 0, attack: 0, defense: 0, workSpeed: 0 },
      activeSkills: [],
      learnedSkills: [],
      passives: [],
      workOverrides: {},
      upsCollectionIds: [],
      lockFlag: 'unlocked',
    };
    onWorldReplaced({ ...world, pals: [...world.pals, newPal] });
    onNotify(`Injected ${nickname.trim() || meta.name} into ${targetContainer} slot #${slotIndex + 1} (undoable).`);
  };

  const handleApplyCapacity = () => {
    if (!world || readOnlyMode) return;
    if (shrinkWarning && !confirmShrink) {
      setConfirmShrink(true);
      return;
    }
    const nextCap = Math.max(30, Math.min(9600, Math.round(capacityDraft)));
    onWorldReplaced({ ...world, palboxCapacity: nextCap });
    setConfirmShrink(false);
    onNotify(`Updated Palbox capacity to ${nextCap} slots (undoable).`);
  };

  const handleApplyLoadoutPreset = (presetId: string) => {
    if (!world || !activePlayer || readOnlyMode) return;
    const preset = LOADOUT_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    const nextInv: InventorySlot[] = [...activePlayer.inventory];
    for (const item of preset.items) {
      const existing = nextInv.find((s) => s.itemId === item.itemId);
      if (existing) {
        existing.quantity = Math.max(existing.quantity, item.quantity);
      } else {
        const used = new Set(nextInv.map((s) => s.slotIndex));
        let slotIdx = 0;
        while (used.has(slotIdx)) slotIdx += 1;
        nextInv.push({ slotIndex: slotIdx, itemId: item.itemId, quantity: item.quantity });
      }
    }
    onWorldReplaced({
      ...world,
      players: world.players.map((pl) =>
        pl.id === activePlayer.id ? { ...pl, inventory: nextInv } : pl,
      ),
    });
    onNotify(`Applied "${preset.label}" into ${activePlayer.name}'s backpack (undoable).`);
  };

  if (!world) {
    return (
      <div className="rounded-xl border border-dashed border-slate-300 bg-white/95 p-10 text-center text-xs text-slate-500 dark:border-[#2d3548] dark:bg-[#11151e]/95 dark:text-slate-400">
        Open a save file to inject Pals into empty slots, apply backpack loadouts, or adjust Palbox capacity.
      </div>
    );
  }

  return (
    <div className="space-y-5 rounded-xl border border-slate-200 bg-white/95 p-6 dark:border-[#232938] dark:bg-[#11151e]/95">
      <div>
        <h2 className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-white">
          <Box className="h-4 w-4 text-emerald-500" />
          Palbox Slot Injector &amp; Backpack Loadout Presets
        </h2>
        <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
          All edits stage cleanly into workspace history (<code className="font-mono">Ctrl+Z</code> undoable) without touching disk until you save.
        </p>
      </div>

      {readOnlyMode && (
        <div className="flex items-center gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-200">
          <Lock className="h-3.5 w-3.5 shrink-0" />
          Read-Only Mode is active — injection, loadout, and capacity edits are disabled.
        </div>
      )}

      {/* 1. Pal Slot Injector */}
      <div className="space-y-3 rounded-lg border border-slate-200 bg-slate-50 p-4 dark:border-[#2a3347] dark:bg-[#0d111a]">
        <div className="text-xs font-bold text-slate-900 dark:text-white">1. Inject Pal Into Next Empty Slot</div>
        <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
          <label className="space-y-1 text-[11px] sm:col-span-2">
            <span className="font-medium text-slate-500">Species</span>
            <select
              value={speciesId}
              onChange={(e) => setSpeciesId(e.target.value)}
              className="h-8 w-full rounded border border-slate-300 bg-white px-2 text-xs dark:border-[#2d3548] dark:bg-[#131722]"
            >
              {ENTITY_LIST.slice(0, 400).map((ent) => (
                <option key={ent.id} value={ent.id}>
                  {ent.name} ({ent.id})
                </option>
              ))}
            </select>
          </label>
          <label className="space-y-1 text-[11px]">
            <span className="font-medium text-slate-500">Nickname</span>
            <input
              type="text"
              value={nickname}
              onChange={(e) => setNickname(e.target.value)}
              placeholder="Optional"
              className="h-8 w-full rounded border border-slate-300 bg-white px-2 text-xs dark:border-[#2d3548] dark:bg-[#131722]"
            />
          </label>
          <label className="space-y-1 text-[11px]">
            <span className="font-medium text-slate-500">Level (1–80)</span>
            <input
              type="number"
              min={1}
              max={80}
              value={level}
              onChange={(e) => setLevel(Math.max(1, Math.min(80, Number(e.target.value) || 1)))}
              className="h-8 w-full rounded border border-slate-300 bg-white px-2 text-xs dark:border-[#2d3548] dark:bg-[#131722]"
            />
          </label>
          <label className="space-y-1 text-[11px]">
            <span className="font-medium text-slate-500">Stars / IVs</span>
            <div className="flex gap-1">
              <select
                value={rank}
                onChange={(e) => setRank(Number(e.target.value))}
                className="h-8 flex-1 rounded border border-slate-300 bg-white px-1 text-xs dark:border-[#2d3548] dark:bg-[#131722]"
              >
                {[0, 1, 2, 3, 4].map((r) => (
                  <option key={r} value={r}>★{r}</option>
                ))}
              </select>
              <input
                type="number"
                min={0}
                max={100}
                value={ivVal}
                onChange={(e) => setIvVal(Math.max(0, Math.min(100, Number(e.target.value) || 0)))}
                className="h-8 w-14 rounded border border-slate-300 bg-white px-1 text-center text-xs dark:border-[#2d3548] dark:bg-[#131722]"
              />
            </div>
          </label>
          <label className="space-y-1 text-[11px]">
            <span className="font-medium text-slate-500">Container / Sex</span>
            <div className="flex gap-1">
              <select
                value={targetContainer}
                onChange={(e) => setTargetContainer(e.target.value as 'palbox' | 'party' | 'dimension')}
                className="h-8 flex-1 rounded border border-slate-300 bg-white px-1 text-xs dark:border-[#2d3548] dark:bg-[#131722]"
              >
                <option value="palbox">Box</option>
                <option value="party">Party</option>
                <option value="dimension">Dim</option>
              </select>
              <select
                value={gender}
                onChange={(e) => setGender(e.target.value as 'Male' | 'Female')}
                className="h-8 w-12 rounded border border-slate-300 bg-white px-1 text-xs dark:border-[#2d3548] dark:bg-[#131722]"
              >
                <option value="Male">♂</option>
                <option value="Female">♀</option>
              </select>
            </div>
          </label>
        </div>
        <button
          type="button"
          disabled={readOnlyMode}
          onClick={handleInjectPal}
          className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-40"
        >
          <Plus className="h-3.5 w-3.5" />
          Inject Into Empty Slot (#{findNextEmptySlot(targetContainer) + 1})
        </button>
      </div>

      {/* 2. Palbox Capacity with explicit shrink warning */}
      <div className="space-y-3 rounded-lg border border-slate-200 bg-slate-50 p-4 dark:border-[#2a3347] dark:bg-[#0d111a]">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="text-xs font-bold text-slate-900 dark:text-white">2. Palbox Slot Capacity</div>
            <div className="font-mono text-[11px] text-slate-500">
              Current: {world.palboxCapacity} slots · Occupied: {palboxPals.length} · Highest slot: #{highestOccupiedSlot + 1}
            </div>
          </div>
          <div className="flex items-center gap-2">
            <input
              type="number"
              min={30}
              max={9600}
              step={30}
              value={capacityDraft}
              onChange={(e) => {
                setCapacityDraft(Number(e.target.value) || 30);
                setConfirmShrink(false);
              }}
              className="h-8 w-24 rounded border border-slate-300 bg-white px-2 text-xs font-mono dark:border-[#2d3548] dark:bg-[#131722]"
            />
            <button
              type="button"
              disabled={readOnlyMode || capacityDraft === world.palboxCapacity}
              onClick={handleApplyCapacity}
              className={`h-8 rounded-lg px-3 text-xs font-semibold text-white disabled:opacity-40 ${
                shrinkWarning ? 'bg-rose-600 hover:bg-rose-500' : 'bg-blue-600 hover:bg-blue-500'
              }`}
            >
              {confirmShrink ? 'Confirm Shrink' : 'Set Capacity'}
            </button>
          </div>
        </div>

        {shrinkWarning && (
          <div className="flex items-start gap-2 rounded-lg border border-rose-500/45 bg-rose-500/10 px-3 py-2 text-xs text-rose-800 dark:text-rose-200">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-500" />
            <div>
              <strong>Potential Pal-loss warning:</strong> Shrinking Palbox capacity to{' '}
              <code className="font-mono">{capacityDraft}</code> slots falls below your highest occupied slot (#{highestOccupiedSlot + 1}).{' '}
              {pCountAboveDraft} Pal{pCountAboveDraft === 1 ? '' : 's'} sit past slot #{capacityDraft} and could become inaccessible or lost in-game.
            </div>
          </div>
        )}
      </div>

      {/* 3. Backpack Loadout Presets */}
      <div className="space-y-3 rounded-lg border border-slate-200 bg-slate-50 p-4 dark:border-[#2a3347] dark:bg-[#0d111a]">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-1.5 text-xs font-bold text-slate-900 dark:text-white">
            <Backpack className="h-3.5 w-3.5 text-blue-500" />
            3. Container / Backpack Loadout Presets
          </div>
          <span className="font-mono text-[11px] text-slate-500">
            Target: {activePlayer?.name ?? 'None'}
          </span>
        </div>
        <div className="grid gap-3 md:grid-cols-3">
          {LOADOUT_PRESETS.map((preset) => (
            <div
              key={preset.id}
              className="flex flex-col justify-between rounded-lg border border-slate-200 bg-white p-3 dark:border-[#232938] dark:bg-[#11151e]"
            >
              <div>
                <div className="text-xs font-bold text-slate-900 dark:text-white">{preset.label}</div>
                <p className="mt-1 text-[11px] text-slate-500">{preset.description}</p>
              </div>
              <button
                type="button"
                disabled={readOnlyMode || !activePlayer}
                onClick={() => handleApplyLoadoutPreset(preset.id)}
                className="mt-3 inline-flex h-7 items-center justify-center gap-1 rounded bg-blue-600 px-2.5 text-[11px] font-semibold text-white hover:bg-blue-500 disabled:opacity-40"
              >
                <Sparkles className="h-3 w-3" />
                Stage Loadout
              </button>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
