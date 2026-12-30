import { useEffect, useMemo, useState } from 'react';
import {
  Check,
  Eraser,
  Heart,
  Minus,
  Plus,
  Save,
  Search,
  Sparkles,
  Trash2,
  X,
  Zap,
} from 'lucide-react';
import {
  BADGE_ICONS,
  ENTITY_LIST,
  getEntityMeta,
  SKILL_LIST,
  SKILL_MAP,
} from '../assets/entities';
import {
  BULK_GRANT_ACTIONS,
  getEntitiesForGrantCategory,
  getEntitiesForPicker,
  resolvePassivesWithLucky,
} from '../data/palworldData';
import type {
  ActiveSkillPreset,
  BulkEditOptions,
  BulkGrantCategory,
  BulkGrantOptions,
  MultiSelectAddEntry,
  MultiSelectAddOptions,
  PalElement,
  PalInstance,
  PassivePreset,
} from '../types/palstudio';
import { ActiveSkillPresetControl, PassivePresetControl } from './PresetControls';
import { ElementIcon, EntitySprite } from './Sprites';

/* ── 1. Add a new Pal to your Palbox ─────────────────────────── */
interface AddPalModalProps {
  open: boolean;
  targetSlot: number | null;
  targetContainer?: 'party' | 'palbox' | 'base';
  targetBaseIndex?: number;
  experimentalMode?: boolean;
  onClose: () => void;
  onSave: (entityId: string, nickname: string, slotIndex: number | null) => void;
}

export function AddPalModal({
  open,
  targetSlot,
  targetContainer = 'palbox',
  targetBaseIndex,
  experimentalMode = false,
  onClose,
  onSave,
}: AddPalModalProps) {
  const [search, setSearch] = useState('');
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [selectedId, setSelectedId] = useState('LeafMomonga');
  const [nickname, setNickname] = useState('');
  const [showAllMatches, setShowAllMatches] = useState(false);

  const pickerEntities = useMemo(
    () => (experimentalMode ? ENTITY_LIST : getEntitiesForPicker(false)),
    [experimentalMode],
  );
  const allMatches = useMemo(() => {
    const q = search.trim().toLowerCase();
    return pickerEntities.filter((e) => {
      if (!q) return true;
      return `${e.name} ${e.id} ${e.paldeckId}`.toLowerCase().includes(q);
    });
  }, [pickerEntities, search]);
  const matches = useMemo(
    () => (search.trim() || showAllMatches ? allMatches : allMatches.slice(0, 150)),
    [allMatches, search, showAllMatches],
  );

  if (!open) return null;
  const selected = getEntityMeta(selectedId);
  const modalTitle =
    targetContainer === 'party'
      ? 'Add a new Pal to your Party'
      : targetContainer === 'base'
        ? `Deploy a new Pal to Base #${targetBaseIndex ?? 1}`
        : 'Add a new Pal to your Palbox';

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto overscroll-contain p-4 sm:items-center">
      <button
        type="button"
        aria-label="Close modal"
        onClick={onClose}
        className="fixed inset-0 bg-black/65 backdrop-blur-[2px]"
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label={modalTitle}
        className="animate-modal-in relative z-10 my-auto max-h-[90vh] w-full max-w-md overflow-y-auto overscroll-contain rounded-xl border border-slate-200 bg-white p-5 shadow-2xl dark:border-[#2a3040] dark:bg-[#11141c]"
      >
        <div className="flex items-start justify-between gap-2">
          <div>
            <h2 className="font-display text-xl font-bold text-slate-900 dark:text-white">
              {modalTitle}
            </h2>
            <p className="mt-0.5 flex flex-wrap items-center gap-1.5 font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
              {targetSlot !== null && <span>Target slot #{targetSlot + 1} ·</span>}
              <span
                className={`rounded px-1.5 py-0.5 text-[9px] font-bold uppercase ${
                  experimentalMode
                    ? 'bg-amber-500/20 text-amber-600 dark:text-amber-300'
                    : 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                }`}
              >
                {experimentalMode ? 'Experimental · All Variants' : 'Verified · Deduplicated'}
              </span>
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="flex h-8 w-8 items-center justify-center rounded-full border border-slate-300 text-slate-500 hover:bg-slate-100 dark:border-[#343b4f] dark:text-slate-300 dark:hover:bg-[#1c2130]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Searchable dropdown with thumbnails, #ID, internal name & element icons */}
        <div className="relative mt-4">
          <button
            type="button"
            onClick={() => setDropdownOpen((o) => !o)}
            className="flex h-11 w-full items-center justify-between gap-2 rounded-lg border border-slate-300 bg-slate-50 px-3 text-left text-sm dark:border-[#2e3548] dark:bg-[#171b26]"
          >
            <span className="flex min-w-0 items-center gap-2.5">
              <EntitySprite entityId={selected.id} sizeClass="w-7 h-7" />
              <span className="truncate font-medium text-slate-900 dark:text-white">
                {selected.name}
              </span>
              <span className="truncate font-mono text-[11px] text-slate-500 dark:text-slate-400">
                {selected.id}
              </span>
            </span>
            <span className="flex shrink-0 items-center gap-1">
              {selected.elements.map((el) => (
                <ElementIcon key={el} element={el} sizeClass="w-3.5 h-3.5" />
              ))}
            </span>
          </button>

          {dropdownOpen && (
            <div className="mt-1.5 rounded-lg border border-slate-300 bg-white p-2 shadow-2xl dark:border-[#2e3548] dark:bg-[#141822]">
              <input
                type="text"
                autoFocus
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search Pal, variant, or NPC…"
                className="mb-2 h-8 w-full rounded border border-purple-500/60 bg-slate-50 px-2.5 text-xs text-slate-900 focus:outline-none dark:bg-[#0d1017] dark:text-white"
              />
              <div className="max-h-52 space-y-1 overflow-y-auto overscroll-contain">
                {matches.map((entry) => (
                  <button
                    key={entry.id}
                    type="button"
                    onClick={() => {
                      setSelectedId(entry.id);
                      setDropdownOpen(false);
                    }}
                    className={`flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left transition-colors ${
                      entry.id === selectedId
                        ? 'bg-purple-500/20'
                        : 'hover:bg-slate-100 dark:hover:bg-[#1e2433]'
                    }`}
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      <span className="w-8 shrink-0 font-mono text-[10px] tabular-nums text-slate-400">
                        {entry.paldeckId}
                      </span>
                      <EntitySprite entityId={entry.id} sizeClass="w-7 h-7" />
                      <div className="min-w-0">
                        <div className="truncate text-xs font-semibold text-slate-900 dark:text-white">
                          {entry.name}
                        </div>
                        <div className="truncate font-mono text-[10px] text-slate-500 dark:text-slate-400">
                          {entry.id}
                        </div>
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      {entry.elements.map((el) => (
                        <ElementIcon key={el} element={el} sizeClass="w-4 h-4" />
                      ))}
                    </div>
                  </button>
                ))}
                {!search.trim() && !showAllMatches && allMatches.length > matches.length && (
                  <button
                    type="button"
                    onClick={() => setShowAllMatches(true)}
                    className="mt-1 w-full rounded-md border border-dashed border-slate-300 py-1.5 text-center text-[11px] font-semibold text-blue-600 hover:bg-slate-50 dark:border-[#2e3548] dark:text-blue-400 dark:hover:bg-[#1e2433]"
                  >
                    Show all {allMatches.length} Pals &amp; NPCs
                  </button>
                )}
              </div>
            </div>
          )}
        </div>

        <label className="mt-4 block">
          <span className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
            Nickname
          </span>
          <input
            type="text"
            value={nickname}
            onChange={(e) => setNickname(e.target.value)}
            placeholder={selected.name}
            className="h-9 w-full rounded-md border border-slate-300 bg-slate-50 px-3 text-sm text-slate-900 focus:border-purple-500 focus:outline-none dark:border-[#2e3548] dark:bg-[#171b26] dark:text-white"
          />
        </label>

        <div className="mt-5 flex items-center gap-2">
          <button
            type="button"
            onClick={() => {
              onSave(selectedId, nickname.trim() || selected.name, targetSlot);
              setNickname('');
              onClose();
            }}
            title="Save"
            className="inline-flex h-8 items-center gap-1.5 rounded-md bg-blue-600 px-3.5 text-xs font-semibold text-white hover:bg-blue-500 dark:bg-blue-500"
          >
            <Save className="h-3.5 w-3.5" />
            <span>Save</span>
          </button>
          <button
            type="button"
            onClick={onClose}
            title="Cancel"
            className="inline-flex h-8 items-center gap-1 rounded-md border border-slate-300 px-3 text-xs text-slate-600 hover:bg-slate-100 dark:border-[#2e3548] dark:text-slate-300 dark:hover:bg-[#1c2231]"
          >
            <X className="h-3.5 w-3.5" />
            <span>Cancel</span>
          </button>
        </div>
      </div>
    </div>
  );
}

/* ── 2. Add all Pals to Palbox (Quick Toggles, Split Presets & Grant Actions) ─ */
interface BulkAddPalsModalProps {
  open: boolean;
  availableSlots: number;
  targetContainer?: 'palbox' | 'global';
  currentCount?: number;
  experimentalMode?: boolean;
  passivePresets: PassivePreset[];
  activePresets: ActiveSkillPreset[];
  onUpsertPassivePreset: (preset: PassivePreset) => void;
  onDeletePassivePreset: (id: string) => void;
  onResetPassivePresets: () => void;
  onUpsertActivePreset: (preset: ActiveSkillPreset) => void;
  onDeleteActivePreset: (id: string) => void;
  onResetActivePresets: () => void;
  onClose: () => void;
  onGrant: (category: BulkGrantCategory, options: BulkGrantOptions) => void;
  onExpandPalbox?: () => void;
}

export function BulkAddPalsModal({
  open,
  availableSlots,
  targetContainer = 'palbox',
  currentCount = 0,
  experimentalMode = false,
  passivePresets,
  activePresets,
  onUpsertPassivePreset,
  onDeletePassivePreset,
  onResetPassivePresets,
  onUpsertActivePreset,
  onDeleteActivePreset,
  onResetActivePresets,
  onClose,
  onGrant,
  onExpandPalbox,
}: BulkAddPalsModalProps) {
  const [awakened, setAwakened] = useState(false);
  const [forceAlpha, setForceAlpha] = useState(false);
  const [lucky, setLucky] = useState(false);
  const [includeLuckyPassive, setIncludeLuckyPassive] = useState(false);
  const [maxLevel, setMaxLevel] = useState(false);
  const [maxBond, setMaxBond] = useState(false);
  const [maxWork, setMaxWork] = useState(false);
  const [passivePresetId, setPassivePresetId] = useState<string | null>(null);
  const [activeSkillPresetId, setActiveSkillPresetId] = useState<string | null>(null);

  const grantCounts = useMemo(
    () =>
      BULK_GRANT_ACTIONS.map((action) => ({
        ...action,
        count: getEntitiesForGrantCategory(action.id, experimentalMode).length,
      })),
    [experimentalMode],
  );

  if (!open) return null;

  const effectivePassivePresetId =
    passivePresetId && passivePresets.some((p) => p.id === passivePresetId)
      ? passivePresetId
      : null;
  const effectiveActivePresetId =
    activeSkillPresetId && activePresets.some((p) => p.id === activeSkillPresetId)
      ? activeSkillPresetId
      : null;

  const { passives: resolvedPassives, replacedPassiveName } = resolvePassivesWithLucky(
    effectivePassivePresetId,
    lucky && includeLuckyPassive,
    passivePresets,
  );
  const selectedActivePreset = activePresets.find(
    (a) => a.id === effectiveActivePresetId,
  );

  const isGlobal = targetContainer === 'global';
  const modalTitle = isGlobal ? 'Add all Pals to Global Storage' : 'Add all Pals to Palbox';
  const anyOverCapacity = !isGlobal && grantCounts.some((g) => g.count > availableSlots);

  function buildOptions(): BulkGrantOptions {
    return {
      awakened,
      forceAlpha,
      lucky,
      includeLuckyPassive: lucky && includeLuckyPassive,
      maxLevel,
      maxBond,
      maxWork,
      passivePresetId: effectivePassivePresetId,
      activeSkillPresetId: effectiveActivePresetId,
    };
  }

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto overscroll-contain p-4 sm:items-center">
      <button
        type="button"
        aria-label="Close modal"
        onClick={onClose}
        className="fixed inset-0 bg-black/65 backdrop-blur-[2px]"
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label={modalTitle}
        className="animate-modal-in relative z-10 my-auto flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xl dark:border-[#2a3040] dark:bg-[#11141c]"
      >
        <div className="flex shrink-0 items-start justify-between gap-2 border-b border-slate-200 px-6 py-4 dark:border-[#232938]">
          <div>
            <h2 className="flex flex-wrap items-center gap-2 font-display text-xl font-bold text-slate-900 dark:text-white">
              <span>{modalTitle}</span>
              <span
                className={`rounded border px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase ${
                  experimentalMode
                    ? 'border-amber-500/50 bg-amber-500/15 text-amber-600 dark:text-amber-300'
                    : 'border-emerald-500/40 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                }`}
              >
                {experimentalMode ? 'Experimental · Untameable Unlocked' : 'Verified Tameable Only'}
              </span>
            </h2>
            <p className="mt-1 text-xs text-slate-600 dark:text-slate-300">
              {isGlobal ? (
                <>
                  Currently storing{' '}
                  <span className="font-mono font-semibold tabular-nums text-blue-600 dark:text-blue-400">
                    {currentCount}
                  </span>{' '}
                  Pals in Global Pal Storage (slots expand automatically).
                </>
              ) : (
                <>
                  You currently have{' '}
                  <span className="font-mono font-semibold tabular-nums text-blue-600 dark:text-blue-400">
                    {availableSlots}
                  </span>{' '}
                  available slots in your pal box.
                </>
              )}
              {!experimentalMode && ' Toggle Experimental Mode in Settings to include untameable & duplicate variants.'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-slate-300 text-slate-500 hover:bg-slate-100 dark:border-[#343b4f] dark:text-slate-300 dark:hover:bg-[#1c2130]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Scrollable body: Quick Toggles & Split Presets */}
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-6 py-4">
        <div className="grid gap-4 lg:grid-cols-[0.95fr_1.35fr]">
          {/* Quick Toggles */}
          <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 dark:border-[#232938] dark:bg-[#151924]">
            <h3 className="mb-3 text-sm font-semibold text-slate-900 dark:text-white">
              Quick Toggles
            </h3>

            <div className="space-y-2.5">
              {/* Awakened */}
              <button
                type="button"
                role="switch"
                aria-checked={awakened}
                onClick={() => setAwakened((v) => !v)}
                className={`flex w-full items-center justify-between rounded-lg border px-3 py-2 text-left text-xs font-medium transition-colors ${
                  awakened
                    ? 'border-fuchsia-500/60 bg-fuchsia-500/15 text-fuchsia-700 dark:text-fuchsia-300'
                    : 'border-slate-200 bg-white text-slate-700 dark:border-[#262d3f] dark:bg-[#11151e] dark:text-slate-200'
                }`}
              >
                <span className="flex items-center gap-2">
                  <Sparkles className="h-3.5 w-3.5" />
                  <span>Awakened</span>
                </span>
                <span
                  className={`flex h-5 w-9 shrink-0 items-center rounded-full p-0.5 transition-colors ${
                    awakened ? 'bg-fuchsia-600' : 'bg-slate-300 dark:bg-[#2a3142]'
                  }`}
                >
                  <span
                    className={`h-4 w-4 rounded-full bg-white shadow transition-transform ${
                      awakened ? 'translate-x-4' : 'translate-x-0'
                    }`}
                  />
                </span>
              </button>

              {/* Force Alpha */}
              <button
                type="button"
                role="switch"
                aria-checked={forceAlpha}
                onClick={() => setForceAlpha((v) => !v)}
                className={`flex w-full items-center justify-between rounded-lg border px-3 py-2 text-left text-xs font-medium transition-colors ${
                  forceAlpha
                    ? 'border-rose-500/60 bg-rose-500/15 text-rose-700 dark:text-rose-300'
                    : 'border-slate-200 bg-white text-slate-700 dark:border-[#262d3f] dark:bg-[#11151e] dark:text-slate-200'
                }`}
              >
                <span className="flex items-center gap-2">
                  <img src={BADGE_ICONS.alpha} alt="" className="h-3.5 w-3.5 object-contain" />
                  <span>Force Alpha</span>
                </span>
                <span
                  className={`flex h-5 w-9 shrink-0 items-center rounded-full p-0.5 transition-colors ${
                    forceAlpha ? 'bg-rose-600' : 'bg-slate-300 dark:bg-[#2a3142]'
                  }`}
                >
                  <span
                    className={`h-4 w-4 rounded-full bg-white shadow transition-transform ${
                      forceAlpha ? 'translate-x-4' : 'translate-x-0'
                    }`}
                  />
                </span>
              </button>

              {/* Lucky + Conditional Nested Lucky Passive */}
              <div className="space-y-1.5 rounded-lg border border-slate-200 bg-white p-2 dark:border-[#262d3f] dark:bg-[#11151e]">
                <button
                  type="button"
                  role="switch"
                  aria-checked={lucky}
                  onClick={() =>
                    setLucky((prev) => {
                      const next = !prev;
                      if (!next) setIncludeLuckyPassive(false);
                      return next;
                    })
                  }
                  className="flex w-full items-center justify-between rounded px-1 py-1 text-left text-xs font-medium text-slate-800 dark:text-slate-100"
                >
                  <span className="flex items-center gap-2">
                    <img src={BADGE_ICONS.lucky} alt="" className="h-3.5 w-3.5 object-contain" />
                    <span>Lucky</span>
                  </span>
                  <span
                    className={`flex h-5 w-9 shrink-0 items-center rounded-full p-0.5 transition-colors ${
                      lucky ? 'bg-amber-500' : 'bg-slate-300 dark:bg-[#2a3142]'
                    }`}
                  >
                    <span
                      className={`h-4 w-4 rounded-full bg-white shadow transition-transform ${
                        lucky ? 'translate-x-4' : 'translate-x-0'
                      }`}
                    />
                  </span>
                </button>

                {lucky && (
                  <button
                    type="button"
                    role="switch"
                    aria-checked={includeLuckyPassive}
                    onClick={() => setIncludeLuckyPassive((v) => !v)}
                    className={`flex w-full items-center justify-between rounded-md border px-2.5 py-1.5 text-left text-[11px] font-medium transition-colors ${
                      includeLuckyPassive
                        ? 'border-amber-500/60 bg-amber-500/15 text-amber-700 dark:text-amber-300'
                        : 'border-slate-200 bg-slate-50 text-slate-600 dark:border-[#262d3f] dark:bg-[#161a24] dark:text-slate-300'
                    }`}
                  >
                    <span>Lucky Passive {includeLuckyPassive ? '(Add / Replace)' : '(Off)'}</span>
                    <span
                      className={`flex h-4 w-7 shrink-0 items-center rounded-full p-0.5 transition-colors ${
                        includeLuckyPassive ? 'bg-amber-500' : 'bg-slate-300 dark:bg-[#2a3142]'
                      }`}
                    >
                      <span
                        className={`h-3 w-3 rounded-full bg-white shadow transition-transform ${
                          includeLuckyPassive ? 'translate-x-3' : 'translate-x-0'
                        }`}
                      />
                    </span>
                  </button>
                )}
              </div>

              {/* Separate Max Level, Max Bond & Max Work Lv. 10 toggles */}
              <div className="grid grid-cols-2 gap-2 pt-1">
                <button
                  type="button"
                  aria-pressed={maxLevel}
                  onClick={() => setMaxLevel((v) => !v)}
                  className={`flex h-9 items-center justify-center gap-1.5 rounded-lg border text-xs font-semibold transition-colors ${
                    maxLevel
                      ? 'border-blue-500 bg-blue-600 text-white dark:bg-blue-500'
                      : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-100 dark:border-[#2a3142] dark:bg-[#11151e] dark:text-slate-200'
                  }`}
                >
                  <Zap className="h-3.5 w-3.5" />
                  <span>Max Lv. 80</span>
                </button>

                <button
                  type="button"
                  aria-pressed={maxBond}
                  onClick={() => setMaxBond((v) => !v)}
                  className={`flex h-9 items-center justify-center gap-1.5 rounded-lg border text-xs font-semibold transition-colors ${
                    maxBond
                      ? 'border-pink-500 bg-pink-600 text-white dark:bg-pink-500'
                      : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-100 dark:border-[#2a3142] dark:bg-[#11151e] dark:text-slate-200'
                  }`}
                >
                  <Heart className="h-3.5 w-3.5" />
                  <span>Max Bond</span>
                </button>
              </div>
              <button
                type="button"
                aria-pressed={maxWork}
                onClick={() => setMaxWork((v) => !v)}
                className={`flex h-9 w-full items-center justify-center gap-1.5 rounded-lg border text-xs font-semibold transition-colors ${
                  maxWork
                    ? 'border-emerald-500 bg-emerald-600 text-white dark:bg-emerald-500'
                    : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-100 dark:border-[#2a3142] dark:bg-[#11151e] dark:text-slate-200'
                }`}
              >
                <Sparkles className="h-3.5 w-3.5" />
                <span>Max Work Suitability (Lv. 10)</span>
              </button>
              <p className="font-mono text-[10px] text-slate-500 dark:text-slate-400">
                {maxLevel ? 'Lv. 80 · 4★ · IV 100 · +20 Souls' : 'Standard Lv. 50 stats'}
                {' · '}
                {maxBond ? 'Bond 100%' : 'Bond 50%'}
                {maxWork ? ' · Work Lv. 10' : ''}
              </p>
            </div>
          </div>

          {/* Separate Editable Passive Skill & Active Skill Presets */}
          <div className="space-y-4 rounded-xl border border-slate-200 bg-slate-50/70 p-4 dark:border-[#232938] dark:bg-[#151924]">
            <PassivePresetControl
              presets={passivePresets}
              selectedId={effectivePassivePresetId}
              onSelect={setPassivePresetId}
              onUpsertPreset={onUpsertPassivePreset}
              onDeletePreset={onDeletePassivePreset}
              onResetDefaults={onResetPassivePresets}
              allowNone
              displayPassives={resolvedPassives}
              luckySwapNote={
                replacedPassiveName
                  ? `Lucky Passive ON: swapped least necessary passive (${replacedPassiveName}) → Lucky`
                  : null
              }
            />

            <div className="border-t border-slate-200 pt-3 dark:border-[#232938]">
              <ActiveSkillPresetControl
                presets={activePresets}
                selectedId={effectiveActivePresetId}
                onSelect={setActiveSkillPresetId}
                onUpsertPreset={onUpsertActivePreset}
                onDeletePreset={onDeleteActivePreset}
                onResetDefaults={onResetActivePresets}
                allowNone
                previewSkillIds={selectedActivePreset?.skills}
              />
              {selectedActivePreset?.summary && (
                <p className="mt-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                  {selectedActivePreset.summary}
                </p>
              )}
            </div>
          </div>
        </div>
        </div>

        {/* Pinned Footer: Grant Actions + Close always visible */}
        <div className="shrink-0 border-t border-slate-200 bg-slate-50/90 px-6 py-3.5 dark:border-[#232938] dark:bg-[#0d1017]/95">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-700 dark:text-slate-200">
              Grant Actions
            </h3>
            <div className="flex items-center gap-2">
              {anyOverCapacity && onExpandPalbox && (
                <button
                  type="button"
                  onClick={onExpandPalbox}
                  className="inline-flex h-7 items-center gap-1 rounded-md border border-blue-500/40 bg-blue-500/10 px-2.5 text-[11px] font-semibold text-blue-600 hover:bg-blue-500/20 dark:text-blue-300"
                >
                  <Plus className="h-3 w-3" />
                  <span>Expand Palbox (+600 slots)</span>
                </button>
              )}
              <button
                type="button"
                onClick={onClose}
                className="inline-flex h-7 items-center gap-1 rounded-md border border-purple-500/50 px-3 text-[11px] font-semibold uppercase text-purple-700 hover:bg-purple-500/10 dark:text-purple-300"
              >
                <X className="h-3 w-3" />
                <span>Close</span>
              </button>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
            {grantCounts.map((action) => {
              const over = !isGlobal && action.count > availableSlots;
              return (
                <button
                  key={action.id}
                  type="button"
                  disabled={action.count === 0 || over}
                  title={over ? `Need ${action.count - availableSlots} more Palbox slots` : action.description}
                  onClick={() => {
                    onGrant(action.id, buildOptions());
                    onClose();
                  }}
                  className="flex flex-col items-start justify-between rounded-lg border border-blue-500/35 bg-blue-600/10 px-2.5 py-2 text-left transition-colors hover:border-blue-500 hover:bg-blue-600/20 disabled:cursor-not-allowed disabled:opacity-40 dark:border-blue-400/30 dark:bg-blue-500/10 dark:hover:bg-blue-500/20"
                >
                  <div className="flex w-full items-center justify-between gap-1.5">
                    <span className="truncate text-xs font-bold text-blue-700 dark:text-blue-300">
                      {action.label}
                    </span>
                    <span className="shrink-0 rounded bg-blue-500/20 px-1.5 py-0.5 font-mono text-[10px] font-semibold tabular-nums text-blue-700 dark:text-blue-200">
                      {action.count}
                    </span>
                  </div>
                  <span className="mt-0.5 line-clamp-1 text-[10px] text-slate-500 dark:text-slate-400">
                    {over ? `Need ${action.count - availableSlots} more slots` : action.description}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}

/* ── 2b. Bulk Edit Already-Selected Pals Modal ───────────────── */
interface BulkEditPalsModalProps {
  open: boolean;
  selectedCount: number;
  passivePresets: PassivePreset[];
  activePresets: ActiveSkillPreset[];
  onUpsertPassivePreset: (preset: PassivePreset) => void;
  onDeletePassivePreset: (id: string) => void;
  onResetPassivePresets: () => void;
  onUpsertActivePreset: (preset: ActiveSkillPreset) => void;
  onDeleteActivePreset: (id: string) => void;
  onResetActivePresets: () => void;
  onClose: () => void;
  onApply: (options: BulkEditOptions) => void;
}

export function BulkEditPalsModal({
  open,
  selectedCount,
  passivePresets,
  activePresets,
  onUpsertPassivePreset,
  onDeletePassivePreset,
  onResetPassivePresets,
  onUpsertActivePreset,
  onDeleteActivePreset,
  onResetActivePresets,
  onClose,
  onApply,
}: BulkEditPalsModalProps) {
  const [setAwakened, setSetAwakened] = useState<'keep' | 'on' | 'off'>('keep');
  const [setAlpha, setSetAlpha] = useState<'keep' | 'on' | 'off'>('keep');
  const [setLucky, setSetLucky] = useState<'keep' | 'on' | 'off'>('keep');
  const [includeLuckyPassive, setIncludeLuckyPassive] = useState(false);
  const [maxLevel, setMaxLevel] = useState(false);
  const [maxBond, setMaxBond] = useState(false);
  const [maxWork, setMaxWork] = useState(false);
  const [applyPassives, setApplyPassives] = useState(false);
  const [passivePresetId, setPassivePresetId] = useState<string | null>(
    passivePresets[0]?.id ?? null,
  );
  const [applyActiveSkills, setApplyActiveSkills] = useState(false);
  const [activeSkillPresetId, setActiveSkillPresetId] = useState<string | null>(
    activePresets[0]?.id ?? null,
  );

  if (!open) return null;

  const effectivePassivePresetId =
    passivePresetId && passivePresets.some((p) => p.id === passivePresetId)
      ? passivePresetId
      : (passivePresets[0]?.id ?? null);
  const effectiveActivePresetId =
    activeSkillPresetId && activePresets.some((p) => p.id === activeSkillPresetId)
      ? activeSkillPresetId
      : (activePresets[0]?.id ?? null);

  const { passives: resolvedPassives, replacedPassiveName } = resolvePassivesWithLucky(
    effectivePassivePresetId,
    setLucky === 'on' && includeLuckyPassive,
    passivePresets,
  );
  const selectedActivePreset = activePresets.find((a) => a.id === effectiveActivePresetId);

  const triBtn = (
    label: string,
    val: 'keep' | 'on' | 'off',
    onChange: (next: 'keep' | 'on' | 'off') => void,
  ) => (
    <div className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 dark:border-[#262d3f] dark:bg-[#11151e]">
      <span className="text-xs font-medium text-slate-800 dark:text-slate-100">{label}</span>
      <div className="flex items-center rounded border border-slate-200 bg-slate-100 p-0.5 text-[10px] font-semibold dark:border-[#2b3245] dark:bg-[#171c28]">
        {(['keep', 'on', 'off'] as const).map((opt) => (
          <button
            key={opt}
            type="button"
            onClick={() => onChange(opt)}
            className={`rounded px-2 py-0.5 uppercase transition-colors ${
              val === opt
                ? opt === 'on'
                  ? 'bg-blue-600 text-white'
                  : opt === 'off'
                    ? 'bg-rose-600 text-white'
                    : 'bg-white text-slate-900 shadow-sm dark:bg-[#252c3e] dark:text-white'
                : 'text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
            }`}
          >
            {opt}
          </button>
        ))}
      </div>
    </div>
  );

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto overscroll-contain p-4 sm:items-center">
      <button
        type="button"
        aria-label="Close modal"
        onClick={onClose}
        className="fixed inset-0 bg-black/65 backdrop-blur-[2px]"
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Bulk Edit Selected Pals"
        className="animate-modal-in relative z-10 my-auto flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xl dark:border-[#2a3040] dark:bg-[#11141c]"
      >
        <div className="flex shrink-0 items-start justify-between gap-2 border-b border-slate-200 px-6 py-4 dark:border-[#232938]">
          <div>
            <h2 className="font-display text-xl font-bold text-slate-900 dark:text-white">
              Bulk Edit Selected Pals
            </h2>
            <p className="mt-1 text-xs text-slate-600 dark:text-slate-300">
              Updating{' '}
              <span className="font-mono font-bold tabular-nums text-blue-600 dark:text-blue-400">
                {selectedCount}
              </span>{' '}
              selected Pal{selectedCount === 1 ? '' : 's'} in place without duplicating slots.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-slate-300 text-slate-500 hover:bg-slate-100 dark:border-[#343b4f] dark:text-slate-300 dark:hover:bg-[#1c2130]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-6 py-4">
        <div className="grid gap-4 lg:grid-cols-[0.95fr_1.35fr]">
          {/* Traits & Upgrades */}
          <div className="space-y-2.5 rounded-xl border border-slate-200 bg-slate-50/70 p-4 dark:border-[#232938] dark:bg-[#151924]">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
              Traits & Stat Upgrades
            </h3>
            {triBtn('Awakened', setAwakened, setSetAwakened)}
            {triBtn('Alpha Boss', setAlpha, setSetAlpha)}
            {triBtn('Lucky', setLucky, (v) => {
              setSetLucky(v);
              if (v !== 'on') setIncludeLuckyPassive(false);
            })}

            {setLucky === 'on' && applyPassives && (
              <button
                type="button"
                role="switch"
                aria-checked={includeLuckyPassive}
                onClick={() => setIncludeLuckyPassive((v) => !v)}
                className={`flex w-full items-center justify-between rounded-md border px-3 py-1.5 text-left text-[11px] font-medium ${
                  includeLuckyPassive
                    ? 'border-amber-500/60 bg-amber-500/15 text-amber-700 dark:text-amber-300'
                    : 'border-slate-200 bg-white text-slate-600 dark:border-[#262d3f] dark:bg-[#11151e] dark:text-slate-300'
                }`}
              >
                <span>Lucky Passive {includeLuckyPassive ? '(Add / Replace)' : '(Off)'}</span>
                <span className="font-mono text-[10px] font-bold">
                  {includeLuckyPassive ? 'ON' : 'OFF'}
                </span>
              </button>
            )}

            <div className="grid grid-cols-2 gap-2 pt-2">
              <button
                type="button"
                aria-pressed={maxLevel}
                onClick={() => setMaxLevel((v) => !v)}
                className={`flex h-9 items-center justify-center gap-1.5 rounded-lg border text-xs font-semibold transition-colors ${
                  maxLevel
                    ? 'border-blue-500 bg-blue-600 text-white dark:bg-blue-500'
                    : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-100 dark:border-[#2a3142] dark:bg-[#11151e] dark:text-slate-200'
                }`}
              >
                <Zap className="h-3.5 w-3.5" />
                <span>Max Lv. 80 &amp; IV/Souls</span>
              </button>
              <button
                type="button"
                aria-pressed={maxBond}
                onClick={() => setMaxBond((v) => !v)}
                className={`flex h-9 items-center justify-center gap-1.5 rounded-lg border text-xs font-semibold transition-colors ${
                  maxBond
                    ? 'border-pink-500 bg-pink-600 text-white dark:bg-pink-500'
                    : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-100 dark:border-[#2a3142] dark:bg-[#11151e] dark:text-slate-200'
                }`}
              >
                <Heart className="h-3.5 w-3.5" />
                <span>Max Bond (100%)</span>
              </button>
            </div>
            <button
              type="button"
              aria-pressed={maxWork}
              onClick={() => setMaxWork((v) => !v)}
              className={`flex h-9 w-full items-center justify-center gap-1.5 rounded-lg border text-xs font-semibold transition-colors ${
                maxWork
                  ? 'border-emerald-500 bg-emerald-600 text-white dark:bg-emerald-500'
                  : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-100 dark:border-[#2a3142] dark:bg-[#11151e] dark:text-slate-200'
              }`}
            >
              <Sparkles className="h-3.5 w-3.5" />
              <span>Max All Work Suitability (Lv. 10)</span>
            </button>
          </div>

          {/* Optional Passive & Active Skill Presets */}
          <div className="space-y-4 rounded-xl border border-slate-200 bg-slate-50/70 p-4 dark:border-[#232938] dark:bg-[#151924]">
            <div>
              <label className="mb-2 flex items-center gap-2 text-xs font-semibold text-slate-800 dark:text-slate-100">
                <input
                  type="checkbox"
                  checked={applyPassives}
                  onChange={(e) => setApplyPassives(e.target.checked)}
                  className="h-3.5 w-3.5 rounded accent-blue-600"
                />
                <span>Overwrite Passives with Preset</span>
              </label>
              <div className={applyPassives ? '' : 'pointer-events-none opacity-45'}>
                <PassivePresetControl
                  presets={passivePresets}
                  selectedId={effectivePassivePresetId}
                  onSelect={setPassivePresetId}
                  onUpsertPreset={onUpsertPassivePreset}
                  onDeletePreset={onDeletePassivePreset}
                  onResetDefaults={onResetPassivePresets}
                  displayPassives={resolvedPassives}
                  luckySwapNote={
                    replacedPassiveName
                      ? `Lucky Passive ON: swaps ${replacedPassiveName} → Lucky`
                      : null
                  }
                />
              </div>
            </div>

            <div className="border-t border-slate-200 pt-3 dark:border-[#232938]">
              <label className="mb-2 flex items-center gap-2 text-xs font-semibold text-slate-800 dark:text-slate-100">
                <input
                  type="checkbox"
                  checked={applyActiveSkills}
                  onChange={(e) => setApplyActiveSkills(e.target.checked)}
                  className="h-3.5 w-3.5 rounded accent-purple-600"
                />
                <span>Overwrite Active Moves with Preset</span>
              </label>
              <div className={applyActiveSkills ? '' : 'pointer-events-none opacity-45'}>
                <ActiveSkillPresetControl
                  presets={activePresets}
                  selectedId={effectiveActivePresetId}
                  onSelect={setActiveSkillPresetId}
                  onUpsertPreset={onUpsertActivePreset}
                  onDeletePreset={onDeleteActivePreset}
                  onResetDefaults={onResetActivePresets}
                  previewSkillIds={selectedActivePreset?.skills}
                />
              </div>
            </div>
          </div>
        </div>
        </div>

        <div className="flex shrink-0 justify-end gap-2 border-t border-slate-200 bg-slate-50/90 px-6 py-3.5 dark:border-[#232938] dark:bg-[#0d1017]/95">
          <button
            type="button"
            onClick={onClose}
            className="h-8 rounded-md border border-slate-300 px-3.5 text-xs font-medium text-slate-600 dark:border-[#2d3548] dark:text-slate-300"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => {
              onApply({
                applyPassives,
                passivePresetId: effectivePassivePresetId,
                applyActiveSkills,
                activeSkillPresetId: effectiveActivePresetId,
                setAwakened,
                setAlpha,
                setLucky,
                includeLuckyPassive: setLucky === 'on' && includeLuckyPassive,
                maxLevel,
                maxBond,
                maxWork,
              });
              onClose();
            }}
            className="inline-flex h-8 items-center gap-1.5 rounded-md bg-blue-600 px-4 text-xs font-semibold text-white hover:bg-blue-500 dark:bg-blue-500"
          >
            <Save className="h-3.5 w-3.5" />
            <span>Apply to {selectedCount} Pal{selectedCount === 1 ? '' : 's'}</span>
          </button>
        </div>
      </div>
    </div>
  );
}

/* ── 3. Edit Learned Skills Modal ────────────────────────────── */
interface EditLearnedSkillsModalProps {
  open: boolean;
  pal: PalInstance;
  palElements: PalElement[];
  onClose: () => void;
  onSave: (skillIds: string[]) => void;
}

export function EditLearnedSkillsModal({
  open,
  pal,
  palElements,
  onClose,
  onSave,
}: EditLearnedSkillsModalProps) {
  const [draft, setDraft] = useState<string[]>(pal.learnedSkills);
  const [pickId, setPickId] = useState<string>(SKILL_LIST[0]?.id ?? '');

  if (!open) return null;

  function addSkill() {
    if (!pickId || draft.includes(pickId)) return;
    setDraft((prev) => [...prev, pickId]);
  }

  function learnMatchingElements() {
    const matching = SKILL_LIST.filter((s) => palElements.includes(s.element))
      .slice(0, 12)
      .map((s) => s.id);
    setDraft((prev) => [...new Set([...prev, ...matching])]);
  }

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto overscroll-contain p-4 sm:items-center">
      <button
        type="button"
        aria-label="Close modal"
        onClick={onClose}
        className="fixed inset-0 bg-black/65 backdrop-blur-[2px]"
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Edit Learned Skills"
        className="animate-modal-in relative z-10 my-auto max-h-[90vh] w-full max-w-2xl overflow-y-auto overscroll-contain rounded-xl border border-slate-200 bg-white p-6 shadow-2xl dark:border-[#2a3040] dark:bg-[#11141c]"
      >
        <div className="flex items-start justify-between">
          <h2 className="font-display text-xl font-bold text-slate-900 dark:text-white">
            Edit Learned Skills
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="flex h-8 w-8 items-center justify-center rounded-full border border-slate-300 text-slate-500 hover:bg-slate-100 dark:border-[#343b4f] dark:text-slate-300"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Picker + Add button */}
        <div className="mt-4 flex items-center gap-2">
          <select
            value={pickId}
            onChange={(e) => setPickId(e.target.value)}
            className="h-9 flex-1 rounded-md border border-slate-300 bg-slate-50 px-3 text-xs text-slate-900 dark:border-[#2e3548] dark:bg-[#171b26] dark:text-white"
          >
            {SKILL_LIST.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name} ({s.element} · {s.power} Pwr)
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={addSkill}
            aria-label="Add Skill"
            title="Add Skill"
            className="flex h-9 w-9 items-center justify-center rounded-md bg-blue-600 text-white hover:bg-blue-500 dark:bg-blue-500"
          >
            <Plus className="h-4 w-4" />
          </button>
        </div>

        {/* Skill list or empty mascot state */}
        <div className="mt-4 max-h-72 space-y-1.5 overflow-y-auto overscroll-contain">
          {draft.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-slate-300 py-10 text-sm text-slate-500 dark:border-[#2a3142] dark:text-slate-400">
              <div className="flex items-center gap-2">
                <span className="font-semibold">No skills learned</span>
                <img
                  src="/assets/items/t_pinkcat_icon_normal.webp"
                  alt=""
                  className="h-7 w-7 object-contain"
                />
              </div>
            </div>
          ) : (
            draft.map((id) => {
              const sk = SKILL_MAP[id];
              return (
                <div
                  key={id}
                  className="flex items-center justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 dark:border-[#242a3a] dark:bg-[#171b26]"
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    {sk && <ElementIcon element={sk.element} sizeClass="w-4.5 h-4.5" />}
                    <div className="min-w-0">
                      <div className="truncate text-xs font-semibold text-slate-900 dark:text-white">
                        {sk?.name ?? id}
                      </div>
                      <div className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                        {sk?.description || sk?.element}
                      </div>
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-3">
                    {sk && (
                      <span className="font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-300">
                        {sk.power} Pwr
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={() => setDraft((prev) => prev.filter((x) => x !== id))}
                      aria-label={`Remove ${sk?.name ?? id}`}
                      className="text-slate-400 hover:text-rose-500"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Footer bulk actions */}
        <div className="mt-5 flex flex-wrap items-center justify-end gap-2 border-t border-slate-200 pt-4 dark:border-[#242a3a]">
          <button
            type="button"
            onClick={learnMatchingElements}
            title="Learn All Skills Matching Pal Type"
            className="inline-flex h-8 items-center gap-1.5 rounded-md border border-slate-300 bg-slate-50 px-2.5 text-[11px] font-medium text-slate-700 hover:bg-slate-100 dark:border-[#2e3548] dark:bg-[#171b26] dark:text-slate-300"
          >
            <Sparkles className="h-3.5 w-3.5" />
            <span>Learn Matching Type</span>
          </button>
          <button
            type="button"
            onClick={() => setDraft([])}
            className="inline-flex h-8 items-center gap-1 rounded-md border border-slate-300 px-2.5 text-[11px] font-medium text-slate-600 hover:bg-slate-100 dark:border-[#2e3548] dark:text-slate-300"
          >
            <Eraser className="h-3.5 w-3.5" />
            <span>Clear</span>
          </button>
          <button
            type="button"
            onClick={onClose}
            className="h-8 rounded-md border border-slate-300 px-3 text-xs dark:border-[#2e3548] dark:text-slate-300"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => {
              onSave(draft);
              onClose();
            }}
            className="inline-flex h-8 items-center gap-1 rounded-md bg-blue-600 px-3.5 text-xs font-semibold text-white hover:bg-blue-500 dark:bg-blue-500"
          >
            <Save className="h-3.5 w-3.5" />
            <span>Save</span>
          </button>
        </div>
      </div>
    </div>
  );
}

/* ── 4. Multi-Select Add Pals Modal (Batch Add with Toggles & Presets) ─ */
export const ELEMENT_FILTER_OPTIONS: { value: string; label: string }[] = [
  { value: 'All', label: 'All Elements' },
  { value: 'Neutral', label: 'Neutral' },
  { value: 'Fire', label: 'Fire' },
  { value: 'Water', label: 'Water' },
  { value: 'Leaf', label: 'Leaf (Grass)' },
  { value: 'Electricity', label: 'Electricity (Electric)' },
  { value: 'Ice', label: 'Ice' },
  { value: 'Earth', label: 'Earth (Ground)' },
  { value: 'Dark', label: 'Dark' },
  { value: 'Dragon', label: 'Dragon' },
];

export function matchesElementFilter(elements: string[], filterValue: string): boolean {
  if (filterValue === 'All') return true;
  if (elements.includes(filterValue)) return true;
  if (filterValue === 'Leaf') return elements.includes('Grass');
  if (filterValue === 'Electricity') return elements.includes('Electric');
  if (filterValue === 'Earth') return elements.includes('Ground');
  return false;
}

export function getElementSearchAliases(elements: string[]): string {
  return elements
    .map((el) => {
      if (el === 'Leaf') return 'leaf grass';
      if (el === 'Electricity') return 'electricity electric';
      if (el === 'Earth') return 'earth ground';
      return el.toLowerCase();
    })
    .join(' ');
}

interface MultiSelectAddPalsModalProps {
  open: boolean;
  availablePalboxSlots: number;
  availablePartySlots: number;
  availableBaseSlots: Record<number, number>;
  defaultContainer?: 'palbox' | 'base' | 'party' | 'global' | 'dimension';
  defaultBaseIndex?: number;
  experimentalMode?: boolean;
  passivePresets: PassivePreset[];
  activePresets: ActiveSkillPreset[];
  onUpsertPassivePreset: (preset: PassivePreset) => void;
  onDeletePassivePreset: (id: string) => void;
  onResetPassivePresets: () => void;
  onUpsertActivePreset: (preset: ActiveSkillPreset) => void;
  onDeleteActivePreset: (id: string) => void;
  onResetActivePresets: () => void;
  onClose: () => void;
  onAddMultiple: (entries: MultiSelectAddEntry[], options: MultiSelectAddOptions) => void;
  onExpandPalbox: () => void;
}

export function MultiSelectAddPalsModal({
  open,
  availablePalboxSlots,
  availablePartySlots,
  availableBaseSlots,
  defaultContainer = 'palbox',
  defaultBaseIndex = 1,
  experimentalMode = false,
  passivePresets,
  activePresets,
  onUpsertPassivePreset,
  onDeletePassivePreset,
  onResetPassivePresets,
  onUpsertActivePreset,
  onDeleteActivePreset,
  onResetActivePresets,
  onClose,
  onAddMultiple,
  onExpandPalbox,
}: MultiSelectAddPalsModalProps) {
  const [search, setSearch] = useState('');
  const [elementFilter, setElementFilter] = useState('All');
  const [selectedMap, setSelectedMap] = useState<Map<string, number>>(new Map());
  const [targetContainer, setTargetContainer] = useState<'palbox' | 'base' | 'party' | 'global' | 'dimension'>(defaultContainer);
  const [targetBaseIndex, setTargetBaseIndex] = useState<number>(defaultBaseIndex);
  const [gender, setGender] = useState<'auto' | 'Male' | 'Female'>('auto');
  const [awakened, setAwakened] = useState(false);
  const [forceAlpha, setForceAlpha] = useState(false);
  const [lucky, setLucky] = useState(false);
  const [includeLuckyPassive, setIncludeLuckyPassive] = useState(false);
  const [maxLevel, setMaxLevel] = useState(true);
  const [maxBond, setMaxBond] = useState(true);
  const [maxWork, setMaxWork] = useState(false);
  const [passivePresetId, setPassivePresetId] = useState<string | null>(null);
  const [activeSkillPresetId, setActiveSkillPresetId] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setTargetContainer(defaultContainer);
      setTargetBaseIndex(defaultBaseIndex);
    }
  }, [open, defaultContainer, defaultBaseIndex]);

  const pickerEntities = useMemo(
    () => (experimentalMode ? ENTITY_LIST : getEntitiesForPicker(false)),
    [experimentalMode],
  );

  const filteredEntities = useMemo(() => {
    const q = search.trim().toLowerCase();
    return pickerEntities.filter((e) => {
      if (!matchesElementFilter(e.elements, elementFilter)) return false;
      if (!q) return true;
      return `${e.name} ${e.id} ${e.paldeckId} ${getElementSearchAliases(e.elements)}`
        .toLowerCase()
        .includes(q);
    });
  }, [pickerEntities, search, elementFilter]);

  if (!open) return null;

  const selectedEntries: MultiSelectAddEntry[] = [...selectedMap.entries()].map(
    ([entityId, quantity]) => ({ entityId, quantity }),
  );
  const totalCount = selectedEntries.reduce((sum, item) => sum + item.quantity, 0);
  const availableSlots =
    targetContainer === 'party'
      ? availablePartySlots
      : targetContainer === 'base'
        ? (availableBaseSlots[targetBaseIndex] ?? 20)
        : targetContainer === 'palbox'
          ? availablePalboxSlots
          : 9999;
  const overCapacity = (targetContainer === 'party' || targetContainer === 'base') && totalCount > availableSlots;
  const overPalbox = targetContainer === 'palbox' && totalCount > availablePalboxSlots;

  const effectivePassivePresetId =
    passivePresetId && passivePresets.some((p) => p.id === passivePresetId)
      ? passivePresetId
      : null;
  const effectiveActivePresetId =
    activeSkillPresetId && activePresets.some((p) => p.id === activeSkillPresetId)
      ? activeSkillPresetId
      : null;

  const { passives: resolvedPassives, replacedPassiveName } = resolvePassivesWithLucky(
    effectivePassivePresetId,
    lucky && includeLuckyPassive,
    passivePresets,
  );
  const selectedActivePreset = activePresets.find((a) => a.id === effectiveActivePresetId);

  function toggleEntity(entityId: string) {
    setSelectedMap((prev) => {
      const next = new Map(prev);
      if (next.has(entityId)) next.delete(entityId);
      else next.set(entityId, 1);
      return next;
    });
  }

  function updateQty(entityId: string, delta: number) {
    setSelectedMap((prev) => {
      const next = new Map(prev);
      const cur = next.get(entityId) ?? 0;
      const nxt = cur + delta;
      if (nxt <= 0) next.delete(entityId);
      else next.set(entityId, Math.min(20, nxt));
      return next;
    });
  }

  function selectVisible() {
    setSelectedMap((prev) => {
      const next = new Map(prev);
      for (const e of filteredEntities.slice(0, 60)) {
        if (!next.has(e.id)) next.set(e.id, 1);
      }
      return next;
    });
  }

  const targetLabel =
    targetContainer === 'party'
      ? 'Party'
      : targetContainer === 'base'
        ? `Base #${targetBaseIndex}`
        : targetContainer === 'global'
          ? 'Global Storage'
          : targetContainer === 'dimension'
            ? 'Dimension Storage'
            : 'Palbox';

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto overscroll-contain p-4 sm:items-center">
      <button
        type="button"
        aria-label="Close modal"
        onClick={onClose}
        className="fixed inset-0 bg-black/65 backdrop-blur-[2px]"
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Add Selected Pals"
        className="animate-modal-in relative z-10 my-auto flex max-h-[90vh] w-full max-w-5xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xl dark:border-[#2a3040] dark:bg-[#11141c]"
      >
        {/* Pinned Header */}
        <div className="flex shrink-0 items-start justify-between gap-2 border-b border-slate-200 px-6 py-4 dark:border-[#232938]">
          <div>
            <h2 className="flex flex-wrap items-center gap-2 font-display text-xl font-bold text-slate-900 dark:text-white">
              <span>Add Selected Pals</span>
              <span
                className={`rounded border px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase ${
                  experimentalMode
                    ? 'border-amber-500/50 bg-amber-500/15 text-amber-600 dark:text-amber-300'
                    : 'border-emerald-500/40 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                }`}
              >
                {experimentalMode ? 'Experimental · All Variants' : 'Verified · Deduplicated'}
              </span>
            </h2>
            <p className="mt-1 text-xs text-slate-600 dark:text-slate-300">
              Selected{' '}
              <span className="font-mono font-bold tabular-nums text-blue-600 dark:text-blue-400">
                {totalCount}
              </span>{' '}
              Pal{totalCount === 1 ? '' : 's'} ({selectedEntries.length} unique) ·{' '}
              <span className="font-mono font-semibold tabular-nums">{availableSlots}</span>{' '}
              free slot{availableSlots === 1 ? '' : 's'} in {targetLabel}.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-slate-300 text-slate-500 hover:bg-slate-100 dark:border-[#343b4f] dark:text-slate-300 dark:hover:bg-[#1c2130]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Scrollable Two-Column Body */}
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-6 py-4">
          <div className="grid gap-4 lg:grid-cols-[1.05fr_1.15fr]">
            {/* Left Column: Searchable Multi-Select Picker + Selected Queue */}
            <div className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-slate-50/70 p-4 dark:border-[#232938] dark:bg-[#151924]">
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative min-w-[160px] flex-1">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Search Pal, variant, ID, element…"
                    className="h-8 w-full rounded-md border border-slate-300 bg-white pl-8 pr-7 text-xs text-slate-900 focus:border-blue-500 focus:outline-none dark:border-[#2e3548] dark:bg-[#0d1017] dark:text-white"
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
                  className="h-8 rounded-md border border-slate-300 bg-white px-2 text-xs text-slate-900 dark:border-[#2e3548] dark:bg-[#0d1017] dark:text-slate-200"
                >
                  {ELEMENT_FILTER_OPTIONS.map((el) => (
                    <option key={el.value} value={el.value}>
                      {el.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                <span className="font-mono tabular-nums">
                  {filteredEntities.length} match{filteredEntities.length === 1 ? '' : 'es'}
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={selectVisible}
                    className="font-semibold text-blue-600 hover:underline dark:text-blue-400"
                  >
                    Select visible
                  </button>
                  {selectedEntries.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setSelectedMap(new Map())}
                      className="font-semibold text-rose-600 hover:underline dark:text-rose-400"
                    >
                      Clear ({selectedEntries.length})
                    </button>
                  )}
                </div>
              </div>

              {/* Scrollable Checkbox Rows */}
              <div className="max-h-64 space-y-1 overflow-y-auto overscroll-contain rounded-lg border border-slate-200 bg-white p-1.5 dark:border-[#262d3f] dark:bg-[#0d1017]">
                {filteredEntities.slice(0, 200).map((entry) => {
                  const qty = selectedMap.get(entry.id) ?? 0;
                  const checked = qty > 0;
                  return (
                    <div
                      key={entry.id}
                      className={`flex items-center justify-between gap-2 rounded-md px-2 py-1.5 transition-colors ${
                        checked
                          ? 'bg-blue-500/15 ring-1 ring-inset ring-blue-500/40'
                          : 'hover:bg-slate-100 dark:hover:bg-[#191f2d]'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => toggleEntity(entry.id)}
                        className="flex min-w-0 flex-1 items-center gap-2 text-left"
                      >
                        <span
                          className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border transition-colors ${
                            checked
                              ? 'border-blue-500 bg-blue-600 text-white'
                              : 'border-slate-300 bg-white text-transparent dark:border-[#343c52] dark:bg-[#171c28]'
                          }`}
                        >
                          <Check className="h-3 w-3" />
                        </span>
                        <span className="w-8 shrink-0 font-mono text-[10px] tabular-nums text-slate-400">
                          {entry.paldeckId}
                        </span>
                        <EntitySprite entityId={entry.id} sizeClass="w-7 h-7" />
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-xs font-semibold text-slate-900 dark:text-white">
                            {entry.name}
                          </div>
                          <div className="truncate font-mono text-[10px] text-slate-500 dark:text-slate-400">
                            {entry.id}
                          </div>
                        </div>
                      </button>
                      <div className="flex shrink-0 items-center gap-1.5">
                        {checked && (
                          <div className="flex items-center rounded border border-blue-500/40 bg-white font-mono text-[10px] dark:bg-[#11151e]">
                            <button
                              type="button"
                              aria-label={`Decrease ${entry.name}`}
                              onClick={() => updateQty(entry.id, -1)}
                              className="px-1 py-0.5 text-slate-500 hover:text-rose-500"
                            >
                              <Minus className="h-2.5 w-2.5" />
                            </button>
                            <span className="px-1 font-bold tabular-nums text-blue-600 dark:text-blue-300">
                              {qty}
                            </span>
                            <button
                              type="button"
                              aria-label={`Increase ${entry.name}`}
                              onClick={() => updateQty(entry.id, 1)}
                              className="px-1 py-0.5 text-slate-500 hover:text-blue-500"
                            >
                              <Plus className="h-2.5 w-2.5" />
                            </button>
                          </div>
                        )}
                        <span className="flex items-center gap-0.5">
                          {entry.elements.map((el) => (
                            <ElementIcon key={el} element={el} sizeClass="w-3.5 h-3.5" />
                          ))}
                        </span>
                      </div>
                    </div>
                  );
                })}
                {filteredEntities.length === 0 && (
                  <div className="py-8 text-center text-xs text-slate-400">
                    No Pals match your search.
                  </div>
                )}
              </div>

              {/* Selected Queue Chips */}
              {selectedEntries.length > 0 && (
                <div className="max-h-24 overflow-y-auto overscroll-contain rounded-lg border border-slate-200 bg-white p-2 dark:border-[#262d3f] dark:bg-[#11151e]">
                  <div className="flex flex-wrap gap-1.5">
                    {selectedEntries.map(({ entityId, quantity }) => {
                      const meta = getEntityMeta(entityId);
                      return (
                        <span
                          key={entityId}
                          className="inline-flex items-center gap-1.5 rounded-md border border-blue-500/35 bg-blue-500/10 py-0.5 pl-1 pr-1.5 text-[11px] font-medium text-blue-700 dark:text-blue-300"
                        >
                          <EntitySprite entityId={entityId} sizeClass="w-4 h-4" />
                          <span className="max-w-[110px] truncate">{meta.name}</span>
                          {quantity > 1 && (
                            <span className="font-mono text-[10px] font-bold">×{quantity}</span>
                          )}
                          <button
                            type="button"
                            aria-label={`Remove ${meta.name}`}
                            onClick={() => toggleEntity(entityId)}
                            className="text-blue-500 hover:text-rose-500"
                          >
                            <X className="h-3 w-3" />
                          </button>
                        </span>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

            {/* Right Column: Target, Quick Toggles & Presets */}
            <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50/70 p-4 dark:border-[#232938] dark:bg-[#151924]">
              <div className="grid gap-2 sm:grid-cols-[1.3fr_0.9fr]">
                <div>
                  <span className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                    Destination
                  </span>
                  <div className="flex flex-wrap gap-1">
                    {(['palbox', 'base', 'party', 'global', 'dimension'] as const).map((c) => (
                      <button
                        key={c}
                        type="button"
                        onClick={() => setTargetContainer(c)}
                        className={`h-8 rounded-md border px-2 text-[11px] font-semibold capitalize transition-colors ${
                          targetContainer === c
                            ? 'border-blue-500 bg-blue-600 text-white dark:bg-blue-500'
                            : 'border-slate-300 bg-white text-slate-700 dark:border-[#2a3142] dark:bg-[#11151e] dark:text-slate-300'
                        }`}
                      >
                        {c === 'dimension' ? 'Dim.' : c}
                      </button>
                    ))}
                    {targetContainer === 'base' && (
                      <select
                        aria-label="Target base"
                        value={targetBaseIndex}
                        onChange={(e) => setTargetBaseIndex(Number(e.target.value))}
                        className="h-8 rounded-md border border-slate-300 bg-white px-2 text-xs text-slate-900 dark:border-[#2a3142] dark:bg-[#11151e] dark:text-white"
                      >
                        {[1, 2, 3].map((idx) => (
                          <option key={idx} value={idx}>
                            Base #{idx} ({availableBaseSlots[idx] ?? 20} free)
                          </option>
                        ))}
                      </select>
                    )}
                  </div>
                </div>
                <div>
                  <span className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                    Gender
                  </span>
                  <div className="flex gap-1">
                    {(['auto', 'Male', 'Female'] as const).map((g) => (
                      <button
                        key={g}
                        type="button"
                        onClick={() => setGender(g)}
                        className={`h-8 flex-1 rounded-md border px-2 text-[11px] font-semibold capitalize transition-colors ${
                          gender === g
                            ? 'border-blue-500 bg-blue-600 text-white dark:bg-blue-500'
                            : 'border-slate-300 bg-white text-slate-700 dark:border-[#2a3142] dark:bg-[#11151e] dark:text-slate-300'
                        }`}
                      >
                        {g === 'auto' ? 'Auto' : g === 'Male' ? '♂' : '♀'}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* Quick Toggles */}
              <div className="space-y-2 border-t border-slate-200 pt-3 dark:border-[#232938]">
                <div className="grid grid-cols-3 gap-2">
                  <button
                    type="button"
                    role="switch"
                    aria-checked={awakened}
                    onClick={() => setAwakened((v) => !v)}
                    className={`flex h-9 items-center justify-center gap-1.5 rounded-lg border text-xs font-semibold transition-colors ${
                      awakened
                        ? 'border-fuchsia-500/70 bg-fuchsia-600 text-white'
                        : 'border-slate-300 bg-white text-slate-700 dark:border-[#2a3142] dark:bg-[#11151e] dark:text-slate-200'
                    }`}
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    <span>Awakened</span>
                  </button>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={forceAlpha}
                    onClick={() => setForceAlpha((v) => !v)}
                    className={`flex h-9 items-center justify-center gap-1.5 rounded-lg border text-xs font-semibold transition-colors ${
                      forceAlpha
                        ? 'border-rose-500/70 bg-rose-600 text-white'
                        : 'border-slate-300 bg-white text-slate-700 dark:border-[#2a3142] dark:bg-[#11151e] dark:text-slate-200'
                    }`}
                  >
                    <img src={BADGE_ICONS.alpha} alt="" className="h-3.5 w-3.5 object-contain" />
                    <span>Alpha</span>
                  </button>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={lucky}
                    onClick={() =>
                      setLucky((prev) => {
                        const next = !prev;
                        if (!next) setIncludeLuckyPassive(false);
                        return next;
                      })
                    }
                    className={`flex h-9 items-center justify-center gap-1.5 rounded-lg border text-xs font-semibold transition-colors ${
                      lucky
                        ? 'border-amber-500/70 bg-amber-500 text-white'
                        : 'border-slate-300 bg-white text-slate-700 dark:border-[#2a3142] dark:bg-[#11151e] dark:text-slate-200'
                    }`}
                  >
                    <img src={BADGE_ICONS.lucky} alt="" className="h-3.5 w-3.5 object-contain" />
                    <span>Lucky</span>
                  </button>
                </div>

                {lucky && (
                  <button
                    type="button"
                    role="switch"
                    aria-checked={includeLuckyPassive}
                    onClick={() => setIncludeLuckyPassive((v) => !v)}
                    className={`flex w-full items-center justify-between rounded-md border px-2.5 py-1.5 text-left text-[11px] font-medium transition-colors ${
                      includeLuckyPassive
                        ? 'border-amber-500/60 bg-amber-500/15 text-amber-700 dark:text-amber-300'
                        : 'border-slate-200 bg-white text-slate-600 dark:border-[#262d3f] dark:bg-[#11151e] dark:text-slate-300'
                    }`}
                  >
                    <span>Lucky Passive {includeLuckyPassive ? '(Add / Replace)' : '(Off)'}</span>
                    <span className="font-mono text-[10px] font-bold">
                      {includeLuckyPassive ? 'ON' : 'OFF'}
                    </span>
                  </button>
                )}

                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    aria-pressed={maxLevel}
                    onClick={() => setMaxLevel((v) => !v)}
                    className={`flex h-9 items-center justify-center gap-1.5 rounded-lg border text-xs font-semibold transition-colors ${
                      maxLevel
                        ? 'border-blue-500 bg-blue-600 text-white dark:bg-blue-500'
                        : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-100 dark:border-[#2a3142] dark:bg-[#11151e] dark:text-slate-200'
                    }`}
                  >
                    <Zap className="h-3.5 w-3.5" />
                    <span>Max Lv. 80</span>
                  </button>
                  <button
                    type="button"
                    aria-pressed={maxBond}
                    onClick={() => setMaxBond((v) => !v)}
                    className={`flex h-9 items-center justify-center gap-1.5 rounded-lg border text-xs font-semibold transition-colors ${
                      maxBond
                        ? 'border-pink-500 bg-pink-600 text-white dark:bg-pink-500'
                        : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-100 dark:border-[#2a3142] dark:bg-[#11151e] dark:text-slate-200'
                    }`}
                  >
                    <Heart className="h-3.5 w-3.5" />
                    <span>Max Bond</span>
                  </button>
                </div>
                <button
                  type="button"
                  aria-pressed={maxWork}
                  onClick={() => setMaxWork((v) => !v)}
                  className={`flex h-9 w-full items-center justify-center gap-1.5 rounded-lg border text-xs font-semibold transition-colors ${
                    maxWork
                      ? 'border-emerald-500 bg-emerald-600 text-white dark:bg-emerald-500'
                      : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-100 dark:border-[#2a3142] dark:bg-[#11151e] dark:text-slate-200'
                  }`}
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  <span>Max Work Suitability (Lv. 10)</span>
                </button>
                <p className="font-mono text-[10px] text-slate-500 dark:text-slate-400">
                  {maxLevel ? 'Lv. 80 · 4★ · IV 100 · +20 Souls' : 'Standard Lv. 50 stats'}
                  {' · '}
                  {maxBond ? 'Bond 100%' : 'Bond 50%'}
                  {maxWork ? ' · Work Lv. 10' : ''}
                </p>
              </div>

              {/* Editable Passive & Active Skill Presets */}
              <div className="space-y-3 border-t border-slate-200 pt-3 dark:border-[#232938]">
                <PassivePresetControl
                  presets={passivePresets}
                  selectedId={effectivePassivePresetId}
                  onSelect={setPassivePresetId}
                  onUpsertPreset={onUpsertPassivePreset}
                  onDeletePreset={onDeletePassivePreset}
                  onResetDefaults={onResetPassivePresets}
                  allowNone
                  displayPassives={resolvedPassives}
                  luckySwapNote={
                    replacedPassiveName
                      ? `Lucky Passive ON: swapped ${replacedPassiveName} → Lucky`
                      : null
                  }
                />

                <div className="border-t border-slate-200 pt-3 dark:border-[#232938]">
                  <ActiveSkillPresetControl
                    presets={activePresets}
                    selectedId={effectiveActivePresetId}
                    onSelect={setActiveSkillPresetId}
                    onUpsertPreset={onUpsertActivePreset}
                    onDeletePreset={onDeleteActivePreset}
                    onResetDefaults={onResetActivePresets}
                    allowNone
                    previewSkillIds={selectedActivePreset?.skills}
                  />
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Pinned Footer */}
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-slate-200 bg-slate-50/90 px-6 py-3.5 dark:border-[#232938] dark:bg-[#0d1017]/95">
          <div className="text-[11px] text-slate-500 dark:text-slate-400">
            {overCapacity ? (
              <span className="font-semibold text-rose-500">
                Not enough slots in {targetLabel} ({availableSlots} free, need {totalCount}).
              </span>
            ) : overPalbox ? (
              <button
                type="button"
                onClick={onExpandPalbox}
                className="inline-flex items-center gap-1 font-semibold text-blue-600 hover:underline dark:text-blue-400"
              >
                <Plus className="h-3 w-3" />
                <span>Auto-expand Palbox capacity (+600 slots)</span>
              </button>
            ) : (
              <span>
                Ready to add {totalCount} Pal{totalCount === 1 ? '' : 's'} into {targetLabel}.
              </span>
            )}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="h-8 rounded-md border border-slate-300 px-3.5 text-xs font-medium text-slate-600 dark:border-[#2d3548] dark:text-slate-300"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={totalCount === 0 || overCapacity}
              onClick={() => {
                onAddMultiple(selectedEntries, {
                  awakened,
                  forceAlpha,
                  lucky,
                  includeLuckyPassive: lucky && includeLuckyPassive,
                  maxLevel,
                  maxBond,
                  maxWork,
                  passivePresetId: effectivePassivePresetId,
                  activeSkillPresetId: effectiveActivePresetId,
                  targetContainer,
                  targetBaseIndex: targetContainer === 'base' ? targetBaseIndex : undefined,
                  gender,
                });
                setSelectedMap(new Map());
                onClose();
              }}
              className="inline-flex h-8 items-center gap-1.5 rounded-md bg-blue-600 px-4 text-xs font-semibold text-white hover:bg-blue-500 disabled:cursor-not-allowed disabled:opacity-40 dark:bg-blue-500"
            >
              <Save className="h-3.5 w-3.5" />
              <span>
                Add {totalCount} Pal{totalCount === 1 ? '' : 's'} → {targetLabel}
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
