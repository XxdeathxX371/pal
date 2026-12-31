export type PalElement =
  | 'Neutral'
  | 'Fire'
  | 'Water'
  | 'Grass'
  | 'Leaf'
  | 'Electric'
  | 'Electricity'
  | 'Ice'
  | 'Ground'
  | 'Earth'
  | 'Dark'
  | 'Dragon';

export type SavePlatform = 'steam' | 'xbox';

export type AppSection =
  | 'home'
  | 'players'
  | 'editor'
  | 'gps'
  | 'guild'
  | 'map'
  | 'breeding'
  | 'tools'
  | 'integrity'
  | 'settings';

export type PlayerEditorTab =
  | 'loadout'
  | 'technologies'
  | 'palbox'
  | 'dimension'
  | 'effigies'
  | 'missions';

export type Gender = 'Male' | 'Female' | 'Unknown';

export type WorkKey =
  | 'Kindling'
  | 'Watering'
  | 'Planting'
  | 'Generating Electricity'
  | 'Handiwork'
  | 'Gathering'
  | 'Lumbering'
  | 'Mining'
  | 'Oil'
  | 'Medicine'
  | 'Cooling'
  | 'Transporting'
  | 'Farming';

export interface CatalogEntity {
  id: string;
  paldeckId: string;
  deckNum: number;
  name: string;
  kind: 'pal' | 'npc' | 'merchant';
  elements: PalElement[];
  sprite: string;
  bio: string;
  isBoss: boolean;
  isPredator: boolean;
  isTowerBoss: boolean;
  isRaidBoss: boolean;
  isOilRig: boolean;
  isSummon: boolean;
  breedingPower: number;
  scaling: { hp: number; attack: number; defense: number };
  work: Record<WorkKey, number>;
}

export interface CatalogItem {
  id: string;
  name: string;
  typeA: string;
  typeB: string;
  rarity: number;
  maxStack: number;
  icon: string;
  description: string;
}

export interface CatalogTech {
  id: string;
  name: string;
  level: number;
  cost: number;
  isAncient: boolean;
  category: 'Items' | 'Structures';
  icon: string;
}

export interface CatalogSkill {
  id: string;
  name: string;
  element: PalElement;
  power: number;
  cooldown: number;
  description: string;
}

export interface CatalogPassive {
  id: string;
  name: string;
  rank: number;
  description: string;
}

export interface CatalogMission {
  id: string;
  name: string;
  type: string;
  description: string;
}

export interface PalInstance {
  uid: string;
  entityId: string;
  nickname: string;
  level: number; // 1..80
  xp: number;
  rank: number; // 0..4
  gender: Gender;
  isAlpha: boolean;
  isLucky: boolean;
  isPredator?: boolean;
  isAwakened?: boolean;
  isImported?: boolean;
  isOilRig?: boolean;
  isSummon?: boolean;
  hp: number;
  maxHp: number;
  hunger: number;
  san: number;
  friendship: number; // 0..100
  slotIndex: number; // 0..N inside container, or 0..4 inside Party, or 0..19 inside Base
  container: 'party' | 'palbox' | 'base' | 'global' | 'dimension';
  baseIndex?: number; // 1..3 when container === 'base'
  ownerPlayerId: string;
  ivs: { hp: number; attack: number; defense: number };
  souls: { hp: number; attack: number; defense: number; workSpeed: number };
  activeSkills: string[]; // CatalogSkill.id[], max 3
  learnedSkills: string[]; // CatalogSkill.id[]
  passives: string[]; // CatalogPassive.id[], max 4
  workOverrides: Partial<Record<WorkKey, number>>; // 0..10
  upsCollectionIds: string[];
  archived?: boolean;
  favorite?: boolean;
  lockFlag?: 'unlocked' | 'locked' | 'favorite';
}

export interface InventorySlot {
  slotIndex: number;
  itemId: string;
  quantity: number;
}

export interface PlayerProfile {
  id: string;
  name: string;
  playerUid: string;
  guildId: string;
  unrealX?: number | null;
  unrealY?: number | null;
  unrealZ?: number | null;
  mapX?: number | null;
  mapY?: number | null;
  level: number; // 1..80
  xp: number;
  xpNext: number;
  hp: number;
  maxHp: number;
  stamina: number;
  maxStamina: number;
  hunger: number;
  maxHunger: number;
  stats: {
    hp: number;
    attack: number;
    stamina: number;
    carryWeight: number;
    workSpeed: number;
    defense: number;
    elixirsHp: number;
    elixirsAtk: number;
    elixirsStam: number;
    elixirsWeight: number;
    elixirsWork: number;
  };
  techPoints: number;
  ancientTechPoints: number;
  lastActive: string;
  inventory: InventorySlot[];
  keyItems: InventorySlot[];
  equipment: {
    weapons: (string | null)[]; // 4 slots
    accessories: (string | null)[]; // 4 slots
    food: (InventorySlot | null)[]; // 5 slots
    head: string | null;
    body: string | null;
    shield: string | null;
    glider: string | null;
    sphereModule: string | null;
  };
  unlockedTechIds: string[];
  effigies: Record<string, number>; // effigy id -> real rank when per_type
  relicPossessNum?: number | null;
  effigyMode?: 'per_type' | 'legacy_count_only' | 'unavailable';
  bountyTokenIds?: string[];
  defeatedBossFlags?: string[];
  toggleableBountyIds?: string[];
  unlockedFastTravelIds?: string[];
  defeatedTowerIds?: string[];
  collectedRelicIds?: string[];
  playerDataSource?: 'players_sav' | 'level_sav_only';
  playerSavFile?: string | null;
  rawPlayerFields?: {
    techKey?: string | null;
    techCount?: number;
    techPointKey?: string | null;
    ancientTechPointKey?: string | null;
    relicLocation?: string | null;
    relicKeys?: string[];
    recordDataKeys?: string[];
    saveDataKeys?: string[];
    perTypeSource?: string | null;
    defeatedBossCount?: number;
    bountyTokenCount?: number;
  };
  completedMissionIds: string[];
  orderedMissionIds?: string[];
}

export interface GuildLabResearchEntry {
  researchId: string;
  workAmount: number;
}

export interface GuildStorageContainer {
  id: string;
  key: string;
  label: string;
  slotCount: number;
  slots: InventorySlot[];
}

export interface GuildInfo {
  id: string;
  name: string;
  adminPlayerUid?: string | null;
  leaderName: string;
  memberCount: number;
  baseCampLevel?: number | null;
  guildChestContainerId?: string | null;
  guildChestSlotCount?: number;
  guildChest?: InventorySlot[];
  labResearch?: GuildLabResearchEntry[];
  members?: { playerUid: string; name: string; lastOnline?: number }[];
  bases: {
    id: string;
    baseId?: string;
    name: string;
    region: string;
    coordX: number;
    coordY: number;
    unrealX?: number;
    unrealY?: number;
    unrealZ?: number;
    mapX?: number;
    mapY?: number;
    workerSlots: number;
    level: number;
    storageContainers?: GuildStorageContainer[];
  }[];
}

export interface UpsCollection {
  id: string;
  name: string;
  isFavorite?: boolean;
  description?: string;
}

export interface PassivePreset {
  id: string;
  name: string;
  summary: string;
  /** Ordered from highest priority (index 0) to lowest/least necessary (last index). */
  passives: string[];
  isCustom?: boolean;
}

export interface ActiveSkillPreset {
  id: string;
  name: string;
  summary: string;
  strategy?: 'element_match' | 'boss_burst' | 'fast_cooldown' | 'aoe_clearer' | 'dragon_dark';
  skills?: string[];
  isCustom?: boolean;
}

export interface PlayerStatPreset {
  id: string;
  name: string;
  level: number;
  stats: {
    hp: number;
    attack: number;
    stamina: number;
    carryWeight: number;
    workSpeed: number;
    defense: number;
  };
  isCustom?: boolean;
}

export type BulkGrantCategory =
  | 'all_pals'
  | 'all_npcs'
  | 'all_both'
  | 'bosses'
  | 'predators'
  | 'summons'
  | 'oil_rig'
  | 'raid';

export interface BulkGrantOptions {
  awakened: boolean;
  forceAlpha: boolean;
  lucky: boolean;
  includeLuckyPassive: boolean;
  maxLevel: boolean;
  maxBond: boolean;
  maxWork: boolean;
  passivePresetId: string | null;
  activeSkillPresetId: string | null;
}

export interface MultiSelectAddEntry {
  entityId: string;
  quantity: number;
}

export interface MultiSelectAddOptions extends BulkGrantOptions {
  targetContainer: 'palbox' | 'base' | 'party' | 'global' | 'dimension';
  targetBaseIndex?: number;
  gender: 'auto' | 'Male' | 'Female';
}

export interface BulkEditOptions {
  applyPassives: boolean;
  passivePresetId: string | null;
  applyActiveSkills: boolean;
  activeSkillPresetId: string | null;
  setAwakened: 'keep' | 'on' | 'off';
  setAlpha: 'keep' | 'on' | 'off';
  setLucky: 'keep' | 'on' | 'off';
  includeLuckyPassive: boolean;
  maxLevel: boolean;
  maxBond: boolean;
  maxWork: boolean;
  maxIvsOnly?: boolean;
  maxRankOnly?: boolean;
}

export interface BaseSquadPreset {
  id: string;
  name: string;
  summary: string;
  recommendedPassivePresetId: string;
  entityIds: string[];
  workFocus: WorkKey[];
}

export interface BaseScopedApplyOptions {
  baseIndex: number;
  passivePresetId: string | null;
  setLucky: 'keep' | 'on' | 'off';
  setAlpha: 'keep' | 'on' | 'off';
  setAwakened: 'keep' | 'on' | 'off';
  maxLevel: boolean;
  maxWork: boolean;
}

export interface WorldBackupBundle {
  version: 1;
  exportedAt: string;
  world: WorldSaveState;
  playerPresets?: PlayerStatPreset[];
  passivePresets?: PassivePreset[];
  activePresets?: ActiveSkillPreset[];
}

export type SaveErrorCode =
  | 'OODLE_UNSUPPORTED'
  | 'MISSING_LEVEL_SAV'
  | 'CORRUPT_HEADER'
  | 'PARSE_ERROR'
  | 'NETWORK_ERROR';

export interface SaveDiagnosticDetails {
  fileName?: string;
  magic?: string;
  saveType?: string;
  compressedBytes?: number;
  uncompressedBytes?: number;
  fileBytes?: number;
  isChunked?: boolean;
  requiresOodle?: boolean;
}

export interface SaveDiagnostic {
  code: SaveErrorCode;
  message: string;
  details?: SaveDiagnosticDetails;
}

export interface SaveHealthStatus {
  ok: boolean;
  pythonVersion?: string;
  saveToolsAvailable: boolean;
  oodleAvailable?: boolean;
  oodleProvider?: string | null;
  supportedFormats?: string[];
  installHint?: string | null;
  error?: string;
}

export interface SaveFileDiagnostic {
  name: string;
  relativePath: string;
  bytes: number;
  magic: string;
  saveType: string;
  compression: string;
  uncompressedBytes?: number | null;
  compressedBytes?: number | null;
  isChunked?: boolean;
  status: 'ok' | 'warning' | 'error';
  error?: string;
}

export interface SaveContainerBinding {
  playerUid: string;
  playerName: string;
  source: 'players_sav' | 'inferred_from_level_sav';
  common: string;
  essential: string;
  weapon: string;
  armor: string;
  food: string;
  party: string;
  palbox: string;
  dimension: string;
  slotCounts?: {
    common: number;
    essential: number;
    weapon: number;
    armor: number;
    food: number;
    party: number;
    palbox: number;
    dimension: number;
  };
}

export interface SaveDiagnostics {
  files: SaveFileDiagnostic[];
  counts: {
    playersFromSav: number;
    playersFromLevel: number;
    itemContainersTotal: number;
    nonEmptyItemContainers: number;
    matchedInventoryContainers: number;
    characterSaveParameterMap: number;
    palboxPals: number;
    partyPals: number;
    basePals: number;
    dimensionPals: number;
    globalPals: number;
    orphanPals?: number;
    duplicateUidCount?: number;
    baseCamps: number;
    groups: number;
    rawFallbacks: number;
  };
  containerBindings: SaveContainerBinding[];
  warnings: string[];
  rawFallbacks: string[];
}

export interface WorldSaveState {
  platform: SavePlatform;
  savePath: string;
  saveDirPath?: string;
  backupPath?: string;
  globalStoragePath?: string | null;
  hasGlobalStorage?: boolean;
  hasDps?: boolean;
  dpsFiles?: string[];
  saveOrigin?: 'folder' | 'upload' | 'backup';
  sessionId?: string | null;
  gpsSessionId?: string | null;
  worldName: string;
  worldDay: number;
  predatesEffigyTypes: boolean;
  players: PlayerProfile[];
  pals: PalInstance[];
  guilds: GuildInfo[];
  upsCollections: UpsCollection[];
  palboxCapacity: number;
  experimentalMode?: boolean;
  diagnostics?: SaveDiagnostics;
}

export type SupportedLocale = 'en' | 'es' | 'de' | 'fr' | 'ja';
