/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type { PalInstance } from '../types/palstudio';
import type { LockFlag } from '../types/pendingChange';

export interface BreedingPalInfo {
  name: string;
  combi_rank: number;
  rarity: number;
  ignore_combi?: boolean;
  combi_duplicate_priority: number;
  icon?: string;
}

export interface UniqueCombo {
  parent_a: string;
  parent_b: string;
  child: string;
  parent_a_gender: 'Male' | 'Female' | null;
  parent_b_gender: 'Male' | 'Female' | null;
}

export interface ParentPair {
  parent_a: string;
  parent_b: string;
  parent_a_gender?: 'Male' | 'Female' | null;
  parent_b_gender?: 'Male' | 'Female' | null;
}

export interface BreedingDataset {
  pal_info: Record<string, BreedingPalInfo>;
  unique_combos: UniqueCombo[];
  child_to_parents_formula: Record<string, ParentPair[]>;
  child_to_parents_unique: Record<string, ParentPair[]>;
}

/**
 * Official Palworld Pal Condensation fodder requirements per star rank (0 -> 4).
 * Index represents current rank; value is fodder needed to reach the next star.
 */
export const CONDENSE_STEP_COST: Record<number, number> = {
  0: 4,
  1: 16,
  2: 32,
  3: 64,
};

/** Cumulative base (0-star) Pals consumed to reach a given star rank. */
export const CONDENSE_CUMULATIVE_COST: Record<number, number> = {
  0: 0,
  1: 4,
  2: 20,
  3: 52,
  4: 116,
};

/** How many base (0-star) units a fodder Pal contributes when sacrificed. */
export function getFodderUnits(pal: PalInstance): number {
  const rank = Math.max(0, Math.min(4, Math.floor(pal.rank || 0)));
  return 1 + (CONDENSE_CUMULATIVE_COST[rank] ?? 0);
}

/** Resolve normalized lock flag, treating legacy `favorite: true` as `'favorite'`. */
export function getPalLockFlag(pal: PalInstance): LockFlag {
  if (pal.lockFlag === 'locked' || pal.lockFlag === 'favorite' || pal.lockFlag === 'unlocked') {
    return pal.lockFlag;
  }
  return pal.favorite ? 'favorite' : 'unlocked';
}

export function isPalProtected(pal: PalInstance): boolean {
  const flag = getPalLockFlag(pal);
  return flag === 'locked' || flag === 'favorite';
}

export function normalizeSpeciesId(entityId: string): string {
  return entityId.toUpperCase().startsWith('BOSS_') ? entityId.slice(5) : entityId;
}

export function getPalAverageIv(pal: PalInstance): number {
  const hp = Number(pal.ivs?.hp ?? 0);
  const atk = Number(pal.ivs?.attack ?? 0);
  const def = Number(pal.ivs?.defense ?? 0);
  return Math.round(((hp + atk + def) / 3) * 10) / 10;
}

export interface CondensationBreakdown {
  target: PalInstance;
  speciesKey: string;
  currentRank: number;
  targetRank: number;
  neededForNextRank: number;
  neededTotalToTarget: number;
  availableFodder: PalInstance[];
  availableUnits: number;
  excludedProtected: PalInstance[];
  readyForNextRank: boolean;
  readyForTargetRank: boolean;
  shortfallForNext: number;
  shortfallForTarget: number;
  perRankSteps: Array<{
    fromRank: number;
    toRank: number;
    cost: number;
    cumulativeFromCurrent: number;
    achievable: boolean;
  }>;
}

/**
 * Calculate condensation fodder availability for a target Pal while automatically
 * excluding locked and favorited Pals from the fodder pool.
 */
export function calculateCondensation(
  target: PalInstance,
  allPals: PalInstance[],
  desiredTargetRank = 4,
): CondensationBreakdown {
  const speciesKey = normalizeSpeciesId(target.entityId);
  const currentRank = Math.max(0, Math.min(4, Math.floor(target.rank || 0)));
  const targetRank = Math.max(currentRank, Math.min(4, Math.floor(desiredTargetRank)));

  const sameSpecies = allPals.filter(
    (p) => p.uid !== target.uid && !p.archived && normalizeSpeciesId(p.entityId) === speciesKey,
  );

  const excludedProtected = sameSpecies.filter(isPalProtected);
  // Prefer lowest-IV, unlocked, non-party fodder first
  const availableFodder = sameSpecies
    .filter((p) => !isPalProtected(p))
    .sort((a, b) => {
      const aParty = a.container === 'party' ? 1 : 0;
      const bParty = b.container === 'party' ? 1 : 0;
      if (aParty !== bParty) return aParty - bParty;
      if (a.rank !== b.rank) return a.rank - b.rank;
      return getPalAverageIv(a) - getPalAverageIv(b);
    });

  const availableUnits = availableFodder.reduce((sum, p) => sum + getFodderUnits(p), 0);
  const neededForNextRank = currentRank < 4 ? CONDENSE_STEP_COST[currentRank] ?? 0 : 0;

  let cumulative = 0;
  const perRankSteps: CondensationBreakdown['perRankSteps'] = [];
  for (let r = currentRank; r < targetRank; r++) {
    const cost = CONDENSE_STEP_COST[r] ?? 0;
    cumulative += cost;
    perRankSteps.push({
      fromRank: r,
      toRank: r + 1,
      cost,
      cumulativeFromCurrent: cumulative,
      achievable: availableUnits >= cumulative,
    });
  }

  return {
    target,
    speciesKey,
    currentRank,
    targetRank,
    neededForNextRank,
    neededTotalToTarget: cumulative,
    availableFodder,
    availableUnits,
    excludedProtected,
    readyForNextRank: currentRank < 4 && availableUnits >= neededForNextRank,
    readyForTargetRank: targetRank <= currentRank || availableUnits >= cumulative,
    shortfallForNext: Math.max(0, neededForNextRank - availableUnits),
    shortfallForTarget: Math.max(0, cumulative - availableUnits),
    perRankSteps,
  };
}

export interface CondenseReadinessTag {
  speciesKey: string;
  currentRank: number;
  neededForNext: number;
  availableUnits: number;
  excludedCount: number;
  ready: boolean;
  maxReachableRank: number;
}

/** Fast lookup map of condense readiness for a batch of Pals in the IV matrix. */
export function buildCondenseReadinessMap(allPals: PalInstance[]): Map<string, CondenseReadinessTag> {
  const bySpecies = new Map<string, { unlockedUnits: number; protectedCount: number; unlockedPals: PalInstance[] }>();

  for (const p of allPals) {
    if (p.archived) continue;
    const key = normalizeSpeciesId(p.entityId);
    let bucket = bySpecies.get(key);
    if (!bucket) {
      bucket = { unlockedUnits: 0, protectedCount: 0, unlockedPals: [] };
      bySpecies.set(key, bucket);
    }
    if (isPalProtected(p)) {
      bucket.protectedCount += 1;
    } else {
      bucket.unlockedPals.push(p);
      bucket.unlockedUnits += getFodderUnits(p);
    }
  }

  const out = new Map<string, CondenseReadinessTag>();
  for (const p of allPals) {
    const key = normalizeSpeciesId(p.entityId);
    const bucket = bySpecies.get(key);
    const currentRank = Math.max(0, Math.min(4, Math.floor(p.rank || 0)));
    const ownUnits = isPalProtected(p) ? 0 : getFodderUnits(p);
    const availableUnits = Math.max(0, (bucket?.unlockedUnits ?? 0) - ownUnits);
    const excludedCount = Math.max(0, (bucket?.protectedCount ?? 0) - (isPalProtected(p) ? 1 : 0));
    const neededForNext = currentRank < 4 ? CONDENSE_STEP_COST[currentRank] ?? 0 : 0;

    let maxReachableRank = currentRank;
    let rem = availableUnits;
    while (maxReachableRank < 4) {
      const step = CONDENSE_STEP_COST[maxReachableRank] ?? 9999;
      if (rem >= step) {
        rem -= step;
        maxReachableRank += 1;
      } else {
        break;
      }
    }

    out.set(p.uid, {
      speciesKey: key,
      currentRank,
      neededForNext,
      availableUnits,
      excludedCount,
      ready: currentRank < 4 && availableUnits >= neededForNext,
      maxReachableRank,
    });
  }

  return out;
}

export interface ScoredParentCandidate {
  parentA: string;
  parentB: string;
  isUnique: boolean;
  palA: PalInstance | null;
  palB: PalInstance | null;
  genderValid: boolean;
  genderNote: string;
  matchedPassives: string[];
  avgIv: number;
  score: number;
}

export interface BfsBreedingRoute {
  steps: Array<{
    a: string;
    b: string;
    child: string;
    isUnique: boolean;
    pairScore: number;
    avgIv: number;
    matchedPassives: string[];
    genderValid: boolean;
    genderNote: string;
    bestPalA: PalInstance | null;
    bestPalB: PalInstance | null;
  }>;
  totalScore: number;
  alreadyOwned: boolean;
}

function pickBestPairInstances(
  listA: PalInstance[],
  listB: PalInstance[],
  wantPassives: Set<string>,
  reqGenderA?: 'Male' | 'Female' | null,
  reqGenderB?: 'Male' | 'Female' | null,
): {
  palA: PalInstance | null;
  palB: PalInstance | null;
  genderValid: boolean;
  genderNote: string;
  matchedPassives: string[];
  avgIv: number;
  passiveScore: number;
} {
  if (listA.length === 0 || listB.length === 0) {
    return {
      palA: listA[0] ?? null,
      palB: listB[0] ?? null,
      genderValid: false,
      genderNote: 'Missing species',
      matchedPassives: [],
      avgIv: 0,
      passiveScore: 0,
    };
  }

  const scoreSingle = (p: PalInstance) => {
    const matchCount = wantPassives.size > 0 ? p.passives.filter((id) => wantPassives.has(id)).length : 0;
    return matchCount * 40 + getPalAverageIv(p) * 0.6;
  };

  // Cap per-species pool for responsive BFS scoring
  const topA = [...listA].sort((x, y) => scoreSingle(y) - scoreSingle(x)).slice(0, 10);
  const topB = [...listB].sort((x, y) => scoreSingle(y) - scoreSingle(x)).slice(0, 10);

  let best: {
    palA: PalInstance;
    palB: PalInstance;
    genderValid: boolean;
    genderNote: string;
    matchedPassives: string[];
    avgIv: number;
    rankScore: number;
    passiveScore: number;
  } | null = null;

  for (const a of topA) {
    for (const b of topB) {
      if (a.uid === b.uid) continue;

      let genderValid = false;
      let genderNote = 'Same gender';
      if (reqGenderA || reqGenderB) {
        const direct = (!reqGenderA || a.gender === reqGenderA) && (!reqGenderB || b.gender === reqGenderB);
        genderValid = direct && a.gender !== b.gender && a.gender !== 'Unknown' && b.gender !== 'Unknown';
        genderNote = genderValid ? `${a.gender[0]} + ${b.gender[0]}` : 'Gender rule mismatch';
      } else if (a.gender !== 'Unknown' && b.gender !== 'Unknown' && a.gender !== b.gender) {
        genderValid = true;
        genderNote = `${a.gender[0]} + ${b.gender[0]}`;
      } else {
        genderValid = false;
        genderNote = a.gender === b.gender ? `Both ${a.gender}` : 'Unknown gender';
      }

      const matchedSet = new Set<string>();
      for (const pid of a.passives) if (wantPassives.has(pid)) matchedSet.add(pid);
      for (const pid of b.passives) if (wantPassives.has(pid)) matchedSet.add(pid);
      const matchedPassives = Array.from(matchedSet);

      const avgIv = Math.round(((getPalAverageIv(a) + getPalAverageIv(b)) / 2) * 10) / 10;
      const passiveScore = wantPassives.size > 0 ? (matchedPassives.length / wantPassives.size) * 50 : 0;
      const genderBonus = genderValid ? 25 : 0;
      const ivScore = avgIv * 0.25;
      const rankScore = passiveScore + genderBonus + ivScore;

      if (!best || rankScore > best.rankScore) {
        best = { palA: a, palB: b, genderValid, genderNote, matchedPassives, avgIv, rankScore, passiveScore };
      }
    }
  }

  if (!best) {
    return {
      palA: topA[0] ?? null,
      palB: topB[0] ?? null,
      genderValid: false,
      genderNote: 'Need 2 distinct Pals',
      matchedPassives: [],
      avgIv: getPalAverageIv(topA[0]),
      passiveScore: 0,
    };
  }

  return best;
}

/**
 * Multi-step BFS pairing & target finder over the breeding dataset against
 * the user's actual Palbox/storage inventory. Scores routes by:
 *   - matching desired passives (0..4)
 *   - average IVs of the best available pair
 *   - valid opposite genders available
 *   - step count (1-step > 2-step > 3-step)
 */
export function runBfsBreedingSearch(
  data: BreedingDataset,
  ownedBySpecies: Map<string, PalInstance[]>,
  targetChild: string,
  desiredPassives: string[],
  maxDepth = 3,
  maxResults = 14,
): BfsBreedingRoute[] {
  const ownedSpecies = new Set<string>();
  for (const [sp, list] of ownedBySpecies.entries()) {
    if (list.length > 0 && data.pal_info[sp]) {
      ownedSpecies.add(sp);
    }
  }
  if (ownedSpecies.size === 0) return [];

  const wantPassives = new Set(desiredPassives);

  const pairsFor = (child: string): Array<ParentPair & { isUnique: boolean }> => [
    ...(data.child_to_parents_unique[child] || []).map((p) => ({ ...p, isUnique: true })),
    ...(data.child_to_parents_formula[child] || []).map((p) => ({ ...p, isUnique: false })),
  ];

  // Forward index: species pair -> child (used for expanding owned frontier in BFS)
  const forwardMap = new Map<string, Array<{ a: string; b: string; child: string; isUnique: boolean; reqA?: 'Male' | 'Female' | null; reqB?: 'Male' | 'Female' | null }>>();
  const addForward = (sp: string, entry: { a: string; b: string; child: string; isUnique: boolean; reqA?: 'Male' | 'Female' | null; reqB?: 'Male' | 'Female' | null }) => {
    const arr = forwardMap.get(sp);
    if (arr) arr.push(entry);
    else forwardMap.set(sp, [entry]);
  };

  // Evaluate direct (1-step) pairs first
  const results: BfsBreedingRoute[] = [];
  const directPairs = pairsFor(targetChild);

  const makeScoredStep = (p: ParentPair & { isUnique: boolean }, child: string) => {
    const listA = ownedBySpecies.get(p.parent_a) ?? [];
    const listB = ownedBySpecies.get(p.parent_b) ?? [];
    const scored = pickBestPairInstances(listA, listB, wantPassives, p.parent_a_gender, p.parent_b_gender);
    const pairScore = Math.round(
      scored.passiveScore +
        (scored.genderValid ? 25 : 0) +
        scored.avgIv * 0.25 +
        (p.isUnique ? 4 : 0),
    );
    return {
      a: p.parent_a,
      b: p.parent_b,
      child,
      isUnique: p.isUnique,
      pairScore,
      avgIv: scored.avgIv,
      matchedPassives: scored.matchedPassives,
      genderValid: scored.genderValid,
      genderNote: scored.genderNote,
      bestPalA: scored.palA,
      bestPalB: scored.palB,
    };
  };

  // 1-step routes (both parents directly owned)
  for (const p of directPairs) {
    if (ownedSpecies.has(p.parent_a) && ownedSpecies.has(p.parent_b)) {
      const step = makeScoredStep(p, targetChild);
      results.push({
        steps: [step],
        totalScore: step.pairScore + 40, // strong bonus for direct 1-step route
        alreadyOwned: ownedSpecies.has(targetChild),
      });
    }
  }

  // If user already owns target and we have no desired passives filter, still show direct pairs above
  if (ownedSpecies.has(targetChild) && desiredPassives.length === 0 && results.length === 0) {
    return [{ steps: [], totalScore: 100, alreadyOwned: true }];
  }

  // Build forward craftability BFS layers starting from owned species
  const reachableDepth = new Map<string, number>();
  const howToMake = new Map<string, { a: string; b: string; child: string; isUnique: boolean; reqA?: 'Male' | 'Female' | null; reqB?: 'Male' | 'Female' | null }>();
  for (const sp of ownedSpecies) {
    reachableDepth.set(sp, 0);
  }

  if (maxDepth >= 2 && results.length < maxResults) {
    for (const child of Object.keys(data.pal_info)) {
      if (child === targetChild) continue;
      for (const p of pairsFor(child)) {
        if (ownedSpecies.has(p.parent_a) && ownedSpecies.has(p.parent_b)) {
          if (!reachableDepth.has(child)) {
            reachableDepth.set(child, 1);
            howToMake.set(child, {
              a: p.parent_a,
              b: p.parent_b,
              child,
              isUnique: p.isUnique,
              reqA: p.parent_a_gender,
              reqB: p.parent_b_gender,
            });
          }
          addForward(child, {
            a: p.parent_a,
            b: p.parent_b,
            child,
            isUnique: p.isUnique,
            reqA: p.parent_a_gender,
            reqB: p.parent_b_gender,
          });
        }
      }
    }
  }

  // Depth 2: one parent owned (or depth 1), other parent craftable in 1 step from owned
  const seenSig = new Set<string>();
  if (maxDepth >= 2) {
    for (const p of directPairs) {
      const dA = reachableDepth.get(p.parent_a);
      const dB = reachableDepth.get(p.parent_b);
      if (dA === undefined || dB === undefined) continue;
      if (dA === 0 && dB === 0) continue; // already added as 1-step

      const steps: BfsBreedingRoute['steps'] = [];
      let totalScore = 0;

      if (dA === 1) {
        const craftA = howToMake.get(p.parent_a);
        if (!craftA) continue;
        const s1 = makeScoredStep({ parent_a: craftA.a, parent_b: craftA.b, isUnique: craftA.isUnique, parent_a_gender: craftA.reqA, parent_b_gender: craftA.reqB }, p.parent_a);
        steps.push(s1);
        totalScore += s1.pairScore * 0.45;
      }
      if (dB === 1) {
        const craftB = howToMake.get(p.parent_b);
        if (!craftB) continue;
        const s1b = makeScoredStep({ parent_a: craftB.a, parent_b: craftB.b, isUnique: craftB.isUnique, parent_a_gender: craftB.reqA, parent_b_gender: craftB.reqB }, p.parent_b);
        steps.push(s1b);
        totalScore += s1b.pairScore * 0.45;
      }

      const finalStep = makeScoredStep(p, targetChild);
      steps.push(finalStep);
      totalScore += finalStep.pairScore * 0.7 + (steps.length === 2 ? 20 : 8);

      const sig = steps.map((s) => `${s.a}+${s.b}>${s.child}`).join('|');
      if (seenSig.has(sig)) continue;
      seenSig.add(sig);

      results.push({
        steps,
        totalScore: Math.round(totalScore),
        alreadyOwned: ownedSpecies.has(targetChild),
      });
    }
  }

  // Depth 3 expansion if we still have few results
  if (maxDepth >= 3 && results.length < 4) {
    // Expand one extra BFS layer from depth-1 species
    const depth1Set = new Set<string>();
    for (const [sp, d] of reachableDepth.entries()) {
      if (d === 1) depth1Set.add(sp);
    }
    for (const child of Object.keys(data.pal_info)) {
      if (reachableDepth.has(child)) continue;
      for (const p of pairsFor(child)) {
        const dA = reachableDepth.get(p.parent_a);
        const dB = reachableDepth.get(p.parent_b);
        if (dA !== undefined && dB !== undefined && (depth1Set.has(p.parent_a) || depth1Set.has(p.parent_b))) {
          reachableDepth.set(child, 2);
          howToMake.set(child, {
            a: p.parent_a,
            b: p.parent_b,
            child,
            isUnique: p.isUnique,
            reqA: p.parent_a_gender,
            reqB: p.parent_b_gender,
          });
          break;
        }
      }
    }

    const expandNode = (sp: string, visited: Set<string>, acc: BfsBreedingRoute['steps']) => {
      if (ownedSpecies.has(sp) || visited.has(sp) || acc.length >= 4) return;
      const craft = howToMake.get(sp);
      if (!craft) return;
      visited.add(sp);
      expandNode(craft.a, visited, acc);
      expandNode(craft.b, visited, acc);
      acc.push(
        makeScoredStep(
          { parent_a: craft.a, parent_b: craft.b, isUnique: craft.isUnique, parent_a_gender: craft.reqA, parent_b_gender: craft.reqB },
          sp,
        ),
      );
    };

    for (const p of directPairs) {
      const dA = reachableDepth.get(p.parent_a);
      const dB = reachableDepth.get(p.parent_b);
      if (dA === undefined || dB === undefined) continue;
      if (dA <= 1 && dB <= 1) continue;
      const steps: BfsBreedingRoute['steps'] = [];
      const visited = new Set<string>();
      expandNode(p.parent_a, visited, steps);
      expandNode(p.parent_b, visited, steps);
      steps.push(makeScoredStep(p, targetChild));
      const sig = steps.map((s) => `${s.a}+${s.b}>${s.child}`).join('|');
      if (seenSig.has(sig)) continue;
      seenSig.add(sig);
      const avgStep = steps.reduce((s, x) => s + x.pairScore, 0) / steps.length;
      results.push({
        steps,
        totalScore: Math.round(avgStep),
        alreadyOwned: ownedSpecies.has(targetChild),
      });
      if (results.length >= maxResults * 2) break;
    }
  }

  // Ensure uniqueness of forwardMap usage doesn't trigger unused lint
  void forwardMap;

  results.sort((a, b) => b.totalScore - a.totalScore || a.steps.length - b.steps.length);
  return results.slice(0, maxResults);
}
