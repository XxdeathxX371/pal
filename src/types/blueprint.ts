/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

export type BlueprintItemCategory = 'structure' | 'workstation' | 'storage';

export type BlueprintPreset = 'blueprint' | 'configured' | 'full';

export interface BlueprintCopyOptions {
  structuresLayout: boolean;
  productionConfig: boolean;
  productionProgress: boolean;
  structureCondition: boolean;
  containerContents: boolean;
  guildChestContents: boolean;
  workerPals: boolean;
  palboxPals: boolean;
  viewingCagePals: boolean;
  dimensionPals: boolean;
  guildLabResearch: boolean;
  signTextAndPower: boolean;
  accessConfig: boolean;
  baseIdentity: boolean;
}

export interface BlueprintBuildOptions extends Omit<BlueprintCopyOptions, 'baseIdentity'> {
  replaceExistingStructures: boolean;
  stripPasscodesOnPaste: boolean;
  skipUnknownStructures: boolean;
}

export interface BlueprintPalRecord {
  entityId: string;
  nickname?: string;
  level: number;
  xp?: number;
  rank?: number;
  gender?: 'Male' | 'Female' | 'Unknown';
  isAlpha?: boolean;
  isLucky?: boolean;
  friendship?: number;
  slotIndex?: number;
  ivs?: { hp: number; attack: number; defense: number };
  souls?: { hp: number; attack: number; defense: number; workSpeed: number };
  activeSkills?: string[];
  learnedSkills?: string[];
  passives?: string[];
  workOverrides?: Record<string, number>;
}

export type BlueprintInclusionSource = 'belong_to_base' | 'proximity_fallback';

export interface BlueprintStructure {
  localX: number;
  localY: number;
  localZ: number;
  yawRotation: number;
  pitchRotation?: number;
  rollRotation?: number;
  scale?: { x: number; y: number; z: number };
  structureId: string;
  objectType: string;
  category?: BlueprintItemCategory;
  radiusCm?: number;
  inclusionSource?: BlueprintInclusionSource;
  properties: Record<string, unknown>;
}

export interface BlueprintWorkstation {
  localX: number;
  localY: number;
  localZ: number;
  yawRotation: number;
  pitchRotation?: number;
  rollRotation?: number;
  scale?: { x: number; y: number; z: number };
  workstationId: string;
  assignedPalTemplateId?: string;
  inclusionSource?: BlueprintInclusionSource;
  properties?: Record<string, unknown>;
}

export interface BlueprintStorageItem {
  slotIndex: number;
  itemId: string;
  quantity: number;
  durability?: number;
}

export interface BlueprintStorageGroup {
  localX: number;
  localY: number;
  localZ: number;
  yawRotation: number;
  pitchRotation?: number;
  rollRotation?: number;
  scale?: { x: number; y: number; z: number };
  containerKey: string;
  label: string;
  slotCount: number;
  items?: BlueprintStorageItem[];
  inclusionSource?: BlueprintInclusionSource;
  properties?: Record<string, unknown>;
}

export interface BaseBlueprint {
  version: number;
  blueprintName: string;
  author: string;
  createdTimestamp: number;
  sourceBaseName?: string;
  originOffset: { x: number; y: number; z: number };
  structures: BlueprintStructure[];
  workstations: BlueprintWorkstation[];
  storageGroups?: BlueprintStorageGroup[];
  guildChestItems?: BlueprintStorageItem[];
  workerPals?: BlueprintPalRecord[];
  palboxPals?: BlueprintPalRecord[];
  viewingCagePals?: BlueprintPalRecord[];
  dimensionPals?: BlueprintPalRecord[];
  housedPals?: BlueprintPalRecord[];
  guildLabResearch?: Array<{ researchId: string; workAmount: number }>;
  exportPreset?: BlueprintPreset;
  copyOptions?: BlueprintCopyOptions;
  baseIdentityMeta?: {
    sourceBaseId?: string;
    sourceGuildName?: string;
    worldName?: string;
    baseLevel?: number;
  };
  ownershipStripped?: boolean;
  includesChestItems?: boolean;
  proximityIncludedCount?: number;
  baseRadiusCm?: number;
  isSyntheticFallback?: boolean;
  extractionWarning?: string;
}

export interface TransformedBlueprintItem {
  id: string;
  label: string;
  buildingId?: string;
  category: BlueprintItemCategory;
  localX: number;
  localY: number;
  localZ: number;
  worldX: number;
  worldY: number;
  worldZ: number;
  yawRotation: number;
  pitchRotation?: number;
  rollRotation?: number;
  scale?: { x: number; y: number; z: number };
  radiusCm: number;
  storageIndex?: number;
  inclusionSource?: BlueprintInclusionSource;
  regeneratedGuid?: string;
  collision?: {
    outOfBounds?: boolean;
    overlappingWith?: string[];
    heightWarning?: 'sunken' | 'elevated';
  };
}

export interface BlueprintCollisionSummary {
  totalItems: number;
  outOfBoundsCount: number;
  overlapCount: number;
  heightWarningCount: number;
  hasAnyWarning: boolean;
}
