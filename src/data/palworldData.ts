import {
  ENTITY_LIST,
  PASSIVE_LIST,
  PASSIVE_MAP,
  SKILL_LIST,
} from '../assets/entities';
import type {
  ActiveSkillPreset,
  BaseSquadPreset,
  BulkGrantCategory,
  CatalogEntity,
  PalElement,
  PassivePreset,
  PlayerStatPreset,
} from '../types/palstudio';

export const MAX_LEVEL = 80;
export const MAX_WORK_SUITABILITY = 10;
export const MAX_RANK = 4;
export const MAX_IV = 100;
export const MAX_SOULS = 20;
export const MAX_BOND = 100;

export const EXP_TABLE_80: Record<
  number,
  { playerTotal: number; playerNext: number; palTotal: number; palNext: number }
> = {
  1: { playerTotal: 0, playerNext: 0, palTotal: 0, palNext: 0 },
  2: { playerTotal: 50, playerNext: 50, palTotal: 25, palNext: 25 },
  5: { playerTotal: 740, playerNext: 340, palTotal: 138, palNext: 45 },
  10: { playerTotal: 5510, playerNext: 1500, palTotal: 843, palNext: 227 },
  20: { playerTotal: 56840, playerNext: 9409, palTotal: 9555, palNext: 1808 },
  30: { playerTotal: 273624, playerNext: 31210, palTotal: 67524, palNext: 11599 },
  40: { playerTotal: 840233, playerNext: 85389, palTotal: 430475, palNext: 72220 },
  50: { playerTotal: 2378134, playerNext: 230983, palTotal: 2681807, palNext: 447571 },
  60: { playerTotal: 6498533, playerNext: 610983, palTotal: 16625481, palNext: 2771646 },
  65: { playerTotal: 10582213, playerNext: 977950, palTotal: 41376365, palNext: 6896858 },
  70: { playerTotal: 17202587, playerNext: 1598080, palTotal: 75860655, palNext: 6896858 },
  75: { playerTotal: 28058950, playerNext: 2620524, palTotal: 110344945, palNext: 6896858 },
  80: { playerTotal: 45859908, playerNext: 4296550, palTotal: 144829235, palNext: 6896858 },
};

export function getPalXpForLevel(level: number, maxLevel = MAX_LEVEL): number {
  const clamped = Math.max(1, Math.min(maxLevel, Math.round(level)));
  if (EXP_TABLE_80[clamped]) return EXP_TABLE_80[clamped].palTotal;
  if (clamped > MAX_LEVEL) {
    return Math.round(EXP_TABLE_80[80].palTotal + (clamped - 80) * EXP_TABLE_80[80].palNext);
  }
  const keys = Object.keys(EXP_TABLE_80).map(Number).sort((a, b) => a - b);
  let low = 1;
  let high = MAX_LEVEL;
  for (const k of keys) {
    if (k <= clamped) low = k;
    if (k >= clamped && high === MAX_LEVEL) high = k;
  }
  const lowXp = EXP_TABLE_80[low].palTotal;
  const highXp = EXP_TABLE_80[high].palTotal;
  if (high === low) return lowXp;
  return Math.round(lowXp + ((clamped - low) / (high - low)) * (highXp - lowXp));
}

export function getPlayerXpForLevel(
  level: number,
  maxLevel = MAX_LEVEL,
): { xp: number; xpNext: number } {
  const clamped = Math.max(1, Math.min(maxLevel, Math.round(level)));
  if (EXP_TABLE_80[clamped]) {
    return {
      xp: EXP_TABLE_80[clamped].playerTotal,
      xpNext: EXP_TABLE_80[clamped].playerNext || 4296550,
    };
  }
  if (clamped > MAX_LEVEL) {
    return {
      xp: Math.round(EXP_TABLE_80[80].playerTotal + (clamped - 80) * EXP_TABLE_80[80].playerNext),
      xpNext: EXP_TABLE_80[80].playerNext,
    };
  }
  return {
    xp: Math.round((clamped / MAX_LEVEL) * EXP_TABLE_80[80].playerTotal),
    xpNext: Math.max(50, Math.round((clamped / MAX_LEVEL) * EXP_TABLE_80[80].playerNext)),
  };
}

export const EFFIGY_DEFS = [
  { id: 'capture_power', index: '#01', name: 'Capture Power', max: 15, itemId: 'Relic' },
  { id: 'hunger_reduction', index: '#02', name: 'Satiety Duration', max: 20, itemId: 'Relic_01' },
  { id: 'swim_speed', index: '#03', name: 'Swimming Ability', max: 20, itemId: 'Relic_02' },
  { id: 'food_decay_reduction', index: '#04', name: 'Food Preservation', max: 20, itemId: 'Relic_03' },
  { id: 'jump_power', index: '#05', name: 'Jump Power', max: 20, itemId: 'Relic_04' },
  { id: 'glider_speed', index: '#06', name: 'Flight Capacity', max: 20, itemId: 'Relic_05' },
  { id: 'climb_speed', index: '#07', name: 'Climbing Proficiency', max: 20, itemId: 'Relic_06' },
  { id: 'status_ailment_resist', index: '#08', name: 'Status Resistance', max: 20, itemId: 'Relic_07' },
  { id: 'stamina_reduction', index: '#09', name: 'Endurance', max: 20, itemId: 'Relic_08' },
  { id: 'sphere_homing', index: '#10', name: 'Sphere Tracking', max: 4, itemId: 'Relic_09' },
  { id: 'exp_bonus', index: '#11', name: 'EXP Gain', max: 4, itemId: 'Relic_10' },
  { id: 'rainbow_passive_rate', index: '#12', name: 'Rainbow Fortune', max: 4, itemId: 'Relic_11' },
  { id: 'move_speed', index: '#13', name: 'Movement Speed', max: 92, itemId: 'Relic_12' },
];

export const LUCKY_PASSIVE_ID =
  PASSIVE_LIST.find((p) => p.id === 'Rare' || /^lucky$/i.test(p.name))?.id ?? 'Rare';

function findPassive(patterns: RegExp[], fallbackIndex = 0): string {
  for (const rx of patterns) {
    const found = PASSIVE_LIST.find((p) => rx.test(p.name) || rx.test(p.id));
    if (found) return found.id;
  }
  return PASSIVE_LIST[fallbackIndex]?.id ?? 'Legend';
}

function dedupeIds(ids: string[]): string[] {
  return Array.from(new Set(ids.filter((id) => Boolean(PASSIVE_MAP[id]))));
}

export const PASSIVE_PRESETS: PassivePreset[] = [
  {
    id: 'ranch_farmer',
    name: 'Ranch & Material Farmer',
    summary: 'Boosts Ranch/Farming output, works nonstop all night, and prevents hunger/SAN drops.',
    passives: dedupeIds([
      findPassive([/^ranch master$/i, /MonsterFarm/i], 0),
      findPassive([/^vampiric$/i, /nocturnal/i], 1),
      findPassive([/^world tree's bounty$/i, /^mastery of fasting$/i], 2),
      findPassive([/^hermit sage$/i, /^heart of the immovable king$/i], 3),
    ]),
  },
  {
    id: 'best_worker',
    name: 'Best Worker (Max Speed)',
    summary: 'Peak base work speed with nocturnal non-stop uptime.',
    passives: dedupeIds([
      findPassive([/^remarkable craftsmanship$/i], 0),
      findPassive([/^demon[’']s hand$/i], 1),
      findPassive([/^artisan$/i], 2),
      findPassive([/^vampiric$/i, /^speedy worker/i], 3),
    ]),
  },
  {
    id: 'night_shift',
    name: 'Night Shift',
    summary: 'Works nonstop through the night with max crafting & mining speed.',
    passives: dedupeIds([
      findPassive([/^vampiric$/i, /nocturnal/i], 0),
      findPassive([/^remarkable craftsmanship$/i], 1),
      findPassive([/^demon[’']s hand$/i], 2),
      findPassive([/^artisan$/i, /speedy worker/i], 3),
    ]),
  },
  {
    id: 'mining_lumber',
    name: 'Mining & Lumbering Crew',
    summary: 'Bonus Ore/Stone & Wood drops paired with fast mining & logging work speed.',
    passives: dedupeIds([
      findPassive([/^mining yield up/i], 0),
      findPassive([/^logging yield up/i], 1),
      findPassive([/^remarkable craftsmanship$/i], 2),
      findPassive([/^vampiric$/i, /^artisan$/i], 3),
    ]),
  },
  {
    id: 'transport_hauler',
    name: 'Transport & Hauler',
    summary: 'Maximum movement speed and low hunger drain for rapid base chest hauling.',
    passives: dedupeIds([
      findPassive([/^dimensional leap$/i, /^swift$/i], 0),
      findPassive([/^swift$/i], 1),
      findPassive([/^legend$/i], 2),
      findPassive([/^world tree's bounty$/i, /^eternal engine$/i], 3),
    ]),
  },
  {
    id: 'sanity_tank',
    name: 'Sanity & Hunger Sustainer',
    summary: 'Minimal SAN or hunger decay for heavy oil rig & production bases.',
    passives: dedupeIds([
      findPassive([/^hermit sage$/i], 0),
      findPassive([/^world tree's bounty$/i], 1),
      findPassive([/^heart of the immovable king$/i], 2),
      findPassive([/^mastery of fasting$/i], 3),
    ]),
  },
  {
    id: 'base_worker',
    name: 'Base Worker',
    summary: 'Maximum base work speed and sanity preservation.',
    passives: dedupeIds([
      findPassive([/^remarkable craftsmanship$/i], 0),
      findPassive([/^demon[’']s hand$/i], 1),
      findPassive([/^artisan$/i], 2),
      findPassive([/^heart of the immovable king$/i, /mastery of fasting/i], 3),
    ]),
  },
  {
    id: 'combat_striker',
    name: 'Combat Striker',
    summary: 'High all-around attack, defense, movement, and cooldown reduction.',
    passives: dedupeIds([
      findPassive([/^legend$/i], 0),
      findPassive([/^demon god$/i], 1),
      findPassive([/^twin-edged holy blade$/i, /^god of destruction$/i], 2),
      findPassive([/^serenity$/i, /^tempest fury$/i], 3),
    ]),
  },
  {
    id: 'raid_burst',
    name: 'Raid Burst',
    summary: 'Burst DPS, rapid cooldown cycling, and lifesteal sustain for raids.',
    passives: dedupeIds([
      findPassive([/^demon god$/i], 0),
      findPassive([/^tempest fury$/i], 1),
      findPassive([/^god of destruction$/i, /^invader$/i], 2),
      findPassive([/^vampiric$/i], 3),
    ]),
  },
  {
    id: 'speed_mount',
    name: 'Speed Mount',
    summary: 'Top travel speed, infinite stamina feel, and extra mount jump.',
    passives: dedupeIds([
      findPassive([/^legend$/i], 0),
      findPassive([/^swift$/i], 1),
      findPassive([/^eternal engine$/i], 2),
      findPassive([/^sky strider$/i, /^lightfooted$/i], 3),
    ]),
  },
  {
    id: 'tank_sustain',
    name: 'Tank & Sustain',
    summary: 'Layered damage mitigation, high defense, and constant HP sustain.',
    passives: dedupeIds([
      findPassive([/^legend$/i], 0),
      findPassive([/^diamond body$/i], 1),
      findPassive([/^sanctified meat shield$/i, /^heavily armored$/i], 2),
      findPassive([/^vampiric$/i, /^burly body$/i], 3),
    ]),
  },
  {
    id: 'balanced_keeper',
    name: 'Balanced Keeper',
    summary: 'Strong all-purpose mix of attack, defense, work speed, and stamina.',
    passives: dedupeIds([
      findPassive([/^legend$/i], 0),
      findPassive([/^serenity$/i], 1),
      findPassive([/^artisan$/i], 2),
      findPassive([/^eternal engine$/i], 3),
    ]),
  },
];

const GENERAL_SKILLS = [...SKILL_LIST]
  .filter((s) => !s.id.startsWith('EPalWazaID::Unique_') && s.power > 0)
  .sort((a, b) => b.power - a.power);

export const ACTIVE_SKILL_PRESETS: ActiveSkillPreset[] = [
  {
    id: 'element_match',
    name: 'Element Match',
    summary: 'Matches Pal element(s) dynamically (editable fallback moves shown below).',
    strategy: 'element_match',
    skills: GENERAL_SKILLS.slice(0, 3).map((s) => s.id),
  },
  {
    id: 'boss_burst',
    name: 'Boss Burst',
    summary: 'Highest single-target endgame skills.',
    strategy: 'boss_burst',
    skills: [...GENERAL_SKILLS]
      .sort((a, b) => b.power - a.power)
      .slice(0, 3)
      .map((s) => s.id),
  },
  {
    id: 'fast_cooldown',
    name: 'Fast Cooldown DPS',
    summary: 'Quickest cycling skills for sustained non-stop ability uptime.',
    strategy: 'fast_cooldown',
    skills: [...GENERAL_SKILLS]
      .sort((a, b) => a.cooldown - b.cooldown || b.power - a.power)
      .slice(0, 3)
      .map((s) => s.id),
  },
  {
    id: 'aoe_clearer',
    name: 'AoE Clearer',
    summary: 'Wide-area sweepers ideal for oil rigs, dungeons, and waves.',
    strategy: 'aoe_clearer',
    skills: GENERAL_SKILLS.filter((s) =>
      /rain|storm|burst|tornado|eruption|wave|barrage|meteor|geyser/i.test(s.name),
    )
      .slice(0, 3)
      .map((s) => s.id),
  },
  {
    id: 'dragon_dark',
    name: 'Dragon & Dark Meta',
    summary: 'Heavy Dragon and Dark endgame barrage moves.',
    strategy: 'dragon_dark',
    skills: GENERAL_SKILLS.filter((s) => s.element === 'Dragon' || s.element === 'Dark')
      .sort((a, b) => b.power - a.power)
      .slice(0, 3)
      .map((s) => s.id),
  },
];

export const PLAYER_STAT_PRESETS: PlayerStatPreset[] = [
  {
    id: 'combat',
    name: 'Combat Striker (Lv. 80)',
    level: 80,
    stats: { hp: 5200, attack: 340, stamina: 300, carryWeight: 900, workSpeed: 150, defense: 420 },
  },
  {
    id: 'builder',
    name: 'Base Builder (Lv. 80)',
    level: 80,
    stats: { hp: 2400, attack: 140, stamina: 350, carryWeight: 2200, workSpeed: 420, defense: 200 },
  },
  {
    id: 'balanced',
    name: 'Balanced Explorer (Lv. 70)',
    level: 70,
    stats: { hp: 2800, attack: 210, stamina: 260, carryWeight: 1200, workSpeed: 220, defense: 220 },
  },
];

export function resolvePassivesWithLucky(
  presetId: string | null,
  includeLuckyPassive: boolean,
  presets: PassivePreset[] = PASSIVE_PRESETS,
): { passives: string[]; replacedPassiveName: string | null } {
  const preset = presetId ? presets.find((p) => p.id === presetId) : undefined;
  const base = preset ? [...preset.passives] : [];

  if (!includeLuckyPassive) {
    return { passives: base.slice(0, 4), replacedPassiveName: null };
  }

  if (base.includes(LUCKY_PASSIVE_ID)) {
    return { passives: base.slice(0, 4), replacedPassiveName: null };
  }

  if (base.length < 4) {
    return { passives: [...base, LUCKY_PASSIVE_ID], replacedPassiveName: null };
  }

  const leastNecessaryId = base[base.length - 1];
  const replacedName = PASSIVE_MAP[leastNecessaryId]?.name ?? leastNecessaryId;
  return {
    passives: [...base.slice(0, 3), LUCKY_PASSIVE_ID],
    replacedPassiveName: replacedName,
  };
}

export function resolveActiveSkills(
  presetId: string | null,
  palElements: PalElement[],
  presets: ActiveSkillPreset[] = ACTIVE_SKILL_PRESETS,
): string[] {
  const preset = presetId ? presets.find((p) => p.id === presetId) : undefined;
  if (!preset) return GENERAL_SKILLS.slice(0, 3).map((s) => s.id);

  if (preset.strategy === 'element_match') {
    const matched = GENERAL_SKILLS.filter((s) => palElements.includes(s.element))
      .sort((a, b) => b.power - a.power)
      .slice(0, 3)
      .map((s) => s.id);
    return matched.length > 0 ? matched : (preset.skills ?? []).slice(0, 3);
  }

  if (preset.skills && preset.skills.length > 0) {
    return preset.skills.slice(0, 3);
  }

  if (preset.strategy === 'boss_burst') {
    return [...GENERAL_SKILLS]
      .sort((a, b) => b.power - a.power)
      .slice(0, 3)
      .map((s) => s.id);
  }
  if (preset.strategy === 'fast_cooldown') {
    return [...GENERAL_SKILLS]
      .sort((a, b) => a.cooldown - b.cooldown || b.power - a.power)
      .slice(0, 3)
      .map((s) => s.id);
  }
  if (preset.strategy === 'aoe_clearer') {
    return GENERAL_SKILLS.filter((s) =>
      /rain|storm|burst|tornado|eruption|wave|barrage|meteor|geyser/i.test(s.name),
    )
      .slice(0, 3)
      .map((s) => s.id);
  }
  if (preset.strategy === 'dragon_dark') {
    return GENERAL_SKILLS.filter((s) => s.element === 'Dragon' || s.element === 'Dark')
      .sort((a, b) => b.power - a.power)
      .slice(0, 3)
      .map((s) => s.id);
  }
  return GENERAL_SKILLS.slice(0, 3).map((s) => s.id);
}

const NON_VERIFIED_VARIANT_ID_RE =
  /^(?:quest|oilrig|arena|gym|raid|summon|boss|predator|test)_|_(?:quest|oilrig|arena|gym|raid|summon|debug|test|tower|max)(?:_|$)/i;

const VERIFIED_SPECIAL_PAL_ID_RE =
  /^(?:BOSS_(?:KingWhale|WorldTreeDragon)_Otomo|Yakushima(?:Boss001(?:_Small)?|Monster\d+(?:_[A-Za-z0-9]+)?))$/i;

const NPC_VARIANT_PENALTY_RE =
  /(?:invader|camp\d*|crime|seabase|arena|quest|boss|oilrig|raid|summon|test|debug|random|robbery|ambassador|inspector)/i;

export function isVerifiedTameablePal(entity: CatalogEntity): boolean {
  if (entity.kind !== 'pal') return false;
  if (entity.isTowerBoss || entity.isRaidBoss || entity.isOilRig || entity.isSummon) return false;
  if (VERIFIED_SPECIAL_PAL_ID_RE.test(entity.id)) return true;
  if (entity.deckNum <= 0) return false;
  if (NON_VERIFIED_VARIANT_ID_RE.test(entity.id)) return false;
  return true;
}

function scoreCanonicalEntity(entity: CatalogEntity): number {
  if (/^BOSS_(?:KingWhale|WorldTreeDragon)_Otomo$/i.test(entity.id)) return -500;
  if (/^(?:KingWhale|WorldTreeDragon)$/i.test(entity.id)) return 1000;
  let score = entity.id.length;
  if (entity.kind !== 'pal') {
    if (entity.id === 'PalDealer') score -= 1000;
    if (entity.id.includes('_')) score += 25;
    if (NPC_VARIANT_PENALTY_RE.test(entity.id)) score += 100;
  } else {
    if (NON_VERIFIED_VARIANT_ID_RE.test(entity.id)) score += 200;
    if (entity.isBoss) score += 20;
  }
  return score;
}

function deduplicateByDisplayName(list: CatalogEntity[]): CatalogEntity[] {
  const bestByName = new Map<string, CatalogEntity>();
  for (const entity of list) {
    const key = `${entity.kind === 'pal' ? 'pal' : 'npc'}::${entity.name.trim().toLowerCase()}`;
    const existing = bestByName.get(key);
    if (!existing || scoreCanonicalEntity(entity) < scoreCanonicalEntity(existing)) {
      bestByName.set(key, entity);
    }
  }
  return Array.from(bestByName.values());
}

export function getEntitiesForPicker(includeExperimental = false): CatalogEntity[] {
  if (includeExperimental) return ENTITY_LIST;
  const verifiedPals = deduplicateByDisplayName(ENTITY_LIST.filter(isVerifiedTameablePal));
  const uniqueNpcs = deduplicateByDisplayName(ENTITY_LIST.filter((e) => e.kind !== 'pal'));
  return [...verifiedPals, ...uniqueNpcs].sort((a, b) => {
    const da = a.deckNum > 0 ? a.deckNum : 9000;
    const db = b.deckNum > 0 ? b.deckNum : 9000;
    if (da !== db) return da - db;
    return a.name.localeCompare(b.name);
  });
}

export const BULK_GRANT_ACTIONS: {
  id: BulkGrantCategory;
  label: string;
  description: string;
  accent: string;
}[] = [
  { id: 'all_pals', label: 'Grant All Pals', description: 'Verified tameable Paldeck Pals (1 per species)', accent: 'blue' },
  { id: 'all_npcs', label: 'Grant All NPCs', description: 'Deduplicated humans, merchants & NPCs', accent: 'slate' },
  { id: 'all_both', label: 'Grant All Both', description: 'Verified Pals + deduplicated NPCs', accent: 'purple' },
  { id: 'bosses', label: 'Grant All Bosses', description: 'Alpha world bosses & Tower bosses', accent: 'rose' },
  { id: 'predators', label: 'Grant All Predators', description: 'Rampaging Predator Pals', accent: 'amber' },
  { id: 'summons', label: 'Grant All Summons', description: 'Raid summons & altar variants', accent: 'indigo' },
  { id: 'oil_rig', label: 'Grant All Oil Rig', description: 'Oil Rig elite syndicate & turret variants', accent: 'cyan' },
  { id: 'raid', label: 'Grant All Raid', description: 'Bellanoir, Blazamut Ryu & Xenolord raid bosses', accent: 'fuchsia' },
];

export function getEntitiesForGrantCategory(
  category: BulkGrantCategory,
  includeExperimental = false,
): CatalogEntity[] {
  if (!includeExperimental) {
    switch (category) {
      case 'all_pals':
        return deduplicateByDisplayName(ENTITY_LIST.filter(isVerifiedTameablePal));
      case 'all_npcs':
        return deduplicateByDisplayName(ENTITY_LIST.filter((e) => e.kind !== 'pal'));
      case 'all_both':
        return getEntitiesForPicker(false);
      case 'bosses':
        return deduplicateByDisplayName(
          ENTITY_LIST.filter((e) => (e.isBoss || e.isTowerBoss) && !/^quest_/i.test(e.id)),
        );
      case 'predators':
        return deduplicateByDisplayName(
          ENTITY_LIST.filter((e) => e.isPredator && !/quest/i.test(e.id)),
        );
      case 'summons':
        return deduplicateByDisplayName(ENTITY_LIST.filter((e) => e.isSummon));
      case 'oil_rig':
        return deduplicateByDisplayName(ENTITY_LIST.filter((e) => e.isOilRig));
      case 'raid':
        return deduplicateByDisplayName(ENTITY_LIST.filter((e) => e.isRaidBoss));
    }
  }
  switch (category) {
    case 'all_pals':
      return ENTITY_LIST.filter((e) => e.kind === 'pal');
    case 'all_npcs':
      return ENTITY_LIST.filter((e) => e.kind !== 'pal');
    case 'all_both':
      return ENTITY_LIST;
    case 'bosses':
      return ENTITY_LIST.filter((e) => e.isBoss || e.isTowerBoss);
    case 'predators':
      return ENTITY_LIST.filter((e) => e.isPredator);
    case 'summons':
      return ENTITY_LIST.filter((e) => e.isSummon);
    case 'oil_rig':
      return ENTITY_LIST.filter((e) => e.isOilRig);
    case 'raid':
      return ENTITY_LIST.filter((e) => e.isRaidBoss);
  }
}

function pickEntity(patterns: RegExp[], fallbackIdx = 0): string {
  for (const rx of patterns) {
    const match = ENTITY_LIST.find((e) => rx.test(e.name) || rx.test(e.id));
    if (match) return match.id;
  }
  return ENTITY_LIST[fallbackIdx]?.id ?? 'SheepBall';
}

export const BASE_SQUAD_PRESETS: BaseSquadPreset[] = [
  {
    id: 'ranch_farm_squad',
    name: 'Ranch & Material Farm Squad',
    summary:
      'High-yield ranching crew producing Milk, Eggs, Honey, Spheres/Coins, High Quality Cloth, Pal Oil, Coal & Bone.',
    recommendedPassivePresetId: 'ranch_farmer',
    workFocus: ['Farming', 'Gathering', 'Transporting'],
    entityIds: [
      pickEntity([/^mozzarina$/i]),
      pickEntity([/^mozzarina$/i]),
      pickEntity([/^chikipi$/i]),
      pickEntity([/^chikipi$/i]),
      pickEntity([/^beegarde$/i]),
      pickEntity([/^beegarde$/i]),
      pickEntity([/^vixy$/i]),
      pickEntity([/^sibelyx$/i]),
      pickEntity([/^dumud$/i]),
      pickEntity([/^dumud$/i]),
      pickEntity([/^selyne$/i, /^melpaca$/i]),
      pickEntity([/^kelpsea$/i]),
      pickEntity([/^kelpsea ignis$/i, /^flambelle$/i]),
      pickEntity([/^prunelia$/i, /^petallia$/i]),
      pickEntity([/^knocklem$/i, /^wumpo$/i]),
    ],
  },
  {
    id: 'best_all_purpose_base',
    name: 'Best All-Purpose Base Team',
    summary:
      'Endgame all-rounder workers covering Lv.10 Kindling, Watering, Handiwork, Electricity, Planting, Mining & Transport.',
    recommendedPassivePresetId: 'best_worker',
    workFocus: ['Handiwork', 'Kindling', 'Watering', 'Generating Electricity', 'Mining', 'Transporting'],
    entityIds: [
      pickEntity([/^anubis$/i]),
      pickEntity([/^anubis$/i]),
      pickEntity([/^splatterina$/i, /^anubis$/i]),
      pickEntity([/jormuntide ignis/i]),
      pickEntity([/jormuntide ignis/i]),
      pickEntity([/^jormuntide$/i, /^faleris aqua$/i]),
      pickEntity([/^jormuntide$/i]),
      pickEntity([/^orserk$/i]),
      pickEntity([/^azurmane$/i, /^orserk$/i]),
      pickEntity([/^lyleen$/i]),
      pickEntity([/^prunelia$/i, /^lyleen$/i]),
      pickEntity([/frostallion noct/i]),
      pickEntity([/^knocklem$/i]),
      pickEntity([/^astegon$/i]),
      pickEntity([/^shroomer noct$/i, /^bastigor$/i]),
    ],
  },
  {
    id: 'mining_ore_crew',
    name: 'Ore, Coal & Quartz Mining Crew',
    summary:
      'Dedicated Mining & Lumbering team for pure Ore, Coal, Sulfur, Pure Quartz & Wood sites plus fast chest hauling.',
    recommendedPassivePresetId: 'mining_lumber',
    workFocus: ['Mining', 'Lumbering', 'Transporting'],
    entityIds: [
      pickEntity([/^astegon$/i]),
      pickEntity([/^astegon$/i]),
      pickEntity([/^astegon$/i]),
      pickEntity([/^astegon$/i]),
      pickEntity([/^blazamut ryu$/i, /^blazamut$/i]),
      pickEntity([/^blazamut$/i]),
      pickEntity([/^digtoise$/i]),
      pickEntity([/^knocklem$/i]),
      pickEntity([/^knocklem$/i]),
      pickEntity([/^bushi$/i]),
      pickEntity([/^ceralach$/i, /^wumpo botan$/i]),
      pickEntity([/^wumpo$/i]),
      pickEntity([/^vanwyrm$/i]),
      pickEntity([/^anubis$/i]),
      pickEntity([/^shroomer noct$/i]),
    ],
  },
  {
    id: 'planting_cake_kitchen',
    name: 'Planting, Harvest & Cake Kitchen',
    summary:
      'Optimized for Wheat, Berries, Flour milling, Honey/Milk/Eggs, and high-speed Cake baking.',
    recommendedPassivePresetId: 'best_worker',
    workFocus: ['Planting', 'Watering', 'Gathering', 'Kindling', 'Transporting'],
    entityIds: [
      pickEntity([/^lyleen$/i]),
      pickEntity([/^lyleen$/i]),
      pickEntity([/^prunelia$/i, /^petallia$/i]),
      pickEntity([/^prunelia$/i, /^verdash$/i]),
      pickEntity([/frostallion noct/i]),
      pickEntity([/frostallion noct/i]),
      pickEntity([/^jormuntide$/i]),
      pickEntity([/^faleris aqua$/i, /^jormuntide$/i]),
      pickEntity([/jormuntide ignis/i]),
      pickEntity([/jormuntide ignis/i]),
      pickEntity([/^mozzarina$/i]),
      pickEntity([/^chikipi$/i]),
      pickEntity([/^beegarde$/i]),
      pickEntity([/^knocklem$/i]),
      pickEntity([/^wumpo$/i]),
    ],
  },
  {
    id: 'crafter_sanctuary',
    name: 'Sanity-Proof Crafters & Oil Base',
    summary:
      'Zero-SAN-drain power, oil extraction, cooling, and Assembly Line crafting crew.',
    recommendedPassivePresetId: 'sanity_tank',
    workFocus: ['Generating Electricity', 'Handiwork', 'Cooling', 'Oil'],
    entityIds: [
      pickEntity([/^orserk$/i]),
      pickEntity([/^orserk$/i]),
      pickEntity([/^azurmane$/i, /^grizzbolt$/i]),
      pickEntity([/^anubis$/i]),
      pickEntity([/^anubis$/i]),
      pickEntity([/^splatterina$/i, /^anubis$/i]),
      pickEntity([/^bastigor$/i, /^frostallion$/i]),
      pickEntity([/^frostallion$/i]),
      pickEntity([/^shroomer noct$/i]),
      pickEntity([/^shroomer noct$/i]),
      pickEntity([/^knocklem$/i]),
      pickEntity([/^bellanoir libero$/i, /^bellanoir$/i]),
    ],
  },
];
