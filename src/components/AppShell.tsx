import { useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  CloudOff,
  Database,
  Eye,
  FolderOpen,
  Globe,
  HardDrive,
  HeartHandshake,
  Home,
  Info,
  Lock,
  Map,
  Moon,
  PanelRight,
  Redo2,
  Save,
  Search,
  Settings,
  Shield,
  ShieldAlert,
  Sliders,
  Sun,
  Undo2,
  UserPlus,
  Users,
  Wrench,
} from 'lucide-react';
import type { AppSection, PlayerProfile } from '../types/palstudio';
import { getUiStrings } from '../utils/i18n';

interface AppShellProps {
  activeSection: AppSection;
  onSelectSection: (section: AppSection) => void;
  savePath: string | null;
  unsavedChanges: number;
  onSaveChanges: () => void;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  readOnlyMode?: boolean;
  onToggleReadOnly?: () => void;
  theme: 'dark' | 'light';
  onToggleTheme: () => void;
  onOpenAbout: () => void;
  onOpenQuickPalette?: () => void;
  conflictCount?: number;
  onCheckConflict?: () => void;
  accuracyLabel?: string | null;
  inspectorOpen?: boolean;
  onToggleInspector?: () => void;
  inspectorContent?: React.ReactNode;
  players?: PlayerProfile[];
  activePlayerId?: string | null;
  palCountsByPlayer?: Record<string, number>;
  onSelectPlayer?: (playerId: string) => void;
  children: React.ReactNode;
}

const NAV_ITEMS: {
  id: AppSection;
  key:
    | 'nav_home'
    | 'nav_players'
    | 'nav_editor'
    | 'nav_gps'
    | 'nav_guild'
    | 'nav_map'
    | 'nav_breeding'
    | 'nav_tools'
    | 'nav_integrity'
    | 'nav_settings';
  icon: typeof Home;
}[] = [
  { id: 'home', key: 'nav_home', icon: Home },
  { id: 'players', key: 'nav_players', icon: Users },
  { id: 'editor', key: 'nav_editor', icon: Sliders },
  { id: 'gps', key: 'nav_gps', icon: Globe },
  { id: 'guild', key: 'nav_guild', icon: Shield },
  { id: 'map', key: 'nav_map', icon: Map },
  { id: 'breeding', key: 'nav_breeding', icon: HeartHandshake },
  { id: 'tools', key: 'nav_tools', icon: Wrench },
  { id: 'integrity', key: 'nav_integrity', icon: ShieldAlert },
  { id: 'settings', key: 'nav_settings', icon: Settings },
];

export function AppShell({
  activeSection,
  onSelectSection,
  savePath,
  unsavedChanges,
  onSaveChanges,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  readOnlyMode = false,
  onToggleReadOnly,
  theme,
  onToggleTheme,
  onOpenAbout,
  onOpenQuickPalette,
  conflictCount = 0,
  onCheckConflict,
  accuracyLabel,
  inspectorOpen = false,
  onToggleInspector,
  inspectorContent,
  players = [],
  activePlayerId,
  palCountsByPlayer = {},
  onSelectPlayer,
  children,
}: AppShellProps) {
  const [sidebarExpanded, setSidebarExpanded] = useState(false);
  const t = getUiStrings('en');

  return (
    <div className="studio-canvas flex min-h-screen flex-col text-slate-900 dark:text-slate-100">
      {/* Slim PalForge top bar */}
      <header className="sticky top-0 z-30 flex h-11 shrink-0 items-center justify-between gap-3 border-b border-slate-200 bg-white/90 px-3 backdrop-blur-md dark:border-[#1e2330] dark:bg-[#0d1017]/92">
        <div className="flex min-w-0 items-center gap-3">
          <button
            type="button"
            onClick={() => onSelectSection('home')}
            className="flex shrink-0 items-center gap-2 whitespace-nowrap rounded px-1 py-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500"
          >
            <svg
              aria-hidden="true"
              viewBox="0 0 24 24"
              className="h-4.5 w-4.5 text-sky-600 dark:text-blue-400"
              fill="none"
            >
              <polygon
                points="12,2.5 20.5,7.25 20.5,16.75 12,21.5 3.5,16.75 3.5,7.25"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinejoin="round"
              />
              <polygon points="12,8.25 15.75,12 12,15.75 8.25,12" fill="currentColor" />
            </svg>
            <span className="font-display text-sm font-bold tracking-[0.03em] text-slate-900 dark:text-white">
              PalForge
            </span>
          </button>

          {savePath && (
            <div className="hidden min-w-0 items-center gap-1.5 border-l border-slate-200 pl-3 font-mono text-[11px] text-slate-500 dark:border-[#232938] dark:text-slate-400 md:flex">
              <HardDrive className="h-3 w-3 shrink-0 text-slate-400" />
              <span className="truncate">{savePath}</span>
            </div>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {onOpenQuickPalette && (
            <button
              type="button"
              onClick={onOpenQuickPalette}
              title="Quick Jump (Ctrl+K)"
              aria-label="Quick Jump"
              className="inline-flex h-7 items-center gap-1.5 rounded-md border border-slate-200 bg-slate-50 px-2 text-[11px] font-medium text-slate-600 transition-colors hover:bg-slate-100 dark:border-[#272e3f] dark:bg-[#151923] dark:text-slate-300 dark:hover:bg-[#1d2230]"
            >
              <Search className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">{t.jump}</span>
              <span className="hidden rounded border border-slate-300 px-1 font-mono text-[9px] text-slate-400 dark:border-[#343c52] md:inline">
                ⌘K
              </span>
            </button>
          )}
          {savePath && accuracyLabel && onToggleInspector && (
            <button
              type="button"
              onClick={onToggleInspector}
              title="Open Import Accuracy Summary & Diff Inspector"
              className="hidden h-7 items-center gap-1.5 whitespace-nowrap rounded-md border border-emerald-500/35 bg-emerald-500/10 px-2 font-mono text-[10px] font-semibold tabular-nums text-emerald-700 transition-colors hover:bg-emerald-500/20 dark:text-emerald-300 xl:inline-flex"
            >
              <Database className="h-3 w-3 shrink-0" />
              <span>{accuracyLabel}</span>
            </button>
          )}
          {savePath && onCheckConflict && conflictCount > 0 && (
            <button
              type="button"
              onClick={onCheckConflict}
              title="External file modification detected (game, server, or Steam Cloud). Click to inspect."
              className="inline-flex h-7 items-center gap-1 whitespace-nowrap rounded-md border border-rose-500/50 bg-rose-500/15 px-2 text-[11px] font-semibold text-rose-700 transition-colors hover:bg-rose-500/25 dark:text-rose-300"
            >
              <CloudOff className="h-3 w-3 shrink-0" />
              <span className="hidden sm:inline">Conflict ({conflictCount})</span>
            </button>
          )}
          {onToggleReadOnly && (
            <button
              type="button"
              onClick={onToggleReadOnly}
              title={
                readOnlyMode
                  ? 'Read-Only / Dry-Run Mode active (disk writes blocked). Click to unlock editing.'
                  : 'Switch to Read-Only / Dry-Run Mode (scan & browse without disk writes).'
              }
              aria-pressed={readOnlyMode}
              className={`inline-flex h-7 items-center gap-1.5 whitespace-nowrap rounded-md border px-2 text-[11px] font-semibold transition-colors ${
                readOnlyMode
                  ? 'border-amber-500/60 bg-amber-500/15 text-amber-700 hover:bg-amber-500/25 dark:text-amber-300'
                  : 'border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100 dark:border-[#272e3f] dark:bg-[#151923] dark:text-slate-300 dark:hover:bg-[#1d2230]'
              }`}
            >
              {readOnlyMode ? <Lock className="h-3 w-3" /> : <Eye className="h-3 w-3" />}
              <span className="hidden md:inline">{readOnlyMode ? 'Read-Only' : 'Dry-Run'}</span>
            </button>
          )}
          {savePath && (
            <>
              <button
                type="button"
                disabled={!canUndo}
                onClick={onUndo}
                title="Undo last change"
                aria-label="Undo"
                className="inline-flex h-7 items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2 text-[11px] font-medium text-slate-700 transition-colors hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-35 dark:border-[#272e3f] dark:bg-[#151923] dark:text-slate-300 dark:hover:bg-[#1d2230]"
              >
                <Undo2 className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">{t.undo}</span>
              </button>
              <button
                type="button"
                disabled={!canRedo}
                onClick={onRedo}
                title="Redo last undone change"
                aria-label="Redo"
                className="inline-flex h-7 items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2 text-[11px] font-medium text-slate-700 transition-colors hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-35 dark:border-[#272e3f] dark:bg-[#151923] dark:text-slate-300 dark:hover:bg-[#1d2230]"
              >
                <Redo2 className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">{t.redo}</span>
              </button>
              <button
                type="button"
                onClick={onSaveChanges}
                title={readOnlyMode ? 'Read-Only Mode active — review diff only' : 'Write changes to .sav / export archive'}
                className={`inline-flex h-7 items-center gap-1.5 whitespace-nowrap rounded-md px-2.5 text-[11px] font-semibold transition-colors ${
                  readOnlyMode
                    ? 'border border-amber-500/45 bg-amber-500/10 text-amber-700 hover:bg-amber-500/20 dark:text-amber-300'
                    : unsavedChanges > 0
                      ? 'bg-blue-600 text-white hover:bg-blue-500 dark:bg-blue-500 dark:hover:bg-blue-400'
                      : 'border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 dark:border-[#272e3f] dark:bg-[#151923] dark:text-slate-300 dark:hover:bg-[#1d2230]'
                }`}
              >
                <Save className="h-3 w-3" />
                <span>{unsavedChanges > 0 ? `${t.save} (${unsavedChanges})` : t.save}</span>
              </button>
            </>
          )}

          <button
            type="button"
            onClick={onToggleTheme}
            aria-label="Toggle theme"
            className="flex h-7 w-7 items-center justify-center rounded-md border border-slate-200 bg-slate-50 text-slate-600 transition-colors hover:bg-slate-100 dark:border-[#272e3f] dark:bg-[#151923] dark:text-slate-300 dark:hover:bg-[#1d2230]"
          >
            {theme === 'dark' ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
          </button>

          <button
            type="button"
            onClick={onOpenAbout}
            aria-label="About and attribution"
            className="flex h-7 w-7 items-center justify-center rounded-md border border-slate-200 bg-slate-50 text-slate-600 transition-colors hover:bg-slate-100 dark:border-[#272e3f] dark:bg-[#151923] dark:text-slate-300 dark:hover:bg-[#1d2230]"
          >
            <Info className="h-3.5 w-3.5" />
          </button>

          {onToggleInspector && (
            <button
              type="button"
              onClick={onToggleInspector}
              aria-label="Toggle Inspector Drawer"
              title="Toggle Right Inspector Drawer"
              aria-pressed={inspectorOpen}
              className={`flex h-7 w-7 items-center justify-center rounded-md border transition-colors ${
                inspectorOpen
                  ? 'border-blue-500/50 bg-blue-500/15 text-blue-600 dark:text-blue-300'
                  : 'border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100 dark:border-[#272e3f] dark:bg-[#151923] dark:text-slate-300 dark:hover:bg-[#1d2230]'
              }`}
            >
              <PanelRight className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </header>

      {/* Main layout: collapsible left icon rail + viewport */}
      <div className="flex min-h-0 flex-1">
        <aside
          aria-label="Workspace navigation"
          className={`sticky top-11 flex h-[calc(100vh-2.75rem)] shrink-0 flex-col border-r border-slate-200 bg-white/85 py-2 backdrop-blur-sm transition-all duration-150 dark:border-[#1e2330] dark:bg-[#0d1017]/90 ${
            sidebarExpanded ? 'w-56 px-2' : 'w-12 items-center px-1'
          }`}
        >
          <button
            type="button"
            onClick={() => setSidebarExpanded((prev) => !prev)}
            title={sidebarExpanded ? 'Collapse sidebar' : 'Expand sidebar'}
            className={`mb-2 flex h-8 items-center justify-center rounded-md text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-[#1a1f2c] dark:hover:text-white ${
              sidebarExpanded ? 'w-full justify-between px-2.5' : 'w-8'
            }`}
          >
            {sidebarExpanded && (
              <span className="text-[11px] font-medium tracking-wide text-slate-400">
                {t.nav_navigation}
              </span>
            )}
            {sidebarExpanded ? (
              <ChevronLeft className="h-4 w-4" />
            ) : (
              <ChevronRight className="h-4 w-4" />
            )}
          </button>

          <nav className="flex flex-1 flex-col gap-1 overflow-y-auto">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const active = activeSection === item.id;
              const label = t[item.key];
              const isPlayersItem = item.id === 'players';
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onSelectSection(item.id)}
                  title={isPlayersItem && players.length > 0 ? `${label} (${players.length})` : label}
                  className={`relative flex h-9 shrink-0 items-center gap-2.5 rounded-md transition-colors ${
                    sidebarExpanded ? 'w-full justify-between px-2.5 text-left' : 'w-9 justify-center'
                  } ${
                    active
                      ? 'bg-blue-600/15 text-blue-700 ring-1 ring-inset ring-blue-500/35 dark:bg-blue-500/20 dark:text-blue-300 dark:ring-blue-400/30'
                      : 'text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-[#181d29] dark:hover:text-slate-100'
                  }`}
                >
                  <span className="flex min-w-0 items-center gap-2.5">
                    <Icon className="h-4 w-4 shrink-0" />
                    {sidebarExpanded && (
                      <span className="truncate text-xs font-medium">{label}</span>
                    )}
                  </span>
                  {isPlayersItem && players.length > 0 && (
                    sidebarExpanded ? (
                      <span className="rounded bg-blue-500/15 px-1.5 py-0.5 font-mono text-[10px] font-bold text-blue-500 dark:text-blue-300">
                        {players.length}
                      </span>
                    ) : (
                      <span className="absolute -top-0.5 -right-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-blue-600 px-1 font-mono text-[9px] font-bold text-white">
                        {players.length}
                      </span>
                    )
                  )}
                </button>
              );
            })}

            {sidebarExpanded && players.length > 0 && (
              <div className="mt-3 border-t border-slate-200 pt-2.5 dark:border-[#1e2330]">
                <div className="mb-1.5 flex items-center justify-between px-1.5">
                  <span className="font-mono text-[10px] font-bold uppercase tracking-wider text-slate-400">
                    World Players
                  </span>
                  <button
                    type="button"
                    onClick={() => onSelectSection('players')}
                    title="Manage or Add Players"
                    className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-semibold text-blue-500 hover:bg-blue-500/10"
                  >
                    <UserPlus className="h-3 w-3" />
                    Manage
                  </button>
                </div>
                <div className="max-h-52 space-y-1 overflow-y-auto pr-0.5">
                  {players.map((pl) => {
                    const isSelected = activePlayerId === pl.id;
                    const count = palCountsByPlayer[pl.id] ?? 0;
                    return (
                      <button
                        key={pl.id}
                        type="button"
                        onClick={() => {
                          onSelectPlayer?.(pl.id);
                          if (activeSection !== 'editor' && activeSection !== 'players') {
                            onSelectSection('editor');
                          }
                        }}
                        className={`flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left transition-colors ${
                          isSelected
                            ? 'bg-blue-600/15 text-blue-700 ring-1 ring-inset ring-blue-500/35 dark:bg-blue-500/20 dark:text-blue-200'
                            : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-[#181d29]'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="truncate text-[11px] font-semibold">{pl.name}</div>
                          <div className="font-mono text-[9px] text-slate-400">
                            Lv.{pl.level} · {pl.playerUid.slice(0, 6)}
                          </div>
                        </div>
                        <span className="shrink-0 rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[9px] font-semibold text-slate-500 dark:bg-[#1a2030] dark:text-slate-300">
                          {count}P
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </nav>

          <button
            type="button"
            onClick={() => onSelectSection('home')}
            title={t.nav_home}
            className={`mt-2 flex h-8 items-center gap-2 rounded-md text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-[#1a1f2c] dark:hover:text-white ${
              sidebarExpanded ? 'w-full px-2.5 text-left' : 'w-8 justify-center'
            }`}
          >
            <FolderOpen className="h-4 w-4 shrink-0" />
            {sidebarExpanded && <span className="truncate text-xs">{t.nav_home}</span>}
          </button>
        </aside>

        <main className="relative min-w-0 flex-1 overflow-x-clip">
          {/* Subtle decorative wireframe triangle matching PalForge dark backdrop */}
          <svg
            aria-hidden="true"
            viewBox="0 0 600 480"
            className="pointer-events-none fixed bottom-[-40px] left-1/2 -z-0 hidden h-[420px] w-[520px] -translate-x-1/2 opacity-[0.06] dark:block"
          >
            <polygon
              points="300,30 560,440 40,440"
              fill="none"
              stroke="#cbd5e1"
              strokeWidth="1.2"
            />
            <polygon
              points="300,110 475,410 125,410"
              fill="none"
              stroke="#60a5fa"
              strokeWidth="0.9"
            />
          </svg>

          <div className="relative h-full">{children}</div>
        </main>

        {inspectorOpen && inspectorContent}
      </div>
    </div>
  );
}
