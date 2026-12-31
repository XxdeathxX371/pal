import { useRef, useState } from 'react';
import { AlertTriangle, Download, FolderX, Loader2, ShieldCheck, Upload } from 'lucide-react';
import { downloadLocalAppZip } from '../api/saveApi';
import {
  ENTITY_LIST,
  ITEM_LIST,
  PASSIVE_LIST,
  SKILL_LIST,
  TECH_LIST,
} from '../assets/entities';
import { getEntitiesForGrantCategory } from '../data/palworldData';
import type { SaveHealthStatus } from '../types/palstudio';

/* ── Settings, Engine Diagnostics & Backup Export/Import ────── */
export function SettingsView({
  theme,
  onToggleTheme,
  experimentalMode,
  onToggleExperimentalMode,
  saveMode,
  onChangeSaveMode,
  autoBackup,
  onChangeAutoBackup,
  onCloseSave,
  hasWorld,
  saveHealth,
  onExportBackupJson,
  onImportBackupJson,
}: {
  theme: 'dark' | 'light';
  onToggleTheme: () => void;
  experimentalMode: boolean;
  onToggleExperimentalMode: () => void;
  saveMode: 'zip' | 'direct';
  onChangeSaveMode: (m: 'zip' | 'direct') => void;
  autoBackup: boolean;
  onChangeAutoBackup: (enabled: boolean) => void;
  onCloseSave: () => void;
  hasWorld: boolean;
  saveHealth: SaveHealthStatus | null;
  onExportBackupJson: () => void;
  onImportBackupJson: (rawJson: string) => void;
}) {
  const importInputRef = useRef<HTMLInputElement>(null);
  const [zipDownloading, setZipDownloading] = useState(false);
  const [zipPct, setZipPct] = useState<number | null>(null);
  const [zipError, setZipError] = useState<string | null>(null);
  const verifiedPalCount = getEntitiesForGrantCategory('all_pals', false).length;
  const fullPalCount = getEntitiesForGrantCategory('all_pals', true).length;

  const handleDownloadLocalZip = async () => {
    setZipDownloading(true);
    setZipPct(0);
    setZipError(null);
    try {
      await downloadLocalAppZip((pct) => setZipPct(pct));
    } catch (err) {
      setZipError(err instanceof Error ? err.message : 'Failed to download local package.');
    } finally {
      setZipDownloading(false);
      setZipPct(null);
    }
  };

  return (
    <div className="mx-auto max-w-3xl space-y-5 px-4 py-6 sm:px-6">
      <h1 className="font-display text-2xl font-bold text-blue-600 dark:text-blue-400">Settings</h1>

      <div className="rounded-xl border border-slate-200 bg-white/95 p-5 dark:border-[#232938] dark:bg-[#11151e]/95">
        <div className="flex items-center justify-between py-2">
          <div>
            <div className="text-sm font-semibold">Appearance</div>
            <div className="text-xs text-slate-500">Default Dark theme with full Light mode support</div>
          </div>
          <button
            type="button"
            onClick={onToggleTheme}
            className="h-8 rounded-md border border-slate-300 px-3 text-xs font-semibold capitalize dark:border-[#2d3548]"
          >
            {theme} mode
          </button>
        </div>

        <div className="border-t border-slate-200 py-3 dark:border-[#232938]">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2 text-sm font-semibold">
                <span>Experimental Mode</span>
                {experimentalMode && (
                  <span className="rounded border border-amber-500/50 bg-amber-500/15 px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase text-amber-600 dark:text-amber-300">
                    Active
                  </span>
                )}
              </div>
              <div className="mt-0.5 text-xs text-slate-500">
                {experimentalMode
                  ? `Showing all ${fullPalCount} Pals (incl. quest/boss/oilrig/raid) & duplicate NPCs. Unlocks Lv. 1–255 and over-cap stats, IVs, souls, bond, and elixirs.`
                  : `Safe Verified mode active (${verifiedPalCount} tameable Pals, deduplicated NPCs, standard Lv. 80 & stat caps). Enable to unlock untameable variants and abnormal stats.`}
              </div>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={experimentalMode}
              onClick={onToggleExperimentalMode}
              className={`flex h-6 w-11 shrink-0 items-center rounded-full p-0.5 transition-colors ${
                experimentalMode ? 'bg-amber-500' : 'bg-slate-300 dark:bg-[#2a3142]'
              }`}
            >
              <span
                className={`h-5 w-5 rounded-full bg-white shadow transition-transform ${
                  experimentalMode ? 'translate-x-5' : 'translate-x-0'
                }`}
              />
            </button>
          </div>
          {experimentalMode && (
            <div className="mt-2.5 flex items-start gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-800 dark:text-amber-200">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-500" />
              <span>
                Experimental saves write raw over-cap values and untameable entity IDs directly into{' '}
                <code className="font-mono">Level.sav</code>. Back up your world before loading in Palworld.
              </span>
            </div>
          )}
        </div>

        <div className="border-t border-slate-200 py-3 dark:border-[#232938]">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0 flex-1">
              <div className="text-sm font-semibold">Save Mode</div>
              <div className="mt-0.5 text-xs text-slate-500">
                {saveMode === 'direct'
                  ? 'Direct In-Place Write: Updates original save files directly on disk when saving (with automatic safety backup in backend/backups/).'
                  : 'ZIP Download Archive: Prepares a downloadable .zip archive of patched save files (safest for web usage).'}
              </div>
            </div>
            <div className="flex rounded-md border border-slate-300 bg-slate-50 p-0.5 dark:border-[#2d3548] dark:bg-[#151923]">
              <button
                type="button"
                onClick={() => onChangeSaveMode('zip')}
                className={`rounded px-3 py-1 text-xs font-semibold transition-colors ${
                  saveMode === 'zip'
                    ? 'bg-blue-600 text-white shadow'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
                }`}
              >
                ZIP Download
              </button>
              <button
                type="button"
                onClick={() => onChangeSaveMode('direct')}
                className={`rounded px-3 py-1 text-xs font-semibold transition-colors ${
                  saveMode === 'direct'
                    ? 'bg-blue-600 text-white shadow'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
                }`}
              >
                Direct In-Place
              </button>
            </div>
          </div>
        </div>

        <div className="border-t border-slate-200 py-3 dark:border-[#232938]">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2 text-sm font-semibold">
                <span>Automatic Save Backups</span>
                {autoBackup && (
                  <span className="rounded border border-emerald-500/50 bg-emerald-500/15 px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase text-emerald-600 dark:text-emerald-300">
                    Active
                  </span>
                )}
              </div>
              <div className="mt-0.5 text-xs text-slate-500">
                {autoBackup
                  ? 'Automatically creates timestamped snapshots in backend/backups/ and local .bak files before writing changes.'
                  : 'Disabled: Save files will be updated directly without creating backup snapshots.'}
              </div>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={autoBackup}
              onClick={() => onChangeAutoBackup(!autoBackup)}
              className={`flex h-6 w-11 shrink-0 items-center rounded-full p-0.5 transition-colors ${
                autoBackup ? 'bg-emerald-500' : 'bg-slate-300 dark:bg-[#2a3142]'
              }`}
            >
              <span
                className={`h-5 w-5 rounded-full bg-white shadow transition-transform ${
                  autoBackup ? 'translate-x-5' : 'translate-x-0'
                }`}
              />
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 py-3 dark:border-[#232938]">
          <div>
            <div className="text-sm font-semibold">World &amp; Preset Backup (.json)</div>
            <div className="text-xs text-slate-500">
              Export or restore your loaded world state, bases, and custom presets
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={!hasWorld}
              onClick={onExportBackupJson}
              className="inline-flex h-8 items-center gap-1.5 rounded-md bg-blue-600 px-3 text-xs font-semibold text-white hover:bg-blue-500 disabled:opacity-40 dark:bg-blue-500"
            >
              <Download className="h-3.5 w-3.5" />
              <span>Export JSON</span>
            </button>
            <button
              type="button"
              onClick={() => importInputRef.current?.click()}
              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-slate-300 px-3 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-[#2d3548] dark:text-slate-200 dark:hover:bg-[#1b2131]"
            >
              <Upload className="h-3.5 w-3.5" />
              <span>Import JSON</span>
            </button>
            <input
              ref={importInputRef}
              type="file"
              accept=".json"
              className="hidden"
              onChange={async (e) => {
                const file = e.target.files?.[0];
                if (file) {
                  const text = await file.text();
                  onImportBackupJson(text);
                }
                e.target.value = '';
              }}
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 py-3 dark:border-[#232938]">
          <div>
            <div className="text-sm font-semibold">Run Locally (Source Package .zip)</div>
            <div className="text-xs text-slate-500">
              Download <code className="font-mono">palforge-local.zip</code> with setup guide to run on your own PC
            </div>
            {zipError && <div className="mt-1 text-xs text-rose-500">{zipError}</div>}
          </div>
          <button
            type="button"
            disabled={zipDownloading}
            onClick={handleDownloadLocalZip}
            className="inline-flex h-8 items-center gap-1.5 rounded-md border border-blue-500/45 bg-blue-500/10 px-3 text-xs font-semibold text-blue-600 hover:bg-blue-500/20 disabled:opacity-50 dark:text-blue-300"
          >
            {zipDownloading ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Download className="h-3.5 w-3.5" />
            )}
            <span>
              {zipDownloading
                ? zipPct !== null && zipPct > 0
                  ? `Downloading ${zipPct}%…`
                  : 'Packaging…'
                : 'Download Local App (.zip)'}
            </span>
          </button>
        </div>

        <div className="flex items-center justify-between border-t border-slate-200 pt-3 dark:border-[#232938]">
          <div>
            <div className="text-sm font-semibold">Close Active Save</div>
            <div className="text-xs text-slate-500">
              Unload the current world from the editor workspace without touching files on disk
            </div>
          </div>
          <button
            type="button"
            disabled={!hasWorld}
            onClick={onCloseSave}
            className="inline-flex h-8 items-center gap-1.5 rounded-md border border-rose-500/40 px-3 text-xs font-semibold text-rose-500 hover:bg-rose-500/10 disabled:opacity-40"
          >
            <FolderX className="h-3.5 w-3.5" />
            <span>Close Save</span>
          </button>
        </div>
      </div>

      <div className="rounded-xl border border-slate-200 bg-white/95 p-5 text-xs dark:border-[#232938] dark:bg-[#11151e]/95">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 font-semibold text-emerald-600 dark:text-emerald-400">
            <ShieldCheck className="h-4 w-4" />
            <span>Palworld v1.1 Database &amp; Python Bridge</span>
          </div>
          {saveHealth && (
            <span
              className={`font-mono text-[11px] font-semibold ${
                saveHealth.saveToolsAvailable && saveHealth.oodleAvailable
                  ? 'text-emerald-500'
                  : 'text-amber-500'
              }`}
            >
              {saveHealth.saveToolsAvailable
                ? saveHealth.oodleAvailable
                  ? `PlZ + PlM (${saveHealth.oodleProvider}) OK · Python ${saveHealth.pythonVersion ?? '3'}`
                  : `PlZ/JSON OK · PlM needs pyooz (Python ${saveHealth.pythonVersion ?? '3'})`
                : `Missing palworld-save-tools (${saveHealth.installHint ?? 'check bundled python/vendor/palworld_save_tools'})`}
            </span>
          )}
        </div>
        <div className="mt-3 grid grid-cols-2 gap-2 font-mono text-[11px] tabular-nums text-slate-600 dark:text-slate-400 sm:grid-cols-3">
          <div>entities (Pals + NPCs): {ENTITY_LIST.length}</div>
          <div>items loaded: {ITEM_LIST.length}</div>
          <div>techs (Lv. 1–80): {TECH_LIST.length}</div>
          <div>active skills: {SKILL_LIST.length}</div>
          <div>passives: {PASSIVE_LIST.length}</div>
          <div>work cap: Lv. 10</div>
        </div>
        <p className="mt-3 text-[11px] text-slate-500">
          Asset notices in <code className="font-mono">public/assets/THIRD_PARTY_NOTICES.md</code>.
        </p>
      </div>
    </div>
  );
}
