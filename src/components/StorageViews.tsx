import { useMemo, useRef, useState } from 'react';
import {
  ArrowRightLeft,
  ArrowUpDown,
  Boxes,
  CheckSquare,
  Download,
  FileUp,
  Globe,
  ListChecks,
  Search,
  SlidersHorizontal,
  Sparkles,
  SquarePlus,
  Trash2,
  X,
} from 'lucide-react';
import { BADGE_ICONS, getEntityMeta, PASSIVE_MAP } from '../assets/entities';
import type {
  ActiveSkillPreset,
  BulkEditOptions,
  BulkGrantCategory,
  BulkGrantOptions,
  GuildInfo,
  MultiSelectAddEntry,
  MultiSelectAddOptions,
  PalInstance,
  PassivePreset,
} from '../types/palstudio';
import { resolveEntityAsset } from '../utils/assetResolver';
import { AssetStatusBadge } from './CatalogIntegrityUI';
import {
  BulkAddPalsModal,
  BulkEditPalsModal,
  ELEMENT_FILTER_OPTIONS,
  getElementSearchAliases,
  matchesElementFilter,
  MultiSelectAddPalsModal,
} from './PalModals';
import { ElementIcon, EntitySprite } from './Sprites';

type StorageSortKey = 'slot' | 'level_desc' | 'rank_desc' | 'iv_desc' | 'name' | 'element';

function ivSum(p: PalInstance): number {
  return p.ivs.hp + p.ivs.attack + p.ivs.defense;
}

function findDuplicateUidsToRemove(list: PalInstance[]): string[] {
  const bySpecies = new Map<string, PalInstance[]>();
  for (const p of list) {
    const arr = bySpecies.get(p.entityId);
    if (arr) arr.push(p);
    else bySpecies.set(p.entityId, [p]);
  }
  const toRemove: string[] = [];
  for (const group of bySpecies.values()) {
    if (group.length <= 1) continue;
    const sorted = [...group].sort((a, b) => {
      const ivDiff = ivSum(b) - ivSum(a);
      if (ivDiff !== 0) return ivDiff;
      const rankDiff = b.rank - a.rank;
      if (rankDiff !== 0) return rankDiff;
      const lvDiff = b.level - a.level;
      if (lvDiff !== 0) return lvDiff;
      return Number(Boolean(b.favorite)) - Number(Boolean(a.favorite));
    });
    for (let i = 1; i < sorted.length; i++) {
      toRemove.push(sorted[i].uid);
    }
  }
  return toRemove;
}

function sortStoragePals(list: PalInstance[], sortKey: StorageSortKey): PalInstance[] {
  const copy = [...list];
  copy.sort((a, b) => {
    switch (sortKey) {
      case 'level_desc':
        return b.level - a.level || b.rank - a.rank || ivSum(b) - ivSum(a);
      case 'rank_desc':
        return b.rank - a.rank || b.level - a.level || ivSum(b) - ivSum(a);
      case 'iv_desc':
        return ivSum(b) - ivSum(a) || b.level - a.level;
      case 'name': {
        const na = a.nickname || getEntityMeta(a.entityId).name;
        const nb = b.nickname || getEntityMeta(b.entityId).name;
        return na.localeCompare(nb);
      }
      case 'element': {
        const ea = getEntityMeta(a.entityId).elements[0] ?? '';
        const eb = getEntityMeta(b.entityId).elements[0] ?? '';
        return ea.localeCompare(eb) || a.slotIndex - b.slotIndex;
      }
      case 'slot':
      default:
        return a.slotIndex - b.slotIndex;
    }
  });
  return copy;
}

interface SharedPresetProps {
  experimentalMode?: boolean;
  palboxCapacity?: number;
  passivePresets?: PassivePreset[];
  activePresets?: ActiveSkillPreset[];
  onUpsertPassivePreset?: (preset: PassivePreset) => void;
  onDeletePassivePreset?: (id: string) => void;
  onResetPassivePresets?: () => void;
  onUpsertActivePreset?: (preset: ActiveSkillPreset) => void;
  onDeleteActivePreset?: (id: string) => void;
  onResetActivePresets?: () => void;
  onBulkEdit?: (uids: string[], options: BulkEditOptions) => void;
  onAddMultiplePals?: (entries: MultiSelectAddEntry[], options: MultiSelectAddOptions) => void;
  onBulkGrant?: (category: BulkGrantCategory, options: BulkGrantOptions) => void;
  onExpandPalbox?: () => void;
}

interface GlobalPalStorageViewProps extends SharedPresetProps {
  pals: PalInstance[];
  bases: GuildInfo['bases'];
  hasLinkedGpsSav: boolean;
  onSelectPal: (uid: string) => void;
  onTransferPals: (
    uids: string[],
    target: 'party' | 'palbox' | 'base' | 'global' | 'dimension',
    mode: 'copy' | 'move',
    baseIndex?: number,
  ) => void;
  onBulkDelete: (uids: string[]) => void;
  onImportGlobalStorage: (opts: {
    file?: File;
    filePath?: string;
    mode: 'merge' | 'replace';
  }) => Promise<void> | void;
  onExportGlobalStorageSav: () => Promise<void> | void;
  onExportGlobalStorageJson: () => void;
}

const NOOP = () => {};

export function GlobalPalStorageView({
  pals,
  bases,
  hasLinkedGpsSav,
  experimentalMode = false,
  palboxCapacity = 960,
  passivePresets = [],
  activePresets = [],
  onUpsertPassivePreset = NOOP,
  onDeletePassivePreset = NOOP,
  onResetPassivePresets = NOOP,
  onUpsertActivePreset = NOOP,
  onDeleteActivePreset = NOOP,
  onResetActivePresets = NOOP,
  onBulkEdit,
  onAddMultiplePals,
  onBulkGrant,
  onExpandPalbox = NOOP,
  onSelectPal,
  onTransferPals,
  onBulkDelete,
  onImportGlobalStorage,
  onExportGlobalStorageSav,
  onExportGlobalStorageJson,
}: GlobalPalStorageViewProps) {
  const [search, setSearch] = useState('');
  const [elementFilter, setElementFilter] = useState('All');
  const [passiveFilter, setPassiveFilter] = useState('All');
  const [sortKey, setSortKey] = useState<StorageSortKey>('slot');
  const [importMode, setImportMode] = useState<'merge' | 'replace'>('merge');
  const [transferMode, setTransferMode] = useState<'copy' | 'move'>('copy');
  const [selectedUids, setSelectedUids] = useState<Set<string>>(new Set());
  const [bulkEditOpen, setBulkEditOpen] = useState(false);
  const [multiAddOpen, setMultiAddOpen] = useState(false);
  const [bulkGrantOpen, setBulkGrantOpen] = useState(false);
  const [confirmDedupOpen, setConfirmDedupOpen] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const globalPals = useMemo(
    () => pals.filter((p) => p.container === 'global'),
    [pals],
  );

  const passiveOptions = useMemo(() => {
    const ids = new Set<string>();
    for (const p of globalPals) for (const id of p.passives) ids.add(id);
    return [...ids]
      .map((id) => ({ id, name: PASSIVE_MAP[id]?.name ?? id }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [globalPals]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = globalPals.filter((p) => {
      const meta = getEntityMeta(p.entityId);
      if (!matchesElementFilter(meta.elements, elementFilter)) return false;
      if (passiveFilter !== 'All' && !p.passives.includes(passiveFilter)) return false;
      if (!q) return true;
      const passiveNames = p.passives.map((id) => PASSIVE_MAP[id]?.name ?? id).join(' ');
      return `${p.nickname} ${meta.name} ${meta.id} ${meta.paldeckId} ${getElementSearchAliases(meta.elements)} ${passiveNames}`
        .toLowerCase()
        .includes(q);
    });
    return sortStoragePals(list, sortKey);
  }, [globalPals, search, elementFilter, passiveFilter, sortKey]);

  const duplicateUids = useMemo(() => findDuplicateUidsToRemove(globalPals), [globalPals]);
  const hasFilters = Boolean(search.trim()) || elementFilter !== 'All' || passiveFilter !== 'All';

  const freePalboxSlots = Math.max(
    0,
    palboxCapacity - pals.filter((p) => p.container === 'palbox').length,
  );
  const freePartySlots = Math.max(0, 5 - pals.filter((p) => p.container === 'party').length);
  const freeBaseSlots: Record<number, number> = {
    1: Math.max(0, 20 - pals.filter((p) => p.container === 'base' && (p.baseIndex ?? 1) === 1).length),
    2: Math.max(0, 20 - pals.filter((p) => p.container === 'base' && (p.baseIndex ?? 1) === 2).length),
    3: Math.max(0, 20 - pals.filter((p) => p.container === 'base' && (p.baseIndex ?? 1) === 3).length),
  };

  function toggleUid(uid: string) {
    setSelectedUids((prev) => {
      const next = new Set(prev);
      if (next.has(uid)) next.delete(uid);
      else next.add(uid);
      return next;
    });
  }

  function toggleSelectAll() {
    if (filtered.length > 0 && filtered.every((p) => selectedUids.has(p.uid))) {
      setSelectedUids(new Set());
    } else {
      setSelectedUids(new Set(filtered.map((p) => p.uid)));
    }
  }

  const targetUids = selectedUids.size > 0 ? Array.from(selectedUids) : [];

  return (
    <div className="mx-auto max-w-[1440px] space-y-4 px-4 py-5 sm:px-6">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4 dark:border-[#222838] dark:bg-[#11151e]">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-600/15 text-blue-500">
            <Globe className="h-5 w-5" />
          </div>
          <div>
            <h1 className="font-display text-lg font-bold text-slate-900 dark:text-white">
              Global Pal Storage
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {globalPals.length} cross-world Pals
              {hasLinkedGpsSav ? ' · Linked to GlobalPalStorage.sav' : ' · Standalone / importable'}
              {duplicateUids.length > 0 && ` · ${duplicateUids.length} duplicate(s)`}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {onAddMultiplePals && (
            <button
              type="button"
              onClick={() => setMultiAddOpen(true)}
              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-blue-500/45 bg-blue-500/10 px-3 text-xs font-semibold text-blue-600 hover:bg-blue-500/20 dark:text-blue-300"
            >
              <ListChecks className="h-3.5 w-3.5" />
              <span>Add Pals</span>
            </button>
          )}
          {onBulkGrant && (
            <button
              type="button"
              onClick={() => setBulkGrantOpen(true)}
              title="Add all Pals to Global Storage"
              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-purple-500/45 bg-purple-500/10 px-3 text-xs font-semibold text-purple-600 hover:bg-purple-500/20 dark:text-purple-300"
            >
              <SquarePlus className="h-3.5 w-3.5" />
              <span>Add all Pals</span>
            </button>
          )}
          <select
            aria-label="Global storage import mode"
            value={importMode}
            onChange={(e) => setImportMode(e.target.value as 'merge' | 'replace')}
            className="h-8 rounded-md border border-slate-300 bg-slate-50 px-2 text-xs font-medium text-slate-700 dark:border-[#2c3448] dark:bg-[#171c28] dark:text-slate-200"
          >
            <option value="merge">Merge Import</option>
            <option value="replace">Replace All</option>
          </select>

          <input
            ref={fileRef}
            type="file"
            accept=".sav,.json"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) {
                void onImportGlobalStorage({ file: f, mode: importMode });
              }
              e.target.value = '';
            }}
          />
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            className="inline-flex h-8 items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-[#2c3448] dark:bg-[#171c28] dark:text-slate-200 dark:hover:bg-[#1e2436]"
          >
            <FileUp className="h-3.5 w-3.5" />
            <span>Import .sav / .json</span>
          </button>

          <button
            type="button"
            onClick={() => void onExportGlobalStorageSav()}
            className="inline-flex h-8 items-center gap-1.5 rounded-md bg-blue-600 px-3 text-xs font-semibold text-white hover:bg-blue-500"
          >
            <Download className="h-3.5 w-3.5" />
            <span>Export .sav</span>
          </button>

          <button
            type="button"
            onClick={onExportGlobalStorageJson}
            className="inline-flex h-8 items-center gap-1.5 rounded-md border border-slate-300 px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-[#2c3448] dark:text-slate-200 dark:hover:bg-[#1a2030]"
          >
            <Download className="h-3.5 w-3.5" />
            <span>JSON</span>
          </button>
        </div>
      </div>

      {/* Controls & Batch Transfer Bar */}
      <div className="space-y-2.5 rounded-xl border border-slate-200 bg-white px-4 py-3 dark:border-[#222838] dark:bg-[#11151e]">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-400" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search name, element, passive, ID…"
                className="h-8 w-56 rounded-md border border-slate-300 bg-slate-50 pl-8 pr-7 text-xs text-slate-900 focus:border-blue-500 focus:outline-none dark:border-[#2c3448] dark:bg-[#171c28] dark:text-white"
              />
              {search && (
                <button
                  type="button"
                  aria-label="Clear search"
                  onClick={() => setSearch('')}
                  className="absolute right-2 top-2 text-slate-400 hover:text-slate-700 dark:hover:text-white"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            <select
              aria-label="Filter by element"
              value={elementFilter}
              onChange={(e) => setElementFilter(e.target.value)}
              className="h-8 rounded-md border border-slate-300 bg-slate-50 px-2 text-xs font-medium text-slate-700 dark:border-[#2c3448] dark:bg-[#171c28] dark:text-slate-200"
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
              className="h-8 max-w-[160px] rounded-md border border-slate-300 bg-slate-50 px-2 text-xs font-medium text-slate-700 dark:border-[#2c3448] dark:bg-[#171c28] dark:text-slate-200"
            >
              <option value="All">All Passives</option>
              {passiveOptions.map((opt) => (
                <option key={opt.id} value={opt.id}>
                  {opt.name}
                </option>
              ))}
            </select>

            <div className="inline-flex h-8 items-center gap-1 rounded-md border border-slate-300 bg-slate-50 px-2 dark:border-[#2c3448] dark:bg-[#171c28]">
              <ArrowUpDown className="h-3 w-3 text-slate-400" />
              <select
                aria-label="Sort Pals"
                value={sortKey}
                onChange={(e) => setSortKey(e.target.value as StorageSortKey)}
                className="bg-transparent text-xs font-medium text-slate-700 focus:outline-none dark:text-slate-200"
              >
                <option value="slot">Slot Order</option>
                <option value="level_desc">Level (High→Low)</option>
                <option value="rank_desc">Rank ★ (High→Low)</option>
                <option value="iv_desc">IV Total (High→Low)</option>
                <option value="name">Name (A→Z)</option>
                <option value="element">Element</option>
              </select>
            </div>

            {hasFilters && (
              <button
                type="button"
                onClick={() => {
                  setSearch('');
                  setElementFilter('All');
                  setPassiveFilter('All');
                }}
                className="h-8 rounded-md px-2 text-xs font-semibold text-rose-500 hover:bg-rose-500/10"
              >
                Clear ({filtered.length}/{globalPals.length})
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={toggleSelectAll}
              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-slate-300 px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-[#2c3448] dark:text-slate-200 dark:hover:bg-[#1a2030]"
            >
              <CheckSquare className="h-3.5 w-3.5" />
              <span>
                {filtered.length > 0 && filtered.every((p) => selectedUids.has(p.uid))
                  ? 'Clear'
                  : `Select (${filtered.length})`}
              </span>
            </button>

            {duplicateUids.length > 0 && (
              <button
                type="button"
                onClick={() => setConfirmDedupOpen(true)}
                className="inline-flex h-8 items-center gap-1 rounded-md border border-amber-500/45 bg-amber-500/10 px-2.5 text-xs font-semibold text-amber-700 hover:bg-amber-500/20 dark:text-amber-300"
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span>Dedupe ({duplicateUids.length})</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => setTransferMode((m) => (m === 'copy' ? 'move' : 'copy'))}
              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-slate-300 px-2.5 text-xs font-medium text-slate-700 dark:border-[#2c3448] dark:text-slate-200"
            >
              <ArrowRightLeft className="h-3.5 w-3.5 text-blue-500" />
              <span>{transferMode === 'copy' ? 'Copy' : 'Move'}</span>
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 border-t border-slate-100 pt-2.5 dark:border-[#1c2231]">
          <span className="mr-1 font-mono text-[11px] text-slate-500 dark:text-slate-400">
            Selected ({targetUids.length}):
          </span>
          {onBulkEdit && (
            <button
              type="button"
              disabled={targetUids.length === 0}
              onClick={() => setBulkEditOpen(true)}
              className="inline-flex h-7 items-center gap-1 rounded-md border border-fuchsia-500/40 bg-fuchsia-500/10 px-2.5 text-[11px] font-semibold text-fuchsia-600 hover:bg-fuchsia-500/20 disabled:opacity-40 dark:text-fuchsia-300"
            >
              <SlidersHorizontal className="h-3 w-3" />
              <span>Bulk Edit</span>
            </button>
          )}
          <button
            type="button"
            disabled={targetUids.length === 0}
            onClick={() => onTransferPals(targetUids, 'palbox', transferMode)}
            className="h-7 rounded-md border border-blue-500/40 bg-blue-500/10 px-2.5 text-[11px] font-semibold text-blue-600 hover:bg-blue-500/20 disabled:opacity-40 dark:text-blue-300"
          >
            To Palbox
          </button>
          <button
            type="button"
            disabled={targetUids.length === 0}
            onClick={() => onTransferPals(targetUids, 'party', transferMode)}
            className="h-7 rounded-md border border-purple-500/40 bg-purple-500/10 px-2.5 text-[11px] font-semibold text-purple-600 hover:bg-purple-500/20 disabled:opacity-40 dark:text-purple-300"
          >
            To Party
          </button>
          <button
            type="button"
            disabled={targetUids.length === 0}
            onClick={() => onTransferPals(targetUids, 'base', transferMode, 1)}
            className="h-7 rounded-md border border-emerald-500/40 bg-emerald-500/10 px-2.5 text-[11px] font-semibold text-emerald-600 hover:bg-emerald-500/20 disabled:opacity-40 dark:text-emerald-300"
          >
            To {bases[0]?.name || 'Base #1'}
          </button>
          <button
            type="button"
            disabled={targetUids.length === 0}
            onClick={() => onTransferPals(targetUids, 'dimension', transferMode)}
            className="h-7 rounded-md border border-indigo-500/40 bg-indigo-500/10 px-2.5 text-[11px] font-semibold text-indigo-600 hover:bg-indigo-500/20 disabled:opacity-40 dark:text-indigo-300"
          >
            To Dimension
          </button>
          <button
            type="button"
            disabled={targetUids.length === 0}
            onClick={() => {
              onBulkDelete(targetUids);
              setSelectedUids(new Set());
            }}
            className="inline-flex h-7 items-center gap-1 rounded-md border border-rose-500/40 bg-rose-500/10 px-2.5 text-[11px] font-semibold text-rose-500 hover:bg-rose-500/20 disabled:opacity-40"
          >
            <Trash2 className="h-3 w-3" />
            <span>Delete</span>
          </button>
        </div>
      </div>

      {confirmDedupOpen && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/45 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-800 dark:text-amber-200">
          <span>
            Remove <strong>{duplicateUids.length}</strong> duplicate Global Pals? Keeps the highest
            IV / rank / level copy of each species.
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setConfirmDedupOpen(false)}
              className="h-7 rounded-md border border-amber-500/40 px-2.5 font-semibold hover:bg-amber-500/15"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => {
                onBulkDelete(duplicateUids);
                setSelectedUids(new Set());
                setConfirmDedupOpen(false);
              }}
              className="h-7 rounded-md bg-amber-600 px-3 font-semibold text-white hover:bg-amber-500"
            >
              Remove {duplicateUids.length}
            </button>
          </div>
        </div>
      )}

      {filtered.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 bg-white px-6 py-12 text-center text-sm text-slate-500 dark:border-[#2a3142] dark:bg-[#11151e] dark:text-slate-400">
          {globalPals.length === 0
            ? 'No Pals in Global Pal Storage yet. Import a GlobalPalStorage.sav, add Pals, or copy from Palbox.'
            : 'No Global Pals match the current filters.'}
        </div>
      ) : (
        <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
          {filtered.map((p) => {
            const meta = getEntityMeta(p.entityId);
            const checked = selectedUids.has(p.uid);
            return (
              <div
                key={p.uid}
                className={`flex items-center gap-3 rounded-xl border p-3 transition-colors ${
                  checked
                    ? 'border-blue-500 bg-blue-500/10'
                    : 'border-slate-200 bg-white hover:border-slate-300 dark:border-[#222838] dark:bg-[#11151e] dark:hover:border-[#343d54]'
                }`}
              >
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={() => toggleUid(p.uid)}
                  aria-label={`Select ${p.nickname || meta.name}`}
                  className="h-4 w-4 shrink-0 rounded accent-blue-600"
                />
                <button
                  type="button"
                  onClick={() => onSelectPal(p.uid)}
                  className="flex min-w-0 flex-1 items-center gap-3 text-left"
                >
                  <EntitySprite entityId={p.entityId} instance={p} sizeClass="w-11 h-11" />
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
                    <div className="mt-0.5 flex flex-wrap items-center gap-1.5 font-mono text-[10px] text-slate-500 dark:text-slate-400">
                      <span>Lv.{p.level}</span>
                      <span>· {p.rank}★</span>
                      <span>· IV {p.ivs.hp}/{p.ivs.attack}/{p.ivs.defense}</span>
                      <AssetStatusBadge status={resolveEntityAsset(p.entityId).status} compact />
                    </div>
                  </div>
                </button>
              </div>
            );
          })}
        </div>
      )}

      {onBulkEdit && (
        <BulkEditPalsModal
          open={bulkEditOpen}
          selectedCount={targetUids.length}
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
            onBulkEdit(targetUids, opts);
            setBulkEditOpen(false);
          }}
        />
      )}

      {onAddMultiplePals && (
        <MultiSelectAddPalsModal
          open={multiAddOpen}
          availablePalboxSlots={freePalboxSlots}
          availablePartySlots={freePartySlots}
          availableBaseSlots={freeBaseSlots}
          defaultContainer="global"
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
      )}

      {onBulkGrant && (
        <BulkAddPalsModal
          open={bulkGrantOpen}
          availableSlots={Number.MAX_SAFE_INTEGER}
          targetContainer="global"
          currentCount={globalPals.length}
          experimentalMode={experimentalMode}
          passivePresets={passivePresets}
          activePresets={activePresets}
          onUpsertPassivePreset={onUpsertPassivePreset}
          onDeletePassivePreset={onDeletePassivePreset}
          onResetPassivePresets={onResetPassivePresets}
          onUpsertActivePreset={onUpsertActivePreset}
          onDeleteActivePreset={onDeleteActivePreset}
          onResetActivePresets={onResetActivePresets}
          onClose={() => setBulkGrantOpen(false)}
          onGrant={onBulkGrant}
        />
      )}
    </div>
  );
}

interface DimensionPalStorageViewProps extends SharedPresetProps {
  pals: PalInstance[];
  bases: GuildInfo['bases'];
  hasDps: boolean;
  dpsFiles?: string[];
  onSelectPal: (uid: string) => void;
  onTransferPals: (
    uids: string[],
    target: 'party' | 'palbox' | 'base' | 'global' | 'dimension',
    mode: 'copy' | 'move',
    baseIndex?: number,
  ) => void;
  onBulkDelete: (uids: string[]) => void;
}

export function DimensionPalStorageView({
  pals,
  bases,
  hasDps,
  dpsFiles = [],
  experimentalMode = false,
  palboxCapacity = 960,
  passivePresets = [],
  activePresets = [],
  onUpsertPassivePreset = NOOP,
  onDeletePassivePreset = NOOP,
  onResetPassivePresets = NOOP,
  onUpsertActivePreset = NOOP,
  onDeleteActivePreset = NOOP,
  onResetActivePresets = NOOP,
  onBulkEdit,
  onAddMultiplePals,
  onExpandPalbox = NOOP,
  onSelectPal,
  onTransferPals,
  onBulkDelete,
}: DimensionPalStorageViewProps) {
  const [search, setSearch] = useState('');
  const [elementFilter, setElementFilter] = useState('All');
  const [passiveFilter, setPassiveFilter] = useState('All');
  const [sortKey, setSortKey] = useState<StorageSortKey>('slot');
  const [transferMode, setTransferMode] = useState<'copy' | 'move'>('move');
  const [selectedUids, setSelectedUids] = useState<Set<string>>(new Set());
  const [page, setPage] = useState(0);
  const [bulkEditOpen, setBulkEditOpen] = useState(false);
  const [multiAddOpen, setMultiAddOpen] = useState(false);
  const [confirmDedupOpen, setConfirmDedupOpen] = useState(false);
  const PAGE_SIZE = 60;

  const dimPals = useMemo(
    () => pals.filter((p) => p.container === 'dimension'),
    [pals],
  );

  const passiveOptions = useMemo(() => {
    const ids = new Set<string>();
    for (const p of dimPals) for (const id of p.passives) ids.add(id);
    return [...ids]
      .map((id) => ({ id, name: PASSIVE_MAP[id]?.name ?? id }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [dimPals]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = dimPals.filter((p) => {
      const meta = getEntityMeta(p.entityId);
      if (!matchesElementFilter(meta.elements, elementFilter)) return false;
      if (passiveFilter !== 'All' && !p.passives.includes(passiveFilter)) return false;
      if (!q) return true;
      const passiveNames = p.passives.map((id) => PASSIVE_MAP[id]?.name ?? id).join(' ');
      return `${p.nickname} ${meta.name} ${meta.id} ${meta.paldeckId} ${getElementSearchAliases(meta.elements)} ${passiveNames}`
        .toLowerCase()
        .includes(q);
    });
    return sortStoragePals(list, sortKey);
  }, [dimPals, search, elementFilter, passiveFilter, sortKey]);

  const duplicateUids = useMemo(() => findDuplicateUidsToRemove(dimPals), [dimPals]);
  const hasFilters = Boolean(search.trim()) || elementFilter !== 'All' || passiveFilter !== 'All';

  const freePalboxSlots = Math.max(
    0,
    palboxCapacity - pals.filter((p) => p.container === 'palbox').length,
  );
  const freePartySlots = Math.max(0, 5 - pals.filter((p) => p.container === 'party').length);
  const freeBaseSlots: Record<number, number> = {
    1: Math.max(0, 20 - pals.filter((p) => p.container === 'base' && (p.baseIndex ?? 1) === 1).length),
    2: Math.max(0, 20 - pals.filter((p) => p.container === 'base' && (p.baseIndex ?? 1) === 2).length),
    3: Math.max(0, 20 - pals.filter((p) => p.container === 'base' && (p.baseIndex ?? 1) === 3).length),
  };

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages - 1);
  const pageItems = filtered.slice(safePage * PAGE_SIZE, (safePage + 1) * PAGE_SIZE);

  function toggleUid(uid: string) {
    setSelectedUids((prev) => {
      const next = new Set(prev);
      if (next.has(uid)) next.delete(uid);
      else next.add(uid);
      return next;
    });
  }

  function toggleSelectAllFiltered() {
    if (filtered.length > 0 && filtered.every((p) => selectedUids.has(p.uid))) {
      setSelectedUids(new Set());
    } else {
      setSelectedUids(new Set(filtered.map((p) => p.uid)));
    }
  }

  const targetUids = Array.from(selectedUids);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4 dark:border-[#222838] dark:bg-[#11151e]">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-indigo-600/15 text-indigo-500">
            <Boxes className="h-5 w-5" />
          </div>
          <div>
            <h1 className="font-display text-lg font-bold text-slate-900 dark:text-white">
              Dimension Pal Storage
            </h1>
            <p className="text-xs tabular-nums text-slate-500 dark:text-slate-400">
              {dimPals.length} Dimensional Pals
              {hasDps && dpsFiles.length > 0
                ? ` · ${dpsFiles.join(', ')}`
                : hasDps
                  ? ' · Linked to *_dps.sav'
                  : ' · Moves save cleanly back to Palbox / Global / *_dps.sav'}
              {duplicateUids.length > 0 && ` · ${duplicateUids.length} duplicate(s)`}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {onAddMultiplePals && (
            <button
              type="button"
              onClick={() => setMultiAddOpen(true)}
              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-indigo-500/45 bg-indigo-500/10 px-3 text-xs font-semibold text-indigo-600 hover:bg-indigo-500/20 dark:text-indigo-300"
            >
              <ListChecks className="h-3.5 w-3.5" />
              <span>Add Pals</span>
            </button>
          )}
          <div className="flex items-center gap-3 font-mono text-xs tabular-nums text-slate-500 dark:text-slate-400">
            <span>Filtered: {filtered.length}</span>
            <span>Selected: {targetUids.length}</span>
          </div>
        </div>
      </div>

      <div className="space-y-2.5 rounded-xl border border-slate-200 bg-white px-4 py-3 dark:border-[#222838] dark:bg-[#11151e]">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-400" />
              <input
                type="text"
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setPage(0);
                }}
                placeholder="Search name, element, passive, ID…"
                className="h-8 w-56 rounded-md border border-slate-300 bg-slate-50 pl-8 pr-7 text-xs text-slate-900 focus:border-blue-500 focus:outline-none dark:border-[#2c3448] dark:bg-[#171c28] dark:text-white"
              />
              {search && (
                <button
                  type="button"
                  aria-label="Clear search"
                  onClick={() => {
                    setSearch('');
                    setPage(0);
                  }}
                  className="absolute right-2 top-2 text-slate-400 hover:text-slate-700 dark:hover:text-white"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            <select
              aria-label="Filter by element"
              value={elementFilter}
              onChange={(e) => {
                setElementFilter(e.target.value);
                setPage(0);
              }}
              className="h-8 rounded-md border border-slate-300 bg-slate-50 px-2 text-xs font-medium text-slate-700 dark:border-[#2c3448] dark:bg-[#171c28] dark:text-slate-200"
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
              onChange={(e) => {
                setPassiveFilter(e.target.value);
                setPage(0);
              }}
              className="h-8 max-w-[160px] rounded-md border border-slate-300 bg-slate-50 px-2 text-xs font-medium text-slate-700 dark:border-[#2c3448] dark:bg-[#171c28] dark:text-slate-200"
            >
              <option value="All">All Passives</option>
              {passiveOptions.map((opt) => (
                <option key={opt.id} value={opt.id}>
                  {opt.name}
                </option>
              ))}
            </select>

            <div className="inline-flex h-8 items-center gap-1 rounded-md border border-slate-300 bg-slate-50 px-2 dark:border-[#2c3448] dark:bg-[#171c28]">
              <ArrowUpDown className="h-3 w-3 text-slate-400" />
              <select
                aria-label="Sort Pals"
                value={sortKey}
                onChange={(e) => {
                  setSortKey(e.target.value as StorageSortKey);
                  setPage(0);
                }}
                className="bg-transparent text-xs font-medium text-slate-700 focus:outline-none dark:text-slate-200"
              >
                <option value="slot">Slot Order</option>
                <option value="level_desc">Level (High→Low)</option>
                <option value="rank_desc">Rank ★ (High→Low)</option>
                <option value="iv_desc">IV Total (High→Low)</option>
                <option value="name">Name (A→Z)</option>
                <option value="element">Element</option>
              </select>
            </div>

            {hasFilters && (
              <button
                type="button"
                onClick={() => {
                  setSearch('');
                  setElementFilter('All');
                  setPassiveFilter('All');
                  setPage(0);
                }}
                className="h-8 rounded-md px-2 text-xs font-semibold text-rose-500 hover:bg-rose-500/10"
              >
                Clear ({filtered.length}/{dimPals.length})
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={toggleSelectAllFiltered}
              className="inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md border border-slate-300 px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-[#2c3448] dark:text-slate-200 dark:hover:bg-[#1a2030]"
            >
              <CheckSquare className="h-3.5 w-3.5" />
              <span>
                {filtered.length > 0 && filtered.every((p) => selectedUids.has(p.uid))
                  ? 'Clear'
                  : `Select (${filtered.length})`}
              </span>
            </button>

            {duplicateUids.length > 0 && (
              <button
                type="button"
                onClick={() => setConfirmDedupOpen(true)}
                className="inline-flex h-8 items-center gap-1 rounded-md border border-amber-500/45 bg-amber-500/10 px-2.5 text-xs font-semibold text-amber-700 hover:bg-amber-500/20 dark:text-amber-300"
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span>Dedupe ({duplicateUids.length})</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => setTransferMode((m) => (m === 'copy' ? 'move' : 'copy'))}
              className="inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md border border-slate-300 px-2.5 text-xs font-medium text-slate-700 dark:border-[#2c3448] dark:text-slate-200"
            >
              <ArrowRightLeft className="h-3.5 w-3.5 text-indigo-500" />
              <span>{transferMode === 'copy' ? 'Copy' : 'Move'}</span>
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 border-t border-slate-100 pt-2.5 dark:border-[#1c2231]">
          <span className="mr-1 font-mono text-[11px] text-slate-500 dark:text-slate-400">
            Selected ({targetUids.length}):
          </span>
          {onBulkEdit && (
            <button
              type="button"
              disabled={targetUids.length === 0}
              onClick={() => setBulkEditOpen(true)}
              className="inline-flex h-7 items-center gap-1 rounded-md border border-fuchsia-500/40 bg-fuchsia-500/10 px-2.5 text-[11px] font-semibold text-fuchsia-600 hover:bg-fuchsia-500/20 disabled:opacity-40 dark:text-fuchsia-300"
            >
              <SlidersHorizontal className="h-3 w-3" />
              <span>Bulk Edit</span>
            </button>
          )}
          <button
            type="button"
            disabled={targetUids.length === 0}
            onClick={() => {
              onTransferPals(targetUids, 'palbox', transferMode);
              if (transferMode === 'move') setSelectedUids(new Set());
            }}
            className="h-7 shrink-0 whitespace-nowrap rounded-md border border-blue-500/40 bg-blue-500/10 px-2.5 text-[11px] font-semibold text-blue-600 hover:bg-blue-500/20 disabled:opacity-40 dark:text-blue-300"
          >
            To Palbox
          </button>
          <button
            type="button"
            disabled={targetUids.length === 0}
            onClick={() => {
              onTransferPals(targetUids, 'party', transferMode);
              if (transferMode === 'move') setSelectedUids(new Set());
            }}
            className="h-7 shrink-0 whitespace-nowrap rounded-md border border-purple-500/40 bg-purple-500/10 px-2.5 text-[11px] font-semibold text-purple-600 hover:bg-purple-500/20 disabled:opacity-40 dark:text-purple-300"
          >
            To Party
          </button>
          <button
            type="button"
            disabled={targetUids.length === 0}
            onClick={() => {
              onTransferPals(targetUids, 'base', transferMode, 1);
              if (transferMode === 'move') setSelectedUids(new Set());
            }}
            className="h-7 shrink-0 whitespace-nowrap rounded-md border border-emerald-500/40 bg-emerald-500/10 px-2.5 text-[11px] font-semibold text-emerald-600 hover:bg-emerald-500/20 disabled:opacity-40 dark:text-emerald-300"
          >
            To {bases[0]?.name || 'Base #1'}
          </button>
          <button
            type="button"
            disabled={targetUids.length === 0}
            onClick={() => {
              onTransferPals(targetUids, 'global', transferMode);
              if (transferMode === 'move') setSelectedUids(new Set());
            }}
            className="h-7 shrink-0 whitespace-nowrap rounded-md border border-sky-500/40 bg-sky-500/10 px-2.5 text-[11px] font-semibold text-sky-600 hover:bg-sky-500/20 disabled:opacity-40 dark:text-sky-300"
          >
            To Global
          </button>
          <button
            type="button"
            disabled={targetUids.length === 0}
            onClick={() => {
              onBulkDelete(targetUids);
              setSelectedUids(new Set());
            }}
            className="inline-flex h-7 shrink-0 items-center gap-1 whitespace-nowrap rounded-md border border-rose-500/40 bg-rose-500/10 px-2.5 text-[11px] font-semibold text-rose-500 hover:bg-rose-500/20 disabled:opacity-40"
          >
            <Trash2 className="h-3 w-3" />
            <span>Delete</span>
          </button>
        </div>
      </div>

      {confirmDedupOpen && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/45 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-800 dark:text-amber-200">
          <span>
            Remove <strong>{duplicateUids.length}</strong> duplicate Dimensional Pals? Keeps the
            highest IV / rank / level copy of each species.
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setConfirmDedupOpen(false)}
              className="h-7 rounded-md border border-amber-500/40 px-2.5 font-semibold hover:bg-amber-500/15"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => {
                onBulkDelete(duplicateUids);
                setSelectedUids(new Set());
                setConfirmDedupOpen(false);
              }}
              className="h-7 rounded-md bg-amber-600 px-3 font-semibold text-white hover:bg-amber-500"
            >
              Remove {duplicateUids.length}
            </button>
          </div>
        </div>
      )}

      {totalPages > 1 && (
        <div className="flex items-center justify-between rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs dark:border-[#222838] dark:bg-[#11151e]">
          <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
            Showing {safePage * PAGE_SIZE + 1}–{Math.min(filtered.length, (safePage + 1) * PAGE_SIZE)} of {filtered.length}
          </span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={safePage === 0}
              onClick={() => setPage((p) => Math.max(0, p - 1))}
              className="h-7 rounded border border-slate-300 px-2.5 font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-40 dark:border-[#2c3448] dark:text-slate-200 dark:hover:bg-[#1a2030]"
            >
              Prev
            </button>
            <span className="px-2 font-mono tabular-nums text-slate-600 dark:text-slate-300">
              {safePage + 1} / {totalPages}
            </span>
            <button
              type="button"
              disabled={safePage >= totalPages - 1}
              onClick={() => setPage((p) => Math.min(totalPages - 1, p + 1))}
              className="h-7 rounded border border-slate-300 px-2.5 font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-40 dark:border-[#2c3448] dark:text-slate-200 dark:hover:bg-[#1a2030]"
            >
              Next
            </button>
          </div>
        </div>
      )}

      {pageItems.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 bg-white px-6 py-12 text-center text-sm text-slate-500 dark:border-[#2a3142] dark:bg-[#11151e] dark:text-slate-400">
          {dimPals.length === 0
            ? 'No Pals stored in Dimension Pal Storage (*_dps.sav) for this save yet. Move Pals here from Palbox or upload a save folder with Players/*_dps.sav.'
            : 'No Dimensional Pals match the current filter.'}
        </div>
      ) : (
        <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
          {pageItems.map((p) => {
            const meta = getEntityMeta(p.entityId);
            const checked = selectedUids.has(p.uid);
            return (
              <div
                key={p.uid}
                className={`flex items-center gap-3 rounded-xl border p-3 transition-colors ${
                  checked
                    ? 'border-blue-500 bg-blue-500/10'
                    : 'border-slate-200 bg-white hover:border-slate-300 dark:border-[#222838] dark:bg-[#11151e] dark:hover:border-[#343d54]'
                }`}
              >
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={() => toggleUid(p.uid)}
                  aria-label={`Select ${p.nickname || meta.name}`}
                  className="h-4 w-4 shrink-0 rounded accent-blue-600"
                />
                <button
                  type="button"
                  onClick={() => onSelectPal(p.uid)}
                  className="flex min-w-0 flex-1 items-center gap-3 text-left"
                >
                  <EntitySprite entityId={p.entityId} instance={p} sizeClass="w-11 h-11" />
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
                    <div className="mt-0.5 flex flex-wrap items-center gap-1.5 font-mono text-[10px] tabular-nums text-slate-500 dark:text-slate-400">
                      <span>Lv.{p.level}</span>
                      <span>· {p.rank}★</span>
                      <span>· #{p.slotIndex + 1}</span>
                      <span>· IV {p.ivs.hp}/{p.ivs.attack}/{p.ivs.defense}</span>
                      <AssetStatusBadge status={resolveEntityAsset(p.entityId).status} compact />
                    </div>
                  </div>
                </button>
              </div>
            );
          })}
        </div>
      )}

      {onBulkEdit && (
        <BulkEditPalsModal
          open={bulkEditOpen}
          selectedCount={targetUids.length}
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
            onBulkEdit(targetUids, opts);
            setBulkEditOpen(false);
          }}
        />
      )}

      {onAddMultiplePals && (
        <MultiSelectAddPalsModal
          open={multiAddOpen}
          availablePalboxSlots={freePalboxSlots}
          availablePartySlots={freePartySlots}
          availableBaseSlots={freeBaseSlots}
          defaultContainer="dimension"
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
      )}
    </div>
  );
}
