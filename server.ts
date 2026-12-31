import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import AdmZip from 'adm-zip';
import { ZipArchive } from 'archiver';
import express from 'express';
import multer from 'multer';

if (process.argv.includes('--prod')) {
  process.env.NODE_ENV = 'production';
}

const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '0.0.0.0';
const BRIDGE_BIN = process.env.PALFORGE_BRIDGE_BIN?.trim() || '';
const BRIDGE_SCRIPT = path.resolve(
  process.env.PALFORGE_APP_ROOT?.trim() || process.cwd(),
  'python',
  'palworld_bridge.py',
);
const DIST_DIR = path.resolve(
  process.env.PALFORGE_DIST_DIR?.trim() || path.resolve(process.cwd(), 'dist'),
);
const TEMP_ROOT = path.join(os.tmpdir(), 'palforge-sav-sessions');
const BACKUP_ROOT = process.env.PALFORGE_BACKUP_DIR?.trim()
  ? path.resolve(process.env.PALFORGE_BACKUP_DIR.trim())
  : path.resolve(process.cwd(), 'backend', 'backups');
fs.mkdirSync(TEMP_ROOT, { recursive: true });
fs.mkdirSync(BACKUP_ROOT, { recursive: true });

interface FileFingerprint {
  relativePath: string;
  sha256: string;
  mtimeMs: number;
  bytes: number;
}

interface SaveSession {
  id: string;
  origin: 'folder' | 'upload' | 'gps_upload';
  dirPath: string;
  outDirPath: string;
  backupPath?: string;
  globalStoragePath?: string | null;
  fileFingerprints?: Record<string, FileFingerprint>;
  createdAt: number;
}

function computeFileFingerprint(fullPath: string, relativePath: string): FileFingerprint {
  const stat = fs.statSync(fullPath);
  const hash = crypto.createHash('sha256').update(fs.readFileSync(fullPath)).digest('hex');
  return { relativePath, sha256: hash, mtimeMs: stat.mtimeMs, bytes: stat.size };
}

function computeDirFingerprints(dirPath: string): Record<string, FileFingerprint> {
  const out: Record<string, FileFingerprint> = {};
  if (!dirPath || !fs.existsSync(dirPath)) return out;
  for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
    if (entry.name.toLowerCase() === 'backup') continue;
    const full = path.join(dirPath, entry.name);
    if (entry.isFile() && entry.name.toLowerCase().endsWith('.sav')) {
      out[entry.name] = computeFileFingerprint(full, entry.name);
    } else if (entry.isDirectory() && entry.name.toLowerCase() === 'players') {
      for (const pf of fs.readdirSync(full, { withFileTypes: true })) {
        if (pf.isFile() && pf.name.toLowerCase().endsWith('.sav')) {
          const rel = `Players/${pf.name}`;
          out[rel] = computeFileFingerprint(path.join(full, pf.name), rel);
        }
      }
    }
  }
  return out;
}

function detectDirConflicts(session: SaveSession) {
  const expected = session.fileFingerprints;
  if (!expected || Object.keys(expected).length === 0) {
    return { hasConflict: false, checkedAt: Date.now(), changedFiles: [] as Array<Record<string, unknown>> };
  }
  const current = computeDirFingerprints(session.dirPath);
  const changedFiles: Array<Record<string, unknown>> = [];
  for (const [rel, exp] of Object.entries(expected)) {
    const cur = current[rel];
    if (!cur) {
      changedFiles.push({ relativePath: rel, reason: 'deleted', expectedHash: exp.sha256, expectedMtimeMs: exp.mtimeMs });
    } else if (cur.sha256 !== exp.sha256) {
      changedFiles.push({
        relativePath: rel,
        reason: 'modified',
        expectedHash: exp.sha256,
        currentHash: cur.sha256,
        expectedMtimeMs: exp.mtimeMs,
        currentMtimeMs: cur.mtimeMs,
      });
    }
  }
  for (const [rel, cur] of Object.entries(current)) {
    if (!expected[rel]) {
      changedFiles.push({
        relativePath: rel,
        reason: 'added',
        currentHash: cur.sha256,
        currentMtimeMs: cur.mtimeMs,
      });
    }
  }
  return { hasConflict: changedFiles.length > 0, checkedAt: Date.now(), changedFiles };
}

const sessions = new Map<string, SaveSession>();
const gpsUploadPaths = new Map<string, string>();
const SESSION_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function getSessionMetaPath(sessionId: string): string {
  if (!SESSION_ID_RE.test(sessionId)) {
    throw Object.assign(new Error('Invalid session ID format.'), { code: 'SESSION_NOT_FOUND' });
  }
  return assertInsideDir(TEMP_ROOT, path.join(TEMP_ROOT, sessionId, 'session.json'));
}

function persistSession(session: SaveSession): void {
  sessions.set(session.id, session);
  try {
    const metaPath = getSessionMetaPath(session.id);
    fs.mkdirSync(path.dirname(metaPath), { recursive: true });
    fs.writeFileSync(metaPath, JSON.stringify(session), 'utf8');
  } catch (err) {
    console.warn(`[session] Failed persisting session ${session.id}:`, err);
  }
}

function getSession(sessionId: string | undefined | null): SaveSession | undefined {
  if (!sessionId || !SESSION_ID_RE.test(sessionId)) return undefined;
  const cached = sessions.get(sessionId);
  if (cached) return cached;

  try {
    const metaPath = getSessionMetaPath(sessionId);
    if (fs.existsSync(metaPath)) {
      const parsed = JSON.parse(fs.readFileSync(metaPath, 'utf8')) as SaveSession;
      if (parsed && parsed.id === sessionId && typeof parsed.dirPath === 'string') {
        const validDir = fs.existsSync(parsed.dirPath);
        const validGps =
          parsed.origin === 'gps_upload' &&
          typeof parsed.globalStoragePath === 'string' &&
          fs.existsSync(parsed.globalStoragePath);
        if (validDir || validGps) {
          sessions.set(sessionId, parsed);
          return parsed;
        }
      }
    }

    const sessionRoot = assertInsideDir(TEMP_ROOT, path.join(TEMP_ROOT, sessionId));
    const inDir = path.join(sessionRoot, 'in');
    const outDir = path.join(sessionRoot, 'out');
    const levelSav = findFileCaseInsensitive(inDir, 'level.sav');
    if (levelSav) {
      const dirPath = path.dirname(levelSav);
      fs.mkdirSync(outDir, { recursive: true });
      const gpsFile = findFileCaseInsensitive(inDir, 'globalpalstorage.sav');
      const reconstructed: SaveSession = {
        id: sessionId,
        origin: 'upload',
        dirPath,
        outDirPath: outDir,
        globalStoragePath: gpsFile,
        createdAt: fs.statSync(levelSav).mtimeMs || Date.now(),
      };
      persistSession(reconstructed);
      return reconstructed;
    }
  } catch {
    return undefined;
  }
  return undefined;
}

function getGpsUploadPath(gpsId: string | undefined | null): string | undefined {
  if (!gpsId || !SESSION_ID_RE.test(gpsId)) return undefined;
  const cached = gpsUploadPaths.get(gpsId);
  if (cached && fs.existsSync(cached)) return cached;
  try {
    const gpsDir = path.join(TEMP_ROOT, '_gps');
    const candidate = assertInsideDir(gpsDir, path.join(gpsDir, `${gpsId}.sav`));
    if (fs.existsSync(candidate)) {
      gpsUploadPaths.set(gpsId, candidate);
      return candidate;
    }
  } catch {
    return undefined;
  }
  return undefined;
}

function clearOutDirSavFiles(session: SaveSession): void {
  if (!session.outDirPath) return;
  if (path.resolve(session.outDirPath) === path.resolve(session.dirPath)) {
    return;
  }
  if (!fs.existsSync(session.outDirPath)) return;
  for (const entry of fs.readdirSync(session.outDirPath, { withFileTypes: true })) {
    const full = path.join(session.outDirPath, entry.name);
    if (entry.isFile() && entry.name.toLowerCase().endsWith('.sav')) {
      fs.rmSync(full, { force: true });
    } else if (entry.isDirectory() && entry.name.toLowerCase() === 'players') {
      for (const pf of fs.readdirSync(full, { withFileTypes: true })) {
        if (pf.isFile() && pf.name.toLowerCase().endsWith('.sav')) {
          fs.rmSync(path.join(full, pf.name), { force: true });
        }
      }
    }
  }
}

function enrichReturnedWorld(
  world: unknown,
  session: SaveSession,
  diagnostics?: unknown,
): Record<string, unknown> | undefined {
  if (!world || typeof world !== 'object') return undefined;
  const obj = world as Record<string, unknown>;
  const saveOrigin = session.origin === 'folder' ? 'folder' : 'upload';
  return {
    ...obj,
    sessionId: session.id,
    saveOrigin,
    backupPath: session.backupPath,
    ...(diagnostics ? { diagnostics } : {}),
  };
}
const ROOT_SAV_NAMES = new Map<string, string>([
  ['level.sav', 'Level.sav'],
  ['levelmeta.sav', 'LevelMeta.sav'],
  ['worldoption.sav', 'WorldOption.sav'],
  ['globalpalstorage.sav', 'GlobalPalStorage.sav'],
  ['localdata.sav', 'LocalData.sav'],
]);

function isBackupPath(relPath: string): boolean {
  return `/${relPath.replace(/\\/g, '/').toLowerCase()}/`.includes('/backup/');
}

function findFileCaseInsensitive(rootDir: string, targetLower: string, maxDepth = 5): string | null {
  if (maxDepth < 0 || !fs.existsSync(rootDir)) return null;
  const entries = fs.readdirSync(rootDir, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.isFile() && entry.name.toLowerCase() === targetLower) {
      return path.join(rootDir, entry.name);
    }
  }
  for (const entry of entries) {
    if (entry.isDirectory() && entry.name.toLowerCase() !== 'backup') {
      const found = findFileCaseInsensitive(path.join(rootDir, entry.name), targetLower, maxDepth - 1);
      if (found) return found;
    }
  }
  return null;
}

function normalizeRootSavCasing(dirPath: string): void {
  if (!fs.existsSync(dirPath)) return;
  for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const canonical = ROOT_SAV_NAMES.get(entry.name.toLowerCase());
    if (canonical && entry.name !== canonical) {
      fs.renameSync(path.join(dirPath, entry.name), path.join(dirPath, canonical));
    }
  }
}

function makeTimestamp(): string {
  return new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').replace(/\..+/, '') +
    '-' + String(Date.now() % 1000).padStart(3, '0');
}

function safeBackupLabel(label: string): string {
  const cleaned = label.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 24);
  return cleaned || 'save';
}

const MAX_BACKUPS = Math.max(3, Number(process.env.PALFORGE_MAX_BACKUPS) || 12);

function pruneOldBackups(): void {
  try {
    if (!fs.existsSync(BACKUP_ROOT)) return;
    const dirs = fs
      .readdirSync(BACKUP_ROOT, { withFileTypes: true })
      .filter((e) => e.isDirectory())
      .map((e) => ({
        name: e.name,
        fullPath: path.join(BACKUP_ROOT, e.name),
        mtimeMs: fs.statSync(path.join(BACKUP_ROOT, e.name)).mtimeMs,
      }))
      .sort((a, b) => b.mtimeMs - a.mtimeMs);
    for (const stale of dirs.slice(MAX_BACKUPS)) {
      fs.rmSync(stale.fullPath, { recursive: true, force: true });
    }
  } catch {
    // Non-fatal backup pruning error
  }
}

function createDirectoryBackup(srcDir: string, label: string): string {
  const dest = path.join(BACKUP_ROOT, `${makeTimestamp()}-${safeBackupLabel(label)}`);
  fs.mkdirSync(dest, { recursive: true });
  if (!fs.existsSync(srcDir)) return dest;
  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    if (entry.name.toLowerCase() === 'backup') continue;
    const srcPath = path.join(srcDir, entry.name);
    if (entry.isFile() && entry.name.toLowerCase().endsWith('.sav')) {
      fs.copyFileSync(srcPath, path.join(dest, entry.name));
    } else if (entry.isDirectory() && entry.name.toLowerCase() === 'players') {
      const playersDest = path.join(dest, 'Players');
      fs.mkdirSync(playersDest, { recursive: true });
      for (const pf of fs.readdirSync(srcPath, { withFileTypes: true })) {
        if (pf.isFile() && pf.name.toLowerCase().endsWith('.sav')) {
          fs.copyFileSync(path.join(srcPath, pf.name), path.join(playersDest, pf.name));
        }
      }
    }
  }
  pruneOldBackups();
  return dest;
}

function statusForErrorCode(code: unknown): number {
  const str = typeof code === 'string' ? code : 'PARSE_ERROR';
  if (str === 'MISSING_LEVEL_SAV' || str === 'FOLDER_NOT_FOUND' || str === 'MISSING_FILE' || str === 'SESSION_NOT_FOUND') {
    return 404;
  }
  if (str === 'FILE_LOCKED') return 423;
  if (str === 'MISSING_PATH' || str === 'NO_FILES' || str === 'UNSAFE_PATH') return 400;
  return 422;
}

function buildStandaloneGpsWorld(
  gpsPath: string,
  gpsId: string,
  platform: 'steam' | 'xbox',
  pals: unknown[],
  diagnostics?: unknown,
) {
  return {
    worldName: 'GlobalPalStorage.sav',
    worldDay: 1,
    savePath: 'GlobalPalStorage.sav',
    predatesEffigyTypes: false,
    platform,
    saveOrigin: 'upload',
    gpsSessionId: gpsId,
    globalStoragePath: gpsPath,
    hasGlobalStorage: true,
    hasDps: false,
    dpsFiles: [],
    players: [
      {
        id: 'player-1',
        name: 'Global Storage',
        playerUid: '00000000-0000-0000-0000-000000000001',
        guildId: 'guild-1',
        level: 1,
        xp: 0,
        xpNext: 100,
        hp: 500,
        maxHp: 500,
        stamina: 100,
        maxStamina: 100,
        hunger: 100,
        maxHunger: 100,
        stats: {
          hp: 0,
          attack: 0,
          stamina: 0,
          carryWeight: 0,
          workSpeed: 0,
          defense: 0,
          elixirsHp: 0,
          elixirsAtk: 0,
          elixirsStam: 0,
          elixirsWeight: 0,
          elixirsWork: 0,
        },
        techPoints: 0,
        ancientTechPoints: 0,
        lastActive: new Date().toISOString(),
        inventory: [],
        keyItems: [],
        equipment: {
          weapons: [null, null, null, null],
          accessories: [null, null, null, null],
          food: [null, null, null, null, null],
          head: null,
          body: null,
          shield: null,
          glider: null,
          sphereModule: null,
        },
        unlockedTechIds: [],
        effigies: {},
        completedMissionIds: [],
      },
    ],
    pals,
    guilds: [
      {
        id: 'guild-1',
        name: 'Global Storage',
        leaderName: 'Global Storage',
        memberCount: 1,
        bases: [],
      },
    ],
    upsCollections: [],
    palboxCapacity: Math.max(960, pals.length + 60),
    ...(diagnostics ? { diagnostics } : {}),
  };
}

const upload = multer({
  dest: path.join(TEMP_ROOT, '_uploads'),
  limits: { fileSize: 250 * 1024 * 1024, files: 256 },
});

function assertInsideDir(baseDir: string, targetPath: string): string {
  const base = path.resolve(baseDir);
  const resolved = path.resolve(targetPath);
  if (!resolved.startsWith(base + path.sep)) {
    throw new Error('Unsafe file path rejected.');
  }
  return resolved;
}

function runBridge(args: string[]): Promise<{ ok: boolean; [k: string]: unknown }> {
  return new Promise((resolve) => {
    const useSidecar = Boolean(BRIDGE_BIN && fs.existsSync(BRIDGE_BIN));
    const spawnCandidates: { cmd: string; argv: string[]; label: string }[] = useSidecar
      ? [{ cmd: BRIDGE_BIN, argv: args, label: path.basename(BRIDGE_BIN) }]
      : process.platform === 'win32'
        ? [
            { cmd: 'python', argv: [BRIDGE_SCRIPT, ...args], label: 'python' },
            { cmd: 'py', argv: ['-3', BRIDGE_SCRIPT, ...args], label: 'py -3' },
          ]
        : [{ cmd: 'python3', argv: [BRIDGE_SCRIPT, ...args], label: 'python3' }];

    const trySpawn = (index: number) => {
      const candidate = spawnCandidates[index];
      const child = spawn(candidate.cmd, candidate.argv, {
        cwd: process.env.PALFORGE_APP_ROOT?.trim() || process.cwd(),
        env: {
          ...process.env,
          PYTHONUTF8: '1',
          PYTHONIOENCODING: 'utf-8',
        },
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      });

      let stdout = '';
      let stderr = '';
      let settled = false;
      child.stdout.on('data', (chunk) => {
        stdout += String(chunk);
      });
      child.stderr.on('data', (chunk) => {
        stderr += String(chunk);
      });

      child.on('error', (err) => {
        if (settled) return;
        settled = true;
        if (
          (err as NodeJS.ErrnoException).code === 'ENOENT' &&
          index + 1 < spawnCandidates.length
        ) {
          trySpawn(index + 1);
          return;
        }
        resolve({
          ok: false,
          error: `Failed to spawn ${candidate.label}: ${err.message}`,
        });
      });

      child.on('close', (code) => {
        if (settled) return;
        settled = true;
        if (stderr.trim()) {
          console.log('[bridge]', stderr.trim());
        }
        const trimmed = stdout.trim();
        if (trimmed) {
          const candidates = [trimmed];
          const lines = trimmed
            .split(/\r?\n/)
            .map((l) => l.trim())
            .filter((l) => l.startsWith('{'));
          if (lines.length > 0) {
            candidates.push(lines[lines.length - 1]);
          }
          for (const candidateLine of candidates) {
            try {
              const parsed = JSON.parse(candidateLine) as { ok?: boolean; [k: string]: unknown };
              resolve({ ok: code === 0 && parsed.ok !== false, ...parsed });
              return;
            } catch {
              // try next candidate
            }
          }
        }
        resolve({
          ok: false,
          error: stderr.trim() || trimmed || `Python bridge exited with code ${code}`,
        });
      });
    };

    trySpawn(0);
  });
}

function createBackup(filePath: string): string | null {
  if (!fs.existsSync(filePath)) return null;
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const bakPath = `${filePath}.bak.${stamp}`;
  fs.copyFileSync(filePath, bakPath);
  return bakPath;
}

function safeInPlaceWrite(srcPath: string, destPath: string, retries = 3): void {
  const destDir = path.dirname(destPath);
  fs.mkdirSync(destDir, { recursive: true });
  const tmpPath = path.join(destDir, `.${path.basename(destPath)}.tmp.${Date.now()}`);
  fs.copyFileSync(srcPath, tmpPath);
  let lastErr: unknown;
  for (let attempt = 0; attempt < retries; attempt++) {
    try {
      fs.copyFileSync(tmpPath, destPath);
      fs.rmSync(tmpPath, { force: true });
      return;
    } catch (err) {
      lastErr = err;
      const start = Date.now();
      while (Date.now() - start < 120) {}
    }
  }
  fs.rmSync(tmpPath, { force: true });
  const e = lastErr as NodeJS.ErrnoException;
  if (e && (e.code === 'EACCES' || e.code === 'EPERM' || e.code === 'EBUSY')) {
    throw Object.assign(
      new Error(`Cannot write ${path.basename(destPath)}: file is locked by another program (is Palworld running?). Please close Palworld and try again.`),
      { code: 'FILE_LOCKED' },
    );
  }
  throw lastErr;
}

function validateSafeDirectory(inputPath: string): string {
  const trimmed = inputPath.trim();
  if (!trimmed) {
    throw Object.assign(new Error('Provide a Palworld save folder path.'), { code: 'MISSING_PATH' });
  }
  const resolved = path.resolve(trimmed);
  const parsed = path.parse(resolved);
  if (!resolved || resolved === parsed.root) {
    throw Object.assign(new Error('Please enter a specific Palworld save folder path.'), { code: 'MISSING_PATH' });
  }
  if (!fs.existsSync(resolved) || !fs.statSync(resolved).isDirectory()) {
    throw Object.assign(new Error(`Save directory not found: ${resolved}`), { code: 'FOLDER_NOT_FOUND' });
  }
  return resolved;
}

async function handleLoadFolder(req: express.Request, res: express.Response): Promise<void> {
  try {
    const rawDir = String(req.body?.folderPath ?? '');
    const platform: 'steam' | 'xbox' = req.body?.platform === 'xbox' ? 'xbox' : 'steam';
    const srcDir = validateSafeDirectory(rawDir);

    const levelSav = findFileCaseInsensitive(srcDir, 'level.sav');
    if (!levelSav) {
      res.status(404).json({
        ok: false,
        code: 'MISSING_LEVEL_SAV',
        error: `Level.sav not found inside ${srcDir}.`,
      });
      return;
    }

    const loadRoot = path.dirname(levelSav);
    let backupPath: string;
    try {
      backupPath = createDirectoryBackup(loadRoot, path.basename(loadRoot));
    } catch (err) {
      const e = err as NodeJS.ErrnoException;
      const locked = e.code === 'EACCES' || e.code === 'EPERM' || e.code === 'EBUSY';
      res.status(locked ? 423 : 500).json({
        ok: false,
        code: locked ? 'FILE_LOCKED' : 'BACKUP_FAILED',
        error: `Could not create backup before reading: ${e.message}`,
      });
      return;
    }

    const folderGps = findFileCaseInsensitive(srcDir, 'globalpalstorage.sav');
    const bridgeArgs = ['load', '--dir', loadRoot, '--platform', platform];
    if (folderGps) bridgeArgs.push('--gps', folderGps);
    const bridgeRes = await runBridge(bridgeArgs);
    if (!bridgeRes.ok || !bridgeRes.world) {
      const code = bridgeRes.code ?? 'PARSE_ERROR';
      res.status(statusForErrorCode(code)).json({
        ok: false,
        code,
        error: bridgeRes.error ?? 'Unable to parse save directory.',
        details: bridgeRes.details,
      });
      return;
    }

    const id = crypto.randomUUID();
    const world = bridgeRes.world as {
      globalStoragePath?: string | null;
      hasGlobalStorage?: boolean;
      hasDps?: boolean;
      dpsFiles?: string[];
    };
    const folderSession: SaveSession = {
      id,
      origin: 'folder',
      dirPath: loadRoot,
      outDirPath: loadRoot,
      backupPath,
      globalStoragePath: world.globalStoragePath ?? null,
      fileFingerprints: computeDirFingerprints(loadRoot),
      createdAt: Date.now(),
    };
    persistSession(folderSession);

    const diagnostics = bridgeRes.diagnostics ?? (world as { diagnostics?: unknown }).diagnostics;
    res.json({
      ok: true,
      sessionId: id,
      backupPath,
      hasDps: Boolean(world.hasDps),
      dpsFiles: Array.isArray(world.dpsFiles) ? world.dpsFiles : [],
      hasGlobalStorage: Boolean(world.hasGlobalStorage),
      diagnostics,
      world: enrichReturnedWorld(world, folderSession, diagnostics),
    });
  } catch (err) {
    const e = err as { code?: string; message?: string };
    const code = e.code ?? 'PARSE_ERROR';
    res.status(statusForErrorCode(code)).json({
      ok: false,
      code,
      error: e.message ?? 'Failed to open save folder.',
    });
  }
}

async function handleLoadUpload(req: express.Request, res: express.Response): Promise<void> {
  const files = (req.files as Express.Multer.File[] | undefined) ?? [];
  if (files.length === 0) {
    res.status(400).json({ ok: false, code: 'NO_FILES', error: 'No .sav or .zip file uploaded.' });
    return;
  }

  const sessionId = crypto.randomUUID();
  const sessionDir = path.join(TEMP_ROOT, sessionId, 'in');
  const outDir = path.join(TEMP_ROOT, sessionId, 'out');
  fs.mkdirSync(sessionDir, { recursive: true });
  fs.mkdirSync(outDir, { recursive: true });

  const rawRel = req.body?.relativePaths;
  const relList: string[] = Array.isArray(rawRel)
    ? rawRel.map(String)
    : typeof rawRel === 'string'
      ? [rawRel]
      : [];

  try {
    const platform: 'steam' | 'xbox' = req.body?.platform === 'xbox' ? 'xbox' : 'steam';

    for (let i = 0; i < files.length; i += 1) {
      const file = files[i];
      const relName = (relList[i] && relList[i].trim()) ? relList[i] : file.originalname;
      const normRel = relName.replace(/\\/g, '/');
      if (isBackupPath(normRel)) {
        fs.rmSync(file.path, { force: true });
        continue;
      }

      const lower = file.originalname.toLowerCase();
      if (lower.endsWith('.zip')) {
        const zip = new AdmZip(file.path);
        for (const entry of zip.getEntries()) {
          if (entry.isDirectory || isBackupPath(entry.entryName)) continue;
          const entryDest = assertInsideDir(sessionDir, path.join(sessionDir, entry.entryName));
          fs.mkdirSync(path.dirname(entryDest), { recursive: true });
          fs.writeFileSync(entryDest, entry.getData());
        }
      } else {
        const parts = normRel.split('/').filter((p) => p && p !== '.');
        const safeBase = path.basename(parts[parts.length - 1] || file.originalname);
        const lowerParts = parts.map((p) => p.toLowerCase());
        const canonicalRoot = ROOT_SAV_NAMES.get(safeBase.toLowerCase());
        let target: string;
        if (canonicalRoot) {
          target = assertInsideDir(sessionDir, path.join(sessionDir, canonicalRoot));
        } else if (lowerParts.includes('players')) {
          const pIdx = lowerParts.indexOf('players');
          const subParts = parts.slice(pIdx);
          target = assertInsideDir(sessionDir, path.join(sessionDir, ...subParts));
        } else {
          target = assertInsideDir(sessionDir, path.join(sessionDir, 'Players', safeBase));
        }
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.copyFileSync(file.path, target);
      }
      fs.rmSync(file.path, { force: true });
    }

    const levelSavMatch = findFileCaseInsensitive(sessionDir, 'level.sav');
    if (!levelSavMatch) {
      const gpsMatch = findFileCaseInsensitive(sessionDir, 'globalpalstorage.sav');
      if (gpsMatch) {
        const backupPath = createDirectoryBackup(path.dirname(gpsMatch), 'gps');
        const bridgeRes = await runBridge(['load-gps', '--file', gpsMatch]);
        if (!bridgeRes.ok) {
          const code = bridgeRes.code ?? 'PARSE_ERROR';
          res.status(statusForErrorCode(code)).json({
            ok: false,
            code,
            error: (bridgeRes.error as string) ?? 'Could not parse GlobalPalStorage.sav.',
            details: bridgeRes.details,
          });
          return;
        }
        const gpsId = crypto.randomUUID();
        const gpsDir = path.join(TEMP_ROOT, '_gps');
        fs.mkdirSync(gpsDir, { recursive: true });
        const keptGpsPath = assertInsideDir(gpsDir, path.join(gpsDir, `${gpsId}.sav`));
        fs.copyFileSync(gpsMatch, keptGpsPath);
        gpsUploadPaths.set(gpsId, keptGpsPath);

        const gpsSession: SaveSession = {
          id: sessionId,
          origin: 'gps_upload',
          dirPath: path.dirname(gpsMatch),
          outDirPath: outDir,
          backupPath,
          globalStoragePath: keptGpsPath,
          createdAt: Date.now(),
        };
        persistSession(gpsSession);

        const pals = Array.isArray(bridgeRes.pals) ? bridgeRes.pals : [];
        res.json({
          ok: true,
          sessionId,
          backupPath,
          hasDps: false,
          dpsFiles: [],
          hasGlobalStorage: true,
          diagnostics: bridgeRes.diagnostics,
          world: {
            ...buildStandaloneGpsWorld(keptGpsPath, gpsId, platform, pals, bridgeRes.diagnostics),
            sessionId,
            backupPath,
          },
        });
        return;
      }

      res.status(404).json({
        ok: false,
        code: 'MISSING_LEVEL_SAV',
        error:
          'Level.sav was not found in your selection. Select your world save folder, Level.sav (with optional Players/*.sav / *_dps.sav files), or GlobalPalStorage.sav.',
      });
      return;
    }

    const loadRoot = path.dirname(levelSavMatch);
    normalizeRootSavCasing(loadRoot);
    const backupPath = createDirectoryBackup(loadRoot, 'upload');

    const nestedGps = findFileCaseInsensitive(sessionDir, 'globalpalstorage.sav');
    const uploadBridgeArgs = ['load', '--dir', loadRoot, '--platform', platform];
    if (nestedGps) uploadBridgeArgs.push('--gps', nestedGps);
    const bridgeRes = await runBridge(uploadBridgeArgs);
    if (!bridgeRes.ok || !bridgeRes.world) {
      const code = bridgeRes.code ?? 'PARSE_ERROR';
      res.status(statusForErrorCode(code)).json({
        ok: false,
        code,
        error:
          (bridgeRes.error as string) ??
          'Could not parse uploaded .sav file. Ensure Python 3.10+ is installed and bundled python/vendor/palworld_save_tools is readable.',
        details: bridgeRes.details,
      });
      return;
    }

    const world = bridgeRes.world as {
      globalStoragePath?: string | null;
      hasGlobalStorage?: boolean;
      hasDps?: boolean;
      dpsFiles?: string[];
    };
    const gpsPath = fs.existsSync(path.join(loadRoot, 'GlobalPalStorage.sav'))
      ? path.join(loadRoot, 'GlobalPalStorage.sav')
      : world.globalStoragePath ?? null;

    const uploadSession: SaveSession = {
      id: sessionId,
      origin: 'upload',
      dirPath: loadRoot,
      outDirPath: outDir,
      backupPath,
      globalStoragePath: gpsPath,
      createdAt: Date.now(),
    };
    persistSession(uploadSession);

    const diagnostics = bridgeRes.diagnostics ?? (world as { diagnostics?: unknown }).diagnostics;
    res.json({
      ok: true,
      sessionId,
      backupPath,
      hasDps: Boolean(world.hasDps),
      dpsFiles: Array.isArray(world.dpsFiles) ? world.dpsFiles : [],
      hasGlobalStorage: Boolean(world.hasGlobalStorage || gpsPath),
      diagnostics,
      world: enrichReturnedWorld(world, uploadSession, diagnostics),
    });
  } catch (err) {
    res.status(500).json({
      ok: false,
      code: 'PARSE_ERROR',
      error: err instanceof Error ? err.message : 'Save upload processing failed.',
    });
  } finally {
    for (const file of files) {
      if (fs.existsSync(file.path)) {
        fs.rmSync(file.path, { force: true });
      }
    }
  }
}

async function handleSaveWrite(req: express.Request, res: express.Response): Promise<void> {
  const sessionId = String(req.body?.sessionId ?? '');
  const world = req.body?.world as { pals?: Array<{ container?: string }> } | undefined;
  const session = getSession(sessionId);
  if (!session || !world) {
    res.status(404).json({
      ok: false,
      code: 'SESSION_NOT_FOUND',
      error: 'Active .sav session not found. Reload your save first.',
    });
    return;
  }

  const payloadPath = path.join(TEMP_ROOT, `payload-${sessionId}.json`);
  const gpsPayloadPath = path.join(TEMP_ROOT, `gps-payload-${sessionId}.json`);
  const autoBackup = req.body?.autoBackup !== false;
  const forceOverwrite = Boolean(req.body?.forceOverwrite);

  // Conflict detection safeguard (Steam Cloud / running game / external server)
  if (!forceOverwrite && session.origin === 'folder') {
    const conflict = detectDirConflicts(session);
    if (conflict.hasConflict) {
      res.status(409).json({
        ok: false,
        code: 'CONFLICT_DETECTED',
        error: `External modification detected in ${conflict.changedFiles.map((f) => String(f.relativePath)).join(', ')}. Close Palworld / pause Steam Cloud or confirm overwrite.`,
        conflict,
      });
      return;
    }
  }

  try {
    let backupPath: string | undefined;
    const backups: string[] = [];
    if (autoBackup) {
      try {
        backupPath = createDirectoryBackup(session.dirPath, 'pre-save');
        backups.push(backupPath);
      } catch (err) {
        const e = err as NodeJS.ErrnoException;
        const locked = e.code === 'EACCES' || e.code === 'EPERM' || e.code === 'EBUSY';
        res.status(locked ? 423 : 500).json({
          ok: false,
          code: locked ? 'FILE_LOCKED' : 'BACKUP_FAILED',
          error: `Cannot back up save file before writing: ${e.message}`,
        });
        return;
      }
    }

    const modifiedFiles: string[] = [];

    if (session.origin === 'gps_upload') {
      const gpsSrc = session.globalStoragePath;
      if (!gpsSrc || !fs.existsSync(gpsSrc)) {
        res.status(404).json({ ok: false, code: 'MISSING_FILE', error: 'GlobalPalStorage.sav not present.' });
        return;
      }
      const globalPals = Array.isArray(world.pals) ? world.pals.filter((p) => p.container === 'global') : [];
      const experimentalMode = Boolean((world as { experimentalMode?: boolean }).experimentalMode);
      fs.writeFileSync(gpsPayloadPath, JSON.stringify({ pals: globalPals, experimentalMode }), 'utf8');
      const dstGps = path.join(session.outDirPath, 'GlobalPalStorage.sav');
      const gpsRes = await runBridge(['save-gps', '--file', gpsSrc, '--out', dstGps, '--payload', gpsPayloadPath]);
      fs.rmSync(gpsPayloadPath, { force: true });
      if (!gpsRes.ok) {
        const code = gpsRes.code ?? 'SAVE_ERROR';
        res.status(statusForErrorCode(code)).json({ ok: false, code, error: gpsRes.error ?? 'GPS write failed.' });
        return;
      }
      modifiedFiles.push('GlobalPalStorage.sav');
      res.json({
        ok: true,
        mode: session.origin,
        backupPath,
        backups,
        modifiedFiles,
        downloadUrl: `/api/download/${session.id}`,
      });
      return;
    }

    fs.writeFileSync(payloadPath, JSON.stringify({ world }), 'utf8');

    if (autoBackup && session.origin === 'folder') {
      const levelBak = createBackup(path.join(session.dirPath, 'Level.sav'));
      if (levelBak) backups.push(levelBak);
      const playersDir = path.join(session.dirPath, 'Players');
      if (fs.existsSync(playersDir)) {
        for (const f of fs.readdirSync(playersDir)) {
          if (f.toLowerCase().endsWith('.sav')) {
            const pBak = createBackup(path.join(playersDir, f));
            if (pBak) backups.push(pBak);
          }
        }
      }
      const gpsFile = path.join(session.dirPath, 'GlobalPalStorage.sav');
      if (fs.existsSync(gpsFile)) {
        const gBak = createBackup(gpsFile);
        if (gBak) backups.push(gBak);
      }
    }

    if (session.origin === 'upload') {
      clearOutDirSavFiles(session);
      fs.mkdirSync(session.outDirPath, { recursive: true });
      for (const extraName of ['LevelMeta.sav', 'WorldOption.sav', 'GlobalPalStorage.sav', 'LocalData.sav']) {
        const srcExtra = path.join(session.dirPath, extraName);
        const dstExtra = path.join(session.outDirPath, extraName);
        if (fs.existsSync(srcExtra) && !fs.existsSync(dstExtra)) {
          fs.copyFileSync(srcExtra, dstExtra);
        }
      }
    }

    const bridgeRes = await runBridge([
      'save',
      '--dir',
      session.dirPath,
      '--out',
      session.outDirPath,
      '--payload',
      payloadPath,
    ]);
    fs.rmSync(payloadPath, { force: true });

    if (!bridgeRes.ok) {
      const code = bridgeRes.code ?? 'SAVE_ERROR';
      res.status(statusForErrorCode(code)).json({
        ok: false,
        code,
        error: bridgeRes.error ?? 'Save write failed.',
        details: bridgeRes.details,
      });
      return;
    }

    modifiedFiles.push('Level.sav');

    const gpsSrc = session.globalStoragePath;
    if (gpsSrc && fs.existsSync(gpsSrc)) {
      const globalPals = Array.isArray(world.pals) ? world.pals.filter((p) => p.container === 'global') : [];
      const experimentalMode = Boolean((world as { experimentalMode?: boolean }).experimentalMode);
      fs.writeFileSync(gpsPayloadPath, JSON.stringify({ pals: globalPals, experimentalMode }), 'utf8');
      const dstGps = session.origin === 'upload'
        ? path.join(session.outDirPath, 'GlobalPalStorage.sav')
        : gpsSrc;
      const gpsRes = await runBridge(['save-gps', '--file', gpsSrc, '--out', dstGps, '--payload', gpsPayloadPath]);
      fs.rmSync(gpsPayloadPath, { force: true });
      if (!gpsRes.ok) {
        const code = gpsRes.code ?? 'SAVE_ERROR';
        res.status(statusForErrorCode(code)).json({
          ok: false,
          code,
          error: gpsRes.error ?? 'Failed writing GlobalPalStorage.sav.',
        });
        return;
      }
      modifiedFiles.push('GlobalPalStorage.sav');
    }

    const playersOutDir = path.join(session.outDirPath, 'Players');
    if (fs.existsSync(playersOutDir)) {
      for (const f of fs.readdirSync(playersOutDir).sort()) {
        if (f.toLowerCase().endsWith('.sav')) {
          modifiedFiles.push(`Players/${f}`);
        }
      }
    }

    const directWrite = Boolean(req.body.directWrite);
    if (directWrite && session.origin === 'folder' && fs.existsSync(session.dirPath)) {
      const fileMap = collectExportFiles(session);
      for (const [relPath, absPath] of fileMap.entries()) {
        const targetPath = path.resolve(session.dirPath, relPath);
        if (fs.existsSync(absPath) && targetPath.startsWith(path.resolve(session.dirPath))) {
          safeInPlaceWrite(absPath, targetPath);
        }
      }
      session.fileFingerprints = computeDirFingerprints(session.dirPath);
    }
    if (backupPath) {
      session.backupPath = backupPath;
    }
    persistSession(session);

    res.json({
      ok: true,
      mode: session.origin,
      backupPath,
      backups,
      modifiedFiles,
      directWritten: directWrite && session.origin === 'folder',
      downloadUrl: (!directWrite || session.origin !== 'folder') ? `/api/download/${session.id}` : undefined,
    });
  } catch (err) {
    fs.rmSync(payloadPath, { force: true });
    fs.rmSync(gpsPayloadPath, { force: true });
    const e = err as NodeJS.ErrnoException;
    const isLocked = e.code === 'FILE_LOCKED' || e.code === 'EACCES' || e.code === 'EPERM' || e.code === 'EBUSY';
    res.status(isLocked ? 423 : 500).json({
      ok: false,
      code: isLocked ? 'FILE_LOCKED' : 'SAVE_ERROR',
      error: err instanceof Error ? err.message : 'Failed writing .sav output.',
    });
  }
}



function collectExportFiles(session: SaveSession): Map<string, string> {
  const fileMap = new Map<string, string>();

  function scanDir(dir: string, prefix = ''): void {
    if (!fs.existsSync(dir)) return;
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, ent.name);
      const rel = prefix ? `${prefix}/${ent.name}` : ent.name;
      if (ent.isDirectory() && ent.name.toLowerCase() === 'players') {
        scanDir(full, 'Players');
      } else if (ent.isFile() && ent.name.toLowerCase().endsWith('.sav')) {
        fileMap.set(rel, full);
      }
    }
  }

  // 1. Scan original uploaded files as baseline
  scanDir(session.dirPath);
  // 2. Scan patched output directory to override modified files
  scanDir(session.outDirPath);

  // 3. Ensure GlobalPalStorage is included if tracked
  if (session.globalStoragePath && fs.existsSync(session.globalStoragePath) && !fileMap.has('GlobalPalStorage.sav')) {
    fileMap.set('GlobalPalStorage.sav', session.globalStoragePath);
  }

  return fileMap;
}

function validateZipBuffer(
  buffer: Buffer,
  expectedFiles: Array<{ name: string; size: number }>,
): void {
  if (buffer.length < 22) {
    throw Object.assign(new Error('ZIP archive is truncated (smaller than minimum 22-byte EOCD).'), {
      code: 'ZIP_CORRUPT',
    });
  }
  // Verify PK\x03\x04 local file header at offset 0
  if (buffer[0] !== 0x50 || buffer[1] !== 0x4b || buffer[2] !== 0x03 || buffer[3] !== 0x04) {
    throw Object.assign(new Error('ZIP archive missing PK\\x03\\x04 local file header.'), {
      code: 'ZIP_CORRUPT',
    });
  }
  // Verify PK\x05\x06 End of Central Directory signature within trailing 64KB + 22 bytes
  let eocdOffset = -1;
  for (let i = buffer.length - 22; i >= Math.max(0, buffer.length - 65557); i -= 1) {
    if (
      buffer[i] === 0x50 &&
      buffer[i + 1] === 0x4b &&
      buffer[i + 2] === 0x05 &&
      buffer[i + 3] === 0x06
    ) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) {
    throw Object.assign(new Error('ZIP archive missing PK\\x05\\x06 End-of-Central-Directory record.'), {
      code: 'ZIP_CORRUPT',
    });
  }
  // Re-open archive read-only and confirm entry count, exact uncompressed sizes, and CRC32
  const reader = new AdmZip(buffer);
  const entries = reader.getEntries();
  if (entries.length !== expectedFiles.length) {
    throw Object.assign(
      new Error(`ZIP entry count mismatch (expected ${expectedFiles.length}, got ${entries.length}).`),
      { code: 'ZIP_CORRUPT' },
    );
  }
  const byName = new Map(entries.map((e) => [e.entryName.replace(/\\/g, '/'), e]));
  for (const exp of expectedFiles) {
    const ent = byName.get(exp.name.replace(/\\/g, '/'));
    if (!ent) {
      throw Object.assign(new Error(`ZIP missing expected entry: ${exp.name}`), { code: 'ZIP_CORRUPT' });
    }
    if (ent.header.size !== exp.size) {
      throw Object.assign(
        new Error(`ZIP size mismatch for ${exp.name} (expected ${exp.size}b, got ${ent.header.size}b).`),
        { code: 'ZIP_CORRUPT' },
      );
    }
    if (exp.size > 0 && ent.header.crc === 0) {
      throw Object.assign(new Error(`ZIP entry ${exp.name} has invalid zero CRC32.`), { code: 'ZIP_CORRUPT' });
    }
  }
}

async function buildSessionZipBuffer(
  session: SaveSession,
): Promise<{ buffer: Buffer; files: Array<{ name: string; size: number }> }> {
  const fileMap = collectExportFiles(session);
  if (fileMap.size === 0) {
    throw Object.assign(new Error('No save files found to export. Please load a valid save first.'), {
      code: 'NO_FILES_TO_EXPORT',
    });
  }

  const fileList: Array<{ name: string; absPath: string; size: number }> = [];
  for (const [relPath, absPath] of fileMap.entries()) {
    if (!fs.existsSync(absPath)) {
      throw Object.assign(new Error(`Export file disappeared from disk: ${relPath}`), {
        code: 'MISSING_EXPORT_FILE',
      });
    }
    const stat = fs.statSync(absPath);
    if (stat.size === 0) {
      throw Object.assign(new Error(`Refusing to export empty (0-byte) save file: ${relPath}`), {
        code: 'EMPTY_FILES',
      });
    }
    fileList.push({ name: relPath.replace(/\\/g, '/'), absPath, size: stat.size });
  }

  const buffer = await new Promise<Buffer>((resolve, reject) => {
    const chunks: Buffer[] = [];
    const archive = new ZipArchive({ zlib: { level: 6 } });
    archive.on('data', (chunk: Buffer) => chunks.push(chunk));
    archive.on('warning', (warn: Error & { code?: string }) => {
      reject(warn);
    });
    archive.on('error', (err: Error) => reject(err));
    archive.on('end', () => resolve(Buffer.concat(chunks)));

    for (const f of fileList) {
      archive.file(f.absPath, { name: f.name });
    }
    void archive.finalize();
  });

  const manifest = fileList.map(({ name, size }) => ({ name, size }));
  validateZipBuffer(buffer, manifest);
  return { buffer, files: manifest };
}

async function handleDownload(req: express.Request, res: express.Response): Promise<void> {
  const sessionId = String(req.params.sessionId || '');
  const session = getSession(sessionId);
  if (!session) {
    res.status(404).json({ ok: false, code: 'SESSION_NOT_FOUND', error: 'Save session not found or expired. Reload your save.' });
    return;
  }

  try {
    const { buffer, files } = await buildSessionZipBuffer(session);
    console.log(
      `[ZIP Export] Session ${sessionId}: Verified archiver ZIP with ${files.length} file(s) (${buffer.length} bytes):`,
      files.map((f) => `${f.name} [${f.size}b]`).join(', '),
    );

    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', 'attachment; filename="palworld-edited-save.zip"');
    res.setHeader('Content-Length', String(buffer.length));
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.send(buffer);
  } catch (err) {
    const e = err as { code?: string; message?: string };
    const code = e.code ?? 'ZIP_ERROR';
    const status = code === 'NO_FILES_TO_EXPORT' || code === 'MISSING_EXPORT_FILE' ? 404 : code === 'EMPTY_FILES' ? 422 : 500;
    res.status(status).json({
      ok: false,
      code,
      error: e.message || 'Failed building verified export ZIP archive.',
    });
  }
}

function handleDownloadManifest(req: express.Request, res: express.Response): void {
  const sessionId = String(req.params.sessionId || '');
  const session = getSession(sessionId);
  if (!session) {
    res.status(404).json({ ok: false, code: 'SESSION_NOT_FOUND', error: 'Save session not found.' });
    return;
  }

  const fileMap = collectExportFiles(session);
  const outResolved = path.resolve(session.outDirPath);
  const files = Array.from(fileMap.entries()).map(([relPath, absPath]) => {
    const stat = fs.existsSync(absPath) ? fs.statSync(absPath) : null;
    const isOut = absPath.startsWith(outResolved);
    return {
      name: relPath,
      size: stat?.size ?? 0,
      source: isOut ? 'patched' : 'original',
      downloadUrl: `/api/download/${sessionId}/file/${encodeURIComponent(relPath)}`,
    };
  });

  const totalBytes = files.reduce((acc, f) => acc + f.size, 0);
  res.json({ ok: true, sessionId, files, totalBytes });
}

function handleDownloadSingleFile(req: express.Request, res: express.Response): void {
  const sessionId = String(req.params.sessionId || '');
  const session = getSession(sessionId);
  if (!session) {
    res.status(404).json({ ok: false, code: 'SESSION_NOT_FOUND', error: 'Save session not found.' });
    return;
  }

  const targetFile = (req.params as Record<string, string>)[0] || req.params.fileName || '';
  const decoded = decodeURIComponent(targetFile).replace(/\\/g, '/').replace(/^\/+/, '');
  if (!decoded || decoded.includes('..')) {
    res.status(400).json({ ok: false, code: 'INVALID_FILE', error: 'Invalid file requested.' });
    return;
  }

  const fileMap = collectExportFiles(session);
  let matchedAbsPath: string | undefined;
  let matchedRelName: string = decoded;

  for (const [rel, abs] of fileMap.entries()) {
    if (rel.toLowerCase() === decoded.toLowerCase() || path.basename(rel).toLowerCase() === decoded.toLowerCase()) {
      matchedAbsPath = abs;
      matchedRelName = path.basename(rel);
      break;
    }
  }

  if (!matchedAbsPath || !fs.existsSync(matchedAbsPath)) {
    res.status(404).json({ ok: false, code: 'FILE_NOT_FOUND', error: `File '${decoded}' not found in save session.` });
    return;
  }

  const stat = fs.statSync(matchedAbsPath);
  if (stat.size === 0) {
    res.status(422).json({ ok: false, code: 'EMPTY_FILE', error: `File '${matchedRelName}' is empty (0 bytes).` });
    return;
  }
  res.setHeader('Content-Type', 'application/octet-stream');
  res.setHeader('Content-Disposition', `attachment; filename="${matchedRelName}"`);
  res.setHeader('Content-Length', String(stat.size));
  const stream = fs.createReadStream(matchedAbsPath);
  stream.on('error', (err) => {
    console.error(`[Single File Download] Error streaming ${matchedRelName}:`, err);
    if (!res.headersSent) {
      res.status(500).json({ ok: false, code: 'STREAM_ERROR', error: err.message });
    } else {
      res.destroy(err);
    }
  });
  stream.pipe(res);
}

async function handleAttachPlayers(req: express.Request, res: express.Response): Promise<void> {
  const sessionId = String(req.body?.sessionId || '');
  const session = getSession(sessionId);
  const files = (req.files as Express.Multer.File[]) ?? [];
  try {
    if (!session) {
      res.status(404).json({ ok: false, code: 'SESSION_NOT_FOUND', error: 'Active save session not found or expired.' });
      return;
    }
    if (files.length === 0) {
      res.status(400).json({ ok: false, code: 'NO_FILES', error: 'Select one or more Players/*.sav files to attach.' });
      return;
    }
    const platform: 'steam' | 'xbox' = req.body?.platform === 'xbox' ? 'xbox' : 'steam';
    const playersDir = path.join(session.dirPath, 'Players');
    fs.mkdirSync(playersDir, { recursive: true });
    for (const file of files) {
      const safeBase = path.basename(file.originalname || 'player.sav');
      const lower = safeBase.toLowerCase();
      if (lower.endsWith('.zip')) {
        const zip = new AdmZip(file.path);
        for (const entry of zip.getEntries()) {
          if (entry.isDirectory || isBackupPath(entry.entryName)) continue;
          const entryBase = path.basename(entry.entryName);
          if (!entryBase.toLowerCase().endsWith('.sav')) continue;
          const target = ROOT_SAV_NAMES.has(entryBase.toLowerCase())
            ? assertInsideDir(session.dirPath, path.join(session.dirPath, ROOT_SAV_NAMES.get(entryBase.toLowerCase())!))
            : assertInsideDir(playersDir, path.join(playersDir, entryBase));
          fs.writeFileSync(target, entry.getData());
        }
      } else if (lower.endsWith('.sav')) {
        const target = ROOT_SAV_NAMES.has(lower)
          ? assertInsideDir(session.dirPath, path.join(session.dirPath, ROOT_SAV_NAMES.get(lower)!))
          : assertInsideDir(playersDir, path.join(playersDir, safeBase));
        fs.copyFileSync(file.path, target);
      }
      fs.rmSync(file.path, { force: true });
    }
    clearOutDirSavFiles(session);
    const gpsCandidate = path.join(session.dirPath, 'GlobalPalStorage.sav');
    const args = ['load', '--dir', session.dirPath, '--platform', platform];
    if (fs.existsSync(gpsCandidate)) {
      session.globalStoragePath = gpsCandidate;
      args.push('--gps', gpsCandidate);
    } else if (session.globalStoragePath && fs.existsSync(session.globalStoragePath)) {
      args.push('--gps', session.globalStoragePath);
    }
    session.fileFingerprints = computeDirFingerprints(session.dirPath);
    persistSession(session);
    const bridgeRes = await runBridge(args);
    if (!bridgeRes.ok || !bridgeRes.world) {
      const code = bridgeRes.code ?? 'PARSE_ERROR';
      res.status(statusForErrorCode(code)).json({
        ok: false,
        code,
        error: (bridgeRes.error as string) ?? 'Failed reloading save after attaching Players/*.sav.',
        details: bridgeRes.details,
      });
      return;
    }
    const world = bridgeRes.world as Record<string, unknown>;
    const diagnostics = bridgeRes.diagnostics ?? world.diagnostics;
    res.json({
      ok: true,
      sessionId,
      backupPath: session.backupPath,
      hasDps: Boolean(world.hasDps),
      dpsFiles: Array.isArray(world.dpsFiles) ? world.dpsFiles : [],
      hasGlobalStorage: Boolean(world.hasGlobalStorage || session.globalStoragePath),
      diagnostics,
      world: enrichReturnedWorld(world, session, diagnostics),
    });
  } catch (err) {
    res.status(500).json({
      ok: false,
      code: 'PARSE_ERROR',
      error: err instanceof Error ? err.message : 'Failed attaching player save files.',
    });
  } finally {
    for (const file of files) {
      fs.rmSync(file.path, { force: true });
    }
  }
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '50mb' }));

  const saveHealthHandler = async (_req: express.Request, res: express.Response) => {
    const result = await runBridge(['check']);
    res.json(result);
  };
  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });
  const localZipPath = path.join(os.tmpdir(), 'palforge-local.zip');
  const serverBootMs = Date.now();
  let localZipBuildPromise: Promise<number> | null = null;

  const ensureLocalZipBuilt = async (): Promise<number> => {
    if (fs.existsSync(localZipPath)) {
      const existingStat = fs.statSync(localZipPath);
      if (existingStat.mtimeMs >= serverBootMs && existingStat.size > 0) {
        return existingStat.size;
      }
    }
    if (localZipBuildPromise) return localZipBuildPromise;
    localZipBuildPromise = (async () => {
      const appRoot = process.env.PALFORGE_APP_ROOT?.trim() || process.cwd();
      const excludedDirs = new Set([
        'node_modules',
        'dist',
        'dist-server',
        'release',
        '.git',
        '.aistudio',
        '__pycache__',
        'backups',
      ]);
      const excludedFiles = new Set(['.env', '.env.local']);
      const fileList: { abs: string; name: string }[] = [];
      const walk = (dir: string, relBase: string) => {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
          const rel = relBase ? `${relBase}/${entry.name}` : entry.name;
          if (entry.isDirectory()) {
            if (excludedDirs.has(entry.name)) continue;
            if (rel === 'public/assets/aistudio' || rel === 'backend/backups') continue;
            walk(path.join(dir, entry.name), rel);
          } else if (entry.isFile()) {
            if (excludedFiles.has(entry.name) || entry.name.endsWith('.pyc') || entry.name.endsWith('.pyo')) {
              continue;
            }
            fileList.push({ abs: path.join(dir, entry.name), name: `palforge/${rel}` });
          }
        }
      };
      walk(appRoot, '');
      const tmpZip = `${localZipPath}.tmp-${process.pid}-${Date.now()}`;
      await new Promise<void>((resolve, reject) => {
        const out = fs.createWriteStream(tmpZip);
        const archive = new ZipArchive({ zlib: { level: 6 } });
        out.on('close', () => resolve());
        out.on('error', (err) => reject(err));
        archive.on('error', (err: Error) => reject(err));
        archive.pipe(out);
        for (const f of fileList) {
          archive.file(f.abs, { name: f.name });
        }
        void archive.finalize();
      });
      fs.renameSync(tmpZip, localZipPath);
      return fs.statSync(localZipPath).size;
    })().finally(() => {
      localZipBuildPromise = null;
    });
    return localZipBuildPromise;
  };

  app.get('/api/download-local-zip', async (req, res) => {
    try {
      const totalSize = await ensureLocalZipBuilt();
      if (String(req.query.info || '') === '1') {
        res.json({ ok: true, size: totalSize, filename: 'palforge-local.zip' });
        return;
      }

      const rawOffset = req.query.offset;
      const rawLength = req.query.length;
      if (rawOffset !== undefined || rawLength !== undefined) {
        const offset = Math.max(0, Number(rawOffset ?? 0) || 0);
        const maxChunk = 16 * 1024 * 1024;
        const length = Math.min(maxChunk, Math.max(1, Number(rawLength ?? maxChunk) || maxChunk));
        if (offset >= totalSize) {
          res.status(416).json({ ok: false, error: 'Requested offset exceeds archive size.' });
          return;
        }
        const endInclusive = Math.min(totalSize - 1, offset + length - 1);
        const sliceSize = endInclusive - offset + 1;
        res.setHeader('Content-Type', 'application/octet-stream');
        res.setHeader('Content-Length', String(sliceSize));
        res.setHeader('Cache-Control', 'no-store');
        const stream = fs.createReadStream(localZipPath, { start: offset, end: endInclusive });
        stream.on('error', () => {
          if (!res.headersSent) res.status(500).json({ ok: false, error: 'Failed to stream zip chunk.' });
        });
        stream.pipe(res);
        return;
      }

      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Length', String(totalSize));
      res.setHeader('Content-Disposition', 'attachment; filename="palforge-local.zip"');
      const stream = fs.createReadStream(localZipPath);
      stream.on('error', () => {
        if (!res.headersSent) res.status(500).json({ ok: false, error: 'Failed to stream zip package.' });
      });
      stream.pipe(res);
    } catch (err) {
      if (!res.headersSent) {
        res.status(500).json({
          ok: false,
          error: err instanceof Error ? err.message : 'Failed to build local zip package.',
        });
      }
    }
  });
  app.get('/api/save/health', saveHealthHandler);

  app.post('/api/load', upload.array('files', 256), async (req, res) => {
    if (req.is('application/json')) {
      await handleLoadFolder(req, res);
      return;
    }
    await handleLoadUpload(req, res);
  });
  app.post('/api/save/open-folder', handleLoadFolder);
  app.post('/api/save/upload', upload.array('files', 256), handleLoadUpload);
  app.post('/api/save/attach-players', upload.array('files', 64), (req, res) => {
    void handleAttachPlayers(req, res);
  });

  app.post('/api/save', handleSaveWrite);
  app.post('/api/save/write', handleSaveWrite);

  app.get('/api/download/:sessionId', (req, res) => {
    void handleDownload(req, res);
  });
  app.get('/api/save/download/:sessionId', (req, res) => {
    void handleDownload(req, res);
  });
  app.get('/api/download/:sessionId/manifest', handleDownloadManifest);
  app.get('/api/save/download/:sessionId/manifest', handleDownloadManifest);
  app.get('/api/download/:sessionId/file/*', handleDownloadSingleFile);
  app.get('/api/save/download/:sessionId/file/*', handleDownloadSingleFile);

  app.post('/api/save/gps/import', upload.single('file'), async (req, res) => {
    const file = req.file;
    const rawPath = req.body?.filePath ? String(req.body.filePath) : null;

    try {
      let targetPath = '';
      if (file) {
        const lower = file.originalname.toLowerCase();
        if (lower.endsWith('.json')) {
          const text = fs.readFileSync(file.path, 'utf8');
          fs.rmSync(file.path, { force: true });
          const parsed = JSON.parse(text);
          const pals = Array.isArray(parsed)
            ? parsed
            : Array.isArray(parsed?.pals)
              ? parsed.pals
              : Array.isArray(parsed?.world?.pals)
                ? parsed.world.pals.filter((p: { container?: string }) => p.container === 'global')
                : null;
          if (!pals) {
            res.status(400).json({ ok: false, error: 'JSON file does not contain Global Pal entries.' });
            return;
          }
          res.json({ ok: true, pals, source: file.originalname });
          return;
        }
        targetPath = file.path;
      } else if (rawPath) {
        const resolved = path.resolve(rawPath.trim());
        if (!fs.existsSync(resolved)) {
          res.status(400).json({ ok: false, error: `File not found: ${resolved}` });
          return;
        }
        if (resolved.toLowerCase().endsWith('.json')) {
          const parsed = JSON.parse(fs.readFileSync(resolved, 'utf8'));
          const pals = Array.isArray(parsed) ? parsed : parsed?.pals ?? [];
          res.json({ ok: true, pals, source: resolved });
          return;
        }
        targetPath = resolved;
      } else {
        res.status(400).json({ ok: false, error: 'Provide a GlobalPalStorage.sav or .json file.' });
        return;
      }

      const bridgeRes = await runBridge(['load-gps', '--file', targetPath]);
      if (!bridgeRes.ok) {
        if (file) fs.rmSync(file.path, { force: true });
        res.status(400).json({ ok: false, error: bridgeRes.error ?? 'Failed parsing GlobalPalStorage.sav' });
        return;
      }

      let keptGpsPath: string | null = null;
      if (file) {
        const gpsId = crypto.randomUUID();
        const gpsDir = path.join(TEMP_ROOT, '_gps');
        fs.mkdirSync(gpsDir, { recursive: true });
        keptGpsPath = assertInsideDir(gpsDir, path.join(gpsDir, `${gpsId}.sav`));
        fs.copyFileSync(targetPath, keptGpsPath);
        fs.rmSync(file.path, { force: true });
        gpsUploadPaths.set(gpsId, keptGpsPath);
        res.json({
          ok: true,
          pals: bridgeRes.pals ?? [],
          source: file.originalname,
          gpsSessionId: gpsId,
          diagnostics: bridgeRes.diagnostics,
        });
        return;
      }

      res.json({
        ok: true,
        pals: bridgeRes.pals ?? [],
        source: rawPath,
        diagnostics: bridgeRes.diagnostics,
      });
    } catch (err) {
      if (file) fs.rmSync(file.path, { force: true });
      res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Failed importing Global Pal Storage.',
      });
    }
  });

  app.post('/api/save/gps/export', async (req, res) => {
    const pals = Array.isArray(req.body?.pals) ? req.body.pals : [];
    const sessionId = req.body?.sessionId ? String(req.body.sessionId) : null;
    const gpsSessionId = req.body?.gpsSessionId ? String(req.body.gpsSessionId) : null;
    const targetPath = req.body?.targetPath ? String(req.body.targetPath) : null;
    const session = sessionId ? getSession(sessionId) : undefined;
    const uploadedGpsPath = gpsSessionId ? getGpsUploadPath(gpsSessionId) : undefined;
    const sourceGps = targetPath || uploadedGpsPath || session?.globalStoragePath;

    if (!sourceGps || !fs.existsSync(sourceGps)) {
      res.status(400).json({
        ok: false,
        error: 'No source GlobalPalStorage.sav linked; import a GlobalPalStorage.sav or use JSON export.',
      });
      return;
    }

    const payloadPath = path.join(TEMP_ROOT, `gps-${Date.now()}.json`);
    const outPath = path.join(TEMP_ROOT, `GlobalPalStorage-${Date.now()}.sav`);
    try {
      fs.writeFileSync(payloadPath, JSON.stringify({ pals }), 'utf8');
      const writeTarget = targetPath ? path.resolve(targetPath) : outPath;
      if (targetPath && fs.existsSync(writeTarget)) {
        createBackup(writeTarget);
      }

      const bridgeRes = await runBridge([
        'save-gps',
        '--file',
        sourceGps,
        '--out',
        writeTarget,
        '--payload',
        payloadPath,
      ]);
      fs.rmSync(payloadPath, { force: true });

      if (!bridgeRes.ok) {
        res.status(400).json({ ok: false, error: bridgeRes.error ?? 'Failed writing GlobalPalStorage.sav' });
        return;
      }

      if (targetPath) {
        res.json({ ok: true, writtenPath: writeTarget });
        return;
      }

      const bytes = fs.readFileSync(outPath);
      fs.rmSync(outPath, { force: true });
      res.setHeader('Content-Type', 'application/octet-stream');
      res.setHeader('Content-Disposition', 'attachment; filename="GlobalPalStorage.sav"');
      res.send(bytes);
    } catch (err) {
      fs.rmSync(payloadPath, { force: true });
      fs.rmSync(outPath, { force: true });
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Failed exporting GlobalPalStorage.sav.',
      });
    }
  });

  // ── PalForge Tools: UID Swap, Player Transfer, Save Format Conversion ──
  const zipDirectoryToResponse = (dirPath: string, filename: string, res: express.Response) => {
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    const archive = new ZipArchive({ zlib: { level: 6 } });
    archive.on('error', (err) => {
      if (!res.headersSent) res.status(500).json({ ok: false, error: err.message });
    });
    archive.pipe(res);
    archive.directory(dirPath, false);
    void archive.finalize();
  };

  const writeUploadedFilesToDir = (files: Express.Multer.File[], relPaths: string[], destDir: string) => {
    fs.mkdirSync(destDir, { recursive: true });
    for (let i = 0; i < files.length; i++) {
      const f = files[i];
      const rel = (relPaths[i] || f.originalname || `file_${i}`).replace(/\\/g, '/').replace(/^\/+/, '');
      if (isBackupPath(rel)) continue;
      const safeRel = rel.split('/').filter((p) => p && p !== '..' && p !== '.').join('/');
      if (!safeRel) continue;
      const outPath = path.join(destDir, safeRel);
      fs.mkdirSync(path.dirname(outPath), { recursive: true });
      fs.writeFileSync(outPath, f.buffer);
    }
    normalizeRootSavCasing(destDir);
  };

  app.post('/api/integrity/scan', async (req, res) => {
    const { sessionId } = (req.body || {}) as { sessionId?: string };
    const session = sessionId ? getSession(sessionId) : undefined;
    if (!session) {
      res.status(404).json({ ok: false, error: 'Session not found.' });
      return;
    }
    try {
      const scanRes = await runBridge(['scan-integrity', '--dir', session.dirPath]);
      res.json(scanRes);
    } catch (err) {
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : 'Integrity scan failed.' });
    }
  });

  app.post('/api/integrity/fix', async (req, res) => {
    const { sessionId, actions } = (req.body || {}) as { sessionId?: string; actions?: unknown[] };
    const session = sessionId ? getSession(sessionId) : undefined;
    if (!session) {
      res.status(404).json({ ok: false, error: 'Session not found.' });
      return;
    }
    const workOut = path.join(TEMP_ROOT, `fix-${Date.now()}`);
    const payloadPath = path.join(workOut, 'fix_payload.json');
    try {
      fs.mkdirSync(workOut, { recursive: true });
      fs.writeFileSync(payloadPath, JSON.stringify({ actions: actions || [] }, null, 2), 'utf-8');

      session.backupPath = createDirectoryBackup(session.dirPath, 'integrity-fix');

      const fixRes = await runBridge([
        'fix-integrity',
        '--dir',
        session.dirPath,
        '--out',
        workOut,
        '--payload',
        payloadPath,
      ]);

      if (!fixRes.ok) {
        fs.rmSync(workOut, { recursive: true, force: true });
        res.status(400).json({ ok: false, error: fixRes.error ?? 'Integrity repair failed.' });
        return;
      }

      for (const f of fs.readdirSync(workOut)) {
        if (f.toLowerCase().endsWith('.sav')) {
          fs.copyFileSync(path.join(workOut, f), path.join(session.dirPath, f));
        }
      }
      fs.rmSync(workOut, { recursive: true, force: true });
      clearOutDirSavFiles(session);
      session.fileFingerprints = computeDirFingerprints(session.dirPath);
      persistSession(session);

      const loadArgs = ['load', '--dir', session.dirPath, '--platform', 'steam'];
      if (session.globalStoragePath && fs.existsSync(session.globalStoragePath)) {
        loadArgs.push('--gps', session.globalStoragePath);
      }
      const reloadRes = await runBridge(loadArgs);
      res.json({
        ok: true,
        fixedCount: fixRes.fixedCount ?? 0,
        world: reloadRes.ok ? enrichReturnedWorld(reloadRes.world, session, reloadRes.diagnostics) : undefined,
      });
    } catch (err) {
      fs.rmSync(workOut, { recursive: true, force: true });
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : 'Integrity repair failed.' });
    }
  });

  app.post('/api/save/commit', async (req, res) => {
    const { sessionId, changes } = (req.body || {}) as { sessionId?: string; changes?: unknown[] };
    const session = sessionId ? getSession(sessionId) : undefined;
    if (!session) {
      res.status(404).json({ ok: false, error: 'Session not found.' });
      return;
    }
    try {
      session.backupPath = createDirectoryBackup(session.dirPath, 'commit-changes');
      session.fileFingerprints = computeDirFingerprints(session.dirPath);
      persistSession(session);
      res.json({ ok: true, backupPath: session.backupPath, committedChangesCount: Array.isArray(changes) ? changes.length : 0 });
    } catch (err) {
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : 'Commit failed.' });
    }
  });

  app.post('/api/save/check-conflict', (req, res) => {
    const { sessionId } = (req.body || {}) as { sessionId?: string };
    const session = sessionId ? getSession(sessionId) : undefined;
    if (!session) {
      res.json({ ok: true, hasConflict: false, checkedAt: Date.now(), changedFiles: [] });
      return;
    }
    res.json({ ok: true, ...detectDirConflicts(session) });
  });

  app.post('/api/localdata/inspect', upload.single('file'), async (req, res) => {
    const sessionId = typeof req.body?.sessionId === 'string' ? req.body.sessionId : '';
    const session = sessionId ? getSession(sessionId) : undefined;
    const uploaded = req.file;
    const targetPath = uploaded?.path || (session ? findFileCaseInsensitive(session.dirPath, 'localdata.sav', 2) : null);
    if (!targetPath || !fs.existsSync(targetPath)) {
      res.status(404).json({ ok: false, error: 'LocalData.sav not found. Upload LocalData.sav directly or load a save containing it.' });
      return;
    }
    try {
      const ldRes = await runBridge(['inspect-localdata', '--file', targetPath]);
      if (!ldRes.ok) {
        res.status(400).json({ ok: false, error: ldRes.error ?? 'Failed inspecting LocalData.sav.' });
        return;
      }
      res.json({ ...ldRes, source: uploaded ? 'upload' : 'session' });
    } catch (err) {
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : 'LocalData inspect failed.' });
    } finally {
      if (uploaded?.path) fs.rmSync(uploaded.path, { force: true });
    }
  });

  app.post('/api/localdata/update', upload.single('file'), async (req, res) => {
    const sessionId = typeof req.body?.sessionId === 'string' ? req.body.sessionId : '';
    const session = sessionId ? getSession(sessionId) : undefined;
    const uploaded = req.file;
    const fogAction = typeof req.body?.fogAction === 'string' ? req.body.fogAction : 'keep';
    let fastTravelUpdates: Record<string, boolean> = {};
    try {
      if (typeof req.body?.fastTravelUpdates === 'string') {
        fastTravelUpdates = JSON.parse(req.body.fastTravelUpdates);
      }
    } catch {
      fastTravelUpdates = {};
    }
    const targetPath = uploaded?.path || (session ? findFileCaseInsensitive(session.dirPath, 'localdata.sav', 2) : null);
    if (!targetPath || !fs.existsSync(targetPath)) {
      res.status(404).json({ ok: false, error: 'LocalData.sav not found.' });
      return;
    }
    const workDir = path.join(TEMP_ROOT, `ld-${Date.now()}`);
    const payloadPath = path.join(workDir, 'ld_payload.json');
    const outFile = path.join(workDir, 'LocalData.sav');
    try {
      fs.mkdirSync(workDir, { recursive: true });
      fs.writeFileSync(payloadPath, JSON.stringify({ fogAction, fastTravelUpdates }), 'utf-8');
      if (session && !uploaded) {
        session.backupPath = createDirectoryBackup(session.dirPath, 'localdata-edit');
      }
      const updRes = await runBridge(['update-localdata', '--file', targetPath, '--out', outFile, '--payload', payloadPath]);
      if (!updRes.ok) {
        res.status(400).json({ ok: false, error: updRes.error ?? 'Failed updating LocalData.sav.' });
        return;
      }
      if (session && !uploaded) {
        safeInPlaceWrite(outFile, targetPath);
        clearOutDirSavFiles(session);
        session.fileFingerprints = computeDirFingerprints(session.dirPath);
        persistSession(session);
        res.json({ ...updRes, ok: true, mode: 'session', backupPath: session.backupPath });
        return;
      }
      const buf = fs.readFileSync(outFile);
      res.setHeader('Content-Type', 'application/octet-stream');
      res.setHeader('Content-Disposition', 'attachment; filename="LocalData.sav"');
      res.send(buf);
    } catch (err) {
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : 'LocalData update failed.' });
    } finally {
      if (uploaded?.path) fs.rmSync(uploaded.path, { force: true });
      fs.rmSync(workDir, { recursive: true, force: true });
    }
  });

  app.post('/api/blueprint/export', async (req, res) => {
    const { sessionId, baseId, blueprintName, author, options } = (req.body || {}) as {
      sessionId?: string;
      baseId?: string;
      blueprintName?: string;
      author?: string;
      options?: Record<string, unknown>;
    };
    const session = sessionId ? getSession(sessionId) : undefined;
    if (!session) {
      res.status(404).json({ ok: false, error: 'Load a save session before exporting a base blueprint.' });
      return;
    }
    try {
      const args = [
        'export-blueprint',
        '--dir',
        session.dirPath,
        '--base-id',
        String(baseId || ''),
        '--name',
        String(blueprintName || ''),
        '--author',
        String(author || 'PalForge'),
      ];
      if (options && typeof options === 'object') {
        args.push('--options', JSON.stringify(options));
      }
      const expRes = await runBridge(args);
      if (!expRes.ok) {
        res.status(400).json({ ok: false, error: expRes.error ?? 'Blueprint export failed.' });
        return;
      }
      res.json({ ok: true, blueprint: expRes.blueprint });
    } catch (err) {
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : 'Blueprint export failed.' });
    }
  });

  app.post('/api/blueprint/paste', async (req, res) => {
    const { sessionId, targetBaseId, newBase, blueprint, yawDeg, nudgeX, nudgeY, nudgeZ, buildOptions, world } = (req.body || {}) as {
      sessionId?: string;
      targetBaseId?: string;
      newBase?: Record<string, unknown>;
      blueprint?: unknown;
      yawDeg?: number;
      nudgeX?: number;
      nudgeY?: number;
      nudgeZ?: number;
      buildOptions?: Record<string, unknown>;
      world?: Record<string, unknown>;
    };
    const session = sessionId ? getSession(sessionId) : undefined;
    if (!session) {
      res.status(404).json({ ok: false, error: 'Load a save session before pasting a blueprint.' });
      return;
    }
    if (!blueprint || typeof blueprint !== 'object') {
      res.status(400).json({ ok: false, error: 'Invalid blueprint payload.' });
      return;
    }
    const workOut = path.join(TEMP_ROOT, `bp-${Date.now()}`);
    const payloadPath = path.join(workOut, 'blueprint_paste.json');
    try {
      fs.mkdirSync(workOut, { recursive: true });
      fs.writeFileSync(
        payloadPath,
        JSON.stringify(
          {
            targetBaseId: String(targetBaseId || ''),
            newBase: newBase ?? undefined,
            blueprint,
            yawDeg: Number(yawDeg || 0),
            nudgeX: Number(nudgeX || 0),
            nudgeY: Number(nudgeY || 0),
            nudgeZ: Number(nudgeZ || 0),
            buildOptions: buildOptions ?? undefined,
          },
          null,
          2,
        ),
        'utf-8',
      );

      // Mandatory automatic timestamped backup rotation before atomic write
      session.backupPath = createDirectoryBackup(session.dirPath, 'blueprint-paste');

      // Flush staged UI edits (moved/renamed bases, chests, pals, players) before pasting
      if (world && typeof world === 'object' && Array.isArray(world.guilds) && Array.isArray(world.players)) {
        const preSaveOut = path.join(workOut, 'presave');
        const preSavePayload = path.join(workOut, 'presave_payload.json');
        fs.mkdirSync(preSaveOut, { recursive: true });
        fs.writeFileSync(preSavePayload, JSON.stringify({ world }), 'utf-8');
        const preSaveRes = await runBridge([
          'save',
          '--dir',
          session.dirPath,
          '--out',
          preSaveOut,
          '--payload',
          preSavePayload,
        ]);
        if (!preSaveRes.ok) {
          fs.rmSync(workOut, { recursive: true, force: true });
          res.status(400).json({ ok: false, error: preSaveRes.error ?? 'Failed saving pending world edits before blueprint paste.' });
          return;
        }
        for (const entry of fs.readdirSync(preSaveOut, { withFileTypes: true })) {
          const srcEntry = path.join(preSaveOut, entry.name);
          if (entry.isFile() && entry.name.toLowerCase().endsWith('.sav')) {
            safeInPlaceWrite(srcEntry, path.join(session.dirPath, entry.name));
          } else if (entry.isDirectory() && entry.name.toLowerCase() === 'players') {
            const pDest = path.join(session.dirPath, 'Players');
            fs.mkdirSync(pDest, { recursive: true });
            for (const pf of fs.readdirSync(srcEntry, { withFileTypes: true })) {
              if (pf.isFile() && pf.name.toLowerCase().endsWith('.sav')) {
                safeInPlaceWrite(path.join(srcEntry, pf.name), path.join(pDest, pf.name));
              }
            }
          }
        }
        fs.rmSync(preSaveOut, { recursive: true, force: true });
        fs.rmSync(preSavePayload, { force: true });
      }

      const pasteRes = await runBridge([
        'paste-blueprint',
        '--dir',
        session.dirPath,
        '--out',
        workOut,
        '--payload',
        payloadPath,
      ]);
      if (!pasteRes.ok) {
        fs.rmSync(workOut, { recursive: true, force: true });
        res.status(400).json({ ok: false, error: pasteRes.error ?? 'Blueprint paste failed.' });
        return;
      }

      for (const f of fs.readdirSync(workOut)) {
        if (f.toLowerCase().endsWith('.sav')) {
          const srcTmp = path.join(workOut, f);
          const dst = path.join(session.dirPath, f);
          safeInPlaceWrite(srcTmp, dst);
        }
      }
      fs.rmSync(workOut, { recursive: true, force: true });
      clearOutDirSavFiles(session);
      session.fileFingerprints = computeDirFingerprints(session.dirPath);
      persistSession(session);

      const platformArg = world && typeof world.platform === 'string' && world.platform === 'xbox' ? 'xbox' : 'steam';
      const loadArgs = ['load', '--dir', session.dirPath, '--platform', platformArg];
      if (session.globalStoragePath && fs.existsSync(session.globalStoragePath)) {
        loadArgs.push('--gps', session.globalStoragePath);
      }
      const reloadRes = await runBridge(loadArgs);
      res.json({
        ok: true,
        backupPath: session.backupPath,
        pastedCount: pasteRes.pastedCount ?? 0,
        requestedCount: pasteRes.requestedCount ?? 0,
        regeneratedGuids: pasteRes.regeneratedGuids ?? 0,
        skippedUnknownCount: pasteRes.skippedUnknownCount ?? 0,
        world: reloadRes.ok ? enrichReturnedWorld(reloadRes.world, session, reloadRes.diagnostics) : undefined,
      });
    } catch (err) {
      fs.rmSync(workOut, { recursive: true, force: true });
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : 'Blueprint paste failed.' });
    }
  });

  const runSessionMutation = async (
    sessionId: string | undefined,
    backupLabel: string,
    bridgeCmd: 'add-player' | 'delete-player' | 'merge-player' | 'change-player-uid',
    payload: Record<string, unknown>,
    res: express.Response,
  ) => {
    const session = sessionId ? getSession(sessionId) : undefined;
    if (!session) {
      res.status(400).json({ ok: false, error: 'Load a save session before modifying players.' });
      return;
    }
    const stamp = `${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
    const workOut = path.join(TEMP_ROOT, `${bridgeCmd}-${stamp}`);
    const payloadFile = path.join(TEMP_ROOT, `${bridgeCmd}-${stamp}.json`);
    try {
      session.backupPath = createDirectoryBackup(session.dirPath, backupLabel);
      fs.writeFileSync(payloadFile, JSON.stringify(payload), 'utf8');
      const cmdRes = await runBridge([
        bridgeCmd,
        '--dir',
        session.dirPath,
        '--out',
        workOut,
        '--payload',
        payloadFile,
      ]);
      if (!cmdRes.ok) {
        fs.rmSync(workOut, { recursive: true, force: true });
        res.status(400).json({ ok: false, error: cmdRes.error ?? `${bridgeCmd} failed.` });
        return;
      }
      fs.rmSync(session.dirPath, { recursive: true, force: true });
      fs.renameSync(workOut, session.dirPath);
      clearOutDirSavFiles(session);
      session.fileFingerprints = computeDirFingerprints(session.dirPath);
      persistSession(session);
      const loadArgs = ['load', '--dir', session.dirPath, '--platform', 'steam'];
      if (session.globalStoragePath && fs.existsSync(session.globalStoragePath)) {
        loadArgs.push('--gps', session.globalStoragePath);
      }
      const reloadRes = await runBridge(loadArgs);
      const worldObj = reloadRes.ok
        ? enrichReturnedWorld(reloadRes.world, session, reloadRes.diagnostics)
        : undefined;
      res.json({
        ...cmdRes,
        ok: true,
        backupPath: session.backupPath,
        world: worldObj,
      });
    } catch (err) {
      fs.rmSync(workOut, { recursive: true, force: true });
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : `${bridgeCmd} failed.` });
    } finally {
      fs.rmSync(payloadFile, { force: true });
    }
  };

  app.post('/api/players/add', async (req, res) => {
    const body = (req.body || {}) as Record<string, unknown>;
    await runSessionMutation(
      typeof body.sessionId === 'string' ? body.sessionId : undefined,
      'add-player',
      'add-player',
      body,
      res,
    );
  });

  app.post('/api/players/delete', async (req, res) => {
    const body = (req.body || {}) as Record<string, unknown>;
    await runSessionMutation(
      typeof body.sessionId === 'string' ? body.sessionId : undefined,
      'delete-player',
      'delete-player',
      body,
      res,
    );
  });

  app.post('/api/players/merge', async (req, res) => {
    const body = (req.body || {}) as Record<string, unknown>;
    await runSessionMutation(
      typeof body.sessionId === 'string' ? body.sessionId : undefined,
      'merge-player',
      'merge-player',
      body,
      res,
    );
  });

  app.post('/api/players/change-uid', async (req, res) => {
    const body = (req.body || {}) as Record<string, unknown>;
    await runSessionMutation(
      typeof body.sessionId === 'string' ? body.sessionId : undefined,
      'change-player-uid',
      'change-player-uid',
      body,
      res,
    );
  });

  app.post('/api/tools/swap-uid', async (req, res) => {
    const { sessionId, uidA, uidB } = (req.body || {}) as {
      sessionId?: string;
      uidA?: string;
      uidB?: string;
    };
    const session = sessionId ? getSession(sessionId) : undefined;
    if (!session) {
      res.status(400).json({ ok: false, error: 'Load a save session before swapping player UIDs.' });
      return;
    }
    if (!uidA || !uidB || uidA.toLowerCase() === uidB.toLowerCase()) {
      res.status(400).json({ ok: false, error: 'Select two distinct player UIDs to swap.' });
      return;
    }
    const workOut = path.join(TEMP_ROOT, `swap-${Date.now()}`);
    try {
      session.backupPath = createDirectoryBackup(session.dirPath, 'swap-uid');
      const swapRes = await runBridge([
        'swap-uid',
        '--dir',
        session.dirPath,
        '--out',
        workOut,
        '--uid-a',
        uidA,
        '--uid-b',
        uidB,
      ]);
      if (!swapRes.ok) {
        fs.rmSync(workOut, { recursive: true, force: true });
        res.status(400).json({ ok: false, error: swapRes.error ?? 'UID swap failed.' });
        return;
      }
      // Replace session source dir with swapped output and reload world
      fs.rmSync(session.dirPath, { recursive: true, force: true });
      fs.renameSync(workOut, session.dirPath);
      clearOutDirSavFiles(session);
      session.fileFingerprints = computeDirFingerprints(session.dirPath);
      persistSession(session);
      const loadArgs = ['load', '--dir', session.dirPath, '--platform', 'steam'];
      if (session.globalStoragePath && fs.existsSync(session.globalStoragePath)) {
        loadArgs.push('--gps', session.globalStoragePath);
      }
      const reloadRes = await runBridge(loadArgs);
      const worldObj = reloadRes.ok
        ? enrichReturnedWorld(reloadRes.world, session, reloadRes.diagnostics)
        : undefined;
      res.json({
        ok: true,
        backupPath: session.backupPath,
        swappedCounts: swapRes.swappedCounts ?? {},
        world: worldObj,
      });
    } catch (err) {
      fs.rmSync(workOut, { recursive: true, force: true });
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : 'UID swap failed.' });
    }
  });

  app.post(
    '/api/tools/transfer-player',
    upload.fields([
      { name: 'sourceFiles', maxCount: 256 },
      { name: 'targetFiles', maxCount: 256 },
    ]),
    async (req, res) => {
      const filesMap = (req.files || {}) as Record<string, Express.Multer.File[]>;
      const sourceFiles = filesMap.sourceFiles || [];
      const targetFiles = filesMap.targetFiles || [];
      const body = (req.body || {}) as Record<string, string | string[]>;
      const srcPaths = Array.isArray(body.sourcePaths) ? body.sourcePaths : body.sourcePaths ? [body.sourcePaths] : [];
      const tgtPaths = Array.isArray(body.targetPaths) ? body.targetPaths : body.targetPaths ? [body.targetPaths] : [];
      const sessionId = typeof body.sessionId === 'string' ? body.sessionId : '';
      const sourcePlayerUid = typeof body.sourcePlayerUid === 'string' ? body.sourcePlayerUid : '';
      const targetPlayerUid = typeof body.targetPlayerUid === 'string' ? body.targetPlayerUid : '';

      const workId = `transfer-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
      const srcDir = path.join(TEMP_ROOT, `${workId}-src`);
      const tgtDir = path.join(TEMP_ROOT, `${workId}-tgt`);
      const outDir = path.join(TEMP_ROOT, `${workId}-out`);
      const payloadFile = path.join(TEMP_ROOT, `${workId}.json`);
      let cleanTgt = false;

      try {
        if (sourceFiles.length === 0) {
          res.status(400).json({ ok: false, error: 'Upload source save files first.' });
          return;
        }
        writeUploadedFilesToDir(sourceFiles, srcPaths, srcDir);
        const levelSrc = findFileCaseInsensitive(srcDir, 'level.sav');
        const actualSrcDir = levelSrc ? path.dirname(levelSrc) : srcDir;

        let actualTgtDir = '';
        const sessionForTgt = sessionId ? getSession(sessionId) : undefined;
        if (targetFiles.length > 0) {
          writeUploadedFilesToDir(targetFiles, tgtPaths, tgtDir);
          cleanTgt = true;
          const levelTgt = findFileCaseInsensitive(tgtDir, 'level.sav');
          actualTgtDir = levelTgt ? path.dirname(levelTgt) : tgtDir;
        } else if (sessionForTgt) {
          actualTgtDir = sessionForTgt.dirPath;
        } else {
          res.status(400).json({ ok: false, error: 'Upload a target save or load a save in the editor first.' });
          return;
        }

        fs.writeFileSync(
          payloadFile,
          JSON.stringify({
            sourcePlayerUid,
            targetPlayerUid: targetPlayerUid || sourcePlayerUid,
            transferCharacter: body.transferCharacter !== 'false',
            transferInventory: body.transferInventory !== 'false',
            transferPals: body.transferPals !== 'false',
            transferTech: body.transferTech !== 'false',
            transferAppearance: body.transferAppearance !== 'false',
          }),
          'utf8',
        );

        const transferRes = await runBridge([
          'transfer-player',
          '--source',
          actualSrcDir,
          '--target',
          actualTgtDir,
          '--out',
          outDir,
          '--payload',
          payloadFile,
        ]);

        if (!transferRes.ok) {
          res.status(400).json({ ok: false, error: transferRes.error ?? 'Player transfer failed.' });
          return;
        }

        zipDirectoryToResponse(outDir, 'palforge-transferred-save.zip', res);
        res.on('finish', () => {
          fs.rmSync(srcDir, { recursive: true, force: true });
          if (cleanTgt) fs.rmSync(tgtDir, { recursive: true, force: true });
          fs.rmSync(outDir, { recursive: true, force: true });
          fs.rmSync(payloadFile, { force: true });
        });
      } catch (err) {
        fs.rmSync(srcDir, { recursive: true, force: true });
        if (cleanTgt) fs.rmSync(tgtDir, { recursive: true, force: true });
        fs.rmSync(outDir, { recursive: true, force: true });
        fs.rmSync(payloadFile, { force: true });
        res.status(500).json({ ok: false, error: err instanceof Error ? err.message : 'Player transfer failed.' });
      }
    },
  );

  app.post('/api/tools/convert-save', upload.array('files', 256), async (req, res) => {
    const body = (req.body || {}) as Record<string, string | string[]>;
    const targetFormat = body.targetFormat === 'gamepass' ? 'gamepass' : 'steam';
    const sessionId = typeof body.sessionId === 'string' ? body.sessionId : '';
    const files = (req.files as Express.Multer.File[]) || [];
    const relPaths = Array.isArray(body.relativePaths) ? body.relativePaths : body.relativePaths ? [body.relativePaths] : [];

    const workId = `convert-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
    const inDir = path.join(TEMP_ROOT, `${workId}-in`);
    const outDir = path.join(TEMP_ROOT, `${workId}-out`);
    let cleanIn = false;

    try {
      let actualInDir = '';
      const sessionForConvert = sessionId ? getSession(sessionId) : undefined;
      if (files.length > 0) {
        writeUploadedFilesToDir(files, relPaths, inDir);
        cleanIn = true;
        const foundLevel = findFileCaseInsensitive(inDir, 'level.sav');
        actualInDir = foundLevel ? path.dirname(foundLevel) : inDir;
      } else if (sessionForConvert) {
        actualInDir = sessionForConvert.dirPath;
      } else {
        res.status(400).json({ ok: false, error: 'Upload save files or open a save in the editor first.' });
        return;
      }

      const convRes = await runBridge([
        'convert-save',
        '--dir',
        actualInDir,
        '--out',
        outDir,
        '--target-format',
        targetFormat,
      ]);
      if (!convRes.ok) {
        res.status(400).json({ ok: false, error: convRes.error ?? 'Save format conversion failed.' });
        return;
      }

      zipDirectoryToResponse(outDir, `palforge-${targetFormat}-save.zip`, res);
      res.on('finish', () => {
        if (cleanIn) fs.rmSync(inDir, { recursive: true, force: true });
        fs.rmSync(outDir, { recursive: true, force: true });
      });
    } catch (err) {
      if (cleanIn) fs.rmSync(inDir, { recursive: true, force: true });
      fs.rmSync(outDir, { recursive: true, force: true });
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : 'Save format conversion failed.' });
    }
  });

  app.use((err: unknown, req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (req.path.startsWith('/api/')) {
      const message = err instanceof Error ? err.message : 'Unexpected server error.';
      res.status(400).json({ ok: false, error: message });
      return;
    }
    next(err);
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distIndex = path.join(DIST_DIR, 'index.html');
    if (!fs.existsSync(distIndex)) {
      console.error(`Missing production build at ${distIndex}. Run "npm run build" first, then "npm start".`);
      process.exit(1);
    }
    app.use(express.static(DIST_DIR));
    app.get('*', (_req, res) => {
      res.sendFile(distIndex);
    });
  }

  app.listen(PORT, HOST, () => {
    console.log(`PalForge Save Editor server running on http://${HOST}:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
