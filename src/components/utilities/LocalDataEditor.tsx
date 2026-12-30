/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useRef, useState } from 'react';
import {
  Compass,
  Download,
  Eye,
  EyeOff,
  Loader2,
  Lock,
  MapPin,
  RefreshCw,
  Search,
  Upload,
} from 'lucide-react';
import {
  inspectLocalData,
  type LocalDataInspectResult,
  updateLocalData,
} from '../../api/saveApi';

interface LocalDataEditorProps {
  sessionId?: string | null;
  readOnlyMode?: boolean;
  onNotify: (msg: string) => void;
}

export function LocalDataEditor({
  sessionId,
  readOnlyMode = false,
  onNotify,
}: LocalDataEditorProps) {
  const [uploadedFile, setUploadedFile] = useState<File | null>(null);
  const [data, setData] = useState<LocalDataInspectResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [ftSearch, setFtSearch] = useState('');
  const [ftDraft, setFtDraft] = useState<Record<string, boolean>>({});
  const [fogAction, setFogAction] = useState<'keep' | 'reveal' | 'reset'>('keep');
  const fileRef = useRef<HTMLInputElement>(null);

  const runInspect = async (fileOverride?: File | null) => {
    const file = fileOverride !== undefined ? fileOverride : uploadedFile;
    if (!file && !sessionId) {
      setError('Upload a LocalData.sav file or open a save folder containing one first.');
      return;
    }
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const res = await inspectLocalData({
        sessionId: file ? null : sessionId,
        file: file ?? undefined,
      });
      if (!res.ok) {
        setError(res.error);
        setData(null);
        return;
      }
      setData(res);
      const nextDraft: Record<string, boolean> = {};
      for (const f of res.fastTravelFlags) nextDraft[f.id] = f.unlocked;
      setFtDraft(nextDraft);
      setFogAction('keep');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed inspecting LocalData.sav.');
    } finally {
      setBusy(false);
    }
  };

  const pendingFtChanges = data
    ? data.fastTravelFlags.filter((f) => ftDraft[f.id] !== undefined && ftDraft[f.id] !== f.unlocked)
    : [];

  const handleApply = async () => {
    if (!data || readOnlyMode) return;
    setSaving(true);
    setError(null);
    setMessage(null);
    try {
      const updates: Record<string, boolean> = {};
      for (const f of pendingFtChanges) {
        updates[f.id] = Boolean(ftDraft[f.id]);
      }
      const resp = await updateLocalData({
        sessionId: uploadedFile ? null : sessionId,
        file: uploadedFile ?? undefined,
        fogAction,
        fastTravelUpdates: updates,
      });
      if (!resp.ok) {
        const err = (await resp.json().catch(() => ({}))) as { error?: string };
        setError(err.error || 'Failed updating LocalData.sav.');
        return;
      }
      const ct = resp.headers.get('content-type') || '';
      if (ct.includes('application/json')) {
        const json = (await resp.json()) as {
          ok?: boolean;
          backupPath?: string;
          updatedFastTravel?: number;
          updatedFogBytes?: number;
        };
        const msg = `Updated LocalData.sav with backup & round-trip verification (${json.updatedFastTravel ?? 0} fast-travel flags, ${json.updatedFogBytes ?? 0} fog bytes).`;
        setMessage(msg);
        onNotify(msg);
        await runInspect();
      } else {
        const blob = await resp.blob();
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = 'LocalData.sav';
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        const msg = 'Patched LocalData.sav downloaded with round-trip verification.';
        setMessage(msg);
        onNotify(msg);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed saving LocalData.sav.');
    } finally {
      setSaving(false);
    }
  };

  const filteredFlags = (data?.fastTravelFlags ?? []).filter((f) =>
    !ftSearch.trim() ? true : f.id.toLowerCase().includes(ftSearch.trim().toLowerCase()),
  );

  const setAllFlags = (unlocked: boolean) => {
    if (!data || readOnlyMode) return;
    const next: Record<string, boolean> = {};
    for (const f of data.fastTravelFlags) next[f.id] = unlocked;
    setFtDraft(next);
  };

  return (
    <div className="space-y-4 rounded-xl border border-slate-200 bg-white/95 p-6 dark:border-[#232938] dark:bg-[#11151e]/95">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-white">
            <Compass className="h-4 w-4 text-sky-500" />
            LocalData.sav Map &amp; Fog-of-War Editor
          </h2>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Inspect custom map markers, toggle fast-travel statue flags, and reveal or reset the fog-of-war mask while keeping all unmapped properties intact.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-300 px-3 text-xs font-semibold hover:bg-slate-100 dark:border-[#2d3548] dark:hover:bg-[#1b2232]"
          >
            <Upload className="h-3.5 w-3.5" />
            {uploadedFile ? uploadedFile.name : 'Upload LocalData.sav'}
          </button>
          <input
            ref={fileRef}
            type="file"
            accept=".sav"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0] ?? null;
              setUploadedFile(f);
              if (f) void runInspect(f);
            }}
          />
          <button
            type="button"
            disabled={busy || (!uploadedFile && !sessionId)}
            onClick={() => void runInspect()}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-sky-600 px-3 text-xs font-semibold text-white hover:bg-sky-500 disabled:opacity-40"
          >
            {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
            {uploadedFile ? 'Re-Inspect File' : 'Load From Active Save'}
          </button>
        </div>
      </div>

      {readOnlyMode && (
        <div className="flex items-center gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-200">
          <Lock className="h-3.5 w-3.5 shrink-0" />
          Read-Only / Dry-Run Mode active: inspection works normally, write/download patches are locked.
        </div>
      )}

      {error && (
        <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
          {error}
        </div>
      )}
      {message && (
        <div className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-700 dark:text-emerald-300">
          {message}
        </div>
      )}

      {!data ? (
        <div className="rounded-lg border border-dashed border-slate-300 px-4 py-10 text-center text-xs text-slate-500 dark:border-[#2d3548] dark:text-slate-400">
          Upload a standalone <code className="font-mono">LocalData.sav</code> or click <strong>Load From Active Save</strong> to inspect fog-of-war coverage, fast-travel statues, and map markers.
        </div>
      ) : (
        <div className="space-y-5">
          {/* Fog of War Controls */}
          <div className="grid gap-3 md:grid-cols-2">
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 dark:border-[#2a3347] dark:bg-[#0d111a]">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-slate-900 dark:text-white">Fog-of-War Mask</span>
                <span className="font-mono text-xs text-sky-600 dark:text-sky-400">
                  {data.fog.found ? `${data.fog.revealedPercent}% revealed` : 'Not detected'}
                </span>
              </div>
              <p className="mt-1 font-mono text-[11px] text-slate-500">
                {data.fog.found
                  ? `${data.fog.byteLength.toLocaleString()} mask bytes`
                  : 'No mask/fog byte array found in this LocalData.sav'}
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                {(['keep', 'reveal', 'reset'] as const).map((action) => (
                  <button
                    key={action}
                    type="button"
                    disabled={readOnlyMode || (!data.fog.found && action !== 'keep')}
                    onClick={() => setFogAction(action)}
                    className={`inline-flex h-8 items-center gap-1.5 rounded-md border px-2.5 text-xs font-semibold transition-colors disabled:opacity-40 ${
                      fogAction === action
                        ? action === 'reveal'
                          ? 'border-emerald-500 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                          : action === 'reset'
                            ? 'border-amber-500 bg-amber-500/15 text-amber-700 dark:text-amber-300'
                            : 'border-blue-500 bg-blue-500/15 text-blue-700 dark:text-blue-300'
                        : 'border-slate-300 text-slate-600 hover:bg-slate-100 dark:border-[#2f384f] dark:text-slate-300'
                    }`}
                  >
                    {action === 'reveal' ? (
                      <Eye className="h-3.5 w-3.5" />
                    ) : action === 'reset' ? (
                      <EyeOff className="h-3.5 w-3.5" />
                    ) : null}
                    {action === 'keep'
                      ? 'Keep Current'
                      : action === 'reveal'
                        ? 'Clear Fog (Reveal All)'
                        : 'Reset Fog Mask'}
                  </button>
                ))}
              </div>
            </div>

            <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 dark:border-[#2a3347] dark:bg-[#0d111a]">
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-1.5 text-xs font-bold text-slate-900 dark:text-white">
                  <MapPin className="h-3.5 w-3.5 text-amber-500" />
                  Custom Map Markers ({data.markers.length})
                </span>
                <span className="font-mono text-[10px] text-slate-500">
                  {data.topLevelKeys.length} preserved root keys
                </span>
              </div>
              {data.markers.length === 0 ? (
                <p className="mt-2 text-[11px] text-slate-500">No custom markers placed in this map file.</p>
              ) : (
                <div className="mt-2 max-h-24 space-y-1 overflow-y-auto font-mono text-[10px] text-slate-600 dark:text-slate-300">
                  {data.markers.map((m) => (
                    <div key={m.index} className="truncate rounded border border-slate-200 bg-white px-2 py-1 dark:border-[#232938] dark:bg-[#11151e]">
                      #{m.index + 1} · {m.iconType} · {m.location || '—'}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Fast-Travel Statue Flags */}
          <div className="space-y-2 rounded-lg border border-slate-200 p-4 dark:border-[#2a3347]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-bold text-slate-900 dark:text-white">
                Fast-Travel Statue Flags ({data.fastTravelFlags.length})
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative">
                  <Search className="pointer-events-none absolute left-2 top-2 h-3 w-3 text-slate-400" />
                  <input
                    type="text"
                    value={ftSearch}
                    onChange={(e) => setFtSearch(e.target.value)}
                    placeholder="Filter statue ID…"
                    className="h-7 rounded border border-slate-300 bg-slate-50 pl-7 pr-2 text-xs dark:border-[#2d3548] dark:bg-[#0d111a]"
                  />
                </div>
                <button
                  type="button"
                  disabled={readOnlyMode || data.fastTravelFlags.length === 0}
                  onClick={() => setAllFlags(true)}
                  className="h-7 rounded border border-emerald-500/40 bg-emerald-500/10 px-2 text-[11px] font-semibold text-emerald-700 disabled:opacity-40 dark:text-emerald-300"
                >
                  Unlock All
                </button>
                <button
                  type="button"
                  disabled={readOnlyMode || data.fastTravelFlags.length === 0}
                  onClick={() => setAllFlags(false)}
                  className="h-7 rounded border border-slate-300 px-2 text-[11px] font-semibold text-slate-600 disabled:opacity-40 dark:border-[#2f384f] dark:text-slate-300"
                >
                  Clear All
                </button>
              </div>
            </div>

            {data.fastTravelFlags.length === 0 ? (
              <p className="py-4 text-center text-xs text-slate-500">
                No fast-travel flag table found in this <code className="font-mono">LocalData.sav</code>.
              </p>
            ) : (
              <div className="grid max-h-60 gap-1.5 overflow-y-auto sm:grid-cols-2 lg:grid-cols-3">
                {filteredFlags.map((f) => {
                  const checked = Boolean(ftDraft[f.id]);
                  const dirty = checked !== f.unlocked;
                  return (
                    <label
                      key={f.id}
                      className={`flex cursor-pointer items-center gap-2 rounded border px-2.5 py-1.5 font-mono text-[11px] ${
                        dirty
                          ? 'border-blue-500/50 bg-blue-500/10'
                          : 'border-slate-200 bg-slate-50 dark:border-[#232938] dark:bg-[#0d111a]'
                      }`}
                    >
                      <input
                        type="checkbox"
                        disabled={readOnlyMode}
                        checked={checked}
                        onChange={(e) => setFtDraft((prev) => ({ ...prev, [f.id]: e.target.checked }))}
                        className="accent-sky-500"
                      />
                      <span className="truncate">{f.id}</span>
                    </label>
                  );
                })}
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 pt-3 dark:border-[#232938]">
            <div className="font-mono text-[11px] text-slate-500">
              Pending: {pendingFtChanges.length} fast-travel change{pendingFtChanges.length === 1 ? '' : 's'} · Fog: {fogAction}
            </div>
            <button
              type="button"
              disabled={saving || readOnlyMode || (pendingFtChanges.length === 0 && fogAction === 'keep')}
              onClick={() => void handleApply()}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-emerald-600 px-4 text-xs font-semibold text-white hover:bg-emerald-500 disabled:cursor-not-allowed disabled:opacity-40"
            >
              {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />}
              {uploadedFile ? 'Patch & Download LocalData.sav' : 'Apply With Backup & Verify'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
