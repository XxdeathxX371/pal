import catalogJson from '../data/generatedCatalog.json';
import itemsManifestRaw from '../data/manifests/items.manifest.json';
import { resolveEntityAsset, resolveItemAsset } from '../utils/assetResolver';
import type {
  CatalogEntity,
  CatalogItem,
  CatalogMission,
  CatalogPassive,
  CatalogSkill,
  CatalogTech,
  PalElement,
  WorkKey,
} from '../types/palstudio';

/**
 * Centralized asset catalog backed by verified versioned manifests (src/utils/assetResolver.ts):
 * - public/assets/pals/     (Pal, variant, Predator & status/work icons; fallback: unknown.webp)
 * - public/assets/npcs/     (Human/NPC/merchant icons; fallback: t_commonhuman_icon_normal.webp)
 * - public/assets/elements/ (27 element/type icons)
 * - public/assets/items/    (Item, weapon, armor, sphere & tech icons; fallback: t_unknown_icon_normal.webp)
 * - public/assets/data/     (19 JSON tables + 14 l10n/en JSON files)
 */

interface GeneratedCatalogShape {
  entities: Record<string, CatalogEntity>;
  items: CatalogItem[];
  techs: CatalogTech[];
  skills: CatalogSkill[];
  passives: CatalogPassive[];
  missions: CatalogMission[];
}

const raw = catalogJson as unknown as GeneratedCatalogShape;

const VERIFIED_ENTITIES: Record<string, CatalogEntity> = Object.fromEntries(
  Object.entries(raw.entities).map(([id, entity]) => {
    const resolved = resolveEntityAsset(id);
    return [
      id,
      {
        ...entity,
        kind: resolved.category === 'npc' ? (entity.kind === 'merchant' ? 'merchant' : 'npc') : 'pal',
        sprite: resolved.src,
      },
    ];
  }),
);

const catalogItems: CatalogItem[] = raw.items.map((item) => {
  const resolved = resolveItemAsset(item.id);
  return { ...item, icon: resolved.src };
});

const seenItemIds = new Set(catalogItems.map((it) => it.id.toLowerCase()));
const manifestEntries = (
  itemsManifestRaw as {
    entries?: Record<string, { id: string; name: string; typeA?: string; typeB?: string; icon: string }>;
  }
).entries ?? {};

const manifestOnlyItems: CatalogItem[] = Object.values(manifestEntries)
  .filter((entry) => !seenItemIds.has(entry.id.toLowerCase()))
  .map((entry) => ({
    id: entry.id,
    name: entry.name || entry.id,
    typeA: entry.typeA || 'Essential',
    typeB: entry.typeB || 'Blueprint',
    rarity: 1,
    maxStack: 9999,
    icon: entry.icon,
    description: `${entry.name || entry.id} (${entry.id})`,
  }));

const VERIFIED_ITEMS: CatalogItem[] = [...catalogItems, ...manifestOnlyItems];

export const ENTITY_MAP: Record<string, CatalogEntity> = VERIFIED_ENTITIES;
export const ENTITY_LIST: CatalogEntity[] = Object.values(VERIFIED_ENTITIES).sort((a, b) => {
  const da = a.deckNum > 0 ? a.deckNum : 9000;
  const db = b.deckNum > 0 ? b.deckNum : 9000;
  if (da !== db) return da - db;
  return a.name.localeCompare(b.name);
});
export const BREEDABLE_PALS: CatalogEntity[] = ENTITY_LIST.filter(
  (e) => e.kind === 'pal' && e.deckNum > 0 && !e.isPredator && !e.isTowerBoss,
);

export const ITEM_LIST: CatalogItem[] = VERIFIED_ITEMS;
export const ITEM_MAP: Record<string, CatalogItem> = Object.fromEntries(
  VERIFIED_ITEMS.map((it) => [it.id, it]),
);
export const TECH_LIST: CatalogTech[] = raw.techs;
export const SKILL_LIST: CatalogSkill[] = raw.skills;
export const SKILL_MAP: Record<string, CatalogSkill> = Object.fromEntries(
  raw.skills.map((sk) => [sk.id, sk]),
);
export const PASSIVE_LIST: CatalogPassive[] = raw.passives;
export const PASSIVE_MAP: Record<string, CatalogPassive> = Object.fromEntries(
  raw.passives.map((ps) => [ps.id, ps]),
);
export const MISSION_LIST: CatalogMission[] = raw.missions;

export const ELEMENT_ICON_MAP: Record<PalElement, string> = {
  Neutral: '/assets/elements/neutral.webp',
  Fire: '/assets/elements/fire.webp',
  Water: '/assets/elements/water.webp',
  Grass: '/assets/elements/grass.webp',
  Leaf: '/assets/elements/grass.webp',
  Electric: '/assets/elements/electric.webp',
  Electricity: '/assets/elements/electric.webp',
  Ice: '/assets/elements/ice.webp',
  Ground: '/assets/elements/ground.webp',
  Earth: '/assets/elements/ground.webp',
  Dark: '/assets/elements/dark.webp',
  Dragon: '/assets/elements/dragon.webp',
};

export const ELEMENT_COLORS: Record<PalElement, string> = {
  Neutral: '#a8a29e',
  Fire: '#f97316',
  Water: '#38bdf8',
  Grass: '#34d399',
  Leaf: '#34d399',
  Electric: '#facc15',
  Electricity: '#facc15',
  Ice: '#22d3ee',
  Ground: '#d97706',
  Earth: '#d97706',
  Dark: '#c026d3',
  Dragon: '#a855f7',
};

export const WORK_META: { key: WorkKey; label: string; icon: string; offIcon: string }[] = [
  { key: 'Kindling', label: 'Kindling', icon: '/assets/items/t_kindling_icon_normal.webp', offIcon: '/assets/items/t_no_kindling_icon_normal.webp' },
  { key: 'Watering', label: 'Watering', icon: '/assets/items/t_watering_icon_normal.webp', offIcon: '/assets/items/t_no_watering_icon_normal.webp' },
  { key: 'Planting', label: 'Planting', icon: '/assets/items/t_planting_icon_normal.webp', offIcon: '/assets/items/t_no_planting_icon_normal.webp' },
  { key: 'Generating Electricity', label: 'Electricity', icon: '/assets/items/t_generating_icon_normal.webp', offIcon: '/assets/items/t_no_generating_icon_normal.webp' },
  { key: 'Handiwork', label: 'Handiwork', icon: '/assets/items/t_handiwork_icon_normal.webp', offIcon: '/assets/items/t_no_handiwork_icon_normal.webp' },
  { key: 'Gathering', label: 'Gathering', icon: '/assets/items/t_gathering_icon_normal.webp', offIcon: '/assets/items/t_no_gathering_icon_normal.webp' },
  { key: 'Lumbering', label: 'Lumbering', icon: '/assets/items/t_deforesting_icon_normal.webp', offIcon: '/assets/items/t_no_deforesting_icon_normal.webp' },
  { key: 'Mining', label: 'Mining', icon: '/assets/items/t_mining_icon_normal.webp', offIcon: '/assets/items/t_no_mining_icon_normal.webp' },
  { key: 'Oil', label: 'Extracting', icon: '/assets/items/t_extracting_icon_normal.webp', offIcon: '/assets/items/t_no_extracting_icon_normal.webp' },
  { key: 'Medicine', label: 'Medicine', icon: '/assets/items/t_production_icon_normal.webp', offIcon: '/assets/items/t_no_production_icon_normal.webp' },
  { key: 'Cooling', label: 'Cooling', icon: '/assets/items/t_cooling_icon_normal.webp', offIcon: '/assets/items/t_no_cooling_icon_normal.webp' },
  { key: 'Transporting', label: 'Transporting', icon: '/assets/items/t_transporting_icon_normal.webp', offIcon: '/assets/items/t_no_transporting_icon_normal.webp' },
  { key: 'Farming', label: 'Farming', icon: '/assets/items/t_farming_icon_normal.webp', offIcon: '/assets/items/t_no_farming_icon_normal.webp' },
];

export const BADGE_ICONS = {
  alpha: '/assets/pals/alpha.webp',
  lucky: '/assets/items/t_lucky_icon_normal.webp',
  predator: '/assets/items/t_predator_icon_normal.webp',
  attack: '/assets/pals/attack.webp',
  defense: '/assets/pals/defense.webp',
  stamina: '/assets/items/t_stamina_icon_normal.webp',
  weight: '/assets/items/t_weight_icon_normal.webp',
};

export function getEntityMeta(rawEntityId: string): CatalogEntity {
  const entityId = typeof rawEntityId === 'string' ? rawEntityId : '';
  const direct = ENTITY_MAP[entityId];
  if (direct) return direct;
  const lowerId = entityId.toLowerCase();
  const fallbackKey = lowerId
    ? Object.keys(ENTITY_MAP).find((k) => k.toLowerCase() === lowerId)
    : undefined;
  if (fallbackKey) return ENTITY_MAP[fallbackKey];
  const resolved = resolveEntityAsset(entityId);
  const baseMeta = resolved.baseId ? ENTITY_MAP[resolved.baseId] : undefined;
  const isBossVariant = /^BOSS_/i.test(entityId);
  const isPredatorVariant = /^PREDATOR_/i.test(entityId);
  if (baseMeta) {
    return {
      ...baseMeta,
      id: entityId,
      name: isBossVariant
        ? `${baseMeta.name} (Alpha)`
        : isPredatorVariant
          ? `${baseMeta.name} (Predator)`
          : resolved.friendlyName || baseMeta.name,
      sprite: resolved.src,
      isBoss: baseMeta.isBoss || isBossVariant,
      isPredator: baseMeta.isPredator || isPredatorVariant,
    };
  }
  return {
    id: entityId,
    paldeckId: resolved.category === 'npc' ? 'NPC' : '??',
    deckNum: -1,
    name: resolved.friendlyName || entityId,
    kind: resolved.category === 'npc' ? 'npc' : 'pal',
    elements: ['Neutral'],
    sprite: resolved.src,
    bio: 'Unmapped entity ID preserved verbatim from save file.',
    isBoss: isBossVariant,
    isPredator: isPredatorVariant,
    isTowerBoss: false,
    isRaidBoss: false,
    isOilRig: false,
    isSummon: false,
    breedingPower: 999,
    scaling: { hp: 80, attack: 80, defense: 80 },
    work: {
      Kindling: 0,
      Watering: 0,
      Planting: 0,
      'Generating Electricity': 0,
      Handiwork: 0,
      Gathering: 0,
      Lumbering: 0,
      Mining: 0,
      Oil: 0,
      Medicine: 0,
      Cooling: 0,
      Transporting: 0,
      Farming: 0,
    },
  };
}

export function getItemMeta(itemId: string): CatalogItem | undefined {
  const exact = ITEM_MAP[itemId];
  if (exact) return exact;
  const lower = itemId.toLowerCase();
  const ci = ITEM_LIST.find((it) => it.id.toLowerCase() === lower);
  return ci;
}

export function getRankIcon(rank: number): string {
  const clamped = Math.max(-3, Math.min(4, rank));
  return `/assets/items/t_rank_${clamped}_icon_normal.webp`;
}
