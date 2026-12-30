import { useState } from 'react';
import {
  BookMarked,
  ClipboardCopy,
  ClipboardPaste,
  Copy,
  Eraser,
  Heart,
  RotateCcw,
  Search,
  Share2,
  Sparkles,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import {
  BADGE_ICONS,
  getEntityMeta,
  PASSIVE_LIST,
  PASSIVE_MAP,
  SKILL_LIST,
  SKILL_MAP,
  WORK_META,
} from '../assets/entities';
import {
  EXP_TABLE_80,
  getPalXpForLevel,
  LUCKY_PASSIVE_ID,
  MAX_LEVEL,
  MAX_WORK_SUITABILITY,
  resolveActiveSkills,
  resolvePassivesWithLucky,
} from '../data/palworldData';
import type {
  ActiveSkillPreset,
  PalInstance,
  PassivePreset,
  WorkKey,
} from '../types/palstudio';
import { AssetStatusBadge } from './CatalogIntegrityUI';
import { resolveEntityAsset } from '../utils/assetResolver';
import { EditLearnedSkillsModal } from './PalModals';
import { ActiveSkillPresetControl, PassivePresetControl } from './PresetControls';
import { ElementIcon, EntitySprite } from './Sprites';

interface PalDetailEditorProps {
  pal: PalInstance | null;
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
  onUpdate: (next: PalInstance) => void;
  onClone: (source: PalInstance, count?: number) => void;
  hasCopiedBuild?: boolean;
  onCopyBuild?: (source: PalInstance) => void;
  onPasteBuild?: (target: PalInstance) => void;
  onExportPal?: (source: PalInstance) => void;
  onMoveContainer?: (
    uid: string,
    target: 'party' | 'palbox' | 'base' | 'global' | 'dimension',
    baseIndex?: number,
  ) => void;
  onDelete: (uid: string) => void;
}

export function PalDetailEditor({
  pal,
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
  onUpdate,
  onClone,
  hasCopiedBuild = false,
  onCopyBuild,
  onPasteBuild,
  onExportPal,
  onMoveContainer,
  onDelete,
}: PalDetailEditorProps) {
  const [learnedOpen, setLearnedOpen] = useState(false);
  const [activeSkillSlot, setActiveSkillSlot] = useState<number | null>(null);
  const [activeSkillSearch, setActiveSkillSearch] = useState('');
  const [passiveSlot, setPassiveSlot] = useState<number | null>(null);
  const [passiveSearch, setPassiveSearch] = useState('');
  const [selectedPassivePresetId, setSelectedPassivePresetId] = useState<string | null>(
    passivePresets[0]?.id ?? null,
  );
  const [selectedActivePresetId, setSelectedActivePresetId] = useState<string | null>(
    activePresets[0]?.id ?? null,
  );

  if (!pal) return null;

  const meta = getEntityMeta(pal.entityId);
  const computedAtk = Math.round(
    meta.scaling.attack * (0.4 + pal.level * 0.06) + pal.ivs.attack * 1.4 + pal.souls.attack * 8,
  );
  const computedDef = Math.round(
    meta.scaling.defense * (0.4 + pal.level * 0.05) + pal.ivs.defense * 1.1 + pal.souls.defense * 6,
  );
  const computedWork = Math.round(70 + pal.souls.workSpeed * 12);
  const hasLuckyPassive = pal.passives.includes(LUCKY_PASSIVE_ID);

  const effectivePassiveId =
    selectedPassivePresetId && passivePresets.some((p) => p.id === selectedPassivePresetId)
      ? selectedPassivePresetId
      : (passivePresets[0]?.id ?? null);

  const effectiveActiveId =
    selectedActivePresetId && activePresets.some((p) => p.id === selectedActivePresetId)
      ? selectedActivePresetId
      : (activePresets[0]?.id ?? null);

  const { passives: previewPassives, replacedPassiveName } = resolvePassivesWithLucky(
    effectivePassiveId,
    pal.isLucky && hasLuckyPassive,
    passivePresets,
  );
  const previewActiveSkills = effectiveActiveId
    ? resolveActiveSkills(effectiveActiveId, meta.elements, activePresets)
    : [];

  const containerOptionValue =
    pal.container === 'base' ? `base-${pal.baseIndex ?? 1}` : pal.container;

  const levelCap = experimentalMode ? 255 : MAX_LEVEL;
  const ivCap = experimentalMode ? 255 : 100;
  const soulCap = experimentalMode ? 255 : 20;
  const bondCap = experimentalMode ? 255 : 100;
  const workCap = experimentalMode ? 255 : MAX_WORK_SUITABILITY;

  function setWorkLevel(key: WorkKey, current: number) {
    const next = current >= workCap ? 0 : current + 1;
    onUpdate({
      ...pal!,
      workOverrides: { ...pal!.workOverrides, [key]: next },
    });
  }

  function maxAllWork() {
    const nextOverrides: Partial<Record<WorkKey, number>> = { ...pal!.workOverrides };
    for (const w of WORK_META) {
      const current = nextOverrides[w.key] ?? meta.work[w.key] ?? 0;
      if (current > 0 || (meta.work[w.key] ?? 0) > 0) {
        nextOverrides[w.key] = MAX_WORK_SUITABILITY;
      }
    }
    if (Object.values(nextOverrides).every((v) => !v)) {
      nextOverrides.Handiwork = MAX_WORK_SUITABILITY;
      nextOverrides.Transporting = MAX_WORK_SUITABILITY;
    }
    onUpdate({ ...pal!, workOverrides: nextOverrides });
  }

  function applyPassivePreset(presetId: string, forceLuckyPassive = hasLuckyPassive) {
    const { passives } = resolvePassivesWithLucky(presetId, forceLuckyPassive, passivePresets);
    onUpdate({
      ...pal!,
      passives,
    });
  }

  function applyActivePreset(presetId: string) {
    const nextActive = resolveActiveSkills(presetId, meta.elements, activePresets);
    onUpdate({
      ...pal!,
      activeSkills: nextActive,
      learnedSkills: Array.from(new Set([...pal!.learnedSkills, ...nextActive])),
    });
  }

  const filteredActiveSkills = SKILL_LIST.filter((s) => {
    const q = activeSkillSearch.trim().toLowerCase();
    if (!q) return true;
    return s.name.toLowerCase().includes(q) || s.element.toLowerCase().includes(q);
  });

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4">
      <button
        type="button"
        aria-label="Close detail editor"
        onClick={onClose}
        className="fixed inset-0 bg-black/75 backdrop-blur-sm"
      />

      <div
        role="dialog"
        aria-modal="true"
        aria-label={`Edit ${pal.nickname || meta.name}`}
        className="animate-modal-in relative z-10 flex max-h-[94vh] w-full max-w-6xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-[#2a3042] dark:bg-[#0d1017]"
      >
        {/* Top Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-3.5 dark:border-[#202636]">
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex items-center gap-0.5">
              {[1, 2, 3, 4].map((r) => (
                <button
                  key={r}
                  type="button"
                  onClick={() => onUpdate({ ...pal, rank: pal.rank === r ? r - 1 : r })}
                  aria-label={`Set rank ${r}`}
                  className="p-0.5"
                >
                  <Star
                    className={`h-4 w-4 ${
                      pal.rank >= r
                        ? 'fill-amber-400 text-amber-400'
                        : 'text-slate-400 dark:text-slate-600'
                    }`}
                  />
                </button>
              ))}
            </div>

            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={pal.nickname}
                  onChange={(e) => onUpdate({ ...pal, nickname: e.target.value })}
                  className="min-w-0 bg-transparent font-display text-lg font-bold text-slate-900 focus:outline-none dark:text-white"
                />
                {meta.elements.map((el) => (
                  <ElementIcon key={el} element={el} sizeClass="w-4.5 h-4.5" />
                ))}
              </div>
              <div className="flex flex-wrap items-center gap-1.5 font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                <span>
                  {meta.paldeckId} · {meta.id}
                </span>
                <AssetStatusBadge status={resolveEntityAsset(pal.entityId).status} compact />
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {onMoveContainer && (
              <select
                aria-label="Move Pal container"
                value={containerOptionValue}
                onChange={(e) => {
                  const v = e.target.value;
                  if (v.startsWith('base-')) {
                    onMoveContainer(pal.uid, 'base', Number(v.replace('base-', '')) || 1);
                  } else {
                    onMoveContainer(
                      pal.uid,
                      v as 'party' | 'palbox' | 'global' | 'dimension',
                    );
                  }
                }}
                className="h-7 rounded border border-slate-300 bg-slate-50 px-2 text-[11px] font-semibold text-slate-700 focus:outline-none dark:border-[#2c3448] dark:bg-[#171c28] dark:text-slate-200"
              >
                <option value="party">Party</option>
                <option value="palbox">Palbox</option>
                <option value="base-1">Base #1</option>
                <option value="base-2">Base #2</option>
                <option value="base-3">Base #3</option>
                <option value="global">Global Storage</option>
                <option value="dimension">Dimension Storage</option>
              </select>
            )}

            {/* Gender toggle */}
            <div className="flex items-center rounded-md border border-slate-300 bg-slate-100 p-0.5 dark:border-[#2c3448] dark:bg-[#171c28]">
              {(['Male', 'Female'] as const).map((g) => (
                <button
                  key={g}
                  type="button"
                  onClick={() => onUpdate({ ...pal, gender: g })}
                  className={`rounded px-2 py-0.5 text-xs font-bold ${
                    pal.gender === g
                      ? g === 'Male'
                        ? 'bg-sky-500/20 text-sky-600 dark:text-sky-400'
                        : 'bg-pink-500/20 text-pink-600 dark:text-pink-400'
                      : 'text-slate-400'
                  }`}
                >
                  {g === 'Male' ? '♂' : '♀'}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => onUpdate({ ...pal, isAlpha: !pal.isAlpha })}
              className={`inline-flex h-7 items-center gap-1 rounded border px-2 text-[11px] font-medium ${
                pal.isAlpha
                  ? 'border-rose-500/50 bg-rose-500/15 text-rose-500'
                  : 'border-slate-300 text-slate-500 dark:border-[#2c3448]'
              }`}
            >
              <img src={BADGE_ICONS.alpha} alt="" className="h-3.5 w-3.5 object-contain" />
              <span>Alpha</span>
            </button>

            <button
              type="button"
              onClick={() => {
                const nextLucky = !pal.isLucky;
                let nextPassives = pal.passives;
                if (nextLucky) {
                  if (!pal.passives.includes(LUCKY_PASSIVE_ID) && pal.passives.length < 4) {
                    nextPassives = [...pal.passives, LUCKY_PASSIVE_ID];
                  }
                } else {
                  nextPassives = pal.passives.filter((id) => id !== LUCKY_PASSIVE_ID);
                }
                onUpdate({ ...pal, isLucky: nextLucky, passives: nextPassives });
              }}
              className={`inline-flex h-7 items-center gap-1 rounded border px-2 text-[11px] font-medium ${
                pal.isLucky
                  ? 'border-amber-500/50 bg-amber-500/15 text-amber-500'
                  : 'border-slate-300 text-slate-500 dark:border-[#2c3448]'
              }`}
            >
              <img src={BADGE_ICONS.lucky} alt="" className="h-3.5 w-3.5 object-contain" />
              <span>Lucky</span>
            </button>

            <button
              type="button"
              onClick={() => onUpdate({ ...pal, isAwakened: !pal.isAwakened })}
              className={`inline-flex h-7 items-center gap-1 rounded border px-2 text-[11px] font-medium ${
                pal.isAwakened
                  ? 'border-fuchsia-500/50 bg-fuchsia-500/15 text-fuchsia-600 dark:text-fuchsia-300'
                  : 'border-slate-300 text-slate-500 dark:border-[#2c3448]'
              }`}
            >
              <Sparkles className="h-3.5 w-3.5" />
              <span>Awakened</span>
            </button>

            <button
              type="button"
              onClick={() => onUpdate({ ...pal, favorite: !pal.favorite })}
              title="Favorite Pal (saves FavoriteIndex)"
              className={`inline-flex h-7 items-center gap-1 rounded border px-2 text-[11px] font-medium ${
                pal.favorite
                  ? 'border-amber-500/50 bg-amber-500/15 text-amber-600 dark:text-amber-300'
                  : 'border-slate-300 text-slate-500 dark:border-[#2c3448]'
              }`}
            >
              <BookMarked className="h-3.5 w-3.5" />
              <span>Favorite</span>
            </button>

            <button
              type="button"
              onClick={() => onUpdate({ ...pal, hp: pal.maxHp, hunger: 100, san: 100 })}
              title="Heal full"
              className="flex h-7 w-7 items-center justify-center rounded border border-slate-300 text-emerald-500 hover:bg-emerald-500/10 dark:border-[#2c3448]"
            >
              <Heart className="h-3.5 w-3.5" />
            </button>
            {onCopyBuild && (
              <button
                type="button"
                onClick={() => onCopyBuild(pal)}
                title="Copy Pal build (passives, moves, IVs, souls, bond, traits)"
                className="inline-flex h-7 items-center gap-1 rounded border border-slate-300 px-2 text-[11px] font-medium text-slate-600 hover:bg-slate-100 dark:border-[#2c3448] dark:text-slate-300 dark:hover:bg-[#1a2030]"
              >
                <ClipboardCopy className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Copy</span>
              </button>
            )}
            {onPasteBuild && hasCopiedBuild && (
              <button
                type="button"
                onClick={() => onPasteBuild(pal)}
                title="Paste copied Pal build onto this Pal"
                className="inline-flex h-7 items-center gap-1 rounded border border-blue-500/45 bg-blue-500/10 px-2 text-[11px] font-semibold text-blue-600 hover:bg-blue-500/20 dark:text-blue-300"
              >
                <ClipboardPaste className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Paste</span>
              </button>
            )}
            {onExportPal && (
              <button
                type="button"
                onClick={() => onExportPal(pal)}
                title="Copy Pal JSON share code & download .json"
                className="flex h-7 w-7 items-center justify-center rounded border border-slate-300 text-slate-600 hover:bg-slate-100 dark:border-[#2c3448] dark:text-slate-300 dark:hover:bg-[#1a2030]"
              >
                <Share2 className="h-3.5 w-3.5" />
              </button>
            )}
            <div className="inline-flex items-center overflow-hidden rounded border border-slate-300 dark:border-[#2c3448]">
              <button
                type="button"
                onClick={() => onClone(pal, 1)}
                title="Clone ×1"
                className="flex h-7 w-7 items-center justify-center text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-[#1a2030]"
              >
                <Copy className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => onClone(pal, 5)}
                title="Clone ×5 copies with fresh GUIDs"
                className="h-7 border-l border-slate-300 px-1.5 font-mono text-[10px] font-bold text-slate-600 hover:bg-slate-100 dark:border-[#2c3448] dark:text-slate-300 dark:hover:bg-[#1a2030]"
              >
                ×5
              </button>
            </div>
            <button
              type="button"
              onClick={() => {
                onDelete(pal.uid);
                onClose();
              }}
              title="Delete"
              className="flex h-7 w-7 items-center justify-center rounded border border-rose-500/40 text-rose-500 hover:bg-rose-500/10"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              className="flex h-7 w-7 items-center justify-center rounded-full border border-slate-300 text-slate-500 hover:bg-slate-100 dark:border-[#343c52] dark:text-slate-300"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* 3-Column Body */}
        <div className="grid flex-1 gap-6 overflow-y-auto overscroll-contain p-5 lg:grid-cols-[1.05fr_0.95fr_1fr]">
          {/* Left Column: Active Skills, Passive Skills (2x2), Work Suitability */}
          <div className="space-y-5">
            {/* Active Skills */}
            <div>
              <div className="mb-2 flex items-center justify-between">
                <h3 className="text-sm font-semibold text-blue-600 dark:text-blue-400">
                  Active Skills
                </h3>
                <div className="flex items-center gap-1.5 text-slate-500 dark:text-slate-400">
                  <button
                    type="button"
                    onClick={() => setLearnedOpen(true)}
                    title="Learned Skills"
                    className="rounded p-1 hover:bg-slate-100 hover:text-blue-500 dark:hover:bg-[#1a2030]"
                  >
                    <BookMarked className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      onUpdate({
                        ...pal,
                        activeSkills: SKILL_LIST.filter((s) =>
                          meta.elements.includes(s.element),
                        )
                          .slice(0, 3)
                          .map((s) => s.id),
                      })
                    }
                    title="Reset to matching element moves"
                    className="rounded p-1 hover:bg-slate-100 hover:text-blue-500 dark:hover:bg-[#1a2030]"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => onUpdate({ ...pal, activeSkills: [] })}
                    title="Clear Active Skills"
                    className="rounded p-1 hover:bg-slate-100 hover:text-rose-500 dark:hover:bg-[#1a2030]"
                  >
                    <Eraser className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>

              <div className="space-y-1.5">
                {[0, 1, 2].map((slotIdx) => {
                  const skId = pal.activeSkills[slotIdx];
                  const sk = skId ? SKILL_MAP[skId] : undefined;
                  return (
                    <button
                      key={slotIdx}
                      type="button"
                      onClick={() => {
                        setActiveSkillSlot(slotIdx);
                        setActiveSkillSearch('');
                      }}
                      className={`flex h-10 w-full items-center justify-between gap-2 rounded-md border px-3 text-left text-xs transition-colors ${
                        activeSkillSlot === slotIdx
                          ? 'border-blue-500 bg-blue-500/10'
                          : 'border-slate-200 bg-slate-50 hover:border-blue-500/60 dark:border-[#242a3a] dark:bg-[#151924]'
                      }`}
                    >
                      <span className="flex min-w-0 items-center gap-2">
                        {sk && <ElementIcon element={sk.element} sizeClass="w-4 h-4" />}
                        <span
                          className={`truncate font-medium ${
                            sk ? 'text-slate-900 dark:text-white' : 'text-slate-400'
                          }`}
                        >
                          {sk?.name ?? 'Empty'}
                        </span>
                      </span>
                      {sk ? (
                        <span className="font-mono text-[10px] tabular-nums text-slate-500">
                          {sk.power}
                        </span>
                      ) : (
                        <img
                          src="/assets/items/t_pinkcat_icon_normal.webp"
                          alt=""
                          className="h-5 w-5 opacity-45 object-contain"
                        />
                      )}
                    </button>
                  );
                })}
              </div>

              {activeSkillSlot !== null && (
                <div className="mt-2 rounded-md border border-slate-200 bg-slate-50 p-2 dark:border-[#2d3549] dark:bg-[#141822]">
                  <div className="mb-1.5 flex items-center justify-between text-[11px] text-slate-500">
                    <span>Pick active skill for slot {activeSkillSlot + 1}</span>
                    <div className="flex items-center gap-2">
                      {pal.activeSkills[activeSkillSlot] && (
                        <button
                          type="button"
                          onClick={() => {
                            const next = pal.activeSkills.filter((_, idx) => idx !== activeSkillSlot);
                            onUpdate({ ...pal, activeSkills: next });
                            setActiveSkillSlot(null);
                          }}
                          className="text-rose-500 hover:underline"
                        >
                          Clear slot
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setActiveSkillSlot(null)}
                        className="hover:text-slate-900 dark:hover:text-white"
                      >
                        Close
                      </button>
                    </div>
                  </div>
                  <div className="relative mb-1.5">
                    <Search className="pointer-events-none absolute left-2 top-1/2 h-3 w-3 -translate-y-1/2 text-slate-400" />
                    <input
                      type="text"
                      autoFocus
                      value={activeSkillSearch}
                      onChange={(e) => setActiveSkillSearch(e.target.value)}
                      placeholder="Search skill name or element…"
                      className="h-7 w-full rounded border border-slate-300 bg-white pl-7 pr-2 text-xs text-slate-900 focus:border-blue-500 focus:outline-none dark:border-[#2f374c] dark:bg-[#0d1017] dark:text-white"
                    />
                  </div>
                  <div className="max-h-40 space-y-1 overflow-y-auto overscroll-contain">
                    {filteredActiveSkills.map((s) => (
                      <button
                        key={s.id}
                        type="button"
                        onClick={() => {
                          const next = [...pal.activeSkills];
                          next[activeSkillSlot] = s.id;
                          onUpdate({
                            ...pal,
                            activeSkills: next.filter(Boolean).slice(0, 3),
                            learnedSkills: Array.from(new Set([...pal.learnedSkills, s.id])),
                          });
                          setActiveSkillSlot(null);
                        }}
                        className="flex w-full items-center justify-between rounded px-2 py-1 text-left text-xs hover:bg-white dark:hover:bg-[#1f2536]"
                      >
                        <span className="flex min-w-0 items-center gap-1.5">
                          <ElementIcon element={s.element} sizeClass="w-3.5 h-3.5 shrink-0" />
                          <span className="truncate">{s.name}</span>
                        </span>
                        <span className="font-mono text-[10px] tabular-nums text-slate-400">
                          {s.power} Pwr
                        </span>
                      </button>
                    ))}
                    {filteredActiveSkills.length === 0 && (
                      <div className="py-3 text-center text-[11px] text-slate-400">
                        No matching skills
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Passive Skills (2x2 grid) */}
            <div>
              <div className="mb-2 flex items-center justify-between">
                <h3 className="text-sm font-semibold text-blue-600 dark:text-blue-400">
                  Passive Skills
                </h3>
                <button
                  type="button"
                  onClick={() => onUpdate({ ...pal, passives: [] })}
                  title="Clear Passive Skills"
                  className="rounded p-1 text-slate-500 hover:bg-slate-100 hover:text-rose-500 dark:hover:bg-[#1a2030]"
                >
                  <Eraser className="h-3.5 w-3.5" />
                </button>
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                {[0, 1, 2, 3].map((idx) => {
                  const pId = pal.passives[idx];
                  const ps = pId ? PASSIVE_MAP[pId] : undefined;
                  return (
                    <button
                      key={idx}
                      type="button"
                      onClick={() => {
                        setPassiveSlot(idx);
                        setPassiveSearch('');
                      }}
                      className="flex h-11 items-center justify-between gap-2 rounded-md border border-slate-200 bg-slate-50 px-2.5 text-left text-xs transition-colors hover:border-blue-500/60 dark:border-[#242a3a] dark:bg-[#151924]"
                    >
                      <span
                        className={`truncate font-medium ${
                          ps ? 'text-slate-900 dark:text-white' : 'text-slate-400'
                        }`}
                      >
                        {ps?.name ?? 'Empty'}
                      </span>
                      {!ps && (
                        <img
                          src="/assets/items/t_pinkcat_icon_normal.webp"
                          alt=""
                          className="h-5 w-5 opacity-45 object-contain"
                        />
                      )}
                    </button>
                  );
                })}
              </div>

              {passiveSlot !== null && (
                <div className="mt-2 rounded-md border border-slate-200 bg-slate-50 p-2 dark:border-[#2d3549] dark:bg-[#141822]">
                  <div className="mb-1.5 flex items-center justify-between text-[11px] text-slate-500">
                    <span>Pick passive for slot {passiveSlot + 1}</span>
                    <button
                      type="button"
                      onClick={() => setPassiveSlot(null)}
                      className="hover:text-slate-900 dark:hover:text-white"
                    >
                      Close
                    </button>
                  </div>
                  <input
                    type="text"
                    autoFocus
                    value={passiveSearch}
                    onChange={(e) => setPassiveSearch(e.target.value)}
                    placeholder="Search passive skill…"
                    className="mb-1.5 h-7 w-full rounded border border-slate-300 bg-white px-2 text-xs dark:border-[#2f374c] dark:bg-[#0d1017]"
                  />
                  <div className="max-h-36 space-y-1 overflow-y-auto overscroll-contain">
                    {PASSIVE_LIST.filter((p) =>
                      p.name.toLowerCase().includes(passiveSearch.toLowerCase()),
                    ).map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => {
                          const next = [...pal.passives];
                          next[passiveSlot] = p.id;
                          onUpdate({ ...pal, passives: next.filter(Boolean).slice(0, 4) });
                          setPassiveSlot(null);
                        }}
                        className="flex w-full items-center justify-between rounded px-2 py-1 text-left text-xs hover:bg-white dark:hover:bg-[#1f2536]"
                      >
                        <span className="truncate font-medium">{p.name}</span>
                        <span className="font-mono text-[10px] text-slate-400">R{p.rank}</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* Work Suitability */}
            <div>
              <div className="mb-2 flex items-center justify-between">
                <h3 className="text-sm font-semibold text-blue-600 dark:text-blue-400">
                  Work Suitability
                </h3>
                <button
                  type="button"
                  onClick={maxAllWork}
                  className="text-[11px] font-semibold text-blue-600 hover:underline dark:text-blue-400"
                >
                  Max Work Lv. 10
                </button>
              </div>
              <div className="grid grid-cols-5 gap-1.5 sm:grid-cols-6">
                {WORK_META.map((w) => {
                  const baseVal = meta.work[w.key] ?? 0;
                  const val = pal.workOverrides[w.key] ?? baseVal;
                  return (
                    <button
                      key={w.key}
                      type="button"
                      onClick={() => setWorkLevel(w.key, val)}
                      title={`${w.label}: Lv.${val} (click to cycle)`}
                      className={`flex items-center justify-center gap-1 rounded-md border px-1.5 py-1.5 transition-colors ${
                        val > 0
                          ? 'border-blue-500/45 bg-blue-500/12 dark:border-blue-400/40'
                          : 'border-slate-200 bg-slate-50 opacity-50 hover:opacity-100 dark:border-[#242a3a] dark:bg-[#141822]'
                      }`}
                    >
                      <img
                        src={val > 0 ? w.icon : w.offIcon}
                        alt={w.label}
                        className="h-4.5 w-4.5 object-contain"
                      />
                      <span className="font-mono text-[11px] font-bold tabular-nums text-slate-900 dark:text-white">
                        {val}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Center Column: Bio + Large 2D Sprite Portrait */}
          <div className="flex flex-col items-center justify-between gap-4 rounded-xl border border-slate-200 bg-slate-50/70 p-5 text-center dark:border-[#202636] dark:bg-[#121620]">
            <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-300">
              {meta.bio || 'A faithful companion recorded inside this Palworld save file.'}
            </p>

            <div className="flex flex-1 items-center justify-center py-4">
              <EntitySprite
                entityId={pal.entityId}
                sizeClass="w-48 h-48 sm:w-56 sm:h-56"
                roundedClass="rounded-2xl"
              />
            </div>

            <div className="w-full space-y-3 border-t border-slate-200 pt-3 text-left dark:border-[#202636]">
              <div>
                <PassivePresetControl
                  presets={passivePresets}
                  selectedId={effectivePassiveId}
                  onSelect={(id) => setSelectedPassivePresetId(id)}
                  onUpsertPreset={onUpsertPassivePreset}
                  onDeletePreset={onDeletePassivePreset}
                  onResetDefaults={onResetPassivePresets}
                  currentPalPassives={pal.passives}
                  displayPassives={previewPassives}
                  luckySwapNote={
                    replacedPassiveName
                      ? `Lucky Passive ON: swaps least necessary (${replacedPassiveName}) → Lucky`
                      : null
                  }
                  onApply={(presetId) => applyPassivePreset(presetId, pal.isLucky && hasLuckyPassive)}
                />
                {pal.isLucky && effectivePassiveId && (
                  <button
                    type="button"
                    onClick={() => {
                      if (hasLuckyPassive) {
                        onUpdate({
                          ...pal,
                          passives: pal.passives.filter((id) => id !== LUCKY_PASSIVE_ID),
                        });
                      } else {
                        applyPassivePreset(effectivePassiveId, true);
                      }
                    }}
                    className={`mt-1.5 inline-flex items-center gap-1.5 rounded border px-2 py-0.5 text-[10px] font-semibold ${
                      hasLuckyPassive
                        ? 'border-amber-500/50 bg-amber-500/15 text-amber-600 dark:text-amber-300'
                        : 'border-slate-300 text-slate-500 dark:border-[#2c3448] dark:text-slate-400'
                    }`}
                  >
                    <span>
                      Lucky Passive: {hasLuckyPassive ? 'ON (Swaps least necessary slot)' : 'OFF'}
                    </span>
                  </button>
                )}
              </div>

              <div className="border-t border-slate-200 pt-2.5 dark:border-[#202636]">
                <ActiveSkillPresetControl
                  presets={activePresets}
                  selectedId={effectiveActiveId}
                  onSelect={(id) => setSelectedActivePresetId(id)}
                  onUpsertPreset={onUpsertActivePreset}
                  onDeletePreset={onDeleteActivePreset}
                  onResetDefaults={onResetActivePresets}
                  currentPalSkills={pal.activeSkills}
                  previewSkillIds={previewActiveSkills}
                  onApply={(presetId) => applyActivePreset(presetId)}
                />
              </div>
            </div>
          </div>

          {/* Right Column: XP, HP, Hunger, SAN, Stats, Talents (IVs), Souls */}
          <div className="space-y-4">
            <div className="space-y-2.5">
              <div className="flex items-center justify-between gap-3">
                <div className="flex-1">
                  <div className="mb-1 flex justify-between font-mono text-[10px] tabular-nums text-slate-500">
                    <span>XP</span>
                    <span>
                      {pal.xp.toLocaleString()} / {EXP_TABLE_80[80].palTotal.toLocaleString()}
                    </span>
                  </div>
                  <div className="h-2 overflow-hidden rounded bg-slate-200 dark:bg-[#1f2536]">
                    <div
                      className="h-full bg-purple-500"
                      style={{
                        width: `${Math.min(100, (pal.xp / EXP_TABLE_80[80].palTotal) * 100)}%`,
                      }}
                    />
                  </div>
                </div>
                <div className="flex items-center gap-1.5">
                  <div className="flex items-center gap-1 rounded border border-slate-300 bg-slate-50 px-2 py-1 dark:border-[#2b3245] dark:bg-[#171c28]">
                    <span className="text-[10px] text-slate-500">Lvl</span>
                    <input
                      type="number"
                      min={1}
                      max={levelCap}
                      value={pal.level}
                      onChange={(e) => {
                        const nextLevel = Math.max(
                          1,
                          Math.min(levelCap, Number(e.target.value) || 1),
                        );
                        const nextMaxHp = Math.round(
                          520 + nextLevel * 48 * ((meta.scaling.hp || 90) / 90),
                        );
                        onUpdate({
                          ...pal,
                          level: nextLevel,
                          xp: getPalXpForLevel(nextLevel, levelCap),
                          maxHp: nextMaxHp,
                          hp: nextMaxHp,
                        });
                      }}
                      className="w-12 bg-transparent text-center font-mono text-xs font-bold tabular-nums text-slate-900 focus:outline-none dark:text-white"
                    />
                    {experimentalMode && (
                      <span className="rounded bg-amber-500/20 px-1 py-0.5 font-mono text-[8px] font-bold text-amber-500">
                        EXP
                      </span>
                    )}
                  </div>
                  <button
                    type="button"
                    title={`Set Pal to Lv. ${levelCap}`}
                    onClick={() => {
                      const nextMaxHp = Math.round(
                        520 + levelCap * 48 * ((meta.scaling.hp || 90) / 90),
                      );
                      onUpdate({
                        ...pal,
                        level: levelCap,
                        xp: getPalXpForLevel(levelCap, levelCap),
                        maxHp: nextMaxHp,
                        hp: nextMaxHp,
                      });
                    }}
                    className="rounded border border-blue-500/40 bg-blue-500/10 px-2 py-1 text-[10px] font-semibold text-blue-600 transition-colors hover:bg-blue-500/20 dark:text-blue-400"
                  >
                    Max Lv
                  </button>
                </div>
              </div>

              <div>
                <div className="mb-0.5 flex items-center justify-between font-mono text-[10px] tabular-nums">
                  <span className="text-emerald-500">HP</span>
                  {experimentalMode ? (
                    <span className="flex items-center gap-1">
                      <input
                        type="number"
                        aria-label="Pal HP"
                        min={1}
                        max={9999999}
                        value={pal.hp}
                        onChange={(e) => {
                          const v = Math.max(1, Number(e.target.value) || 1);
                          onUpdate({ ...pal, hp: v, maxHp: Math.max(v, pal.maxHp) });
                        }}
                        className="w-16 rounded border border-amber-500/40 bg-transparent px-1 text-right font-mono text-[10px] font-bold"
                      />
                      <span>/</span>
                      <input
                        type="number"
                        aria-label="Pal Max HP"
                        min={1}
                        max={9999999}
                        value={pal.maxHp}
                        onChange={(e) => {
                          const v = Math.max(1, Number(e.target.value) || 1);
                          onUpdate({ ...pal, maxHp: v });
                        }}
                        className="w-16 rounded border border-amber-500/40 bg-transparent px-1 text-right font-mono text-[10px] font-bold"
                      />
                    </span>
                  ) : (
                    <span>
                      {pal.hp} / {pal.maxHp}
                    </span>
                  )}
                </div>
                <div className="h-2.5 overflow-hidden rounded bg-slate-200 dark:bg-[#1f2536]">
                  <div
                    className="h-full bg-emerald-500"
                    style={{ width: `${Math.min(100, (pal.hp / Math.max(1, pal.maxHp)) * 100)}%` }}
                  />
                </div>
              </div>

              <div>
                <div className="mb-0.5 flex justify-between font-mono text-[10px] tabular-nums">
                  <span className="text-amber-500">Hunger</span>
                  <span>
                    {pal.hunger} / {experimentalMode ? 9999 : 100}
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={experimentalMode ? 9999 : 100}
                  value={pal.hunger}
                  onChange={(e) => onUpdate({ ...pal, hunger: Number(e.target.value) })}
                  className="studio-slider w-full bg-amber-500/30"
                />
              </div>

              <div>
                <div className="mb-0.5 flex justify-between font-mono text-[10px] tabular-nums">
                  <span className="text-slate-400">SAN</span>
                  <span>
                    {pal.san} / {experimentalMode ? 9999 : 100}
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={experimentalMode ? 9999 : 100}
                  value={pal.san}
                  onChange={(e) => onUpdate({ ...pal, san: Number(e.target.value) })}
                  className="studio-slider w-full bg-slate-300 dark:bg-[#2a3142]"
                />
              </div>

              <div>
                <div className="mb-0.5 flex justify-between font-mono text-[10px] tabular-nums">
                  <span className="text-pink-500 dark:text-pink-400">Bond</span>
                  <span>
                    {pal.friendship} / {bondCap}
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={bondCap}
                  value={pal.friendship}
                  onChange={(e) => onUpdate({ ...pal, friendship: Number(e.target.value) })}
                  className="studio-slider w-full bg-pink-500/30"
                />
              </div>
            </div>

            {/* Stats */}
            <div className="border-t border-slate-200 pt-3 dark:border-[#202636]">
              <h3 className="mb-2 text-xs font-semibold text-blue-600 dark:text-blue-400">Stats</h3>
              <div className="space-y-1.5 font-mono text-xs tabular-nums">
                <div className="flex justify-between rounded bg-slate-100 px-3 py-1.5 dark:bg-[#151924]">
                  <span className="text-slate-500">Attack</span>
                  <span className="font-bold text-slate-900 dark:text-white">{computedAtk}</span>
                </div>
                <div className="flex justify-between rounded bg-slate-100 px-3 py-1.5 dark:bg-[#151924]">
                  <span className="text-slate-500">Defense</span>
                  <span className="font-bold text-slate-900 dark:text-white">{computedDef}</span>
                </div>
                <div className="flex justify-between rounded bg-slate-100 px-3 py-1.5 dark:bg-[#151924]">
                  <span className="text-slate-500">Work Speed</span>
                  <span className="font-bold text-slate-900 dark:text-white">{computedWork}</span>
                </div>
              </div>
            </div>

            {/* Talents (IVs) */}
            <div className="border-t border-slate-200 pt-3 dark:border-[#202636]">
              <div className="mb-2 flex items-center justify-between">
                <h3 className="text-xs font-semibold text-blue-600 dark:text-blue-400">
                  Talents (IVs){experimentalMode ? ' · 0–255' : ''}
                </h3>
                <button
                  type="button"
                  onClick={() =>
                    onUpdate({ ...pal, ivs: { hp: ivCap, attack: ivCap, defense: ivCap } })
                  }
                  className="text-[11px] font-medium text-blue-500 hover:underline"
                >
                  Max {ivCap}
                </button>
              </div>
              <div className="grid grid-cols-3 gap-2">
                {(['hp', 'attack', 'defense'] as const).map((k) => (
                  <label
                    key={k}
                    className="rounded border border-slate-200 bg-slate-50 px-2 py-1.5 dark:border-[#242a3a] dark:bg-[#151924]"
                  >
                    <span className="block text-[10px] uppercase text-slate-500">{k}</span>
                    <input
                      type="number"
                      min={0}
                      max={ivCap}
                      value={pal.ivs[k]}
                      onChange={(e) =>
                        onUpdate({
                          ...pal,
                          ivs: {
                            ...pal.ivs,
                            [k]: Math.max(0, Math.min(ivCap, Number(e.target.value) || 0)),
                          },
                        })
                      }
                      className="w-full bg-transparent font-mono text-sm font-bold tabular-nums text-slate-900 focus:outline-none dark:text-white"
                    />
                  </label>
                ))}
              </div>
            </div>

            {/* Souls */}
            <div className="border-t border-slate-200 pt-3 dark:border-[#202636]">
              <div className="mb-2 flex items-center justify-between">
                <h3 className="text-xs font-semibold text-blue-600 dark:text-blue-400">
                  Souls{experimentalMode ? ' · 0–255' : ''}
                </h3>
                <button
                  type="button"
                  onClick={() =>
                    onUpdate({
                      ...pal,
                      souls: { hp: soulCap, attack: soulCap, defense: soulCap, workSpeed: soulCap },
                    })
                  }
                  className="text-[11px] font-medium text-blue-500 hover:underline"
                >
                  Fill +{soulCap}
                </button>
              </div>
              <div className="grid grid-cols-2 gap-2">
                {(
                  [
                    { k: 'hp', label: 'HP' },
                    { k: 'attack', label: 'Attack' },
                    { k: 'defense', label: 'Defense' },
                    { k: 'workSpeed', label: 'Work' },
                  ] as const
                ).map((s) => (
                  <label
                    key={s.k}
                    className="flex items-center justify-between rounded border border-slate-200 bg-slate-50 px-2.5 py-1.5 dark:border-[#242a3a] dark:bg-[#151924]"
                  >
                    <span className="text-[11px] text-slate-500">{s.label}</span>
                    <input
                      type="number"
                      min={0}
                      max={soulCap}
                      value={pal.souls[s.k]}
                      onChange={(e) =>
                        onUpdate({
                          ...pal,
                          souls: {
                            ...pal.souls,
                            [s.k]: Math.max(0, Math.min(soulCap, Number(e.target.value) || 0)),
                          },
                        })
                      }
                      className="w-12 bg-transparent text-right font-mono text-xs font-bold tabular-nums text-slate-900 focus:outline-none dark:text-white"
                    />
                  </label>
                ))}
              </div>
            </div>
          </div>
        </div>
      </div>

      <EditLearnedSkillsModal
        open={learnedOpen}
        pal={pal}
        palElements={meta.elements}
        onClose={() => setLearnedOpen(false)}
        onSave={(skillIds) => onUpdate({ ...pal, learnedSkills: skillIds })}
      />
    </div>
  );
}
