import type { PalInstance, PlayerProfile, WorldSaveState } from '../types/palstudio';

export interface DiffChangeItem {
  category: 'player' | 'pal' | 'tech' | 'inventory' | 'effigy' | 'base' | 'guild';
  label: string;
  detail: string;
}

export interface WorldDiffSummary {
  count: number;
  changes: DiffChangeItem[];
  addedPals: number;
  removedPals: number;
  modifiedPals: number;
  modifiedPlayers: number;
}

export function generateFreshGuid(): string {
  if (typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.randomUUID === 'function') {
    return globalThis.crypto.randomUUID().toLowerCase();
  }
  const hex = () =>
    Math.floor((1 + Math.random()) * 0x10000)
      .toString(16)
      .slice(1);
  const y = ((Math.floor(Math.random() * 16) & 0x3) | 0x8).toString(16);
  return `${hex()}${hex()}-${hex()}-4${hex().slice(1)}-${y}${hex().slice(1)}-${hex()}${hex()}${hex()}`.toLowerCase();
}

function stablePalSignature(p: PalInstance): string {
  return JSON.stringify({
    entityId: p.entityId,
    nickname: p.nickname,
    level: p.level,
    xp: p.xp,
    rank: p.rank,
    gender: p.gender,
    isAlpha: p.isAlpha,
    isLucky: p.isLucky,
    isAwakened: Boolean(p.isAwakened),
    favorite: Boolean(p.favorite),
    hp: p.hp,
    maxHp: p.maxHp,
    hunger: p.hunger,
    san: p.san,
    friendship: p.friendship,
    slotIndex: p.slotIndex,
    container: p.container,
    baseIndex: p.baseIndex ?? null,
    ownerPlayerId: p.ownerPlayerId,
    ivs: p.ivs,
    souls: p.souls,
    activeSkills: p.activeSkills,
    learnedSkills: p.learnedSkills,
    passives: p.passives,
    workOverrides: p.workOverrides,
  });
}

function summarizePlayerDiffs(base: PlayerProfile, curr: PlayerProfile): DiffChangeItem[] {
  const diffs: DiffChangeItem[] = [];
  if (
    base.name !== curr.name ||
    base.level !== curr.level ||
    base.xp !== curr.xp ||
    base.hp !== curr.hp ||
    JSON.stringify(base.stats) !== JSON.stringify(curr.stats)
  ) {
    diffs.push({
      category: 'player',
      label: curr.name,
      detail: `Stats / level updated (Lv.${base.level} → Lv.${curr.level})`,
    });
  }

  if (
    base.techPoints !== curr.techPoints ||
    base.ancientTechPoints !== curr.ancientTechPoints ||
    JSON.stringify(base.unlockedTechIds) !== JSON.stringify(curr.unlockedTechIds)
  ) {
    diffs.push({
      category: 'tech',
      label: curr.name,
      detail: `Technologies updated (${curr.unlockedTechIds.length} unlocked · TP ${curr.techPoints} / ATP ${curr.ancientTechPoints})`,
    });
  }

  if (
    JSON.stringify(base.inventory) !== JSON.stringify(curr.inventory) ||
    JSON.stringify(base.keyItems) !== JSON.stringify(curr.keyItems) ||
    JSON.stringify(base.equipment) !== JSON.stringify(curr.equipment)
  ) {
    diffs.push({
      category: 'inventory',
      label: curr.name,
      detail: `Inventory / equipment changed (${curr.inventory.length} bag · ${curr.keyItems.length} key items)`,
    });
  }

  if (
    JSON.stringify(base.effigies) !== JSON.stringify(curr.effigies) ||
    base.relicPossessNum !== curr.relicPossessNum ||
    JSON.stringify(base.bountyTokenIds ?? []) !== JSON.stringify(curr.bountyTokenIds ?? [])
  ) {
    diffs.push({
      category: 'effigy',
      label: curr.name,
      detail: 'Effigies or bounty tokens updated',
    });
  }

  return diffs;
}

export function computeWorldDiff(
  baseline: WorldSaveState | null,
  current: WorldSaveState | null,
): WorldDiffSummary {
  if (!baseline || !current) {
    return {
      count: 0,
      changes: [],
      addedPals: 0,
      removedPals: 0,
      modifiedPals: 0,
      modifiedPlayers: 0,
    };
  }

  const changes: DiffChangeItem[] = [];
  let addedPals = 0;
  let removedPals = 0;
  let modifiedPals = 0;
  let modifiedPlayers = 0;

  const basePlayersById = new Map(baseline.players.map((p) => [p.id, p]));
  for (const currPlayer of current.players) {
    const basePlayer = basePlayersById.get(currPlayer.id);
    if (!basePlayer) {
      modifiedPlayers++;
      changes.push({
        category: 'player',
        label: currPlayer.name,
        detail: 'Added player profile',
      });
      continue;
    }
    const pDiffs = summarizePlayerDiffs(basePlayer, currPlayer);
    if (pDiffs.length > 0) {
      modifiedPlayers++;
      changes.push(...pDiffs);
    }
  }

  const basePalsByUid = new Map(baseline.pals.map((p) => [p.uid, p]));
  const currPalsByUid = new Map(current.pals.map((p) => [p.uid, p]));

  for (const currPal of current.pals) {
    const basePal = basePalsByUid.get(currPal.uid);
    if (!basePal) {
      addedPals++;
      changes.push({
        category: 'pal',
        label: currPal.nickname || currPal.entityId,
        detail: `Added (${currPal.container} #${currPal.slotIndex + 1}, Lv.${currPal.level})`,
      });
      continue;
    }
    if (stablePalSignature(basePal) !== stablePalSignature(currPal)) {
      modifiedPals++;
      const notes: string[] = [];
      if (basePal.entityId !== currPal.entityId) notes.push(`${basePal.entityId} → ${currPal.entityId}`);
      if (basePal.level !== currPal.level) notes.push(`Lv.${basePal.level} → Lv.${currPal.level}`);
      if (basePal.isAlpha !== currPal.isAlpha) notes.push(currPal.isAlpha ? 'Alpha ON' : 'Alpha OFF');
      if (basePal.isLucky !== currPal.isLucky) notes.push(currPal.isLucky ? 'Lucky ON' : 'Lucky OFF');
      if (Boolean(basePal.isAwakened) !== Boolean(currPal.isAwakened)) {
        notes.push(currPal.isAwakened ? 'Awakened ON' : 'Awakened OFF');
      }
      if (Boolean(basePal.favorite) !== Boolean(currPal.favorite)) {
        notes.push(currPal.favorite ? 'Favorited' : 'Unfavorited');
      }
      if (basePal.container !== currPal.container || basePal.slotIndex !== currPal.slotIndex) {
        notes.push(`Moved to ${currPal.container} #${currPal.slotIndex + 1}`);
      }
      changes.push({
        category: 'pal',
        label: currPal.nickname || currPal.entityId,
        detail: notes.length > 0 ? notes.join(' · ') : 'Stats, skills, passives or work updated',
      });
    }
  }

  for (const basePal of baseline.pals) {
    if (!currPalsByUid.has(basePal.uid)) {
      removedPals++;
      changes.push({
        category: 'pal',
        label: basePal.nickname || basePal.entityId,
        detail: `Removed from ${basePal.container} #${basePal.slotIndex + 1}`,
      });
    }
  }

  if (baseline.palboxCapacity !== current.palboxCapacity && changes.length === 0) {
    changes.push({
      category: 'player',
      label: 'Palbox',
      detail: `Capacity ${baseline.palboxCapacity} → ${current.palboxCapacity}`,
    });
  }

  const baseGuildsById = new Map((baseline.guilds ?? []).map((g) => [g.id, g]));
  for (const currGuild of current.guilds ?? []) {
    const baseGuild = baseGuildsById.get(currGuild.id);
    if (!baseGuild) {
      changes.push({
        category: 'guild',
        label: currGuild.name,
        detail: `Guild added (${currGuild.bases.length} bases)`,
      });
      continue;
    }
    if (
      baseGuild.name !== currGuild.name ||
      baseGuild.leaderName !== currGuild.leaderName ||
      (baseGuild.adminPlayerUid ?? null) !== (currGuild.adminPlayerUid ?? null) ||
      (baseGuild.baseCampLevel ?? null) !== (currGuild.baseCampLevel ?? null)
    ) {
      changes.push({
        category: 'guild',
        label: currGuild.name,
        detail:
          baseGuild.name !== currGuild.name
            ? `Renamed (${baseGuild.name} → ${currGuild.name})`
            : 'Guild settings updated',
      });
    }
    if (JSON.stringify(baseGuild.guildChest ?? []) !== JSON.stringify(currGuild.guildChest ?? [])) {
      changes.push({
        category: 'guild',
        label: currGuild.name,
        detail: `Guild chest updated (${(currGuild.guildChest ?? []).length} stacks)`,
      });
    }
    if (JSON.stringify(baseGuild.labResearch ?? []) !== JSON.stringify(currGuild.labResearch ?? [])) {
      changes.push({
        category: 'guild',
        label: currGuild.name,
        detail: `Pal Labor Research updated (${(currGuild.labResearch ?? []).length} nodes)`,
      });
    }
  }

  const collectBases = (world: WorldSaveState) => {
    const map = new Map<
      string,
      { guildId: string; guildName: string; base: WorldSaveState['guilds'][number]['bases'][number] }
    >();
    for (const g of world.guilds ?? []) {
      for (const b of g.bases ?? []) {
        map.set(b.baseId || b.id, { guildId: g.id, guildName: g.name, base: b });
      }
    }
    return map;
  };

  const baseBases = collectBases(baseline);
  const currBases = collectBases(current);

  for (const [bKey, currEntry] of currBases.entries()) {
    const prevEntry = baseBases.get(bKey);
    const cb = currEntry.base;
    if (!prevEntry) {
      changes.push({
        category: 'base',
        label: cb.name,
        detail: `Base camp placed (${currEntry.guildName})`,
      });
      continue;
    }
    const pb = prevEntry.base;
    const notes: string[] = [];
    if (prevEntry.guildId !== currEntry.guildId) {
      notes.push(`Guild → ${currEntry.guildName}`);
    }
    if (pb.name !== cb.name) {
      notes.push(`Renamed (${pb.name} → ${cb.name})`);
    }
    if (
      pb.unrealX !== cb.unrealX ||
      pb.unrealY !== cb.unrealY ||
      pb.unrealZ !== cb.unrealZ ||
      pb.coordX !== cb.coordX ||
      pb.coordY !== cb.coordY
    ) {
      notes.push('Relocated on map');
    }
    if (pb.level !== cb.level || pb.workerSlots !== cb.workerSlots) {
      notes.push(`Lv.${cb.level} · ${cb.workerSlots} slots`);
    }
    if (JSON.stringify(pb.storageContainers ?? []) !== JSON.stringify(cb.storageContainers ?? [])) {
      notes.push(`Storage/chests updated (${(cb.storageContainers ?? []).length})`);
    }
    if (notes.length > 0) {
      changes.push({
        category: 'base',
        label: cb.name,
        detail: notes.join(' · '),
      });
    }
  }

  for (const [bKey, prevEntry] of baseBases.entries()) {
    if (!currBases.has(bKey)) {
      changes.push({
        category: 'base',
        label: prevEntry.base.name,
        detail: `Base camp removed (${prevEntry.guildName})`,
      });
    }
  }

  return {
    count: changes.length,
    changes,
    addedPals,
    removedPals,
    modifiedPals,
    modifiedPlayers,
  };
}
