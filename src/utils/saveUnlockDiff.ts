/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type { PlayerProfile, WorldSaveState } from '../types/palstudio';

export interface UnlockDiffBucket {
  onlyInSource: string[];
  onlyInTarget: string[];
  inBoth: string[];
}

export interface SaveUnlockDiff {
  technologies: UnlockDiffBucket;
  schematics: UnlockDiffBucket;
  fastTravel: UnlockDiffBucket;
}

function diffSets(sourceArr: string[], targetArr: string[]): UnlockDiffBucket {
  const srcSet = new Set(sourceArr.filter(Boolean));
  const tgtSet = new Set(targetArr.filter(Boolean));
  const onlyInSource: string[] = [];
  const onlyInTarget: string[] = [];
  const inBoth: string[] = [];

  for (const id of srcSet) {
    if (tgtSet.has(id)) inBoth.push(id);
    else onlyInSource.push(id);
  }
  for (const id of tgtSet) {
    if (!srcSet.has(id)) onlyInTarget.push(id);
  }

  onlyInSource.sort();
  onlyInTarget.sort();
  inBoth.sort();
  return { onlyInSource, onlyInTarget, inBoth };
}

function isSchematicOrRecipe(itemId: string): boolean {
  const lower = itemId.toLowerCase();
  return lower.includes('blueprint') || lower.includes('schematic') || lower.includes('recipe');
}

export function extractSchematicIds(world: WorldSaveState | null, player: PlayerProfile | null): string[] {
  const found = new Set<string>();
  if (player) {
    for (const s of [...player.inventory, ...player.keyItems]) {
      if (s.itemId && isSchematicOrRecipe(s.itemId)) found.add(s.itemId);
    }
  }
  if (world) {
    for (const g of world.guilds ?? []) {
      for (const s of g.guildChest ?? []) {
        if (s.itemId && isSchematicOrRecipe(s.itemId)) found.add(s.itemId);
      }
      for (const b of g.bases ?? []) {
        for (const sc of b.storageContainers ?? []) {
          for (const s of sc.slots ?? []) {
            if (s.itemId && isSchematicOrRecipe(s.itemId)) found.add(s.itemId);
          }
        }
      }
    }
  }
  return Array.from(found).sort();
}

/**
 * Pure read-only diff between two saves/players covering:
 * - Unlocked Technologies
 * - Discovered Schematics / Recipe Items
 * - Fast-Travel Markers
 */
export function computeUnlockDiff(
  sourceWorld: WorldSaveState | null,
  sourcePlayer: PlayerProfile | null,
  targetWorld: WorldSaveState | null,
  targetPlayer: PlayerProfile | null,
): SaveUnlockDiff {
  return {
    technologies: diffSets(
      sourcePlayer?.unlockedTechIds ?? [],
      targetPlayer?.unlockedTechIds ?? [],
    ),
    schematics: diffSets(
      extractSchematicIds(sourceWorld, sourcePlayer),
      extractSchematicIds(targetWorld, targetPlayer),
    ),
    fastTravel: diffSets(
      sourcePlayer?.unlockedFastTravelIds ?? [],
      targetPlayer?.unlockedFastTravelIds ?? [],
    ),
  };
}

/**
 * Non-destructive selective merge: updates ONLY the chosen unlocks on the target
 * player while leaving target Pal rosters completely untouched.
 */
export function mergeUnlocksIntoWorld(
  targetWorld: WorldSaveState,
  targetPlayerId: string,
  selection: {
    technologies: string[];
    schematics: string[];
    fastTravel: string[];
  },
): WorldSaveState {
  const nextPlayers = targetWorld.players.map((pl) => {
    if (pl.id !== targetPlayerId) return pl;

    const techSet = new Set([...(pl.unlockedTechIds ?? []), ...selection.technologies]);
    const ftSet = new Set([...(pl.unlockedFastTravelIds ?? []), ...selection.fastTravel]);

    // Merge selected schematic/recipe items into keyItems if not already owned
    const existingItemIds = new Set([
      ...pl.inventory.map((i) => i.itemId),
      ...pl.keyItems.map((i) => i.itemId),
    ]);
    const nextKeyItems = [...pl.keyItems];
    let nextSlot = nextKeyItems.reduce((m, s) => Math.max(m, s.slotIndex + 1), 0);
    for (const schId of selection.schematics) {
      if (!existingItemIds.has(schId)) {
        nextKeyItems.push({ slotIndex: nextSlot++, itemId: schId, quantity: 1 });
        existingItemIds.add(schId);
      }
    }

    return {
      ...pl,
      unlockedTechIds: Array.from(techSet),
      unlockedFastTravelIds: Array.from(ftSet),
      keyItems: nextKeyItems,
    };
  });

  return {
    ...targetWorld,
    // Explicitly preserve targetWorld.pals untouched
    players: nextPlayers,
  };
}
