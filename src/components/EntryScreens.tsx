import { useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  FolderOpen,
  Gamepad2,
  Loader2,
  Monitor,
  ShieldCheck,
  Upload,
  X,
} from 'lucide-react';
import { downloadLocalAppZip } from '../api/saveApi';
import type { SaveDiagnostic, SaveHealthStatus, SavePlatform } from '../types/palstudio';

interface PlatformSelectProps {
  selectedPlatform: SavePlatform;
  onChangePlatform: (platform: SavePlatform) => void;
  onOpenFolder: (folderPath: string, platform: SavePlatform) => void;
  onUploadSaveFiles: (files: File[], platform: SavePlatform) => void;
  onImportBackupJson: (rawJson: string) => void;
  onDismissDiagnostic: () => void;
  saveHealth: SaveHealthStatus | null;
  loadDiagnostic: SaveDiagnostic | null;
}

export function PlatformSelectView({
  selectedPlatform,
  onChangePlatform,
  onOpenFolder,
  onUploadSaveFiles,
  onImportBackupJson,
  onDismissDiagnostic,
  saveHealth,
  loadDiagnostic,
}: PlatformSelectProps) {
  const [folderPath, setFolderPath] = useState('');
  const [showManualPath, setShowManualPath] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [downloadingZip, setDownloadingZip] = useState(false);
  const [zipPct, setZipPct] = useState<number | null>(null);
  const [zipErr, setZipErr] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const folderRef = useRef<HTMLInputElement>(null);

  async function processFiles(fileList: FileList | File[]) {
    const allFiles = Array.from(fileList);
    if (allFiles.length === 0) return;

    if (allFiles.length === 1 && allFiles[0].name.toLowerCase().endsWith('.json')) {
      const text = await allFiles[0].text();
      onImportBackupJson(text);
      return;
    }

    // Keep .sav and .zip files while skipping backup/ snapshots
    const filtered = allFiles.filter((file) => {
      const rel = ((file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name)
        .replace(/\\/g, '/')
        .toLowerCase();
      if (`/${rel}/`.includes('/backup/')) return false;
      return rel.endsWith('.sav') || rel.endsWith('.zip') || rel.endsWith('.json');
    });

    if (filtered.length === 0) {
      onUploadSaveFiles(allFiles, selectedPlatform);
      return;
    }

    onUploadSaveFiles(filtered, selectedPlatform);
  }

  async function readEntryFiles(entry: FileSystemEntry, prefix = ''): Promise<File[]> {
    if (entry.isFile) {
      return new Promise<File[]>((resolve) => {
        (entry as FileSystemFileEntry).file(
          (file) => {
            const rel = prefix ? `${prefix}/${file.name}` : file.name;
            if (!`/${rel.toLowerCase()}/`.includes('/backup/')) {
              try {
                Object.defineProperty(file, 'webkitRelativePath', { value: rel, configurable: true });
              } catch {
                // ignore if read-only in browser
              }
            }
            resolve([file]);
          },
          () => resolve([]),
        );
      });
    }
    if (entry.isDirectory) {
      const dirReader = (entry as FileSystemDirectoryEntry).createReader();
      const nextPrefix = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.name.toLowerCase() === 'backup') return [];
      const entries: FileSystemEntry[] = await new Promise((resolve) => {
        const collected: FileSystemEntry[] = [];
        const pump = () => {
          dirReader.readEntries(
            (batch) => {
              if (!batch.length) resolve(collected);
              else {
                collected.push(...batch);
                pump();
              }
            },
            () => resolve(collected),
          );
        };
        pump();
      });
      const nested = await Promise.all(entries.map((child) => readEntryFiles(child, nextPrefix)));
      return nested.flat();
    }
    return [];
  }

  async function handleDrop(e: React.DragEvent) {
    e.preventDefault();
    setDragging(false);
    const items = e.dataTransfer.items;
    if (items && items.length > 0 && typeof items[0].webkitGetAsEntry === 'function') {
      const entries: FileSystemEntry[] = [];
      for (let i = 0; i < items.length; i += 1) {
        const entry = items[i].webkitGetAsEntry();
        if (entry) entries.push(entry);
      }
      if (entries.length > 0) {
        const collected = (await Promise.all(entries.map((en) => readEntryFiles(en)))).flat();
        if (collected.length > 0) {
          void processFiles(collected);
          return;
        }
      }
    }
    if (e.dataTransfer.files?.length) {
      void processFiles(e.dataTransfer.files);
    }
  }

  const readyAll = Boolean(saveHealth?.saveToolsAvailable && saveHealth?.oodleAvailable);
  const readyPartial = Boolean(saveHealth?.saveToolsAvailable && !saveHealth?.oodleAvailable);

  return (
    <div
      onDragOver={(e) => {
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={handleDrop}
      className="mx-auto flex min-h-[calc(100vh-2.75rem)] max-w-4xl flex-col items-center justify-center px-4 py-10"
    >
      <h1 className="text-balance text-center font-display text-3xl font-bold tracking-tight text-blue-600 dark:text-blue-400 sm:text-4xl">
        Open Palworld Save
      </h1>
      <p className="mt-1.5 text-center text-xs text-slate-500 dark:text-slate-400">
        Level 80 · Work Suitability Lv. 10 · Dimensional &amp; Global Pal Storage
      </p>

      {/* Engine Status */}
      {saveHealth && (
        <div
          className={`mt-5 flex w-full max-w-2xl items-start gap-2.5 rounded-xl border px-4 py-2.5 text-xs ${
            readyAll
              ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
              : 'border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-300'
          }`}
        >
          {readyAll ? (
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
          ) : (
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          )}
          <div className="min-w-0 flex-1">
            {readyAll ? (
              <span>
                Python <span className="font-mono tabular-nums">{saveHealth.pythonVersion}</span> ·{' '}
                <span className="font-semibold">PlM Oodle, PlZ zlib, and 0x30 ready</span> (
                <span className="font-mono">{saveHealth.oodleProvider}</span>)
              </span>
            ) : readyPartial ? (
              <span>
                Python <span className="font-mono tabular-nums">{saveHealth.pythonVersion}</span> ·
                PlZ zlib and 0x30 ready · Oodle engine unavailable
              </span>
            ) : (
              <span>
                {saveHealth.installHint ||
                  'Save backend unavailable. Start the server and refresh.'}
              </span>
            )}
          </div>
        </div>
      )}

      {/* Single Inline Error Alert */}
      {loadDiagnostic && (
        <div
          role="alert"
          className="mt-3 flex w-full max-w-2xl items-start justify-between gap-2 rounded-xl border border-rose-500/45 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-700 dark:text-rose-300"
        >
          <div className="flex items-start gap-2">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{loadDiagnostic.message}</span>
          </div>
          <button
            type="button"
            onClick={onDismissDiagnostic}
            aria-label="Dismiss error"
            className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded hover:bg-rose-500/15"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Platform Selector */}
      <div className="mt-6 grid w-full max-w-2xl gap-4 sm:grid-cols-2">
        <button
          type="button"
          onClick={() => onChangePlatform('steam')}
          className={`group flex items-center gap-4 rounded-xl border px-5 py-4 text-left transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
            selectedPlatform === 'steam'
              ? 'border-blue-500 bg-blue-50/70 ring-1 ring-blue-500/40 dark:border-blue-400 dark:bg-[#171d2c]'
              : 'border-slate-200 bg-white/95 hover:border-blue-500/60 dark:border-[#242a3a] dark:bg-[#12151e]/95'
          }`}
        >
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-slate-200 bg-slate-100 text-blue-600 dark:border-[#2a3245] dark:bg-[#1a1f2c] dark:text-blue-400">
            <Monitor className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
              Steam / Dedicated
            </h2>
            <p className="mt-0.5 truncate text-[11px] text-slate-500 dark:text-slate-400">
              Level.sav + Players/*.sav + *_dps.sav + GlobalPalStorage.sav
            </p>
          </div>
        </button>

        <button
          type="button"
          onClick={() => onChangePlatform('xbox')}
          className={`group flex items-center gap-4 rounded-xl border px-5 py-4 text-left transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
            selectedPlatform === 'xbox'
              ? 'border-emerald-500 bg-emerald-50/70 ring-1 ring-emerald-500/40 dark:border-emerald-400 dark:bg-[#15201e]'
              : 'border-slate-200 bg-white/95 hover:border-emerald-500/60 dark:border-[#242a3a] dark:bg-[#12151e]/95'
          }`}
        >
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-slate-200 bg-slate-100 text-emerald-600 dark:border-[#2a3245] dark:bg-[#1a1f2c] dark:text-emerald-400">
            <Gamepad2 className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
              Xbox Game Pass
            </h2>
            <p className="mt-0.5 truncate text-[11px] text-slate-500 dark:text-slate-400">
              Extracted save folder / .zip with Level.sav
            </p>
          </div>
        </button>
      </div>

      {/* Primary Action: Clickable Folder Picker & File Upload */}
      <div
        className={`mt-5 flex w-full max-w-2xl flex-col items-center justify-center gap-3 rounded-xl border border-dashed px-6 py-8 text-center text-xs transition-colors ${
          dragging
            ? 'border-blue-500 bg-blue-500/10 text-blue-500'
            : 'border-slate-300 bg-white/85 text-slate-600 dark:border-[#2a3245] dark:bg-[#10131b]/90 dark:text-slate-300'
        }`}
      >
        <Upload className="h-6 w-6 text-blue-500" />
        <p className="max-w-lg font-medium text-slate-700 dark:text-slate-200">
          Choose your Palworld save folder, or drop <span className="font-mono">.sav</span> /{' '}
          <span className="font-mono">.zip</span> / <span className="font-mono">.json</span> files
          here
        </p>
        <div className="flex flex-wrap items-center justify-center gap-2.5">
          <button
            type="button"
            onClick={() => folderRef.current?.click()}
            className="inline-flex h-10 items-center gap-2 whitespace-nowrap rounded-md bg-blue-600 px-4 text-xs font-semibold text-white transition-colors hover:bg-blue-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 dark:bg-blue-500"
          >
            <FolderOpen className="h-4 w-4" />
            <span>Choose Save Folder</span>
          </button>
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            className="inline-flex h-10 items-center gap-2 whitespace-nowrap rounded-md border border-slate-300 bg-white px-4 text-xs font-semibold text-slate-800 transition-colors hover:border-blue-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 dark:border-[#2e3548] dark:bg-[#171c28] dark:text-slate-100"
          >
            <Upload className="h-4 w-4" />
            <span>Select .sav / .zip</span>
          </button>
          {/* Native Browser Folder Picker */}
          <input
            ref={folderRef}
            type="file"
            multiple
            className="hidden"
            {...({ webkitdirectory: '', directory: '' } as Record<string, string>)}
            onChange={(e) => {
              if (e.target.files?.length) {
                void processFiles(e.target.files);
              }
              e.target.value = '';
            }}
          />
          {/* Individual Files / Zip Picker */}
          <input
            ref={fileRef}
            type="file"
            multiple
            accept=".sav,.zip,.json,application/octet-stream,application/zip,application/json"
            className="hidden"
            onChange={(e) => {
              if (e.target.files?.length) {
                void processFiles(e.target.files);
              }
              e.target.value = '';
            }}
          />
        </div>
        <p className="text-[11px] text-slate-500 dark:text-slate-400">
          Reads Level.sav · Players/*.sav · *_dps.sav · GlobalPalStorage.sav (backup/ skipped)
        </p>
      </div>

      {/* Collapsible Manual Path Input for Direct Local Server Editing */}
      <div className="mt-4 w-full max-w-2xl rounded-xl border border-slate-200 bg-white/95 dark:border-[#242a3a] dark:bg-[#12151e]/95">
        <button
          type="button"
          onClick={() => setShowManualPath((v) => !v)}
          className="flex w-full items-center justify-between px-4 py-3 text-left text-xs font-medium text-slate-700 transition-colors hover:text-slate-900 dark:text-slate-300 dark:hover:text-white"
        >
          <span>Enter a local folder path directly (for self-hosted FastAPI backend)</span>
          {showManualPath ? (
            <ChevronUp className="h-4 w-4 shrink-0 text-slate-400" />
          ) : (
            <ChevronDown className="h-4 w-4 shrink-0 text-slate-400" />
          )}
        </button>
        {showManualPath && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (folderPath.trim()) {
                onOpenFolder(folderPath.trim(), selectedPlatform);
              }
            }}
            className="border-t border-slate-200 px-4 pb-4 pt-3 dark:border-[#242a3a]"
          >
            <div className="flex flex-col gap-2 sm:flex-row">
              <input
                type="text"
                value={folderPath}
                onChange={(e) => setFolderPath(e.target.value)}
                placeholder={
                  selectedPlatform === 'steam'
                    ? 'C:\\Users\\You\\AppData\\Local\\Pal\\Saved\\SaveGames\\<SteamID>\\<WorldID>'
                    : 'C:\\Users\\You\\Desktop\\PalworldXboxSave'
                }
                className="h-9 flex-1 rounded-md border border-slate-300 bg-white px-3 font-mono text-xs text-slate-900 focus:border-blue-500 focus:outline-none dark:border-[#2d3548] dark:bg-[#0d1017] dark:text-white"
              />
              <button
                type="submit"
                disabled={!folderPath.trim()}
                className="inline-flex h-9 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-md border border-slate-300 bg-white px-4 text-xs font-semibold text-slate-800 transition-colors hover:border-blue-500 disabled:opacity-40 dark:border-[#2e3548] dark:bg-[#171c28] dark:text-slate-100"
              >
                <FolderOpen className="h-3.5 w-3.5" />
                <span>Open Path</span>
              </button>
            </div>
          </form>
        )}
      </div>

      <div className="mt-4 flex flex-wrap items-center justify-center gap-3">
        <p className="inline-flex items-center gap-1.5 text-xs text-emerald-700 dark:text-emerald-400">
          <ShieldCheck className="h-3.5 w-3.5" />
          <span>Timestamped backups are saved to backend/backups/ before reading or writing</span>
        </p>
        <button
          type="button"
          disabled={downloadingZip}
          onClick={async () => {
            setDownloadingZip(true);
            setZipPct(0);
            setZipErr(null);
            try {
              await downloadLocalAppZip((pct) => setZipPct(pct));
            } catch (err) {
              setZipErr(err instanceof Error ? err.message : 'Could not download zip.');
            } finally {
              setDownloadingZip(false);
              setZipPct(null);
            }
          }}
          className="inline-flex h-7 items-center gap-1.5 rounded-md border border-slate-300 bg-white px-2.5 text-[11px] font-semibold text-slate-700 hover:border-blue-500 hover:text-blue-600 disabled:opacity-50 dark:border-[#2d3548] dark:bg-[#141923] dark:text-slate-200 dark:hover:border-blue-400 dark:hover:text-blue-300"
        >
          {downloadingZip ? (
            <Loader2 className="h-3 w-3 animate-spin" />
          ) : (
            <Download className="h-3 w-3" />
          )}
          <span>
            {downloadingZip
              ? zipPct !== null && zipPct > 0
                ? `Downloading ${zipPct}%…`
                : 'Packaging…'
              : 'Download Local App (.zip)'}
          </span>
        </button>
      </div>
      {zipErr && <p className="mt-2 text-xs text-rose-500">{zipErr}</p>}
    </div>
  );
}

interface EmptyStateProps {
  onOpenPlatformSelect: () => void;
  onImportBackupJson: (rawJson: string) => void;
}

export function NoSaveLoadedView({
  onOpenPlatformSelect,
  onImportBackupJson,
}: EmptyStateProps) {
  const backupRef = useRef<HTMLInputElement>(null);

  return (
    <div className="flex min-h-[calc(100vh-2.75rem)] flex-col items-center justify-center px-4 text-center">
      <div className="flex items-center gap-2.5 text-xl font-semibold text-slate-800 dark:text-slate-100">
        <span className="inline-block h-3 w-3 rounded-full border-2 border-purple-500 dark:border-purple-400" />
        <span>No save file loaded</span>
      </div>
      <p className="mt-2 max-w-md text-xs text-slate-500 dark:text-slate-400">
        Choose a Palworld save folder, upload .sav or .zip files, or restore a .json backup.
      </p>
      <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
        <button
          type="button"
          onClick={onOpenPlatformSelect}
          className="h-9 rounded-lg bg-blue-600 px-4 text-xs font-semibold text-white hover:bg-blue-500 dark:bg-blue-500"
        >
          Open Save File
        </button>
        <button
          type="button"
          onClick={() => backupRef.current?.click()}
          className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 text-xs font-medium text-slate-800 hover:bg-slate-50 dark:border-[#2a3142] dark:bg-[#151923] dark:text-slate-200 dark:hover:bg-[#1d2331]"
        >
          <Upload className="h-3.5 w-3.5" />
          <span>Restore .json Backup</span>
        </button>
        <input
          ref={backupRef}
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
  );
}

export function SaveLoadingView({ label = 'Loading save files via Python bridge…' }: { label?: string }) {
  return (
    <div className="flex min-h-[calc(100vh-2.75rem)] flex-col items-center justify-center px-4 text-center">
      <Loader2 className="h-10 w-10 animate-spin text-blue-500" />
      <h2 className="mt-4 font-display text-xl font-bold text-slate-900 dark:text-white">
        Loading Save Data
      </h2>
      <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">{label}</p>
    </div>
  );
}
