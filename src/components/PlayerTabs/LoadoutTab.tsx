import { useEffect, useMemo, useState } from 'react';
import {
  Award,
  Check,
  Copy,
  Edit3,
  Eraser,
  KeyRound,
  Minus,
  Package,
  Plus,
  RotateCcw,
  Search,
  Sparkles,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import { BADGE_ICONS, getItemMeta, ITEM_LIST } from '../../assets/entities';
import {
  EFFIGY_DEFS,
  getPlayerXpForLevel,
  MAX_LEVEL,
  PLAYER_STAT_PRESETS,
} from '../../data/palworldData';
import type { InventorySlot, PlayerProfile, PlayerStatPreset } from '../../types/palstudio';
import { resolveItemAsset } from '../../utils/assetResolver';
import { AssetStatusBadge } from '../CatalogIntegrityUI';
import { ItemSprite } from '../Sprites';

const PLAYER_PRESETS_KEY = 'palstudio_v15_player_presets';

function loadPlayerPresets(): PlayerStatPreset[] {
  try {
    const raw = window.localStorage.getItem(PLAYER_PRESETS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as PlayerStatPreset[];
      if (Array.isArray(parsed) && parsed.length > 0) return parsed;
    }
  } catch {
    // ignore
  }
  return PLAYER_STAT_PRESETS;
}

type SlotEditorTarget =
  | { kind: 'bag'; bucket: 'inventory' | 'keyItems'; index: number }
  | { kind: 'weapon' | 'accessory' | 'food'; index: number }
  | { kind: 'head' | 'body' | 'shield' | 'glider' | 'sphereModule' };

interface LoadoutTabProps {
  player: PlayerProfile;
  experimentalMode?: boolean;
  onUpdatePlayer: (next: PlayerProfile) => void;
  playerPresets?: PlayerStatPreset[];
  onChangePlayerPresets?: (next: PlayerStatPreset[]) => void;
  onNotify?: (msg: string) => void;
}

export function LoadoutTab({
  player,
  experimentalMode = false,
  onUpdatePlayer,
  playerPresets: controlledPresets,
  onChangePlayerPresets,
  onNotify,
}: LoadoutTabProps) {
  const [bagTab, setBagTab] = useState<'inventory' | 'keyItems'>('inventory');
  const [editingTarget, setEditingTarget] = useState<SlotEditorTarget | null>(null);
  const [pickItemId, setPickItemId] = useState<string>(ITEM_LIST[0]?.id ?? '');
  const [favoriteItems, setFavoriteItems] = useState<string[]>(() => {
    try {
      const raw = window.localStorage.getItem('palstudio.favoriteItems.v1');
      return raw ? (JSON.parse(raw) as string[]) : [];
    } catch {
      return [];
    }
  });
  function toggleFavoriteItem(itemId: string) {
    setFavoriteItems((prev) => {
      const next = prev.includes(itemId) ? prev.filter((id) => id !== itemId) : [...prev, itemId];
      try {
        window.localStorage.setItem('palstudio.favoriteItems.v1', JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  }
  const [pickQty, setPickQty] = useState<number>(1);
  const [itemSearchInput, setItemSearchInput] = useState<string>('');
  const [itemSearchQuery, setItemSearchQuery] = useState<string>('');
  const [itemCategory, setItemCategory] = useState<string>('All');
  const [itemPickerLimit, setItemPickerLimit] = useState<number>(200);
  const [localPresets, setLocalPresets] = useState<PlayerStatPreset[]>(() => loadPlayerPresets());
  const [preset, setPreset] = useState<string>('default');
  const [editingPlayerPreset, setEditingPlayerPreset] = useState<PlayerStatPreset | null>(null);
  const [creatingPresetName, setCreatingPresetName] = useState<string | null>(null);
  const [bountySearch, setBountySearch] = useState<string>('');
  const [bountyShowAll, setBountyShowAll] = useState<boolean>(false);

  const playerPresets = controlledPresets ?? localPresets;
  const setPlayerPresets = useMemo(
    () => (updater: PlayerStatPreset[] | ((prev: PlayerStatPreset[]) => PlayerStatPreset[])) => {
      const next = typeof updater === 'function' ? updater(playerPresets) : updater;
      if (onChangePlayerPresets) {
        onChangePlayerPresets(next);
      } else {
        setLocalPresets(next);
      }
    },
    [onChangePlayerPresets, playerPresets],
  );

  useEffect(() => {
    if (controlledPresets) return;
    try {
      window.localStorage.setItem(PLAYER_PRESETS_KEY, JSON.stringify(localPresets));
    } catch {
      // ignore
    }
  }, [controlledPresets, localPresets]);

  const itemCategories = useMemo(() => {
    const set = new Set(ITEM_LIST.map((i) => i.typeA).filter(Boolean));
    return ['All', ...Array.from(set).sort()];
  }, []);

  const essentialKeyItems = useMemo(
    () =>
      ITEM_LIST.filter(
        (i) =>
          i.typeA === 'Essential' &&
          i.typeB !== 'Blueprint' &&
          i.typeB !== 'Essential_BossReward' &&
          !i.id.startsWith('BossDefeatReward_') &&
          i.id !== 'Relic' &&
          !/^Relic_\d+$/.test(i.id),
      ),
    [],
  );

  const ownedBountySet = useMemo(
    () => new Set(player.bountyTokenIds ?? []),
    [player.bountyTokenIds],
  );

  const allToggleableBounties = useMemo(() => {
    const ids = new Set<string>([
      ...(player.toggleableBountyIds ?? []),
      ...(player.bountyTokenIds ?? []),
    ]);
    return Array.from(ids).sort((a, b) => {
      const na = getItemMeta(a)?.name ?? a;
      const nb = getItemMeta(b)?.name ?? b;
      return na.localeCompare(nb);
    });
  }, [player.toggleableBountyIds, player.bountyTokenIds]);

  const filteredBounties = useMemo(() => {
    const q = bountySearch.trim().toLowerCase();
    return allToggleableBounties.filter((id) => {
      if (!bountyShowAll && !ownedBountySet.has(id)) return false;
      if (!q) return true;
      const name = getItemMeta(id)?.name ?? id;
      return `${name} ${id}`.toLowerCase().includes(q);
    });
  }, [allToggleableBounties, bountySearch, bountyShowAll, ownedBountySet]);

  const activeEffigyTypes = useMemo(() => {
    if (player.effigyMode !== 'per_type') return [];
    return EFFIGY_DEFS.filter((def) => (player.effigies[def.id] ?? 0) > 0);
  }, [player.effigies, player.effigyMode]);

  const hasRecordKeyData =
    player.playerDataSource !== 'level_sav_only' &&
    (player.effigyMode === 'per_type' || allToggleableBounties.length > 0);

  const totalKeyItemCount =
    player.keyItems.length + activeEffigyTypes.length + ownedBountySet.size;

  const filteredItems = useMemo(() => {
    const q = (itemSearchQuery || itemSearchInput).trim().toLowerCase();
    return ITEM_LIST.filter((it) => {
      if (itemCategory !== 'All' && it.typeA !== itemCategory) return false;
      if (!q) return true;
      return `${it.name} ${it.id} ${it.typeA} ${it.typeB}`.toLowerCase().includes(q);
    });
  }, [itemSearchQuery, itemSearchInput, itemCategory]);

  const slots = bagTab === 'inventory' ? player.inventory : player.keyItems;
  const { slotMap, totalBagCells } = useMemo(() => {
    const map = new Map<number, InventorySlot>();
    const overflow: InventorySlot[] = [];
    for (const s of slots) {
      if (s.slotIndex >= 0 && !map.has(s.slotIndex)) {
        map.set(s.slotIndex, s);
      } else {
        overflow.push(s);
      }
    }
    let cursor = 0;
    for (const s of overflow) {
      while (map.has(cursor)) cursor += 1;
      map.set(cursor, s);
      cursor += 1;
    }
    let maxIdx = -1;
    for (const k of map.keys()) {
      if (k > maxIdx) maxIdx = k;
    }
    const minCells = bagTab === 'inventory' ? 42 : 24;
    const cells = Math.max(minCells, Math.ceil(Math.max(slots.length, maxIdx + 1, minCells) / 6) * 6);
    return { slotMap: map, totalBagCells: cells };
  }, [slots, bagTab]);

  function openTargetEditor(target: SlotEditorTarget) {
    let existingId: string | undefined;
    let existingQty = 1;
    let defaultCat = 'All';

    if (target.kind === 'bag') {
      const list = target.bucket === 'inventory' ? player.inventory : player.keyItems;
      const existing = list.find((s) => s.slotIndex === target.index);
      existingId = existing?.itemId;
      existingQty = existing?.quantity ?? 1;
      defaultCat = target.bucket === 'keyItems' && !existing ? 'Essential' : 'All';
    } else if (target.kind === 'weapon') {
      existingId = player.equipment.weapons[target.index] ?? undefined;
      defaultCat = 'Weapon';
    } else if (target.kind === 'accessory') {
      existingId = player.equipment.accessories[target.index] ?? undefined;
      defaultCat = 'Accessory';
    } else if (target.kind === 'food') {
      const fSlot = player.equipment.food[target.index];
      existingId = fSlot?.itemId;
      existingQty = fSlot?.quantity ?? 10;
      defaultCat = 'Consume';
    } else {
      existingId = player.equipment[target.kind] ?? undefined;
      defaultCat =
        target.kind === 'glider' || target.kind === 'sphereModule' ? 'Essential' : 'Armor';
    }

    const fallbackItem =
      ITEM_LIST.find((i) => defaultCat === 'All' || i.typeA === defaultCat) ?? ITEM_LIST[0];
    setPickItemId(existingId ?? fallbackItem?.id ?? '');
    setPickQty(existingQty);
    setItemSearchInput('');
    setItemSearchQuery('');
    setItemCategory(defaultCat);
    setItemPickerLimit(200);
    setEditingTarget(target);
  }

  function saveTargetEditor() {
    if (!editingTarget) return;
    if (editingTarget.kind === 'bag') {
      const list =
        editingTarget.bucket === 'inventory' ? [...player.inventory] : [...player.keyItems];
      const without = list.filter((s) => s.slotIndex !== editingTarget.index);
      if (pickItemId && pickQty > 0) {
        without.push({ slotIndex: editingTarget.index, itemId: pickItemId, quantity: pickQty });
      }
      onUpdatePlayer({
        ...player,
        [editingTarget.bucket]: without.sort((a, b) => a.slotIndex - b.slotIndex),
      });
    } else if (editingTarget.kind === 'weapon') {
      const nextW = [...player.equipment.weapons];
      nextW[editingTarget.index] = pickItemId || null;
      onUpdatePlayer({ ...player, equipment: { ...player.equipment, weapons: nextW } });
    } else if (editingTarget.kind === 'accessory') {
      const nextA = [...player.equipment.accessories];
      nextA[editingTarget.index] = pickItemId || null;
      onUpdatePlayer({ ...player, equipment: { ...player.equipment, accessories: nextA } });
    } else if (editingTarget.kind === 'food') {
      const nextF = [...player.equipment.food];
      nextF[editingTarget.index] =
        pickItemId && pickQty > 0
          ? { slotIndex: editingTarget.index, itemId: pickItemId, quantity: pickQty }
          : null;
      onUpdatePlayer({ ...player, equipment: { ...player.equipment, food: nextF } });
    } else {
      onUpdatePlayer({
        ...player,
        equipment: { ...player.equipment, [editingTarget.kind]: pickItemId || null },
      });
    }
    setEditingTarget(null);
  }

  function clearTargetEditor() {
    if (!editingTarget) return;
    if (editingTarget.kind === 'bag') {
      const list = editingTarget.bucket === 'inventory' ? player.inventory : player.keyItems;
      onUpdatePlayer({
        ...player,
        [editingTarget.bucket]: list.filter((s) => s.slotIndex !== editingTarget.index),
      });
    } else if (editingTarget.kind === 'weapon') {
      const nextW = [...player.equipment.weapons];
      nextW[editingTarget.index] = null;
      onUpdatePlayer({ ...player, equipment: { ...player.equipment, weapons: nextW } });
    } else if (editingTarget.kind === 'accessory') {
      const nextA = [...player.equipment.accessories];
      nextA[editingTarget.index] = null;
      onUpdatePlayer({ ...player, equipment: { ...player.equipment, accessories: nextA } });
    } else if (editingTarget.kind === 'food') {
      const nextF = [...player.equipment.food];
      nextF[editingTarget.index] = null;
      onUpdatePlayer({ ...player, equipment: { ...player.equipment, food: nextF } });
    } else {
      onUpdatePlayer({
        ...player,
        equipment: { ...player.equipment, [editingTarget.kind]: null },
      });
    }
    setEditingTarget(null);
  }

  function handleAddAllKeyItems() {
    const nextKeyItems: InventorySlot[] = essentialKeyItems.map((it, idx) => ({
      slotIndex: idx,
      itemId: it.id,
      quantity: 1,
    }));
    onUpdatePlayer({ ...player, keyItems: nextKeyItems });
    onNotify?.(`Added all ${nextKeyItems.length} Essential Key Items.`);
  }

  function handleClearKeyItems() {
    onUpdatePlayer({ ...player, keyItems: [] });
    onNotify?.('Cleared physical Key Items container.');
  }

  function toggleBountyToken(tokenId: string) {
    const next = new Set(player.bountyTokenIds ?? []);
    const willEnable = !next.has(tokenId);
    if (willEnable) {
      next.add(tokenId);
    } else {
      next.delete(tokenId);
    }
    onUpdatePlayer({
      ...player,
      bountyTokenIds: Array.from(next).sort(),
    });
  }

  function handleUnlockAllBounties() {
    const next = Array.from(new Set([...(player.bountyTokenIds ?? []), ...allToggleableBounties])).sort();
    onUpdatePlayer({ ...player, bountyTokenIds: next });
    onNotify?.(`Enabled all ${next.length} Bounty Tokens in NormalBossDefeatFlag.`);
  }

  function handleClearBounties() {
    onUpdatePlayer({ ...player, bountyTokenIds: [] });
    onNotify?.('Cleared all toggleable Bounty Tokens in NormalBossDefeatFlag.');
  }

  function adjustEffigyRank(effigyId: string, max: number, delta: number) {
    const cap = experimentalMode ? 255 : max;
    const current = player.effigies[effigyId] ?? 0;
    const nextVal = Math.max(0, Math.min(cap, current + delta));
    onUpdatePlayer({
      ...player,
      effigies: { ...player.effigies, [effigyId]: nextVal },
    });
  }

  function setStat(key: keyof PlayerProfile['stats'], value: number) {
    const nextStats = { ...player.stats, [key]: value };
    const nextMaxHp = key === 'hp' ? Math.max(500, value * 2) : player.maxHp;
    const nextMaxStam = key === 'stamina' ? Math.max(100, value) : player.maxStamina;
    onUpdatePlayer({
      ...player,
      hp: key === 'hp' ? nextMaxHp : player.hp,
      maxHp: nextMaxHp,
      stamina: key === 'stamina' ? nextMaxStam : player.stamina,
      maxStamina: nextMaxStam,
      stats: nextStats,
    });
  }

  function maxAllStats() {
    const { xp, xpNext } = getPlayerXpForLevel(MAX_LEVEL);
    onUpdatePlayer({
      ...player,
      level: MAX_LEVEL,
      xp,
      xpNext,
      hp: 10000,
      maxHp: 10000,
      stamina: 500,
      maxStamina: 500,
      hunger: 100,
      maxHunger: 100,
      stats: {
        hp: 5000,
        attack: 340,
        stamina: 500,
        carryWeight: 2200,
        workSpeed: 420,
        defense: 450,
        elixirsHp: 20,
        elixirsAtk: 20,
        elixirsStam: 20,
        elixirsWeight: 20,
        elixirsWork: 20,
      },
    });
  }

  function applyPreset(id: string) {
    setPreset(id);
    const found = playerPresets.find((p) => p.id === id);
    if (!found) return;
    const nextMaxHp = Math.max(500, found.stats.hp * 2);
    const nextMaxStam = Math.max(100, found.stats.stamina);
    onUpdatePlayer({
      ...player,
      level: found.level,
      hp: nextMaxHp,
      maxHp: nextMaxHp,
      stamina: nextMaxStam,
      maxStamina: nextMaxStam,
      stats: {
        ...player.stats,
        ...found.stats,
      },
    });
  }

  function saveNewPresetFromCurrent() {
    const trimmed = (creatingPresetName ?? '').trim();
    if (!trimmed) return;
    const id = `player-preset-${Date.now()}`;
    const created: PlayerStatPreset = {
      id,
      name: trimmed,
      level: player.level,
      stats: {
        hp: player.stats.hp,
        attack: player.stats.attack,
        stamina: player.stats.stamina,
        carryWeight: player.stats.carryWeight,
        workSpeed: player.stats.workSpeed,
        defense: player.stats.defense,
      },
      isCustom: true,
    };
    setPlayerPresets((prev) => [...prev, created]);
    setPreset(id);
    setCreatingPresetName(null);
  }

  function commitEditedPlayerPreset() {
    if (!editingPlayerPreset) return;
    const trimmed = editingPlayerPreset.name.trim() || 'Unnamed Preset';
    const nextPreset = { ...editingPlayerPreset, name: trimmed };
    setPlayerPresets((prev) =>
      prev.map((p) => (p.id === nextPreset.id ? nextPreset : p)),
    );
    setEditingPlayerPreset(null);
    if (preset === nextPreset.id) {
      const nextMaxHp = Math.max(500, nextPreset.stats.hp * 2);
      const nextMaxStam = Math.max(100, nextPreset.stats.stamina);
      onUpdatePlayer({
        ...player,
        level: nextPreset.level,
        hp: nextMaxHp,
        maxHp: nextMaxHp,
        stamina: nextMaxStam,
        maxStamina: nextMaxStam,
        stats: { ...player.stats, ...nextPreset.stats },
      });
    }
  }

  const equipSlot = (label: string, itemId: string | null, onClick?: () => void) => {
    const meta = itemId ? getItemMeta(itemId) : undefined;
    const resolved = itemId ? resolveItemAsset(itemId) : undefined;
    const displayName = meta?.name ?? resolved?.friendlyName ?? itemId ?? '';
    return (
      <div className="flex flex-col gap-1">
        <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">{label}</span>
        <button
          type="button"
          onClick={onClick}
          title={itemId ? `${displayName} (${itemId}) — click to edit` : `Empty ${label} (click to pick)`}
          className="flex h-16 w-full items-center justify-center rounded-lg border border-slate-200 bg-slate-50 p-2 transition-colors hover:border-blue-500/60 dark:border-[#242a3a] dark:bg-[#141822] dark:hover:border-blue-400/60"
        >
          {itemId ? (
            <div className="flex items-center gap-2 min-w-0">
              <ItemSprite itemId={itemId} sizeClass="w-10 h-10" />
              <span className="hidden max-w-[96px] truncate text-[11px] text-slate-700 dark:text-slate-300 xl:inline">
                {displayName}
              </span>
            </div>
          ) : (
            <span className="text-[10px] text-slate-400 dark:text-slate-600">Empty</span>
          )}
        </button>
      </div>
    );
  };

  function getModalTitle(): string {
    if (!editingTarget) return '';
    if (editingTarget.kind === 'bag') {
      return `${editingTarget.bucket === 'inventory' ? 'Inventory' : 'Key Items'} · Slot #${editingTarget.index + 1}`;
    }
    if (editingTarget.kind === 'weapon') return `Weapon · Slot #${editingTarget.index + 1}`;
    if (editingTarget.kind === 'accessory') return `Accessory · Slot #${editingTarget.index + 1}`;
    if (editingTarget.kind === 'food') return `Food · Slot #${editingTarget.index + 1}`;
    const names: Record<string, string> = {
      head: 'Head Armor',
      body: 'Body Armor',
      shield: 'Shield',
      glider: 'Glider',
      sphereModule: 'Sphere Module',
    };
    return names[editingTarget.kind] ?? 'Equipment';
  }

  const modalSupportsQty =
    editingTarget?.kind === 'bag' || editingTarget?.kind === 'food';

  return (
    <div className="grid gap-4 xl:grid-cols-[1.25fr_1fr_0.95fr]">
      {/* Column 1: INVENTORY / KEY ITEMS 6-column square slot grid */}
      <div className="rounded-xl border border-slate-200 bg-white/95 p-4 dark:border-[#232938] dark:bg-[#11151e]/95">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-2 dark:border-[#232938]">
          <div className="flex items-center gap-1">
            {(['inventory', 'keyItems'] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => setBagTab(tab)}
                className={`rounded-md px-3 py-1.5 text-xs font-semibold tracking-wide uppercase transition-colors ${
                  bagTab === tab
                    ? 'bg-purple-600/15 text-purple-700 dark:bg-purple-500/20 dark:text-purple-300'
                    : 'text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
                }`}
              >
                {tab === 'inventory'
                  ? `Inventory (${player.inventory.length})`
                  : `Key Items (${totalKeyItemCount})`}
              </button>
            ))}
          </div>

          {bagTab === 'inventory' && player.inventory.length > 0 && (
            <div className="flex flex-wrap items-center gap-1">
              <button
                type="button"
                title="Set all bag stacks to 999"
                onClick={() => {
                  const nextInv = player.inventory.map((s) => ({ ...s, quantity: Math.max(s.quantity, 999) }));
                  onUpdatePlayer({ ...player, inventory: nextInv });
                  onNotify?.(`Maxed all ${nextInv.length} bag stacks to 999.`);
                }}
                className="h-7 rounded-md border border-emerald-500/40 bg-emerald-500/10 px-2 text-[10px] font-semibold text-emerald-700 hover:bg-emerald-500/20 dark:text-emerald-300"
              >
                Max All
              </button>
              <button
                type="button"
                title="Compact empty gaps and sort inventory alphabetically"
                onClick={() => {
                  const sorted = [...player.inventory]
                    .sort((a, b) =>
                      (getItemMeta(a.itemId)?.name ?? a.itemId).localeCompare(
                        getItemMeta(b.itemId)?.name ?? b.itemId,
                      ),
                    )
                    .map((s, idx) => ({ ...s, slotIndex: idx }));
                  onUpdatePlayer({ ...player, inventory: sorted });
                  onNotify?.(`Sorted & compacted ${sorted.length} bag slots.`);
                }}
                className="h-7 rounded-md border border-slate-300 bg-slate-50 px-2 text-[10px] font-semibold text-slate-700 hover:border-blue-500 hover:text-blue-600 dark:border-[#2c3448] dark:bg-[#171c28] dark:text-slate-200"
              >
                Sort
              </button>
            </div>
          )}

          {bagTab === 'keyItems' && (
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={handleAddAllKeyItems}
                className="inline-flex h-7 items-center gap-1.5 rounded-md bg-blue-600 px-2.5 text-[11px] font-semibold text-white hover:bg-blue-500 dark:bg-blue-500"
              >
                <KeyRound className="h-3 w-3" />
                <span>Add All Key Items ({essentialKeyItems.length})</span>
              </button>
              {player.keyItems.length > 0 && (
                <button
                  type="button"
                  onClick={handleClearKeyItems}
                  title="Clear all Key Items"
                  className="inline-flex h-7 items-center gap-1 rounded-md border border-rose-500/40 px-2 text-[11px] font-semibold text-rose-500 hover:bg-rose-500/10"
                >
                  <Eraser className="h-3 w-3" />
                  <span>Clear</span>
                </button>
              )}
            </div>
          )}
        </div>

        <div className="grid grid-cols-6 gap-1.5">
          {Array.from({ length: totalBagCells }).map((_, idx) => {
            const slot: InventorySlot | undefined = slotMap.get(idx);
            const meta = slot ? getItemMeta(slot.itemId) : undefined;
            const resolved = slot ? resolveItemAsset(slot.itemId) : undefined;
            const displayName = meta?.name ?? resolved?.friendlyName ?? slot?.itemId;
            const showRawLabel = Boolean(slot && resolved && resolved.status !== 'verified');
            return (
              <button
                key={idx}
                type="button"
                onClick={() => openTargetEditor({ kind: 'bag', bucket: bagTab, index: idx })}
                title={
                  slot
                    ? `${displayName} (${slot.itemId}) ×${slot.quantity}`
                    : `Empty slot ${idx + 1} (click to add)`
                }
                className="relative flex aspect-square items-center justify-center overflow-hidden rounded-md border border-slate-200 bg-slate-100/70 p-1 transition-colors hover:border-blue-500/70 dark:border-[#232938] dark:bg-[#171b26] dark:hover:border-blue-400/70"
              >
                {slot ? (
                  <>
                    <ItemSprite itemId={slot.itemId} sizeClass="w-full h-full" />
                    {showRawLabel && (
                      <span className="absolute inset-x-0.5 top-0.5 truncate rounded bg-black/70 px-1 py-0.25 text-center font-mono text-[8px] text-amber-200">
                        {slot.itemId}
                      </span>
                    )}
                    <span className="absolute bottom-0.5 right-1 rounded bg-white/80 px-1 font-mono text-[10px] font-semibold tabular-nums text-slate-900 dark:bg-black/65 dark:text-white">
                      {slot.quantity}
                    </span>
                  </>
                ) : (
                  <Package className="h-3.5 w-3.5 opacity-15" />
                )}
              </button>
            );
          })}
        </div>

        {bagTab === 'keyItems' && hasRecordKeyData && (
          <div className="mt-4 space-y-4 border-t border-slate-200 pt-3.5 dark:border-[#232938]">
            {player.effigyMode === 'per_type' && (
              <div>
                <div className="mb-2 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-emerald-700 dark:text-emerald-300">
                    <Sparkles className="h-3.5 w-3.5" />
                    <span>
                      Effigies ({activeEffigyTypes.length} active ·{' '}
                      {player.rawPlayerFields?.perTypeSource || 'RecordData.RelicPossessNumMap'})
                    </span>
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
                  {EFFIGY_DEFS.map((eff) => {
                    const count = player.effigies[eff.id] ?? 0;
                    const itemMeta = getItemMeta(eff.itemId);
                    return (
                      <div
                        key={eff.id}
                        className={`flex items-center gap-2 rounded-md border px-2 py-1.5 transition-colors ${
                          count > 0
                            ? 'border-emerald-500/45 bg-emerald-500/10'
                            : 'border-slate-200 bg-slate-50/60 opacity-65 dark:border-[#232938] dark:bg-[#151924]'
                        }`}
                      >
                        <ItemSprite itemId={eff.itemId} sizeClass="w-7 h-7 shrink-0" />
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-[10px] font-semibold text-slate-900 dark:text-white">
                            {eff.name}
                          </div>
                          <div className="truncate font-mono text-[9px] text-slate-500 dark:text-slate-400">
                            {itemMeta?.name ?? eff.itemId}
                          </div>
                        </div>
                        <div className="flex shrink-0 items-center gap-0.5">
                          <button
                            type="button"
                            onClick={() => adjustEffigyRank(eff.id, eff.max, -1)}
                            disabled={count <= 0}
                            aria-label={`Decrease ${eff.name}`}
                            className="flex h-5 w-5 items-center justify-center rounded border border-slate-300 text-slate-600 hover:bg-slate-200 disabled:opacity-35 dark:border-[#2c3448] dark:text-slate-300 dark:hover:bg-[#1e2536]"
                          >
                            <Minus className="h-2.5 w-2.5" />
                          </button>
                          <span className="w-5 text-center font-mono text-[10px] font-bold tabular-nums text-slate-900 dark:text-white">
                            {count}
                          </span>
                          <button
                            type="button"
                            onClick={() => adjustEffigyRank(eff.id, eff.max, 1)}
                            disabled={!experimentalMode && count >= eff.max}
                            aria-label={`Increase ${eff.name}`}
                            className="flex h-5 w-5 items-center justify-center rounded border border-slate-300 text-slate-600 hover:bg-slate-200 disabled:opacity-35 dark:border-[#2c3448] dark:text-slate-300 dark:hover:bg-[#1e2536]"
                          >
                            <Plus className="h-2.5 w-2.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {allToggleableBounties.length > 0 && (
              <div>
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-sky-700 dark:text-sky-300">
                    <Award className="h-3.5 w-3.5" />
                    <span>
                      Bounty Tokens ({ownedBountySet.size} / {allToggleableBounties.length})
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-1">
                    <button
                      type="button"
                      onClick={() => setBountyShowAll((v) => !v)}
                      className={`h-6 rounded border px-2 text-[10px] font-semibold transition-colors ${
                        bountyShowAll
                          ? 'border-sky-500 bg-sky-500/15 text-sky-700 dark:text-sky-300'
                          : 'border-slate-300 text-slate-600 hover:bg-slate-100 dark:border-[#2c3448] dark:text-slate-300 dark:hover:bg-[#1d2433]'
                      }`}
                    >
                      {bountyShowAll ? 'Showing All' : 'Show All'}
                    </button>
                    <button
                      type="button"
                      onClick={handleUnlockAllBounties}
                      className="h-6 rounded bg-blue-600 px-2 text-[10px] font-semibold text-white hover:bg-blue-500 dark:bg-blue-500"
                    >
                      Unlock All
                    </button>
                    {ownedBountySet.size > 0 && (
                      <button
                        type="button"
                        onClick={handleClearBounties}
                        className="h-6 rounded border border-rose-500/40 px-2 text-[10px] font-semibold text-rose-500 hover:bg-rose-500/10"
                      >
                        Clear
                      </button>
                    )}
                  </div>
                </div>

                <div className="relative mb-2">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    value={bountySearch}
                    onChange={(e) => setBountySearch(e.target.value)}
                    placeholder="Search bounty tokens (e.g. Elphidran, Anubis)..."
                    className="h-8 w-full rounded-md border border-slate-300 bg-slate-50 pl-8 pr-3 text-xs text-slate-900 focus:border-blue-500 focus:outline-none dark:border-[#2c3448] dark:bg-[#171b26] dark:text-white"
                  />
                </div>

                {filteredBounties.length === 0 ? (
                  <div className="rounded-md border border-dashed border-slate-300 py-4 text-center text-[11px] text-slate-500 dark:border-[#2c3448] dark:text-slate-400">
                    {bountyShowAll
                      ? 'No bounty tokens match your search.'
                      : 'No bounty tokens unlocked yet. Click Show All to toggle any token on.'}
                  </div>
                ) : (
                  <div className="grid max-h-[280px] grid-cols-6 gap-1.5 overflow-y-auto pr-1">
                    {filteredBounties.map((tokenId) => {
                      const active = ownedBountySet.has(tokenId);
                      const meta = getItemMeta(tokenId);
                      const label = meta?.name ?? tokenId.replace(/^BossDefeatReward_/, '') + ' Token';
                      return (
                        <button
                          key={tokenId}
                          type="button"
                          onClick={() => toggleBountyToken(tokenId)}
                          title={`${label} (${tokenId}) — click to ${active ? 'remove' : 'unlock'} in NormalBossDefeatFlag`}
                          className={`relative flex aspect-square flex-col items-center justify-center overflow-hidden rounded-md border p-1 transition-colors ${
                            active
                              ? 'border-sky-500/60 bg-sky-500/10 hover:border-rose-400'
                              : 'border-slate-200 bg-slate-100/60 opacity-45 hover:border-blue-400 hover:opacity-100 dark:border-[#232938] dark:bg-[#141822]'
                          }`}
                        >
                          <ItemSprite itemId={tokenId} sizeClass="w-full h-full" />
                          {active && (
                            <span className="absolute right-0.5 top-0.5 flex h-3.5 w-3.5 items-center justify-center rounded-full bg-sky-600 text-white">
                              <Check className="h-2.5 w-2.5" />
                            </span>
                          )}
                          <span className="absolute bottom-0.5 right-1 rounded bg-white/80 px-1 font-mono text-[9px] font-semibold tabular-nums text-slate-900 dark:bg-black/65 dark:text-white">
                            {active ? '1' : '0'}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Column 2: Equipment slots — every slot opens the searchable visual picker */}
      <div className="grid gap-4 rounded-xl border border-slate-200 bg-white/95 p-4 dark:border-[#232938] dark:bg-[#11151e]/95 sm:grid-cols-2">
        <div className="space-y-3">
          <div>
            <span className="mb-1.5 block text-[11px] font-medium text-slate-500 dark:text-slate-400">
              Weapon
            </span>
            <div className="grid grid-cols-2 gap-1.5">
              {player.equipment.weapons.map((wId, idx) => {
                const wMeta = wId ? getItemMeta(wId) : undefined;
                const wRes = wId ? resolveItemAsset(wId) : undefined;
                const wTitle = wId ? `${wMeta?.name ?? wRes?.friendlyName ?? wId} (${wId})` : 'Empty weapon slot';
                return (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => openTargetEditor({ kind: 'weapon', index: idx })}
                    title={wTitle}
                    className="relative flex aspect-square items-center justify-center overflow-hidden rounded-md border border-slate-200 bg-slate-50 p-1.5 hover:border-blue-500/60 dark:border-[#242a3a] dark:bg-[#171b26]"
                  >
                    {wId ? (
                      <>
                        <ItemSprite itemId={wId} sizeClass="w-10 h-10" />
                        {wRes && wRes.status !== 'verified' && (
                          <span className="absolute inset-x-0.5 bottom-0.5 truncate rounded bg-black/70 px-1 font-mono text-[8px] text-amber-200">
                            {wId}
                          </span>
                        )}
                      </>
                    ) : (
                      <span className="text-[10px] text-slate-500">—</span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <span className="mb-1.5 block text-[11px] font-medium text-slate-500 dark:text-slate-400">
              Accessory
            </span>
            <div className="grid grid-cols-2 gap-1.5">
              {player.equipment.accessories.map((aId, idx) => {
                const aMeta = aId ? getItemMeta(aId) : undefined;
                const aRes = aId ? resolveItemAsset(aId) : undefined;
                const aTitle = aId ? `${aMeta?.name ?? aRes?.friendlyName ?? aId} (${aId})` : 'Empty accessory slot';
                return (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => openTargetEditor({ kind: 'accessory', index: idx })}
                    title={aTitle}
                    className="relative flex aspect-square items-center justify-center overflow-hidden rounded-md border border-slate-200 bg-slate-50 p-1.5 hover:border-blue-500/60 dark:border-[#242a3a] dark:bg-[#171b26]"
                  >
                    {aId ? (
                      <>
                        <ItemSprite itemId={aId} sizeClass="w-9 h-9" />
                        {aRes && aRes.status !== 'verified' && (
                          <span className="absolute inset-x-0.5 bottom-0.5 truncate rounded bg-black/70 px-1 font-mono text-[8px] text-amber-200">
                            {aId}
                          </span>
                        )}
                      </>
                    ) : (
                      <span className="text-[10px] text-slate-500">—</span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <span className="mb-1.5 block text-[11px] font-medium text-slate-500 dark:text-slate-400">
              Food
            </span>
            <div className="grid grid-cols-5 gap-1">
              {player.equipment.food.map((fSlot, idx) => {
                const fMeta = fSlot ? getItemMeta(fSlot.itemId) : undefined;
                const fRes = fSlot ? resolveItemAsset(fSlot.itemId) : undefined;
                return (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => openTargetEditor({ kind: 'food', index: idx })}
                    title={
                      fSlot
                        ? `${fMeta?.name ?? fRes?.friendlyName ?? fSlot.itemId} ×${fSlot.quantity}`
                        : 'Empty food slot'
                    }
                    className="relative flex aspect-square items-center justify-center overflow-hidden rounded border border-slate-200 bg-slate-50 p-0.5 hover:border-blue-500/60 dark:border-[#242a3a] dark:bg-[#171b26]"
                  >
                    {fSlot ? (
                      <>
                        <ItemSprite itemId={fSlot.itemId} sizeClass="w-full h-full" />
                        <span className="absolute bottom-0 right-0.5 rounded bg-black/60 px-0.5 font-mono text-[9px] tabular-nums text-white">
                          {fSlot.quantity}
                        </span>
                      </>
                    ) : null}
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        <div className="space-y-2.5">
          {equipSlot('Head', player.equipment.head, () => openTargetEditor({ kind: 'head' }))}
          {equipSlot('Body', player.equipment.body, () => openTargetEditor({ kind: 'body' }))}
          {equipSlot('Shield', player.equipment.shield, () => openTargetEditor({ kind: 'shield' }))}
          {equipSlot('Glider', player.equipment.glider, () => openTargetEditor({ kind: 'glider' }))}
          {equipSlot('Sphere Module', player.equipment.sphereModule, () =>
            openTargetEditor({ kind: 'sphereModule' }),
          )}
        </div>
      </div>

      {/* Column 3: Editable Player Name/Level, Vitals, Stats, Elixirs & Presets */}
      <div className="rounded-xl border border-slate-200 bg-white/95 p-4 dark:border-[#232938] dark:bg-[#11151e]/95">
        <div className="flex items-center gap-3">
          <label className="flex h-14 w-20 shrink-0 flex-col items-center justify-center rounded-lg border border-slate-200 bg-slate-50 px-1 dark:border-[#262d3e] dark:bg-[#171c28]">
            <span className="text-[9px] font-semibold tracking-wider text-slate-500">
              {experimentalMode ? 'LVL EXP' : 'LEVEL'}
            </span>
            <input
              type="number"
              aria-label="Player level"
              min={1}
              max={experimentalMode ? 255 : MAX_LEVEL}
              value={player.level}
              onChange={(e) => {
                const cap = experimentalMode ? 255 : MAX_LEVEL;
                const nextLevel = Math.max(1, Math.min(cap, Number(e.target.value) || 1));
                const { xp, xpNext } = getPlayerXpForLevel(nextLevel, cap);
                onUpdatePlayer({
                  ...player,
                  level: nextLevel,
                  xp,
                  xpNext,
                });
              }}
              className="w-full bg-transparent text-center font-mono text-lg font-bold leading-none tabular-nums text-slate-900 focus:outline-none dark:text-white"
            />
          </label>
          <div className="min-w-0 flex-1">
            <div className="flex items-center justify-between gap-2">
              <input
                type="text"
                aria-label="Player name"
                value={player.name}
                onChange={(e) => onUpdatePlayer({ ...player, name: e.target.value })}
                className="min-w-0 flex-1 rounded border border-transparent bg-transparent px-1 font-display text-sm font-bold text-slate-900 hover:border-slate-300 focus:border-blue-500 focus:bg-white focus:outline-none dark:text-white dark:hover:border-[#2a3142] dark:focus:bg-[#171c28]"
              />
              <span className="shrink-0 font-mono text-[10px] tabular-nums text-slate-500">
                NEXT {Math.max(0, player.xpNext - player.xp)}
              </span>
            </div>
            <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-slate-200 dark:bg-[#1f2433]">
              <div
                className="h-full bg-blue-500"
                style={{ width: `${Math.min(100, Math.round((player.xp / player.xpNext) * 100))}%` }}
              />
            </div>
          </div>
        </div>

        {/* Vitals */}
        <div className="mt-4 space-y-2">
          <div>
            <div className="mb-0.5 flex justify-between font-mono text-[10px] tabular-nums">
              <span className="text-emerald-600 dark:text-emerald-400">HP</span>
              <span>{player.hp} / {player.maxHp}</span>
            </div>
            <div className="h-2.5 overflow-hidden rounded bg-slate-200 dark:bg-[#1d2332]">
              <div className="h-full bg-emerald-500" style={{ width: `${Math.min(100, (player.hp / Math.max(1, player.maxHp)) * 100)}%` }} />
            </div>
          </div>
          <div>
            <div className="mb-0.5 flex justify-between font-mono text-[10px] tabular-nums">
              <span className="text-sky-600 dark:text-sky-400">Stamina</span>
              <span>{player.stamina} / {player.maxStamina}</span>
            </div>
            <div className="h-2 overflow-hidden rounded bg-slate-200 dark:bg-[#1d2332]">
              <div className="h-full bg-sky-500" style={{ width: `${Math.min(100, (player.stamina / Math.max(1, player.maxStamina)) * 100)}%` }} />
            </div>
          </div>
          <div>
            <div className="mb-0.5 flex justify-between font-mono text-[10px] tabular-nums">
              <span className="text-amber-600 dark:text-amber-400">Food</span>
              <span>{player.hunger} / {player.maxHunger}</span>
            </div>
            <div className="h-2 overflow-hidden rounded bg-slate-200 dark:bg-[#1d2332]">
              <div className="h-full bg-amber-500" style={{ width: `${Math.min(100, (player.hunger / Math.max(1, player.maxHunger)) * 100)}%` }} />
            </div>
          </div>
        </div>

        {/* Stats grid */}
        <div className="mt-4 border-t border-slate-200 pt-3 dark:border-[#232938]">
          <div className="mb-2 flex items-center justify-between">
            <h3 className="text-xs font-semibold text-slate-600 dark:text-slate-300">Stats</h3>
            <button
              type="button"
              onClick={maxAllStats}
              className="rounded border border-blue-500/40 bg-blue-500/10 px-2 py-0.5 text-[11px] font-semibold text-blue-600 hover:bg-blue-500/20 dark:text-blue-400"
            >
              Max
            </button>
          </div>

          <div className="grid grid-cols-2 gap-2">
            {(
              [
                { key: 'hp', label: 'HP', icon: BADGE_ICONS.attack, max: 10000 },
                { key: 'attack', label: 'Attack', icon: BADGE_ICONS.attack, max: 500 },
                { key: 'stamina', label: 'Stamina', icon: BADGE_ICONS.stamina, max: 600 },
                { key: 'carryWeight', label: 'Weight', icon: BADGE_ICONS.weight, max: 3000 },
                { key: 'workSpeed', label: 'Work Speed', icon: BADGE_ICONS.defense, max: 500 },
                { key: 'defense', label: 'Defense', icon: BADGE_ICONS.defense, max: 600 },
              ] as const
            ).map((s) => (
              <label
                key={s.key}
                className="flex items-center justify-between gap-2 rounded-md border border-slate-200 bg-slate-50 px-2 py-1.5 dark:border-[#242a3a] dark:bg-[#171c28]"
              >
                <span className="flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                  <img src={s.icon} alt="" className="h-3.5 w-3.5 object-contain opacity-80" />
                  <span>{s.label}</span>
                </span>
                <input
                  type="number"
                  min={0}
                  max={experimentalMode ? 999999 : s.max}
                  value={player.stats[s.key]}
                  onChange={(e) => setStat(s.key, Math.max(0, Number(e.target.value) || 0))}
                  className="w-16 bg-transparent text-right font-mono text-xs font-semibold tabular-nums text-slate-900 focus:outline-none dark:text-white"
                />
              </label>
            ))}
          </div>

          {/* All 5 Editable Elixir counters (0..20 standard, 0..255 experimental) */}
          <div className="mt-2.5 grid grid-cols-2 gap-1.5 font-mono text-[11px] tabular-nums text-slate-600 dark:text-slate-300 sm:grid-cols-3">
            {(
              [
                { k: 'elixirsHp', label: 'HP Elixir' },
                { k: 'elixirsAtk', label: 'ATK Elixir' },
                { k: 'elixirsStam', label: 'STAM' },
                { k: 'elixirsWeight', label: 'Weight' },
                { k: 'elixirsWork', label: 'Work' },
              ] as const
            ).map((elx) => {
              const elxCap = experimentalMode ? 255 : 20;
              return (
                <label
                  key={elx.k}
                  className="flex items-center justify-between rounded bg-slate-100 px-2 py-1 dark:bg-[#161b26]"
                >
                  <span className="text-[10px] text-slate-500 dark:text-slate-400">{elx.label}</span>
                  <span className="flex items-center gap-0.5">
                    <input
                      type="number"
                      min={0}
                      max={elxCap}
                      value={player.stats[elx.k]}
                      onChange={(e) =>
                        setStat(elx.k, Math.max(0, Math.min(elxCap, Number(e.target.value) || 0)))
                      }
                      className="w-8 bg-transparent text-right font-bold text-slate-900 focus:outline-none dark:text-white"
                    />
                    <span className="text-[10px] text-slate-400">/{elxCap}</span>
                  </span>
                </label>
              );
            })}
          </div>

          <div className="mt-3 space-y-2 border-t border-slate-200 pt-3 dark:border-[#232938]">
            <div className="flex items-center justify-between gap-1.5">
              <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                Preset
              </span>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setCreatingPresetName('')}
                  title="Save current player stats as new preset"
                  className="inline-flex h-6 items-center gap-1 rounded border border-slate-300 bg-white px-1.5 text-[10px] font-semibold text-slate-700 hover:border-blue-500 dark:border-[#2d3548] dark:bg-[#171c28] dark:text-slate-200"
                >
                  <Plus className="h-3 w-3" />
                  <span>New</span>
                </button>
                {preset !== 'default' && (() => {
                  const activeP = playerPresets.find((p) => p.id === preset);
                  if (!activeP) return null;
                  return (
                    <>
                      <button
                        type="button"
                        onClick={() =>
                          setEditingPlayerPreset(
                            editingPlayerPreset?.id === activeP.id
                              ? null
                              : { ...activeP, stats: { ...activeP.stats } },
                          )
                        }
                        title="Edit selected preset"
                        className="flex h-6 w-6 items-center justify-center rounded border border-slate-300 bg-white text-slate-600 hover:text-blue-500 dark:border-[#2d3548] dark:bg-[#171c28] dark:text-slate-300"
                      >
                        <Edit3 className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const id = `player-preset-${Date.now()}`;
                          setPlayerPresets((prev) => [
                            ...prev,
                            {
                              ...activeP,
                              id,
                              name: `${activeP.name} Copy`,
                              stats: { ...activeP.stats },
                              isCustom: true,
                            },
                          ]);
                          setPreset(id);
                        }}
                        title="Duplicate preset"
                        className="flex h-6 w-6 items-center justify-center rounded border border-slate-300 bg-white text-slate-600 hover:text-blue-500 dark:border-[#2d3548] dark:bg-[#171c28] dark:text-slate-300"
                      >
                        <Copy className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        disabled={playerPresets.length <= 1}
                        onClick={() => {
                          setPlayerPresets((prev) => prev.filter((p) => p.id !== activeP.id));
                          setPreset('default');
                          setEditingPlayerPreset(null);
                        }}
                        title="Delete preset"
                        className="flex h-6 w-6 items-center justify-center rounded border border-rose-500/35 text-rose-500 hover:bg-rose-500/10 disabled:opacity-40"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </>
                  );
                })()}
                <button
                  type="button"
                  onClick={() => {
                    setPlayerPresets(PLAYER_STAT_PRESETS);
                    setPreset('default');
                    setEditingPlayerPreset(null);
                  }}
                  title="Reset default presets"
                  className="flex h-6 w-6 items-center justify-center rounded border border-slate-300 bg-white text-slate-500 hover:text-slate-900 dark:border-[#2d3548] dark:bg-[#171c28] dark:text-slate-400"
                >
                  <RotateCcw className="h-3 w-3" />
                </button>
              </div>
            </div>

            {creatingPresetName !== null && (
              <div className="flex items-center gap-1.5">
                <input
                  type="text"
                  autoFocus
                  value={creatingPresetName}
                  onChange={(e) => setCreatingPresetName(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && saveNewPresetFromCurrent()}
                  placeholder="New preset name (uses current stats)…"
                  className="h-7 flex-1 rounded border border-blue-500 bg-white px-2 text-xs text-slate-900 focus:outline-none dark:bg-[#0d1017] dark:text-white"
                />
                <button
                  type="button"
                  onClick={saveNewPresetFromCurrent}
                  className="flex h-7 items-center gap-1 rounded bg-blue-600 px-2 text-[11px] font-semibold text-white"
                >
                  <Check className="h-3 w-3" />
                  <span>Save</span>
                </button>
                <button
                  type="button"
                  onClick={() => setCreatingPresetName(null)}
                  className="flex h-7 w-7 items-center justify-center rounded border border-slate-300 text-slate-500 dark:border-[#2d3548]"
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
            )}

            <label className="block">
              <select
                value={preset}
                onChange={(e) => applyPreset(e.target.value)}
                className="h-8 w-full rounded-md border border-slate-300 bg-white px-2.5 text-xs text-slate-900 dark:border-[#2a3142] dark:bg-[#171c28] dark:text-slate-200"
              >
                <option value="default">Select preset…</option>
                {playerPresets.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>

            {editingPlayerPreset && (
              <div className="space-y-2 rounded-lg border border-blue-500/40 bg-slate-50 p-2.5 dark:bg-[#161b26]">
                <div className="flex items-center gap-1.5">
                  <input
                    type="text"
                    value={editingPlayerPreset.name}
                    onChange={(e) =>
                      setEditingPlayerPreset({ ...editingPlayerPreset, name: e.target.value })
                    }
                    className="h-7 flex-1 rounded border border-slate-300 bg-white px-2 text-xs font-semibold dark:border-[#2d3548] dark:bg-[#11151e] dark:text-white"
                  />
                  <label className="flex items-center gap-1 text-[10px] text-slate-500">
                    <span>Lv</span>
                    <input
                      type="number"
                      min={1}
                      max={MAX_LEVEL}
                      value={editingPlayerPreset.level}
                      onChange={(e) =>
                        setEditingPlayerPreset({
                          ...editingPlayerPreset,
                          level: Math.max(1, Math.min(MAX_LEVEL, Number(e.target.value) || 1)),
                        })
                      }
                      className="h-7 w-12 rounded border border-slate-300 bg-white px-1 text-center font-mono text-xs dark:border-[#2d3548] dark:bg-[#11151e] dark:text-white"
                    />
                  </label>
                </div>
                <div className="grid grid-cols-3 gap-1.5">
                  {(
                    [
                      { k: 'hp', label: 'HP' },
                      { k: 'attack', label: 'ATK' },
                      { k: 'stamina', label: 'STAM' },
                      { k: 'carryWeight', label: 'WT' },
                      { k: 'workSpeed', label: 'WORK' },
                      { k: 'defense', label: 'DEF' },
                    ] as const
                  ).map((f) => (
                    <label
                      key={f.k}
                      className="flex items-center justify-between rounded border border-slate-200 bg-white px-1.5 py-1 dark:border-[#262d3f] dark:bg-[#11151e]"
                    >
                      <span className="text-[9px] font-semibold text-slate-400">{f.label}</span>
                      <input
                        type="number"
                        min={0}
                        value={editingPlayerPreset.stats[f.k]}
                        onChange={(e) =>
                          setEditingPlayerPreset({
                            ...editingPlayerPreset,
                            stats: {
                              ...editingPlayerPreset.stats,
                              [f.k]: Math.max(0, Number(e.target.value) || 0),
                            },
                          })
                        }
                        className="w-11 bg-transparent text-right font-mono text-[11px] font-semibold text-slate-900 focus:outline-none dark:text-white"
                      />
                    </label>
                  ))}
                </div>
                <div className="flex justify-end gap-1.5">
                  <button
                    type="button"
                    onClick={() => setEditingPlayerPreset(null)}
                    className="h-6 rounded border border-slate-300 px-2 text-[10px] dark:border-[#2d3548]"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={commitEditedPlayerPreset}
                    className="h-6 rounded bg-blue-600 px-2.5 text-[10px] font-semibold text-white"
                  >
                    Save Preset
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Unified Item / Equipment Slot Picker Modal */}
      {editingTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <button
            type="button"
            aria-label="Close"
            onClick={() => setEditingTarget(null)}
            className="fixed inset-0 bg-black/60 backdrop-blur-[2px]"
          />
          <div
            role="dialog"
            aria-modal="true"
            className="animate-modal-in relative z-10 flex max-h-[90vh] w-full max-w-md flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xl dark:border-[#2b3245] dark:bg-[#121620]"
          >
            {/* Pinned Header */}
            <div className="flex shrink-0 items-center justify-between border-b border-slate-200 px-5 py-3.5 dark:border-[#232938]">
              <h3 className="font-display text-base font-bold text-slate-900 dark:text-white">
                {getModalTitle()}
              </h3>
              <button
                type="button"
                onClick={() => setEditingTarget(null)}
                className="rounded p-1 text-slate-500 hover:bg-slate-100 dark:hover:bg-[#1c2231]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Scrollable Body */}
            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-3.5">
              {/* Selected item preview */}
              <div className="flex items-center gap-3 rounded-lg border border-slate-200 bg-slate-50 p-2.5 dark:border-[#242a3a] dark:bg-[#161a24]">
                <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-md border border-slate-200 bg-white p-1 dark:border-[#2a3142] dark:bg-[#11151e]">
                  <ItemSprite itemId={pickItemId} sizeClass="w-9 h-9" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <span className="truncate text-xs font-semibold text-slate-900 dark:text-white">
                      {resolveItemAsset(pickItemId).friendlyName}
                    </span>
                    <AssetStatusBadge status={resolveItemAsset(pickItemId).status} compact />
                    <button
                      type="button"
                      onClick={() => toggleFavoriteItem(pickItemId)}
                      title={favoriteItems.includes(pickItemId) ? 'Remove from favorites' : 'Star as favorite'}
                      className="ml-auto rounded p-0.5 text-slate-400 hover:text-amber-500"
                    >
                      <Star
                        className={`h-3.5 w-3.5 ${
                          favoriteItems.includes(pickItemId) ? 'fill-amber-400 text-amber-400' : ''
                        }`}
                      />
                    </button>
                  </div>
                  <div className="truncate font-mono text-[10px] text-slate-500 dark:text-slate-400">
                    {getItemMeta(pickItemId)?.typeA ?? 'Item'} · {pickItemId}
                  </div>
                </div>
              </div>

              {/* Search bar + Search button + category filter */}
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  setItemSearchQuery(itemSearchInput.trim());
                }}
                className="mt-3 flex items-center gap-1.5"
              >
                <div className="relative flex-1">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    value={itemSearchInput}
                    onChange={(e) => setItemSearchInput(e.target.value)}
                    placeholder="Search item name, ID, or type…"
                    className="h-9 w-full rounded-md border border-slate-300 bg-white pl-8 pr-7 text-xs text-slate-900 focus:border-blue-500 focus:outline-none dark:border-[#2a3142] dark:bg-[#181d29] dark:text-slate-100"
                  />
                  {(itemSearchInput || itemSearchQuery) && (
                    <button
                      type="button"
                      aria-label="Clear search"
                      onClick={() => {
                        setItemSearchInput('');
                        setItemSearchQuery('');
                      }}
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
                <button
                  type="submit"
                  className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-md bg-blue-600 px-3 text-xs font-semibold text-white hover:bg-blue-500 dark:bg-blue-500"
                >
                  <Search className="h-3.5 w-3.5" />
                  <span>Search</span>
                </button>
              </form>

              <div className="mt-2 flex items-center justify-between gap-2">
                <select
                  aria-label="Filter item category"
                  value={itemCategory}
                  onChange={(e) => setItemCategory(e.target.value)}
                  className="h-7 rounded border border-slate-300 bg-white px-2 text-[11px] text-slate-700 dark:border-[#2a3142] dark:bg-[#181d29] dark:text-slate-200"
                >
                  {itemCategories.map((cat) => (
                    <option key={cat} value={cat}>
                      Category: {cat}
                    </option>
                  ))}
                </select>
                <span className="font-mono text-[10px] tabular-nums text-slate-500 dark:text-slate-400">
                  {filteredItems.length} matches
                </span>
              </div>

              {/* Visual item picker list */}
              <div className="mt-2 max-h-56 space-y-1 overflow-y-auto overscroll-contain rounded-lg border border-slate-200 bg-slate-50/70 p-1.5 dark:border-[#242a3a] dark:bg-[#0e121a]">
                {filteredItems.length === 0 ? (
                  <div className="py-6 text-center text-xs text-slate-500 dark:text-slate-400">
                    No items match your search.
                  </div>
                ) : (
                  <>
                    {(Boolean((itemSearchQuery || itemSearchInput).trim())
                      ? filteredItems
                      : filteredItems.slice(0, itemPickerLimit)
                    ).map((it) => {
                      const selected = it.id === pickItemId;
                      return (
                        <button
                          key={it.id}
                          type="button"
                          onClick={() => {
                            setPickItemId(it.id);
                            const m = getItemMeta(it.id);
                            const nonStack =
                              !experimentalMode &&
                              (m?.maxStack === 1 ||
                                ['Weapon', 'Armor', 'Accessory', 'Tool', 'Armor_Head', 'Armor_Body', 'Shield', 'Glider', 'SphereModule'].includes(
                                  m?.typeA ?? '',
                                ));
                            if (nonStack) {
                              setPickQty(1);
                            }
                          }}
                          className={`flex w-full items-center gap-2.5 rounded-md px-2 py-1.5 text-left transition-colors ${
                            selected
                              ? 'bg-blue-600/15 ring-1 ring-inset ring-blue-500/50 dark:bg-blue-500/20'
                              : 'hover:bg-white dark:hover:bg-[#181e2c]'
                          }`}
                        >
                          <ItemSprite itemId={it.id} sizeClass="w-7 h-7" />
                          <div className="min-w-0 flex-1">
                            <div className="truncate text-xs font-medium text-slate-900 dark:text-white">
                              {it.name}
                            </div>
                            <div className="truncate font-mono text-[10px] text-slate-500 dark:text-slate-400">
                              {it.typeA} · {it.id}
                            </div>
                          </div>
                        </button>
                      );
                    })}
                    {!(itemSearchQuery || itemSearchInput).trim() && filteredItems.length > itemPickerLimit && (
                      <button
                        type="button"
                        onClick={() => setItemPickerLimit(filteredItems.length)}
                        className="mt-1 w-full rounded-md border border-dashed border-slate-300 py-1.5 text-center text-[11px] font-semibold text-blue-600 hover:bg-white dark:border-[#2e3548] dark:text-blue-400 dark:hover:bg-[#181e2c]"
                      >
                        Show all {filteredItems.length} items ({filteredItems.length - itemPickerLimit} more)
                      </button>
                    )}
                  </>
                )}
              </div>

              {modalSupportsQty && (
                <label className="mt-3 block">
                  <div className="mb-1 flex items-center justify-between text-xs text-slate-500">
                    <span>Quantity</span>
                    {!experimentalMode &&
                      (getItemMeta(pickItemId)?.maxStack === 1 ||
                        ['Weapon', 'Armor', 'Accessory', 'Tool', 'Armor_Head', 'Armor_Body', 'Shield', 'Glider', 'SphereModule'].includes(
                          getItemMeta(pickItemId)?.typeA ?? '',
                        )) && (
                        <span className="text-[10px] text-amber-600 dark:text-amber-400">
                          Vanilla limit: 1 (Experimental off)
                        </span>
                      )}
                  </div>
                  <input
                    type="number"
                    min={1}
                    max={
                      !experimentalMode &&
                      (getItemMeta(pickItemId)?.maxStack === 1 ||
                        ['Weapon', 'Armor', 'Accessory', 'Tool', 'Armor_Head', 'Armor_Body', 'Shield', 'Glider', 'SphereModule'].includes(
                          getItemMeta(pickItemId)?.typeA ?? '',
                        ))
                        ? 1
                        : 999999999
                    }
                    disabled={
                      !experimentalMode &&
                      (getItemMeta(pickItemId)?.maxStack === 1 ||
                        ['Weapon', 'Armor', 'Accessory', 'Tool', 'Armor_Head', 'Armor_Body', 'Shield', 'Glider', 'SphereModule'].includes(
                          getItemMeta(pickItemId)?.typeA ?? '',
                        ))
                    }
                    value={
                      !experimentalMode &&
                      (getItemMeta(pickItemId)?.maxStack === 1 ||
                        ['Weapon', 'Armor', 'Accessory', 'Tool', 'Armor_Head', 'Armor_Body', 'Shield', 'Glider', 'SphereModule'].includes(
                          getItemMeta(pickItemId)?.typeA ?? '',
                        ))
                        ? 1
                        : pickQty
                    }
                    onChange={(e) => {
                      const nonStack =
                        !experimentalMode &&
                        (getItemMeta(pickItemId)?.maxStack === 1 ||
                          ['Weapon', 'Armor', 'Accessory', 'Tool', 'Armor_Head', 'Armor_Body', 'Shield', 'Glider', 'SphereModule'].includes(
                            getItemMeta(pickItemId)?.typeA ?? '',
                          ));
                      setPickQty(nonStack ? 1 : Math.max(1, Number(e.target.value) || 1));
                    }}
                    className="h-9 w-full rounded-md border border-slate-300 bg-white px-3 font-mono text-xs tabular-nums text-slate-900 disabled:opacity-60 dark:border-[#2a3142] dark:bg-[#181d29] dark:text-slate-100"
                  />
                </label>
              )}

              <label className="mt-2.5 block">
                <span className="mb-1 block text-[11px] text-slate-500">Raw Item ID (editable for custom/unmapped IDs)</span>
                <input
                  type="text"
                  value={pickItemId}
                  onChange={(e) => setPickItemId(e.target.value)}
                  className="h-8 w-full rounded-md border border-slate-300 bg-white px-2.5 font-mono text-[11px] text-slate-900 dark:border-[#2a3142] dark:bg-[#181d29] dark:text-slate-100"
                />
              </label>
            </div>

            {/* Pinned Footer */}
            <div className="flex shrink-0 items-center justify-between border-t border-slate-200 bg-slate-50/90 px-5 py-3 dark:border-[#232938] dark:bg-[#0e121a]/95">
              <button
                type="button"
                onClick={clearTargetEditor}
                className="inline-flex h-8 items-center gap-1 rounded-md border border-rose-500/40 px-3 text-xs font-medium text-rose-500 hover:bg-rose-500/10"
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span>Clear</span>
              </button>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setEditingTarget(null)}
                  className="h-8 rounded-md border border-slate-300 px-3 text-xs dark:border-[#2a3142] dark:text-slate-300"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={saveTargetEditor}
                  className="h-8 rounded-md bg-blue-600 px-4 text-xs font-semibold text-white hover:bg-blue-500 dark:bg-blue-500"
                >
                  Save
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
