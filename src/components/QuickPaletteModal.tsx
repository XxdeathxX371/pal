import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  Command,
  Globe,
  HeartHandshake,
  Home,
  Redo2,
  Save,
  Search,
  Settings,
  Sliders,
  Undo2,
  Users,
  X,
} from 'lucide-react';
import { getEntityMeta } from '../assets/entities';
import type { AppSection, PalInstance, PlayerProfile } from '../types/palstudio';
import { EntitySprite } from './Sprites';

type EditorTabId = 'loadout' | 'technologies' | 'palbox' | 'dimension' | 'effigies' | 'missions';

interface QuickPaletteModalProps {
  open: boolean;
  hasSave: boolean;
  players: PlayerProfile[];
  pals: PalInstance[];
  canUndo: boolean;
  canRedo: boolean;
  unsavedChanges: number;
  onClose: () => void;
  onNavigateSection: (section: AppSection) => void;
  onNavigateTab: (tab: EditorTabId) => void;
  onSelectPlayer: (playerId: string) => void;
  onSelectPal: (uid: string) => void;
  onUndo: () => void;
  onRedo: () => void;
  onSave: () => void;
}

interface PaletteItem {
  id: string;
  label: string;
  sublabel: string;
  group: string;
  keywords: string;
  entityId?: string;
  palInstance?: PalInstance;
  icon?: typeof Search;
  action: () => void;
}

export function QuickPaletteModal({
  open,
  hasSave,
  players,
  pals,
  canUndo,
  canRedo,
  unsavedChanges,
  onClose,
  onNavigateSection,
  onNavigateTab,
  onSelectPlayer,
  onSelectPal,
  onUndo,
  onRedo,
  onSave,
}: QuickPaletteModalProps) {
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) {
      setQuery('');
      setActiveIndex(0);
      setTimeout(() => inputRef.current?.focus(), 0);
    }
  }, [open]);

  const items = useMemo<PaletteItem[]>(() => {
    const list: PaletteItem[] = [
      {
        id: 'nav-home',
        label: 'Open Save',
        sublabel: 'Switch or upload save folder',
        group: 'Navigation',
        keywords: 'home open save upload folder',
        icon: Home,
        action: () => onNavigateSection('home'),
      },
      {
        id: 'nav-editor',
        label: 'Player Editor',
        sublabel: 'Loadout, Palbox, Techs, Effigies, Missions',
        group: 'Navigation',
        keywords: 'player editor main',
        icon: Sliders,
        action: () => onNavigateSection('editor'),
      },
      {
        id: 'nav-gps',
        label: 'Global Pal Storage',
        sublabel: 'Cross-world GlobalPalStorage.sav',
        group: 'Navigation',
        keywords: 'global pal storage gps',
        icon: Globe,
        action: () => onNavigateSection('gps'),
      },
      {
        id: 'nav-breeding',
        label: 'Breeding Calculator',
        sublabel: 'Combinations, paths & passive carriers',
        group: 'Navigation',
        keywords: 'breeding calculator pairs path passive',
        icon: HeartHandshake,
        action: () => onNavigateSection('breeding'),
      },
      {
        id: 'nav-settings',
        label: 'Settings',
        sublabel: 'Theme, language, Experimental Mode, backups',
        group: 'Navigation',
        keywords: 'settings theme experimental backup',
        icon: Settings,
        action: () => onNavigateSection('settings'),
      },
    ];

    if (hasSave) {
      const tabs: { id: EditorTabId; label: string; sub: string }[] = [
        { id: 'loadout', label: 'Tab: Loadout & Inventory', sub: 'Player stats, bag, gear, presets' },
        { id: 'technologies', label: 'Tab: Technologies', sub: 'Unlock tech tree & recipes' },
        { id: 'palbox', label: 'Tab: Palbox & Base', sub: 'Manage party, Palbox & bases' },
        { id: 'dimension', label: 'Tab: Dimension Storage', sub: 'Manage *_dps.sav Pals' },
        { id: 'effigies', label: 'Tab: Effigies & Relics', sub: 'Capture power & relic upgrades' },
        { id: 'missions', label: 'Tab: Missions', sub: 'Unlock / Lock quests' },
      ];
      for (const t of tabs) {
        list.push({
          id: `tab-${t.id}`,
          label: t.label,
          sublabel: t.sub,
          group: 'Editor Tabs',
          keywords: `tab ${t.id} ${t.label} ${t.sub}`.toLowerCase(),
          icon: Sliders,
          action: () => {
            onNavigateSection('editor');
            onNavigateTab(t.id);
          },
        });
      }

      if (unsavedChanges > 0) {
        list.push({
          id: 'act-save',
          label: `Save Changes (${unsavedChanges})`,
          sublabel: 'Preview diff and write save file',
          group: 'Actions',
          keywords: 'save export write diff',
          icon: Save,
          action: onSave,
        });
      }
      if (canUndo) {
        list.push({
          id: 'act-undo',
          label: 'Undo Last Change',
          sublabel: 'Ctrl+Z',
          group: 'Actions',
          keywords: 'undo revert ctrl+z',
          icon: Undo2,
          action: onUndo,
        });
      }
      if (canRedo) {
        list.push({
          id: 'act-redo',
          label: 'Redo Change',
          sublabel: 'Ctrl+Y',
          group: 'Actions',
          keywords: 'redo ctrl+y',
          icon: Redo2,
          action: onRedo,
        });
      }

      for (const pl of players) {
        list.push({
          id: `player-${pl.id}`,
          label: `Switch Player: ${pl.name}`,
          sublabel: `Lv. ${pl.level} · ${pl.playerUid.slice(0, 8)}…`,
          group: 'Players',
          keywords: `player switch ${pl.name} ${pl.playerUid}`.toLowerCase(),
          icon: Users,
          action: () => {
            onNavigateSection('editor');
            onSelectPlayer(pl.id);
          },
        });
      }

      for (const p of pals) {
        const meta = getEntityMeta(p.entityId);
        list.push({
          id: `pal-${p.uid}`,
          label: p.nickname || meta.name,
          sublabel: `${meta.name} · Lv.${p.level} · ${p.rank}★ · ${p.container === 'base' ? `Base #${p.baseIndex ?? 1}` : p.container}`,
          group: 'Pals',
          keywords: `${p.nickname} ${meta.name} ${meta.id} ${meta.paldeckId} ${p.container} ${meta.elements.join(' ')} ${p.passives.join(' ')}`.toLowerCase(),
          entityId: p.entityId,
          palInstance: p,
          action: () => onSelectPal(p.uid),
        });
      }
    }

    return list;
  }, [
    hasSave,
    players,
    pals,
    canUndo,
    canRedo,
    unsavedChanges,
    onNavigateSection,
    onNavigateTab,
    onSelectPlayer,
    onSelectPal,
    onUndo,
    onRedo,
    onSave,
  ]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) {
      return items.filter((i) => i.group !== 'Pals').concat(items.filter((i) => i.group === 'Pals').slice(0, 12));
    }
    return items.filter((i) => i.keywords.includes(q) || i.label.toLowerCase().includes(q)).slice(0, 40);
  }, [items, query]);

  if (!open) return null;

  const safeIdx = Math.min(activeIndex, Math.max(0, filtered.length - 1));

  function runItem(item: PaletteItem) {
    item.action();
    onClose();
  }

  return (
    <div className="fixed inset-0 z-[70] flex items-start justify-center p-4 pt-[12vh]">
      <button
        type="button"
        aria-label="Close quick jump"
        onClick={onClose}
        className="fixed inset-0 bg-black/60 backdrop-blur-[2px]"
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Quick Jump Palette"
        className="animate-modal-in relative z-10 flex w-full max-w-xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xl dark:border-[#2c3448] dark:bg-[#11151e]"
      >
        <div className="flex items-center gap-2 border-b border-slate-200 px-3.5 py-2.5 dark:border-[#222838]">
          <Search className="h-4 w-4 shrink-0 text-slate-400" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActiveIndex(0);
            }}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                setActiveIndex((i) => Math.min(filtered.length - 1, i + 1));
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setActiveIndex((i) => Math.max(0, i - 1));
              } else if (e.key === 'Enter' && filtered[safeIdx]) {
                e.preventDefault();
                runItem(filtered[safeIdx]);
              }
            }}
            placeholder="Jump to Pal, tab, player, or action…"
            className="h-8 flex-1 bg-transparent text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none dark:text-white"
          />
          <span className="hidden items-center gap-0.5 rounded border border-slate-200 bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] text-slate-500 dark:border-[#2c3448] dark:bg-[#191f2d] dark:text-slate-400 sm:inline-flex">
            ESC
          </span>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-[#1d2333] dark:hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="max-h-[55vh] overflow-y-auto overscroll-contain p-1.5">
          {filtered.length === 0 ? (
            <div className="py-10 text-center text-xs text-slate-400">
              No matches for “{query}”.
            </div>
          ) : (
            filtered.map((item, idx) => {
              const Icon = item.icon;
              const selected = idx === safeIdx;
              return (
                <button
                  key={item.id}
                  type="button"
                  onMouseEnter={() => setActiveIndex(idx)}
                  onClick={() => runItem(item)}
                  className={`flex w-full items-center gap-3 rounded-lg px-2.5 py-2 text-left transition-colors ${
                    selected
                      ? 'bg-blue-600/15 text-blue-700 dark:bg-blue-500/20 dark:text-blue-200'
                      : 'text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-[#191f2d]'
                  }`}
                >
                  {item.entityId ? (
                    <EntitySprite entityId={item.entityId} instance={item.palInstance} sizeClass="w-7 h-7" />
                  ) : Icon ? (
                    <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-slate-100 text-slate-500 dark:bg-[#1c2231] dark:text-slate-300">
                      <Icon className="h-3.5 w-3.5" />
                    </span>
                  ) : null}
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-xs font-semibold">{item.label}</div>
                    <div className="truncate font-mono text-[10px] text-slate-500 dark:text-slate-400">
                      {item.sublabel}
                    </div>
                  </div>
                  <span className="shrink-0 font-mono text-[9px] uppercase tracking-wider text-slate-400">
                    {item.group}
                  </span>
                  {selected && <ArrowRight className="h-3.5 w-3.5 shrink-0 text-blue-500" />}
                </button>
              );
            })
          )}
        </div>

        <div className="flex items-center justify-between border-t border-slate-200 bg-slate-50/70 px-3.5 py-1.5 font-mono text-[10px] text-slate-500 dark:border-[#222838] dark:bg-[#0d1017] dark:text-slate-400">
          <span className="inline-flex items-center gap-1">
            <Command className="h-3 w-3" /> K to open · ↑↓ navigate · Enter jump
          </span>
          <span>{filtered.length} results</span>
        </div>
      </div>
    </div>
  );
}
