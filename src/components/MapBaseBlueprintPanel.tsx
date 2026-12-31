/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  Box,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ClipboardPaste,
  Copy,
  Crosshair,
  Download,
  FolderOpen,
  Loader2,
  MapPin,
  Move,
  Pencil,
  RotateCcw,
  RotateCw,
  Search,
  Shield,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { exportBaseBlueprint, pasteBaseBlueprint } from '../api/saveApi';
import type {
  BaseBlueprint,
  BlueprintBuildOptions,
  BlueprintCopyOptions,
  BlueprintPreset,
} from '../types/blueprint';
import type { WorldSaveState } from '../types/palstudio';
import {
  applyBlueprintExtrasToWorld,
  BLUEPRINT_BUILD_SAFEGUARD_DEFS,
  BLUEPRINT_COPY_OPTION_DEFS,
  BLUEPRINT_PRESET_OPTIONS,
  buildBlueprintFromGuildBase,
  buildOptionsFromCopyOptions,
  DEFAULT_BASE_RADIUS_CM,
  DEFAULT_BLUEPRINT_BUILD_OPTIONS,
  DEFAULT_CONFIGURED_OPTIONS,
  enrichBlueprintFromWorld,
  filterBlueprintForBuild,
  filterBlueprintForCopy,
  generateGuid,
  parseAndSanitizeBlueprint,
  parseBlueprintBundleOrSingle,
  regenerateBlueprintGuids,
  transformAndCheckBlueprint,
} from '../utils/blueprintEngine';
import { safeLocalStorageGetJson, safeLocalStorageSetJson } from '../utils/storageQuota';
import { deleteBaseFromWorld } from '../utils/worldOps';
import { BasePreview3DModal } from './BasePreview3DModal';
import { BlueprintPreview3D } from './BlueprintPreview3D';

export type BlueprintPanelTab = 'actions' | 'export' | 'import' | 'move';
export type ExportPreset = BlueprintPreset;
export type ExportBlueprintOptions = BlueprintCopyOptions;

export interface MapBaseInfo {
  id: string;
  baseId: string;
  name: string;
  guildId: string;
  guildName: string;
  region: string;
  wx: number;
  wy: number;
  wz: number;
  gameX: number;
  gameY: number;
  level: number;
  workerSlots: number;
  baseIndex: number;
  storageCount: number;
}

export interface PlacementRequest {
  wx: number;
  wy: number;
  wz: number;
  gameX: number;
  gameY: number;
  yawDeg: number;
  label: string;
}

export interface LibraryBlueprintItem {
  id: string;
  name: string;
  savedAt: number;
  preset: ExportPreset;
  sourceBaseName?: string;
  itemCount: number;
  blueprint: BaseBlueprint;
}

const LIBRARY_STORAGE_KEY = 'palforge:blueprint_library';

const PRESET_LABELS: Record<BlueprintPreset, { short: string; hint: string }> = {
  blueprint: { short: 'Structure Only', hint: 'Architecture & empty shells only' },
  configured: { short: 'Configured', hint: 'Structures, recipes, condition & locks' },
  full: { short: 'Full Migration', hint: 'Everything incl. chests, Pals, DPS & Lab' },
};

function loadLibrary(): LibraryBlueprintItem[] {
  const parsed = safeLocalStorageGetJson<unknown>(LIBRARY_STORAGE_KEY, []);
  return Array.isArray(parsed) ? (parsed as LibraryBlueprintItem[]) : [];
}

function saveLibrary(items: LibraryBlueprintItem[]): { ok: boolean; error?: string } {
  const res = safeLocalStorageSetJson(LIBRARY_STORAGE_KEY, items.slice(0, 30));
  return { ok: res.ok, error: res.error };
}

function triggerJsonDownload(obj: unknown, filename: string) {
  const blob = new Blob([JSON.stringify(obj, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

interface MapBaseBlueprintPanelProps {
  world: WorldSaveState | null;
  allBases: MapBaseInfo[];
  selectedBase: MapBaseInfo | null;
  activeTab: BlueprintPanelTab;
  readOnlyMode?: boolean;
  pickTarget: PlacementRequest | null;
  isPickingOnMap: boolean;
  onChangeTab: (tab: BlueprintPanelTab) => void;
  onSelectBase: (baseId: string) => void;
  onTogglePickOnMap: (active: boolean) => void;
  onUpdatePickTarget: (next: PlacementRequest) => void;
  onFocusCoords: (wx: number, wy: number, zoom?: number) => void;
  onUpdateWorld?: (updater: (prev: WorldSaveState) => WorldSaveState) => void;
  onOpenGuild?: () => void;
  onNotify?: (msg: string) => void;
  onClose: () => void;
  worldToGame: (wx: number, wy: number) => { x: number; y: number };
  gameToWorld: (gx: number, gy: number) => { wx: number; wy: number };
}

export function MapBaseBlueprintPanel({
  world,
  allBases,
  selectedBase,
  activeTab,
  readOnlyMode = false,
  pickTarget,
  isPickingOnMap,
  onChangeTab,
  onSelectBase,
  onTogglePickOnMap,
  onUpdatePickTarget,
  onFocusCoords,
  onUpdateWorld,
  onOpenGuild,
  onNotify,
  onClose,
  worldToGame,
  gameToWorld,
}: MapBaseBlueprintPanelProps) {
  const notify = (msg: string) => onNotify?.(msg);

  // Saved blueprint library
  const [library, setLibrary] = useState<LibraryBlueprintItem[]>(() => loadLibrary());
  const [librarySearch, setLibrarySearch] = useState('');
  const [selectedLibraryId, setSelectedLibraryId] = useState<string>('');
  const [editingLibraryId, setEditingLibraryId] = useState<string | null>(null);
  const [editingLibraryName, setEditingLibraryName] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Embedded 3D / 2D preview state for import tab & full 3D modal trigger
  const [previewModalTarget, setPreviewModalTarget] = useState<'base' | 'import' | null>(null);
  const [importPreviewMode, setImportPreviewMode] = useState<'3d' | '2d'>('2d');
  const [selectedBaseBp, setSelectedBaseBp] = useState<BaseBlueprint | null>(null);
  const [selectedBaseBpLoading, setSelectedBaseBpLoading] = useState(false);
  const [selectedBaseBpError, setSelectedBaseBpError] = useState<string | null>(null);
  const basePreviewCacheRef = useRef<Record<string, BaseBlueprint>>({});

  // Invalidate cached 3D base blueprints whenever the world state mutates
  useEffect(() => {
    basePreviewCacheRef.current = {};
  }, [world]);

  // Export / Copy tab state (defaults to 'configured' preset)
  const [exportName, setExportName] = useState('');
  const [exportPreset, setExportPreset] = useState<ExportPreset>('configured');
  const [showAdvanced, setShowAdvanced] = useState(true);
  const [exportOptions, setExportOptions] = useState<BlueprintCopyOptions>({
    ...DEFAULT_CONFIGURED_OPTIONS,
  });
  const [saveToLibraryDest, setSaveToLibraryDest] = useState(true);
  const [exportToFileDest, setExportToFileDest] = useState(false);
  const [exportBusy, setExportBusy] = useState(false);
  const [exportStatus, setExportStatus] = useState<string | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);

  // Import / Paste / Build tab state
  const [loadedBp, setLoadedBp] = useState<BaseBlueprint | null>(null);
  const [buildOptions, setBuildOptions] = useState<BlueprintBuildOptions>({
    ...DEFAULT_BLUEPRINT_BUILD_OPTIONS,
  });
  const [showBuildOptions, setShowBuildOptions] = useState(true);
  const [pasteMode, setPasteMode] = useState<'new_base' | 'existing_base'>('new_base');
  const [targetGuildId, setTargetGuildId] = useState<string>(world?.guilds[0]?.id ?? '');
  const [targetBaseId, setTargetBaseId] = useState<string>(selectedBase?.baseId ?? allBases[0]?.baseId ?? '');
  const [newBaseName, setNewBaseName] = useState('');
  const [yawDeg, setYawDeg] = useState(0);
  const [nudgeZ, setNudgeZ] = useState(0);
  const [pasteBusy, setPasteBusy] = useState(false);
  const [pasteMsg, setPasteMsg] = useState<string | null>(null);
  const [pasteErr, setPasteErr] = useState<string | null>(null);
  const [rawJsonOpen, setRawJsonOpen] = useState(false);
  const [rawJsonText, setRawJsonText] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);

  // Manual coord inputs for Move / New Base placement
  const [coordXInput, setCoordXInput] = useState('');
  const [coordYInput, setCoordYInput] = useState('');
  const [coordZInput, setCoordZInput] = useState('');
  const [confirmDeleteBase, setConfirmDeleteBase] = useState(false);
  const [deleteWorkerAction, setDeleteWorkerAction] = useState<'palbox' | 'delete'>('palbox');

  // Keep export name synced when selectedBase changes
  useEffect(() => {
    if (selectedBase) {
      setExportName((prev) => (prev ? prev : `${selectedBase.name}`));
      setTargetBaseId(selectedBase.baseId);
      setTargetGuildId(selectedBase.guildId);
    }
  }, [selectedBase]);

  // Reset export name when switching directly to export for a different base
  const prevBaseIdRef = useRef<string | null>(null);
  useEffect(() => {
    if (selectedBase && prevBaseIdRef.current !== selectedBase.baseId) {
      prevBaseIdRef.current = selectedBase.baseId;
      setExportName(selectedBase.name);
      setNewBaseName(`${selectedBase.name} (Copy)`);
    }
  }, [selectedBase]);

  useEffect(() => {
    if (!targetGuildId && world?.guilds[0]?.id) {
      setTargetGuildId(world.guilds[0].id);
    }
  }, [world, targetGuildId]);

  useEffect(() => {
    if (pickTarget) {
      setCoordXInput(String(pickTarget.gameX));
      setCoordYInput(String(pickTarget.gameY));
      setCoordZInput(String(Math.round(pickTarget.wz)));
    } else if (selectedBase) {
      setCoordXInput(String(selectedBase.gameX));
      setCoordYInput(String(selectedBase.gameY));
      setCoordZInput(String(Math.round(selectedBase.wz)));
    }
  }, [pickTarget, selectedBase]);

  const applyPreset = (preset: ExportPreset) => {
    setExportPreset(preset);
    setExportOptions({ ...BLUEPRINT_PRESET_OPTIONS[preset] });
  };

  const toggleOption = (key: keyof BlueprintCopyOptions) => {
    setExportOptions((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const toggleBuildOption = (key: keyof BlueprintBuildOptions) => {
    setBuildOptions((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const selectLoadedBlueprint = (bp: BaseBlueprint, libraryId = '') => {
    setLoadedBp(bp);
    setSelectedLibraryId(libraryId);
    setBuildOptions((prev) => buildOptionsFromCopyOptions(bp, prev));
    setNewBaseName(`${bp.blueprintName} (Copy)`);
  };

  const buildCurrentBlueprint = async (
    base: MapBaseInfo,
    name: string,
    opts: BlueprintCopyOptions,
    preset: ExportPreset,
  ): Promise<BaseBlueprint> => {
    const guildBase =
      world?.guilds
        .flatMap((g) => g.bases)
        .find((b) => (b.baseId || b.id) === base.baseId) ?? null;

    let bp: BaseBlueprint;

    if (world?.sessionId) {
      const res = await exportBaseBlueprint({
        sessionId: world.sessionId,
        baseId: base.baseId,
        blueprintName: name,
        author: 'PalForge',
        options: opts as unknown as Record<string, unknown>,
      });
      if (!res.ok) {
        throw new Error(res.error || `Failed to extract structures for "${base.name}".`);
      }
      const parsed = parseAndSanitizeBlueprint(res.blueprint);
      if (!parsed.ok) {
        throw new Error(parsed.error || `Extracted blueprint for "${base.name}" was invalid.`);
      }
      bp = { ...parsed.blueprint };
    } else {
      bp = {
        ...buildBlueprintFromGuildBase(
          name,
          { x: base.wx, y: base.wy, z: base.wz },
          (guildBase?.storageContainers ?? []).map((sc) => ({
            key: sc.key,
            label: sc.label,
            slotCount: sc.slotCount,
            items: sc.slots?.map((s) => ({
              slotIndex: s.slotIndex,
              itemId: s.itemId,
              quantity: s.quantity,
            })),
          })),
        ),
        isSyntheticFallback: true,
        extractionWarning:
          'Offline preview only — load a save folder on the server to extract real base structures and chests.',
      };
    }

    if (world) {
      bp = enrichBlueprintFromWorld(bp, world, {
        baseId: base.baseId,
        baseIndex: base.baseIndex,
        guildId: base.guildId,
        name: base.name,
      });
    }

    bp.blueprintName = name;
    return filterBlueprintForCopy(bp, opts, preset);
  };

  const addBlueprintToLibrary = (
    bp: BaseBlueprint,
    preset: ExportPreset,
  ): LibraryBlueprintItem => {
    const item: LibraryBlueprintItem = {
      id: generateGuid(),
      name: bp.blueprintName,
      savedAt: Date.now(),
      preset,
      sourceBaseName: bp.sourceBaseName,
      itemCount:
        bp.structures.length + bp.workstations.length + (bp.storageGroups?.length ?? 0),
      blueprint: bp,
    };
    const next = [item, ...library].slice(0, 30);
    setLibrary(next);
    const saved = saveLibrary(next);
    if (!saved.ok && saved.error) {
      notify(saved.error);
      setExportError(saved.error);
    }
    return item;
  };

  const handleQuickCopyBase = async () => {
    if (!selectedBase) return;
    setExportBusy(true);
    setExportError(null);
    setPasteErr(null);
    try {
      const bp = await buildCurrentBlueprint(
        selectedBase,
        `${selectedBase.name} (Copy)`,
        exportOptions,
        exportPreset,
      );
      let libId = '';
      if (!bp.isSyntheticFallback) {
        libId = addBlueprintToLibrary(bp, exportPreset).id;
      }
      selectLoadedBlueprint(bp, libId);
      try {
        await navigator.clipboard.writeText(JSON.stringify(bp, null, 2));
      } catch {
        // Clipboard permission optional
      }
      setCopiedId(selectedBase.baseId);
      setTimeout(() => setCopiedId(null), 1800);
      if (bp.isSyntheticFallback) {
        notify(bp.extractionWarning || `Preview-only copy created for "${selectedBase.name}".`);
        setPasteErr(bp.extractionWarning || 'Preview-only blueprint — live structure extraction unavailable.');
      } else {
        notify(`Copied "${selectedBase.name}" (${PRESET_LABELS[exportPreset].short}) to library & clipboard.`);
      }
      onChangeTab('import');
      onTogglePickOnMap(true);
    } catch (err) {
      const msg = err instanceof Error ? err.message : `Failed to copy "${selectedBase.name}".`;
      setExportError(msg);
      setPasteErr(msg);
      notify(msg);
    } finally {
      setExportBusy(false);
    }
  };

  const handleExportSubmit = async () => {
    if (!selectedBase) {
      setExportError('Select a base on the map first.');
      return;
    }
    if (!saveToLibraryDest && !exportToFileDest) {
      setExportError('Select at least one destination (Save to library or Export to file).');
      return;
    }
    setExportBusy(true);
    setExportError(null);
    setExportStatus(null);
    try {
      const finalName = exportName.trim() || `${selectedBase.name} Blueprint`;
      const bp = await buildCurrentBlueprint(selectedBase, finalName, exportOptions, exportPreset);
      let libId = '';
      if (saveToLibraryDest && !bp.isSyntheticFallback) {
        libId = addBlueprintToLibrary(bp, exportPreset).id;
      }
      if (exportToFileDest && !bp.isSyntheticFallback) {
        const filename = `${finalName.replace(/[^a-z0-9_-]+/gi, '_').toLowerCase() || 'base'}.blueprint.json`;
        triggerJsonDownload(bp, filename);
      }
      selectLoadedBlueprint(bp, libId);
      setNewBaseName(`${finalName} (Copy)`);
      if (bp.isSyntheticFallback) {
        setExportError(
          bp.extractionWarning || 'Cannot save a preview-only fallback blueprint to the library.',
        );
        notify(bp.extractionWarning || 'Structure extraction requires an active server session.');
      } else {
        const destLabel =
          saveToLibraryDest && exportToFileDest
            ? 'library & downloaded file'
            : saveToLibraryDest
              ? 'library'
              : 'downloaded file';
        setExportStatus(`Exported "${finalName}" to ${destLabel}.`);
        notify(`Exported blueprint "${finalName}" (${PRESET_LABELS[exportPreset].short}).`);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Export failed.';
      setExportError(msg);
      notify(msg);
    } finally {
      setExportBusy(false);
    }
  };

  const handleImportFile = async (file: File | undefined) => {
    if (!file) return;
    setPasteErr(null);
    setPasteMsg(null);
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const result = parseBlueprintBundleOrSingle(parsed);
      if (!result.ok) {
        setPasteErr(result.error);
        return;
      }
      if (result.kind === 'library') {
        const imported: LibraryBlueprintItem[] = result.entries.map((entry) => ({
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          name: entry.name,
          savedAt: Date.now(),
          preset: entry.blueprint.exportPreset ?? 'configured',
          sourceBaseName: entry.sourceBaseName,
          itemCount:
            entry.blueprint.structures.length +
            entry.blueprint.workstations.length +
            (entry.blueprint.storageGroups?.length ?? 0),
          blueprint: entry.blueprint,
        }));
        const next = [...imported, ...library].slice(0, 30);
        setLibrary(next);
        const saved = saveLibrary(next);
        if (!saved.ok && saved.error) {
          setPasteErr(saved.error);
          notify(saved.error);
          return;
        }
        setPasteMsg(`Imported ${imported.length} blueprint${imported.length === 1 ? '' : 's'} into your library.`);
        notify(`Imported ${imported.length} blueprint${imported.length === 1 ? '' : 's'} into library.`);
        return;
      }
      const bp = result.blueprint;
      const savedItem = addBlueprintToLibrary(bp, bp.exportPreset ?? 'configured');
      selectLoadedBlueprint(bp, savedItem.id);
      setNewBaseName(bp.blueprintName);
      setYawDeg(0);
      setNudgeZ(0);
      setPasteMsg(`Loaded "${bp.blueprintName}" — click anywhere on the map to place it.`);
      onTogglePickOnMap(true);
    } catch (err) {
      setPasteErr(err instanceof Error ? err.message : 'Could not parse JSON file.');
    }
  };

  const handleLoadRawJson = () => {
    setPasteErr(null);
    setPasteMsg(null);
    try {
      const parsed = JSON.parse(rawJsonText);
      const result = parseBlueprintBundleOrSingle(parsed);
      if (!result.ok) {
        setPasteErr(result.error);
        return;
      }
      if (result.kind === 'library') {
        const imported: LibraryBlueprintItem[] = result.entries.map((entry) => ({
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          name: entry.name,
          savedAt: Date.now(),
          preset: entry.blueprint.exportPreset ?? 'configured',
          sourceBaseName: entry.sourceBaseName,
          itemCount:
            entry.blueprint.structures.length +
            entry.blueprint.workstations.length +
            (entry.blueprint.storageGroups?.length ?? 0),
          blueprint: entry.blueprint,
        }));
        const next = [...imported, ...library].slice(0, 30);
        setLibrary(next);
        const saved = saveLibrary(next);
        if (!saved.ok && saved.error) {
          setPasteErr(saved.error);
          notify(saved.error);
          return;
        }
        setRawJsonOpen(false);
        setRawJsonText('');
        setPasteMsg(`Imported ${imported.length} blueprint${imported.length === 1 ? '' : 's'} from library JSON.`);
        notify(`Imported ${imported.length} blueprint${imported.length === 1 ? '' : 's'} from library JSON.`);
        return;
      }
      const bp = result.blueprint;
      const savedItem = addBlueprintToLibrary(bp, bp.exportPreset ?? 'configured');
      selectLoadedBlueprint(bp, savedItem.id);
      setNewBaseName(bp.blueprintName);
      setRawJsonOpen(false);
      setRawJsonText('');
      setPasteMsg(`Imported "${bp.blueprintName}" from JSON.`);
      onTogglePickOnMap(true);
    } catch (err) {
      setPasteErr(err instanceof Error ? err.message : 'Invalid JSON.');
    }
  };

  const handleDeleteLibraryItem = (id: string) => {
    const next = library.filter((item) => item.id !== id);
    setLibrary(next);
    const saved = saveLibrary(next);
    if (!saved.ok && saved.error) notify(saved.error);
    if (selectedLibraryId === id) {
      setSelectedLibraryId('');
    }
    if (editingLibraryId === id) {
      setEditingLibraryId(null);
      setEditingLibraryName('');
    }
  };

  const handleRenameLibraryItem = (id: string) => {
    const trimmed = editingLibraryName.trim();
    if (!trimmed) {
      setEditingLibraryId(null);
      return;
    }
    const next = library.map((item) =>
      item.id === id
        ? {
            ...item,
            name: trimmed,
            blueprint: { ...item.blueprint, blueprintName: trimmed },
          }
        : item,
    );
    setLibrary(next);
    const saved = saveLibrary(next);
    if (!saved.ok && saved.error) notify(saved.error);
    setEditingLibraryId(null);
    setEditingLibraryName('');
    notify(`Renamed blueprint to "${trimmed}".`);
  };

  const handleDuplicateLibraryItem = (item: LibraryBlueprintItem) => {
    const copyName = `${item.name} (Copy)`;
    const dup: LibraryBlueprintItem = {
      ...item,
      id: generateGuid(),
      name: copyName,
      savedAt: Date.now(),
      blueprint: {
        ...item.blueprint,
        blueprintName: copyName,
        createdTimestamp: Date.now(),
      },
    };
    const next = [dup, ...library].slice(0, 30);
    setLibrary(next);
    const saved = saveLibrary(next);
    if (!saved.ok && saved.error) {
      setPasteErr(saved.error);
      notify(saved.error);
      return;
    }
    notify(`Duplicated "${item.name}".`);
  };

  const handleExportAllLibrary = () => {
    if (library.length === 0) return;
    triggerJsonDownload(
      {
        format: 'palforge-blueprint-library',
        version: 1,
        exportedAt: new Date().toISOString(),
        items: library,
      },
      `palforge-blueprint-library-${library.length}.json`,
    );
    notify(`Exported ${library.length} blueprint${library.length === 1 ? '' : 's'}.`);
  };

  const filteredLibrary = useMemo(() => {
    const q = librarySearch.trim().toLowerCase();
    if (!q) return library;
    return library.filter(
      (item) =>
        item.name.toLowerCase().includes(q) ||
        item.preset.toLowerCase().includes(q) ||
        (item.sourceBaseName?.toLowerCase().includes(q) ?? false),
    );
  }, [library, librarySearch]);

  const filteredBuildState = useMemo(() => {
    if (!loadedBp) return null;
    return filterBlueprintForBuild(loadedBp, buildOptions);
  }, [loadedBp, buildOptions]);

  const preview = useMemo(() => {
    if (!filteredBuildState) return null;
    const origin =
      pasteMode === 'new_base' && pickTarget
        ? { x: pickTarget.wx, y: pickTarget.wy, z: pickTarget.wz }
        : selectedBase
          ? { x: selectedBase.wx, y: selectedBase.wy, z: selectedBase.wz }
          : { x: 0, y: 0, z: 0 };
    return transformAndCheckBlueprint(filteredBuildState.blueprint, {
      yawDeg,
      nudgeX: 0,
      nudgeY: 0,
      nudgeZ,
      targetOrigin: origin,
      baseRadiusCm: DEFAULT_BASE_RADIUS_CM,
    });
  }, [filteredBuildState, pasteMode, pickTarget, selectedBase, yawDeg, nudgeZ]);

  // Load real base blueprint on demand when opening the 3D Base Preview modal
  useEffect(() => {
    if (!selectedBase || previewModalTarget !== 'base') {
      return;
    }
    const cacheKey = `${world?.sessionId ?? 'local'}:${selectedBase.baseId}`;
    const cached = basePreviewCacheRef.current[cacheKey];
    if (cached) {
      setSelectedBaseBp(cached);
      setSelectedBaseBpError(null);
      setSelectedBaseBpLoading(false);
      return;
    }
    let cancelled = false;
    setSelectedBaseBpLoading(true);
    setSelectedBaseBpError(null);
    void buildCurrentBlueprint(
      selectedBase,
      selectedBase.name,
      { ...DEFAULT_CONFIGURED_OPTIONS },
      'full',
    )
      .then((bp) => {
        if (cancelled) return;
        basePreviewCacheRef.current[cacheKey] = bp;
        setSelectedBaseBp(bp);
        setSelectedBaseBpError(bp.extractionWarning ?? null);
      })
      .catch((err) => {
        if (cancelled) return;
        setSelectedBaseBp(null);
        setSelectedBaseBpError(
          err instanceof Error ? err.message : `Failed to load 3D preview for "${selectedBase.name}".`,
        );
      })
      .finally(() => {
        if (!cancelled) setSelectedBaseBpLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedBase?.baseId, world?.sessionId, previewModalTarget]);

  const selectedBasePreview = useMemo(() => {
    if (!selectedBase || !selectedBaseBp) return null;
    return transformAndCheckBlueprint(selectedBaseBp, {
      yawDeg: 0,
      nudgeX: 0,
      nudgeY: 0,
      nudgeZ: 0,
      targetOrigin: { x: selectedBase.wx, y: selectedBase.wy, z: selectedBase.wz },
      baseRadiusCm: DEFAULT_BASE_RADIUS_CM,
    });
  }, [selectedBase, selectedBaseBp]);

  const handleApplyCoordsInput = () => {
    const gx = Number(coordXInput);
    const gy = Number(coordYInput);
    const gz = Number(coordZInput);
    if (!Number.isFinite(gx) || !Number.isFinite(gy)) return;
    const { wx, wy } = gameToWorld(gx, gy);
    const wz = Number.isFinite(gz) ? gz : pickTarget?.wz ?? selectedBase?.wz ?? 2000;
    onUpdatePickTarget({
      wx,
      wy,
      wz,
      gameX: Math.round(gx),
      gameY: Math.round(gy),
      yawDeg,
      label:
        activeTab === 'move'
          ? selectedBase?.name || 'Move base'
          : newBaseName || loadedBp?.blueprintName || 'New base',
    });
    onFocusCoords(wx, wy, 95);
  };

  const handleConfirmMoveBase = () => {
    if (!world || !onUpdateWorld || !selectedBase) return;
    if (readOnlyMode) {
      notify('Read-Only Mode is active — disable it to move bases.');
      return;
    }
    const dest = pickTarget;
    if (!dest) {
      notify('Click anywhere on the map first to pick a destination.');
      return;
    }
    const g = worldToGame(dest.wx, dest.wy);
    onUpdateWorld((prev) => ({
      ...prev,
      guilds: prev.guilds.map((guild) => {
        if (guild.id !== selectedBase.guildId) return guild;
        return {
          ...guild,
          bases: guild.bases.map((b) => {
            if ((b.baseId || b.id) !== selectedBase.baseId) return b;
            return {
              ...b,
              unrealX: Math.round(dest.wx),
              unrealY: Math.round(dest.wy),
              unrealZ: Math.round(dest.wz),
              coordX: Math.round(dest.wx / 100),
              coordY: Math.round(dest.wy / 100),
              mapX: g.x,
              mapY: g.y,
            };
          }),
        };
      }),
    }));
    basePreviewCacheRef.current = {};
    onTogglePickOnMap(false);
    notify(`Moved "${selectedBase.name}" to (${g.x}, ${g.y}).`);
    onFocusCoords(dest.wx, dest.wy, 90);
    onChangeTab('actions');
  };

  const handleConfirmPasteOrPlace = async () => {
    if (!world || !loadedBp) return;
    if (readOnlyMode) {
      setPasteErr('Read-Only Mode is active — disable it to place or paste blueprints.');
      return;
    }
    const { blueprint: filteredBp, skippedUnknownCount } = filterBlueprintForBuild(
      loadedBp,
      buildOptions,
    );

    setPasteBusy(true);
    setPasteErr(null);
    setPasteMsg(null);
    try {
      if (pasteMode === 'new_base') {
        const targetGuild =
          world.guilds.find((g) => g.id === targetGuildId) ?? world.guilds[0];
        if (!targetGuild) {
          throw new Error('No guild found in loaded save.');
        }
        const dest = pickTarget ?? (selectedBase
          ? {
              wx: selectedBase.wx + 9000,
              wy: selectedBase.wy + 9000,
              wz: selectedBase.wz,
              gameX: worldToGame(selectedBase.wx + 9000, selectedBase.wy + 9000).x,
              gameY: worldToGame(selectedBase.wx + 9000, selectedBase.wy + 9000).y,
              yawDeg,
              label: newBaseName || filteredBp.blueprintName,
            }
          : null);
        if (!dest) {
          throw new Error('Click anywhere on the map to choose where to place this base.');
        }

        const newBaseId = generateGuid().toUpperCase().replace(/-/g, '');
        const placedName = newBaseName.trim() || filteredBp.blueprintName || 'Imported Base';
        const gCoords = worldToGame(dest.wx, dest.wy);
        const ownerId =
          world.players.find((p) => p.guildId === targetGuild.id)?.id ??
          world.players[0]?.id ??
          'player-1';

        if (world.sessionId) {
          const res = await pasteBaseBlueprint({
            sessionId: world.sessionId,
            targetBaseId: newBaseId,
            newBase: {
              id: newBaseId,
              name: placedName,
              unrealX: Math.round(dest.wx),
              unrealY: Math.round(dest.wy),
              unrealZ: Math.round(dest.wz + nudgeZ),
              guildId: targetGuild.id,
            },
            blueprint: filteredBp,
            yawDeg,
            nudgeX: 0,
            nudgeY: 0,
            nudgeZ,
            buildOptions: buildOptions as unknown as Record<string, unknown>,
            world,
          });
          if (!res.ok) throw new Error(res.error);
          if (onUpdateWorld) {
            onUpdateWorld((prev) => {
              const baseState: WorldSaveState = res.world
                ? {
                    ...(res.world as WorldSaveState),
                    sessionId: (res.world as WorldSaveState).sessionId ?? prev.sessionId,
                    saveOrigin: (res.world as WorldSaveState).saveOrigin ?? prev.saveOrigin,
                    backupPath: (res.world as WorldSaveState).backupPath ?? prev.backupPath,
                    globalStoragePath:
                      (res.world as WorldSaveState).globalStoragePath ?? prev.globalStoragePath,
                  }
                : prev;
              let placedBaseIndex = 0;
              outerPlaced: for (const g of baseState.guilds) {
                for (const b of g.bases) {
                  placedBaseIndex += 1;
                  if ((b.baseId || b.id).toLowerCase() === newBaseId.toLowerCase()) {
                    break outerPlaced;
                  }
                }
              }
              if (placedBaseIndex === 0) {
                placedBaseIndex = baseState.guilds.reduce((acc, g) => acc + g.bases.length, 0) || 1;
              }
              return applyBlueprintExtrasToWorld(baseState, filteredBp, buildOptions, {
                guildId: targetGuild.id,
                baseIndex: placedBaseIndex,
                ownerPlayerId: ownerId,
              }).nextWorld;
            });
          }
        } else {
          if (!onUpdateWorld) {
            throw new Error('World editor callback is unavailable.');
          }
          const regen = regenerateBlueprintGuids(filteredBp, newBaseId);
          let newBaseIndex = 0;
          for (const g of world.guilds) {
            newBaseIndex += g.bases.length;
            if (g.id === targetGuild.id) {
              newBaseIndex += 1;
              break;
            }
          }
          if (newBaseIndex === 0) newBaseIndex = 1;
          onUpdateWorld((prev) => {
            const withBase: WorldSaveState = {
              ...prev,
              guilds: prev.guilds.map((guild) => {
                if (guild.id !== targetGuild.id) return guild;
                return {
                  ...guild,
                  bases: [
                    ...guild.bases,
                    {
                      id: newBaseId,
                      baseId: newBaseId,
                      name: placedName,
                      region: `(${gCoords.x}, ${gCoords.y})`,
                      coordX: Math.round(dest.wx / 100),
                      coordY: Math.round(dest.wy / 100),
                      unrealX: Math.round(dest.wx),
                      unrealY: Math.round(dest.wy),
                      unrealZ: Math.round(dest.wz + nudgeZ),
                      mapX: gCoords.x,
                      mapY: gCoords.y,
                      workerSlots: Math.max(15, regen.workstations.length + 10),
                      level: guild.baseCampLevel ?? 10,
                      storageContainers: regen.storageGroups.map((st, idx) => ({
                        id: st.newContainerId,
                        key: st.containerKey || `storage_${idx}`,
                        label: st.label || `Chest #${idx + 1}`,
                        slotCount: st.slotCount || 24,
                        slots: buildOptions.containerContents && st.items
                          ? st.items.map((it) => ({
                              slotIndex: it.slotIndex,
                              itemId: it.itemId,
                              quantity: it.quantity,
                            }))
                          : [],
                      })),
                    },
                  ],
                };
              }),
            };
            const applied = applyBlueprintExtrasToWorld(withBase, filteredBp, buildOptions, {
              guildId: targetGuild.id,
              baseIndex: newBaseIndex,
              ownerPlayerId: ownerId,
            });
            const bits: string[] = [];
            if (applied.addedWorkers > 0) bits.push(`${applied.addedWorkers} workers`);
            if (applied.addedPalbox > 0) bits.push(`${applied.addedPalbox} palbox`);
            if (applied.addedDimension > 0) bits.push(`${applied.addedDimension} DPS`);
            if (applied.addedGuildChest > 0) bits.push(`${applied.addedGuildChest} guild items`);
            if (applied.mergedLab > 0) bits.push(`${applied.mergedLab} lab nodes`);
            if (skippedUnknownCount > 0) bits.push(`${skippedUnknownCount} unknown skipped`);
            return applied.nextWorld;
          });
        }

        basePreviewCacheRef.current = {};
        onTogglePickOnMap(false);
        onSelectBase(newBaseId);
        onFocusCoords(dest.wx, dest.wy, 90);
        const total =
          filteredBp.structures.length + filteredBp.workstations.length + (filteredBp.storageGroups?.length ?? 0);
        setPasteMsg(
          `Placed new base "${placedName}" at (${gCoords.x}, ${gCoords.y}) with ${total} structures & workstations.`,
        );
        notify(`Placed new base "${placedName}" at (${gCoords.x}, ${gCoords.y}).`);
      } else {
        const tgt = allBases.find((b) => b.baseId === targetBaseId) ?? selectedBase;
        if (!tgt) {
          throw new Error('Select a target base.');
        }
        const ownerId =
          world.players.find((p) => p.guildId === tgt.guildId)?.id ??
          world.players[0]?.id ??
          'player-1';

        if (world.sessionId) {
          const res = await pasteBaseBlueprint({
            sessionId: world.sessionId,
            targetBaseId: tgt.baseId,
            blueprint: filteredBp,
            yawDeg,
            nudgeX: 0,
            nudgeY: 0,
            nudgeZ,
            buildOptions: buildOptions as unknown as Record<string, unknown>,
            world,
          });
          if (!res.ok) throw new Error(res.error);
          if (onUpdateWorld) {
            onUpdateWorld((prev) => {
              const baseState: WorldSaveState = res.world
                ? {
                    ...(res.world as WorldSaveState),
                    sessionId: (res.world as WorldSaveState).sessionId ?? prev.sessionId,
                    saveOrigin: (res.world as WorldSaveState).saveOrigin ?? prev.saveOrigin,
                    backupPath: (res.world as WorldSaveState).backupPath ?? prev.backupPath,
                    globalStoragePath:
                      (res.world as WorldSaveState).globalStoragePath ?? prev.globalStoragePath,
                  }
                : prev;
              return applyBlueprintExtrasToWorld(baseState, filteredBp, buildOptions, {
                guildId: tgt.guildId,
                baseIndex: tgt.baseIndex,
                ownerPlayerId: ownerId,
              }).nextWorld;
            });
          }
          const totalSkipped = skippedUnknownCount + (res.skippedUnknownCount ?? 0);
          const skipSuffix = totalSkipped > 0 ? `, ${totalSkipped} modded/unknown skipped` : '';
          setPasteMsg(
            `Pasted ${res.pastedCount}/${res.requestedCount} objects into "${tgt.name}" (${res.regeneratedGuids} GUIDs${skipSuffix}).`,
          );
          notify(`Blueprint pasted into "${tgt.name}" with backup.`);
        } else {
          const regen = regenerateBlueprintGuids(filteredBp, tgt.baseId);
          const total =
            regen.structures.length + regen.workstations.length + regen.storageGroups.length;
          if (onUpdateWorld) {
            onUpdateWorld((prev) => {
              const nextContainers = regen.storageGroups.map((st, idx) => ({
                id: st.newContainerId,
                key: st.containerKey || `storage_${idx}`,
                label: st.label || `Chest #${idx + 1}`,
                slotCount: st.slotCount || 24,
                slots: buildOptions.containerContents && st.items
                  ? st.items.map((it) => ({
                      slotIndex: it.slotIndex,
                      itemId: it.itemId,
                      quantity: it.quantity,
                    }))
                  : [],
              }));
              const updatedBasesWorld: WorldSaveState = {
                ...prev,
                guilds: prev.guilds.map((g) =>
                  g.id !== tgt.guildId
                    ? g
                    : {
                        ...g,
                        bases: g.bases.map((b) => {
                          if ((b.baseId || b.id) !== tgt.baseId) return b;
                          return {
                            ...b,
                            storageContainers: buildOptions.replaceExistingStructures
                              ? nextContainers
                              : [...(b.storageContainers ?? []), ...nextContainers],
                          };
                        }),
                      },
                ),
              };
              return applyBlueprintExtrasToWorld(updatedBasesWorld, filteredBp, buildOptions, {
                guildId: tgt.guildId,
                baseIndex: tgt.baseIndex,
                ownerPlayerId: ownerId,
              }).nextWorld;
            });
          }
          setPasteMsg(
            `Built ${total} objects into "${tgt.name}"${skippedUnknownCount > 0 ? ` (${skippedUnknownCount} unknown skipped)` : ''}.`,
          );
          notify(`Applied blueprint into "${tgt.name}".`);
        }
      }
    } catch (err) {
      setPasteErr(err instanceof Error ? err.message : 'Placement failed.');
    } finally {
      setPasteBusy(false);
    }
  };

  const miniSize = 200;
  const miniHalf = miniSize / 2;
  const miniScale = (miniHalf - 10) / 4000;

  return (
    <>
    <aside
      aria-label="Base Blueprint Panel"
      className="pointer-events-auto absolute top-3 bottom-3 left-3 z-30 flex w-[340px] max-w-[calc(100vw-3rem)] flex-col overflow-hidden rounded-lg border border-[#2a3244] bg-[#1a1c22]/96 text-slate-200 shadow-2xl backdrop-blur-md"
    >
      {/* Top Bar */}
      <div className="flex items-center justify-between border-b border-[#2b303d] px-4 py-3">
        <div className="min-w-0">
          <h2 className="truncate text-lg font-bold tracking-tight text-white">
            {activeTab === 'export'
              ? 'Export blueprint'
              : activeTab === 'import'
                ? 'Import & Place'
                : activeTab === 'move'
                  ? 'Move Base'
                  : selectedBase
                    ? selectedBase.name
                    : 'Base Blueprints'}
          </h2>
          {activeTab === 'actions' && selectedBase && (
            <div className="truncate text-[11px] text-slate-400">
              {selectedBase.guildName} · Lv. {selectedBase.level} · ({selectedBase.gameX},{' '}
              {selectedBase.gameY})
            </div>
          )}
        </div>
        <button
          type="button"
          title="Close panel"
          aria-label="Close panel"
          onClick={() => {
            onTogglePickOnMap(false);
            onClose();
          }}
          className="rounded-md p-1.5 text-slate-400 transition-colors hover:bg-white/10 hover:text-white"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Mode Switcher Tabs */}
      <div className="grid grid-cols-4 border-b border-[#2b303d] bg-[#14161b] text-[11px] font-semibold">
        {(
          [
            { id: 'actions', label: 'Base', icon: Shield },
            { id: 'export', label: 'Export', icon: Download },
            { id: 'import', label: 'Import', icon: Upload },
            { id: 'move', label: 'Move', icon: Move },
          ] as const
        ).map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => {
                onChangeTab(tab.id);
                if (tab.id === 'move') onTogglePickOnMap(true);
                else if (tab.id !== 'import') onTogglePickOnMap(false);
              }}
              className={`flex items-center justify-center gap-1 border-b-2 py-2 transition-colors ${
                active
                  ? 'border-[#8b5cf6] bg-[#222530] text-white'
                  : 'border-transparent text-slate-400 hover:bg-white/5 hover:text-slate-200'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* Scrollable Body */}
      <div className="flex-1 space-y-3.5 overflow-y-auto px-4 py-3 text-xs">
        {!world && (
          <div className="rounded-lg border border-dashed border-[#343b4e] bg-[#12141a] p-4 text-center text-slate-400">
            Load a Palworld save file to copy, export, import, or place bases on the map.
          </div>
        )}

        {/* TAB 1: BASE ACTIONS */}
        {activeTab === 'actions' && (
          <div className="space-y-3">
            {world && allBases.length > 0 && (
              <div className="space-y-1">
                <label className="text-[11px] font-semibold text-slate-400">Selected Base</label>
                <select
                  value={selectedBase?.baseId ?? ''}
                  onChange={(e) => {
                    onSelectBase(e.target.value);
                    const found = allBases.find((b) => b.baseId === e.target.value);
                    if (found) onFocusCoords(found.wx, found.wy, 95);
                  }}
                  className="w-full rounded-md border border-[#323848] bg-[#111318] px-2.5 py-2 text-xs text-white focus:border-[#8b5cf6] focus:outline-none"
                >
                  {allBases.map((b) => (
                    <option key={b.baseId} value={b.baseId}>
                      {b.name} — {b.guildName} ({b.gameX}, {b.gameY})
                    </option>
                  ))}
                </select>
              </div>
            )}

            {selectedBase && (
              <>
                <div className="grid grid-cols-2 gap-1.5 rounded-lg border border-[#2c3140] bg-[#13151b] p-2.5 font-mono text-[11px]">
                  <div>
                    <span className="text-slate-500">Game X:</span>{' '}
                    <span className="text-white">{selectedBase.gameX}</span>
                  </div>
                  <div>
                    <span className="text-slate-500">Game Y:</span>{' '}
                    <span className="text-white">{selectedBase.gameY}</span>
                  </div>
                  <div>
                    <span className="text-slate-500">Level:</span>{' '}
                    <span className="text-sky-300">{selectedBase.level}</span>
                  </div>
                  <div>
                    <span className="text-slate-500">Chests:</span>{' '}
                    <span className="text-emerald-300">{selectedBase.storageCount}</span>
                  </div>
                </div>

                {/* Base 3D Preview Button (launches full interactive 3D Placement Preview modal) */}
                <button
                  type="button"
                  onClick={() => setPreviewModalTarget('base')}
                  className="flex w-full items-center justify-center gap-2 rounded-md border border-sky-500/50 bg-sky-500/15 px-3 py-2 text-xs font-semibold text-sky-200 transition-colors hover:border-sky-400 hover:bg-sky-500/25 hover:text-white"
                >
                  <Box className="h-4 w-4 text-sky-400" />
                  <span>3D Base Preview</span>
                  {selectedBaseBp && (
                    <span className="rounded bg-sky-500/20 px-1.5 py-0.5 font-mono text-[10px] text-sky-300">
                      {selectedBaseBp.structures.length +
                        selectedBaseBp.workstations.length +
                        (selectedBaseBp.storageGroups?.length ?? 0)}
                    </span>
                  )}
                </button>

                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    disabled={exportBusy}
                    onClick={handleQuickCopyBase}
                    className="flex items-center justify-center gap-1.5 rounded-md bg-[#7c3aed] px-3 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#6d28d9] disabled:opacity-50"
                  >
                    {copiedId === selectedBase.baseId ? (
                      <Check className="h-3.5 w-3.5" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" />
                    )}
                    Copy Base
                  </button>
                  <button
                    type="button"
                    onClick={() => onChangeTab('export')}
                    className="flex items-center justify-center gap-1.5 rounded-md bg-[#2563eb] px-3 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#1d4ed8]"
                  >
                    <Download className="h-3.5 w-3.5" />
                    Export
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onChangeTab('import');
                      onTogglePickOnMap(true);
                    }}
                    className="flex items-center justify-center gap-1.5 rounded-md border border-[#3a4256] bg-[#222631] px-3 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#2a3040]"
                  >
                    <ClipboardPaste className="h-3.5 w-3.5" />
                    Paste / Import
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onChangeTab('move');
                      onTogglePickOnMap(true);
                    }}
                    className="flex items-center justify-center gap-1.5 rounded-md border border-amber-500/40 bg-amber-500/15 px-3 py-2 text-xs font-semibold text-amber-200 transition-colors hover:bg-amber-500/25"
                  >
                    <Move className="h-3.5 w-3.5" />
                    Move Anywhere
                  </button>
                </div>

                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => onFocusCoords(selectedBase.wx, selectedBase.wy, 85)}
                    className="flex flex-1 items-center justify-center gap-1.5 rounded-md border border-[#323848] bg-[#14171f] py-1.5 text-[11px] font-semibold text-slate-300 hover:bg-[#1c202b] hover:text-white"
                  >
                    <Crosshair className="h-3.5 w-3.5" />
                    Focus on Map
                  </button>
                  {onOpenGuild && (
                    <button
                      type="button"
                      onClick={onOpenGuild}
                      className="flex flex-1 items-center justify-center gap-1.5 rounded-md border border-blue-500/35 bg-blue-600/15 py-1.5 text-[11px] font-semibold text-blue-200 hover:bg-blue-600/25"
                    >
                      <Shield className="h-3.5 w-3.5" />
                      Open Guild
                    </button>
                  )}
                </div>

                {onUpdateWorld && world && (
                  !confirmDeleteBase ? (
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteBase(true)}
                      className="flex w-full items-center justify-center gap-1.5 rounded-md border border-rose-500/40 bg-rose-500/10 py-1.5 text-[11px] font-semibold text-rose-300 transition-colors hover:bg-rose-500/20"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      Delete Base
                    </button>
                  ) : (
                    <div className="space-y-2 rounded-md border border-rose-500/40 bg-rose-500/10 p-2.5 text-[11px]">
                      <div className="font-semibold text-rose-200">
                        Delete &ldquo;{selectedBase.name}&rdquo;?
                      </div>
                      <select
                        value={deleteWorkerAction}
                        onChange={(e) => setDeleteWorkerAction(e.target.value as 'palbox' | 'delete')}
                        className="w-full rounded border border-rose-500/30 bg-[#111318] px-2 py-1 text-[11px] text-white"
                      >
                        <option value="palbox">Recall base workers to Palbox</option>
                        <option value="delete">Delete base workers permanently</option>
                      </select>
                      <div className="flex justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteBase(false)}
                          className="rounded border border-[#3a4256] px-2.5 py-1 text-[10px] font-semibold text-slate-300 hover:bg-white/5"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            const nextSelection =
                              allBases.find((b) => b.baseId !== selectedBase.baseId)?.baseId ?? '';
                            const res = deleteBaseFromWorld(
                              world,
                              selectedBase.guildId,
                              selectedBase.baseId,
                              deleteWorkerAction,
                            );
                            basePreviewCacheRef.current = {};
                            onUpdateWorld(() => res.nextWorld);
                            setConfirmDeleteBase(false);
                            if (nextSelection) onSelectBase(nextSelection);
                            notify(
                              `Deleted base "${res.baseName}" (${res.recalledCount} workers recalled to Palbox).`,
                            );
                          }}
                          className="rounded bg-rose-600 px-2.5 py-1 text-[10px] font-semibold text-white hover:bg-rose-500"
                        >
                          Confirm Delete
                        </button>
                      </div>
                    </div>
                  )
                )}
              </>
            )}

            {/* Quick Library */}
            <div className="space-y-1.5 pt-1">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold text-slate-300">
                  Saved Blueprint Library ({library.length})
                </span>
                <div className="flex items-center gap-2">
                  {library.length > 0 && (
                    <button
                      type="button"
                      onClick={handleExportAllLibrary}
                      title="Export entire Blueprint Library as JSON"
                      className="inline-flex items-center gap-1 text-[10px] font-semibold text-sky-300 hover:text-sky-200"
                    >
                      <Download className="h-3 w-3" />
                      Export All
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => fileRef.current?.click()}
                    className="inline-flex items-center gap-1 text-[10px] font-semibold text-purple-300 hover:text-purple-200"
                  >
                    <Upload className="h-3 w-3" />
                    Import JSON
                  </button>
                </div>
              </div>
              {library.length > 2 && (
                <div className="relative">
                  <Search className="pointer-events-none absolute left-2 top-1/2 h-3 w-3 -translate-y-1/2 text-slate-500" />
                  <input
                    type="text"
                    value={librarySearch}
                    onChange={(e) => setLibrarySearch(e.target.value)}
                    placeholder="Filter saved blueprints…"
                    className="h-7 w-full rounded-md border border-[#2a2f3d] bg-[#13151b] pl-7 pr-6 text-[11px] text-white placeholder:text-slate-500 focus:border-purple-400 focus:outline-none"
                  />
                  {librarySearch && (
                    <button
                      type="button"
                      onClick={() => setLibrarySearch('')}
                      aria-label="Clear blueprint search"
                      className="absolute right-1.5 top-1/2 -translate-y-1/2 text-slate-500 hover:text-white"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  )}
                </div>
              )}
              {library.length === 0 ? (
                <div className="rounded-md border border-dashed border-[#2f3546] p-3 text-center text-[11px] text-slate-500">
                  Copied or exported bases appear here for one-click pasting anywhere on the map.
                </div>
              ) : filteredLibrary.length === 0 ? (
                <div className="rounded-md border border-dashed border-[#2f3546] p-3 text-center text-[11px] text-slate-500">
                  No blueprints match &ldquo;{librarySearch}&rdquo;.
                </div>
              ) : (
                <div className="max-h-60 space-y-1.5 overflow-y-auto pr-0.5">
                  {filteredLibrary.map((item) => (
                    <div
                      key={item.id}
                      className="flex items-center justify-between gap-1.5 rounded-md border border-[#2a2f3d] bg-[#13151b] px-2.5 py-1.5"
                    >
                      {editingLibraryId === item.id ? (
                        <form
                          className="flex min-w-0 flex-1 items-center gap-1"
                          onSubmit={(e) => {
                            e.preventDefault();
                            handleRenameLibraryItem(item.id);
                          }}
                        >
                          <input
                            type="text"
                            autoFocus
                            value={editingLibraryName}
                            onChange={(e) => setEditingLibraryName(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Escape') {
                                setEditingLibraryId(null);
                                setEditingLibraryName('');
                              }
                            }}
                            className="h-6 min-w-0 flex-1 rounded border border-purple-400 bg-[#0d0f14] px-1.5 text-xs text-white focus:outline-none"
                          />
                          <button
                            type="submit"
                            title="Save name"
                            className="rounded p-1 text-emerald-400 hover:bg-emerald-500/20"
                          >
                            <Check className="h-3 w-3" />
                          </button>
                          <button
                            type="button"
                            title="Cancel rename"
                            onClick={() => {
                              setEditingLibraryId(null);
                              setEditingLibraryName('');
                            }}
                            className="rounded p-1 text-slate-400 hover:bg-white/10"
                          >
                            <X className="h-3 w-3" />
                          </button>
                        </form>
                      ) : (
                        <button
                          type="button"
                          onClick={() => {
                            selectLoadedBlueprint(item.blueprint, item.id);
                            setNewBaseName(item.name);
                            onChangeTab('import');
                            onTogglePickOnMap(true);
                          }}
                          className="min-w-0 flex-1 text-left"
                        >
                          <div className="truncate text-xs font-semibold text-white">
                            {item.name}
                          </div>
                          <div className="font-mono text-[10px] text-slate-400">
                            {item.preset.toUpperCase()} · {item.itemCount} objs
                          </div>
                        </button>
                      )}
                      {editingLibraryId !== item.id && (
                        <>
                          <button
                            type="button"
                            title="Rename blueprint"
                            onClick={() => {
                              setEditingLibraryId(item.id);
                              setEditingLibraryName(item.name);
                            }}
                            className="rounded p-1 text-slate-400 hover:bg-white/10 hover:text-white"
                          >
                            <Pencil className="h-3 w-3" />
                          </button>
                          <button
                            type="button"
                            title="Duplicate blueprint"
                            onClick={() => handleDuplicateLibraryItem(item)}
                            className="rounded p-1 text-slate-400 hover:bg-white/10 hover:text-white"
                          >
                            <Copy className="h-3 w-3" />
                          </button>
                          <button
                            type="button"
                            title="Download JSON"
                            onClick={() =>
                              triggerJsonDownload(
                                item.blueprint,
                                `${item.name.replace(/[^a-z0-9_-]+/gi, '_').toLowerCase()}.blueprint.json`,
                              )
                            }
                            className="rounded p-1 text-slate-400 hover:bg-white/10 hover:text-white"
                          >
                            <Download className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            title="Delete from library"
                            onClick={() => handleDeleteLibraryItem(item.id)}
                            className="rounded p-1 text-slate-400 hover:bg-red-500/20 hover:text-red-300"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* TAB 2: EXPORT BLUEPRINT (Exact layout from image_a6250a58.png, docked LEFT!) */}
        {activeTab === 'export' && (
          <div className="space-y-3">
            {allBases.length > 0 && (
              <div className="space-y-1">
                <label className="text-[11px] font-semibold text-slate-300">Source Base</label>
                <select
                  value={selectedBase?.baseId ?? ''}
                  onChange={(e) => onSelectBase(e.target.value)}
                  className="w-full rounded-md border border-[#323848] bg-[#111318] px-2.5 py-1.5 text-xs text-white focus:border-[#8b5cf6] focus:outline-none"
                >
                  {allBases.map((b) => (
                    <option key={b.baseId} value={b.baseId}>
                      {b.name} — {b.guildName}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {/* Name */}
            <div className="space-y-1">
              <label className="text-xs font-semibold text-slate-200">Name</label>
              <input
                type="text"
                value={exportName}
                onChange={(e) => setExportName(e.target.value)}
                placeholder="Base Blueprint Name"
                className="w-full rounded-md border border-[#383f52] bg-[#111318] px-3 py-2 text-xs text-white placeholder-slate-500 focus:border-[#8b5cf6] focus:outline-none"
              />
            </div>

            {/* Preset segmented buttons */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-200">Copy Preset</span>
                <span className="text-[10px] text-slate-400">
                  {PRESET_LABELS[exportPreset].hint}
                </span>
              </div>
              <div className="grid grid-cols-3 gap-1.5">
                {(['blueprint', 'configured', 'full'] as const).map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => applyPreset(preset)}
                    className={`rounded-md px-2 py-1.5 text-[10px] font-bold uppercase tracking-wide transition-colors ${
                      exportPreset === preset
                        ? 'bg-[#8b5cf6] text-white shadow'
                        : 'bg-[#6d28d9]/35 text-purple-200 hover:bg-[#7c3aed]/60'
                    }`}
                  >
                    {PRESET_LABELS[preset].short}
                  </button>
                ))}
              </div>
            </div>

            {/* Hide/Show advanced copy toggles */}
            <div>
              <button
                type="button"
                onClick={() => setShowAdvanced((v) => !v)}
                className="inline-flex items-center gap-1 text-[11px] font-medium text-[#a78bfa] underline decoration-[#a78bfa]/50 underline-offset-2 hover:text-purple-200"
              >
                <span>
                  {showAdvanced ? 'Hide copy toggles' : 'Show copy toggles'} (
                  {Object.values(exportOptions).filter(Boolean).length}/
                  {BLUEPRINT_COPY_OPTION_DEFS.length})
                </span>
                {showAdvanced ? (
                  <ChevronUp className="h-3 w-3" />
                ) : (
                  <ChevronDown className="h-3 w-3" />
                )}
              </button>

              {showAdvanced && (
                <div className="mt-2 space-y-2 rounded-lg border border-[#2c3140] bg-[#13151b] p-3">
                  {BLUEPRINT_COPY_OPTION_DEFS.map((def) => {
                    const checked = exportOptions[def.key];
                    return (
                      <label
                        key={def.key}
                        className="flex cursor-pointer items-start gap-2.5 select-none"
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleOption(def.key)}
                          className="mt-0.5 h-3.5 w-3.5 shrink-0 rounded border-slate-500 bg-[#1a1c22] accent-[#2563eb]"
                        />
                        <span className="leading-snug">
                          <span className="block text-xs font-semibold text-white">
                            {def.label}
                          </span>
                          <span className="block text-[10px] text-slate-400">
                            {def.description}
                          </span>
                        </span>
                      </label>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Destination */}
            <div className="space-y-1.5 pt-0.5">
              <div className="text-xs font-semibold text-slate-200">Destination</div>
              <label className="flex cursor-pointer items-center gap-2 select-none">
                <input
                  type="checkbox"
                  checked={saveToLibraryDest}
                  onChange={() => setSaveToLibraryDest((v) => !v)}
                  className="h-3.5 w-3.5 rounded border-slate-500 bg-[#1a1c22] accent-[#2563eb]"
                />
                <span className="text-xs text-slate-200">Save to library</span>
              </label>
              <label className="flex cursor-pointer items-center gap-2 select-none">
                <input
                  type="checkbox"
                  checked={exportToFileDest}
                  onChange={() => setExportToFileDest((v) => !v)}
                  className="h-3.5 w-3.5 rounded border-slate-500 bg-[#1a1c22] accent-[#2563eb]"
                />
                <span className="text-xs text-slate-200">Export to file</span>
              </label>
            </div>

            {exportError && (
              <div className="rounded-md border border-red-500/40 bg-red-500/10 px-2.5 py-1.5 text-[11px] text-red-300">
                {exportError}
              </div>
            )}
            {exportStatus && (
              <div className="rounded-md border border-emerald-500/40 bg-emerald-500/10 px-2.5 py-1.5 text-[11px] text-emerald-300">
                {exportStatus}
              </div>
            )}
          </div>
        )}

        {/* TAB 3: IMPORT / PASTE / PLACE ANYWHERE */}
        {activeTab === 'import' && (
          <div className="space-y-3">
            {/* Load Source */}
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={() => fileRef.current?.click()}
                className="flex items-center justify-center gap-1.5 rounded-md border border-[#3a4256] bg-[#222631] px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-[#2a3040]"
              >
                <Upload className="h-3.5 w-3.5 text-purple-300" />
                Load JSON File
              </button>
              <button
                type="button"
                onClick={() => setRawJsonOpen((v) => !v)}
                className="flex items-center justify-center gap-1.5 rounded-md border border-[#3a4256] bg-[#222631] px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-[#2a3040]"
              >
                <FolderOpen className="h-3.5 w-3.5 text-sky-300" />
                Paste JSON
              </button>
            </div>

            {rawJsonOpen && (
              <div className="space-y-1.5 rounded-md border border-[#2f3546] bg-[#111318] p-2">
                <textarea
                  value={rawJsonText}
                  onChange={(e) => setRawJsonText(e.target.value)}
                  rows={4}
                  placeholder="Paste .blueprint.json contents here…"
                  className="w-full rounded border border-[#2d3345] bg-[#0b0d12] p-2 font-mono text-[10px] text-slate-200 focus:border-[#8b5cf6] focus:outline-none"
                />
                <button
                  type="button"
                  onClick={handleLoadRawJson}
                  className="w-full rounded bg-[#7c3aed] py-1 text-[11px] font-semibold text-white hover:bg-[#6d28d9]"
                >
                  Load Pasted JSON
                </button>
              </div>
            )}

            {/* Library quick picker */}
            {library.length > 0 && (
              <div className="space-y-1">
                <label className="text-[11px] font-semibold text-slate-400">From Library</label>
                <select
                  value={selectedLibraryId}
                    onChange={(e) => {
                      const nextId = e.target.value;
                      setSelectedLibraryId(nextId);
                      if (!nextId) {
                        setLoadedBp(null);
                        setPasteMsg(null);
                        return;
                      }
                      const hit = library.find((x) => x.id === nextId);
                      if (hit) {
                        selectLoadedBlueprint(hit.blueprint, hit.id);
                        setNewBaseName(`${hit.name}`);
                        setPasteErr(null);
                        setPasteMsg(`Selected "${hit.name}" — click anywhere on the map to place.`);
                        onTogglePickOnMap(true);
                      }
                    }}
                    className="w-full rounded-md border border-[#323848] bg-[#111318] px-2.5 py-1.5 text-xs text-white"
                  >
                    <option value="">Choose saved blueprint ({library.length})…</option>
                    {library.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.name} ({PRESET_LABELS[item.preset].short} · {item.itemCount} objs)
                      </option>
                    ))}
                  </select>
                </div>
              )}

            {loadedBp && (
              <>
                <div className="rounded-md border border-purple-500/35 bg-purple-500/10 px-2.5 py-2 text-[11px]">
                  <div className="flex items-center justify-between gap-2">
                    <div className="font-semibold text-white">{loadedBp.blueprintName}</div>
                    {loadedBp.isSyntheticFallback && (
                      <span className="rounded border border-amber-400/50 bg-amber-500/15 px-1.5 py-0.5 font-mono text-[9px] font-bold uppercase text-amber-300">
                        Preview Only
                      </span>
                    )}
                  </div>
                  <div className="font-mono text-[10px] text-purple-200">
                    {loadedBp.structures.length} struct · {loadedBp.workstations.length} work ·{' '}
                    {loadedBp.storageGroups?.length ?? 0} chests
                    {(loadedBp.workerPals?.length ?? 0) > 0 && ` · ${loadedBp.workerPals?.length} workers`}
                    {(loadedBp.palboxPals?.length ?? 0) > 0 && ` · ${loadedBp.palboxPals?.length} palbox`}
                    {(loadedBp.dimensionPals?.length ?? 0) > 0 && ` · ${loadedBp.dimensionPals?.length} DPS`}
                    {(loadedBp.guildChestItems?.length ?? 0) > 0 && ` · ${loadedBp.guildChestItems?.length} guild chest`}
                  </div>
                  {loadedBp.extractionWarning && (
                    <div className="mt-1 rounded border border-amber-500/40 bg-amber-500/10 px-1.5 py-1 text-[10px] text-amber-200">
                      {loadedBp.extractionWarning}
                    </div>
                  )}
                  {filteredBuildState && filteredBuildState.skippedUnknownCount > 0 && (
                    <div className="mt-1 font-mono text-[10px] text-amber-300">
                      Skipping {filteredBuildState.skippedUnknownCount} unrecognized/modded structures
                    </div>
                  )}
                </div>

                {/* Toggleable Build & Paste Options */}
                <div className="rounded-md border border-[#2c3140] bg-[#12141a] p-2.5">
                  <button
                    type="button"
                    onClick={() => setShowBuildOptions((v) => !v)}
                    className="flex w-full items-center justify-between text-left text-[11px] font-semibold text-slate-200"
                  >
                    <span>Build &amp; Paste Options</span>
                    <span className="inline-flex items-center gap-1 text-[10px] text-[#a78bfa]">
                      {showBuildOptions ? 'Hide' : 'Configure'}
                      {showBuildOptions ? (
                        <ChevronUp className="h-3 w-3" />
                      ) : (
                        <ChevronDown className="h-3 w-3" />
                      )}
                    </span>
                  </button>

                  {showBuildOptions && (
                    <div className="mt-2.5 space-y-2 border-t border-[#252a38] pt-2">
                      {BLUEPRINT_BUILD_SAFEGUARD_DEFS.map((def) => (
                        <label
                          key={def.key}
                          className="flex cursor-pointer items-start gap-2 select-none"
                        >
                          <input
                            type="checkbox"
                            checked={buildOptions[def.key]}
                            onChange={() => toggleBuildOption(def.key)}
                            className="mt-0.5 h-3.5 w-3.5 shrink-0 rounded border-slate-500 bg-[#1a1c22] accent-[#10b981]"
                          />
                          <span className="leading-snug">
                            <span className="block text-[11px] font-semibold text-emerald-200">
                              {def.label}
                            </span>
                            <span className="block text-[10px] text-slate-400">
                              {def.description}
                            </span>
                          </span>
                        </label>
                      ))}

                      <div className="border-t border-[#252a38] pt-2">
                        <div className="mb-1.5 text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                          Data to Build / Restore
                        </div>
                        <div className="grid grid-cols-1 gap-1.5">
                          {BLUEPRINT_COPY_OPTION_DEFS.filter((d) => d.key !== 'baseIdentity').map((def) => {
                            const k = def.key as keyof BlueprintBuildOptions;
                            return (
                              <label
                                key={def.key}
                                className="flex cursor-pointer items-center gap-2 select-none"
                              >
                                <input
                                  type="checkbox"
                                  checked={buildOptions[k]}
                                  onChange={() => toggleBuildOption(k)}
                                  className="h-3.5 w-3.5 shrink-0 rounded border-slate-500 bg-[#1a1c22] accent-[#2563eb]"
                                />
                                <span className="text-[11px] text-slate-200">{def.label}</span>
                              </label>
                            );
                          })}
                        </div>
                      </div>
                    </div>
                  )}
                </div>

                {/* New Base Anywhere vs Existing Base */}
                <div className="grid grid-cols-2 gap-1 rounded-md border border-[#2c3140] bg-[#12141a] p-0.5 text-[11px] font-semibold">
                  <button
                    type="button"
                    onClick={() => {
                      setPasteMode('new_base');
                      onTogglePickOnMap(true);
                    }}
                    className={`rounded py-1 transition-colors ${
                      pasteMode === 'new_base'
                        ? 'bg-[#2563eb] text-white'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    New Base Anywhere
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setPasteMode('existing_base');
                      onTogglePickOnMap(false);
                    }}
                    className={`rounded py-1 transition-colors ${
                      pasteMode === 'existing_base'
                        ? 'bg-[#2563eb] text-white'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    Into Existing Base
                  </button>
                </div>

                {pasteMode === 'new_base' ? (
                  <div className="space-y-2">
                    <div className="space-y-1">
                      <label className="text-[11px] font-semibold text-slate-400">
                        New Base Name
                      </label>
                      <input
                        type="text"
                        value={newBaseName}
                        onChange={(e) => setNewBaseName(e.target.value)}
                        placeholder={loadedBp.blueprintName}
                        className="w-full rounded-md border border-[#323848] bg-[#111318] px-2.5 py-1.5 text-xs text-white"
                      />
                    </div>
                    {world && world.guilds.length > 0 && (
                      <div className="space-y-1">
                        <label className="text-[11px] font-semibold text-slate-400">
                          Assign to Guild
                        </label>
                        <select
                          value={targetGuildId}
                          onChange={(e) => setTargetGuildId(e.target.value)}
                          className="w-full rounded-md border border-[#323848] bg-[#111318] px-2.5 py-1.5 text-xs text-white"
                        >
                          {world.guilds.map((g) => (
                            <option key={g.id} value={g.id}>
                              {g.name} ({g.bases.length} bases)
                            </option>
                          ))}
                        </select>
                      </div>
                    )}

                    <button
                      type="button"
                      onClick={() => onTogglePickOnMap(!isPickingOnMap)}
                      className={`flex w-full items-center justify-center gap-1.5 rounded-md border px-2.5 py-1.5 text-[11px] font-semibold transition-colors ${
                        isPickingOnMap
                          ? 'border-emerald-400 bg-emerald-500/20 text-emerald-200'
                          : 'border-sky-500/40 bg-sky-500/10 text-sky-200 hover:bg-sky-500/20'
                      }`}
                    >
                      <MapPin className="h-3.5 w-3.5" />
                      {isPickingOnMap
                        ? 'Click anywhere on map to drop base…'
                        : 'Pick location on map'}
                    </button>

                    <div className="grid grid-cols-3 gap-1.5 text-[10px]">
                      <label className="space-y-0.5">
                        <span className="font-mono text-slate-400">Game X</span>
                        <input
                          type="number"
                          value={coordXInput}
                          onChange={(e) => setCoordXInput(e.target.value)}
                          onBlur={handleApplyCoordsInput}
                          className="w-full rounded border border-[#323848] bg-[#111318] px-1.5 py-1 font-mono text-white"
                        />
                      </label>
                      <label className="space-y-0.5">
                        <span className="font-mono text-slate-400">Game Y</span>
                        <input
                          type="number"
                          value={coordYInput}
                          onChange={(e) => setCoordYInput(e.target.value)}
                          onBlur={handleApplyCoordsInput}
                          className="w-full rounded border border-[#323848] bg-[#111318] px-1.5 py-1 font-mono text-white"
                        />
                      </label>
                      <label className="space-y-0.5">
                        <span className="font-mono text-slate-400">Z (cm)</span>
                        <input
                          type="number"
                          value={coordZInput}
                          onChange={(e) => setCoordZInput(e.target.value)}
                          onBlur={handleApplyCoordsInput}
                          className="w-full rounded border border-[#323848] bg-[#111318] px-1.5 py-1 font-mono text-white"
                        />
                      </label>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-1">
                    <label className="text-[11px] font-semibold text-slate-400">
                      Target Existing Base
                    </label>
                    <select
                      value={targetBaseId}
                      onChange={(e) => setTargetBaseId(e.target.value)}
                      className="w-full rounded-md border border-[#323848] bg-[#111318] px-2.5 py-1.5 text-xs text-white"
                    >
                      {allBases.map((b) => (
                        <option key={b.baseId} value={b.baseId}>
                          {b.name} — {b.guildName}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {/* Rotation + mini 2D footprint preview */}
                <div className="space-y-2 rounded-md border border-[#2c3140] bg-[#12141a] p-2.5">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="font-semibold text-slate-300">
                      Yaw: <span className="font-mono text-sky-300">{yawDeg}°</span>
                    </span>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => setYawDeg((d) => (d + 270) % 360)}
                        className="rounded border border-[#323848] p-1 text-slate-300 hover:bg-white/10"
                        title="Rotate -90°"
                      >
                        <RotateCcw className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setYawDeg((d) => (d + 90) % 360)}
                        className="rounded border border-[#323848] p-1 text-slate-300 hover:bg-white/10"
                        title="Rotate +90°"
                      >
                        <RotateCw className="h-3 w-3" />
                      </button>
                    </div>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={359}
                    value={yawDeg}
                    onChange={(e) => setYawDeg(Number(e.target.value))}
                    className="h-1.5 w-full accent-[#2563eb]"
                  />

                  <div className="flex items-center justify-between gap-2 pt-1">
                    <span className="font-mono text-[10px] text-slate-400">Height Z Offset (cm)</span>
                    <input
                      type="number"
                      step={50}
                      value={nudgeZ}
                      onChange={(e) => setNudgeZ(Number(e.target.value) || 0)}
                      className="w-20 rounded border border-[#323848] bg-[#0d0f14] px-1.5 py-0.5 font-mono text-[10px] text-white"
                    />
                  </div>

                  {/* Compact 3D / 2D footprint preview */}
                  {preview && (
                    <div className="flex flex-col items-center gap-1.5 pt-1">
                      <div className="flex w-full items-center justify-between gap-2 text-[10px]">
                        <button
                          type="button"
                          onClick={() => setPreviewModalTarget('import')}
                          className="inline-flex items-center gap-1 rounded border border-sky-500/45 bg-sky-500/15 px-2 py-1 font-semibold text-sky-200 hover:bg-sky-500/25 hover:text-white"
                        >
                          <Box className="h-3 w-3 text-sky-400" />
                          <span>3D Preview</span>
                        </button>
                        <div className="flex items-center rounded border border-[#2f3648] bg-[#0d0f14] p-0.5 font-semibold">
                          {(['2d', '3d'] as const).map((m) => (
                            <button
                              key={m}
                              type="button"
                              onClick={() => setImportPreviewMode(m)}
                              className={`rounded px-1.5 py-0.5 uppercase transition-colors ${
                                importPreviewMode === m
                                  ? 'bg-[#2563eb] text-white'
                                  : 'text-slate-400 hover:text-white'
                              }`}
                            >
                              {m}
                            </button>
                          ))}
                        </div>
                      </div>
                      {importPreviewMode === '3d' ? (
                        <BlueprintPreview3D
                          items={preview.items}
                          active={activeTab === 'import' && importPreviewMode === '3d'}
                          height={210}
                          baseRadiusCm={DEFAULT_BASE_RADIUS_CM}
                        />
                      ) : (
                        <svg
                          width={miniSize}
                          height={miniSize}
                          className="rounded border border-[#252c3e] bg-[#090d16]"
                        >
                          <circle
                            cx={miniHalf}
                            cy={miniHalf}
                            r={DEFAULT_BASE_RADIUS_CM * miniScale}
                            fill="rgba(59,130,246,0.08)"
                            stroke="#3b82f6"
                            strokeDasharray="4 3"
                            strokeWidth={1.2}
                          />
                          <rect
                            x={miniHalf - 4}
                            y={miniHalf - 4}
                            width={8}
                            height={8}
                            rx={1.5}
                            fill="#38bdf8"
                          />
                          {preview.items.map((item) => {
                            const cx = miniHalf + item.localX * miniScale;
                            const cy = miniHalf + item.localY * miniScale;
                            const r = Math.max(2.5, item.radiusCm * miniScale);
                            const warn = Boolean(
                              item.collision?.outOfBounds || item.collision?.overlappingWith?.length,
                            );
                            const color = warn
                              ? '#f43f5e'
                              : item.category === 'storage'
                                ? '#10b981'
                                : item.category === 'workstation'
                                  ? '#f59e0b'
                                  : '#38bdf8';
                            return (
                              <circle
                                key={item.id}
                                cx={cx}
                                cy={cy}
                                r={r}
                                fill={`${color}55`}
                                stroke={color}
                                strokeWidth={1}
                              />
                            );
                          })}
                        </svg>
                      )}
                      <div
                        className={`flex items-center gap-1 text-[10px] font-medium ${
                          preview.summary.hasAnyWarning ? 'text-amber-300' : 'text-emerald-300'
                        }`}
                      >
                        {preview.summary.hasAnyWarning ? (
                          <AlertTriangle className="h-3 w-3" />
                        ) : (
                          <CheckCircle2 className="h-3 w-3" />
                        )}
                        <span>
                          {preview.summary.totalItems} objs · OOB:{' '}
                          {preview.summary.outOfBoundsCount} · Overlap:{' '}
                          {preview.summary.overlapCount}
                        </span>
                      </div>
                    </div>
                  )}
                </div>
              </>
            )}

            {pasteErr && (
              <div className="rounded-md border border-red-500/40 bg-red-500/10 px-2.5 py-1.5 text-[11px] text-red-300">
                {pasteErr}
              </div>
            )}
            {pasteMsg && (
              <div className="rounded-md border border-emerald-500/40 bg-emerald-500/10 px-2.5 py-1.5 text-[11px] text-emerald-300">
                {pasteMsg}
              </div>
            )}
          </div>
        )}

        {/* TAB 4: MOVE EXISTING BASE ANYWHERE */}
        {activeTab === 'move' && (
          <div className="space-y-3">
            {allBases.length > 0 && (
              <div className="space-y-1">
                <label className="text-[11px] font-semibold text-slate-400">Base to Move</label>
                <select
                  value={selectedBase?.baseId ?? ''}
                  onChange={(e) => onSelectBase(e.target.value)}
                  className="w-full rounded-md border border-[#323848] bg-[#111318] px-2.5 py-1.5 text-xs text-white"
                >
                  {allBases.map((b) => (
                    <option key={b.baseId} value={b.baseId}>
                      {b.name} — {b.guildName}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <button
              type="button"
              onClick={() => onTogglePickOnMap(!isPickingOnMap)}
              className={`flex w-full items-center justify-center gap-1.5 rounded-md border px-3 py-2 text-xs font-semibold transition-colors ${
                isPickingOnMap
                  ? 'border-amber-400 bg-amber-500/20 text-amber-200'
                  : 'border-sky-500/40 bg-sky-500/10 text-sky-200 hover:bg-sky-500/20'
              }`}
            >
              <MapPin className="h-4 w-4" />
              {isPickingOnMap
                ? 'Click ANYWHERE on the map to place…'
                : 'Enable click-to-place on map'}
            </button>

            <div className="rounded-md border border-[#2c3140] bg-[#12141a] p-2.5 text-[11px] text-slate-300">
              <div className="font-semibold text-white">Destination Coordinates</div>
              <p className="mt-0.5 text-[10px] text-slate-400">
                Click anywhere on Palpagos Islands or The World Tree (2D or 3D) or enter exact coordinates below.
              </p>
              <div className="mt-2 grid grid-cols-3 gap-1.5 text-[10px]">
                <label className="space-y-0.5">
                  <span className="font-mono text-slate-400">Game X</span>
                  <input
                    type="number"
                    value={coordXInput}
                    onChange={(e) => setCoordXInput(e.target.value)}
                    onBlur={handleApplyCoordsInput}
                    className="w-full rounded border border-[#323848] bg-[#0b0d12] px-1.5 py-1 font-mono text-white"
                  />
                </label>
                <label className="space-y-0.5">
                  <span className="font-mono text-slate-400">Game Y</span>
                  <input
                    type="number"
                    value={coordYInput}
                    onChange={(e) => setCoordYInput(e.target.value)}
                    onBlur={handleApplyCoordsInput}
                    className="w-full rounded border border-[#323848] bg-[#0b0d12] px-1.5 py-1 font-mono text-white"
                  />
                </label>
                <label className="space-y-0.5">
                  <span className="font-mono text-slate-400">Z (cm)</span>
                  <input
                    type="number"
                    value={coordZInput}
                    onChange={(e) => setCoordZInput(e.target.value)}
                    onBlur={handleApplyCoordsInput}
                    className="w-full rounded border border-[#323848] bg-[#0b0d12] px-1.5 py-1 font-mono text-white"
                  />
                </label>
              </div>
              {pickTarget && (
                <div className="mt-2 font-mono text-[10px] text-amber-300">
                  Unreal: ({Math.round(pickTarget.wx)}, {Math.round(pickTarget.wy)},{' '}
                  {Math.round(pickTarget.wz)})
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Hidden File Input */}
      <input
        ref={fileRef}
        type="file"
        accept=".json,application/json"
        className="hidden"
        onChange={(e) => {
          void handleImportFile(e.target.files?.[0]);
          e.target.value = '';
        }}
      />

      {/* Footer Action Bar */}
      {activeTab === 'export' && (
        <div className="flex items-center justify-end gap-2 border-t border-[#2b303d] bg-[#16181f] px-4 py-2.5">
          <button
            type="button"
            onClick={() => onChangeTab('actions')}
            className="rounded-md bg-[#3c4150] px-3.5 py-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-200 transition-colors hover:bg-[#4b5266]"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={exportBusy || !selectedBase}
            onClick={handleExportSubmit}
            className="inline-flex items-center gap-1.5 rounded-md bg-[#2563eb] px-4 py-1.5 text-[11px] font-bold uppercase tracking-wider text-white transition-colors hover:bg-[#1d4ed8] disabled:opacity-50"
          >
            {exportBusy && <Loader2 className="h-3 w-3 animate-spin" />}
            Export
          </button>
        </div>
      )}

      {activeTab === 'import' && loadedBp && (
        <div className="flex items-center justify-end gap-2 border-t border-[#2b303d] bg-[#16181f] px-4 py-2.5">
          <button
            type="button"
            onClick={() => {
              onTogglePickOnMap(false);
              onChangeTab('actions');
            }}
            className="rounded-md bg-[#3c4150] px-3 py-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-200 hover:bg-[#4b5266]"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={pasteBusy || !world}
            onClick={handleConfirmPasteOrPlace}
            className="inline-flex items-center gap-1.5 rounded-md bg-[#10b981] px-3.5 py-1.5 text-[11px] font-bold uppercase tracking-wider text-white hover:bg-[#059669] disabled:opacity-50"
          >
            {pasteBusy && <Loader2 className="h-3 w-3 animate-spin" />}
            {pasteMode === 'new_base' ? 'Place Base Here' : 'Paste & Regenerate'}
          </button>
        </div>
      )}

      {activeTab === 'move' && (
        <div className="flex items-center justify-end gap-2 border-t border-[#2b303d] bg-[#16181f] px-4 py-2.5">
          <button
            type="button"
            onClick={() => {
              onTogglePickOnMap(false);
              onChangeTab('actions');
            }}
            className="rounded-md bg-[#3c4150] px-3 py-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-200 hover:bg-[#4b5266]"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={!world || !selectedBase || !pickTarget}
            onClick={handleConfirmMoveBase}
            className="inline-flex items-center gap-1.5 rounded-md bg-[#f59e0b] px-3.5 py-1.5 text-[11px] font-bold uppercase tracking-wider text-[#0b0d12] hover:bg-[#d97706] disabled:opacity-50"
          >
            Move Base Here
          </button>
        </div>
      )}
    </aside>
    {previewModalTarget &&
      typeof document !== 'undefined' &&
      createPortal(
        <BasePreview3DModal
          open={Boolean(previewModalTarget)}
          onClose={() => setPreviewModalTarget(null)}
          title={
            previewModalTarget === 'import'
              ? loadedBp?.blueprintName || newBaseName || 'Blueprint'
              : selectedBase?.name || 'Base'
          }
          blueprint={
            previewModalTarget === 'import'
              ? filteredBuildState?.blueprint ?? loadedBp
              : selectedBaseBp
          }
          items={
            previewModalTarget === 'import'
              ? preview?.items ?? []
              : selectedBasePreview?.items ?? []
          }
          loading={previewModalTarget === 'base' && selectedBaseBpLoading}
          error={previewModalTarget === 'base' ? selectedBaseBpError : loadedBp?.extractionWarning ?? null}
          yawDeg={previewModalTarget === 'import' ? yawDeg : 0}
          nudgeZ={previewModalTarget === 'import' ? nudgeZ : 0}
          baseRadiusCm={DEFAULT_BASE_RADIUS_CM}
        />,
        document.body,
      )}
    </>
  );
}
