import { useRef, useState } from 'react';
import {
  ArrowLeftRight,
  Box,
  Check,
  Code2,
  Compass,
  Copy,
  Download,
  FolderOpen,
  Gamepad2,
  GitCompare,
  Hash,
  Layers,
  Repeat,
  Upload,
  UserCheck,
  Wrench,
} from 'lucide-react';
import {
  convertSaveFormat,
  swapPlayerUids,
  transferPlayerBetweenSaves,
  uploadSaveFiles,
} from '../api/saveApi';
import type { PlayerProfile, WorldSaveState } from '../types/palstudio';
import { convertSteamIdInput, type SteamIdConversionResult } from '../utils/steamId';
import { BlueprintModal } from './BlueprintModal';
import { TechDiffPanel } from './TechDiffPanel';
import { LocalDataEditor } from './utilities/LocalDataEditor';
import { RawJsonInspector } from './utilities/RawJsonInspector';
import { SlotInjectorPanel } from './utilities/SlotInjectorPanel';

type ToolsTab =
  | 'convert'
  | 'gamepass'
  | 'transfer'
  | 'uid-swap'
  | 'steam-id'
  | 'blueprints'
  | 'tech-diff'
  | 'localdata'
  | 'slots'
  | 'raw-json';

interface ToolsViewProps {
  world: WorldSaveState | null;
  activePlayer?: PlayerProfile;
  readOnlyMode?: boolean;
  onWorldReplaced: (nextWorld: WorldSaveState) => void;
  onNotify: (msg: string) => void;
}

function triggerBlobDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function ToolsView({
  world,
  activePlayer,
  readOnlyMode = false,
  onWorldReplaced,
  onNotify,
}: ToolsViewProps) {
  const [activeTab, setActiveTab] = useState<ToolsTab>('steam-id');

  // Steam ID Converter state
  const [steamInput, setSteamInput] = useState('');
  const [steamResult, setSteamResult] = useState<SteamIdConversionResult | null>(null);
  const [steamError, setSteamError] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // UID Swap state
  const [swapPlayerA, setSwapPlayerA] = useState('');
  const [swapPlayerB, setSwapPlayerB] = useState('');
  const [showSwapConfirm, setShowSwapConfirm] = useState(false);
  const [swapBusy, setSwapBusy] = useState(false);
  const [swapMsg, setSwapMsg] = useState<{ ok: boolean; text: string } | null>(null);

  // Player Transfer state
  const [sourceFiles, setSourceFiles] = useState<File[]>([]);
  const [sourcePlayers, setSourcePlayers] = useState<PlayerProfile[]>([]);
  const [sourceWorldName, setSourceWorldName] = useState('');
  const [targetFiles, setTargetFiles] = useState<File[]>([]);
  const [targetUploadPlayers, setTargetUploadPlayers] = useState<PlayerProfile[]>([]);
  const [targetUploadWorldName, setTargetUploadWorldName] = useState('');
  const [selectedSourceUid, setSelectedSourceUid] = useState('');
  const [selectedTargetUid, setSelectedTargetUid] = useState('');
  const [transferOpts, setTransferOpts] = useState({
    character: true,
    inventory: true,
    pals: true,
    tech: true,
    appearance: true,
  });
  const [transferBusy, setTransferBusy] = useState(false);
  const [transferMsg, setTransferMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const srcInputRef = useRef<HTMLInputElement>(null);
  const tgtInputRef = useRef<HTMLInputElement>(null);

  // Format Converter state
  const [convertFiles, setConvertFiles] = useState<File[]>([]);
  const [convertBusy, setConvertBusy] = useState(false);
  const [convertMsg, setConvertMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const convertInputRef = useRef<HTMLInputElement>(null);

  // GamePass Browser state
  const [gpDetected, setGpDetected] = useState<{ path: string; size: number }[]>([]);
  const [gpFiles, setGpFiles] = useState<File[]>([]);
  const gpInputRef = useRef<HTMLInputElement>(null);

  const handleCopy = async (text: string, key: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 1800);
    } catch {
      onNotify('Could not copy to clipboard.');
    }
  };

  const runSteamConvert = () => {
    const res = convertSteamIdInput(steamInput);
    if (!res.ok) {
      setSteamResult(null);
      setSteamError(res.error);
      return;
    }
    setSteamError(null);
    setSteamResult(res.result);
  };

  const runUidSwap = async () => {
    if (!world?.sessionId || !swapPlayerA || !swapPlayerB || swapPlayerA === swapPlayerB) return;
    setSwapBusy(true);
    setSwapMsg(null);
    setShowSwapConfirm(false);
    const res = await swapPlayerUids({
      sessionId: world.sessionId,
      uidA: swapPlayerA,
      uidB: swapPlayerB,
    });
    setSwapBusy(false);
    if (!res.ok) {
      setSwapMsg({ ok: false, text: res.error });
      return;
    }
    if (res.world) {
      onWorldReplaced({ ...res.world, sessionId: world.sessionId });
    }
    const c = res.swappedCounts;
    const summary = `UIDs swapped! Updated ${c.refs ?? 0} references, ${c.pals ?? 0} pal ownerships, ${c.files ?? 0} player files.`;
    setSwapMsg({ ok: true, text: summary });
    onNotify(summary);
  };

  const handleLoadTransferFiles = async (files: FileList | null, role: 'source' | 'target') => {
    if (!files || files.length === 0) return;
    const list = Array.from(files);
    setTransferBusy(true);
    setTransferMsg(null);
    const res = await uploadSaveFiles(list, 'steam');
    setTransferBusy(false);
    if (!res.ok) {
      setTransferMsg({ ok: false, text: `Could not inspect ${role} save: ${res.error}` });
      return;
    }
    if (role === 'source') {
      setSourceFiles(list);
      setSourcePlayers(res.world.players);
      setSourceWorldName(res.world.worldName || 'Source Save');
      setSelectedSourceUid(res.world.players[0]?.playerUid || '');
    } else {
      setTargetFiles(list);
      setTargetUploadPlayers(res.world.players);
      setTargetUploadWorldName(res.world.worldName || 'Target Save');
      setSelectedTargetUid(res.world.players[0]?.playerUid || '');
    }
  };

  const runPlayerTransfer = async () => {
    if (sourceFiles.length === 0 || !selectedSourceUid) return;
    setTransferBusy(true);
    setTransferMsg(null);
    try {
      const resp = await transferPlayerBetweenSaves({
        sourceFiles,
        targetFiles: targetFiles.length > 0 ? targetFiles : undefined,
        sessionId: targetFiles.length === 0 ? world?.sessionId : null,
        sourcePlayerUid: selectedSourceUid,
        targetPlayerUid: selectedTargetUid || selectedSourceUid,
        transferCharacter: transferOpts.character,
        transferInventory: transferOpts.inventory,
        transferPals: transferOpts.pals,
        transferTech: transferOpts.tech,
        transferAppearance: transferOpts.appearance,
      });
      if (!resp.ok) {
        const err = (await resp.json().catch(() => ({}))) as { error?: string };
        setTransferMsg({ ok: false, text: err.error || 'Player transfer failed.' });
        return;
      }
      const blob = await resp.blob();
      triggerBlobDownload(blob, 'palforge-transferred-save.zip');
      setTransferMsg({ ok: true, text: 'Player transferred! Patched save downloaded as palforge-transferred-save.zip.' });
      onNotify('Player transfer complete.');
    } catch (err) {
      setTransferMsg({ ok: false, text: err instanceof Error ? err.message : 'Player transfer failed.' });
    } finally {
      setTransferBusy(false);
    }
  };

  const runFormatConvert = async (targetFormat: 'steam' | 'gamepass', overrideFiles?: File[]) => {
    const filesToUse = overrideFiles ?? convertFiles;
    if (filesToUse.length === 0 && !world?.sessionId) {
      setConvertMsg({ ok: false, text: 'Upload save files or open a save in the editor first.' });
      return;
    }
    setConvertBusy(true);
    setConvertMsg(null);
    try {
      const resp = await convertSaveFormat({
        targetFormat,
        sessionId: filesToUse.length === 0 ? world?.sessionId : null,
        files: filesToUse.length > 0 ? filesToUse : undefined,
      });
      if (!resp.ok) {
        const err = (await resp.json().catch(() => ({}))) as { error?: string };
        setConvertMsg({ ok: false, text: err.error || 'Save conversion failed.' });
        return;
      }
      const blob = await resp.blob();
      triggerBlobDownload(blob, `palforge-${targetFormat}-save.zip`);
      setConvertMsg({
        ok: true,
        text: `Converted to ${targetFormat === 'steam' ? 'Steam (.sav)' : 'GamePass / Xbox'} layout and downloaded ZIP.`,
      });
      onNotify(`Save converted to ${targetFormat}.`);
    } catch (err) {
      setConvertMsg({ ok: false, text: err instanceof Error ? err.message : 'Conversion failed.' });
    } finally {
      setConvertBusy(false);
    }
  };

  const targetPlayers = targetFiles.length > 0 ? targetUploadPlayers : world?.players ?? [];

  const TABS: { id: ToolsTab; label: string; icon: typeof Wrench }[] = [
    { id: 'steam-id', label: 'Steam ID', icon: Hash },
    { id: 'blueprints', label: 'Base Blueprints', icon: Layers },
    { id: 'tech-diff', label: 'Tech & FT Diff', icon: GitCompare },
    { id: 'localdata', label: 'LocalData Map', icon: Compass },
    { id: 'slots', label: 'Slot Injector', icon: Box },
    { id: 'raw-json', label: 'Raw JSON', icon: Code2 },
    { id: 'convert', label: 'Format Converter', icon: ArrowLeftRight },
    { id: 'gamepass', label: 'GamePass Browser', icon: Gamepad2 },
    { id: 'transfer', label: 'Player Transfer', icon: UserCheck },
    { id: 'uid-swap', label: 'UID Swap', icon: Repeat },
  ];

  return (
    <div className="mx-auto max-w-5xl space-y-5 px-4 py-6 sm:px-6">
      <div>
        <h1 className="font-display flex items-center gap-2 text-2xl font-bold text-blue-600 dark:text-blue-400">
          <Wrench className="h-5 w-5" />
          Save Tools
        </h1>
        <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
          Steam64 → Palworld UID lookup, Base Blueprint copy/paste, Tech &amp; Fast-Travel unlock diffs, format conversion, GamePass inspection, player transfer, and UID swap.
        </p>
      </div>

      {/* Tab Bar */}
      <div className="flex flex-wrap gap-1.5 rounded-xl border border-slate-200 bg-white/90 p-1.5 dark:border-[#232938] dark:bg-[#11151e]/95">
        {TABS.map((t) => {
          const Icon = t.icon;
          const active = activeTab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setActiveTab(t.id)}
              className={`inline-flex flex-1 min-w-fit items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold transition-colors ${
                active
                  ? 'bg-blue-600 text-white shadow'
                  : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-[#1b2232]'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              <span>{t.label}</span>
            </button>
          );
        })}
      </div>

      {/* 1. Steam ID Converter */}
      {activeTab === 'steam-id' && (
        <div className="rounded-xl border border-slate-200 bg-white/95 p-6 dark:border-[#232938] dark:bg-[#11151e]/95">
          <h2 className="text-sm font-bold">Steam ID → Palworld Player UID Converter</h2>
          <p className="mt-1 text-xs text-slate-500">
            Uses exact CityHash64 (UTF-16-LE) and Palworld&apos;s NoSteam UID obfuscation cascade — runs instantaneously offline.
          </p>
          <div className="mt-4 flex flex-wrap gap-2">
            <input
              type="text"
              value={steamInput}
              onChange={(e) => setSteamInput(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && runSteamConvert()}
              placeholder="76561198000000000, steamcommunity.com/profiles/..., or Palworld UID"
              className="h-10 min-w-[260px] flex-1 rounded-lg border border-slate-300 bg-white px-3 font-mono text-xs text-slate-900 focus:border-blue-500 focus:outline-none dark:border-[#2d3548] dark:bg-[#0d111a] dark:text-white"
            />
            <button
              type="button"
              onClick={runSteamConvert}
              disabled={!steamInput.trim()}
              className="inline-flex h-10 items-center gap-1.5 rounded-lg bg-blue-600 px-4 text-xs font-semibold text-white hover:bg-blue-500 disabled:opacity-40"
            >
              <Hash className="h-3.5 w-3.5" />
              Convert
            </button>
          </div>
          {steamError && (
            <div className="mt-3 rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-600 dark:text-rose-300">
              {steamError}
            </div>
          )}
          {steamResult && (
            <div className="mt-5 space-y-3 border-t border-slate-200 pt-4 dark:border-[#232938]">
              {steamResult.fromUid && (
                <div className="text-[11px] italic text-slate-500">
                  Detected Palworld UID input — calculated matching NoSteam UID.
                </div>
              )}
              {[
                { key: 'palworld', label: 'Palworld Player UID (dashed)', value: steamResult.palworldUid },
                { key: 'hex', label: 'Save Filename / Hex (Players/*.sav)', value: `${steamResult.palworldUidNoDashes}.sav` },
                { key: 'nosteam', label: 'NoSteam / Dedicated Fallback UID', value: steamResult.nosteamUid },
              ].map((row) => (
                <div key={row.key} className="space-y-1">
                  <div className="font-mono text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                    {row.label}
                  </div>
                  <div className="flex items-center gap-2">
                    <code className="flex-1 rounded-md border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-xs text-blue-600 dark:border-[#2a3347] dark:bg-[#0b0f17] dark:text-blue-300">
                      {row.value}
                    </code>
                    <button
                      type="button"
                      onClick={() => void handleCopy(row.value, row.key)}
                      className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-slate-300 text-slate-500 hover:bg-slate-100 dark:border-[#2d3548] dark:text-slate-300 dark:hover:bg-[#1a2232]"
                    >
                      {copiedKey === row.key ? (
                        <Check className="h-3.5 w-3.5 text-emerald-500" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" />
                      )}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* 2. Format Converter */}
      {activeTab === 'convert' && (
        <div className="rounded-xl border border-slate-200 bg-white/95 p-6 dark:border-[#232938] dark:bg-[#11151e]/95 space-y-4">
          <h2 className="text-sm font-bold">Steam ↔ Xbox GamePass Format Converter</h2>
          <p className="text-xs text-slate-500">
            Convert your currently loaded save or upload a save folder/files to repackage between Steam (<code className="font-mono">.sav</code> hierarchy) and Xbox GamePass container format.
          </p>
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => convertInputRef.current?.click()}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-300 px-3.5 text-xs font-semibold hover:bg-slate-100 dark:border-[#2d3548] dark:hover:bg-[#1a2232]"
            >
              <Upload className="h-3.5 w-3.5" />
              {convertFiles.length > 0 ? `${convertFiles.length} files selected` : 'Upload Save Files (optional)'}
            </button>
            <input
              ref={convertInputRef}
              type="file"
              multiple
              className="hidden"
              onChange={(e) => setConvertFiles(Array.from(e.target.files || []))}
            />
            {world && convertFiles.length === 0 && (
              <span className="font-mono text-[11px] text-emerald-600 dark:text-emerald-400">
                Using loaded save: {world.worldName} ({world.platform})
              </span>
            )}
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <button
              type="button"
              disabled={convertBusy}
              onClick={() => void runFormatConvert('gamepass')}
              className="flex flex-col items-start gap-1 rounded-xl border border-slate-200 bg-slate-50 p-4 text-left transition-colors hover:border-blue-500/60 hover:bg-blue-500/5 disabled:opacity-40 dark:border-[#2a3347] dark:bg-[#0d111a]"
            >
              <div className="flex items-center gap-2 text-sm font-bold">
                <Download className="h-4 w-4 text-emerald-500" />
                Steam → GamePass / Xbox
              </div>
              <div className="text-[11px] text-slate-500">
                Repackages save files into container folders + palforge_gamepass_manifest.json.
              </div>
            </button>
            <button
              type="button"
              disabled={convertBusy}
              onClick={() => void runFormatConvert('steam')}
              className="flex flex-col items-start gap-1 rounded-xl border border-slate-200 bg-slate-50 p-4 text-left transition-colors hover:border-blue-500/60 hover:bg-blue-500/5 disabled:opacity-40 dark:border-[#2a3347] dark:bg-[#0d111a]"
            >
              <div className="flex items-center gap-2 text-sm font-bold">
                <Download className="h-4 w-4 text-blue-500" />
                GamePass / Xbox → Steam
              </div>
              <div className="text-[11px] text-slate-500">
                Extracts and normalizes Level.sav, LevelMeta.sav, LocalData.sav, and Players/*.sav.
              </div>
            </button>
          </div>
          {convertMsg && (
            <div
              className={`rounded-lg border px-3 py-2 text-xs ${
                convertMsg.ok
                  ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                  : 'border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300'
              }`}
            >
              {convertMsg.text}
            </div>
          )}
        </div>
      )}

      {/* 3. GamePass Browser */}
      {activeTab === 'gamepass' && (
        <div className="rounded-xl border border-slate-200 bg-white/95 p-6 dark:border-[#232938] dark:bg-[#11151e]/95 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold">Xbox GamePass Save Folder Browser</h2>
              <p className="mt-0.5 text-xs text-slate-500">
                Select your local <code className="font-mono">wgs</code> folder (under <code className="font-mono">Packages\PocketpairInc.Palworld_*</code>) to inspect files and convert directly to Steam.
              </p>
            </div>
            <button
              type="button"
              onClick={() => gpInputRef.current?.click()}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 text-xs font-semibold text-white hover:bg-emerald-500"
            >
              <FolderOpen className="h-3.5 w-3.5" />
              Browse wgs Folder
            </button>
            <input
              ref={gpInputRef}
              type="file"
              multiple
              webkitdirectory=""
              className="hidden"
              onChange={(e) => {
                const list = Array.from(e.target.files || []);
                setGpFiles(list);
                setGpDetected(
                  list.map((f) => ({
                    path: (f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name,
                    size: f.size,
                  })),
                );
              }}
            />
          </div>

          {gpDetected.length === 0 ? (
            <div className="rounded-lg border border-dashed border-slate-300 px-4 py-10 text-center text-xs text-slate-500 dark:border-[#2d3548]">
              No GamePass save folder selected yet. Click <strong>Browse wgs Folder</strong> to inspect files locally.
            </div>
          ) : (
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <div className="font-mono text-xs text-slate-400">
                  Detected {gpDetected.length} files
                </div>
                <button
                  type="button"
                  disabled={convertBusy}
                  onClick={() => void runFormatConvert('steam', gpFiles)}
                  className="inline-flex h-8 items-center gap-1.5 rounded-md bg-blue-600 px-3 text-xs font-semibold text-white hover:bg-blue-500 disabled:opacity-40"
                >
                  <Download className="h-3.5 w-3.5" />
                  Export as Steam ZIP
                </button>
              </div>
              <div className="max-h-60 overflow-y-auto rounded-lg border border-slate-200 dark:border-[#232938]">
                <table className="w-full text-left font-mono text-[11px]">
                  <thead className="bg-slate-50 text-slate-500 dark:bg-[#0d111a]">
                    <tr>
                      <th className="px-3 py-2">Relative Path</th>
                      <th className="px-3 py-2 text-right">Size</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-[#1e2433]">
                    {gpDetected.slice(0, 80).map((f) => (
                      <tr key={f.path}>
                        <td className="truncate px-3 py-1.5">{f.path}</td>
                        <td className="px-3 py-1.5 text-right text-slate-400">
                          {(f.size / 1024).toFixed(1)} KB
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* 4. Player Transfer */}
      {activeTab === 'transfer' && (
        <div className="rounded-xl border border-slate-200 bg-white/95 p-6 dark:border-[#232938] dark:bg-[#11151e]/95 space-y-5">
          <div>
            <h2 className="text-sm font-bold">Transfer Player Between Saves</h2>
            <p className="mt-1 text-xs text-slate-500">
              Upload a source save, pick the player and data to transfer, and export the patched target save as a downloadable ZIP.
            </p>
          </div>

          <div className="grid gap-4 md:grid-cols-2">
            {/* Source save */}
            <div className="space-y-3 rounded-lg border border-slate-200 bg-slate-50 p-4 dark:border-[#2a3347] dark:bg-[#0d111a]">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold">1. Source Save</span>
                <button
                  type="button"
                  onClick={() => srcInputRef.current?.click()}
                  className="inline-flex h-7 items-center gap-1 rounded bg-blue-600 px-2.5 text-[11px] font-semibold text-white hover:bg-blue-500"
                >
                  <Upload className="h-3 w-3" />
                  Select Files
                </button>
                <input
                  ref={srcInputRef}
                  type="file"
                  multiple
                  className="hidden"
                  onChange={(e) => void handleLoadTransferFiles(e.target.files, 'source')}
                />
              </div>
              {sourcePlayers.length > 0 ? (
                <>
                  <div className="font-mono text-[11px] text-emerald-500">
                    Loaded: {sourceWorldName} ({sourcePlayers.length} players)
                  </div>
                  <select
                    value={selectedSourceUid}
                    onChange={(e) => setSelectedSourceUid(e.target.value)}
                    className="h-9 w-full rounded-md border border-slate-300 bg-white px-2.5 text-xs dark:border-[#2d3548] dark:bg-[#131722]"
                  >
                    {sourcePlayers.map((p) => (
                      <option key={p.playerUid} value={p.playerUid}>
                        {p.name} (Lv. {p.level}) — {p.playerUid.slice(0, 8)}
                      </option>
                    ))}
                  </select>
                </>
              ) : (
                <div className="text-[11px] text-slate-500">Upload Level.sav + Players/*.sav from the source world.</div>
              )}
            </div>

            {/* Target save */}
            <div className="space-y-3 rounded-lg border border-slate-200 bg-slate-50 p-4 dark:border-[#2a3347] dark:bg-[#0d111a]">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold">2. Target Save</span>
                <button
                  type="button"
                  onClick={() => tgtInputRef.current?.click()}
                  className="inline-flex h-7 items-center gap-1 rounded border border-slate-300 px-2.5 text-[11px] font-semibold hover:bg-slate-200 dark:border-[#2d3548] dark:hover:bg-[#1b2232]"
                >
                  <Upload className="h-3 w-3" />
                  {targetFiles.length > 0 ? 'Change Files' : 'Upload Target'}
                </button>
                <input
                  ref={tgtInputRef}
                  type="file"
                  multiple
                  className="hidden"
                  onChange={(e) => void handleLoadTransferFiles(e.target.files, 'target')}
                />
              </div>
              {targetPlayers.length > 0 ? (
                <>
                  <div className="font-mono text-[11px] text-blue-500">
                    {targetFiles.length > 0
                      ? `Uploaded: ${targetUploadWorldName}`
                      : `Using active save: ${world?.worldName}`}
                  </div>
                  <select
                    value={selectedTargetUid}
                    onChange={(e) => setSelectedTargetUid(e.target.value)}
                    className="h-9 w-full rounded-md border border-slate-300 bg-white px-2.5 text-xs dark:border-[#2d3548] dark:bg-[#131722]"
                  >
                    <option value="">Keep original source UID</option>
                    {targetPlayers.map((p) => (
                      <option key={p.playerUid} value={p.playerUid}>
                        Overwrite: {p.name} (Lv. {p.level}) — {p.playerUid.slice(0, 8)}
                      </option>
                    ))}
                  </select>
                </>
              ) : (
                <div className="text-[11px] text-slate-500">Load a save in the editor or upload a target save folder.</div>
              )}
            </div>
          </div>

          <div className="flex flex-wrap gap-3">
            {(
              [
                ['character', 'Character & Stats'],
                ['inventory', 'Inventory & Equipment'],
                ['pals', 'Owned Pals'],
                ['tech', 'Technologies'],
                ['appearance', 'Appearance'],
              ] as const
            ).map(([k, label]) => (
              <label key={k} className="inline-flex items-center gap-2 text-xs font-medium">
                <input
                  type="checkbox"
                  checked={transferOpts[k]}
                  onChange={(e) => setTransferOpts((prev) => ({ ...prev, [k]: e.target.checked }))}
                  className="accent-blue-500"
                />
                {label}
              </label>
            ))}
          </div>

          <button
            type="button"
            disabled={transferBusy || sourceFiles.length === 0 || !selectedSourceUid || (!world?.sessionId && targetFiles.length === 0)}
            onClick={() => void runPlayerTransfer()}
            className="inline-flex h-9 items-center gap-2 rounded-lg bg-blue-600 px-4 text-xs font-semibold text-white hover:bg-blue-500 disabled:opacity-40"
          >
            <Download className="h-3.5 w-3.5" />
            {transferBusy ? 'Transferring…' : 'Transfer & Download Patched ZIP'}
          </button>

          {transferMsg && (
            <div
              className={`rounded-lg border px-3 py-2 text-xs ${
                transferMsg.ok
                  ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                  : 'border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300'
              }`}
            >
              {transferMsg.text}
            </div>
          )}
        </div>
      )}

      {/* 5. Player UID Swap */}
      {activeTab === 'uid-swap' && (
        <div className="rounded-xl border border-slate-200 bg-white/95 p-6 dark:border-[#232938] dark:bg-[#11151e]/95 space-y-4">
          <h2 className="text-sm font-bold">Swap Two Players&apos; UIDs</h2>
          <p className="text-xs text-slate-500">
            Exchanges two players&apos; UIDs across <code className="font-mono">Level.sav</code>, pal ownership, guild references, and <code className="font-mono">Players/*.sav</code> filenames.
          </p>
          {!world || world.players.length < 2 ? (
            <div className="rounded-lg border border-dashed border-slate-300 px-4 py-8 text-center text-xs text-slate-500 dark:border-[#2d3548]">
              Open a multiplayer save with at least <strong>2 players</strong> to swap UIDs.
            </div>
          ) : (
            <div className="space-y-4">
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="space-y-1 text-xs">
                  <span className="font-semibold">Player A</span>
                  <select
                    value={swapPlayerA}
                    onChange={(e) => setSwapPlayerA(e.target.value)}
                    className="h-9 w-full rounded-md border border-slate-300 bg-white px-2.5 text-xs dark:border-[#2d3548] dark:bg-[#0d111a]"
                  >
                    <option value="">Select Player A…</option>
                    {world.players.map((p) => (
                      <option key={p.playerUid} value={p.playerUid} disabled={p.playerUid === swapPlayerB}>
                        {p.name} (Lv. {p.level}) — {p.playerUid.slice(0, 8)}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="space-y-1 text-xs">
                  <span className="font-semibold">Player B</span>
                  <select
                    value={swapPlayerB}
                    onChange={(e) => setSwapPlayerB(e.target.value)}
                    className="h-9 w-full rounded-md border border-slate-300 bg-white px-2.5 text-xs dark:border-[#2d3548] dark:bg-[#0d111a]"
                  >
                    <option value="">Select Player B…</option>
                    {world.players.map((p) => (
                      <option key={p.playerUid} value={p.playerUid} disabled={p.playerUid === swapPlayerA}>
                        {p.name} (Lv. {p.level}) — {p.playerUid.slice(0, 8)}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              {showSwapConfirm ? (
                <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 space-y-2.5">
                  <p className="text-xs text-amber-800 dark:text-amber-200">
                    This will immediately swap all ownership, UID references, and <code className="font-mono">.sav</code> filenames for both players inside the active save session. Back up your world first!
                  </p>
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setShowSwapConfirm(false)}
                      className="h-8 rounded-md border border-slate-300 px-3 text-xs font-semibold dark:border-[#2d3548]"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={() => void runUidSwap()}
                      className="h-8 rounded-md bg-amber-600 px-3 text-xs font-semibold text-white hover:bg-amber-500"
                    >
                      Confirm Swap
                    </button>
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  disabled={swapBusy || !swapPlayerA || !swapPlayerB || swapPlayerA === swapPlayerB || !world.sessionId}
                  onClick={() => setShowSwapConfirm(true)}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-blue-600 px-4 text-xs font-semibold text-white hover:bg-blue-500 disabled:opacity-40"
                >
                  <Repeat className="h-3.5 w-3.5" />
                  {swapBusy ? 'Swapping UIDs…' : 'Swap Player UIDs'}
                </button>
              )}

              {swapMsg && (
                <div
                  className={`rounded-lg border px-3 py-2 text-xs ${
                    swapMsg.ok
                      ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                      : 'border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300'
                  }`}
                >
                  {swapMsg.text}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {activeTab === 'blueprints' && (
        <BlueprintModal
          world={world}
          inline
          onWorldReplaced={onWorldReplaced}
          onNotify={onNotify}
        />
      )}

      {activeTab === 'tech-diff' && (
        <TechDiffPanel
          activeWorld={world}
          onMergeIntoActiveWorld={(nextWorld, summaryMsg) => {
            onWorldReplaced(nextWorld);
            onNotify(summaryMsg);
          }}
          onNotify={onNotify}
        />
      )}

      {activeTab === 'localdata' && (
        <LocalDataEditor
          sessionId={world?.sessionId}
          readOnlyMode={readOnlyMode}
          onNotify={onNotify}
        />
      )}

      {activeTab === 'slots' && (
        <SlotInjectorPanel
          world={world}
          activePlayer={activePlayer}
          readOnlyMode={readOnlyMode}
          onWorldReplaced={onWorldReplaced}
          onNotify={onNotify}
        />
      )}

      {activeTab === 'raw-json' && (
        <RawJsonInspector
          world={world}
          activePlayer={activePlayer}
          readOnlyMode={readOnlyMode}
          onWorldReplaced={onWorldReplaced}
          onNotify={onNotify}
        />
      )}
    </div>
  );
}
