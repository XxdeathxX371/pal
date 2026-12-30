import { useMemo, useState } from 'react';
import {
  ArrowRightLeft,
  Box,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Crown,
  ExternalLink,
  FlaskConical,
  GitBranch,
  HeartPulse,
  Layers,
  MapPin,
  Package,
  Plus,
  Search,
  Shield,
  Sparkles,
  Trash2,
  Unlock,
  UserPlus,
  Users,
} from 'lucide-react';
import { ENTITY_MAP, ITEM_LIST, ITEM_MAP } from '../assets/entities';
import rawLabData from '../data/palstudio/labResearchData.json';
import type {
  GuildInfo,
  InventorySlot,
  PalInstance,
  WorldSaveState,
} from '../types/palstudio';
import {
  deleteBaseFromWorld,
  generateUid32,
  normalizeUid,
  reassignPlayerGuildInWorld,
  transferBaseToGuild,
} from '../utils/worldOps';
import { BlueprintModal } from './BlueprintModal';
import { EntitySprite, ItemSprite } from './Sprites';

interface LabResearchDef {
  id: string;
  name: string;
  description: string | null;
  category: string;
  subCategory: string;
  requireResearchId: string | null;
  workAmount: number;
  materials: { id: string; count: number }[];
  effectType: string;
  effectValue: number;
  effectWorkSuitability: string;
  isEssential: boolean;
}

const LAB_RESEARCH_LIST = rawLabData as LabResearchDef[];
const LAB_MAP = new Map<string, LabResearchDef>(LAB_RESEARCH_LIST.map((r) => [r.id, r]));

const LAB_CATEGORIES = [
  { key: 'Handcraft', label: 'Handiwork' },
  { key: 'Mining', label: 'Mining' },
  { key: 'Deforest', label: 'Lumbering' },
  { key: 'EmitFlame', label: 'Kindling' },
  { key: 'Watering', label: 'Watering' },
  { key: 'Seeding', label: 'Planting' },
  { key: 'GenerateElectricity', label: 'Electricity' },
  { key: 'ProductMedicine', label: 'Medicine' },
  { key: 'Cool', label: 'Cooling' },
];

type GuildTab = 'pals' | 'storage' | 'chest' | 'lab';

interface GuildViewProps {
  world: WorldSaveState;
  onUpdateWorld: (updater: (prev: WorldSaveState) => WorldSaveState) => void;
  onSelectPal: (uid: string) => void;
  onAddPalToBase: (baseIndex: number) => void;
  onViewBaseOnMap: (coord: { wx: number; wy: number; label: string }) => void;
  onOpenPlayer?: (playerUid: string) => void;
  onNotify: (msg: string) => void;
}

function getItemLabel(id: string): string {
  return ITEM_MAP[id]?.name || id.replace(/_/g, ' ');
}

function getItemIcon(id: string): string {
  return ITEM_MAP[id]?.icon || '';
}

function getGuildLabWork(guild: GuildInfo, researchId: string): number {
  const entry = (guild.labResearch ?? []).find((r) => r.researchId === researchId);
  return entry?.workAmount ?? 0;
}

export function GuildView({
  world,
  onUpdateWorld,
  onSelectPal,
  onAddPalToBase,
  onViewBaseOnMap,
  onOpenPlayer,
  onNotify,
}: GuildViewProps) {
  const guilds = world.guilds ?? [];
  const [selectedGuildIdx, setSelectedGuildIdx] = useState(0);
  const [baseIdx, setBaseIdx] = useState(0);
  const [activeTab, setActiveTab] = useState<GuildTab>('pals');
  const [selectedPalUids, setSelectedPalUids] = useState<Set<string>>(new Set());
  const [palQuery, setPalQuery] = useState('');
  const [storageSearch, setStorageSearch] = useState('');
  const [selectedContainerId, setSelectedContainerId] = useState<string | null>(null);
  const [chestSearch, setChestSearch] = useState('');
  const [addItemId, setAddItemId] = useState('Stone');
  const [addItemQty, setAddItemQty] = useState(100);
  const [selectedLabCat, setSelectedLabCat] = useState('Handcraft');
  const [selectedLabId, setSelectedLabId] = useState<string | null>(null);
  const [confirmDeleteGuild, setConfirmDeleteGuild] = useState(false);
  const [confirmDeleteBase, setConfirmDeleteBase] = useState(false);
  const [deleteBaseWorkerAction, setDeleteBaseWorkerAction] = useState<'palbox' | 'delete'>('palbox');
  const [invitePlayerUid, setInvitePlayerUid] = useState('');
  const [mergeGuildTargetId, setMergeGuildTargetId] = useState('');
  const [transferBaseTargetGuildId, setTransferBaseTargetGuildId] = useState('');
  const [copiedUid, setCopiedUid] = useState<string | null>(null);
  const [blueprintOpen, setBlueprintOpen] = useState(false);

  const safeGuildIdx = Math.min(selectedGuildIdx, Math.max(0, guilds.length - 1));
  const guild = guilds[safeGuildIdx];

  const bases = guild?.bases ?? [];
  const safeBaseIdx = Math.min(baseIdx, Math.max(0, bases.length - 1));
  const currentBase = bases[safeBaseIdx] ?? null;

  // Base pals for selected base index (global 1-indexed across all guilds)
  const priorBasesCount = guilds
    .slice(0, safeGuildIdx)
    .reduce((acc, g) => acc + (g.bases?.length ?? 0), 0);
  const baseNumber = priorBasesCount + safeBaseIdx + 1;
  const basePals = useMemo(() => {
    const q = palQuery.trim().toLowerCase();
    return world.pals
      .filter((p) => p.container === 'base' && (p.baseIndex ?? 1) === baseNumber)
      .filter((p) => {
        if (!q) return true;
        const name = ENTITY_MAP[p.entityId]?.name || p.entityId;
        return name.toLowerCase().includes(q) || (p.nickname || '').toLowerCase().includes(q);
      });
  }, [world.pals, baseNumber, palQuery]);

  // Summed storage inventory across current base's storage containers
  const storageContainers = currentBase?.storageContainers ?? [];
  const summedInventory = useMemo(() => {
    const map = new Map<string, { itemId: string; total: number; containers: number }>();
    for (const sc of storageContainers) {
      const seenHere = new Set<string>();
      for (const s of sc.slots) {
        if (!s.itemId || s.quantity <= 0) continue;
        const cur = map.get(s.itemId) ?? { itemId: s.itemId, total: 0, containers: 0 };
        cur.total += s.quantity;
        if (!seenHere.has(s.itemId)) {
          cur.containers += 1;
          seenHere.add(s.itemId);
        }
        map.set(s.itemId, cur);
      }
    }
    const q = storageSearch.trim().toLowerCase();
    return [...map.values()]
      .filter((x) => !q || getItemLabel(x.itemId).toLowerCase().includes(q) || x.itemId.toLowerCase().includes(q))
      .sort((a, b) => b.total - a.total);
  }, [storageContainers, storageSearch]);

  const activeStorageContainer =
    storageContainers.find((c) => c.id === selectedContainerId) ?? storageContainers[0] ?? null;

  // Lab Research tree grouped by tier/prerequisite depth
  const categoryLabNodes = useMemo(() => {
    const list = LAB_RESEARCH_LIST.filter((r) => r.category === selectedLabCat);
    const depthCache = new Map<string, number>();
    const getDepth = (id: string, stack = new Set<string>()): number => {
      if (depthCache.has(id)) return depthCache.get(id)!;
      if (stack.has(id)) return 0;
      const node = LAB_MAP.get(id);
      if (!node || !node.requireResearchId || !LAB_MAP.has(node.requireResearchId)) {
        depthCache.set(id, 0);
        return 0;
      }
      const nextStack = new Set(stack);
      nextStack.add(id);
      const d = getDepth(node.requireResearchId, nextStack) + 1;
      depthCache.set(id, d);
      return d;
    };
    const tiers = new Map<number, LabResearchDef[]>();
    for (const r of list) {
      const d = getDepth(r.id);
      const arr = tiers.get(d) ?? [];
      arr.push(r);
      tiers.set(d, arr);
    }
    return [...tiers.entries()].sort((a, b) => a[0] - b[0]);
  }, [selectedLabCat]);

  const selectedLabNode = selectedLabId ? LAB_MAP.get(selectedLabId) ?? null : null;

  const totalLabCount = LAB_RESEARCH_LIST.length;
  const completedLabCount = useMemo(() => {
    if (!guild) return 0;
    return LAB_RESEARCH_LIST.filter((r) => getGuildLabWork(guild, r.id) >= r.workAmount).length;
  }, [guild]);

  if (!guild) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-16 text-center">
        <Shield className="mx-auto h-10 w-10 text-slate-400" />
        <h2 className="mt-3 font-display text-xl font-bold">No Guild Found</h2>
        <p className="mt-1 text-xs text-slate-500">
          Open a Palworld save containing <code className="font-mono">GroupSaveDataMap</code> guild records.
        </p>
      </div>
    );
  }

  const updateCurrentGuild = (fn: (g: GuildInfo) => GuildInfo) => {
    onUpdateWorld((prev) => ({
      ...prev,
      guilds: prev.guilds.map((g, i) => (i === safeGuildIdx ? fn(g) : g)),
    }));
  };

  const handleHealPals = (uids?: Set<string>) => {
    let count = 0;
    onUpdateWorld((prev) => ({
      ...prev,
      pals: prev.pals.map((p) => {
        if (p.container === 'base' && (p.baseIndex ?? 1) === baseNumber && (!uids || uids.has(p.uid))) {
          count += 1;
          return { ...p, hp: p.maxHp, hunger: 100, san: 100 };
        }
        return p;
      }),
    }));
    onNotify(`Healed ${count} base pal${count === 1 ? '' : 's'} to full HP, Hunger & SAN.`);
  };

  const handleDeleteSelectedPals = () => {
    if (selectedPalUids.size === 0) return;
    const count = selectedPalUids.size;
    onUpdateWorld((prev) => ({
      ...prev,
      pals: prev.pals.filter((p) => !selectedPalUids.has(p.uid)),
    }));
    setSelectedPalUids(new Set());
    onNotify(`Removed ${count} pal${count === 1 ? '' : 's'} from ${currentBase?.name ?? 'base'}.`);
  };

  const handleSetResearchWork = (ids: string[], mode: 'complete' | 'reset') => {
    updateCurrentGuild((g) => {
      const map = new Map<string, number>((g.labResearch ?? []).map((r) => [r.researchId, r.workAmount]));
      for (const id of ids) {
        const def = LAB_MAP.get(id);
        if (!def) continue;
        if (mode === 'complete') map.set(id, def.workAmount);
        else map.delete(id);
      }
      return {
        ...g,
        labResearch: [...map.entries()].map(([researchId, workAmount]) => ({ researchId, workAmount })),
      };
    });
    onNotify(
      mode === 'complete'
        ? `Unlocked ${ids.length} lab research item${ids.length === 1 ? '' : 's'}.`
        : `Reset ${ids.length} lab research item${ids.length === 1 ? '' : 's'}.`,
    );
  };

  const handleUnlockNodeWithPrereqs = (node: LabResearchDef) => {
    const ids: string[] = [];
    const seen = new Set<string>();
    const collect = (id: string) => {
      if (seen.has(id)) return;
      seen.add(id);
      const def = LAB_MAP.get(id);
      if (!def) return;
      if (def.requireResearchId) collect(def.requireResearchId);
      ids.push(id);
    };
    collect(node.id);
    handleSetResearchWork(ids, 'complete');
  };

  const handleChestSlotChange = (slotIndex: number, itemId: string, quantity: number) => {
    updateCurrentGuild((g) => {
      const next = [...(g.guildChest ?? [])];
      const existing = next.findIndex((s) => s.slotIndex === slotIndex);
      if (!itemId || quantity <= 0) {
        if (existing >= 0) next.splice(existing, 1);
      } else if (existing >= 0) {
        next[existing] = { slotIndex, itemId, quantity };
      } else {
        next.push({ slotIndex, itemId, quantity });
      }
      next.sort((a, b) => a.slotIndex - b.slotIndex);
      return { ...g, guildChest: next };
    });
  };

  const handleAddChestItem = () => {
    if (!addItemId || addItemQty <= 0) return;
    const occupied = new Set((guild.guildChest ?? []).map((s) => s.slotIndex));
    const maxSlots = guild.guildChestSlotCount ?? 54;
    let free = 0;
    while (occupied.has(free) && free < maxSlots) free += 1;
    if (free >= maxSlots) {
      onNotify('Guild chest is full.');
      return;
    }
    handleChestSlotChange(free, addItemId, addItemQty);
    onNotify(`Added ${addItemQty}× ${getItemLabel(addItemId)} to Guild Chest.`);
  };

  const handleStorageSlotQty = (containerId: string, slotIndex: number, quantity: number) => {
    updateCurrentGuild((g) => ({
      ...g,
      bases: g.bases.map((b, i) => {
        if (i !== safeBaseIdx) return b;
        return {
          ...b,
          storageContainers: (b.storageContainers ?? []).map((sc) => {
            if (sc.id !== containerId) return sc;
            const nextSlots: InventorySlot[] =
              quantity <= 0
                ? sc.slots.filter((s) => s.slotIndex !== slotIndex)
                : sc.slots.map((s) => (s.slotIndex === slotIndex ? { ...s, quantity } : s));
            return { ...sc, slots: nextSlots };
          }),
        };
      }),
    }));
  };

  const chestFiltered = (guild.guildChest ?? []).filter((s) => {
    const q = chestSearch.trim().toLowerCase();
    return !q || getItemLabel(s.itemId).toLowerCase().includes(q) || s.itemId.toLowerCase().includes(q);
  });

  const handleCopyUid = async (uid: string) => {
    try {
      await navigator.clipboard.writeText(uid);
      setCopiedUid(uid);
      setTimeout(() => setCopiedUid(null), 1600);
    } catch {}
  };

  return (
    <div className="mx-auto max-w-[1440px] px-4 py-5 sm:px-6">
      <div className="grid gap-5 lg:grid-cols-[310px_1fr]">
        {/* Left Sidebar: Guild Header, Switcher, Tabs, Context Actions */}
        <aside className="space-y-4">
          <div className="rounded-xl border border-slate-200 bg-white/95 p-4 dark:border-[#232938] dark:bg-[#11151e]/95 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Shield className="h-4.5 w-4.5 text-blue-500" />
                <span className="font-mono text-[10px] font-bold uppercase tracking-wider text-slate-500">
                  Guild Editor
                </span>
              </div>
              {guilds.length > 1 && (
                <select
                  value={safeGuildIdx}
                  onChange={(e) => {
                    setSelectedGuildIdx(Number(e.target.value));
                    setBaseIdx(0);
                    setSelectedPalUids(new Set());
                  }}
                  className="h-7 rounded border border-slate-300 bg-white px-1.5 text-[11px] dark:border-[#2d3548] dark:bg-[#0d111a]"
                >
                  {guilds.map((g, i) => (
                    <option key={g.id} value={i}>
                      {g.name} ({g.bases.length} base{g.bases.length === 1 ? '' : 's'})
                    </option>
                  ))}
                </select>
              )}
            </div>

            <div className="space-y-1">
              <label className="font-mono text-[10px] uppercase text-slate-500">Guild Name</label>
              <input
                type="text"
                value={guild.name}
                onChange={(e) => updateCurrentGuild((g) => ({ ...g, name: e.target.value }))}
                className="h-9 w-full rounded-md border border-slate-300 bg-slate-50 px-2.5 text-sm font-bold text-slate-900 focus:border-blue-500 focus:outline-none dark:border-[#2c3448] dark:bg-[#0d111a] dark:text-white"
              />
            </div>

            <div className="grid grid-cols-2 gap-2 text-xs">
              <div className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-2 dark:border-[#232938] dark:bg-[#0d111a]">
                <div className="font-mono text-[10px] uppercase text-slate-500">Base Camp Lv</div>
                <input
                  type="number"
                  min={1}
                  max={30}
                  value={guild.baseCampLevel ?? currentBase?.level ?? 1}
                  onChange={(e) => {
                    const lv = Math.max(1, Math.min(30, Number(e.target.value) || 1));
                    updateCurrentGuild((g) => ({
                      ...g,
                      baseCampLevel: lv,
                      bases: g.bases.map((b) => ({ ...b, level: lv })),
                    }));
                  }}
                  className="mt-0.5 w-full bg-transparent font-mono text-sm font-bold focus:outline-none"
                />
              </div>
              <div className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-2 dark:border-[#232938] dark:bg-[#0d111a]">
                <div className="font-mono text-[10px] uppercase text-slate-500">Lab Progress</div>
                <div className="mt-0.5 font-mono text-sm font-bold text-emerald-500">
                  {completedLabCount}/{totalLabCount}
                </div>
              </div>
            </div>

            {/* Members & Leadership */}
            <div className="border-t border-slate-200 pt-3 dark:border-[#232938] space-y-2">
              <div className="flex items-center justify-between text-[11px] font-semibold text-slate-500">
                <span className="flex items-center gap-1.5">
                  <Users className="h-3.5 w-3.5" />
                  Members ({guild.members?.length || guild.memberCount})
                </span>
                <span className="truncate font-mono text-[10px] text-amber-500">
                  Leader: {guild.leaderName}
                </span>
              </div>
              <div className="max-h-48 space-y-1.5 overflow-y-auto pr-0.5">
                {(guild.members ?? []).map((m, idx) => {
                  const leaderUid = guild.adminPlayerUid || guild.members?.[0]?.playerUid || '';
                  const isLeader = leaderUid
                    ? normalizeUid(m.playerUid) === normalizeUid(leaderUid)
                    : idx === 0;
                  const otherGuilds = guilds.filter((g) => g.id !== guild.id);
                  return (
                    <div
                      key={m.playerUid}
                      className="space-y-1 rounded-md border border-slate-200/70 bg-slate-50 px-2 py-1.5 text-[11px] dark:border-[#212838] dark:bg-[#0d111a]"
                    >
                      <div className="flex items-center justify-between gap-1.5">
                        <div className="flex min-w-0 items-center gap-1.5">
                          {isLeader && <Crown className="h-3 w-3 shrink-0 text-amber-400" />}
                          <span className="truncate font-semibold">{m.name}</span>
                        </div>
                        <div className="flex shrink-0 items-center gap-1">
                          {!isLeader && (
                            <button
                              type="button"
                              title="Make Guild Leader"
                              onClick={() => {
                                updateCurrentGuild((g) => ({
                                  ...g,
                                  adminPlayerUid: m.playerUid,
                                  leaderName: m.name,
                                }));
                                onNotify(`Promoted "${m.name}" to Guild Leader.`);
                              }}
                              className="rounded p-1 text-slate-400 hover:bg-amber-500/15 hover:text-amber-400"
                            >
                              <Crown className="h-3 w-3" />
                            </button>
                          )}
                          {onOpenPlayer && (
                            <button
                              type="button"
                              title="Open in Player Editor"
                              onClick={() => onOpenPlayer(m.playerUid)}
                              className="rounded p-1 text-slate-400 hover:bg-blue-500/15 hover:text-blue-400"
                            >
                              <ExternalLink className="h-3 w-3" />
                            </button>
                          )}
                          {(guild.members?.length ?? 0) > 1 && (
                            <button
                              type="button"
                              title="Split Member into New Solo Guild"
                              onClick={() => {
                                const newGid = generateUid32();
                                onUpdateWorld((prev) => {
                                  const moved = reassignPlayerGuildInWorld(
                                    {
                                      ...prev,
                                      guilds: [
                                        ...prev.guilds,
                                        {
                                          id: newGid,
                                          name: `${m.name}'s Guild`,
                                          adminPlayerUid: m.playerUid,
                                          leaderName: m.name,
                                          memberCount: 0,
                                          baseCampLevel: 1,
                                          members: [],
                                          bases: [],
                                        },
                                      ],
                                    },
                                    m.playerUid,
                                    newGid,
                                  );
                                  return moved;
                                });
                                onNotify(`Split "${m.name}" into new solo guild.`);
                              }}
                              className="rounded p-1 text-slate-400 hover:bg-violet-500/15 hover:text-violet-400"
                            >
                              <GitBranch className="h-3 w-3" />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => void handleCopyUid(m.playerUid)}
                            title={`Copy UID ${m.playerUid}`}
                            className="inline-flex items-center gap-0.5 font-mono text-[10px] text-slate-400 hover:text-blue-400"
                          >
                            <span>{m.playerUid.slice(0, 6)}</span>
                            {copiedUid === m.playerUid ? (
                              <Check className="h-2.5 w-2.5 text-emerald-400" />
                            ) : (
                              <Copy className="h-2.5 w-2.5" />
                            )}
                          </button>
                        </div>
                      </div>
                      {otherGuilds.length > 0 && (
                        <div className="flex items-center gap-1.5">
                          <span className="font-mono text-[9px] text-slate-400">Move:</span>
                          <select
                            value=""
                            onChange={(e) => {
                              const destGid = e.target.value;
                              if (!destGid) return;
                              onUpdateWorld((prev) => reassignPlayerGuildInWorld(prev, m.playerUid, destGid));
                              const destName = otherGuilds.find((g) => g.id === destGid)?.name ?? 'Guild';
                              onNotify(`Moved "${m.name}" to "${destName}".`);
                            }}
                            className="h-6 flex-1 rounded border border-slate-300 bg-white px-1.5 text-[10px] dark:border-[#2d3548] dark:bg-[#131722]"
                          >
                            <option value="">Move to another guild…</option>
                            {otherGuilds.map((og) => (
                              <option key={og.id} value={og.id}>
                                {og.name}
                              </option>
                            ))}
                          </select>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              {/* Pull / Add Existing World Player into This Guild */}
              {(() => {
                const memberUids = new Set((guild.members ?? []).map((m) => normalizeUid(m.playerUid)));
                const outsidePlayers = world.players.filter((p) => !memberUids.has(normalizeUid(p.playerUid)));
                if (outsidePlayers.length === 0) return null;
                const chosenUid =
                  invitePlayerUid && outsidePlayers.some((p) => p.playerUid === invitePlayerUid)
                    ? invitePlayerUid
                    : outsidePlayers[0].playerUid;
                return (
                  <div className="flex items-center gap-1.5 pt-1">
                    <select
                      value={chosenUid}
                      onChange={(e) => setInvitePlayerUid(e.target.value)}
                      className="h-7 min-w-0 flex-1 rounded border border-slate-300 bg-slate-50 px-1.5 text-[11px] dark:border-[#2d3548] dark:bg-[#0d111a]"
                    >
                      {outsidePlayers.map((op) => (
                        <option key={op.id} value={op.playerUid}>
                          {op.name} (Lv.{op.level})
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={() => {
                        const target = outsidePlayers.find((p) => p.playerUid === chosenUid);
                        if (!target) return;
                        onUpdateWorld((prev) => reassignPlayerGuildInWorld(prev, target.playerUid, guild.id));
                        onNotify(`Added "${target.name}" to "${guild.name}".`);
                      }}
                      className="inline-flex h-7 shrink-0 items-center gap-1 rounded bg-blue-600 px-2 text-[10px] font-semibold text-white hover:bg-blue-500"
                    >
                      <UserPlus className="h-3 w-3" />
                      Add
                    </button>
                  </div>
                );
              })()}
            </div>

            {guilds.length > 1 && (
              <div className="border-t border-slate-200 pt-3 dark:border-[#232938] space-y-2">
                {(() => {
                  const otherGuilds = guilds.filter((g) => g.id !== guild.id);
                  const tgtId =
                    mergeGuildTargetId && otherGuilds.some((g) => g.id === mergeGuildTargetId)
                      ? mergeGuildTargetId
                      : otherGuilds[0]?.id ?? '';
                  return (
                    <div className="space-y-1">
                      <div className="font-mono text-[9px] font-bold uppercase text-slate-400">
                        Merge Guild Into Another
                      </div>
                      <div className="flex items-center gap-1.5">
                        <select
                          value={tgtId}
                          onChange={(e) => setMergeGuildTargetId(e.target.value)}
                          className="h-7 min-w-0 flex-1 rounded border border-slate-300 bg-slate-50 px-1.5 text-[11px] dark:border-[#2d3548] dark:bg-[#0d111a]"
                        >
                          {otherGuilds.map((og) => (
                            <option key={og.id} value={og.id}>
                              {og.name}
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          onClick={() => {
                            if (!tgtId) return;
                            onUpdateWorld((prev) => {
                              let next = prev;
                              for (const b of guild.bases) {
                                next = transferBaseToGuild(next, guild.id, tgtId, b.baseId || b.id);
                              }
                              for (const m of guild.members ?? []) {
                                next = reassignPlayerGuildInWorld(next, m.playerUid, tgtId);
                              }
                              return {
                                ...next,
                                guilds: next.guilds.filter((g) => g.id !== guild.id),
                              };
                            });
                            setSelectedGuildIdx(0);
                            setBaseIdx(0);
                            onNotify(`Merged "${guild.name}" into target guild.`);
                          }}
                          className="inline-flex h-7 shrink-0 items-center gap-1 rounded border border-violet-500/40 bg-violet-500/15 px-2 text-[10px] font-semibold text-violet-500 hover:bg-violet-500/25 dark:text-violet-300"
                        >
                          <ArrowRightLeft className="h-3 w-3" />
                          Merge
                        </button>
                      </div>
                    </div>
                  );
                })()}

                {confirmDeleteGuild ? (
                  <div className="flex items-center justify-between gap-2 rounded-md border border-rose-500/40 bg-rose-500/10 p-2 text-[11px]">
                    <span className="text-rose-600 dark:text-rose-300">Remove guild?</span>
                    <div className="flex gap-1">
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteGuild(false)}
                        className="rounded border border-slate-300 px-2 py-0.5 text-[10px] dark:border-[#2d3548]"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          onUpdateWorld((prev) => {
                            let next = prev;
                            for (const b of guild.bases) {
                              next = deleteBaseFromWorld(next, guild.id, b.baseId || b.id, 'palbox').nextWorld;
                            }
                            return {
                              ...next,
                              guilds: next.guilds.filter((g) => g.id !== guild.id),
                            };
                          });
                          setConfirmDeleteGuild(false);
                          setSelectedGuildIdx(0);
                          setBaseIdx(0);
                          onNotify(`Removed guild "${guild.name}" from active workspace.`);
                        }}
                        className="rounded bg-rose-600 px-2 py-0.5 text-[10px] font-semibold text-white"
                      >
                        Delete
                      </button>
                    </div>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteGuild(true)}
                    className="inline-flex h-8 w-full items-center justify-center gap-1.5 rounded-md border border-rose-500/35 text-[11px] font-semibold text-rose-500 hover:bg-rose-500/10"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Delete Guild
                  </button>
                )}
              </div>
            )}
          </div>

          {/* Guild Navigation Tabs */}
          <nav className="grid grid-cols-2 gap-1.5 rounded-xl border border-slate-200 bg-white/95 p-1.5 dark:border-[#232938] dark:bg-[#11151e]/95">
            {(
              [
                ['pals', 'Base Pals', Sparkles],
                ['storage', 'Storage', Package],
                ['chest', 'Guild Chest', Box],
                ['lab', 'Lab Research', FlaskConical],
              ] as const
            ).map(([id, label, Icon]) => (
              <button
                key={id}
                type="button"
                onClick={() => setActiveTab(id)}
                className={`inline-flex h-9 items-center justify-center gap-1.5 rounded-lg text-xs font-semibold transition-colors ${
                  activeTab === id
                    ? 'bg-blue-600 text-white shadow'
                    : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-[#1c2333]'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {label}
              </button>
            ))}
          </nav>

          {/* Context Quick Actions */}
          {activeTab === 'pals' && currentBase && (
            <div className="rounded-xl border border-slate-200 bg-white/95 p-3.5 dark:border-[#232938] dark:bg-[#11151e]/95 space-y-2">
              <div className="font-mono text-[10px] font-bold uppercase tracking-wider text-slate-500">
                Base Quick Actions
              </div>
              <button
                type="button"
                onClick={() => onAddPalToBase(baseNumber)}
                className="inline-flex h-8 w-full items-center justify-center gap-1.5 rounded-md bg-blue-600 text-xs font-semibold text-white hover:bg-blue-500"
              >
                <Plus className="h-3.5 w-3.5" />
                Add Pal to Base
              </button>
              <button
                type="button"
                onClick={() => handleHealPals()}
                className="inline-flex h-8 w-full items-center justify-center gap-1.5 rounded-md border border-emerald-500/40 bg-emerald-500/10 text-xs font-semibold text-emerald-600 hover:bg-emerald-500/20 dark:text-emerald-300"
              >
                <HeartPulse className="h-3.5 w-3.5" />
                Heal All in Base ({basePals.length})
              </button>
              {selectedPalUids.size > 0 && (
                <>
                  <button
                    type="button"
                    onClick={() => handleHealPals(selectedPalUids)}
                    className="inline-flex h-8 w-full items-center justify-center gap-1.5 rounded-md border border-sky-500/40 bg-sky-500/10 text-xs font-semibold text-sky-600 dark:text-sky-300"
                  >
                    Heal Selected ({selectedPalUids.size})
                  </button>
                  <button
                    type="button"
                    onClick={handleDeleteSelectedPals}
                    className="inline-flex h-8 w-full items-center justify-center gap-1.5 rounded-md border border-rose-500/40 bg-rose-500/10 text-xs font-semibold text-rose-600 dark:text-rose-300"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Delete Selected ({selectedPalUids.size})
                  </button>
                </>
              )}
            </div>
          )}

          {activeTab === 'lab' && (
            <div className="rounded-xl border border-slate-200 bg-white/95 p-3.5 dark:border-[#232938] dark:bg-[#11151e]/95 space-y-2">
              <div className="font-mono text-[10px] font-bold uppercase tracking-wider text-slate-500">
                Lab Controls
              </div>
              <div className="grid grid-cols-1 gap-1">
                {LAB_CATEGORIES.map((c) => {
                  const catItems = LAB_RESEARCH_LIST.filter((r) => r.category === c.key);
                  const done = catItems.filter((r) => getGuildLabWork(guild, r.id) >= r.workAmount).length;
                  return (
                    <button
                      key={c.key}
                      type="button"
                      onClick={() => {
                        setSelectedLabCat(c.key);
                        setSelectedLabId(null);
                      }}
                      className={`flex items-center justify-between rounded-md px-2.5 py-1.5 text-xs font-semibold transition-colors ${
                        selectedLabCat === c.key
                          ? 'bg-blue-600 text-white'
                          : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-[#1b2232]'
                      }`}
                    >
                      <span>{c.label}</span>
                      <span className="font-mono text-[10px] opacity-80">
                        {done}/{catItems.length}
                      </span>
                    </button>
                  );
                })}
              </div>
              <div className="flex flex-col gap-1.5 border-t border-slate-200 pt-2.5 dark:border-[#232938]">
                <button
                  type="button"
                  onClick={() =>
                    handleSetResearchWork(
                      LAB_RESEARCH_LIST.filter((r) => r.category === selectedLabCat).map((r) => r.id),
                      'complete',
                    )
                  }
                  className="inline-flex h-8 w-full items-center justify-center gap-1.5 rounded-md bg-emerald-600 text-xs font-semibold text-white hover:bg-emerald-500"
                >
                  <Unlock className="h-3.5 w-3.5" />
                  Unlock All in Category
                </button>
                <button
                  type="button"
                  onClick={() =>
                    handleSetResearchWork(
                      LAB_RESEARCH_LIST.map((r) => r.id),
                      'complete',
                    )
                  }
                  className="inline-flex h-8 w-full items-center justify-center gap-1.5 rounded-md border border-blue-500/40 bg-blue-500/10 text-xs font-semibold text-blue-600 hover:bg-blue-500/20 dark:text-blue-300"
                >
                  Unlock All ({totalLabCount})
                </button>
              </div>
            </div>
          )}
        </aside>

        {/* Main Guild Content Area */}
        <section className="space-y-4 min-w-0">
          {/* Base Camp Pager (shown on Pals, Storage, Chest) */}
          {activeTab !== 'lab' && bases.length > 0 && currentBase && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white/95 px-4 py-3 dark:border-[#232938] dark:bg-[#11151e]/95">
              <div className="flex items-center gap-2 min-w-0">
                <button
                  type="button"
                  disabled={bases.length <= 1}
                  onClick={() => setBaseIdx((i) => (i - 1 + bases.length) % bases.length)}
                  className="flex h-8 w-8 items-center justify-center rounded-md border border-slate-300 hover:bg-slate-100 disabled:opacity-35 dark:border-[#2d3548] dark:hover:bg-[#1a2232]"
                >
                  <ChevronLeft className="h-4 w-4" />
                </button>
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-[10px] font-bold uppercase text-blue-500">
                      Base {safeBaseIdx + 1} / {bases.length}
                    </span>
                    <input
                      type="text"
                      value={currentBase.name}
                      onChange={(e) =>
                        updateCurrentGuild((g) => ({
                          ...g,
                          bases: g.bases.map((b, i) => (i === safeBaseIdx ? { ...b, name: e.target.value } : b)),
                        }))
                      }
                      className="rounded border border-transparent bg-transparent px-1 font-display text-sm font-bold hover:border-slate-300 focus:border-blue-500 focus:outline-none dark:hover:border-[#2d3548]"
                    />
                  </div>
                  <div className="font-mono text-[11px] text-slate-500">
                    Coords ({currentBase.mapX ?? currentBase.coordX}, {currentBase.mapY ?? currentBase.coordY}) · {currentBase.workerSlots} worker slots · {storageContainers.length} storage container{storageContainers.length === 1 ? '' : 's'}
                  </div>
                </div>
                <button
                  type="button"
                  disabled={bases.length <= 1}
                  onClick={() => setBaseIdx((i) => (i + 1) % bases.length)}
                  className="flex h-8 w-8 items-center justify-center rounded-md border border-slate-300 hover:bg-slate-100 disabled:opacity-35 dark:border-[#2d3548] dark:hover:bg-[#1a2232]"
                >
                  <ChevronRight className="h-4 w-4" />
                </button>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {guilds.length > 1 && (() => {
                  const otherGuilds = guilds.filter((g) => g.id !== guild.id);
                  const tgtId =
                    transferBaseTargetGuildId && otherGuilds.some((g) => g.id === transferBaseTargetGuildId)
                      ? transferBaseTargetGuildId
                      : otherGuilds[0]?.id ?? '';
                  return (
                    <div className="flex items-center gap-1">
                      <select
                        value={tgtId}
                        onChange={(e) => setTransferBaseTargetGuildId(e.target.value)}
                        className="h-8 rounded-md border border-slate-300 bg-white px-2 text-xs dark:border-[#2d3548] dark:bg-[#0d111a]"
                      >
                        {otherGuilds.map((og) => (
                          <option key={og.id} value={og.id}>
                            {og.name}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        onClick={() => {
                          if (!tgtId) return;
                          const bid = currentBase.baseId || currentBase.id;
                          onUpdateWorld((prev) => transferBaseToGuild(prev, guild.id, tgtId, bid));
                          setBaseIdx(0);
                          const destName = otherGuilds.find((g) => g.id === tgtId)?.name ?? 'Guild';
                          onNotify(`Transferred base "${currentBase.name}" to "${destName}".`);
                        }}
                        className="inline-flex h-8 items-center gap-1 rounded-md border border-violet-500/40 bg-violet-500/10 px-2.5 text-xs font-semibold text-violet-600 hover:bg-violet-500/20 dark:text-violet-300"
                      >
                        <ArrowRightLeft className="h-3.5 w-3.5" />
                        Transfer Base
                      </button>
                    </div>
                  );
                })()}
                <button
                  type="button"
                  onClick={() => setBlueprintOpen(true)}
                  className="inline-flex h-8 items-center gap-1.5 rounded-md border border-emerald-500/40 bg-emerald-500/10 px-3 text-xs font-semibold text-emerald-700 hover:bg-emerald-500/20 dark:text-emerald-300"
                >
                  <Layers className="h-3.5 w-3.5" />
                  Blueprint Copy / Paste
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const wx = typeof currentBase.unrealX === 'number' ? currentBase.unrealX : currentBase.coordX * 100;
                    const wy = typeof currentBase.unrealY === 'number' ? currentBase.unrealY : currentBase.coordY * 100;
                    onViewBaseOnMap({ wx, wy, label: currentBase.name });
                  }}
                  className="inline-flex h-8 items-center gap-1.5 rounded-md border border-blue-500/40 bg-blue-500/10 px-3 text-xs font-semibold text-blue-600 hover:bg-blue-500/20 dark:text-blue-300"
                >
                  <MapPin className="h-3.5 w-3.5" />
                  View on 3D Map
                </button>
                {!confirmDeleteBase ? (
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteBase(true)}
                    className="inline-flex h-8 items-center gap-1.5 rounded-md border border-rose-500/40 bg-rose-500/10 px-3 text-xs font-semibold text-rose-500 hover:bg-rose-500/20"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Delete Base
                  </button>
                ) : (
                  <div className="flex flex-wrap items-center gap-2 rounded-lg border border-rose-500/40 bg-rose-500/10 px-2.5 py-1 text-xs">
                    <select
                      value={deleteBaseWorkerAction}
                      onChange={(e) => setDeleteBaseWorkerAction(e.target.value as 'palbox' | 'delete')}
                      className="h-6 rounded border border-rose-500/30 bg-white px-1.5 text-[11px] dark:bg-[#0d111a]"
                    >
                      <option value="palbox">Recall workers to Palbox</option>
                      <option value="delete">Delete base workers too</option>
                    </select>
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteBase(false)}
                      className="rounded border border-slate-300 px-2 py-0.5 text-[11px] dark:border-[#2d3548]"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const bid = currentBase.baseId || currentBase.id;
                        const res = deleteBaseFromWorld(world, guild.id, bid, deleteBaseWorkerAction);
                        onUpdateWorld(() => res.nextWorld);
                        setConfirmDeleteBase(false);
                        setBaseIdx((i) => Math.max(0, Math.min(i, Math.max(0, bases.length - 2))));
                        setSelectedPalUids(new Set());
                        onNotify(
                          `Deleted base "${res.baseName}" (${res.recalledCount} workers returned to Palbox).`,
                        );
                      }}
                      className="rounded bg-rose-600 px-2.5 py-0.5 text-[11px] font-semibold text-white hover:bg-rose-500"
                    >
                      Confirm Delete
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* TAB 1: Base Pals */}
          {activeTab === 'pals' && (
            <div className="rounded-xl border border-slate-200 bg-white/95 p-4 dark:border-[#232938] dark:bg-[#11151e]/95 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="relative flex-1 min-w-[200px]">
                  <Search className="pointer-events-none absolute top-2.5 left-2.5 h-3.5 w-3.5 text-slate-400" />
                  <input
                    type="text"
                    value={palQuery}
                    onChange={(e) => setPalQuery(e.target.value)}
                    placeholder="Filter base pals…"
                    className="h-8 w-full rounded-md border border-slate-300 bg-slate-50 pl-8 pr-3 text-xs focus:border-blue-500 focus:outline-none dark:border-[#2d3548] dark:bg-[#0d111a]"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => {
                    if (selectedPalUids.size === basePals.length && basePals.length > 0) {
                      setSelectedPalUids(new Set());
                    } else {
                      setSelectedPalUids(new Set(basePals.map((p) => p.uid)));
                    }
                  }}
                  className="h-8 rounded-md border border-slate-300 px-2.5 text-xs font-semibold dark:border-[#2d3548]"
                >
                  {selectedPalUids.size === basePals.length && basePals.length > 0 ? 'Clear Selection' : 'Select All'}
                </button>
              </div>

              {basePals.length === 0 ? (
                <div className="rounded-lg border border-dashed border-slate-300 py-10 text-center text-xs text-slate-500 dark:border-[#2d3548]">
                  No Pals assigned to this base.
                </div>
              ) : (
                <div className="grid gap-2.5 sm:grid-cols-2 md:grid-cols-3 xl:grid-cols-4">
                  {basePals.map((pal: PalInstance) => {
                    const ent = ENTITY_MAP[pal.entityId];
                    const checked = selectedPalUids.has(pal.uid);
                    return (
                      <div
                        key={pal.uid}
                        className={`flex items-center gap-2.5 rounded-lg border p-2.5 transition-colors ${
                          checked
                            ? 'border-blue-500 bg-blue-500/10'
                            : 'border-slate-200 bg-slate-50 hover:border-blue-400/60 dark:border-[#252c3d] dark:bg-[#0d111a]'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => {
                            const next = new Set(selectedPalUids);
                            if (next.has(pal.uid)) next.delete(pal.uid);
                            else next.add(pal.uid);
                            setSelectedPalUids(next);
                          }}
                          className="accent-blue-500"
                        />
                        <button
                          type="button"
                          onClick={() => onSelectPal(pal.uid)}
                          className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                        >
                          <EntitySprite entityId={pal.entityId} sizeClass="w-10 h-10" instance={pal} />
                          <div className="min-w-0 flex-1">
                            <div className="truncate text-xs font-bold">
                              {pal.nickname || ent?.name || pal.entityId}
                            </div>
                            <div className="font-mono text-[10px] text-slate-500">
                              Lv.{pal.level} · SAN {Math.round(pal.san)}% · HP {Math.round(pal.hp)}/{Math.round(pal.maxHp)}
                            </div>
                          </div>
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* TAB 2: Base Storage */}
          {activeTab === 'storage' && (
            <div className="grid gap-4 xl:grid-cols-[300px_1fr]">
              <div className="rounded-xl border border-slate-200 bg-white/95 p-4 dark:border-[#232938] dark:bg-[#11151e]/95 space-y-3">
                <div className="font-mono text-[10px] font-bold uppercase tracking-wider text-slate-500">
                  Summed Base Inventory
                </div>
                <input
                  type="text"
                  value={storageSearch}
                  onChange={(e) => setStorageSearch(e.target.value)}
                  placeholder="Search items across containers…"
                  className="h-8 w-full rounded-md border border-slate-300 bg-slate-50 px-2.5 text-xs dark:border-[#2d3548] dark:bg-[#0d111a]"
                />
                <div className="max-h-[420px] space-y-1 overflow-y-auto">
                  {summedInventory.map((entry) => (
                    <div
                      key={entry.itemId}
                      className="flex items-center justify-between gap-2 rounded-md bg-slate-50 px-2 py-1.5 text-xs dark:bg-[#0d111a]"
                    >
                      <div className="flex min-w-0 items-center gap-2">
                        <ItemSprite itemId={entry.itemId} sizeClass="w-5 h-5" />
                        <span className="truncate font-medium">{getItemLabel(entry.itemId)}</span>
                      </div>
                      <span className="font-mono text-[11px] font-bold text-blue-500">
                        {entry.total.toLocaleString()}
                      </span>
                    </div>
                  ))}
                  {summedInventory.length === 0 && (
                    <div className="py-6 text-center text-xs text-slate-500">No items stored in base containers.</div>
                  )}
                </div>
              </div>

              <div className="rounded-xl border border-slate-200 bg-white/95 p-4 dark:border-[#232938] dark:bg-[#11151e]/95 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-sm font-bold">Base Storage Containers ({storageContainers.length})</div>
                  {storageContainers.length > 0 && (
                    <select
                      value={activeStorageContainer?.id ?? ''}
                      onChange={(e) => setSelectedContainerId(e.target.value)}
                      className="h-8 rounded-md border border-slate-300 bg-white px-2.5 text-xs dark:border-[#2d3548] dark:bg-[#0d111a]"
                    >
                      {storageContainers.map((sc, i) => (
                        <option key={sc.id} value={sc.id}>
                          #{i + 1} {sc.label} ({sc.slots.length}/{sc.slotCount})
                        </option>
                      ))}
                    </select>
                  )}
                </div>
                {!activeStorageContainer ? (
                  <div className="rounded-lg border border-dashed border-slate-300 py-10 text-center text-xs text-slate-500 dark:border-[#2d3548]">
                    No base storage containers detected in <code className="font-mono">MapObjectSaveData</code> for this base.
                  </div>
                ) : (
                  <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                    {activeStorageContainer.slots.map((slot) => (
                      <div
                        key={slot.slotIndex}
                        className="flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 p-2 dark:border-[#252c3d] dark:bg-[#0d111a]"
                      >
                        <ItemSprite itemId={slot.itemId} sizeClass="w-7 h-7" />
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-[11px] font-semibold">{getItemLabel(slot.itemId)}</div>
                          <div className="font-mono text-[10px] text-slate-500">Slot #{slot.slotIndex + 1}</div>
                        </div>
                        <input
                          type="number"
                          min={0}
                          max={999999}
                          value={slot.quantity}
                          onChange={(e) =>
                            handleStorageSlotQty(
                              activeStorageContainer.id,
                              slot.slotIndex,
                              Math.max(0, Number(e.target.value) || 0),
                            )
                          }
                          className="h-7 w-16 rounded border border-slate-300 bg-white px-1.5 text-right font-mono text-xs dark:border-[#2d3548] dark:bg-[#131722]"
                        />
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* TAB 3: Guild Chest */}
          {activeTab === 'chest' && (
            <div className="rounded-xl border border-slate-200 bg-white/95 p-4 dark:border-[#232938] dark:bg-[#11151e]/95 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="text-sm font-bold">Shared Guild Chest</div>
                  <div className="font-mono text-[11px] text-slate-500">
                    {(guild.guildChest ?? []).length} / {guild.guildChestSlotCount ?? 54} occupied slots
                    {guild.guildChestContainerId ? ` · Container ${guild.guildChestContainerId.slice(0, 8)}` : ''}
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={addItemId}
                    onChange={(e) => setAddItemId(e.target.value)}
                    className="h-8 max-w-[200px] rounded-md border border-slate-300 bg-white px-2 text-xs dark:border-[#2d3548] dark:bg-[#0d111a]"
                  >
                    {ITEM_LIST.slice(0, 250).map((it) => (
                      <option key={it.id} value={it.id}>
                        {it.name}
                      </option>
                    ))}
                  </select>
                  <input
                    type="number"
                    min={1}
                    max={999999}
                    value={addItemQty}
                    onChange={(e) => setAddItemQty(Math.max(1, Number(e.target.value) || 1))}
                    className="h-8 w-20 rounded-md border border-slate-300 bg-white px-2 font-mono text-xs dark:border-[#2d3548] dark:bg-[#0d111a]"
                  />
                  <button
                    type="button"
                    onClick={handleAddChestItem}
                    className="inline-flex h-8 items-center gap-1 rounded-md bg-blue-600 px-3 text-xs font-semibold text-white hover:bg-blue-500"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Add
                  </button>
                </div>
              </div>

              <input
                type="text"
                value={chestSearch}
                onChange={(e) => setChestSearch(e.target.value)}
                placeholder="Filter guild chest items…"
                className="h-8 w-full rounded-md border border-slate-300 bg-slate-50 px-3 text-xs dark:border-[#2d3548] dark:bg-[#0d111a]"
              />

              {chestFiltered.length === 0 ? (
                <div className="rounded-lg border border-dashed border-slate-300 py-10 text-center text-xs text-slate-500 dark:border-[#2d3548]">
                  Guild Chest is empty. Use the item picker above to add items.
                </div>
              ) : (
                <div className="grid gap-2 sm:grid-cols-2 md:grid-cols-3 xl:grid-cols-4">
                  {chestFiltered.map((slot) => (
                    <div
                      key={slot.slotIndex}
                      className="flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 p-2 dark:border-[#252c3d] dark:bg-[#0d111a]"
                    >
                      {getItemIcon(slot.itemId) ? (
                        <ItemSprite itemId={slot.itemId} sizeClass="w-7 h-7" />
                      ) : (
                        <Box className="h-6 w-6 shrink-0 text-slate-400" />
                      )}
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-[11px] font-semibold">{getItemLabel(slot.itemId)}</div>
                        <div className="font-mono text-[10px] text-slate-500">Slot #{slot.slotIndex + 1}</div>
                      </div>
                      <input
                        type="number"
                        min={0}
                        max={999999}
                        value={slot.quantity}
                        onChange={(e) =>
                          handleChestSlotChange(slot.slotIndex, slot.itemId, Math.max(0, Number(e.target.value) || 0))
                        }
                        className="h-7 w-16 rounded border border-slate-300 bg-white px-1.5 text-right font-mono text-xs dark:border-[#2d3548] dark:bg-[#131722]"
                      />
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* TAB 4: Lab Research Tree */}
          {activeTab === 'lab' && (
            <div className="grid gap-4 xl:grid-cols-[1fr_290px]">
              <div className="rounded-xl border border-slate-200 bg-white/95 p-4 dark:border-[#232938] dark:bg-[#11151e]/95 space-y-4 overflow-x-auto">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <div className="text-sm font-bold">
                      Pal Research Laboratory — {LAB_CATEGORIES.find((c) => c.key === selectedLabCat)?.label}
                    </div>
                    <div className="text-[11px] text-slate-500">
                      Click any node to inspect requirements, materials, and unlock or reset research progress.
                    </div>
                  </div>
                </div>

                <div className="flex items-start gap-6 pb-2">
                  {categoryLabNodes.map(([tier, nodes]) => (
                    <div key={tier} className="flex min-w-[175px] flex-col gap-3">
                      <div className="rounded bg-slate-100 px-2 py-0.5 text-center font-mono text-[10px] font-bold uppercase text-slate-500 dark:bg-[#181f2f]">
                        Tier {tier + 1}
                      </div>
                      {nodes.map((node) => {
                        const work = getGuildLabWork(guild, node.id);
                        const done = work >= node.workAmount;
                        const prereqDone =
                          !node.requireResearchId ||
                          getGuildLabWork(guild, node.requireResearchId) >=
                            (LAB_MAP.get(node.requireResearchId)?.workAmount ?? 0);
                        const active = selectedLabId === node.id;
                        const pct = node.workAmount > 0 ? Math.min(100, Math.round((work / node.workAmount) * 100)) : 0;

                        return (
                          <button
                            key={node.id}
                            type="button"
                            onClick={() => setSelectedLabId(node.id)}
                            className={`rounded-lg border p-2.5 text-left transition-colors ${
                              active
                                ? 'border-blue-500 ring-2 ring-blue-500/30 bg-blue-500/10'
                                : done
                                  ? 'border-emerald-500/50 bg-emerald-500/10 hover:bg-emerald-500/15'
                                  : prereqDone
                                    ? 'border-slate-300 bg-slate-50 hover:border-blue-400 dark:border-[#2d3548] dark:bg-[#0d111a]'
                                    : 'border-slate-200 bg-slate-100/60 opacity-65 dark:border-[#1f2636] dark:bg-[#0a0e16]'
                            }`}
                          >
                            <div className="flex items-start justify-between gap-1.5">
                              <span className="text-[11px] font-bold leading-snug">{node.name}</span>
                              {done && <Check className="h-3.5 w-3.5 shrink-0 text-emerald-500" />}
                            </div>
                            <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-[#1e2636]">
                              <div
                                className={`h-full transition-all ${done ? 'bg-emerald-500' : 'bg-blue-500'}`}
                                style={{ width: `${pct}%` }}
                              />
                            </div>
                            <div className="mt-1 flex justify-between font-mono text-[9px] text-slate-500">
                              <span>{pct}%</span>
                              <span>{node.effectValue > 0 ? `+${node.effectValue}` : node.effectValue}%</span>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  ))}
                </div>
              </div>

              {/* Lab Detail Panel */}
              <div className="rounded-xl border border-slate-200 bg-white/95 p-4 dark:border-[#232938] dark:bg-[#11151e]/95 space-y-3 h-fit">
                {!selectedLabNode ? (
                  <div className="py-10 text-center text-xs text-slate-500">
                    Select a research node from the tree to view details and unlock controls.
                  </div>
                ) : (
                  <>
                    <div>
                      <div className="font-mono text-[10px] uppercase text-blue-500">
                        {selectedLabNode.id}
                      </div>
                      <h3 className="text-sm font-bold">{selectedLabNode.name}</h3>
                    </div>
                    <div className="space-y-1.5 rounded-lg bg-slate-50 p-3 text-[11px] dark:bg-[#0d111a]">
                      <div className="flex justify-between">
                        <span className="text-slate-500">Effect</span>
                        <span className="font-mono font-bold text-emerald-500">
                          {selectedLabNode.effectType} ({selectedLabNode.effectValue > 0 ? '+' : ''}
                          {selectedLabNode.effectValue})
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-slate-500">Work Required</span>
                        <span className="font-mono font-semibold">
                          {getGuildLabWork(guild, selectedLabNode.id).toLocaleString()} / {selectedLabNode.workAmount.toLocaleString()}
                        </span>
                      </div>
                      {selectedLabNode.requireResearchId && (
                        <div className="flex justify-between">
                          <span className="text-slate-500">Prerequisite</span>
                          <span className="font-semibold">
                            {LAB_MAP.get(selectedLabNode.requireResearchId)?.name ?? selectedLabNode.requireResearchId}
                          </span>
                        </div>
                      )}
                    </div>

                    {selectedLabNode.materials.length > 0 && (
                      <div className="space-y-1.5">
                        <div className="font-mono text-[10px] font-bold uppercase text-slate-500">Materials</div>
                        {selectedLabNode.materials.map((mat) => (
                          <div
                            key={mat.id}
                            className="flex items-center justify-between rounded bg-slate-50 px-2 py-1 text-[11px] dark:bg-[#0d111a]"
                          >
                            <div className="flex items-center gap-1.5">
                              <ItemSprite itemId={mat.id} sizeClass="w-5 h-5" />
                              <span>{getItemLabel(mat.id)}</span>
                            </div>
                            <span className="font-mono font-bold">×{mat.count}</span>
                          </div>
                        ))}
                      </div>
                    )}

                    <div className="flex flex-col gap-1.5 pt-2">
                      <button
                        type="button"
                        onClick={() => handleUnlockNodeWithPrereqs(selectedLabNode)}
                        className="inline-flex h-8 w-full items-center justify-center gap-1.5 rounded-md bg-emerald-600 text-xs font-semibold text-white hover:bg-emerald-500"
                      >
                        <Unlock className="h-3.5 w-3.5" />
                        Complete (+ Prerequisites)
                      </button>
                      <button
                        type="button"
                        onClick={() => handleSetResearchWork([selectedLabNode.id], 'reset')}
                        className="inline-flex h-8 w-full items-center justify-center gap-1.5 rounded-md border border-slate-300 text-xs font-semibold hover:bg-slate-100 dark:border-[#2d3548] dark:hover:bg-[#1a2232]"
                      >
                        Reset Progress
                      </button>
                    </div>
                  </>
                )}
              </div>
            </div>
          )}
        </section>
      </div>

      {blueprintOpen && (
        <BlueprintModal
          world={world}
          initialBaseId={currentBase?.baseId || currentBase?.id}
          onClose={() => setBlueprintOpen(false)}
          onWorldReplaced={(nextWorld) => onUpdateWorld(() => nextWorld)}
          onNotify={onNotify}
        />
      )}
    </div>
  );
}
