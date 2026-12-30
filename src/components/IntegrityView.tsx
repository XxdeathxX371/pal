/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArchiveRestore,
  Box,
  CheckCircle2,
  Download,
  Eye,
  FileCheck,
  FileCode2,
  FileText,
  Layers,
  Lock,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Wrench,
} from 'lucide-react';
import { getEntityMeta } from '../assets/entities';
import type { IntegrityScanResult } from '../types/integrity';
import type { PalInstance } from '../types/palstudio';
import type { DiagnosticReport } from '../types/pendingChange';

interface IntegrityViewProps {
  sessionId?: string;
  pals?: PalInstance[];
  readOnlyMode?: boolean;
  onWorldUpdated?: (newWorld: unknown) => void;
  onSelectPal?: (uid: string) => void;
  onQuarantinePals?: (uids: string[]) => void;
  onRestorePals?: (uids: string[]) => void;
  onPurgeQuarantine?: (uids: string[]) => void;
}

function downloadFile(content: string, filename: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function IntegrityView({
  sessionId,
  pals = [],
  readOnlyMode = false,
  onWorldUpdated,
  onSelectPal,
  onQuarantinePals,
  onRestorePals,
  onPurgeQuarantine,
}: IntegrityViewProps) {
  const [loading, setLoading] = useState(false);
  const [fixing, setFixing] = useState(false);
  const [scanResult, setScanResult] = useState<IntegrityScanResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [selectedFixes, setSelectedFixes] = useState<Record<string, 'quarantine' | 'regenerate_guid' | 'purge'>>({});
  const [confirmPurgeAll, setConfirmPurgeAll] = useState(false);
  const [confirmPurgeUid, setConfirmPurgeUid] = useState<string | null>(null);

  const quarantinedPals = useMemo(
    () => pals.filter((p) => Boolean(p.archived)),
    [pals],
  );

  const handleScan = async () => {
    if (!sessionId) {
      setError('No active save session loaded.');
      return;
    }
    setLoading(true);
    setError(null);
    setSuccessMsg(null);
    try {
      const res = await fetch('/api/integrity/scan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId }),
      });
      const data = (await res.json()) as IntegrityScanResult & { ok?: boolean; error?: string };
      if (!data.ok) {
        throw new Error(data.error || 'Integrity scan failed.');
      }
      setScanResult(data);
      const initialActions: Record<string, 'quarantine' | 'regenerate_guid' | 'purge'> = {};
      for (const iss of data.issues || []) {
        initialActions[iss.targetId] =
          iss.suggestedFix === 'reassign' ? 'quarantine' : iss.suggestedFix;
      }
      setSelectedFixes(initialActions);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Scan failed.');
    } finally {
      setLoading(false);
    }
  };

  const handleApplyFixes = async () => {
    if (!sessionId || !scanResult || readOnlyMode) return;
    setFixing(true);
    setError(null);
    setSuccessMsg(null);
    try {
      const actions = Object.entries(selectedFixes).map(([targetId, fixType]) => ({
        targetId,
        fixType,
      }));
      const res = await fetch('/api/integrity/fix', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId, actions }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        error?: string;
        fixedCount?: number;
        world?: unknown;
      };
      if (!data.ok) {
        throw new Error(data.error || 'Repair failed.');
      }
      const quarantinedTargets = actions
        .filter((a) => a.fixType === 'quarantine')
        .map((a) => a.targetId);
      if (quarantinedTargets.length > 0 && onQuarantinePals) {
        onQuarantinePals(quarantinedTargets);
      }
      setSuccessMsg(`Successfully repaired ${data.fixedCount ?? actions.length} integrity issues with backup rotation!`);
      if (data.world && onWorldUpdated) {
        onWorldUpdated(data.world);
      }
      await handleScan();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Repair failed.');
    } finally {
      setFixing(false);
    }
  };

  const buildDiagnosticReport = (): DiagnosticReport | null => {
    if (!scanResult) return null;
    const issues = scanResult.issues || [];
    return {
      generatedAt: new Date().toISOString(),
      tool: 'PalForge Integrity Scanner',
      saveFormatSummary: scanResult.saveFormatSummary ?? [],
      counts: {
        totalPals: scanResult.totalPals,
        totalStructures: scanResult.totalStructures,
        totalContainers: scanResult.totalContainers,
        totalIssues: issues.length,
        duplicateGuids: issues.filter((i) => i.type === 'duplicate_guid').length,
        orphanPals: issues.filter((i) => i.type === 'orphan_pal' || i.type === 'missing_owner').length,
        detachedStructures: issues.filter((i) => i.type === 'detached_base_item').length,
        quarantinedCount: Math.max(scanResult.quarantinedCount, quarantinedPals.length),
      },
      readOnlySections: scanResult.readOnlySections ?? [],
      issues: issues.map((i) => ({
        id: i.id,
        type: i.type,
        severity: i.severity,
        title: i.title,
        targetId: i.targetId,
        suggestedFix: i.suggestedFix,
      })),
    };
  };

  const handleExportJson = () => {
    const report = buildDiagnosticReport();
    if (!report) return;
    downloadFile(
      JSON.stringify(report, null, 2),
      `palforge-diagnostic-${new Date().toISOString().slice(0, 10)}.json`,
      'application/json',
    );
  };

  const handleExportTxt = () => {
    const report = buildDiagnosticReport();
    if (!report) return;
    const lines: string[] = [
      `=== ${report.tool} Diagnostic Report ===`,
      `Generated: ${report.generatedAt}`,
      `Note: Compact summary only (no player names, inventory contents, or full save data).`,
      '',
      '--- Save Format Summary ---',
      ...(report.saveFormatSummary.length > 0
        ? report.saveFormatSummary.map(
            (f) => `  ${f.name}: magic=${f.magic} saveType=${f.saveType} compression=${f.compression} bytes=${f.bytes}`,
          )
        : ['  (No format metadata reported)']),
      '',
      '--- Counts ---',
      `  Total Pals:          ${report.counts.totalPals}`,
      `  Total Structures:    ${report.counts.totalStructures}`,
      `  Total Containers:    ${report.counts.totalContainers}`,
      `  Total Issues:        ${report.counts.totalIssues}`,
      `  Duplicate GUIDs:     ${report.counts.duplicateGuids}`,
      `  Orphan Pals:         ${report.counts.orphanPals}`,
      `  Detached Structures: ${report.counts.detachedStructures}`,
      `  Quarantined Records: ${report.counts.quarantinedCount}`,
      '',
      '--- Read-Only Downgraded Sections (Never-Guess Guard) ---',
      ...(report.readOnlySections.length > 0
        ? report.readOnlySections.map((s) => `  - ${s}`)
        : ['  None']),
      '',
      '--- Detected Issues ---',
      ...(report.issues.length > 0
        ? report.issues.map(
            (i) => `  [${i.severity.toUpperCase()}] ${i.type} :: ${i.title} (target=${i.targetId}, fix=${i.suggestedFix})`,
          )
        : ['  No broken GUIDs or orphaned records detected.']),
    ];
    downloadFile(
      lines.join('\n'),
      `palforge-diagnostic-${new Date().toISOString().slice(0, 10)}.txt`,
      'text/plain;charset=utf-8',
    );
  };

  return (
    <div className="mx-auto max-w-6xl space-y-6 p-6">
      {/* Header */}
      <div className="flex flex-col justify-between gap-4 rounded-xl border border-slate-200 bg-white p-6 shadow-sm sm:flex-row sm:items-center dark:border-[#252c3d] dark:bg-[#151c2c]">
        <div>
          <div className="flex items-center gap-2.5">
            <ShieldAlert className="h-6 w-6 text-emerald-500" />
            <h2 className="text-xl font-bold tracking-tight text-slate-900 dark:text-white">
              Reference Integrity, Quarantine &amp; Diagnostics
            </h2>
          </div>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            Verify GUID cross-references, downgrade unfamiliar RawData sections to read-only, quarantine broken records, and export compact diagnostic reports.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {scanResult && (
            <>
              <button
                type="button"
                onClick={handleExportJson}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-[#2f384f] dark:bg-[#0d111a] dark:text-slate-200 dark:hover:bg-[#1b2232]"
              >
                <Download className="h-3.5 w-3.5" />
                Report JSON
              </button>
              <button
                type="button"
                onClick={handleExportTxt}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-[#2f384f] dark:bg-[#0d111a] dark:text-slate-200 dark:hover:bg-[#1b2232]"
              >
                <FileText className="h-3.5 w-3.5" />
                Report TXT
              </button>
            </>
          )}
          <button
            type="button"
            disabled={loading || !sessionId}
            onClick={() => void handleScan()}
            className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white shadow-sm hover:bg-emerald-500 disabled:opacity-50"
          >
            {loading ? <RefreshCw className="h-4 w-4 animate-spin" /> : <FileCheck className="h-4 w-4" />}
            Scan Save Integrity
          </button>
        </div>
      </div>

      {readOnlyMode && (
        <div className="flex items-center gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-xs text-amber-800 dark:text-amber-200">
          <Lock className="h-4 w-4 shrink-0" />
          <span>
            <strong>Read-Only / Dry-Run Mode active:</strong> You can scan saves and export diagnostic reports freely, while repair, restore, and purge actions are disabled.
          </span>
        </div>
      )}

      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-700 dark:border-red-900/50 dark:bg-red-950/30 dark:text-red-300">
          {error}
        </div>
      )}

      {successMsg && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-700 dark:border-emerald-900/50 dark:bg-emerald-950/30 dark:text-emerald-300">
          {successMsg}
        </div>
      )}

      {!sessionId && (
        <div className="rounded-xl border border-dashed border-slate-300 p-10 text-center dark:border-slate-700">
          <ShieldAlert className="mx-auto h-10 w-10 text-slate-400" />
          <h3 className="mt-3 text-base font-semibold text-slate-900 dark:text-white">No Save Session Active</h3>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            Load a save folder or upload save files from the Home screen to run GUID integrity checks and inspect save formats.
          </p>
        </div>
      )}

      {sessionId && !scanResult && !loading && (
        <div className="rounded-xl border border-slate-200 bg-white p-10 text-center shadow-sm dark:border-[#252c3d] dark:bg-[#151c2c]">
          <Wrench className="mx-auto h-10 w-10 text-slate-400" />
          <h3 className="mt-3 text-base font-semibold text-slate-900 dark:text-white">Ready to Scan</h3>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            Run a non-destructive scan to cross-check GUIDs, detect unfamiliar RawData versions, and generate a shareable diagnostic summary.
          </p>
        </div>
      )}

      {scanResult && (
        <div className="space-y-6">
          {/* Summary Stats */}
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-5">
            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm dark:border-[#252c3d] dark:bg-[#151c2c]">
              <div className="flex items-center gap-2 text-xs font-medium text-slate-500 dark:text-slate-400">
                <Box className="h-4 w-4 text-emerald-500" />
                Total Pals
              </div>
              <div className="mt-2 font-mono text-2xl font-bold text-slate-900 dark:text-white">
                {scanResult.totalPals}
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm dark:border-[#252c3d] dark:bg-[#151c2c]">
              <div className="flex items-center gap-2 text-xs font-medium text-slate-500 dark:text-slate-400">
                <Layers className="h-4 w-4 text-blue-500" />
                Structures
              </div>
              <div className="mt-2 font-mono text-2xl font-bold text-slate-900 dark:text-white">
                {scanResult.totalStructures}
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm dark:border-[#252c3d] dark:bg-[#151c2c]">
              <div className="flex items-center gap-2 text-xs font-medium text-slate-500 dark:text-slate-400">
                <Box className="h-4 w-4 text-amber-500" />
                Containers
              </div>
              <div className="mt-2 font-mono text-2xl font-bold text-slate-900 dark:text-white">
                {scanResult.totalContainers}
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm dark:border-[#252c3d] dark:bg-[#151c2c]">
              <div className="flex items-center gap-2 text-xs font-medium text-slate-500 dark:text-slate-400">
                <AlertTriangle className="h-4 w-4 text-red-500" />
                Issues
              </div>
              <div className="mt-2 font-mono text-2xl font-bold text-red-600 dark:text-red-400">
                {scanResult.issues.length}
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm dark:border-[#252c3d] dark:bg-[#151c2c]">
              <div className="flex items-center gap-2 text-xs font-medium text-slate-500 dark:text-slate-400">
                <ShieldAlert className="h-4 w-4 text-purple-500" />
                Quarantined
              </div>
              <div className="mt-2 font-mono text-2xl font-bold text-purple-600 dark:text-purple-400">
                {quarantinedPals.length}
              </div>
            </div>
          </div>

          {/* Never-Guess Read-Only Sections */}
          {scanResult.readOnlySections && scanResult.readOnlySections.length > 0 && (
            <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-4 text-xs text-amber-900 dark:text-amber-200">
              <div className="flex items-center gap-2 font-bold">
                <Lock className="h-4 w-4 text-amber-500" />
                Downgraded to Read-Only — Strict &ldquo;Never Guess&rdquo; Safeguard
              </div>
              <p className="mt-1 text-amber-800/90 dark:text-amber-200/85">
                Unfamiliar RawData wrapper or version detected in these sections. Their bytes are preserved verbatim and will not be overwritten automatically:
              </p>
              <ul className="mt-2 list-inside list-disc space-y-0.5 font-mono text-[11px]">
                {scanResult.readOnlySections.map((sec, idx) => (
                  <li key={`${sec}-${idx}`}>{sec}</li>
                ))}
              </ul>
            </div>
          )}

          {/* Save Container Format Summary */}
          {scanResult.saveFormatSummary && scanResult.saveFormatSummary.length > 0 && (
            <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm dark:border-[#252c3d] dark:bg-[#151c2c]">
              <div className="mb-3 flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-white">
                <FileCode2 className="h-4 w-4 text-sky-500" />
                Save File Formats &amp; Compression
              </div>
              <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {scanResult.saveFormatSummary.map((f) => (
                  <div
                    key={f.name}
                    className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-[11px] dark:border-[#252c3d] dark:bg-[#0d111a]"
                  >
                    <div className="font-semibold text-slate-900 dark:text-white">{f.name}</div>
                    <div className="mt-0.5 text-slate-500 dark:text-slate-400">
                      {f.magic} · type {f.saveType} · {f.compression} · {(f.bytes / 1024).toFixed(1)} KB
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Issues List */}
          <div className="rounded-xl border border-slate-200 bg-white shadow-sm dark:border-[#252c3d] dark:bg-[#151c2c]">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-6 py-4 dark:border-[#252c3d]">
              <h3 className="text-base font-bold text-slate-900 dark:text-white">Scan Findings &amp; Repairs</h3>
              {scanResult.issues.length > 0 && (
                <button
                  type="button"
                  disabled={fixing || readOnlyMode}
                  onClick={() => void handleApplyFixes()}
                  className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white shadow-sm hover:bg-emerald-500 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {fixing ? <RefreshCw className="h-3.5 w-3.5 animate-spin" /> : <ShieldCheck className="h-3.5 w-3.5" />}
                  {readOnlyMode ? 'Locked (Read-Only)' : 'Apply Selected Fixes & Backup'}
                </button>
              )}
            </div>

            {scanResult.issues.length === 0 ? (
              <div className="p-10 text-center">
                <CheckCircle2 className="mx-auto h-10 w-10 text-emerald-500" />
                <h4 className="mt-3 text-base font-semibold text-slate-900 dark:text-white">All References Clean</h4>
                <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
                  No duplicate GUIDs or orphaned records found in this save file.
                </p>
              </div>
            ) : (
              <div className="divide-y divide-slate-200 dark:divide-[#252c3d]">
                {scanResult.issues.map((iss) => (
                  <div key={iss.id} className="flex flex-col gap-4 p-5 sm:flex-row sm:items-center sm:justify-between">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`inline-flex items-center rounded border px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase ${
                            iss.severity === 'error'
                              ? 'border-red-500/40 bg-red-500/10 text-red-700 dark:text-red-300'
                              : iss.severity === 'warning'
                                ? 'border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300'
                                : 'border-blue-500/40 bg-blue-500/10 text-blue-700 dark:text-blue-300'
                          }`}
                        >
                          {iss.type.replace(/_/g, ' ')}
                        </span>
                        <h4 className="text-sm font-semibold text-slate-900 dark:text-white">{iss.title}</h4>
                      </div>
                      <p className="text-xs text-slate-500 dark:text-slate-400">{iss.description}</p>
                      <div className="font-mono text-[11px] text-slate-400">Target ID: {iss.targetId}</div>
                    </div>

                    <div className="flex items-center gap-3">
                      <select
                        disabled={readOnlyMode}
                        value={
                          selectedFixes[iss.targetId] ||
                          (iss.suggestedFix === 'reassign' ? 'quarantine' : iss.suggestedFix)
                        }
                        onChange={(e) =>
                          setSelectedFixes({
                            ...selectedFixes,
                            [iss.targetId]: e.target.value as 'quarantine' | 'regenerate_guid' | 'purge',
                          })
                        }
                        className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 disabled:opacity-50 dark:border-[#252c3d] dark:bg-[#0d111a] dark:text-slate-300"
                      >
                        <option value="quarantine">Quarantine / Soft Remove</option>
                        <option value="regenerate_guid">Regenerate Safe GUID</option>
                        <option value="purge">Purge Record</option>
                      </select>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Soft Quarantine List */}
      <div className="rounded-xl border border-slate-200 bg-white shadow-sm dark:border-[#252c3d] dark:bg-[#151c2c]">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-6 py-4 dark:border-[#252c3d]">
          <div>
            <h3 className="text-base font-bold text-slate-900 dark:text-white">
              Quarantine List ({quarantinedPals.length})
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Soft-isolated Pals kept out of normal containers so you can inspect, restore, or purge safely.
            </p>
          </div>
          {quarantinedPals.length > 0 && onPurgeQuarantine && (
            <div className="flex items-center gap-2">
              {onRestorePals && (
                <button
                  type="button"
                  disabled={readOnlyMode}
                  onClick={() => onRestorePals(quarantinedPals.map((p) => p.uid))}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3 py-1.5 text-xs font-semibold text-emerald-700 hover:bg-emerald-500/20 disabled:opacity-50 dark:text-emerald-300"
                >
                  <ArchiveRestore className="h-3.5 w-3.5" />
                  Restore All
                </button>
              )}
              {confirmPurgeAll ? (
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setConfirmPurgeAll(false)}
                    className="rounded border border-slate-300 px-2.5 py-1 text-xs font-medium dark:border-[#2f384f]"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={readOnlyMode}
                    onClick={() => {
                      onPurgeQuarantine(quarantinedPals.map((p) => p.uid));
                      setConfirmPurgeAll(false);
                    }}
                    className="inline-flex items-center gap-1 rounded bg-rose-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-rose-500 disabled:opacity-50"
                  >
                    <Trash2 className="h-3 w-3" />
                    Confirm Purge ({quarantinedPals.length})
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  disabled={readOnlyMode}
                  onClick={() => setConfirmPurgeAll(true)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-500/20 disabled:opacity-50 dark:text-rose-300"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  One-Click Purge All
                </button>
              )}
            </div>
          )}
        </div>

        {quarantinedPals.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
            Quarantine is empty. Ghost or orphaned records isolated during repair will appear here for inspection.
          </div>
        ) : (
          <div className="divide-y divide-slate-200 dark:divide-[#252c3d]">
            {quarantinedPals.map((pal) => {
              const meta = getEntityMeta(pal.entityId);
              return (
                <div
                  key={pal.uid}
                  className="flex flex-wrap items-center justify-between gap-3 px-6 py-3 text-xs"
                >
                  <div className="min-w-0">
                    <div className="font-semibold text-slate-900 dark:text-white">
                      {pal.nickname || meta.name}{' '}
                      <span className="font-mono text-[10px] text-slate-400">
                        Lv.{pal.level} · {pal.container}
                      </span>
                    </div>
                    <div className="truncate font-mono text-[10px] text-slate-500">
                      UID: {pal.uid} · Species: {pal.entityId}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    {onSelectPal && (
                      <button
                        type="button"
                        onClick={() => onSelectPal(pal.uid)}
                        className="inline-flex items-center gap-1 rounded border border-slate-300 px-2.5 py-1 text-[11px] font-medium hover:bg-slate-100 dark:border-[#2f384f] dark:hover:bg-[#1b2232]"
                      >
                        <Eye className="h-3 w-3" />
                        Inspect
                      </button>
                    )}
                    {onRestorePals && (
                      <button
                        type="button"
                        disabled={readOnlyMode}
                        onClick={() => onRestorePals([pal.uid])}
                        className="inline-flex items-center gap-1 rounded border border-emerald-500/40 bg-emerald-500/10 px-2.5 py-1 text-[11px] font-semibold text-emerald-700 hover:bg-emerald-500/20 disabled:opacity-50 dark:text-emerald-300"
                      >
                        <ArchiveRestore className="h-3 w-3" />
                        Restore
                      </button>
                    )}
                    {onPurgeQuarantine && (
                      confirmPurgeUid === pal.uid ? (
                        <button
                          type="button"
                          disabled={readOnlyMode}
                          onClick={() => {
                            onPurgeQuarantine([pal.uid]);
                            setConfirmPurgeUid(null);
                          }}
                          className="rounded bg-rose-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-rose-500"
                        >
                          Confirm
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={readOnlyMode}
                          onClick={() => setConfirmPurgeUid(pal.uid)}
                          className="inline-flex items-center gap-1 rounded border border-rose-500/40 px-2.5 py-1 text-[11px] font-semibold text-rose-600 hover:bg-rose-500/10 disabled:opacity-50 dark:text-rose-300"
                        >
                          <Trash2 className="h-3 w-3" />
                          Purge
                        </button>
                      )
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
