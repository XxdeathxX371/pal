import { useMemo, useState } from 'react';
import {
  ArrowRightLeft,
  ArrowUpDown,
  BookOpen,
  Check,
  CheckSquare,
  ClipboardPaste,
  Heart,
  Home,
  Layers,
  LayoutGrid,
  List,
  ListChecks,
  Plus,
  Scale,
  Search,
  SlidersHorizontal,
  Sparkles,
  SquarePlus,
  Trash2,
  X,
  Zap,
} from 'lucide-react';
import { BADGE_ICONS, getEntityMeta, PASSIVE_MAP, WORK_META } from '../../assets/entities';
import { BASE_SQUAD_PRESETS } from '../../data/palworldData';
import type {
  ActiveSkillPreset,
  BaseScopedApplyOptions,
  BulkEditOptions,
  BulkGrantCategory,
  BulkGrantOptions,
  GuildInfo,
  MultiSelectAddEntry,
  MultiSelectAddOptions,
  PalInstance,
  PassivePreset,
  WorkKey,
} from '../../types/palstudio';
import { resolveEntityAsset } from '../../utils/assetResolver';
import { AssetStatusBadge } from '../CatalogIntegrityUI';
import {
  AddPalModal,
  BulkAddPalsModal,
  BulkEditPalsModal,
  ELEMENT_FILTER_OPTIONS,
  getElementSearchAliases,
  matchesElementFilter,
  MultiSelectAddPalsModal,
} from '../PalModals';
import { LivingPaldeckModal, PalCompareModal, PalShareImportModal } from '../PowerModals';
import { ElementIcon, EntitySprite } from '../Sprites';

type PalSortKey = 'slot' | 'level_desc' | 'level_asc' | 'iv_desc' | 'paldeck' | 'name' | 'rank_desc' | 'special';

interface PalboxTabProps {
  pals: PalInstance[];
  palboxCapacity: number;
  experimentalMode?: boolean;
  bases: GuildInfo['bases'];
  passivePresets: PassivePreset[];
  activePresets: ActiveSkillPreset[];
  onUpsertPassivePreset: (preset: PassivePreset) => void;
  onDeletePassivePreset: (id: string) => void;
  onResetPassivePresets: () => void;
  onUpsertActivePreset: (preset: ActiveSkillPreset) => void;
  onDeleteActivePreset: (id: string) => void;
  onResetActivePresets: () => void;
  onSelectPal: (uid: string) => void;
  onAddPal: (
    entityId: string,
    nickname: string,
    slotIndex: number | null,
    target?: { container: 'party' | 'palbox' | 'base'; baseIndex?: number },
  ) => void;
  onAddMultiplePals: (entries: MultiSelectAddEntry[], options: MultiSelectAddOptions) => void;
  onBulkGrant: (category: BulkGrantCategory, options: BulkGrantOptions) => void;
  onBulkEdit: (uids: string[], options: BulkEditOptions) => void;
  onExpandPalbox: () => void;
  onTransferPals: (
    uids: string[],
    target: 'party' | 'palbox' | 'base' | 'global' | 'dimension',
    mode: 'copy' | 'move',
    baseIndex?: number,
  ) => void;
  onDeployBaseSquad: (
    baseIndex: number,
    squadId: string,
    passivePresetId: string,
    toggles: Pick<BaseScopedApplyOptions, 'setLucky' | 'setAlpha' | 'setAwakened' | 'maxLevel' | 'maxWork'>,
  ) => void;
  onApplyBasePresetAndToggles: (options: BaseScopedApplyOptions) => void;
  onMaxAllBaseWorkers: (
    baseIndex: number,
    toggles: Pick<BaseScopedApplyOptions, 'setLucky' | 'setAlpha' | 'setAwakened'>,
  ) => void;
  onToggleBaseWorkerFlag: (
    uid: string,
    flag: 'lucky' | 'alpha' | 'awakened' | 'max_work' | 'heal',
  ) => void;
  onBulkHeal: (uids: string[]) => void;
  onBulkDelete: (uids: string[]) => void;
  onImportSharedPals?: (pals: PalInstance[]) => void;
  onAddMissingSpecies?: (entityIds: string[]) => void;
}

export function PalboxTab({
  pals,
  palboxCapacity,
  experimentalMode = false,
  bases,
  passivePresets,
  activePresets,
  onUpsertPassivePreset,
  onDeletePassivePreset,
  onResetPassivePresets,
  onUpsertActivePreset,
  onDeleteActivePreset,
  onResetActivePresets,
  onSelectPal,
  onAddPal,
  onAddMultiplePals,
  onBulkGrant,
  onBulkEdit,
  onExpandPalbox,
  onTransferPals,
  onDeployBaseSquad,
  onApplyBasePresetAndToggles,
  onMaxAllBaseWorkers,
  onToggleBaseWorkerFlag,
  onBulkHeal,
  onBulkDelete,
  onImportSharedPals,
  onAddMissingSpecies,
}: PalboxTabProps) {
  const [boxView, setBoxView] = useState<'palbox' | 'base'>('palbox');
  const [activeBaseIndex, setActiveBaseIndex] = useState<number>(1);
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('list');
  const [search, setSearch] = useState('');
  const [elementFilter, setElementFilter] = useState('All');
  const [genderFilter, setGenderFilter] = useState<'All' | 'Male' | 'Female'>('All');
  const [passiveFilter, setPassiveFilter] = useState('All');
  const [traitFilter, setTraitFilter] = useState<'none' | 'alpha' | 'lucky' | 'awakened' | 'maxiv' | 'star4' | 'work10'>('none');
  const [sortBy, setSortBy] = useState<PalSortKey>('slot');
  const [transferMode, setTransferMode] = useState<'copy' | 'move'>('copy');
  const [selectedUids, setSelectedUids] = useState<Set<string>>(new Set());
  const [addModalTarget, setAddModalTarget] = useState<{
    slot: number | null;
    container: 'party' | 'palbox' | 'base';
    baseIndex?: number;
  } | null>(null);
  const [multiAddOpen, setMultiAddOpen] = useState(false);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkEditOpen, setBulkEditOpen] = useState(false);
  const [compareOpen, setCompareOpen] = useState(false);
  const [paldeckOpen, setPaldeckOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [dragOverPartySlot, setDragOverPartySlot] = useState<number | null>(null);

  const [selectedSquadId, setSelectedSquadId] = useState<string>(
    BASE_SQUAD_PRESETS[0]?.id ?? 'ranch_farm_squad',
  );
  const [basePassiveId, setBasePassiveId] = useState<string>(
    BASE_SQUAD_PRESETS[0]?.recommendedPassivePresetId ?? 'ranch_farmer',
  );
  const [baseMaxLevel, setBaseMaxLevel] = useState(true);
  const [baseMaxWork, setBaseMaxWork] = useState(true);
  const [baseLucky, setBaseLucky] = useState<'keep' | 'on' | 'off'>('keep');
  const [baseAlpha, setBaseAlpha] = useState<'keep' | 'on' | 'off'>('keep');
  const [baseAwakened, setBaseAwakened] = useState<'keep' | 'on' | 'off'>('keep');

  const partyPals = useMemo(
    () => pals.filter((p) => p.container === 'party').sort((a, b) => a.slotIndex - b.slotIndex),
    [pals],
  );
  const palboxPals = useMemo(() => pals.filter((p) => p.container === 'palbox'), [pals]);
  const palboxBySlot = useMemo(
    () => new Map(palboxPals.map((p) => [p.slotIndex, p])),
    [palboxPals],
  );

  const basePals = useMemo(
    () =>
      pals
        .filter((p) => p.container === 'base' && (p.baseIndex ?? 1) === activeBaseIndex)
        .sort((a, b) => a.slotIndex - b.slotIndex),
    [pals, activeBaseIndex],
  );
  const baseBySlot = useMemo(() => new Map(basePals.map((p) => [p.slotIndex, p])), [basePals]);

  const baseWorkSummary = useMemo(() => {
    const totals: Partial<Record<WorkKey, number>> = {};
    for (const p of basePals) {
      const meta = getEntityMeta(p.entityId);
      for (const w of WORK_META) {
        const val = p.workOverrides[w.key] ?? meta.work[w.key] ?? 0;
        if (val > 0) totals[w.key] = (totals[w.key] ?? 0) + val;
      }
    }
    return totals;
  }, [basePals]);

  const equippedPassiveOptions = useMemo(() => {
    const ids = new Set<string>();
    for (const p of palboxPals) {
      for (const pid of p.passives) {
        if (pid) ids.add(pid);
      }
    }
    return [...ids]
      .map((id) => ({ id, name: PASSIVE_MAP[id]?.name || id }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [palboxPals]);

  const filteredPalbox = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = palboxPals.filter((p) => {
      const meta = getEntityMeta(p.entityId);
      if (!matchesElementFilter(meta.elements, elementFilter)) return false;
      if (genderFilter !== 'All' && p.gender !== genderFilter) return false;
      if (passiveFilter !== 'All' && !p.passives.includes(passiveFilter)) return false;
      if (traitFilter === 'alpha' && !p.isAlpha) return false;
      if (traitFilter === 'lucky' && !p.isLucky) return false;
      if (traitFilter === 'awakened' && !p.isAwakened) return false;
      if (traitFilter === 'maxiv' && (p.ivs.hp < 100 || p.ivs.attack < 100 || p.ivs.defense < 100)) return false;
      if (traitFilter === 'star4' && p.rank < 4) return false;
      if (traitFilter === 'work10' && !Object.values(p.workOverrides).some((v) => (v ?? 0) >= 10)) return false;
      if (q) {
        const passiveText = p.passives
          .map((pid) => `${pid} ${PASSIVE_MAP[pid]?.name || ''}`)
          .join(' ');
        const haystack = `${p.nickname} ${meta.name} ${meta.id} ${meta.paldeckId} ${getElementSearchAliases(meta.elements)} ${passiveText}`.toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });

    if (sortBy === 'slot') return [...list].sort((a, b) => a.slotIndex - b.slotIndex);
    if (sortBy === 'level_desc') return [...list].sort((a, b) => b.level - a.level || b.rank - a.rank);
    if (sortBy === 'level_asc') return [...list].sort((a, b) => a.level - b.level);
    if (sortBy === 'rank_desc') return [...list].sort((a, b) => b.rank - a.rank || b.level - a.level);
    if (sortBy === 'iv_desc') {
      return [...list].sort((a, b) => {
        const ivA = a.ivs.hp + a.ivs.attack + a.ivs.defense;
        const ivB = b.ivs.hp + b.ivs.attack + b.ivs.defense;
        return ivB - ivA || b.level - a.level;
      });
    }
    if (sortBy === 'name') {
      return [...list].sort((a, b) =>
        (a.nickname || getEntityMeta(a.entityId).name).localeCompare(
          b.nickname || getEntityMeta(b.entityId).name,
        ),
      );
    }
    if (sortBy === 'paldeck') {
      return [...list].sort((a, b) => {
        const da = getEntityMeta(a.entityId).deckNum;
        const db = getEntityMeta(b.entityId).deckNum;
        return (da > 0 ? da : 9000) - (db > 0 ? db : 9000);
      });
    }
    if (sortBy === 'special') {
      return [...list].sort(
        (a, b) =>
          (b.isAwakened ? 4 : 0) +
          (b.isAlpha ? 2 : 0) +
          (b.isLucky ? 1 : 0) -
          ((a.isAwakened ? 4 : 0) + (a.isAlpha ? 2 : 0) + (a.isLucky ? 1 : 0)),
      );
    }
    return list;
  }, [palboxPals, search, elementFilter, genderFilter, passiveFilter, traitFilter, sortBy]);

  function selectAllCurrentView() {
    const pool = boxView === 'base' ? basePals : filteredPalbox;
    if (pool.length > 0 && pool.every((p) => selectedUids.has(p.uid))) {
      setSelectedUids(new Set());
    } else {
      setSelectedUids(new Set(pool.map((p) => p.uid)));
    }
  }

  function selectAllBoth() {
    const both = pals.filter(
      (p) => p.container === 'palbox' || p.container === 'party' || p.container === 'base',
    );
    if (selectedUids.size === both.length && both.length > 0) {
      setSelectedUids(new Set());
    } else {
      setSelectedUids(new Set(both.map((p) => p.uid)));
    }
  }

  function toggleUid(uid: string) {
    setSelectedUids((prev) => {
      const next = new Set(prev);
      if (next.has(uid)) next.delete(uid);
      else next.add(uid);
      return next;
    });
  }

  const activePool = boxView === 'base' ? basePals : filteredPalbox;
  const exportTargets =
    selectedUids.size > 0 ? [...selectedUids] : activePool.map((p) => p.uid);

  function invertCurrentViewSelection() {
    const pool = boxView === 'base' ? basePals : filteredPalbox;
    setSelectedUids((prev) => {
      const next = new Set(prev);
      for (const p of pool) {
        if (next.has(p.uid)) next.delete(p.uid);
        else next.add(p.uid);
      }
      return next;
    });
  }

  function runQuickBulk(patch: Partial<BulkEditOptions>) {
    if (selectedUids.size === 0) return;
    onBulkEdit([...selectedUids], {
      applyPassives: false,
      passivePresetId: null,
      applyActiveSkills: false,
      activeSkillPresetId: null,
      setAwakened: 'keep',
      setAlpha: 'keep',
      setLucky: 'keep',
      includeLuckyPassive: false,
      maxLevel: false,
      maxBond: false,
      maxWork: false,
      ...patch,
    });
  }

  const maxVisibleListSlots = Math.max(24, palboxPals.length + 6);
  const availableSlots = Math.max(0, palboxCapacity - palboxPals.length);
  const availablePartySlots = Math.max(0, 5 - partyPals.length);
  const availableBaseSlots: Record<number, number> = {
    1: Math.max(0, 20 - pals.filter((p) => p.container === 'base' && (p.baseIndex ?? 1) === 1).length),
    2: Math.max(0, 20 - pals.filter((p) => p.container === 'base' && (p.baseIndex ?? 1) === 2).length),
    3: Math.max(0, 20 - pals.filter((p) => p.container === 'base' && (p.baseIndex ?? 1) === 3).length),
  };
  const hasActiveFilter =
    Boolean(search.trim()) ||
    elementFilter !== 'All' ||
    genderFilter !== 'All' ||
    passiveFilter !== 'All' ||
    traitFilter !== 'none';
  const isSortedOrFiltered = hasActiveFilter || sortBy !== 'slot';

  const activeBaseInfo = bases[activeBaseIndex - 1] ?? {
    id: `base-${activeBaseIndex}`,
    name: `Base Camp #${activeBaseIndex}`,
    region: 'Palpagos Islands',
    workerSlots: 20,
    level: 20,
  };
  const selectedSquad = BASE_SQUAD_PRESETS.find((s) => s.id === selectedSquadId) ?? BASE_SQUAD_PRESETS[0];

  const renderTriToggle = (
    label: string,
    val: 'keep' | 'on' | 'off',
    onChange: (v: 'keep' | 'on' | 'off') => void,
    accent: string,
  ) => (
    <div className="flex items-center justify-between gap-1.5 rounded-md border border-slate-200 bg-white px-2 py-1 dark:border-[#2a3142] dark:bg-[#11151e]">
      <span className="text-[11px] font-semibold text-slate-700 dark:text-slate-200">{label}</span>
      <div className="flex items-center rounded bg-slate-100 p-0.5 text-[10px] font-semibold dark:bg-[#171c28]">
        {(['keep', 'on', 'off'] as const).map((opt) => (
          <button
            key={opt}
            type="button"
            onClick={() => onChange(opt)}
            className={`rounded px-1.5 py-0.5 uppercase transition-colors ${
              val === opt
                ? opt === 'on'
                  ? `${accent} text-white`
                  : opt === 'off'
                    ? 'bg-rose-600 text-white'
                    : 'bg-white text-slate-900 shadow-sm dark:bg-[#262e40] dark:text-white'
                : 'text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
            }`}
          >
            {opt}
          </button>
        ))}
      </div>
    </div>
  );

  function renderPalRow(p: PalInstance) {
    const meta = getEntityMeta(p.entityId);
    const isChecked = selectedUids.has(p.uid);
    return (
      <div
        key={p.uid}
        className={`flex items-center gap-3 rounded-lg border px-3 py-2 transition-colors ${
          isChecked
            ? 'border-blue-500 bg-blue-500/12'
            : 'border-slate-200 bg-slate-50 hover:border-blue-500/70 dark:border-[#242a3a] dark:bg-[#171b26] dark:hover:border-blue-400/70'
        }`}
      >
        <button
          type="button"
          aria-label={`Select ${p.nickname || meta.name}`}
          onClick={() => toggleUid(p.uid)}
          className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border transition-colors ${
            isChecked
              ? 'border-blue-500 bg-blue-600 text-white'
              : 'border-slate-300 bg-white/70 text-transparent dark:border-[#343c52] dark:bg-[#171c28]'
          }`}
        >
          <Check className="h-3 w-3" />
        </button>
        <button
          type="button"
          onClick={() => onSelectPal(p.uid)}
          className="flex min-w-0 flex-1 items-center gap-3 text-left"
        >
          <EntitySprite entityId={p.entityId} sizeClass="w-11 h-11" />
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              <span className="truncate text-sm font-semibold text-slate-900 dark:text-white">
                {p.nickname || meta.name}
              </span>
              {p.isAlpha && <img src={BADGE_ICONS.alpha} alt="Alpha" className="h-3.5 w-3.5" />}
              {p.isLucky && <img src={BADGE_ICONS.lucky} alt="Lucky" className="h-3.5 w-3.5" />}
              {p.isAwakened && <Sparkles className="h-3.5 w-3.5 text-fuchsia-400" />}
              {meta.elements.map((el) => (
                <ElementIcon key={el} element={el} sizeClass="w-3.5 h-3.5" />
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
              <span>Lvl {p.level}</span>
              <span className="truncate text-[10px] opacity-80">{p.entityId}</span>
              <AssetStatusBadge status={resolveEntityAsset(p.entityId).status} compact />
              <span className={p.gender === 'Male' ? 'text-sky-400' : 'text-pink-400'}>
                {p.gender === 'Male' ? '♂' : '♀'}
              </span>
              <span>{meta.paldeckId}</span>
            </div>
          </div>
          <div className="hidden shrink-0 items-center gap-2 font-mono text-[11px] tabular-nums text-slate-500 sm:flex">
            {(() => {
              const avgIv = Math.round((p.ivs.hp + p.ivs.attack + p.ivs.defense) / 3);
              const passiveCount = p.passives.filter(Boolean).length;
              return (
                <>
                  <span
                    className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold ${
                      avgIv >= 95
                        ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-300'
                        : 'border-slate-200 bg-white/70 text-slate-500 dark:border-[#2a3142] dark:bg-[#121620] dark:text-slate-400'
                    }`}
                  >
                    IV {avgIv}
                  </span>
                  <span className="rounded border border-slate-200 bg-white/70 px-1.5 py-0.5 text-[10px] text-slate-500 dark:border-[#2a3142] dark:bg-[#121620] dark:text-slate-400">
                    {passiveCount}/4P
                  </span>
                  <span>{p.rank}★</span>
                </>
              );
            })()}
          </div>
        </button>
      </div>
    );
  }

  return (
    <div className="grid gap-4 lg:grid-cols-[auto_250px_1fr]">
      {/* Quick-action icon rail */}
      <div className="flex flex-row gap-1.5 rounded-xl border border-slate-200 bg-white/95 p-1.5 dark:border-[#232938] dark:bg-[#11151e]/95 lg:flex-col">
        <button
          type="button"
          onClick={() =>
            setAddModalTarget({
              slot: null,
              container: boxView === 'base' ? 'base' : 'palbox',
              baseIndex: activeBaseIndex,
            })
          }
          title={boxView === 'base' ? `Add a new Pal to Base #${activeBaseIndex}` : 'Add a new Pal to your Palbox'}
          className="flex h-8 w-8 items-center justify-center rounded-md text-slate-600 hover:bg-blue-500/15 hover:text-blue-500 dark:text-slate-300"
        >
          <Plus className="h-4 w-4" />
        </button>
        <button
          type="button"
          onClick={() => setMultiAddOpen(true)}
          title="Add multiple selected Pals"
          className="flex h-8 w-8 items-center justify-center rounded-md text-slate-600 hover:bg-emerald-500/15 hover:text-emerald-500 dark:text-slate-300"
        >
          <ListChecks className="h-4 w-4" />
        </button>
        <button
          type="button"
          onClick={() => setBulkOpen(true)}
          title="Add all Pals to Palbox"
          className="flex h-8 w-8 items-center justify-center rounded-md text-slate-600 hover:bg-purple-500/15 hover:text-purple-400 dark:text-slate-300"
        >
          <SquarePlus className="h-4 w-4" />
        </button>
        <button
          type="button"
          onClick={selectAllCurrentView}
          title="Select all in current view"
          className="flex h-8 w-8 items-center justify-center rounded-md text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-[#1c2231]"
        >
          <CheckSquare className="h-4 w-4" />
        </button>
        <button
          type="button"
          onClick={selectAllBoth}
          title="Select all in Party + Base + Palbox"
          className="flex h-8 w-8 items-center justify-center rounded-md text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-[#1c2231]"
        >
          <Layers className="h-4 w-4" />
        </button>
        {selectedUids.size > 0 && (
          <>
            <button
              type="button"
              onClick={() => setBulkEditOpen(true)}
              title={`Bulk Edit selected (${selectedUids.size})`}
              className="flex h-8 w-8 items-center justify-center rounded-md bg-blue-500/15 text-blue-500 hover:bg-blue-500/25"
            >
              <SlidersHorizontal className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => setSelectedUids(new Set())}
              title="Clear selection"
              className="flex h-8 w-8 items-center justify-center rounded-md text-slate-500 hover:bg-slate-100 dark:hover:bg-[#1c2231]"
            >
              <X className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => onBulkHeal([...selectedUids])}
              title={`Heal selected (${selectedUids.size})`}
              className="flex h-8 w-8 items-center justify-center rounded-md text-emerald-500 hover:bg-emerald-500/15"
            >
              <Heart className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => {
                onBulkDelete([...selectedUids]);
                setSelectedUids(new Set());
              }}
              title={`Delete selected (${selectedUids.size})`}
              className="flex h-8 w-8 items-center justify-center rounded-md text-rose-500 hover:bg-rose-500/15"
            >
              <Trash2 className="h-4 w-4" />
            </button>
          </>
        )}
      </div>

      {/* Left Party column (5 slots with swap/send to Palbox) */}
      <div className="rounded-xl border border-slate-200 bg-white/95 p-3.5 dark:border-[#232938] dark:bg-[#11151e]/95">
        <div className="mb-3 flex items-center justify-between">
          <h3 className="font-display text-base font-bold text-slate-900 dark:text-white">Party</h3>
          <span className="font-mono text-[11px] tabular-nums text-slate-500">
            {partyPals.length}/5
          </span>
        </div>
        <div className="space-y-2">
          {[0, 1, 2, 3, 4].map((slotIdx) => {
            const p = partyPals.find((item) => item.slotIndex === slotIdx);
            const meta = p ? getEntityMeta(p.entityId) : null;
            return (
              <div
                key={slotIdx}
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragOverPartySlot(slotIdx);
                }}
                onDragLeave={() => setDragOverPartySlot((prev) => (prev === slotIdx ? null : prev))}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragOverPartySlot(null);
                  const uid = e.dataTransfer.getData('text/plain');
                  if (uid) onTransferPals([uid], 'party', 'move');
                }}
                className={`flex h-16 items-center gap-2 rounded-lg border px-2.5 transition-colors ${
                  dragOverPartySlot === slotIdx
                    ? 'border-blue-500 bg-blue-500/15 ring-1 ring-blue-500/50'
                    : 'border-slate-200 bg-slate-50 hover:border-purple-500/80 dark:border-[#2a3142] dark:bg-[#151924] dark:hover:border-purple-400/80'
                }`}
              >
                {p && meta ? (
                  <>
                    <button
                      type="button"
                      onClick={() => onSelectPal(p.uid)}
                      className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                    >
                      <EntitySprite entityId={p.entityId} sizeClass="w-10 h-10" />
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-xs font-semibold text-slate-900 dark:text-white">
                          {p.nickname || meta.name}
                        </div>
                        <div className="flex items-center gap-1 font-mono text-[10px] tabular-nums text-slate-500 dark:text-slate-400">
                          <span>Lvl {p.level}</span>
                          <span>·</span>
                          <span className={p.gender === 'Male' ? 'text-sky-400' : 'text-pink-400'}>
                            {p.gender === 'Male' ? '♂' : '♀'}
                          </span>
                        </div>
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => onTransferPals([p.uid], 'palbox', 'move')}
                      title="Move to Palbox"
                      className="flex h-6 w-6 shrink-0 items-center justify-center rounded border border-slate-300 text-slate-500 hover:border-blue-500 hover:text-blue-500 dark:border-[#2d3548] dark:text-slate-400"
                    >
                      <ArrowRightLeft className="h-3 w-3" />
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      if (selectedUids.size > 0) {
                        onTransferPals([[...selectedUids][0]], 'party', 'move');
                        setSelectedUids(new Set());
                      } else {
                        setAddModalTarget({ slot: slotIdx, container: 'party' });
                      }
                    }}
                    className="flex h-full w-full items-center justify-between text-xs text-slate-400 hover:text-blue-500 dark:text-slate-600"
                  >
                    <span>Empty</span>
                    {selectedUids.size > 0 && (
                      <span className="text-[10px] font-semibold text-blue-500">Move Here</span>
                    )}
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Main Right Panel: Switch between Palbox Storage & Base Palbox */}
      <div className="min-w-0 rounded-xl border border-slate-200 bg-white/95 p-4 dark:border-[#232938] dark:bg-[#11151e]/95">
        {/* Top Mode Tabs + Actions */}
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3 dark:border-[#232938]">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                setBoxView('palbox');
                setSelectedUids(new Set());
              }}
              className={`inline-flex h-8 items-center gap-1.5 rounded-md px-3 text-xs font-semibold transition-colors ${
                boxView === 'palbox'
                  ? 'bg-blue-600 text-white dark:bg-blue-500'
                  : 'border border-slate-300 bg-slate-50 text-slate-700 hover:bg-slate-100 dark:border-[#2d3548] dark:bg-[#171c28] dark:text-slate-300'
              }`}
            >
              <span>Palbox Storage</span>
              <span className="font-mono text-[10px] opacity-85">
                ({palboxPals.length}/{palboxCapacity})
              </span>
            </button>
            <button
              type="button"
              onClick={() => {
                setBoxView('base');
                setSelectedUids(new Set());
              }}
              className={`inline-flex h-8 items-center gap-1.5 rounded-md px-3 text-xs font-semibold transition-colors ${
                boxView === 'base'
                  ? 'bg-emerald-600 text-white dark:bg-emerald-500'
                  : 'border border-slate-300 bg-slate-50 text-slate-700 hover:bg-slate-100 dark:border-[#2d3548] dark:bg-[#171c28] dark:text-slate-300'
              }`}
            >
              <Home className="h-3.5 w-3.5" />
              <span>Base Palbox</span>
              <span className="font-mono text-[10px] opacity-85">
                ({basePals.length}/20)
              </span>
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {/* Copy vs Move toggle */}
            <div className="flex items-center rounded-md border border-slate-300 bg-slate-50 p-0.5 text-[10px] font-semibold dark:border-[#2d3548] dark:bg-[#171c28]">
              {(['copy', 'move'] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setTransferMode(m)}
                  className={`rounded px-2 py-1 uppercase transition-colors ${
                    transferMode === m
                      ? 'bg-slate-900 text-white dark:bg-blue-500'
                      : 'text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
                  }`}
                >
                  {m}
                </button>
              ))}
            </div>

            {selectedUids.size === 2 && (
              <button
                type="button"
                onClick={() => setCompareOpen(true)}
                className="inline-flex h-8 items-center gap-1 rounded-md border border-emerald-500/45 bg-emerald-500/15 px-2.5 text-[11px] font-semibold text-emerald-700 hover:bg-emerald-500/25 dark:text-emerald-300"
              >
                <Scale className="h-3 w-3" />
                <span>Compare (2)</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setPaldeckOpen(true)}
              title="Open Living Paldeck Tracker"
              className="inline-flex h-8 items-center gap-1 rounded-md border border-slate-300 bg-slate-50 px-2.5 text-[11px] font-semibold text-slate-700 hover:border-emerald-500 hover:text-emerald-600 dark:border-[#2d3548] dark:bg-[#171c28] dark:text-slate-200"
            >
              <BookOpen className="h-3 w-3" />
              <span>Paldeck</span>
            </button>
            {onImportSharedPals && (
              <button
                type="button"
                onClick={() => setShareOpen(true)}
                title="Import Pal / Squad JSON"
                className="inline-flex h-8 items-center gap-1 rounded-md border border-slate-300 bg-slate-50 px-2.5 text-[11px] font-semibold text-slate-700 hover:border-blue-500 hover:text-blue-600 dark:border-[#2d3548] dark:bg-[#171c28] dark:text-slate-200"
              >
                <ClipboardPaste className="h-3 w-3" />
                <span>Import</span>
              </button>
            )}
            {selectedUids.size > 0 && (
              <button
                type="button"
                onClick={() => setBulkEditOpen(true)}
                className="inline-flex h-8 items-center gap-1 rounded-md border border-blue-500/45 bg-blue-500/15 px-2.5 text-[11px] font-semibold text-blue-600 hover:bg-blue-500/25 dark:text-blue-300"
              >
                <SlidersHorizontal className="h-3 w-3" />
                <span>Bulk Edit ({selectedUids.size})</span>
              </button>
            )}

            {boxView === 'palbox' ? (
              <button
                type="button"
                disabled={exportTargets.length === 0}
                onClick={() => {
                  onTransferPals(exportTargets, 'base', transferMode, activeBaseIndex);
                  if (transferMode === 'move') setSelectedUids(new Set());
                }}
                className="inline-flex h-8 items-center gap-1 rounded-md bg-emerald-600 px-2.5 text-[11px] font-semibold text-white hover:bg-emerald-500 disabled:opacity-40"
              >
                <Home className="h-3 w-3" />
                <span>
                  {transferMode === 'move' ? 'Deploy' : 'Copy'} {selectedUids.size > 0 ? `(${selectedUids.size})` : ''} → Base #{activeBaseIndex}
                </span>
              </button>
            ) : (
              <button
                type="button"
                disabled={exportTargets.length === 0}
                onClick={() => {
                  onTransferPals(exportTargets, 'palbox', 'move');
                  setSelectedUids(new Set());
                }}
                className="inline-flex h-8 items-center gap-1 rounded-md bg-blue-600 px-2.5 text-[11px] font-semibold text-white hover:bg-blue-500 disabled:opacity-40"
              >
                <ArrowRightLeft className="h-3 w-3" />
                <span>Recall {selectedUids.size > 0 ? `(${selectedUids.size})` : 'All'} → Palbox</span>
              </button>
            )}

            <button
              type="button"
              disabled={exportTargets.length === 0}
              onClick={() => {
                onTransferPals(exportTargets, 'global', transferMode);
                if (transferMode === 'move') setSelectedUids(new Set());
              }}
              className="inline-flex h-8 items-center gap-1 rounded-md bg-blue-600 px-2.5 text-[11px] font-semibold text-white hover:bg-blue-500 disabled:opacity-40 dark:bg-blue-500"
            >
              <ArrowRightLeft className="h-3 w-3" />
              <span>
                {transferMode === 'move' ? 'Move' : 'Export'} {selectedUids.size > 0 ? `(${selectedUids.size})` : 'All'} → Global
              </span>
            </button>
            <button
              type="button"
              disabled={exportTargets.length === 0}
              onClick={() => {
                onTransferPals(exportTargets, 'dimension', transferMode);
                if (transferMode === 'move') setSelectedUids(new Set());
              }}
              className="inline-flex h-8 items-center gap-1 rounded-md bg-purple-600 px-2.5 text-[11px] font-semibold text-white hover:bg-purple-500 disabled:opacity-40 dark:bg-purple-500"
            >
              <ArrowRightLeft className="h-3 w-3" />
              <span>
                {transferMode === 'move' ? 'Move' : 'Export'} {selectedUids.size > 0 ? `(${selectedUids.size})` : 'All'} → Dimension
              </span>
            </button>
          </div>
        </div>

        {/* Inline Bulk Quick-Actions Bar when one or more Pals are selected */}
        {selectedUids.size > 0 && (
          <div className="mb-3 flex flex-wrap items-center gap-1.5 rounded-lg border border-blue-500/40 bg-blue-500/10 px-3 py-2 text-[11px]">
            <span className="mr-1 font-mono font-bold tabular-nums text-blue-700 dark:text-blue-300">
              {selectedUids.size} selected
            </span>
            <button
              type="button"
              onClick={() => runQuickBulk({ maxLevel: true })}
              className="inline-flex h-6 items-center gap-1 rounded bg-blue-600 px-2 font-semibold text-white hover:bg-blue-500"
            >
              <Zap className="h-3 w-3" />
              Max Lv
            </button>
            <button
              type="button"
              onClick={() => runQuickBulk({ maxIvsOnly: true })}
              className="h-6 rounded border border-emerald-500/45 bg-emerald-500/15 px-2 font-semibold text-emerald-700 hover:bg-emerald-500/25 dark:text-emerald-300"
            >
              IV 100
            </button>
            <button
              type="button"
              onClick={() => runQuickBulk({ maxRankOnly: true })}
              className="h-6 rounded border border-amber-500/45 bg-amber-500/15 px-2 font-semibold text-amber-700 hover:bg-amber-500/25 dark:text-amber-300"
            >
              4★
            </button>
            <button
              type="button"
              onClick={() => runQuickBulk({ maxBond: true })}
              className="h-6 rounded border border-pink-500/45 bg-pink-500/15 px-2 font-semibold text-pink-700 hover:bg-pink-500/25 dark:text-pink-300"
            >
              Bond 100
            </button>
            <button
              type="button"
              onClick={() => runQuickBulk({ maxWork: true })}
              className="h-6 rounded border border-cyan-500/45 bg-cyan-500/15 px-2 font-semibold text-cyan-700 hover:bg-cyan-500/25 dark:text-cyan-300"
            >
              Work 10
            </button>
            <button
              type="button"
              onClick={() => runQuickBulk({ setAwakened: 'on' })}
              className="h-6 rounded border border-fuchsia-500/45 bg-fuchsia-500/15 px-2 font-semibold text-fuchsia-700 hover:bg-fuchsia-500/25 dark:text-fuchsia-300"
            >
              Awaken
            </button>
            <button
              type="button"
              onClick={() => runQuickBulk({ setAlpha: 'on' })}
              className="h-6 rounded border border-rose-500/40 bg-rose-500/10 px-2 font-semibold text-rose-700 hover:bg-rose-500/20 dark:text-rose-300"
            >
              Alpha
            </button>
            <button
              type="button"
              onClick={() => runQuickBulk({ setLucky: 'on', includeLuckyPassive: true })}
              className="h-6 rounded border border-yellow-500/45 bg-yellow-500/15 px-2 font-semibold text-yellow-700 hover:bg-yellow-500/25 dark:text-yellow-300"
            >
              Lucky
            </button>
            <button
              type="button"
              onClick={() => onBulkHeal([...selectedUids])}
              className="h-6 rounded border border-slate-300 bg-white/80 px-2 font-semibold text-slate-700 hover:bg-white dark:border-[#343c52] dark:bg-[#171c28] dark:text-slate-200"
            >
              Heal
            </button>
            <button
              type="button"
              onClick={() => setBulkEditOpen(true)}
              className="h-6 rounded border border-blue-500/45 bg-white/80 px-2 font-semibold text-blue-700 hover:bg-white dark:border-blue-400/40 dark:bg-[#171c28] dark:text-blue-300"
            >
              More…
            </button>
            <button
              type="button"
              onClick={invertCurrentViewSelection}
              className="h-6 rounded border border-slate-300 bg-white/80 px-2 font-medium text-slate-600 hover:bg-white dark:border-[#343c52] dark:bg-[#171c28] dark:text-slate-300"
            >
              Invert
            </button>
            <button
              type="button"
              onClick={() => setSelectedUids(new Set())}
              className="ml-auto inline-flex h-6 items-center gap-0.5 rounded px-1.5 font-semibold text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white"
            >
              <X className="h-3 w-3" />
              Clear
            </button>
          </div>
        )}

        {boxView === 'palbox' ? (
          <>
            {/* Always-Visible Quick-Filter Search Bar: Search, Element, Passive, Sort, View Switch */}
            <div className="mb-3 space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative min-w-[200px] flex-1">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Quick search name, element, passive, or ID…"
                    className="h-8 w-full rounded-md border border-slate-300 bg-slate-50 pl-8 pr-7 text-xs text-slate-900 focus:border-blue-500 focus:outline-none dark:border-[#2d3548] dark:bg-[#171c28] dark:text-white"
                  />
                  {search && (
                    <button
                      type="button"
                      onClick={() => setSearch('')}
                      aria-label="Clear search"
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:hover:text-white"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  )}
                </div>

                <select
                  aria-label="Filter by element"
                  value={elementFilter}
                  onChange={(e) => setElementFilter(e.target.value)}
                  className="h-8 rounded-md border border-slate-300 bg-slate-50 px-2 text-xs text-slate-700 focus:border-blue-500 focus:outline-none dark:border-[#2d3548] dark:bg-[#171c28] dark:text-slate-200"
                >
                  {ELEMENT_FILTER_OPTIONS.map((el) => (
                    <option key={el.value} value={el.value}>
                      {el.label}
                    </option>
                  ))}
                </select>

                <select
                  aria-label="Filter by passive skill"
                  value={passiveFilter}
                  onChange={(e) => setPassiveFilter(e.target.value)}
                  className="h-8 max-w-[180px] rounded-md border border-slate-300 bg-slate-50 px-2 text-xs text-slate-700 focus:border-blue-500 focus:outline-none dark:border-[#2d3548] dark:bg-[#171c28] dark:text-slate-200"
                >
                  <option value="All">All Passives</option>
                  {equippedPassiveOptions.map((opt) => (
                    <option key={opt.id} value={opt.id}>
                      {opt.name}
                    </option>
                  ))}
                </select>

                <select
                  aria-label="Filter by gender"
                  value={genderFilter}
                  onChange={(e) => setGenderFilter(e.target.value as 'All' | 'Male' | 'Female')}
                  className="h-8 rounded-md border border-slate-300 bg-slate-50 px-2 text-xs text-slate-700 focus:border-blue-500 focus:outline-none dark:border-[#2d3548] dark:bg-[#171c28] dark:text-slate-200"
                >
                  <option value="All">All Genders</option>
                  <option value="Male">♂ Male</option>
                  <option value="Female">♀ Female</option>
                </select>

                <label className="inline-flex h-8 items-center gap-1.5 rounded-md border border-slate-300 bg-slate-50 px-2 text-[11px] font-medium text-slate-700 dark:border-[#2d3548] dark:bg-[#171c28] dark:text-slate-200">
                  <ArrowUpDown className="h-3 w-3 text-slate-400" />
                  <select
                    aria-label="Sort Palbox"
                    value={sortBy}
                    onChange={(e) => setSortBy(e.target.value as PalSortKey)}
                    className="bg-transparent focus:outline-none"
                  >
                    <option value="slot">Slot Order</option>
                    <option value="level_desc">Level: High → Low</option>
                    <option value="level_asc">Level: Low → High</option>
                    <option value="iv_desc">Avg IV: High → Low</option>
                    <option value="paldeck">Paldeck #</option>
                    <option value="name">Name A → Z</option>
                    <option value="rank_desc">Rank ★ High → Low</option>
                    <option value="special">Awakened / Alpha / Lucky</option>
                  </select>
                </label>

                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => setViewMode('grid')}
                    className={`inline-flex h-8 items-center gap-1 rounded-md border px-2.5 text-[11px] font-semibold uppercase tracking-wide ${
                      viewMode === 'grid'
                        ? 'border-blue-500 bg-blue-500/15 text-blue-600 dark:text-blue-300'
                        : 'border-slate-300 text-slate-600 dark:border-[#2d3548] dark:text-slate-300'
                    }`}
                  >
                    <LayoutGrid className="h-3 w-3" />
                    <span>Grid</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setViewMode('list')}
                    className={`inline-flex h-8 items-center gap-1 rounded-md border px-2.5 text-[11px] font-semibold uppercase tracking-wide ${
                      viewMode === 'list'
                        ? 'border-blue-500 bg-blue-500/15 text-blue-600 dark:text-blue-300'
                        : 'border-slate-300 text-slate-600 dark:border-[#2d3548] dark:text-slate-300'
                    }`}
                  >
                    <List className="h-3 w-3" />
                    <span>List</span>
                  </button>
                </div>
              </div>

              {/* Quick Trait Filter Chips */}
              <div className="flex flex-wrap items-center gap-1.5">
                {(
                  [
                    ['alpha', 'Alpha'],
                    ['lucky', 'Lucky'],
                    ['awakened', 'Awakened'],
                    ['maxiv', 'IV 100'],
                    ['star4', '4★'],
                    ['work10', 'Work Lv.10'],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setTraitFilter((prev) => (prev === key ? 'none' : key))}
                    className={`rounded-md border px-2 py-0.5 text-[10px] font-semibold transition-colors ${
                      traitFilter === key
                        ? 'border-blue-500 bg-blue-600 text-white dark:bg-blue-500'
                        : 'border-slate-200 bg-slate-50 text-slate-600 hover:border-blue-400 dark:border-[#262d3f] dark:bg-[#171c28] dark:text-slate-300'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              {(hasActiveFilter || traitFilter !== 'none') && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-blue-500/25 bg-blue-500/8 px-2.5 py-1 text-[11px]">
                  <span className="font-mono tabular-nums text-blue-700 dark:text-blue-300">
                    Showing {filteredPalbox.length} / {palboxPals.length} Pals
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={filteredPalbox.length === 0}
                      onClick={() => setSelectedUids(new Set(filteredPalbox.map((p) => p.uid)))}
                      className="font-semibold text-blue-600 hover:underline disabled:opacity-40 dark:text-blue-400"
                    >
                      Select filtered ({filteredPalbox.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setSearch('');
                        setElementFilter('All');
                        setGenderFilter('All');
                        setPassiveFilter('All');
                        setTraitFilter('none');
                      }}
                      className="font-semibold text-slate-500 hover:text-rose-500 dark:text-slate-400"
                    >
                      Clear filters
                    </button>
                  </div>
                </div>
              )}
            </div>

            {viewMode === 'grid' ? (
              <div className="grid grid-cols-3 gap-2.5 sm:grid-cols-5 xl:grid-cols-6">
                {filteredPalbox.map((p) => {
                  const meta = getEntityMeta(p.entityId);
                  const isChecked = selectedUids.has(p.uid);
                  return (
                    <div
                      key={p.uid}
                      draggable
                      onDragStart={(e) => e.dataTransfer.setData('text/plain', p.uid)}
                      className={`group relative flex flex-col items-center rounded-lg border p-2 transition-colors cursor-grab active:cursor-grabbing ${
                        isChecked
                          ? 'border-blue-500 bg-blue-500/12 ring-1 ring-blue-500/40'
                          : 'border-slate-200 bg-slate-50 hover:border-blue-500/70 dark:border-[#242a3a] dark:bg-[#151924] dark:hover:border-blue-400/70'
                      }`}
                    >
                      <div className="flex w-full items-center justify-between text-[10px]">
                        <span className="flex items-center gap-1">
                          <button
                            type="button"
                            aria-label={`Select ${p.nickname || meta.name}`}
                            onClick={() => toggleUid(p.uid)}
                            className={`flex h-4 w-4 items-center justify-center rounded border transition-colors ${
                              isChecked
                                ? 'border-blue-500 bg-blue-600 text-white'
                                : 'border-slate-300 bg-white/70 text-transparent dark:border-[#343c52] dark:bg-[#171c28]'
                            }`}
                          >
                            <Check className="h-2.5 w-2.5" />
                          </button>
                          {p.isAlpha && <img src={BADGE_ICONS.alpha} alt="Alpha" className="h-3 w-3" />}
                          {p.isLucky && <img src={BADGE_ICONS.lucky} alt="Lucky" className="h-3 w-3" />}
                        </span>
                        <span className={p.gender === 'Male' ? 'text-sky-400' : 'text-pink-400'}>
                          {p.gender === 'Male' ? '♂' : '♀'}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => onSelectPal(p.uid)}
                        className="flex w-full flex-col items-center"
                      >
                        <EntitySprite entityId={p.entityId} sizeClass="w-14 h-14 my-1" instance={p} showTooltip />
                        <span className="w-full truncate text-center text-[11px] font-medium text-slate-900 dark:text-white">
                          {p.nickname || meta.name}
                        </span>
                        <span className="font-mono text-[10px] tabular-nums text-slate-500">
                          Lvl {p.level}
                        </span>
                      </button>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="max-h-[540px] space-y-1.5 overflow-y-auto pr-1">
                {isSortedOrFiltered
                  ? filteredPalbox.map((p) => renderPalRow(p))
                  : Array.from({ length: maxVisibleListSlots }).map((_, slotIdx) => {
                      const p = palboxBySlot.get(slotIdx);
                      if (p) return renderPalRow(p);
                      return (
                        <button
                          key={`empty-${slotIdx}`}
                          type="button"
                          onClick={() =>
                            setAddModalTarget({ slot: slotIdx, container: 'palbox' })
                          }
                          className="flex w-full items-center gap-3 rounded-lg border border-slate-200/80 bg-slate-100/40 px-3 py-2 text-left transition-colors hover:border-blue-500/70 hover:bg-blue-500/5 dark:border-[#202636] dark:bg-[#131722] dark:hover:border-blue-400/70"
                        >
                          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-slate-300 bg-slate-200/70 dark:border-[#2d3549] dark:bg-[#1b202e]">
                            <span className="font-mono text-[10px] text-slate-400">+{slotIdx + 1}</span>
                          </div>
                          <span className="font-mono text-xs tabular-nums text-slate-400 dark:text-slate-500">
                            Empty · {slotIdx + 1}
                          </span>
                        </button>
                      );
                    })}
              </div>
            )}
          </>
        ) : (
          /* ── BASE PALBOX (SELECTED BASE ONLY SCOPING) ── */
          <div className="space-y-4">
            {/* Base 1-3 Selector + Base-Scoped Quick Actions */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                {[1, 2, 3].map((idx) => {
                  const b = bases[idx - 1];
                  const count = pals.filter(
                    (p) => p.container === 'base' && (p.baseIndex ?? 1) === idx,
                  ).length;
                  return (
                    <button
                      key={idx}
                      type="button"
                      onClick={() => {
                        setActiveBaseIndex(idx);
                        setSelectedUids(new Set());
                      }}
                      className={`rounded-md border px-2.5 py-1.5 text-xs font-semibold transition-colors ${
                        activeBaseIndex === idx
                          ? 'border-emerald-500 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                          : 'border-slate-200 bg-slate-50 text-slate-600 hover:text-slate-900 dark:border-[#2a3142] dark:bg-[#151924] dark:text-slate-400'
                      }`}
                    >
                      Base {idx}{b ? ` · ${b.name}` : ''} ({count}/20)
                    </button>
                  );
                })}
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                  {activeBaseInfo.region}
                </span>
                {basePals.length > 0 && (
                  <>
                    <button
                      type="button"
                      onClick={() =>
                        onMaxAllBaseWorkers(activeBaseIndex, {
                          setLucky: baseLucky,
                          setAlpha: baseAlpha,
                          setAwakened: baseAwakened,
                        })
                      }
                      title={`Max all workers in Base #${activeBaseIndex} to Lv. 80 & Work Lv. 10`}
                      className="inline-flex h-7 items-center gap-1 rounded bg-blue-600 px-2.5 text-[11px] font-semibold text-white hover:bg-blue-500 dark:bg-blue-500"
                    >
                      <Zap className="h-3 w-3" />
                      <span>Max All in Base #{activeBaseIndex}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onBulkHeal(basePals.map((p) => p.uid))}
                      className="inline-flex h-7 items-center gap-1 rounded border border-emerald-500/40 bg-emerald-500/10 px-2 text-[11px] font-semibold text-emerald-600 hover:bg-emerald-500/20 dark:text-emerald-300"
                    >
                      <Heart className="h-3 w-3" />
                      <span>Heal Base SAN</span>
                    </button>
                  </>
                )}
              </div>
            </div>

            {/* Selected-Base Presets + Lucky / Alpha / Awakened / Lv.80 / Work Lv.10 Controls */}
            <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50/80 p-3.5 dark:border-[#242a3a] dark:bg-[#151924]">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold uppercase tracking-wide text-emerald-600 dark:text-emerald-400">
                  Selected Base Only · Base #{activeBaseIndex}
                </span>
                <span className="font-mono text-[10px] text-slate-500 dark:text-slate-400">
                  Affects only workers deployed in Base #{activeBaseIndex}
                </span>
              </div>

              <div className="grid gap-3 lg:grid-cols-2">
                <label className="block">
                  <span className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                    Base Team / Farming Preset
                  </span>
                  <select
                    aria-label="Base Team Preset"
                    value={selectedSquadId}
                    onChange={(e) => {
                      const id = e.target.value;
                      setSelectedSquadId(id);
                      const sq = BASE_SQUAD_PRESETS.find((s) => s.id === id);
                      if (sq) setBasePassiveId(sq.recommendedPassivePresetId);
                    }}
                    className="h-8 w-full rounded-md border border-slate-300 bg-white px-2.5 text-xs font-medium text-slate-900 dark:border-[#2d3548] dark:bg-[#11151e] dark:text-white"
                  >
                    {BASE_SQUAD_PRESETS.map((sq) => (
                      <option key={sq.id} value={sq.id}>
                        {sq.name} ({sq.entityIds.length} Pals)
                      </option>
                    ))}
                  </select>
                </label>

                <label className="block">
                  <span className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                    Worker Passive Preset
                  </span>
                  <select
                    aria-label="Worker Passive Preset"
                    value={basePassiveId}
                    onChange={(e) => setBasePassiveId(e.target.value)}
                    className="h-8 w-full rounded-md border border-slate-300 bg-white px-2.5 text-xs font-medium text-slate-900 dark:border-[#2d3548] dark:bg-[#11151e] dark:text-white"
                  >
                    {passivePresets.map((pr) => (
                      <option key={pr.id} value={pr.id}>
                        {pr.name}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              {/* Base-Only Toggles: Lucky, Alpha, Awakened, Max Lv. 80, Max Work Lv. 10 */}
              <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
                {renderTriToggle('Lucky', baseLucky, setBaseLucky, 'bg-amber-500')}
                {renderTriToggle('Alpha', baseAlpha, setBaseAlpha, 'bg-rose-600')}
                {renderTriToggle('Awakened', baseAwakened, setBaseAwakened, 'bg-fuchsia-600')}
                <button
                  type="button"
                  onClick={() => setBaseMaxLevel((v) => !v)}
                  className={`h-8 rounded-md border px-2.5 text-[11px] font-semibold transition-colors ${
                    baseMaxLevel
                      ? 'border-blue-500 bg-blue-500/15 text-blue-600 dark:text-blue-300'
                      : 'border-slate-300 bg-white text-slate-600 dark:border-[#2d3548] dark:bg-[#11151e] dark:text-slate-400'
                  }`}
                >
                  Max Lv. 80: {baseMaxLevel ? 'ON' : 'OFF'}
                </button>
                <button
                  type="button"
                  onClick={() => setBaseMaxWork((v) => !v)}
                  className={`h-8 rounded-md border px-2.5 text-[11px] font-semibold transition-colors ${
                    baseMaxWork
                      ? 'border-emerald-500 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                      : 'border-slate-300 bg-white text-slate-600 dark:border-[#2d3548] dark:bg-[#11151e] dark:text-slate-400'
                  }`}
                >
                  Work Lv. 10: {baseMaxWork ? 'ON' : 'OFF'}
                </button>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                {selectedSquad && (
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    {selectedSquad.summary}
                  </p>
                )}
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      onDeployBaseSquad(activeBaseIndex, selectedSquadId, basePassiveId, {
                        setLucky: baseLucky,
                        setAlpha: baseAlpha,
                        setAwakened: baseAwakened,
                        maxLevel: baseMaxLevel,
                        maxWork: baseMaxWork,
                      })
                    }
                    className="inline-flex h-8 items-center gap-1 rounded-md bg-emerald-600 px-3 text-[11px] font-semibold text-white hover:bg-emerald-500"
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    <span>Deploy Squad → Base #{activeBaseIndex}</span>
                  </button>
                  <button
                    type="button"
                    disabled={basePals.length === 0}
                    onClick={() =>
                      onApplyBasePresetAndToggles({
                        baseIndex: activeBaseIndex,
                        passivePresetId: basePassiveId,
                        setLucky: baseLucky,
                        setAlpha: baseAlpha,
                        setAwakened: baseAwakened,
                        maxLevel: baseMaxLevel,
                        maxWork: baseMaxWork,
                      })
                    }
                    className="inline-flex h-8 items-center gap-1 rounded-md bg-blue-600 px-3 text-[11px] font-semibold text-white hover:bg-blue-500 disabled:opacity-40 dark:bg-blue-500"
                  >
                    <span>Apply Preset &amp; Toggles to Base #{activeBaseIndex}</span>
                  </button>
                </div>
              </div>
            </div>

            {/* Combined Base Work Suitability Coverage */}
            <div className="flex flex-wrap items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50/50 px-3 py-2 dark:border-[#232938] dark:bg-[#141822]">
              <span className="mr-1 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                Base Output:
              </span>
              {WORK_META.map((w) => {
                const total = baseWorkSummary[w.key] ?? 0;
                return (
                  <span
                    key={w.key}
                    title={`${w.label}: total Lv.${total}`}
                    className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 font-mono text-[10px] tabular-nums ${
                      total > 0
                        ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                        : 'border-slate-200 opacity-45 dark:border-[#242a3a]'
                    }`}
                  >
                    <img src={total > 0 ? w.icon : w.offIcon} alt={w.label} className="h-3.5 w-3.5" />
                    <span>{total}</span>
                  </span>
                );
              })}
            </div>

            {/* 20 Deployed Base Worker Slots with Quick Row Toggles */}
            <div className="grid gap-2.5 sm:grid-cols-2 md:grid-cols-3 xl:grid-cols-4">
              {Array.from({ length: 20 }).map((_, slotIdx) => {
                const p = baseBySlot.get(slotIdx);
                if (!p) {
                  return (
                    <button
                      key={`base-empty-${slotIdx}`}
                      type="button"
                      onClick={() =>
                        setAddModalTarget({
                          slot: slotIdx,
                          container: 'base',
                          baseIndex: activeBaseIndex,
                        })
                      }
                      className="flex min-h-[158px] flex-col items-center justify-center gap-1 rounded-lg border border-dashed border-slate-300 bg-slate-50/40 p-2 text-xs text-slate-400 transition-colors hover:border-emerald-500/70 hover:text-emerald-500 dark:border-[#262d3f] dark:bg-[#131722]"
                    >
                      <Plus className="h-4 w-4" />
                      <span className="font-mono text-[10px]">Slot #{slotIdx + 1}</span>
                    </button>
                  );
                }
                const meta = getEntityMeta(p.entityId);
                const isChecked = selectedUids.has(p.uid);
                const activeWorks = WORK_META.filter(
                  (w) => (p.workOverrides[w.key] ?? meta.work[w.key] ?? 0) > 0,
                ).slice(0, 4);
                const isMaxWork =
                  activeWorks.length > 0 &&
                  activeWorks.every((w) => (p.workOverrides[w.key] ?? meta.work[w.key] ?? 0) >= 10);

                return (
                  <div
                    key={p.uid}
                    className={`flex flex-col justify-between rounded-lg border p-2.5 transition-colors ${
                      isChecked
                        ? 'border-blue-500 bg-blue-500/12 ring-1 ring-blue-500/40'
                        : 'border-slate-200 bg-slate-50 hover:border-emerald-500/70 dark:border-[#242a3a] dark:bg-[#151924]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1 text-[10px]">
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          aria-label={`Select ${p.nickname || meta.name}`}
                          onClick={() => toggleUid(p.uid)}
                          className={`flex h-4 w-4 items-center justify-center rounded border transition-colors ${
                            isChecked
                              ? 'border-blue-500 bg-blue-600 text-white'
                              : 'border-slate-300 bg-white/70 text-transparent dark:border-[#343c52] dark:bg-[#171c28]'
                          }`}
                        >
                          <Check className="h-2.5 w-2.5" />
                        </button>
                        <span className="font-mono text-slate-400">#{slotIdx + 1}</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => onTransferPals([p.uid], 'palbox', 'move')}
                        title="Recall to Palbox"
                        className="rounded px-1.5 py-0.5 text-[10px] font-medium text-slate-500 hover:bg-slate-200 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-[#232a3c] dark:hover:text-white"
                      >
                        Recall
                      </button>
                    </div>

                    <button
                      type="button"
                      onClick={() => onSelectPal(p.uid)}
                      className="my-1.5 flex flex-col items-center text-center"
                    >
                      <EntitySprite entityId={p.entityId} sizeClass="w-12 h-12" instance={p} showTooltip />
                      <span className="mt-1 w-full truncate text-xs font-semibold text-slate-900 dark:text-white">
                        {p.nickname || meta.name}
                      </span>
                      <span className="font-mono text-[10px] tabular-nums text-slate-500">
                        Lvl {p.level} · SAN {p.san}%
                      </span>
                    </button>

                    {/* Quick Row Toggles per Base Worker */}
                    <div className="mb-1.5 flex flex-wrap items-center justify-center gap-1">
                      <button
                        type="button"
                        onClick={() => onToggleBaseWorkerFlag(p.uid, 'lucky')}
                        title="Toggle Lucky"
                        className={`rounded border px-1.5 py-0.5 text-[9px] font-bold ${
                          p.isLucky
                            ? 'border-amber-500/60 bg-amber-500/20 text-amber-600 dark:text-amber-300'
                            : 'border-slate-300 text-slate-400 dark:border-[#2c3448]'
                        }`}
                      >
                        Lucky
                      </button>
                      <button
                        type="button"
                        onClick={() => onToggleBaseWorkerFlag(p.uid, 'alpha')}
                        title="Toggle Alpha"
                        className={`rounded border px-1.5 py-0.5 text-[9px] font-bold ${
                          p.isAlpha
                            ? 'border-rose-500/60 bg-rose-500/20 text-rose-600 dark:text-rose-300'
                            : 'border-slate-300 text-slate-400 dark:border-[#2c3448]'
                        }`}
                      >
                        Alpha
                      </button>
                      <button
                        type="button"
                        onClick={() => onToggleBaseWorkerFlag(p.uid, 'awakened')}
                        title="Toggle Awakened"
                        className={`rounded border px-1.5 py-0.5 text-[9px] font-bold ${
                          p.isAwakened
                            ? 'border-fuchsia-500/60 bg-fuchsia-500/20 text-fuchsia-600 dark:text-fuchsia-300'
                            : 'border-slate-300 text-slate-400 dark:border-[#2c3448]'
                        }`}
                      >
                        Awaken
                      </button>
                      <button
                        type="button"
                        onClick={() => onToggleBaseWorkerFlag(p.uid, 'max_work')}
                        title="Set Work Suitability to Lv. 10"
                        className={`rounded border px-1.5 py-0.5 font-mono text-[9px] font-bold ${
                          isMaxWork
                            ? 'border-emerald-500/60 bg-emerald-500/20 text-emerald-700 dark:text-emerald-300'
                            : 'border-slate-300 text-slate-500 hover:border-emerald-500 dark:border-[#2c3448]'
                        }`}
                      >
                        Lv.10
                      </button>
                    </div>

                    <div className="flex flex-wrap items-center justify-center gap-1 border-t border-slate-200 pt-1.5 dark:border-[#222838]">
                      {activeWorks.map((w) => {
                        const lvl = p.workOverrides[w.key] ?? meta.work[w.key] ?? 0;
                        return (
                          <span
                            key={w.key}
                            title={`${w.label} Lv.${lvl}`}
                            className="inline-flex items-center gap-0.5 font-mono text-[10px] tabular-nums text-slate-600 dark:text-slate-300"
                          >
                            <img src={w.icon} alt={w.label} className="h-3.5 w-3.5" />
                            <span>{lvl}</span>
                          </span>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>

      <AddPalModal
        open={Boolean(addModalTarget)}
        targetSlot={addModalTarget?.slot ?? null}
        targetContainer={addModalTarget?.container ?? 'palbox'}
        targetBaseIndex={addModalTarget?.baseIndex}
        experimentalMode={experimentalMode}
        onClose={() => setAddModalTarget(null)}
        onSave={(entityId, nickname, slotIndex) =>
          onAddPal(
            entityId,
            nickname,
            slotIndex,
            addModalTarget
              ? { container: addModalTarget.container, baseIndex: addModalTarget.baseIndex }
              : undefined,
          )
        }
      />
      <MultiSelectAddPalsModal
        open={multiAddOpen}
        availablePalboxSlots={availableSlots}
        availablePartySlots={availablePartySlots}
        availableBaseSlots={availableBaseSlots}
        defaultContainer={boxView === 'base' ? 'base' : 'palbox'}
        defaultBaseIndex={activeBaseIndex}
        experimentalMode={experimentalMode}
        passivePresets={passivePresets}
        activePresets={activePresets}
        onUpsertPassivePreset={onUpsertPassivePreset}
        onDeletePassivePreset={onDeletePassivePreset}
        onResetPassivePresets={onResetPassivePresets}
        onUpsertActivePreset={onUpsertActivePreset}
        onDeleteActivePreset={onDeleteActivePreset}
        onResetActivePresets={onResetActivePresets}
        onClose={() => setMultiAddOpen(false)}
        onAddMultiple={onAddMultiplePals}
        onExpandPalbox={onExpandPalbox}
      />
      <BulkAddPalsModal
        open={bulkOpen}
        availableSlots={availableSlots}
        experimentalMode={experimentalMode}
        passivePresets={passivePresets}
        activePresets={activePresets}
        onUpsertPassivePreset={onUpsertPassivePreset}
        onDeletePassivePreset={onDeletePassivePreset}
        onResetPassivePresets={onResetPassivePresets}
        onUpsertActivePreset={onUpsertActivePreset}
        onDeleteActivePreset={onDeleteActivePreset}
        onResetActivePresets={onResetActivePresets}
        onClose={() => setBulkOpen(false)}
        onGrant={onBulkGrant}
        onExpandPalbox={onExpandPalbox}
      />
      <BulkEditPalsModal
        open={bulkEditOpen}
        selectedCount={selectedUids.size}
        passivePresets={passivePresets}
        activePresets={activePresets}
        onUpsertPassivePreset={onUpsertPassivePreset}
        onDeletePassivePreset={onDeletePassivePreset}
        onResetPassivePresets={onResetPassivePresets}
        onUpsertActivePreset={onUpsertActivePreset}
        onDeleteActivePreset={onDeleteActivePreset}
        onResetActivePresets={onResetActivePresets}
        onClose={() => setBulkEditOpen(false)}
        onApply={(opts) => {
          onBulkEdit([...selectedUids], opts);
          setSelectedUids(new Set());
        }}
      />
      {(() => {
        const ids = [...selectedUids];
        const palA = ids[0] ? pals.find((p) => p.uid === ids[0]) ?? null : null;
        const palB = ids[1] ? pals.find((p) => p.uid === ids[1]) ?? null : null;
        return (
          <PalCompareModal
            open={compareOpen && ids.length === 2}
            palA={palA}
            palB={palB}
            onClose={() => setCompareOpen(false)}
            onDelete={(uid) => {
              onBulkDelete([uid]);
              setSelectedUids(new Set());
            }}
          />
        );
      })()}
      <LivingPaldeckModal
        open={paldeckOpen}
        pals={pals}
        onClose={() => setPaldeckOpen(false)}
        onAddMissing={(entityIds) => {
          onAddMissingSpecies?.(entityIds);
        }}
      />
      {onImportSharedPals && (
        <PalShareImportModal
          open={shareOpen}
          onClose={() => setShareOpen(false)}
          onImportPals={onImportSharedPals}
        />
      )}
    </div>
  );
}
