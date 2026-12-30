import { useMemo, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  Check,
  Copy,
  Edit3,
  Fingerprint,
  GitMerge,
  Loader2,
  Search,
  Shield,
  Trash2,
  Upload,
  UserPlus,
  Users,
} from 'lucide-react';
import {
  addWorldPlayer,
  changeWorldPlayerUid,
  deleteWorldPlayer,
  mergeWorldPlayers,
  swapPlayerUids,
  transferPlayerBetweenSaves,
} from '../api/saveApi';
import type { PalInstance, PlayerProfile, WorldSaveState } from '../types/palstudio';
import { generateUid32, normalizeUid, reassignPlayerGuildInWorld } from '../utils/worldOps';

interface PlayersManagerViewProps {
  world: WorldSaveState;
  activePlayerId: string | null;
  readOnlyMode?: boolean;
  onSelectPlayerForEdit: (playerId: string) => void;
  onUpdateWorld: (updater: (prev: WorldSaveState) => WorldSaveState) => void;
  onWorldReplaced: (nextWorld: WorldSaveState) => void;
  onNotify: (msg: string) => void;
}

type ManagerPanel = 'add' | 'merge' | 'swap' | 'uid' | 'import';

export function PlayersManagerView({
  world,
  activePlayerId,
  readOnlyMode = false,
  onSelectPlayerForEdit,
  onUpdateWorld,
  onWorldReplaced,
  onNotify,
}: PlayersManagerViewProps) {
  const players = world.players ?? [];
  const guilds = world.guilds ?? [];

  const [query, setQuery] = useState('');
  const [activePanel, setActivePanel] = useState<ManagerPanel>('add');
  const [busy, setBusy] = useState(false);
  const [copiedUid, setCopiedUid] = useState<string | null>(null);

  // Add / Clone state
  const [newName, setNewName] = useState('New Survivor');
  const [newLevel, setNewLevel] = useState(1);
  const [newUid, setNewUid] = useState('');
  const [newGuildId, setNewGuildId] = useState(guilds[0]?.id ?? '');
  const [templateUid, setTemplateUid] = useState(players[0]?.playerUid ?? '');

  // Delete confirmation state
  const [deleteTargetUid, setDeleteTargetUid] = useState<string | null>(null);
  const [deletePalAction, setDeletePalAction] = useState<'delete' | 'transfer'>('transfer');
  const [deleteTransferToUid, setDeleteTransferToUid] = useState(players[0]?.playerUid ?? '');

  // Merge state
  const [mergeSourceUid, setMergeSourceUid] = useState(players[0]?.playerUid ?? '');
  const [mergeTargetUid, setMergeTargetUid] = useState(players[1]?.playerUid ?? players[0]?.playerUid ?? '');
  const [mergePals, setMergePals] = useState(true);
  const [mergeTech, setMergeTech] = useState(true);
  const [mergeMissions, setMergeMissions] = useState(true);
  const [mergeExploration, setMergeExploration] = useState(true);
  const [mergeInventory, setMergeInventory] = useState(true);
  const [transferGuildLeadership, setTransferGuildLeadership] = useState(true);
  const [deleteSourceAfter, setDeleteSourceAfter] = useState(false);

  // Swap state
  const [swapUidA, setSwapUidA] = useState(players[0]?.playerUid ?? '');
  const [swapUidB, setSwapUidB] = useState(players[1]?.playerUid ?? '');

  // Change Single UID state
  const [changeUidTarget, setChangeUidTarget] = useState(players[0]?.playerUid ?? '');
  const [changeUidNew, setChangeUidNew] = useState('');

  // Import player from another save
  const importInputRef = useRef<HTMLInputElement | null>(null);
  const [importFiles, setImportFiles] = useState<File[]>([]);
  const [importSrcUid, setImportSrcUid] = useState('');
  const [importTgtUid, setImportTgtUid] = useState(players[0]?.playerUid ?? '');
  const [importPals, setImportPals] = useState(true);
  const [importTech, setImportTech] = useState(true);
  const [importInv, setImportInv] = useState(true);
  const [importChar, setImportChar] = useState(true);
  const [importAppearance, setImportAppearance] = useState(true);

  const palStatsByPlayer = useMemo(() => {
    const map = new Map<string, { party: number; palbox: number; dimension: number; total: number }>();
    for (const pl of players) {
      map.set(pl.id, { party: 0, palbox: 0, dimension: 0, total: 0 });
    }
    for (const p of world.pals) {
      const entry = map.get(p.ownerPlayerId);
      if (!entry) continue;
      entry.total += 1;
      if (p.container === 'party') entry.party += 1;
      else if (p.container === 'palbox') entry.palbox += 1;
      else if (p.container === 'dimension') entry.dimension += 1;
    }
    return map;
  }, [players, world.pals]);

  const guildNameById = useMemo(() => {
    const m = new Map<string, string>();
    for (const g of guilds) m.set(g.id, g.name);
    return m;
  }, [guilds]);

  const filteredPlayers = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return players;
    return players.filter((p) => {
      const gName = guildNameById.get(p.guildId) || '';
      return (
        p.name.toLowerCase().includes(q) ||
        p.playerUid.toLowerCase().includes(q) ||
        gName.toLowerCase().includes(q)
      );
    });
  }, [players, query, guildNameById]);

  const handleCopy = async (uid: string) => {
    try {
      await navigator.clipboard.writeText(uid);
      setCopiedUid(uid);
      setTimeout(() => setCopiedUid(null), 1500);
    } catch {
      // Clipboard unavailable
    }
  };

  const guardReadOnly = (): boolean => {
    if (readOnlyMode) {
      onNotify('Read-Only Mode is active — disable Dry-Run/Read-Only before modifying players.');
      return true;
    }
    return false;
  };

  const handleAddPlayer = async () => {
    if (guardReadOnly()) return;
    const trimmedName = newName.trim() || 'New Survivor';
    const desiredUid = normalizeUid(newUid) || generateUid32();
    if (players.some((p) => normalizeUid(p.playerUid) === desiredUid)) {
      onNotify('That Player UID already exists in this save. Pick a unique 32-hex UID.');
      return;
    }
    setBusy(true);
    try {
      if (world.sessionId) {
        const res = await addWorldPlayer({
          sessionId: world.sessionId,
          name: trimmedName,
          playerUid: desiredUid,
          templateUid: templateUid || undefined,
          level: Math.max(1, Math.min(80, newLevel)),
          guildId: newGuildId || guilds[0]?.id,
        });
        if (!res.ok) {
          onNotify(res.error);
          return;
        }
        if (res.world) onWorldReplaced(res.world);
        onNotify(`Added player "${trimmedName}" (${res.playerUid.slice(0, 8)}…) with save backup.`);
      } else {
        const tmpl =
          players.find((p) => normalizeUid(p.playerUid) === normalizeUid(templateUid)) ?? players[0];
        const targetGuild = newGuildId || tmpl?.guildId || guilds[0]?.id || 'guild-1';
        const cloned: PlayerProfile = tmpl
          ? {
              ...tmpl,
              id: desiredUid,
              playerUid: desiredUid,
              name: trimmedName,
              level: Math.max(1, Math.min(80, newLevel)),
              guildId: targetGuild,
              inventory: [],
              keyItems: [],
              unlockedTechIds: [],
              completedMissionIds: [],
              playerSavFile: `${desiredUid.toUpperCase()}.sav`,
            }
          : {
              id: desiredUid,
              playerUid: desiredUid,
              name: trimmedName,
              guildId: targetGuild,
              level: Math.max(1, Math.min(80, newLevel)),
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
              techPoints: 5,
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
            };
        onUpdateWorld((prev) => ({
          ...prev,
          players: [...prev.players, cloned],
          guilds: prev.guilds.map((g) =>
            g.id !== targetGuild
              ? g
              : {
                  ...g,
                  members: [...(g.members ?? []), { playerUid: desiredUid, name: trimmedName }],
                  memberCount: (g.members?.length ?? g.memberCount) + 1,
                },
          ),
        }));
        onNotify(`Added player "${trimmedName}" (${desiredUid.slice(0, 8)}…) to workspace.`);
      }
      setNewUid('');
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmDeletePlayer = async (target: PlayerProfile) => {
    if (guardReadOnly()) return;
    if (players.length <= 1) {
      onNotify('Cannot delete the only remaining player in the world.');
      return;
    }
    const fallbackRecipient = players.find((p) => p.id !== target.id);
    const recipientUid =
      deletePalAction === 'transfer'
        ? deleteTransferToUid && normalizeUid(deleteTransferToUid) !== normalizeUid(target.playerUid)
          ? deleteTransferToUid
          : fallbackRecipient?.playerUid
        : undefined;

    setBusy(true);
    try {
      if (world.sessionId) {
        const res = await deleteWorldPlayer({
          sessionId: world.sessionId,
          playerUid: target.playerUid,
          palAction: deletePalAction,
          transferToUid: recipientUid,
        });
        if (!res.ok) {
          onNotify(res.error);
          return;
        }
        if (res.world) onWorldReplaced(res.world);
        onNotify(
          `Deleted "${target.name}" (${res.transferredPals} Pals transferred, ${res.deletedPals} deleted).`,
        );
      } else {
        const targetNorm = normalizeUid(target.playerUid);
        const recPlayer = players.find((p) => normalizeUid(p.playerUid) === normalizeUid(recipientUid));
        onUpdateWorld((prev) => {
          const nextPlayers = prev.players.filter((p) => p.id !== target.id);
          const nextPals: PalInstance[] = [];
          for (const pal of prev.pals) {
            if (pal.ownerPlayerId !== target.id) {
              nextPals.push(pal);
            } else if (deletePalAction === 'transfer' && recPlayer) {
              nextPals.push({
                ...pal,
                ownerPlayerId: recPlayer.id,
                container: pal.container === 'party' ? 'palbox' : pal.container,
              });
            }
          }
          const nextGuilds = prev.guilds.map((g) => {
            const members = (g.members ?? []).filter((m) => normalizeUid(m.playerUid) !== targetNorm);
            const isAdmin = normalizeUid(g.adminPlayerUid) === targetNorm;
            return {
              ...g,
              members,
              memberCount: members.length,
              adminPlayerUid: isAdmin ? members[0]?.playerUid ?? '' : g.adminPlayerUid,
              leaderName: isAdmin ? members[0]?.name ?? 'None' : g.leaderName,
            };
          });
          return { ...prev, players: nextPlayers, pals: nextPals, guilds: nextGuilds };
        });
        onNotify(`Deleted "${target.name}" from workspace.`);
      }
      setDeleteTargetUid(null);
    } finally {
      setBusy(false);
    }
  };

  const handleMergePlayers = async () => {
    if (guardReadOnly()) return;
    if (!mergeSourceUid || !mergeTargetUid || normalizeUid(mergeSourceUid) === normalizeUid(mergeTargetUid)) {
      onNotify('Select two distinct players to merge (Source -> Target).');
      return;
    }
    setBusy(true);
    try {
      if (world.sessionId) {
        const res = await mergeWorldPlayers({
          sessionId: world.sessionId,
          sourceUid: mergeSourceUid,
          targetUid: mergeTargetUid,
          mergePals,
          mergeTech,
          mergeMissions,
          mergeExploration,
          mergeInventory,
          transferGuildLeadership,
          deleteSourceAfter,
        });
        if (!res.ok) {
          onNotify(res.error);
          return;
        }
        if (res.world) onWorldReplaced(res.world);
        onNotify(`Merged player data (${res.transferredPals ?? 0} Pals moved) with save backup.`);
      } else {
        const src = players.find((p) => normalizeUid(p.playerUid) === normalizeUid(mergeSourceUid));
        const tgt = players.find((p) => normalizeUid(p.playerUid) === normalizeUid(mergeTargetUid));
        if (!src || !tgt) return;
        onUpdateWorld((prev) => {
          const mergedTech = mergeTech
            ? [...new Set([...tgt.unlockedTechIds, ...src.unlockedTechIds])]
            : tgt.unlockedTechIds;
          const mergedMissions = mergeMissions
            ? [...new Set([...tgt.completedMissionIds, ...src.completedMissionIds])]
            : tgt.completedMissionIds;
          const mergedFastTravel = mergeExploration
            ? [...new Set([...(tgt.unlockedFastTravelIds ?? []), ...(src.unlockedFastTravelIds ?? [])])]
            : tgt.unlockedFastTravelIds;
          const nextPlayers = prev.players
            .filter((p) => !(deleteSourceAfter && p.id === src.id))
            .map((p) =>
              p.id !== tgt.id
                ? p
                : {
                    ...p,
                    unlockedTechIds: mergedTech,
                    techPoints: mergeTech ? p.techPoints + src.techPoints : p.techPoints,
                    ancientTechPoints: mergeTech ? p.ancientTechPoints + src.ancientTechPoints : p.ancientTechPoints,
                    completedMissionIds: mergedMissions,
                    unlockedFastTravelIds: mergedFastTravel,
                  },
            );
          const nextPals = mergePals
            ? prev.pals.map((pal) =>
                pal.ownerPlayerId === src.id
                  ? { ...pal, ownerPlayerId: tgt.id, container: pal.container === 'party' ? 'palbox' : pal.container }
                  : pal,
              )
            : deleteSourceAfter
              ? prev.pals.filter((pal) => pal.ownerPlayerId !== src.id)
              : prev.pals;
          return { ...prev, players: nextPlayers, pals: nextPals };
        });
        onNotify(`Merged "${src.name}" into "${tgt.name}".`);
      }
    } finally {
      setBusy(false);
    }
  };

  const handleSwapPlayers = async () => {
    if (guardReadOnly()) return;
    if (!swapUidA || !swapUidB || normalizeUid(swapUidA) === normalizeUid(swapUidB)) {
      onNotify('Select two different players to swap.');
      return;
    }
    setBusy(true);
    try {
      if (world.sessionId) {
        const res = await swapPlayerUids({ sessionId: world.sessionId, uidA: swapUidA, uidB: swapUidB });
        if (!res.ok) {
          onNotify(res.error);
          return;
        }
        if (res.world) onWorldReplaced(res.world);
        onNotify('Swapped Player UIDs cleanly across Level.sav and Players/*.sav.');
      } else {
        const normA = normalizeUid(swapUidA);
        const normB = normalizeUid(swapUidB);
        onUpdateWorld((prev) => ({
          ...prev,
          players: prev.players.map((p) => {
            const n = normalizeUid(p.playerUid);
            if (n === normA) return { ...p, playerUid: swapUidB };
            if (n === normB) return { ...p, playerUid: swapUidA };
            return p;
          }),
          guilds: prev.guilds.map((g) => ({
            ...g,
            adminPlayerUid:
              normalizeUid(g.adminPlayerUid) === normA
                ? swapUidB
                : normalizeUid(g.adminPlayerUid) === normB
                  ? swapUidA
                  : g.adminPlayerUid,
            members: (g.members ?? []).map((m) => {
              const n = normalizeUid(m.playerUid);
              if (n === normA) return { ...m, playerUid: swapUidB };
              if (n === normB) return { ...m, playerUid: swapUidA };
              return m;
            }),
          })),
        }));
        onNotify('Swapped player UIDs in workspace.');
      }
    } finally {
      setBusy(false);
    }
  };

  const handleChangeUid = async () => {
    if (guardReadOnly()) return;
    const cleanNew = normalizeUid(changeUidNew);
    if (!changeUidTarget || cleanNew.length < 8) {
      onNotify('Enter a valid target 32-character hex UID (or generate one).');
      return;
    }
    if (players.some((p) => normalizeUid(p.playerUid) === cleanNew)) {
      onNotify('That UID already belongs to another player. Use Swap Players instead.');
      return;
    }
    setBusy(true);
    try {
      if (world.sessionId) {
        const res = await changeWorldPlayerUid({
          sessionId: world.sessionId,
          oldUid: changeUidTarget,
          newUid: cleanNew,
        });
        if (!res.ok) {
          onNotify(res.error);
          return;
        }
        if (res.world) onWorldReplaced(res.world);
        onNotify(`Updated player UID to ${cleanNew.slice(0, 8)}…`);
      } else {
        const oldNorm = normalizeUid(changeUidTarget);
        onUpdateWorld((prev) => ({
          ...prev,
          players: prev.players.map((p) =>
            normalizeUid(p.playerUid) === oldNorm ? { ...p, playerUid: cleanNew } : p,
          ),
          guilds: prev.guilds.map((g) => ({
            ...g,
            adminPlayerUid: normalizeUid(g.adminPlayerUid) === oldNorm ? cleanNew : g.adminPlayerUid,
            members: (g.members ?? []).map((m) =>
              normalizeUid(m.playerUid) === oldNorm ? { ...m, playerUid: cleanNew } : m,
            ),
          })),
        }));
        onNotify(`Updated player UID to ${cleanNew.slice(0, 8)}…`);
      }
      setChangeUidNew('');
    } finally {
      setBusy(false);
    }
  };

  const handleImportPlayer = async () => {
    if (guardReadOnly()) return;
    if (importFiles.length === 0 || !importSrcUid.trim()) {
      onNotify('Select source save files and specify the source Player UID to import.');
      return;
    }
    setBusy(true);
    try {
      const res = await transferPlayerBetweenSaves({
        sourceFiles: importFiles,
        sessionId: world.sessionId,
        sourcePlayerUid: importSrcUid.trim(),
        targetPlayerUid: importTgtUid || undefined,
        transferCharacter: importChar,
        transferInventory: importInv,
        transferPals: importPals,
        transferTech: importTech,
        transferAppearance: importAppearance,
      });
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { error?: string };
        onNotify(err.error || 'Player import failed.');
        return;
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'palforge-imported-player-save.zip';
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      onNotify('Exported merged save ZIP with imported player data.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto max-w-[1440px] px-4 py-5 sm:px-6 space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white/95 px-5 py-4 dark:border-[#232938] dark:bg-[#11151e]/95">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-blue-500/15 text-blue-500">
            <Users className="h-5 w-5" />
          </div>
          <div>
            <h1 className="font-display text-xl font-bold text-slate-900 dark:text-white">
              Player Roster &amp; Account Operations
            </h1>
            <p className="text-xs text-slate-500">
              {players.length} real player{players.length === 1 ? '' : 's'} detected in save · Add, Clone, Delete, Swap, Merge, Reassign Guild, or Change UID
            </p>
          </div>
        </div>
        <div className="relative min-w-[240px]">
          <Search className="pointer-events-none absolute top-2.5 left-3 h-3.5 w-3.5 text-slate-400" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search player name, UID, or guild…"
            className="h-9 w-full rounded-md border border-slate-300 bg-slate-50 pl-8 pr-3 text-xs focus:border-blue-500 focus:outline-none dark:border-[#2d3548] dark:bg-[#0d111a]"
          />
        </div>
      </div>

      <div className="grid gap-5 lg:grid-cols-[1fr_420px]">
        {/* Left: Real Player Roster */}
        <section className="space-y-2.5">
          {filteredPlayers.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-300 py-14 text-center text-xs text-slate-500 dark:border-[#2d3548]">
              No matching players found.
            </div>
          ) : (
            filteredPlayers.map((player) => {
              const stats = palStatsByPlayer.get(player.id) ?? {
                party: 0,
                palbox: 0,
                dimension: 0,
                total: 0,
              };
              const isActive = player.id === activePlayerId;
              const confirmingDelete = deleteTargetUid === player.playerUid;
              const otherPlayers = players.filter((p) => p.id !== player.id);

              return (
                <div
                  key={player.id}
                  className={`rounded-xl border bg-white/95 p-4 transition-colors dark:bg-[#11151e]/95 ${
                    isActive
                      ? 'border-blue-500/70 ring-1 ring-blue-500/30'
                      : 'border-slate-200 dark:border-[#232938]'
                  }`}
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-display text-base font-bold text-slate-900 dark:text-white">
                          {player.name}
                        </span>
                        <span className="rounded bg-blue-500/15 px-1.5 py-0.5 font-mono text-[10px] font-bold text-blue-500 dark:text-blue-300">
                          Lv.{player.level}
                        </span>
                        {isActive && (
                          <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 font-mono text-[10px] font-bold text-emerald-500">
                            Active
                          </span>
                        )}
                        <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] text-slate-500 dark:bg-[#1a2030] dark:text-slate-400">
                          {player.playerDataSource === 'level_sav_only' ? 'Level.sav only' : 'Players/*.sav'}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-3 font-mono text-[11px] text-slate-500">
                        <button
                          type="button"
                          onClick={() => void handleCopy(player.playerUid)}
                          className="inline-flex items-center gap-1 hover:text-blue-400"
                          title="Copy full Player UID"
                        >
                          <span>UID: {player.playerUid}</span>
                          {copiedUid === player.playerUid ? (
                            <Check className="h-3 w-3 text-emerald-400" />
                          ) : (
                            <Copy className="h-3 w-3" />
                          )}
                        </button>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 pt-1 text-[11px] text-slate-500">
                        <span>
                          Party: <strong className="font-mono text-slate-700 dark:text-slate-200">{stats.party}/5</strong>
                        </span>
                        <span>·</span>
                        <span>
                          Palbox: <strong className="font-mono text-slate-700 dark:text-slate-200">{stats.palbox}</strong>
                        </span>
                        <span>·</span>
                        <span>
                          DPS: <strong className="font-mono text-slate-700 dark:text-slate-200">{stats.dimension}</strong>
                        </span>
                        {guilds.length > 0 && (
                          <>
                            <span>·</span>
                            <label className="inline-flex items-center gap-1">
                              <Shield className="h-3 w-3 text-blue-400" />
                              <select
                                value={player.guildId}
                                disabled={readOnlyMode}
                                onChange={(e) => {
                                  const nextGid = e.target.value;
                                  onUpdateWorld((prev) => reassignPlayerGuildInWorld(prev, player.playerUid, nextGid));
                                  onNotify(`Moved "${player.name}" to ${guildNameById.get(nextGid) ?? 'Guild'}.`);
                                }}
                                className="rounded border border-slate-300 bg-slate-50 px-1.5 py-0.5 text-[11px] dark:border-[#2d3548] dark:bg-[#0d111a]"
                              >
                                {guilds.map((g) => (
                                  <option key={g.id} value={g.id}>
                                    {g.name}
                                  </option>
                                ))}
                              </select>
                            </label>
                          </>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => onSelectPlayerForEdit(player.id)}
                        className="inline-flex h-8 items-center gap-1.5 rounded-md bg-blue-600 px-3 text-xs font-semibold text-white hover:bg-blue-500"
                      >
                        <Edit3 className="h-3.5 w-3.5" />
                        Edit Player
                      </button>
                      {players.length > 1 && (
                        <button
                          type="button"
                          onClick={() => {
                            setDeleteTargetUid(confirmingDelete ? null : player.playerUid);
                            setDeleteTransferToUid(otherPlayers[0]?.playerUid ?? '');
                          }}
                          title="Delete Player"
                          className="inline-flex h-8 items-center gap-1 rounded-md border border-rose-500/40 bg-rose-500/10 px-2.5 text-xs font-semibold text-rose-500 hover:bg-rose-500/20"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          Delete
                        </button>
                      )}
                    </div>
                  </div>

                  {confirmingDelete && (
                    <div className="mt-3 space-y-2.5 rounded-lg border border-rose-500/40 bg-rose-500/10 p-3 text-xs">
                      <div className="font-semibold text-rose-600 dark:text-rose-300">
                        Delete &ldquo;{player.name}&rdquo; ({stats.total} owned Pals)?
                      </div>
                      <div className="flex flex-wrap items-center gap-4">
                        <label className="flex items-center gap-1.5">
                          <input
                            type="radio"
                            checked={deletePalAction === 'transfer'}
                            onChange={() => setDeletePalAction('transfer')}
                          />
                          <span>Transfer Pals to:</span>
                        </label>
                        {deletePalAction === 'transfer' && (
                          <select
                            value={deleteTransferToUid}
                            onChange={(e) => setDeleteTransferToUid(e.target.value)}
                            className="h-7 rounded border border-slate-300 bg-white px-2 text-xs dark:border-[#2d3548] dark:bg-[#0d111a]"
                          >
                            {otherPlayers.map((op) => (
                              <option key={op.id} value={op.playerUid}>
                                {op.name} ({op.playerUid.slice(0, 8)})
                              </option>
                            ))}
                          </select>
                        )}
                        <label className="flex items-center gap-1.5">
                          <input
                            type="radio"
                            checked={deletePalAction === 'delete'}
                            onChange={() => setDeletePalAction('delete')}
                          />
                          <span>Delete all owned Pals permanently</span>
                        </label>
                      </div>
                      <div className="flex justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setDeleteTargetUid(null)}
                          className="rounded border border-slate-300 px-2.5 py-1 text-[11px] dark:border-[#2d3548]"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleConfirmDeletePlayer(player)}
                          className="inline-flex items-center gap-1 rounded bg-rose-600 px-3 py-1 text-[11px] font-semibold text-white hover:bg-rose-500 disabled:opacity-50"
                        >
                          {busy && <Loader2 className="h-3 w-3 animate-spin" />}
                          Confirm Delete
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </section>

        {/* Right: Multi-Action Workbench */}
        <aside className="rounded-xl border border-slate-200 bg-white/95 p-4 dark:border-[#232938] dark:bg-[#11151e]/95 h-fit space-y-4">
          <div className="grid grid-cols-5 gap-1 rounded-lg border border-slate-200 bg-slate-50 p-1 text-[11px] font-semibold dark:border-[#232938] dark:bg-[#0d111a]">
            {(
              [
                ['add', 'Add', UserPlus],
                ['merge', 'Merge', GitMerge],
                ['swap', 'Swap', ArrowLeftRight],
                ['uid', 'UID', Fingerprint],
                ['import', 'Import', Upload],
              ] as const
            ).map(([id, label, Icon]) => (
              <button
                key={id}
                type="button"
                onClick={() => setActivePanel(id)}
                className={`flex flex-col items-center justify-center gap-0.5 rounded-md py-1.5 transition-colors ${
                  activePanel === id
                    ? 'bg-blue-600 text-white shadow'
                    : 'text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                <span>{label}</span>
              </button>
            ))}
          </div>

          {activePanel === 'add' && (
            <div className="space-y-3 text-xs">
              <div>
                <div className="font-semibold text-slate-900 dark:text-white">Add or Clone Player</div>
                <p className="text-[11px] text-slate-500">
                  Creates a new survivor slot (Players/*.sav + Level.sav CharacterSaveParameterMap + containers).
                </p>
              </div>
              <label className="block space-y-1">
                <span className="font-mono text-[10px] uppercase text-slate-500">Player Name</span>
                <input
                  type="text"
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  className="h-8 w-full rounded border border-slate-300 bg-slate-50 px-2.5 text-xs dark:border-[#2d3548] dark:bg-[#0d111a]"
                />
              </label>
              <div className="grid grid-cols-2 gap-2">
                <label className="block space-y-1">
                  <span className="font-mono text-[10px] uppercase text-slate-500">Level</span>
                  <input
                    type="number"
                    min={1}
                    max={80}
                    value={newLevel}
                    onChange={(e) => setNewLevel(Math.max(1, Math.min(80, Number(e.target.value) || 1)))}
                    className="h-8 w-full rounded border border-slate-300 bg-slate-50 px-2.5 font-mono text-xs dark:border-[#2d3548] dark:bg-[#0d111a]"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="font-mono text-[10px] uppercase text-slate-500">Assign Guild</span>
                  <select
                    value={newGuildId}
                    onChange={(e) => setNewGuildId(e.target.value)}
                    className="h-8 w-full rounded border border-slate-300 bg-slate-50 px-2 text-xs dark:border-[#2d3548] dark:bg-[#0d111a]"
                  >
                    {guilds.map((g) => (
                      <option key={g.id} value={g.id}>
                        {g.name}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <label className="block space-y-1">
                <span className="font-mono text-[10px] uppercase text-slate-500">Clone Template From</span>
                <select
                  value={templateUid}
                  onChange={(e) => setTemplateUid(e.target.value)}
                  className="h-8 w-full rounded border border-slate-300 bg-slate-50 px-2 text-xs dark:border-[#2d3548] dark:bg-[#0d111a]"
                >
                  {players.map((p) => (
                    <option key={p.id} value={p.playerUid}>
                      {p.name} (Lv.{p.level})
                    </option>
                  ))}
                </select>
              </label>
              <div className="space-y-1">
                <div className="flex items-center justify-between">
                  <span className="font-mono text-[10px] uppercase text-slate-500">Custom 32-Hex UID (Optional)</span>
                  <button
                    type="button"
                    onClick={() => setNewUid(generateUid32())}
                    className="text-[10px] font-semibold text-blue-500 hover:underline"
                  >
                    Generate UID
                  </button>
                </div>
                <input
                  type="text"
                  value={newUid}
                  onChange={(e) => setNewUid(e.target.value)}
                  placeholder="Leave blank to auto-generate"
                  className="h-8 w-full rounded border border-slate-300 bg-slate-50 px-2.5 font-mono text-xs dark:border-[#2d3548] dark:bg-[#0d111a]"
                />
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleAddPlayer()}
                className="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-md bg-blue-600 text-xs font-semibold text-white hover:bg-blue-500 disabled:opacity-50"
              >
                {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <UserPlus className="h-3.5 w-3.5" />}
                Add Player to World
              </button>
            </div>
          )}

          {activePanel === 'merge' && (
            <div className="space-y-3 text-xs">
              <div>
                <div className="font-semibold text-slate-900 dark:text-white">Merge Player A &rarr; Player B</div>
                <p className="text-[11px] text-slate-500">
                  Combine two player profiles by toggling which progression, Pals, and items move to Target.
                </p>
              </div>
              <label className="block space-y-1">
                <span className="font-mono text-[10px] uppercase text-slate-500">Source Player (From)</span>
                <select
                  value={mergeSourceUid}
                  onChange={(e) => setMergeSourceUid(e.target.value)}
                  className="h-8 w-full rounded border border-slate-300 bg-slate-50 px-2 text-xs dark:border-[#2d3548] dark:bg-[#0d111a]"
                >
                  {players.map((p) => (
                    <option key={p.id} value={p.playerUid}>
                      {p.name} ({p.playerUid.slice(0, 8)})
                    </option>
                  ))}
                </select>
              </label>
              <label className="block space-y-1">
                <span className="font-mono text-[10px] uppercase text-slate-500">Target Player (Into)</span>
                <select
                  value={mergeTargetUid}
                  onChange={(e) => setMergeTargetUid(e.target.value)}
                  className="h-8 w-full rounded border border-slate-300 bg-slate-50 px-2 text-xs dark:border-[#2d3548] dark:bg-[#0d111a]"
                >
                  {players.map((p) => (
                    <option key={p.id} value={p.playerUid}>
                      {p.name} ({p.playerUid.slice(0, 8)})
                    </option>
                  ))}
                </select>
              </label>
              <div className="space-y-1.5 rounded-lg border border-slate-200 bg-slate-50 p-2.5 dark:border-[#232938] dark:bg-[#0d111a]">
                {(
                  [
                    [mergePals, setMergePals, 'Move Pals (Palbox, Party & Dimension)'],
                    [mergeTech, setMergeTech, 'Merge Technologies & Tech Points'],
                    [mergeMissions, setMergeMissions, 'Merge Completed Missions'],
                    [mergeExploration, setMergeExploration, 'Merge Effigies, Fast Travel & Relics'],
                    [mergeInventory, setMergeInventory, 'Merge Bag & Key Inventory'],
                    [transferGuildLeadership, setTransferGuildLeadership, 'Transfer Guild Leadership to Target'],
                    [deleteSourceAfter, setDeleteSourceAfter, 'Delete Source Player After Merge'],
                  ] as const
                ).map(([checked, setter, label]) => (
                  <label key={label} className="flex cursor-pointer items-center gap-2 text-[11px]">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => setter(!checked)}
                      className="accent-blue-500"
                    />
                    <span>{label}</span>
                  </label>
                ))}
              </div>
              <button
                type="button"
                disabled={busy || players.length < 2}
                onClick={() => void handleMergePlayers()}
                className="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-md bg-emerald-600 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
              >
                {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <GitMerge className="h-3.5 w-3.5" />}
                Merge Selected Players
              </button>
            </div>
          )}

          {activePanel === 'swap' && (
            <div className="space-y-3 text-xs">
              <div>
                <div className="font-semibold text-slate-900 dark:text-white">Swap Two Players</div>
                <p className="text-[11px] text-slate-500">
                  Atomically exchanges two players&apos; UIDs across <code className="font-mono">Level.sav</code> and <code className="font-mono">Players/*.sav</code> (fixes Host/Client slot swaps).
                </p>
              </div>
              <label className="block space-y-1">
                <span className="font-mono text-[10px] uppercase text-slate-500">Player A</span>
                <select
                  value={swapUidA}
                  onChange={(e) => setSwapUidA(e.target.value)}
                  className="h-8 w-full rounded border border-slate-300 bg-slate-50 px-2 text-xs dark:border-[#2d3548] dark:bg-[#0d111a]"
                >
                  {players.map((p) => (
                    <option key={p.id} value={p.playerUid}>
                      {p.name} ({p.playerUid.slice(0, 8)})
                    </option>
                  ))}
                </select>
              </label>
              <label className="block space-y-1">
                <span className="font-mono text-[10px] uppercase text-slate-500">Player B</span>
                <select
                  value={swapUidB}
                  onChange={(e) => setSwapUidB(e.target.value)}
                  className="h-8 w-full rounded border border-slate-300 bg-slate-50 px-2 text-xs dark:border-[#2d3548] dark:bg-[#0d111a]"
                >
                  {players.map((p) => (
                    <option key={p.id} value={p.playerUid}>
                      {p.name} ({p.playerUid.slice(0, 8)})
                    </option>
                  ))}
                </select>
              </label>
              <button
                type="button"
                disabled={busy || players.length < 2}
                onClick={() => void handleSwapPlayers()}
                className="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-md bg-violet-600 text-xs font-semibold text-white hover:bg-violet-500 disabled:opacity-50"
              >
                {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ArrowLeftRight className="h-3.5 w-3.5" />}
                Swap Player UIDs
              </button>
            </div>
          )}

          {activePanel === 'uid' && (
            <div className="space-y-3 text-xs">
              <div>
                <div className="font-semibold text-slate-900 dark:text-white">Change Single Player UID</div>
                <p className="text-[11px] text-slate-500">
                  Rebinds an existing player&apos;s <code className="font-mono">*.sav</code> filename, Guild membership, and Pal ownership to a new Steam/Dedicated Server UID.
                </p>
              </div>
              <label className="block space-y-1">
                <span className="font-mono text-[10px] uppercase text-slate-500">Target Player</span>
                <select
                  value={changeUidTarget}
                  onChange={(e) => setChangeUidTarget(e.target.value)}
                  className="h-8 w-full rounded border border-slate-300 bg-slate-50 px-2 text-xs dark:border-[#2d3548] dark:bg-[#0d111a]"
                >
                  {players.map((p) => (
                    <option key={p.id} value={p.playerUid}>
                      {p.name} ({p.playerUid.slice(0, 8)})
                    </option>
                  ))}
                </select>
              </label>
              <div className="space-y-1">
                <div className="flex items-center justify-between">
                  <span className="font-mono text-[10px] uppercase text-slate-500">New 32-Hex UID</span>
                  <button
                    type="button"
                    onClick={() => setChangeUidNew(generateUid32())}
                    className="text-[10px] font-semibold text-blue-500 hover:underline"
                  >
                    Generate UID
                  </button>
                </div>
                <input
                  type="text"
                  value={changeUidNew}
                  onChange={(e) => setChangeUidNew(e.target.value)}
                  placeholder="32 hex characters (no dashes needed)"
                  className="h-8 w-full rounded border border-slate-300 bg-slate-50 px-2.5 font-mono text-xs dark:border-[#2d3548] dark:bg-[#0d111a]"
                />
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleChangeUid()}
                className="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-md bg-blue-600 text-xs font-semibold text-white hover:bg-blue-500 disabled:opacity-50"
              >
                {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Fingerprint className="h-3.5 w-3.5" />}
                Update Player UID
              </button>
            </div>
          )}

          {activePanel === 'import' && (
            <div className="space-y-3 text-xs">
              <div>
                <div className="font-semibold text-slate-900 dark:text-white">Import Player From Another Save</div>
                <p className="text-[11px] text-slate-500">
                  Select another save folder containing <code className="font-mono">Level.sav</code> and <code className="font-mono">Players/*.sav</code> to transfer into this world.
                </p>
              </div>
              <input
                ref={importInputRef}
                type="file"
                multiple
                className="hidden"
                onChange={(e) => {
                  const files = Array.from(e.target.files ?? []);
                  setImportFiles(files);
                  const sav = files.find((f) => /^[0-9a-f]{32}\.sav$/i.test(f.name));
                  if (sav && !importSrcUid) {
                    setImportSrcUid(sav.name.replace(/\.sav$/i, ''));
                  }
                }}
              />
              <button
                type="button"
                onClick={() => importInputRef.current?.click()}
                className="flex w-full items-center justify-center gap-2 rounded-md border border-dashed border-slate-300 bg-slate-50 py-2.5 text-xs font-semibold hover:border-blue-500 dark:border-[#2d3548] dark:bg-[#0d111a]"
              >
                <Upload className="h-3.5 w-3.5 text-blue-500" />
                {importFiles.length > 0 ? `${importFiles.length} save files selected` : 'Select Source Save Files'}
              </button>
              <label className="block space-y-1">
                <span className="font-mono text-[10px] uppercase text-slate-500">Source Player UID</span>
                <input
                  type="text"
                  value={importSrcUid}
                  onChange={(e) => setImportSrcUid(e.target.value)}
                  placeholder="e.g. 00000000000000000000000000000001"
                  className="h-8 w-full rounded border border-slate-300 bg-slate-50 px-2.5 font-mono text-xs dark:border-[#2d3548] dark:bg-[#0d111a]"
                />
              </label>
              <label className="block space-y-1">
                <span className="font-mono text-[10px] uppercase text-slate-500">Target Slot (Optional)</span>
                <select
                  value={importTgtUid}
                  onChange={(e) => setImportTgtUid(e.target.value)}
                  className="h-8 w-full rounded border border-slate-300 bg-slate-50 px-2 text-xs dark:border-[#2d3548] dark:bg-[#0d111a]"
                >
                  {players.map((p) => (
                    <option key={p.id} value={p.playerUid}>
                      Overwrite/Merge into {p.name}
                    </option>
                  ))}
                  <option value="">Keep original Source UID (add as new)</option>
                </select>
              </label>
              <div className="space-y-1 rounded-lg border border-slate-200 bg-slate-50 p-2.5 dark:border-[#232938] dark:bg-[#0d111a]">
                {(
                  [
                    [importChar, setImportChar, 'Character Level & Stats'],
                    [importInv, setImportInv, 'Inventory & Equipment'],
                    [importPals, setImportPals, 'Owned Pals'],
                    [importTech, setImportTech, 'Technologies & Points'],
                    [importAppearance, setImportAppearance, 'Character Appearance'],
                  ] as const
                ).map(([checked, setter, label]) => (
                  <label key={label} className="flex cursor-pointer items-center gap-2 text-[11px]">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => setter(!checked)}
                      className="accent-blue-500"
                    />
                    <span>{label}</span>
                  </label>
                ))}
              </div>
              <button
                type="button"
                disabled={busy || importFiles.length === 0 || !importSrcUid.trim()}
                onClick={() => void handleImportPlayer()}
                className="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-md bg-blue-600 text-xs font-semibold text-white hover:bg-blue-500 disabled:opacity-50"
              >
                {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />}
                Import Player &amp; Download ZIP
              </button>
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}
