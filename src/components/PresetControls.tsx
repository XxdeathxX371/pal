import { useState } from 'react';
import { Check, Edit3, Plus, RotateCcw, Sparkles, Trash2, X } from 'lucide-react';
import { ELEMENT_COLORS, PASSIVE_LIST, PASSIVE_MAP, SKILL_LIST, SKILL_MAP } from '../assets/entities';
import type { ActiveSkillPreset, PassivePreset } from '../types/palstudio';

interface PassivePresetControlProps {
  presets: PassivePreset[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  onUpsertPreset: (preset: PassivePreset) => void;
  onDeletePreset: (id: string) => void;
  onResetDefaults: () => void;
  allowNone?: boolean;
  currentPalPassives?: string[];
  displayPassives?: string[];
  luckySwapNote?: string | null;
  onApply?: (presetId: string) => void;
}

export function PassivePresetControl({
  presets,
  selectedId,
  onSelect,
  onUpsertPreset,
  onDeletePreset,
  onResetDefaults,
  allowNone = false,
  currentPalPassives,
  displayPassives,
  luckySwapNote,
  onApply,
}: PassivePresetControlProps) {
  const [editing, setEditing] = useState<PassivePreset | null>(null);
  const [slotSearch, setSlotSearch] = useState<string>('');
  const [activeEditSlot, setActiveEditSlot] = useState<number | null>(null);

  const selectedPreset = selectedId ? presets.find((p) => p.id === selectedId) : undefined;
  const shownPassives = displayPassives ?? selectedPreset?.passives ?? [];

  function openNewPreset(seedPassives?: string[]) {
    const id = `custom-passive-${Date.now()}`;
    setEditing({
      id,
      name: 'Custom Passive Build',
      summary: 'Custom 4-passive priority preset',
      passives: (seedPassives && seedPassives.length > 0 ? seedPassives : []).slice(0, 4),
      isCustom: true,
    });
    setActiveEditSlot(null);
    setSlotSearch('');
  }

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
          Passive Skill Preset
        </span>
        <div className="flex flex-wrap items-center gap-1">
          {currentPalPassives && currentPalPassives.length > 0 && (
            <button
              type="button"
              onClick={() => openNewPreset(currentPalPassives)}
              title="Save current Pal passives as a preset"
              className="rounded border border-slate-300 px-1.5 py-0.5 text-[10px] font-medium text-slate-600 hover:bg-slate-100 dark:border-[#2d3548] dark:text-slate-300 dark:hover:bg-[#1a2030]"
            >
              From Pal
            </button>
          )}
          <button
            type="button"
            onClick={() => openNewPreset()}
            title="New passive preset"
            className="inline-flex items-center gap-0.5 rounded border border-slate-300 px-1.5 py-0.5 text-[10px] font-medium text-slate-600 hover:bg-slate-100 dark:border-[#2d3548] dark:text-slate-300 dark:hover:bg-[#1a2030]"
          >
            <Plus className="h-2.5 w-2.5" />
            <span>New</span>
          </button>
          {selectedPreset && (
            <>
              <button
                type="button"
                onClick={() => {
                  setEditing({ ...selectedPreset, passives: [...selectedPreset.passives] });
                  setActiveEditSlot(null);
                  setSlotSearch('');
                }}
                title="Edit selected preset"
                className="inline-flex items-center gap-0.5 rounded border border-slate-300 px-1.5 py-0.5 text-[10px] font-medium text-slate-600 hover:bg-slate-100 dark:border-[#2d3548] dark:text-slate-300 dark:hover:bg-[#1a2030]"
              >
                <Edit3 className="h-2.5 w-2.5" />
                <span>Edit</span>
              </button>
              <button
                type="button"
                onClick={() => onDeletePreset(selectedPreset.id)}
                title="Delete selected preset"
                className="rounded border border-rose-500/35 px-1.5 py-0.5 text-[10px] text-rose-500 hover:bg-rose-500/10"
              >
                <Trash2 className="h-2.5 w-2.5" />
              </button>
            </>
          )}
          <button
            type="button"
            onClick={onResetDefaults}
            title="Restore default presets"
            className="rounded border border-slate-300 px-1.5 py-0.5 text-[10px] text-slate-500 hover:bg-slate-100 dark:border-[#2d3548] dark:text-slate-400 dark:hover:bg-[#1a2030]"
          >
            <RotateCcw className="h-2.5 w-2.5" />
          </button>
        </div>
      </div>

      <div className="flex items-center gap-1.5">
        <select
          aria-label="Passive Skill Preset"
          value={selectedId ?? ''}
          onChange={(e) => onSelect(e.target.value)}
          className="h-8 min-w-0 flex-1 rounded-md border border-slate-300 bg-white px-2.5 text-xs font-medium text-slate-900 focus:border-blue-500 focus:outline-none dark:border-[#2c3448] dark:bg-[#0d1017] dark:text-white"
        >
          {allowNone && <option value="">None (Keep existing passives)</option>}
          {presets.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
        {onApply && selectedId && (
          <button
            type="button"
            onClick={() => onApply(selectedId)}
            className="inline-flex h-8 shrink-0 items-center gap-1 rounded-md bg-blue-600 px-3 text-xs font-semibold text-white hover:bg-blue-500"
          >
            <Check className="h-3.5 w-3.5" />
            <span>Apply</span>
          </button>
        )}
      </div>

      {shownPassives.length > 0 && (
        <div className="flex flex-wrap gap-1">
          {shownPassives.map((pid, idx) => {
            const pMeta = PASSIVE_MAP[pid];
            return (
              <span
                key={`${pid}-${idx}`}
                className="rounded border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] font-medium text-slate-700 dark:border-[#283044] dark:bg-[#11151e] dark:text-slate-200"
              >
                {pMeta?.name ?? pid}
              </span>
            );
          })}
        </div>
      )}

      {luckySwapNote && (
        <p className="text-[10px] font-medium text-amber-600 dark:text-amber-300">{luckySwapNote}</p>
      )}

      {editing && (
        <div className="space-y-2 rounded-lg border border-blue-500/35 bg-white p-2.5 dark:bg-[#0e121b]">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold text-blue-600 dark:text-blue-400">
              Edit Passive Preset
            </span>
            <button
              type="button"
              onClick={() => setEditing(null)}
              className="text-slate-400 hover:text-slate-700 dark:hover:text-white"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
          <input
            type="text"
            value={editing.name}
            onChange={(e) => setEditing({ ...editing, name: e.target.value })}
            placeholder="Preset name"
            className="h-7 w-full rounded border border-slate-300 bg-slate-50 px-2 text-xs text-slate-900 dark:border-[#2d3548] dark:bg-[#141822] dark:text-white"
          />
          <div className="grid grid-cols-2 gap-1.5">
            {[0, 1, 2, 3].map((slotIdx) => {
              const pId = editing.passives[slotIdx];
              const pMeta = pId ? PASSIVE_MAP[pId] : undefined;
              return (
                <button
                  key={slotIdx}
                  type="button"
                  onClick={() => {
                    setActiveEditSlot(activeEditSlot === slotIdx ? null : slotIdx);
                    setSlotSearch('');
                  }}
                  className={`truncate rounded border px-2 py-1 text-left text-[11px] ${
                    activeEditSlot === slotIdx
                      ? 'border-blue-500 bg-blue-500/10 text-blue-600 dark:text-blue-300'
                      : 'border-slate-200 bg-slate-50 text-slate-700 dark:border-[#283044] dark:bg-[#141822] dark:text-slate-200'
                  }`}
                >
                  #{slotIdx + 1}: {pMeta?.name ?? (pId || 'Empty')}
                </button>
              );
            })}
          </div>
          {activeEditSlot !== null && (
            <div className="rounded border border-slate-200 bg-slate-50 p-1.5 dark:border-[#283044] dark:bg-[#141822]">
              <input
                type="text"
                value={slotSearch}
                onChange={(e) => setSlotSearch(e.target.value)}
                placeholder="Filter passive skill..."
                className="mb-1 h-6 w-full rounded border border-slate-300 bg-white px-2 text-[11px] dark:border-[#2d3548] dark:bg-[#0d1017]"
              />
              <div className="max-h-28 space-y-0.5 overflow-y-auto">
                <button
                  type="button"
                  onClick={() => {
                    const next = [...editing.passives];
                    next.splice(activeEditSlot, 1);
                    setEditing({ ...editing, passives: next });
                    setActiveEditSlot(null);
                  }}
                  className="block w-full rounded px-2 py-0.5 text-left text-[11px] text-rose-500 hover:bg-rose-500/10"
                >
                  Clear slot
                </button>
                {PASSIVE_LIST.filter((p) =>
                  `${p.name} ${p.id}`.toLowerCase().includes(slotSearch.toLowerCase()),
                )
                  .slice(0, 60)
                  .map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => {
                        const next = [...editing.passives];
                        next[activeEditSlot] = p.id;
                        setEditing({ ...editing, passives: next.filter(Boolean).slice(0, 4) });
                        setActiveEditSlot(null);
                      }}
                      className="flex w-full items-center justify-between rounded px-2 py-0.5 text-left text-[11px] hover:bg-white dark:hover:bg-[#1f2536]"
                    >
                      <span className="truncate">{p.name}</span>
                      <span className="font-mono text-[9px] text-slate-400">R{p.rank}</span>
                    </button>
                  ))}
              </div>
            </div>
          )}
          <div className="flex justify-end gap-1.5">
            <button
              type="button"
              onClick={() => setEditing(null)}
              className="h-7 rounded border border-slate-300 px-2.5 text-[11px] text-slate-600 dark:border-[#2d3548] dark:text-slate-300"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => {
                const trimmed = editing.name.trim() || 'Custom Passive Build';
                const saved = { ...editing, name: trimmed };
                onUpsertPreset(saved);
                onSelect(saved.id);
                setEditing(null);
              }}
              className="h-7 rounded bg-blue-600 px-3 text-[11px] font-semibold text-white hover:bg-blue-500"
            >
              Save Preset
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

interface ActiveSkillPresetControlProps {
  presets: ActiveSkillPreset[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  onUpsertPreset: (preset: ActiveSkillPreset) => void;
  onDeletePreset: (id: string) => void;
  onResetDefaults: () => void;
  allowNone?: boolean;
  currentPalSkills?: string[];
  previewSkillIds?: string[];
  onApply?: (presetId: string) => void;
}

export function ActiveSkillPresetControl({
  presets,
  selectedId,
  onSelect,
  onUpsertPreset,
  onDeletePreset,
  onResetDefaults,
  allowNone = false,
  currentPalSkills,
  previewSkillIds,
  onApply,
}: ActiveSkillPresetControlProps) {
  const [editing, setEditing] = useState<ActiveSkillPreset | null>(null);
  const [skillSearch, setSkillSearch] = useState<string>('');
  const [activeEditSlot, setActiveEditSlot] = useState<number | null>(null);

  const selectedPreset = selectedId ? presets.find((p) => p.id === selectedId) : undefined;
  const shownSkills = previewSkillIds ?? selectedPreset?.skills ?? [];

  function openNewPreset(seedSkills?: string[]) {
    const id = `custom-active-${Date.now()}`;
    setEditing({
      id,
      name: 'Custom Active Build',
      summary: 'Custom 3-move loadout',
      skills: (seedSkills && seedSkills.length > 0 ? seedSkills : []).slice(0, 3),
      isCustom: true,
    });
    setActiveEditSlot(null);
    setSlotSearchReset();
  }

  function setSlotSearchReset() {
    setSkillSearch('');
  }

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
          Active Skill Preset
        </span>
        <div className="flex flex-wrap items-center gap-1">
          {currentPalSkills && currentPalSkills.length > 0 && (
            <button
              type="button"
              onClick={() => openNewPreset(currentPalSkills)}
              title="Save current Pal moves as a preset"
              className="rounded border border-slate-300 px-1.5 py-0.5 text-[10px] font-medium text-slate-600 hover:bg-slate-100 dark:border-[#2d3548] dark:text-slate-300 dark:hover:bg-[#1a2030]"
            >
              From Pal
            </button>
          )}
          <button
            type="button"
            onClick={() => openNewPreset()}
            title="New active skill preset"
            className="inline-flex items-center gap-0.5 rounded border border-slate-300 px-1.5 py-0.5 text-[10px] font-medium text-slate-600 hover:bg-slate-100 dark:border-[#2d3548] dark:text-slate-300 dark:hover:bg-[#1a2030]"
          >
            <Plus className="h-2.5 w-2.5" />
            <span>New</span>
          </button>
          {selectedPreset && (
            <>
              <button
                type="button"
                onClick={() => {
                  setEditing({
                    ...selectedPreset,
                    skills: [...(selectedPreset.skills ?? [])],
                  });
                  setActiveEditSlot(null);
                  setSlotSearchReset();
                }}
                title="Edit selected preset"
                className="inline-flex items-center gap-0.5 rounded border border-slate-300 px-1.5 py-0.5 text-[10px] font-medium text-slate-600 hover:bg-slate-100 dark:border-[#2d3548] dark:text-slate-300 dark:hover:bg-[#1a2030]"
              >
                <Edit3 className="h-2.5 w-2.5" />
                <span>Edit</span>
              </button>
              <button
                type="button"
                onClick={() => onDeletePreset(selectedPreset.id)}
                title="Delete selected preset"
                className="rounded border border-rose-500/35 px-1.5 py-0.5 text-[10px] text-rose-500 hover:bg-rose-500/10"
              >
                <Trash2 className="h-2.5 w-2.5" />
              </button>
            </>
          )}
          <button
            type="button"
            onClick={onResetDefaults}
            title="Restore default presets"
            className="rounded border border-slate-300 px-1.5 py-0.5 text-[10px] text-slate-500 hover:bg-slate-100 dark:border-[#2d3548] dark:text-slate-400 dark:hover:bg-[#1a2030]"
          >
            <RotateCcw className="h-2.5 w-2.5" />
          </button>
        </div>
      </div>

      <div className="flex items-center gap-1.5">
        <select
          aria-label="Active Skill Preset"
          value={selectedId ?? ''}
          onChange={(e) => onSelect(e.target.value)}
          className="h-8 min-w-0 flex-1 rounded-md border border-slate-300 bg-white px-2.5 text-xs font-medium text-slate-900 focus:border-purple-500 focus:outline-none dark:border-[#2c3448] dark:bg-[#0d1017] dark:text-white"
        >
          {allowNone && <option value="">None (Keep existing moves)</option>}
          {presets.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
        {onApply && selectedId && (
          <button
            type="button"
            onClick={() => onApply(selectedId)}
            className="inline-flex h-8 shrink-0 items-center gap-1 rounded-md bg-purple-600 px-3 text-xs font-semibold text-white hover:bg-purple-500"
          >
            <Sparkles className="h-3.5 w-3.5" />
            <span>Apply</span>
          </button>
        )}
      </div>

      {shownSkills.length > 0 && (
        <div className="flex flex-wrap gap-1">
          {shownSkills.map((sid, idx) => {
            const sk = SKILL_MAP[sid];
            const color = sk ? ELEMENT_COLORS[sk.element] : '#94a3b8';
            return (
              <span
                key={`${sid}-${idx}`}
                className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] font-medium text-slate-700 dark:border-[#283044] dark:bg-[#11151e] dark:text-slate-200"
              >
                <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: color }} />
                <span>{sk?.name ?? sid}</span>
              </span>
            );
          })}
        </div>
      )}

      {editing && (
        <div className="space-y-2 rounded-lg border border-purple-500/35 bg-white p-2.5 dark:bg-[#0e121b]">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold text-purple-600 dark:text-purple-400">
              Edit Active Skill Preset
            </span>
            <button
              type="button"
              onClick={() => setEditing(null)}
              className="text-slate-400 hover:text-slate-700 dark:hover:text-white"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
          <input
            type="text"
            value={editing.name}
            onChange={(e) => setEditing({ ...editing, name: e.target.value })}
            placeholder="Preset name"
            className="h-7 w-full rounded border border-slate-300 bg-slate-50 px-2 text-xs text-slate-900 dark:border-[#2d3548] dark:bg-[#141822] dark:text-white"
          />
          <div className="grid grid-cols-3 gap-1.5">
            {[0, 1, 2].map((slotIdx) => {
              const sId = editing.skills?.[slotIdx];
              const sMeta = sId ? SKILL_MAP[sId] : undefined;
              return (
                <button
                  key={slotIdx}
                  type="button"
                  onClick={() => {
                    setActiveEditSlot(activeEditSlot === slotIdx ? null : slotIdx);
                    setSlotSearchReset();
                  }}
                  className={`truncate rounded border px-2 py-1 text-left text-[11px] ${
                    activeEditSlot === slotIdx
                      ? 'border-purple-500 bg-purple-500/10 text-purple-600 dark:text-purple-300'
                      : 'border-slate-200 bg-slate-50 text-slate-700 dark:border-[#283044] dark:bg-[#141822] dark:text-slate-200'
                  }`}
                >
                  #{slotIdx + 1}: {sMeta?.name ?? (sId || 'Empty')}
                </button>
              );
            })}
          </div>
          {activeEditSlot !== null && (
            <div className="rounded border border-slate-200 bg-slate-50 p-1.5 dark:border-[#283044] dark:bg-[#141822]">
              <input
                type="text"
                value={skillSearch}
                onChange={(e) => setSkillSearch(e.target.value)}
                placeholder="Filter active move..."
                className="mb-1 h-6 w-full rounded border border-slate-300 bg-white px-2 text-[11px] dark:border-[#2d3548] dark:bg-[#0d1017]"
              />
              <div className="max-h-28 space-y-0.5 overflow-y-auto">
                {SKILL_LIST.filter((s) =>
                  `${s.name} ${s.element} ${s.id}`.toLowerCase().includes(skillSearch.toLowerCase()),
                )
                  .slice(0, 60)
                  .map((s) => (
                    <button
                      key={s.id}
                      type="button"
                      onClick={() => {
                        const next = [...(editing.skills ?? [])];
                        next[activeEditSlot] = s.id;
                        setEditing({
                          ...editing,
                          strategy: undefined,
                          skills: next.filter(Boolean).slice(0, 3),
                        });
                        setActiveEditSlot(null);
                      }}
                      className="flex w-full items-center justify-between rounded px-2 py-0.5 text-left text-[11px] hover:bg-white dark:hover:bg-[#1f2536]"
                    >
                      <span className="truncate">{s.name}</span>
                      <span className="font-mono text-[9px] text-slate-400">
                        {s.element} · P{s.power}
                      </span>
                    </button>
                  ))}
              </div>
            </div>
          )}
          <div className="flex justify-end gap-1.5">
            <button
              type="button"
              onClick={() => setEditing(null)}
              className="h-7 rounded border border-slate-300 px-2.5 text-[11px] text-slate-600 dark:border-[#2d3548] dark:text-slate-300"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => {
                const trimmed = editing.name.trim() || 'Custom Active Build';
                const saved = { ...editing, name: trimmed };
                onUpsertPreset(saved);
                onSelect(saved.id);
                setEditing(null);
              }}
              className="h-7 rounded bg-purple-600 px-3 text-[11px] font-semibold text-white hover:bg-purple-500"
            >
              Save Preset
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
