import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  CloudOff,
  Copy,
  Database,
  FileCode2,
  Loader2,
  Lock,
  RefreshCw,
  Save,
  ShieldCheck,
  X,
} from 'lucide-react';
import { checkSaveConflict } from '../api/saveApi';
import type { SaveDiagnostics } from '../types/palstudio';
import type { SaveConflictReport } from '../types/pendingChange';
import type { AssetStatus, ManifestGapReport } from '../utils/assetResolver';
import type { WorldDiffSummary } from '../utils/saveDiff';

export function AssetStatusBadge({
  status,
  compact = false,
}: {
  status: AssetStatus;
  compact?: boolean;
}) {
  const styles =
    status === 'verified'
      ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
      : status === 'base_fallback'
        ? 'border-sky-500/35 bg-sky-500/10 text-sky-600 dark:text-sky-400'
        : status === 'fallback'
          ? 'border-amber-500/35 bg-amber-500/10 text-amber-600 dark:text-amber-300'
          : 'border-rose-500/35 bg-rose-500/10 text-rose-600 dark:text-rose-400';

  const label =
    status === 'verified'
      ? 'Verified'
      : status === 'base_fallback'
        ? 'Base'
        : status === 'fallback'
          ? 'Fallback'
          : 'Unmapped';

  return (
    <span
      className={`inline-flex items-center rounded border font-mono font-semibold uppercase tracking-wide ${styles} ${
        compact ? 'px-1 py-0 text-[9px] leading-tight' : 'px-1.5 py-0.5 text-[10px]'
      }`}
    >
      {label}
    </span>
  );
}

export function MissingManifestBanner({ report }: { report: ManifestGapReport }) {
  const [dismissed, setDismissed] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [copied, setCopied] = useState(false);

  if (dismissed || report.totalUnmapped === 0) return null;

  const bossIds = report.missingPals.filter((id) => /^(BOSS|RAID|PREDATOR)/i.test(id));
  const npcIds = report.missingPals.filter(
    (id) => !bossIds.includes(id) && /(People|Soldier|Believer|Merchant|Hunter|Police|Female|Male|NPC|Trader|Drone)/i.test(id),
  );
  const palIds = report.missingPals.filter((id) => !bossIds.includes(id) && !npcIds.includes(id));

  const groups = [
    { label: 'Boss / Raid / Predator', ids: bossIds },
    { label: 'NPC / Human', ids: npcIds },
    { label: 'Pal / Variant', ids: palIds },
    { label: 'Items', ids: report.missingItems },
  ].filter((g) => g.ids.length > 0);

  function copyReport() {
    const text = groups
      .map((g) => `${g.label} (${g.ids.length}):\n${g.ids.join('\n')}`)
      .join('\n\n');
    void navigator.clipboard?.writeText(text).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    });
  }

  return (
    <div className="mx-auto mt-3 max-w-[1440px] px-4 sm:px-6">
      <div className="rounded-lg border border-amber-500/35 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-900 dark:text-amber-200">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-500" />
            <div>
              <span className="font-semibold">
                {report.totalUnmapped} unmapped save ID{report.totalUnmapped === 1 ? '' : 's'} detected
              </span>
              <span className="text-amber-800/80 dark:text-amber-200/80">
                {' '}
                — raw IDs are preserved verbatim when saving (
                {groups.map((g) => `${g.ids.length} ${g.label}`).join(' · ')}).
              </span>
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={copyReport}
              className="inline-flex items-center gap-1 rounded border border-amber-500/35 px-2 py-0.5 text-[11px] font-medium text-amber-800 hover:bg-amber-500/15 dark:text-amber-200"
            >
              {copied ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
              <span>{copied ? 'Copied' : 'Copy report'}</span>
            </button>
            <button
              type="button"
              onClick={() => setExpanded((v) => !v)}
              className="inline-flex items-center gap-1 rounded border border-amber-500/35 px-2 py-0.5 text-[11px] font-medium text-amber-800 hover:bg-amber-500/15 dark:text-amber-200"
            >
              <span>{expanded ? 'Hide' : 'Details'}</span>
              {expanded ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
            </button>
            <button
              type="button"
              onClick={() => setDismissed(true)}
              aria-label="Dismiss manifest notice"
              className="rounded p-0.5 text-amber-700 hover:bg-amber-500/15 dark:text-amber-300"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {expanded && (
          <div className="mt-2.5 grid gap-2 border-t border-amber-500/25 pt-2.5 sm:grid-cols-2">
            {groups.map((g) => (
              <div key={g.label} className="rounded border border-amber-500/20 bg-white/40 p-2 dark:bg-black/20">
                <div className="mb-1 text-[10px] font-bold uppercase tracking-wide text-amber-800 dark:text-amber-300">
                  {g.label} ({g.ids.length})
                </div>
                <div className="max-h-24 overflow-y-auto font-mono text-[10px] text-amber-900/90 dark:text-amber-100/85">
                  {g.ids.join(', ')}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

export function SaveDiagnosticsPanel({
  diagnostics,
  hidden = false,
  onHide,
}: {
  diagnostics?: SaveDiagnostics;
  hidden?: boolean;
  onHide?: () => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const [localDismissed, setLocalDismissed] = useState(() => {
    try {
      return localStorage.getItem('palforge:hide_save_diagnostics') === '1';
    } catch {
      return false;
    }
  });

  if (!diagnostics || hidden || localDismissed) return null;

  const fileCount = diagnostics.files.length;
  const playerCount = diagnostics.containerBindings.length || diagnostics.counts.playersFromSav || diagnostics.counts.playersFromLevel;
  const invCount = diagnostics.counts.matchedInventoryContainers;
  const hasWarnings = diagnostics.warnings.length > 0;

  const handleDismiss = () => {
    setLocalDismissed(true);
    try {
      localStorage.setItem('palforge:hide_save_diagnostics', '1');
    } catch {
      // ignore storage errors
    }
    onHide?.();
  };

  return (
    <div className="mx-auto mt-2.5 max-w-[1440px] px-4 sm:px-6">
      <div className="rounded-lg border border-slate-200 bg-white dark:border-[#222838] dark:bg-[#11151e]">
        <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2 text-xs">
          <div className="flex flex-wrap items-center gap-2 text-slate-600 dark:text-slate-300">
            {hasWarnings ? (
              <AlertTriangle className="h-3.5 w-3.5 text-amber-500" />
            ) : (
              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" />
            )}
            <span className="font-semibold text-slate-900 dark:text-white">Save Diagnostics</span>
            <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
              · {fileCount} file{fileCount === 1 ? '' : 's'} · {playerCount} player
              {playerCount === 1 ? '' : 's'} · {invCount} inv container{invCount === 1 ? '' : 's'}
              {hasWarnings ? ` · ${diagnostics.warnings.length} warning(s)` : ''}
            </span>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setExpanded((v) => !v)}
              className="inline-flex items-center gap-1 rounded border border-slate-200 px-2 py-0.5 text-[11px] font-medium text-slate-600 hover:bg-slate-100 dark:border-[#2b3347] dark:text-slate-300 dark:hover:bg-[#1a2030]"
            >
              <span>{expanded ? 'Collapse' : 'Inspect'}</span>
              {expanded ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
            </button>
            <button
              type="button"
              onClick={handleDismiss}
              title="Hide Save Diagnostics banner"
              aria-label="Hide Save Diagnostics"
              className="inline-flex items-center gap-1 rounded border border-slate-200 px-2 py-0.5 text-[11px] font-medium text-slate-500 hover:bg-slate-100 hover:text-slate-800 dark:border-[#2b3347] dark:text-slate-400 dark:hover:bg-[#1a2030] dark:hover:text-white"
            >
              <span>Hide</span>
              <X className="h-3 w-3" />
            </button>
          </div>
        </div>

        {expanded && (
          <div className="space-y-3 border-t border-slate-200 px-3.5 py-3 text-xs dark:border-[#222838]">
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-6">
              {[
                ['Palbox Pals', diagnostics.counts.palboxPals],
                ['Party Pals', diagnostics.counts.partyPals],
                ['Base Workers', diagnostics.counts.basePals],
                ['Dimension Pals', diagnostics.counts.dimensionPals],
                ['Global Pals', diagnostics.counts.globalPals],
                ['Base Camps', diagnostics.counts.baseCamps],
              ].map(([label, val]) => (
                <div
                  key={String(label)}
                  className="rounded border border-slate-200 bg-slate-50 px-2.5 py-1.5 dark:border-[#262d40] dark:bg-[#151924]"
                >
                  <div className="text-[10px] text-slate-500 dark:text-slate-400">{label}</div>
                  <div className="font-mono text-sm font-bold tabular-nums text-slate-900 dark:text-white">
                    {val}
                  </div>
                </div>
              ))}
            </div>

            {diagnostics.files.length > 0 && (
              <div>
                <div className="mb-1.5 flex items-center gap-1.5 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                  <FileCode2 className="h-3.5 w-3.5" />
                  <span>Loaded Save Files</span>
                </div>
                <div className="grid gap-1.5 sm:grid-cols-2 lg:grid-cols-3">
                  {diagnostics.files.map((f) => (
                    <div
                      key={f.relativePath}
                      className="flex items-center justify-between rounded border border-slate-200 bg-slate-50 px-2.5 py-1.5 font-mono text-[11px] dark:border-[#252c3f] dark:bg-[#151924]"
                    >
                      <span className="truncate font-semibold text-slate-800 dark:text-slate-200">
                        {f.relativePath}
                      </span>
                      <span className="ml-2 shrink-0 text-[10px] text-slate-500 dark:text-slate-400">
                        {f.compression} · {(f.bytes / 1024).toFixed(0)} KB
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {diagnostics.containerBindings.length > 0 && (
              <div>
                <div className="mb-1.5 flex items-center gap-1.5 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                  <Database className="h-3.5 w-3.5" />
                  <span>Container Bindings</span>
                </div>
                <div className="space-y-1">
                  {diagnostics.containerBindings.map((b) => (
                    <div
                      key={b.playerUid}
                      className="flex flex-wrap items-center justify-between gap-2 rounded border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-[11px] dark:border-[#252c3f] dark:bg-[#151924]"
                    >
                      <span className="font-semibold text-slate-800 dark:text-slate-200">
                        {b.playerName}{' '}
                        <span className="font-mono text-[10px] text-slate-400">({b.source})</span>
                      </span>
                      {b.slotCounts && (
                        <span className="font-mono text-[10px] text-slate-500 dark:text-slate-400">
                          Bag {b.slotCounts.common} · Key {b.slotCounts.essential} · Wpn {b.slotCounts.weapon} · Arm {b.slotCounts.armor} · Party {b.slotCounts.party} · Box {b.slotCounts.palbox}
                        </span>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {hasWarnings && (
              <div className="rounded border border-amber-500/30 bg-amber-500/10 p-2.5">
                <div className="mb-1 text-[11px] font-semibold text-amber-700 dark:text-amber-300">
                  Parser Notes
                </div>
                <ul className="max-h-32 space-y-0.5 overflow-y-auto font-mono text-[10px] text-amber-800 dark:text-amber-200">
                  {diagnostics.warnings.map((w, idx) => (
                    <li key={idx}>• {w}</li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

interface DiffPreviewModalProps {
  open: boolean;
  diff: WorldDiffSummary;
  saving?: boolean;
  saveLabel?: string;
  sessionId?: string;
  readOnlyMode?: boolean;
  onCancel: () => void;
  onConfirm: (opts?: { forceOverwrite?: boolean }) => void;
}

export function DiffPreviewModal({
  open,
  diff,
  saving = false,
  saveLabel = 'Active Save',
  sessionId,
  readOnlyMode = false,
  onCancel,
  onConfirm,
}: DiffPreviewModalProps) {
  const [checkingConflict, setCheckingConflict] = useState(false);
  const [conflict, setConflict] = useState<SaveConflictReport | null>(null);
  const [forceOverwrite, setForceOverwrite] = useState(false);

  const runConflictCheck = async (sid: string) => {
    setCheckingConflict(true);
    try {
      const report = await checkSaveConflict(sid);
      setConflict(report);
    } catch {
      setConflict(null);
    } finally {
      setCheckingConflict(false);
    }
  };

  useEffect(() => {
    if (!open) {
      setConflict(null);
      setForceOverwrite(false);
      return;
    }
    if (sessionId) {
      void runConflictCheck(sessionId);
    }
  }, [open, sessionId]);

  if (!open) return null;

  const visibleChanges = diff.changes.slice(0, 60);
  const hiddenCount = Math.max(0, diff.changes.length - visibleChanges.length);
  const hasConflict = Boolean(conflict?.hasConflict);
  const writeBlocked = readOnlyMode || (hasConflict && !forceOverwrite);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <button
        type="button"
        aria-label="Close save preview"
        onClick={onCancel}
        className="fixed inset-0 bg-black/70 backdrop-blur-[2px]"
      />

      <div
        role="dialog"
        aria-modal="true"
        aria-label="Review & Save Changes"
        className="animate-modal-in relative z-10 flex max-h-[88vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-[#2a3042] dark:bg-[#0d1017]"
      >
        <div className="flex items-start justify-between border-b border-slate-200 px-5 py-4 dark:border-[#202636]">
          <div>
            <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">
              Review &amp; Save Changes
            </h2>
            <p className="mt-0.5 truncate font-mono text-[11px] text-slate-500 dark:text-slate-400">
              {saveLabel}
            </p>
          </div>
          <button
            type="button"
            onClick={onCancel}
            className="rounded-full p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-[#1a2030]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-4 overflow-y-auto overscroll-contain p-5 text-xs">
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 dark:border-[#23293a] dark:bg-[#141824]">
              <div className="text-[10px] text-slate-500">Added Pals</div>
              <div className="font-mono text-base font-bold text-emerald-500">+{diff.addedPals}</div>
            </div>
            <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 dark:border-[#23293a] dark:bg-[#141824]">
              <div className="text-[10px] text-slate-500">Modified Pals</div>
              <div className="font-mono text-base font-bold text-blue-500">{diff.modifiedPals}</div>
            </div>
            <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 dark:border-[#23293a] dark:bg-[#141824]">
              <div className="text-[10px] text-slate-500">Removed Pals</div>
              <div className="font-mono text-base font-bold text-rose-500">-{diff.removedPals}</div>
            </div>
            <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 dark:border-[#23293a] dark:bg-[#141824]">
              <div className="text-[10px] text-slate-500">Player Edits</div>
              <div className="font-mono text-base font-bold text-purple-500">{diff.modifiedPlayers}</div>
            </div>
          </div>

          {diff.count === 0 ? (
            <div className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-6 text-center text-slate-500 dark:border-[#23293a] dark:bg-[#141824] dark:text-slate-400">
              No pending edits detected since the last save. You can still write or re-export the active save state.
            </div>
          ) : (
            <div className="max-h-64 space-y-1.5 overflow-y-auto pr-1">
              {visibleChanges.map((c, idx) => (
                <div
                  key={`${c.category}-${c.label}-${idx}`}
                  className="flex items-center justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 dark:border-[#23293a] dark:bg-[#141824]"
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <span className="shrink-0 rounded border border-slate-300 px-1.5 py-0.5 font-mono text-[9px] font-bold uppercase text-slate-600 dark:border-[#323a50] dark:text-slate-300">
                      {c.category}
                    </span>
                    <span className="truncate font-semibold text-slate-900 dark:text-white">
                      {c.label}
                    </span>
                  </div>
                  <span className="shrink-0 text-right text-[11px] text-slate-600 dark:text-slate-300">
                    {c.detail}
                  </span>
                </div>
              ))}
              {hiddenCount > 0 && (
                <div className="py-1 text-center font-mono text-[11px] text-slate-500">
                  + {hiddenCount} more change{hiddenCount === 1 ? '' : 's'}
                </div>
              )}
            </div>
          )}

          {readOnlyMode && (
            <div className="flex items-start gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-800 dark:text-amber-200">
              <Lock className="mt-0.5 h-4 w-4 shrink-0" />
              <span>
                <strong>Read-Only / Dry-Run Mode is active.</strong> You can inspect the pending diff above, but writing to disk is blocked until you unlock editing in the top bar.
              </span>
            </div>
          )}

          {sessionId && (
            <div className="flex items-start gap-2 rounded-lg border border-sky-500/35 bg-sky-500/10 px-3 py-2 text-[11px] text-sky-800 dark:text-sky-200">
              <CloudOff className="mt-0.5 h-4 w-4 shrink-0" />
              <div className="flex-1">
                <strong>Steam Cloud &amp; Game Conflict Check:</strong> Close Palworld / dedicated server and pause Steam Cloud sync before overwriting saves so changes are not rolled back or corrupted.
              </div>
              <button
                type="button"
                disabled={checkingConflict}
                onClick={() => void runConflictCheck(sessionId)}
                className="inline-flex shrink-0 items-center gap-1 rounded border border-sky-500/40 px-2 py-0.5 text-[10px] font-semibold hover:bg-sky-500/15 disabled:opacity-50"
              >
                <RefreshCw className={`h-3 w-3 ${checkingConflict ? 'animate-spin' : ''}`} />
                Re-check
              </button>
            </div>
          )}

          {hasConflict && conflict && (
            <div className="space-y-2 rounded-lg border border-rose-500/50 bg-rose-500/10 px-3 py-2.5 text-[11px] text-rose-800 dark:text-rose-200">
              <div className="flex items-start gap-2">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-500" />
                <div>
                  <strong>External file change detected!</strong> These files changed on disk after opening this save:
                  <ul className="mt-1 list-inside list-disc font-mono text-[10px]">
                    {conflict.changedFiles.map((cf) => (
                      <li key={cf.relativePath}>
                        {cf.relativePath} ({cf.reason})
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
              <label className="flex cursor-pointer items-center gap-2 pt-1 font-semibold">
                <input
                  type="checkbox"
                  checked={forceOverwrite}
                  onChange={(e) => setForceOverwrite(e.target.checked)}
                  className="accent-rose-500"
                />
                <span>I understand — force overwrite external changes anyway</span>
              </label>
            </div>
          )}

          <div className="flex items-start gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-[11px] text-emerald-700 dark:text-emerald-300">
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0" />
            <span>
              {sessionId
                ? 'PalForge automatically rotates a timestamped backup, runs in-memory round-trip verification on a temp file, and swaps atomically before finishing.'
                : 'Changes are saved to your local browser workspace. Open a .sav folder or upload .sav files to export game files.'}
            </span>
          </div>
        </div>

        <div className="flex justify-end gap-2 border-t border-slate-200 px-5 py-3.5 dark:border-[#202636]">
          <button
            type="button"
            disabled={saving}
            onClick={onCancel}
            className="h-8 rounded-md border border-slate-300 px-3.5 text-xs font-medium text-slate-600 hover:bg-slate-100 disabled:opacity-50 dark:border-[#2d3548] dark:text-slate-300 dark:hover:bg-[#1a2030]"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={saving || writeBlocked}
            onClick={() => onConfirm({ forceOverwrite })}
            className="inline-flex h-8 items-center gap-1.5 rounded-md bg-blue-600 px-4 text-xs font-semibold text-white hover:bg-blue-500 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {saving ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : readOnlyMode ? (
              <Lock className="h-3.5 w-3.5" />
            ) : (
              <Save className="h-3.5 w-3.5" />
            )}
            <span>
              {readOnlyMode
                ? 'Read-Only Locked'
                : hasConflict && !forceOverwrite
                  ? 'Conflict Blocked'
                  : sessionId
                    ? 'Write .sav Changes'
                    : 'Save Workspace'}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
}
