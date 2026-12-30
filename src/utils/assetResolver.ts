import itemsManifestRaw from '../data/manifests/items.manifest.json';
import palsManifestRaw from '../data/manifests/pals.manifest.json';
import type { WorldSaveState } from '../types/palstudio';

export type AssetStatus = 'verified' | 'base_fallback' | 'fallback' | 'missing';

export interface ResolvedAsset {
  rawId: string;
  baseId?: string;
  friendlyName: string;
  category: 'pal' | 'npc' | 'item';
  src: string;
  remoteSrc?: string;
  status: AssetStatus;
}

export interface ManifestGapReport {
  missingPals: string[];
  fallbackPals: string[];
  missingItems: string[];
  fallbackItems: string[];
  totalChecked: number;
  totalUnmapped: number;
}

interface PalManifestEntry {
  id: string;
  name: string;
  paldeckId: string;
  kind?: 'pal' | 'npc' | 'merchant';
  sprite: string;
  remoteUrl?: string;
  matchType?: 'exact' | 'base_fallback' | 'fallback' | string;
  baseId?: string;
  assetBytes?: number;
  assetSha256?: string;
}

interface PalManifestShape {
  fallbackIcon?: string;
  npcFallbackIcon?: string;
  variantToBaseMap?: Record<string, string>;
  entries?: Record<string, PalManifestEntry>;
}

interface ItemManifestEntry {
  id: string;
  name: string;
  typeA?: string;
  typeB?: string;
  icon: string;
  matchType?: string;
}

interface ItemManifestShape {
  fallbackIcon?: string;
  entries?: Record<string, ItemManifestEntry>;
}

const palsManifest = palsManifestRaw as unknown as PalManifestShape;
const itemsManifest = itemsManifestRaw as unknown as ItemManifestShape;

const PAL_ENTRIES = palsManifest.entries ?? {};
const VARIANT_TO_BASE = palsManifest.variantToBaseMap ?? {};
const ITEM_ENTRIES = itemsManifest.entries ?? {};

const PAL_FALLBACK_ICON = palsManifest.fallbackIcon || '/assets/items/t_unknown_icon_normal.webp';
const NPC_FALLBACK_ICON = palsManifest.npcFallbackIcon || '/assets/npcs/t_commonhuman_icon_normal.webp';

const PAL_ENTRIES_LOWER = new Map<string, PalManifestEntry>();
for (const entry of Object.values(PAL_ENTRIES)) {
  PAL_ENTRIES_LOWER.set(entry.id.toLowerCase(), entry);
}

const VARIANT_TO_BASE_LOWER = new Map<string, string>();
for (const [k, v] of Object.entries(VARIANT_TO_BASE)) {
  VARIANT_TO_BASE_LOWER.set(k.toLowerCase(), v);
}

const ITEM_ENTRIES_LOWER = new Map<string, ItemManifestEntry>();
for (const entry of Object.values(ITEM_ENTRIES)) {
  ITEM_ENTRIES_LOWER.set(entry.id.toLowerCase(), entry);
}

const NPC_HINT_RE =
  /^(?:npc|hunter|believer|police|salesperson|paldealer|paltrader|darktrader|scientist|soldier|viking|robbery|ambassador|inspector|male_|female_|arena_|doctor|palpassive|goodwill|securitydrone|wildlifesanctuarydrone)/i;

// Encounter/wrapper patterns ONLY — elemental & form suffixes
// (_Ice, _Fire, _Dark, _Electric, _Thunder, _Ground, _Water, _Grass, _Gold,
// _Neutral, _Flower, _Black, _Green, _Blue, _Pink, _Purple, _Rainbow, _Red)
// are NEVER stripped into base species icons.
const WRAPPER_PREFIX_RE = /^(?:BOSS|PREDATOR|SUMMON|RAID|Arena|Quest_[^_]+)_/i;
const WRAPPER_SUFFIX_RE =
  /(?:_Quest_.*$|_Quest$|_Oilrig$|_LargeOilrig$|_MiniOilrig$|_MiiniOilrig$|_Otomo$|_MAX$|_Tower$|_Small$|_Invader$|_EnemyGroup$|_Seabase$|_Field$|_Camp\d+$|_Relax$|_Prisoner$|_[23]$|_v\d+$)/i;

const ELEMENT_VARIANT_RE =
  /_(?:Ice|Fire|Dark|Electric|Thunder|Ground|Water|Grass|Gold|Neutral|Flower|Black|Green|Blue|Pink|Purple|Rainbow|Red)$/i;

export function getCategoryFallback(category: 'pal' | 'npc' | 'item'): string {
  if (category === 'npc') return NPC_FALLBACK_ICON;
  return PAL_FALLBACK_ICON;
}

function classifyEntityCategory(rawId: string, entry?: PalManifestEntry): 'pal' | 'npc' {
  if (entry?.kind === 'npc' || entry?.kind === 'merchant') return 'npc';
  if (entry?.paldeckId === 'NPC' && !entry?.kind) return 'npc';
  if (entry?.sprite && entry.sprite.includes('/assets/npcs/')) return 'npc';
  if (NPC_HINT_RE.test(rawId)) return 'npc';
  return 'pal';
}

function prettifyId(rawId: string): string {
  return rawId
    .replace(WRAPPER_PREFIX_RE, '')
    .replace(/_/g, ' ')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .trim();
}

function stripEncounterWrappers(rawId: string): string {
  let s = rawId;
  for (let i = 0; i < 3; i++) {
    const nxt = s.replace(WRAPPER_PREFIX_RE, '');
    if (nxt === s) break;
    s = nxt;
  }
  for (let i = 0; i < 3; i++) {
    const nxt = s.replace(WRAPPER_SUFFIX_RE, '');
    if (nxt === s) break;
    s = nxt;
  }
  return s;
}

function isFallbackSprite(src: string | undefined): boolean {
  if (!src) return true;
  return (
    src === PAL_FALLBACK_ICON ||
    src === NPC_FALLBACK_ICON ||
    src.endsWith('/unknown.webp') ||
    src.endsWith('/t_unknown_icon_normal.webp') ||
    src.endsWith('/t_commonhuman_icon_normal.webp')
  );
}

/**
 * Deterministic 3-tier entity icon resolver:
 *   1. Exact canonical ID + variant asset from manifest
 *   2. Normalized base-species match (encounter wrappers ONLY; never strips element variants)
 *   3. Clean category fallback icon (never wrong Pal/NPC portrait)
 */
export function resolveEntityAsset(entityId: string): ResolvedAsset {
  const rawId = String(entityId || '').trim();
  if (!rawId) {
    return {
      rawId: 'Unknown',
      friendlyName: 'Unknown Pal',
      category: 'pal',
      src: getCategoryFallback('pal'),
      status: 'missing',
    };
  }

  // Tier 1: Direct manifest entry (exact canonical ID + variant, or pre-verified wrapper alias)
  const direct = PAL_ENTRIES[rawId] ?? PAL_ENTRIES_LOWER.get(rawId.toLowerCase());
  if (direct) {
    const category = classifyEntityCategory(rawId, direct);
    const fallback = isFallbackSprite(direct.sprite) || direct.matchType === 'fallback';
    const isBaseFallback = !fallback && direct.matchType === 'base_fallback';
    return {
      rawId,
      baseId: direct.baseId ?? (direct.matchType === 'exact' ? direct.id : undefined),
      friendlyName: direct.name || prettifyId(rawId),
      category,
      src: fallback ? getCategoryFallback(category) : direct.sprite,
      status: fallback ? 'fallback' : isBaseFallback ? 'base_fallback' : 'verified',
    };
  }

  // Tier 2a: Explicit manifest variantToBaseMap (only encounter/wrapper aliases)
  const mappedBaseKey =
    VARIANT_TO_BASE[rawId] ?? VARIANT_TO_BASE_LOWER.get(rawId.toLowerCase());
  if (mappedBaseKey) {
    const baseEntry =
      PAL_ENTRIES[mappedBaseKey] ?? PAL_ENTRIES_LOWER.get(mappedBaseKey.toLowerCase());
    if (baseEntry && !isFallbackSprite(baseEntry.sprite)) {
      const category = classifyEntityCategory(rawId, baseEntry);
      return {
        rawId,
        baseId: baseEntry.id,
        friendlyName: baseEntry.name || prettifyId(rawId),
        category,
        src: baseEntry.sprite,
        status: 'base_fallback',
      };
    }
  }

  // Tier 2b: Dynamic encounter-wrapper strip ONLY (element variants stay isolated)
  const stripped = stripEncounterWrappers(rawId);
  if (stripped && stripped !== rawId) {
    const strippedEntry =
      PAL_ENTRIES[stripped] ?? PAL_ENTRIES_LOWER.get(stripped.toLowerCase());
    if (strippedEntry && !isFallbackSprite(strippedEntry.sprite)) {
      const category = classifyEntityCategory(rawId, strippedEntry);
      return {
        rawId,
        baseId: strippedEntry.id,
        friendlyName: strippedEntry.name || prettifyId(rawId),
        category,
        src: strippedEntry.sprite,
        status: 'base_fallback',
      };
    }
  }

  // Tier 3: Clean category fallback (no wrong Pal/NPC image)
  const fallbackCategory = classifyEntityCategory(rawId);
  return {
    rawId,
    friendlyName: prettifyId(rawId) || rawId,
    category: fallbackCategory,
    src: getCategoryFallback(fallbackCategory),
    status: 'missing',
  };
}

export function resolveItemAsset(itemId: string): ResolvedAsset {
  const rawId = String(itemId || '').trim();
  if (!rawId) {
    return {
      rawId: 'None',
      friendlyName: 'Empty',
      category: 'item',
      src: getCategoryFallback('item'),
      status: 'missing',
    };
  }

  const direct = ITEM_ENTRIES[rawId] ?? ITEM_ENTRIES_LOWER.get(rawId.toLowerCase());
  if (direct) {
    const isFallback =
      direct.matchType === 'fallback' ||
      !direct.icon ||
      direct.icon === getCategoryFallback('item');
    return {
      rawId,
      baseId: direct.id,
      friendlyName: direct.name || prettifyId(rawId),
      category: 'item',
      src: direct.icon || getCategoryFallback('item'),
      status: isFallback ? 'fallback' : 'verified',
    };
  }

  return {
    rawId,
    friendlyName: prettifyId(rawId) || rawId,
    category: 'item',
    src: getCategoryFallback('item'),
    status: 'missing',
  };
}

export function scanWorldManifestGaps(world: WorldSaveState | null): ManifestGapReport {
  if (!world) {
    return {
      missingPals: [],
      fallbackPals: [],
      missingItems: [],
      fallbackItems: [],
      totalChecked: 0,
      totalUnmapped: 0,
    };
  }

  const missingPals = new Set<string>();
  const fallbackPals = new Set<string>();
  const missingItems = new Set<string>();
  const fallbackItems = new Set<string>();
  let totalChecked = 0;

  for (const pal of world.pals) {
    totalChecked++;
    const res = resolveEntityAsset(pal.entityId);
    if (res.status === 'missing') missingPals.add(pal.entityId);
    else if (res.status === 'fallback') fallbackPals.add(pal.entityId);
  }

  for (const pl of world.players) {
    const itemIds: string[] = [
      ...pl.inventory.map((s) => s.itemId),
      ...pl.keyItems.map((s) => s.itemId),
      ...pl.equipment.weapons.filter((w): w is string => Boolean(w)),
      ...pl.equipment.accessories.filter((a): a is string => Boolean(a)),
      ...pl.equipment.food.map((f) => f?.itemId).filter((id): id is string => Boolean(id)),
      ...[
        pl.equipment.head,
        pl.equipment.body,
        pl.equipment.shield,
        pl.equipment.glider,
        pl.equipment.sphereModule,
      ].filter((id): id is string => Boolean(id)),
    ];
    for (const itemId of itemIds) {
      totalChecked++;
      const res = resolveItemAsset(itemId);
      if (res.status === 'missing') missingItems.add(itemId);
      else if (res.status === 'fallback') fallbackItems.add(itemId);
    }
  }

  const missingPalsArr = Array.from(missingPals).sort();
  const missingItemsArr = Array.from(missingItems).sort();
  return {
    missingPals: missingPalsArr,
    fallbackPals: Array.from(fallbackPals).sort(),
    missingItems: missingItemsArr,
    fallbackItems: Array.from(fallbackItems).sort(),
    totalChecked,
    totalUnmapped: missingPalsArr.length + missingItemsArr.length,
  };
}

let devAuditExecuted = false;

/**
 * Dev-only integrity check over the loaded entity manifest.
 * Flags empty/missing sprites, medallion substitutions, element-variant hash
 * collisions, and remaining fallback entries. Safe no-op in production.
 */
export function runDevAssetAudit(): void {
  if (!import.meta.env.DEV || devAuditExecuted) return;
  devAuditExecuted = true;

  const missingOrEmpty: string[] = [];
  const medallionHits: string[] = [];
  const fallbacks: string[] = [];
  const exactPalHashes = new Map<string, string[]>();

  for (const entry of Object.values(PAL_ENTRIES)) {
    if (!entry.sprite) {
      missingOrEmpty.push(entry.id);
      continue;
    }
    if (entry.sprite.toLowerCase().includes('bossdefeatreward')) {
      medallionHits.push(`${entry.id} -> ${entry.sprite}`);
    }
    if (entry.matchType === 'fallback' || isFallbackSprite(entry.sprite)) {
      fallbacks.push(`${entry.id} (${entry.name})`);
      continue;
    }
    if (entry.kind === 'pal' && entry.matchType === 'exact' && entry.assetSha256) {
      const bucket = exactPalHashes.get(entry.assetSha256) ?? [];
      bucket.push(entry.id);
      exactPalHashes.set(entry.assetSha256, bucket);
    }
  }

  const elementCollisions: string[] = [];
  for (const [sha, ids] of exactPalHashes.entries()) {
    if (ids.length < 2) continue;
    const bases = new Set(ids.map((id) => id.replace(ELEMENT_VARIANT_RE, '')));
    if (bases.size < ids.length) {
      elementCollisions.push(`${sha.slice(0, 12)}: ${ids.join(', ')}`);
    }
  }

  if (
    missingOrEmpty.length ||
    medallionHits.length ||
    elementCollisions.length ||
    fallbacks.length
  ) {
    console.warn(
      `[PalForge Asset Audit] Checked ${Object.keys(PAL_ENTRIES).length} entries — ` +
        `missing=${missingOrEmpty.length}, medallions=${medallionHits.length}, ` +
        `elementCollisions=${elementCollisions.length}, fallback=${fallbacks.length}`,
      {
        missingOrEmpty,
        medallionHits,
        elementCollisions,
        fallbacks,
      },
    );
  }
}
