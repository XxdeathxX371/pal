import type { GuildInfo, PalInstance, PlayerProfile, WorldSaveState } from '../types/palstudio';

export function normalizeUid(uid: string | undefined | null): string {
  return String(uid || '').replace(/-/g, '').trim().toLowerCase();
}

export function generateUid32(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID().replace(/-/g, '').toLowerCase();
  }
  let out = '';
  for (let i = 0; i < 32; i += 1) {
    out += Math.floor(Math.random() * 16).toString(16);
  }
  return out;
}

export function getGlobalBaseIndex(world: WorldSaveState, guildId: string, baseId: string): number {
  let idx = 0;
  for (const g of world.guilds ?? []) {
    for (const b of g.bases ?? []) {
      idx += 1;
      if (g.id === guildId && (b.baseId === baseId || b.id === baseId)) {
        return idx;
      }
    }
  }
  return -1;
}

/**
 * Deletes a base from a world safely:
 * - Removes the base from its guild.
 * - Recalls its base workers to owner's Palbox in open slots (or deletes if workerAction === 'delete').
 * - Decrements baseIndex for any remaining base workers positioned after the deleted base.
 */
export function deleteBaseFromWorld(
  world: WorldSaveState,
  guildId: string,
  baseId: string,
  workerAction: 'palbox' | 'delete' = 'palbox',
): { nextWorld: WorldSaveState; recalledCount: number; deletedWorkersCount: number; baseName: string } {
  let deletedGlobalIdx = -1;
  let runningIdx = 0;
  let baseName = 'Base';

  for (const g of world.guilds ?? []) {
    for (const b of g.bases ?? []) {
      runningIdx += 1;
      if ((g.id === guildId || !guildId) && (b.baseId === baseId || b.id === baseId)) {
        deletedGlobalIdx = runningIdx;
        baseName = b.name || baseName;
        break;
      }
    }
    if (deletedGlobalIdx !== -1) break;
  }

  if (deletedGlobalIdx === -1) {
    return { nextWorld: world, recalledCount: 0, deletedWorkersCount: 0, baseName };
  }

  const nextGuilds: GuildInfo[] = (world.guilds ?? []).map((g) => {
    const filtered = (g.bases ?? []).filter((b) => b.baseId !== baseId && b.id !== baseId);
    return filtered.length === (g.bases ?? []).length ? g : { ...g, bases: filtered };
  });

  // Track occupied Palbox slots per owner so recalled workers never collide
  const usedPalboxSlotsByOwner = new Map<string, Set<number>>();
  for (const p of world.pals) {
    if (p.container === 'palbox') {
      const set = usedPalboxSlotsByOwner.get(p.ownerPlayerId) ?? new Set<number>();
      set.add(p.slotIndex);
      usedPalboxSlotsByOwner.set(p.ownerPlayerId, set);
    }
  }

  let recalledCount = 0;
  let deletedWorkersCount = 0;
  const nextPals: PalInstance[] = [];

  for (const p of world.pals) {
    if (p.container !== 'base') {
      nextPals.push(p);
      continue;
    }
    const pIdx = p.baseIndex ?? 1;
    if (pIdx === deletedGlobalIdx) {
      if (workerAction === 'delete') {
        deletedWorkersCount += 1;
        continue;
      }
      const ownerId = p.ownerPlayerId || world.players[0]?.id || 'player-1';
      const used = usedPalboxSlotsByOwner.get(ownerId) ?? new Set<number>();
      let slot = 0;
      while (used.has(slot)) slot += 1;
      used.add(slot);
      usedPalboxSlotsByOwner.set(ownerId, used);
      recalledCount += 1;
      nextPals.push({
        ...p,
        ownerPlayerId: ownerId,
        container: 'palbox',
        baseIndex: undefined,
        slotIndex: slot,
      });
    } else if (pIdx > deletedGlobalIdx) {
      nextPals.push({ ...p, baseIndex: pIdx - 1 });
    } else {
      nextPals.push(p);
    }
  }

  return {
    nextWorld: {
      ...world,
      guilds: nextGuilds,
      pals: nextPals,
    },
    recalledCount,
    deletedWorkersCount,
    baseName,
  };
}

/**
 * Moves a base between two guilds and reorders global baseIndex references on base workers.
 */
export function transferBaseToGuild(
  world: WorldSaveState,
  sourceGuildId: string,
  targetGuildId: string,
  baseId: string,
): WorldSaveState {
  if (!sourceGuildId || !targetGuildId || sourceGuildId === targetGuildId) return world;
  const srcGuild = world.guilds.find((g) => g.id === sourceGuildId);
  const movedBase = srcGuild?.bases.find((b) => b.baseId === baseId || b.id === baseId);
  if (!movedBase) return world;

  // Map old global base keys -> old 1-based global index
  const oldIndexByKey = new Map<string, number>();
  let idx = 0;
  for (const g of world.guilds) {
    for (const b of g.bases) {
      idx += 1;
      oldIndexByKey.set(`${g.id}:${b.baseId || b.id}`, idx);
    }
  }

  const nextGuilds = world.guilds.map((g) => {
    if (g.id === sourceGuildId) {
      return { ...g, bases: g.bases.filter((b) => b.baseId !== baseId && b.id !== baseId) };
    }
    if (g.id === targetGuildId) {
      return { ...g, bases: [...g.bases, movedBase] };
    }
    return g;
  });

  // Map old global base index -> new global base index after moving
  const remapIndex = new Map<number, number>();
  let newIdx = 0;
  for (const g of nextGuilds) {
    for (const b of g.bases) {
      newIdx += 1;
      const lookupGuild = g.id === targetGuildId && (b.baseId || b.id) === (movedBase.baseId || movedBase.id)
        ? sourceGuildId
        : g.id;
      const oldIdx = oldIndexByKey.get(`${lookupGuild}:${b.baseId || b.id}`);
      if (oldIdx) remapIndex.set(oldIdx, newIdx);
    }
  }

  const nextPals = world.pals.map((p) => {
    if (p.container !== 'base') return p;
    const remapped = remapIndex.get(p.baseIndex ?? 1);
    return remapped ? { ...p, baseIndex: remapped } : p;
  });

  return {
    ...world,
    guilds: nextGuilds,
    pals: nextPals,
  };
}

/**
 * Moves a player into a target guild in memory, keeping guild rosters, memberCount, and leader consistent.
 */
export function reassignPlayerGuildInWorld(
  world: WorldSaveState,
  playerUid: string,
  targetGuildId: string,
): WorldSaveState {
  const normUid = normalizeUid(playerUid);
  const player = world.players.find((p) => normalizeUid(p.playerUid) === normUid);
  if (!player || !targetGuildId) return world;

  const nextPlayers: PlayerProfile[] = world.players.map((p) =>
    normalizeUid(p.playerUid) === normUid ? { ...p, guildId: targetGuildId } : p,
  );

  const nextGuilds: GuildInfo[] = world.guilds.map((g) => {
    const filteredMembers = (g.members ?? []).filter((m) => normalizeUid(m.playerUid) !== normUid);
    if (g.id === targetGuildId) {
      const updatedMembers = [...filteredMembers, { playerUid: player.playerUid, name: player.name }];
      const adminUid =
        g.adminPlayerUid && updatedMembers.some((m) => normalizeUid(m.playerUid) === normalizeUid(g.adminPlayerUid))
          ? g.adminPlayerUid
          : updatedMembers[0]?.playerUid ?? '';
      const leader = updatedMembers.find((m) => normalizeUid(m.playerUid) === normalizeUid(adminUid));
      return {
        ...g,
        members: updatedMembers,
        memberCount: updatedMembers.length,
        adminPlayerUid: adminUid,
        leaderName: leader?.name || g.leaderName,
      };
    }
    if (filteredMembers.length !== (g.members ?? []).length) {
      const adminUid =
        g.adminPlayerUid && filteredMembers.some((m) => normalizeUid(m.playerUid) === normalizeUid(g.adminPlayerUid))
          ? g.adminPlayerUid
          : filteredMembers[0]?.playerUid ?? '';
      const leader = filteredMembers.find((m) => normalizeUid(m.playerUid) === normalizeUid(adminUid));
      return {
        ...g,
        members: filteredMembers,
        memberCount: filteredMembers.length,
        adminPlayerUid: adminUid,
        leaderName: leader?.name || (filteredMembers.length === 0 ? 'None' : g.leaderName),
      };
    }
    return g;
  });

  return {
    ...world,
    players: nextPlayers,
    guilds: nextGuilds,
  };
}
