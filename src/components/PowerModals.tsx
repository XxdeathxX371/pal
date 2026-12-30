import { useMemo, useRef, useState } from 'react';
import {
  Check,
  CheckCircle2,
  ClipboardPaste,
  Plus,
  Scale,
  Search,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { BADGE_ICONS, getEntityMeta, PASSIVE_MAP, SKILL_MAP, WORK_META } from '../assets/entities';
import { getEntitiesForPicker } from '../data/palworldData';
import type { PalInstance } from '../types/palstudio';
import { ElementIcon, EntitySprite } from './Sprites';

/* ── 1. Side-by-Side Pal Compare Modal ───────────────────────── */
interface PalCompareModalProps {
  open: boolean;
  palA: PalInstance | null;
  palB: PalInstance | null;
  onClose: () => void;
  onDelete: (uid: string) => void;
}

export function PalCompareModal({
  open,
  palA,
  palB,
  onClose,
  onDelete,
}: PalCompareModalProps) {
  if (!open || !palA || !palB) return null;

  const metaA = getEntityMeta(palA.entityId);
  const metaB = getEntityMeta(palB.entityId);

  const rows: { label: string; a: number; b: number; suffix?: string }[] = [
    { label: 'Level', a: palA.level, b: palB.level },
    { label: 'Rank (Stars)', a: palA.rank, b: palB.rank, suffix: '★' },
    { label: 'HP IV', a: palA.ivs.hp, b: palB.ivs.hp },
    { label: 'Attack IV', a: palA.ivs.attack, b: palB.ivs.attack },
    { label: 'Defense IV', a: palA.ivs.defense, b: palB.ivs.defense },
    {
      label: 'IV Total',
      a: palA.ivs.hp + palA.ivs.attack + palA.ivs.defense,
      b: palB.ivs.hp + palB.ivs.attack + palB.ivs.defense,
    },
    { label: 'HP Soul', a: palA.souls.hp, b: palB.souls.hp },
    { label: 'Attack Soul', a: palA.souls.attack, b: palB.souls.attack },
    { label: 'Defense Soul', a: palA.souls.defense, b: palB.souls.defense },
    { label: 'Work Soul', a: palA.souls.workSpeed, b: palB.souls.workSpeed },
    { label: 'Bond', a: palA.friendship, b: palB.friendship, suffix: '%' },
  ];

  const winCls = 'font-bold text-emerald-600 dark:text-emerald-400';
  const tieCls = 'text-slate-700 dark:text-slate-200';
  const loseCls = 'text-slate-400 dark:text-slate-500';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <button
        type="button"
        aria-label="Close compare modal"
        onClick={onClose}
        className="fixed inset-0 bg-black/65 backdrop-blur-[2px]"
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Compare Pals"
        className="animate-modal-in relative z-10 flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xl dark:border-[#2a3040] dark:bg-[#11141c]"
      >
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5 dark:border-[#232938]">
          <div className="flex items-center gap-2">
            <Scale className="h-4 w-4 text-blue-500" />
            <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">
              Side-by-Side Comparison
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="flex h-8 w-8 items-center justify-center rounded-full border border-slate-300 text-slate-500 hover:bg-slate-100 dark:border-[#343b4f] dark:text-slate-300"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-5 space-y-4">
          {/* Header Cards */}
          <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-3">
            {[
              { pal: palA, meta: metaA },
              { pal: palB, meta: metaB },
            ].map(({ pal, meta }, i) => (
              <div
                key={pal.uid}
                className={`rounded-xl border border-slate-200 bg-slate-50/70 p-3 dark:border-[#232938] dark:bg-[#151924] ${
                  i === 1 ? 'col-start-3' : 'col-start-1'
                }`}
              >
                <div className="flex items-center gap-3">
                  <EntitySprite entityId={pal.entityId} instance={pal} sizeClass="w-12 h-12" />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate text-sm font-bold text-slate-900 dark:text-white">
                        {pal.nickname || meta.name}
                      </span>
                      {pal.isAlpha && <img src={BADGE_ICONS.alpha} alt="" className="h-3.5 w-3.5" />}
                      {pal.isLucky && <img src={BADGE_ICONS.lucky} alt="" className="h-3.5 w-3.5" />}
                      {pal.isAwakened && <Sparkles className="h-3.5 w-3.5 text-fuchsia-400" />}
                    </div>
                    <div className="mt-0.5 flex items-center gap-1 font-mono text-[10px] text-slate-500 dark:text-slate-400">
                      <span>{meta.name}</span>
                      <span>· {pal.container}</span>
                    </div>
                  </div>
                </div>
              </div>
            ))}
            <span className="col-start-2 row-start-1 font-mono text-xs font-bold text-slate-400">
              VS
            </span>
          </div>

          {/* Numeric Table */}
          <div className="overflow-hidden rounded-lg border border-slate-200 dark:border-[#232938]">
            {rows.map((r, idx) => (
              <div
                key={r.label}
                className={`grid grid-cols-[1fr_130px_1fr] items-center px-4 py-1.5 font-mono text-xs tabular-nums ${
                  idx % 2 === 0
                    ? 'bg-slate-50/60 dark:bg-[#141822]'
                    : 'bg-white dark:bg-[#11141c]'
                }`}
              >
                <span className={`text-left ${r.a > r.b ? winCls : r.a === r.b ? tieCls : loseCls}`}>
                  {r.a}{r.suffix ?? ''}
                </span>
                <span className="text-center font-sans text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  {r.label}
                </span>
                <span className={`text-right ${r.b > r.a ? winCls : r.a === r.b ? tieCls : loseCls}`}>
                  {r.b}{r.suffix ?? ''}
                </span>
              </div>
            ))}
          </div>

          {/* Passives, Moves, Work */}
          <div className="grid grid-cols-2 gap-3 text-xs">
            {[
              { pal: palA, meta: metaA },
              { pal: palB, meta: metaB },
            ].map(({ pal, meta }) => (
              <div
                key={pal.uid}
                className="space-y-2.5 rounded-xl border border-slate-200 bg-slate-50/70 p-3 dark:border-[#232938] dark:bg-[#151924]"
              >
                <div>
                  <div className="mb-1 text-[10px] font-bold uppercase tracking-wide text-slate-500">
                    Passives ({pal.passives.length})
                  </div>
                  <div className="flex flex-wrap gap-1">
                    {pal.passives.length === 0 ? (
                      <span className="text-slate-400">None</span>
                    ) : (
                      pal.passives.map((id) => (
                        <span
                          key={id}
                          className="rounded border border-slate-300 bg-white px-1.5 py-0.5 text-[11px] font-medium text-slate-700 dark:border-[#2d3548] dark:bg-[#11151e] dark:text-slate-200"
                        >
                          {PASSIVE_MAP[id]?.name ?? id}
                        </span>
                      ))
                    )}
                  </div>
                </div>
                <div>
                  <div className="mb-1 text-[10px] font-bold uppercase tracking-wide text-slate-500">
                    Active Skills ({pal.activeSkills.length})
                  </div>
                  <div className="flex flex-wrap gap-1">
                    {pal.activeSkills.map((id) => (
                      <span
                        key={id}
                        className="rounded border border-purple-500/30 bg-purple-500/10 px-1.5 py-0.5 text-[10px] font-medium text-purple-700 dark:text-purple-300"
                      >
                        {SKILL_MAP[id]?.name ?? id}
                      </span>
                    ))}
                  </div>
                </div>
                <div>
                  <div className="mb-1 text-[10px] font-bold uppercase tracking-wide text-slate-500">
                    Work Suitability
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {WORK_META.filter((w) => (pal.workOverrides[w.key] ?? meta.work[w.key] ?? 0) > 0).map(
                      (w) => (
                        <span
                          key={w.key}
                          className="inline-flex items-center gap-1 font-mono text-[11px] text-slate-700 dark:text-slate-200"
                        >
                          <img src={w.icon} alt={w.label} className="h-3.5 w-3.5" />
                          <span>{pal.workOverrides[w.key] ?? meta.work[w.key]}</span>
                        </span>
                      ),
                    )}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    onDelete(pal.uid);
                    onClose();
                  }}
                  className="inline-flex h-7 w-full items-center justify-center gap-1 rounded-md border border-rose-500/40 bg-rose-500/10 text-[11px] font-semibold text-rose-500 hover:bg-rose-500/20"
                >
                  <Trash2 className="h-3 w-3" />
                  <span>Delete {pal.nickname || meta.name}</span>
                </button>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

/* ── 2. Living Paldeck Tracker Modal ─────────────────────────── */
interface LivingPaldeckModalProps {
  open: boolean;
  pals: PalInstance[];
  onClose: () => void;
  onAddMissing: (entityIds: string[]) => void;
}

export function LivingPaldeckModal({
  open,
  pals,
  onClose,
  onAddMissing,
}: LivingPaldeckModalProps) {
  const [filter, setFilter] = useState<'all' | 'missing' | 'owned'>('missing');
  const [search, setSearch] = useState('');

  const catalog = useMemo(() => getEntitiesForPicker(false), []);
  const ownedIds = useMemo(() => {
    const set = new Set<string>();
    for (const p of pals) {
      set.add(p.entityId);
      if (p.entityId.toUpperCase().startsWith('BOSS_')) set.add(p.entityId.slice(5));
    }
    return set;
  }, [pals]);

  const missingEntities = useMemo(
    () => catalog.filter((e) => !ownedIds.has(e.id)),
    [catalog, ownedIds],
  );
  const ownedCount = catalog.length - missingEntities.length;
  const pct = catalog.length > 0 ? Math.round((ownedCount / catalog.length) * 100) : 0;

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    return catalog.filter((e) => {
      const has = ownedIds.has(e.id);
      if (filter === 'missing' && has) return false;
      if (filter === 'owned' && !has) return false;
      if (!q) return true;
      return `${e.name} ${e.id} ${e.paldeckId}`.toLowerCase().includes(q);
    });
  }, [catalog, ownedIds, filter, search]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <button
        type="button"
        aria-label="Close Living Paldeck"
        onClick={onClose}
        className="fixed inset-0 bg-black/65 backdrop-blur-[2px]"
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Living Paldeck Tracker"
        className="animate-modal-in relative z-10 flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xl dark:border-[#2a3040] dark:bg-[#11141c]"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-5 py-3.5 dark:border-[#232938]">
          <div>
            <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">
              Living Paldeck Tracker
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              <strong className="font-mono text-emerald-600 dark:text-emerald-400">{ownedCount}</strong> / {catalog.length} species owned ({pct}%) across Party, Palbox, Base, Global &amp; Dimension
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="flex h-8 w-8 items-center justify-center rounded-full border border-slate-300 text-slate-500 hover:bg-slate-100 dark:border-[#343b4f] dark:text-slate-300"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="px-5 pt-3">
          <div className="h-2 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-[#1e2433]">
            <div
              className="h-full bg-emerald-500 transition-all"
              style={{ width: `${pct}%` }}
            />
          </div>
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-400" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search Paldeck…"
                  className="h-8 w-48 rounded-md border border-slate-300 bg-slate-50 pl-8 pr-2 text-xs text-slate-900 focus:border-blue-500 focus:outline-none dark:border-[#2c3448] dark:bg-[#171c28] dark:text-white"
                />
              </div>
              <div className="flex rounded-md border border-slate-300 bg-slate-100 p-0.5 dark:border-[#2c3448] dark:bg-[#171c28]">
                {(['missing', 'owned', 'all'] as const).map((f) => (
                  <button
                    key={f}
                    type="button"
                    onClick={() => setFilter(f)}
                    className={`rounded px-2.5 py-1 text-[11px] font-semibold capitalize ${
                      filter === f
                        ? 'bg-white text-slate-900 shadow-sm dark:bg-[#252d42] dark:text-white'
                        : 'text-slate-500 hover:text-slate-900 dark:text-slate-400'
                    }`}
                  >
                    {f === 'missing'
                      ? `Missing (${missingEntities.length})`
                      : f === 'owned'
                        ? `Owned (${ownedCount})`
                        : `All (${catalog.length})`}
                  </button>
                ))}
              </div>
            </div>

            {missingEntities.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  onAddMissing(missingEntities.map((e) => e.id));
                  onClose();
                }}
                className="inline-flex h-8 items-center gap-1.5 rounded-md bg-emerald-600 px-3 text-xs font-semibold text-white hover:bg-emerald-500"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Add All Missing ({missingEntities.length})</span>
              </button>
            )}
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-5">
          {visible.length === 0 ? (
            <div className="py-12 text-center text-sm text-emerald-600 dark:text-emerald-400">
              <CheckCircle2 className="mx-auto mb-2 h-6 w-6" />
              {filter === 'missing'
                ? 'Living Paldeck complete! You own every species.'
                : 'No entries match your search.'}
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-4">
              {visible.map((e) => {
                const owned = ownedIds.has(e.id);
                return (
                  <div
                    key={e.id}
                    className={`flex items-center gap-2 rounded-lg border p-2 ${
                      owned
                        ? 'border-emerald-500/40 bg-emerald-500/8'
                        : 'border-slate-200 bg-slate-50/70 dark:border-[#232938] dark:bg-[#151924]'
                    }`}
                  >
                    <EntitySprite entityId={e.id} sizeClass="w-8 h-8" />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1">
                        <span className="truncate text-xs font-semibold text-slate-900 dark:text-white">
                          {e.name}
                        </span>
                        {owned && <Check className="h-3 w-3 shrink-0 text-emerald-500" />}
                      </div>
                      <div className="flex items-center gap-1 font-mono text-[10px] text-slate-500 dark:text-slate-400">
                        <span>{e.paldeckId}</span>
                        {e.elements.map((el) => (
                          <ElementIcon key={el} element={el} sizeClass="w-3 h-3" />
                        ))}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/* ── 3. Pal Share Code Import Modal ──────────────────────────── */
interface PalShareImportModalProps {
  open: boolean;
  onClose: () => void;
  onImportPals: (pals: PalInstance[]) => void;
}

export function PalShareImportModal({
  open,
  onClose,
  onImportPals,
}: PalShareImportModalProps) {
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  if (!open) return null;

  function parseAndImport(raw: string) {
    setError(null);
    try {
      const parsed = JSON.parse(raw);
      const list = Array.isArray(parsed)
        ? parsed
        : parsed && Array.isArray(parsed.pals)
          ? parsed.pals
          : parsed && typeof parsed === 'object' && parsed.entityId
            ? [parsed]
            : null;
      if (!list || list.length === 0) {
        setError('Paste a valid Pal JSON object or array containing entityId.');
        return;
      }
      onImportPals(list as PalInstance[]);
      setText('');
      onClose();
    } catch {
      setError('Invalid JSON. Make sure you pasted a complete PalForge export.');
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <button
        type="button"
        aria-label="Close share import"
        onClick={onClose}
        className="fixed inset-0 bg-black/65 backdrop-blur-[2px]"
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Import Pal Share Code"
        className="animate-modal-in relative z-10 w-full max-w-lg rounded-xl border border-slate-200 bg-white p-5 shadow-2xl dark:border-[#2a3040] dark:bg-[#11141c]"
      >
        <div className="mb-3 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <ClipboardPaste className="h-4 w-4 text-blue-500" />
            <h2 className="font-display text-base font-bold text-slate-900 dark:text-white">
              Import Pal / Squad JSON
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="rounded-full p-1 text-slate-500 hover:bg-slate-100 dark:hover:bg-[#1c2231]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          rows={7}
          placeholder='Paste exported Pal JSON here (e.g. {"entityId":"Anubis", ...})'
          className="w-full rounded-lg border border-slate-300 bg-slate-50 p-3 font-mono text-[11px] text-slate-900 focus:border-blue-500 focus:outline-none dark:border-[#2c3448] dark:bg-[#0d1017] dark:text-slate-100"
        />

        {error && <p className="mt-2 text-xs text-rose-500">{error}</p>}

        <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
          <div>
            <input
              ref={fileRef}
              type="file"
              accept=".json"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (!file) return;
                void file.text().then((content) => {
                  setText(content);
                  parseAndImport(content);
                });
                e.target.value = '';
              }}
            />
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-slate-300 px-3 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-[#2c3448] dark:text-slate-200 dark:hover:bg-[#1a2030]"
            >
              <Upload className="h-3.5 w-3.5" />
              <span>Upload .json</span>
            </button>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="h-8 rounded-md border border-slate-300 px-3 text-xs font-medium text-slate-600 dark:border-[#2c3448] dark:text-slate-300"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={!text.trim()}
              onClick={() => parseAndImport(text)}
              className="h-8 rounded-md bg-blue-600 px-4 text-xs font-semibold text-white hover:bg-blue-500 disabled:opacity-40"
            >
              Import to Palbox
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
