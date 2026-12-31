/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type { BlueprintItemCategory } from '../types/blueprint';

export type BuildingSubCategory =
  | 'foundation'
  | 'wall'
  | 'roof'
  | 'stair'
  | 'workstation'
  | 'farm'
  | 'storage'
  | 'decor';

export interface BuildingCatalogEntry {
  type_a?: string;
  type_b?: string;
  rank?: number;
  material_type?: string;
  material_sub_type?: string;
  hp?: number;
  defense?: number;
  icon?: string;
  materials?: Array<{ id: string; count: number }>;
}

export interface BuildingSubCategoryMeta {
  id: BuildingSubCategory;
  label: string;
  dot: string;
  matColor: string;
}

export const BUILDING_SUB_CATEGORIES: BuildingSubCategoryMeta[] = [
  { id: 'foundation', label: 'Foundations', dot: '#94a3b8', matColor: '#b98f63' },
  { id: 'wall', label: 'Walls', dot: '#38bdf8', matColor: '#c9a276' },
  { id: 'roof', label: 'Roofs', dot: '#a78bfa', matColor: '#b2875b' },
  { id: 'stair', label: 'Stairs / Ramps', dot: '#cbd5e1', matColor: '#aa855c' },
  { id: 'workstation', label: 'Workstations', dot: '#f59e0b', matColor: '#d9913b' },
  { id: 'farm', label: 'Farms', dot: '#4ade80', matColor: '#6f9d59' },
  { id: 'storage', label: 'Storage', dot: '#10b981', matColor: '#278e68' },
  { id: 'decor', label: 'Decor', dot: '#f472b6', matColor: '#d98f9e' },
];

export const BUILDING_SUB_CAT_META = Object.fromEntries(
  BUILDING_SUB_CATEGORIES.map((c) => [c.id, c]),
) as Record<BuildingSubCategory, BuildingSubCategoryMeta>;

let catalogCache: Map<string, BuildingCatalogEntry> | null = null;
let catalogPromise: Promise<Map<string, BuildingCatalogEntry>> | null = null;

/**
 * Load public/assets/data/buildings.json once and index entries case-insensitively.
 * Safe in Node/test environments where fetch may not target a local server.
 */
export async function loadBuildingCatalog(): Promise<Map<string, BuildingCatalogEntry>> {
  if (catalogCache) return catalogCache;
  if (catalogPromise) return catalogPromise;

  catalogPromise = (async () => {
    const map = new Map<string, BuildingCatalogEntry>();
    try {
      if (typeof fetch !== 'function') {
        catalogCache = map;
        return map;
      }
      const res = await fetch('/assets/data/buildings.json');
      if (!res.ok) {
        catalogCache = map;
        return map;
      }
      const raw = (await res.json()) as Record<string, BuildingCatalogEntry>;
      for (const [k, v] of Object.entries(raw)) {
        if (v && typeof v === 'object') {
          map.set(k.toLowerCase(), v);
        }
      }
    } catch {
      // Fallback cleanly to heuristic classification if catalog is unreachable
    }
    catalogCache = map;
    return map;
  })();

  return catalogPromise;
}

export function getBuildingCatalogEntry(
  buildingId: string | undefined | null,
  catalog?: Map<string, BuildingCatalogEntry> | null,
): BuildingCatalogEntry | undefined {
  if (!buildingId) return undefined;
  const src = catalog ?? catalogCache;
  if (!src) return undefined;
  return src.get(buildingId.trim().toLowerCase());
}

/**
 * Classify a Palworld building strictly from buildings.json (`type_a`, `type_b`, `id`)
 * with clean fallback heuristics for unknown or modded IDs.
 */
export function classifyBuildingSubCategory(
  buildingId: string | undefined | null,
  fallbackCategory: BlueprintItemCategory,
  label: string,
  catalog?: Map<string, BuildingCatalogEntry> | null,
): BuildingSubCategory {
  if (fallbackCategory === 'storage') return 'storage';
  const entry = getBuildingCatalogEntry(buildingId, catalog);
  const idLower = (buildingId || label || '').toLowerCase();
  const typeA = (entry?.type_a || '').toLowerCase();
  const typeB = (entry?.type_b || '').toLowerCase();

  // Check explicit storage types first (excluding PalBox itself)
  if (!idLower.includes('palbox') && !idLower.includes('pal_box')) {
    if (
      typeB.includes('storage') ||
      typeB.includes('itembox') ||
      idLower.includes('itemchest') ||
      idLower.includes('box_wood') ||
      idLower.includes('box01_') ||
      idLower.includes('box02_') ||
      idLower.includes('guildchest') ||
      idLower.includes('coolerbox') ||
      idLower.includes('refrigerator') ||
      idLower.includes('chest') ||
      idLower.includes('barrel') ||
      idLower.includes('cabinet') ||
      idLower.includes('locker') ||
      idLower.includes('storage')
    ) {
      return 'storage';
    }
  }

  // Stairs / ramps before foundations
  if (
    idLower.includes('stair') ||
    idLower.includes('ramp') ||
    idLower.includes('ladder')
  ) {
    return 'stair';
  }

  if (
    idLower.includes('roof') ||
    idLower.includes('ceiling') ||
    idLower.includes('canopy') ||
    idLower.includes('awning')
  ) {
    return 'roof';
  }

  if (
    idLower.includes('foundation') ||
    idLower.includes('floor') ||
    idLower.includes('platform') ||
    idLower.includes('tile')
  ) {
    return 'foundation';
  }

  if (
    idLower.includes('wall') ||
    idLower.includes('fence') ||
    idLower.includes('gate') ||
    idLower.includes('door') ||
    idLower.includes('window') ||
    idLower.includes('pillar') ||
    idLower.includes('column') ||
    idLower.includes('barricade') ||
    idLower.includes('partition')
  ) {
    return 'wall';
  }

  if (
    typeA === 'food' &&
    (idLower.includes('farm') || idLower.includes('plantation') || idLower.includes('berry'))
  ) {
    return 'farm';
  }
  if (
    typeB.includes('farm') ||
    typeB.includes('monsterfarm') ||
    typeB.includes('harvest') ||
    idLower.includes('farm') ||
    idLower.includes('plantation') ||
    idLower.includes('berry') ||
    idLower.includes('wheat') ||
    idLower.includes('wheet') ||
    idLower.includes('tomato') ||
    idLower.includes('lettuce') ||
    idLower.includes('ranch') ||
    idLower.includes('breed') ||
    idLower.includes('pasture') ||
    idLower.includes('pit') ||
    idLower.includes('deforest') ||
    idLower.includes('logging') ||
    idLower.includes('mining') ||
    idLower.includes('quarry') ||
    idLower.includes('lumber') ||
    idLower.includes('mill') ||
    idLower.includes('feed')
  ) {
    return 'farm';
  }

  if (
    typeA === 'furniture' ||
    typeB.includes('furniture') ||
    typeB.includes('decoration') ||
    typeB.includes('light') ||
    idLower.includes('bed') ||
    idLower.includes('sofa') ||
    idLower.includes('couch') ||
    idLower.includes('chair') ||
    idLower.includes('table') ||
    idLower.includes('desk') ||
    idLower.includes('lamp') ||
    idLower.includes('lantern') ||
    idLower.includes('candle') ||
    idLower.includes('rug') ||
    idLower.includes('carpet') ||
    idLower.includes('plant') ||
    idLower.includes('flower') ||
    idLower.includes('tree') ||
    idLower.includes('bush') ||
    idLower.includes('statue') ||
    idLower.includes('fountain') ||
    idLower.includes('decor') ||
    idLower.includes('piano') ||
    idLower.includes('clock') ||
    idLower.includes('banner') ||
    idLower.includes('flag') ||
    idLower.includes('painting') ||
    idLower.includes('sign')
  ) {
    return 'decor';
  }

  if (
    typeA === 'product' ||
    typeA === 'infra' ||
    typeA === 'pal' ||
    typeA === 'defense' ||
    fallbackCategory === 'workstation'
  ) {
    return 'workstation';
  }

  return 'workstation';
}

/**
 * Derive realistic material albedo colors from buildings.json `material_type`
 * and `material_sub_type`, with clear ID/category fallbacks.
 */
export function getBuildingMaterialColor(
  buildingId: string | undefined | null,
  subCategory: BuildingSubCategory,
  label: string,
  catalog?: Map<string, BuildingCatalogEntry> | null,
): string {
  const entry = getBuildingCatalogEntry(buildingId, catalog);
  const matType = (entry?.material_type || '').toLowerCase();
  const matSub = (entry?.material_sub_type || '').toLowerCase();
  const idLower = (buildingId || label || '').toLowerCase();

  if (subCategory === 'storage') {
    if (matType.includes('iron') || idLower.includes('iron') || idLower.includes('metal')) {
      return '#2c7e74';
    }
    if (idLower.includes('refrigerator') || idLower.includes('cooler')) return '#4ea8c9';
    return '#1f8a64';
  }
  if (subCategory === 'farm') return '#669952';
  if (subCategory === 'decor') {
    if (idLower.includes('bed')) return '#e27d8f';
    if (idLower.includes('rug') || idLower.includes('carpet')) return '#b8687f';
    if (idLower.includes('tree') || idLower.includes('bush') || idLower.includes('plant')) {
      return '#528b4d';
    }
    return '#d4949c';
  }

  if (idLower.includes('glass') || matSub.includes('glass')) return '#7ac5ea';
  if (idLower.includes('ancient') || matSub.includes('copper')) return '#6e8c9e';
  if (idLower.includes('sf_') || matSub.includes('cyber')) return '#5f748d';
  if (idLower.includes('japanese')) return '#9f6e56';

  if (matType.includes('iron') || matType.includes('metal') || idLower.includes('metal') || idLower.includes('iron') || idLower.includes('steel')) {
    return '#7d8a9a';
  }
  if (matType.includes('stone') || idLower.includes('stone') || idLower.includes('brick') || idLower.includes('concrete')) {
    return '#9ba5b3';
  }
  if (matType.includes('wood') || idLower.includes('wood')) {
    if (subCategory === 'foundation') return '#b68a5c';
    if (subCategory === 'roof') return '#a97f53';
    if (subCategory === 'stair') return '#a0784e';
    return '#c59b6d';
  }

  return BUILDING_SUB_CAT_META[subCategory].matColor;
}

/**
 * Convert Unreal left-handed Z-up Euler degrees (pitch=Y, roll=X, yaw=Z)
 * into Three.js right-handed Y-up Euler radians matching
 * position mapping (unrealX, unrealZ, unrealY).
 */
export function unrealToThreeRotationRad(
  pitchDeg = 0,
  rollDeg = 0,
  yawDeg = 0,
): { rx: number; ry: number; rz: number } {
  const deg = Math.PI / 180;
  return {
    rx: rollDeg * deg,
    ry: -yawDeg * deg,
    rz: pitchDeg * deg,
  };
}
