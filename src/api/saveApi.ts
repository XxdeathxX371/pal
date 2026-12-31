import type {
  PalInstance,
  SaveDiagnosticDetails,
  SaveDiagnostics,
  SaveErrorCode,
  SaveHealthStatus,
  SavePlatform,
  WorldSaveState,
} from '../types/palstudio';
import type { SaveConflictReport } from '../types/pendingChange';

/**
 * Single API client module for PalForge.
 *
 * - Set VITE_API_BASE_URL=http://localhost:8000/api when running the local FastAPI backend.
 * - Defaults to relative "/api" so the integrated preview server on port 3000 works out of the box.
 */
const RAW_BASE = (import.meta.env.VITE_API_BASE_URL as string | undefined)?.trim() || '/api';
export const API_BASE_URL = RAW_BASE.replace(/\/+$/, '');

export interface SaveApiError {
  ok: false;
  code: SaveErrorCode;
  error: string;
  details?: SaveDiagnosticDetails;
}

export interface LoadSaveResponse {
  ok: true;
  sessionId: string | null;
  backupPath?: string;
  hasDps?: boolean;
  dpsFiles?: string[];
  hasGlobalStorage?: boolean;
  diagnostics?: SaveDiagnostics;
  world: WorldSaveState;
}

export interface SaveChangesResponse {
  ok: true;
  mode: 'folder' | 'upload' | 'gps_upload';
  backupPath?: string;
  backups?: string[];
  modifiedFiles?: string[];
  directWritten?: boolean;
  downloadUrl?: string;
}

function extractApiError(payload: unknown, fallback: string): SaveApiError {
  if (payload && typeof payload === 'object') {
    const obj = payload as Record<string, unknown>;
    const detail = obj.detail && typeof obj.detail === 'object' ? (obj.detail as Record<string, unknown>) : obj;
    return {
      ok: false,
      code: (typeof detail.code === 'string' ? detail.code : 'PARSE_ERROR') as SaveErrorCode,
      error:
        typeof detail.error === 'string'
          ? detail.error
          : typeof detail.detail === 'string'
            ? detail.detail
            : fallback,
      details: detail.details as SaveDiagnosticDetails | undefined,
    };
  }
  return { ok: false, code: 'PARSE_ERROR', error: fallback };
}

export function resolveDownloadUrl(downloadPath: string): string {
  if (/^https?:\/\//i.test(downloadPath)) return downloadPath;
  const origin = API_BASE_URL.replace(/\/api$/, '');
  return `${origin}${downloadPath.startsWith('/') ? '' : '/'}${downloadPath}`;
}

export async function getSaveHealth(): Promise<SaveHealthStatus> {
  try {
    const res = await fetch(`${API_BASE_URL}/save/health`);
    const data = (await res.json()) as SaveHealthStatus;
    return data;
  } catch {
    return {
      ok: false,
      saveToolsAvailable: false,
      oodleAvailable: false,
      supportedFormats: [],
      installHint: 'Start backend server (uvicorn main:app --reload or npm run dev)',
    };
  }
}

export async function loadSaveFolder(
  folderPath: string,
  platform: SavePlatform,
): Promise<LoadSaveResponse | SaveApiError> {
  const res = await fetch(`${API_BASE_URL}/load`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ folderPath, platform }),
  });
  const data = (await res.json()) as unknown;
  if (!res.ok || !(data as { ok?: boolean })?.ok || !(data as { world?: unknown })?.world) {
    return extractApiError(data, 'Failed to open save folder.');
  }
  return data as LoadSaveResponse;
}

export async function uploadSaveFiles(
  files: File[],
  platform: SavePlatform,
): Promise<LoadSaveResponse | SaveApiError> {
  const form = new FormData();
  form.append('platform', platform);
  for (const file of files) {
    const rel = (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name;
    // Skip backup snapshots so folder selection stays fast
    if (`/${rel.replace(/\\/g, '/').toLowerCase()}/`.includes('/backup/')) {
      continue;
    }
    form.append('files', file);
    form.append('relativePaths', rel);
  }
  const res = await fetch(`${API_BASE_URL}/load`, {
    method: 'POST',
    body: form,
  });
  const data = (await res.json()) as unknown;
  if (!res.ok || !(data as { ok?: boolean })?.ok || !(data as { world?: unknown })?.world) {
    return extractApiError(data, 'Could not parse uploaded .sav file.');
  }
  return data as LoadSaveResponse;
}

export async function attachPlayerFiles(
  sessionId: string,
  files: File[],
  platform: SavePlatform,
): Promise<LoadSaveResponse | SaveApiError> {
  const form = new FormData();
  form.append('sessionId', sessionId);
  form.append('platform', platform);
  for (const file of files) {
    const rel = (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name;
    if (`/${rel.replace(/\\/g, '/').toLowerCase()}/`.includes('/backup/')) continue;
    form.append('files', file);
  }
  const res = await fetch(`${API_BASE_URL}/save/attach-players`, {
    method: 'POST',
    body: form,
  });
  const data = (await res.json()) as unknown;
  if (!res.ok || !(data as { ok?: boolean })?.ok || !(data as { world?: unknown })?.world) {
    return extractApiError(data, 'Could not attach Players/*.sav files.');
  }
  return data as LoadSaveResponse;
}

export async function saveWorldChanges(
  sessionId: string,
  world: WorldSaveState,
  opts?: { directWrite?: boolean; autoBackup?: boolean; forceOverwrite?: boolean },
): Promise<SaveChangesResponse | SaveApiError> {
  const res = await fetch(`${API_BASE_URL}/save`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      sessionId,
      world,
      directWrite: opts?.directWrite,
      autoBackup: opts?.autoBackup,
      forceOverwrite: opts?.forceOverwrite,
    }),
  });
  const data = (await res.json()) as unknown;
  if (!res.ok || !(data as { ok?: boolean })?.ok) {
    return extractApiError(data, 'Failed writing .sav changes.');
  }
  return data as SaveChangesResponse;
}

export async function checkSaveConflict(sessionId: string): Promise<SaveConflictReport> {
  const res = await fetch(`${API_BASE_URL}/save/check-conflict`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ sessionId }),
  });
  if (!res.ok) {
    return { hasConflict: false, checkedAt: Date.now(), changedFiles: [] };
  }
  const data = (await res.json()) as Partial<SaveConflictReport>;
  return {
    hasConflict: Boolean(data.hasConflict),
    checkedAt: typeof data.checkedAt === 'number' ? data.checkedAt : Date.now(),
    changedFiles: Array.isArray(data.changedFiles) ? data.changedFiles : [],
  };
}

export async function importGlobalStorageSav(opts: {
  file?: File;
  filePath?: string;
}): Promise<{
  ok: true;
  pals: PalInstance[];
  source?: string;
  gpsSessionId?: string;
  diagnostics?: SaveDiagnostics;
} | SaveApiError> {
  const res = opts.file
    ? await (() => {
        const form = new FormData();
        form.append('file', opts.file);
        return fetch(`${API_BASE_URL}/save/gps/import`, { method: 'POST', body: form });
      })()
    : await fetch(`${API_BASE_URL}/save/gps/import`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ filePath: opts.filePath }),
      });
  const data = (await res.json()) as unknown;
  if (!res.ok || !(data as { ok?: boolean })?.ok) {
    return extractApiError(data, 'Failed importing GlobalPalStorage.sav.');
  }
  return data as {
    ok: true;
    pals: PalInstance[];
    source?: string;
    gpsSessionId?: string;
    diagnostics?: SaveDiagnostics;
  };
}

export async function exportGlobalStorageSav(body: {
  sessionId?: string | null;
  gpsSessionId?: string | null;
  targetPath?: string;
  pals: PalInstance[];
}): Promise<Response> {
  return fetch(`${API_BASE_URL}/save/gps/export`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

export async function swapPlayerUids(body: {
  sessionId: string;
  uidA: string;
  uidB: string;
}): Promise<{ ok: true; swappedCounts: Record<string, number>; world?: WorldSaveState } | SaveApiError> {
  const res = await fetch(`${API_BASE_URL}/tools/swap-uid`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = (await res.json()) as unknown;
  if (!res.ok || !(data as { ok?: boolean })?.ok) {
    return extractApiError(data, 'Failed swapping player UIDs.');
  }
  return data as { ok: true; swappedCounts: Record<string, number>; world?: WorldSaveState };
}

export async function addWorldPlayer(body: {
  sessionId: string;
  name: string;
  playerUid?: string;
  templateUid?: string;
  level?: number;
  guildId?: string;
}): Promise<{ ok: true; playerUid: string; name: string; world?: WorldSaveState } | SaveApiError> {
  const res = await fetch(`${API_BASE_URL}/players/add`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = (await res.json()) as unknown;
  if (!res.ok || !(data as { ok?: boolean })?.ok) {
    return extractApiError(data, 'Failed adding player.');
  }
  return data as { ok: true; playerUid: string; name: string; world?: WorldSaveState };
}

export async function deleteWorldPlayer(body: {
  sessionId: string;
  playerUid: string;
  palAction: 'delete' | 'transfer';
  transferToUid?: string;
}): Promise<
  | {
      ok: true;
      deletedUid: string;
      deletedPals: number;
      transferredPals: number;
      world?: WorldSaveState;
    }
  | SaveApiError
> {
  const res = await fetch(`${API_BASE_URL}/players/delete`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = (await res.json()) as unknown;
  if (!res.ok || !(data as { ok?: boolean })?.ok) {
    return extractApiError(data, 'Failed deleting player.');
  }
  return data as {
    ok: true;
    deletedUid: string;
    deletedPals: number;
    transferredPals: number;
    world?: WorldSaveState;
  };
}

export async function mergeWorldPlayers(body: {
  sessionId: string;
  sourceUid: string;
  targetUid: string;
  mergePals: boolean;
  mergeTech: boolean;
  mergeMissions: boolean;
  mergeExploration: boolean;
  mergeInventory: boolean;
  transferGuildLeadership: boolean;
  deleteSourceAfter: boolean;
}): Promise<{ ok: true; transferredPals?: number; world?: WorldSaveState } | SaveApiError> {
  const res = await fetch(`${API_BASE_URL}/players/merge`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = (await res.json()) as unknown;
  if (!res.ok || !(data as { ok?: boolean })?.ok) {
    return extractApiError(data, 'Failed merging players.');
  }
  return data as { ok: true; transferredPals?: number; world?: WorldSaveState };
}

export async function changeWorldPlayerUid(body: {
  sessionId: string;
  oldUid: string;
  newUid: string;
}): Promise<{ ok: true; oldUid: string; newUid: string; swappedCounts?: Record<string, number>; world?: WorldSaveState } | SaveApiError> {
  const res = await fetch(`${API_BASE_URL}/players/change-uid`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = (await res.json()) as unknown;
  if (!res.ok || !(data as { ok?: boolean })?.ok) {
    return extractApiError(data, 'Failed changing player UID.');
  }
  return data as {
    ok: true;
    oldUid: string;
    newUid: string;
    swappedCounts?: Record<string, number>;
    world?: WorldSaveState;
  };
}

export async function transferPlayerBetweenSaves(params: {
  sourceFiles: File[];
  targetFiles?: File[];
  sessionId?: string | null;
  sourcePlayerUid: string;
  targetPlayerUid?: string | null;
  transferCharacter: boolean;
  transferInventory: boolean;
  transferPals: boolean;
  transferTech: boolean;
  transferAppearance: boolean;
}): Promise<Response> {
  const form = new FormData();
  for (const f of params.sourceFiles) {
    const rel = (f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name;
    form.append('sourceFiles', f);
    form.append('sourcePaths', rel);
  }
  if (params.targetFiles) {
    for (const f of params.targetFiles) {
      const rel = (f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name;
      form.append('targetFiles', f);
      form.append('targetPaths', rel);
    }
  }
  if (params.sessionId) form.append('sessionId', params.sessionId);
  form.append('sourcePlayerUid', params.sourcePlayerUid);
  if (params.targetPlayerUid) form.append('targetPlayerUid', params.targetPlayerUid);
  form.append('transferCharacter', String(params.transferCharacter));
  form.append('transferInventory', String(params.transferInventory));
  form.append('transferPals', String(params.transferPals));
  form.append('transferTech', String(params.transferTech));
  form.append('transferAppearance', String(params.transferAppearance));

  return fetch(`${API_BASE_URL}/tools/transfer-player`, {
    method: 'POST',
    body: form,
  });
}

export async function convertSaveFormat(params: {
  targetFormat: 'steam' | 'gamepass';
  sessionId?: string | null;
  files?: File[];
}): Promise<Response> {
  const form = new FormData();
  form.append('targetFormat', params.targetFormat);
  if (params.sessionId) form.append('sessionId', params.sessionId);
  if (params.files) {
    for (const f of params.files) {
      const rel = (f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name;
      form.append('files', f);
      form.append('relativePaths', rel);
    }
  }
  return fetch(`${API_BASE_URL}/tools/convert-save`, {
    method: 'POST',
    body: form,
  });
}

export async function exportBaseBlueprint(body: {
  sessionId: string;
  baseId: string;
  blueprintName?: string;
  author?: string;
  options?: Record<string, unknown>;
}): Promise<{ ok: true; blueprint: unknown } | SaveApiError> {
  const res = await fetch(`${API_BASE_URL}/blueprint/export`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = (await res.json()) as unknown;
  if (!res.ok || !(data as { ok?: boolean })?.ok) {
    return extractApiError(data, 'Failed exporting base blueprint.');
  }
  return data as { ok: true; blueprint: unknown };
}

export async function pasteBaseBlueprint(body: {
  sessionId: string;
  targetBaseId: string;
  newBase?: {
    id: string;
    name: string;
    unrealX: number;
    unrealY: number;
    unrealZ: number;
    guildId: string;
  };
  blueprint: unknown;
  yawDeg: number;
  nudgeX: number;
  nudgeY: number;
  nudgeZ: number;
  buildOptions?: Record<string, unknown>;
  world?: WorldSaveState;
}): Promise<
  | {
      ok: true;
      backupPath?: string;
      pastedCount: number;
      requestedCount: number;
      regeneratedGuids: number;
      skippedUnknownCount?: number;
      world?: WorldSaveState;
    }
  | SaveApiError
> {
  const res = await fetch(`${API_BASE_URL}/blueprint/paste`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = (await res.json()) as unknown;
  if (!res.ok || !(data as { ok?: boolean })?.ok) {
    return extractApiError(data, 'Failed pasting base blueprint.');
  }
  return data as {
    ok: true;
    backupPath?: string;
    pastedCount: number;
    requestedCount: number;
    regeneratedGuids: number;
    skippedUnknownCount?: number;
    world?: WorldSaveState;
  };
}

export interface LocalDataInspectResult {
  ok: true;
  source?: 'session' | 'upload';
  meta?: Record<string, unknown>;
  topLevelKeys: string[];
  fastTravelFlags: Array<{ id: string; unlocked: boolean }>;
  markers: Array<{ index: number; iconType: string; location: string }>;
  fog: { found: boolean; byteLength: number; revealedPercent: number };
}

export async function inspectLocalData(params: {
  sessionId?: string | null;
  file?: File;
}): Promise<LocalDataInspectResult | { ok: false; error: string }> {
  const form = new FormData();
  if (params.sessionId) form.append('sessionId', params.sessionId);
  if (params.file) form.append('file', params.file);
  const res = await fetch(`${API_BASE_URL}/localdata/inspect`, {
    method: 'POST',
    body: form,
  });
  const data = (await res.json()) as LocalDataInspectResult & { ok?: boolean; error?: string };
  if (!res.ok || !data.ok) {
    return { ok: false, error: data.error || 'Failed inspecting LocalData.sav.' };
  }
  return data;
}

export async function updateLocalData(params: {
  sessionId?: string | null;
  file?: File;
  fogAction: 'keep' | 'reveal' | 'reset';
  fastTravelUpdates: Record<string, boolean>;
}): Promise<Response> {
  const form = new FormData();
  if (params.sessionId) form.append('sessionId', params.sessionId);
  if (params.file) form.append('file', params.file);
  form.append('fogAction', params.fogAction);
  form.append('fastTravelUpdates', JSON.stringify(params.fastTravelUpdates));
  return fetch(`${API_BASE_URL}/localdata/update`, {
    method: 'POST',
    body: form,
  });
}

export async function downloadLocalAppZip(onProgress?: (pct: number) => void): Promise<void> {
  const infoRes = await fetch(`${API_BASE_URL}/download-local-zip?info=1`);
  if (!infoRes.ok) {
    let msg = `Download preparation failed (HTTP ${infoRes.status}).`;
    try {
      const data = (await infoRes.json()) as { error?: string };
      if (data.error) msg = data.error;
    } catch {
      // ignore non-JSON body
    }
    throw new Error(msg);
  }
  const info = (await infoRes.json()) as { ok?: boolean; size?: number; filename?: string; error?: string };
  const totalSize = Number(info.size ?? 0);
  if (!info.ok || !Number.isFinite(totalSize) || totalSize <= 0) {
    throw new Error(info.error || 'Could not determine archive size.');
  }

  const chunkSize = 10 * 1024 * 1024; // 10 MB per chunk — safely under Cloud Run's 32 MB proxy cap
  const parts: ArrayBuffer[] = [];
  let offset = 0;
  onProgress?.(0);

  while (offset < totalSize) {
    const len = Math.min(chunkSize, totalSize - offset);
    const chunkRes = await fetch(
      `${API_BASE_URL}/download-local-zip?offset=${offset}&length=${len}`,
    );
    if (!chunkRes.ok) {
      let msg = `Download chunk failed (HTTP ${chunkRes.status}).`;
      try {
        const data = (await chunkRes.json()) as { error?: string };
        if (data.error) msg = data.error;
      } catch {
        // ignore non-JSON body
      }
      throw new Error(msg);
    }
    const buf = await chunkRes.arrayBuffer();
    if (buf.byteLength === 0) {
      throw new Error('Unexpected empty chunk while downloading local archive.');
    }
    parts.push(buf);
    offset += buf.byteLength;
    onProgress?.(Math.min(100, Math.round((offset / totalSize) * 100)));
  }

  const blob = new Blob(parts, { type: 'application/zip' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = info.filename || 'palforge-local.zip';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}



