/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import zlib from 'node:zlib';

import {
  applyBlueprintExtrasToWorld,
  BLUEPRINT_PRESET_OPTIONS,
  buildBlueprintFromGuildBase,
  DEFAULT_BLUEPRINT_BUILD_OPTIONS,
  enrichBlueprintFromWorld,
  filterBlueprintForBuild,
  filterBlueprintForCopy,
  localToWorldOffset,
  parseAndSanitizeBlueprint,
  parseBlueprintBundleOrSingle,
  regenerateBlueprintGuids,
  transformAndCheckBlueprint,
  worldToLocalOffset,
} from '../src/utils/blueprintEngine';
import {
  classifyBuildingSubCategory,
  getBuildingMaterialColor,
  unrealToThreeRotationRad,
  type BuildingCatalogEntry,
} from '../src/utils/buildingCatalog';
import type { BaseBlueprint } from '../src/types/blueprint';
import {
  buildCondenseReadinessMap,
  calculateCondensation,
  type BreedingDataset,
  runBfsBreedingSearch,
} from '../src/utils/breedingEngine';
import {
  createEmptyQueue,
  formatQueueDiffSummary,
  redoQueueChange,
  stageChange,
  undoQueueChange,
} from '../src/utils/pendingQueue';
import { computeWorldDiff, generateFreshGuid } from '../src/utils/saveDiff';
import type { PalInstance, WorldSaveState } from '../src/types/palstudio';

function makePal(overrides: Partial<PalInstance> = {}): PalInstance {
  return {
    uid: generateFreshGuid(),
    entityId: 'Anubis',
    nickname: '',
    level: 50,
    xp: 0,
    rank: 0,
    gender: 'Male',
    isAlpha: false,
    isLucky: false,
    hp: 3000,
    maxHp: 3000,
    hunger: 100,
    san: 100,
    friendship: 50,
    slotIndex: 0,
    container: 'palbox',
    ownerPlayerId: 'player-1',
    ivs: { hp: 80, attack: 80, defense: 80 },
    souls: { hp: 0, attack: 0, defense: 0, workSpeed: 0 },
    activeSkills: [],
    learnedSkills: [],
    passives: [],
    workOverrides: {},
    upsCollectionIds: [],
    ...overrides,
  };
}

function encodePlz(payload: Buffer, saveType = 0x32): Buffer {
  const compressed = zlib.deflateSync(payload);
  const header = Buffer.alloc(12);
  header.writeUInt32LE(payload.length, 0);
  header.writeUInt32LE(compressed.length, 4);
  header.write('PlZ', 8, 'ascii');
  header.writeUInt8(saveType, 11);
  return Buffer.concat([header, compressed]);
}

function decodePlz(buf: Buffer): { payload: Buffer; saveType: number; decompressedLen: number; compressedLen: number } {
  assert.ok(buf.length >= 12, 'PlZ buffer must be at least 12 bytes');
  const decompressedLen = buf.readUInt32LE(0);
  const compressedLen = buf.readUInt32LE(4);
  const magic = buf.subarray(8, 11).toString('ascii');
  const saveType = buf.readUInt8(11);
  assert.equal(magic, 'PlZ');
  assert.ok(saveType === 0x31 || saveType === 0x32);
  const body = buf.subarray(12);
  assert.equal(body.length, compressedLen, 'Compressed length header must match payload size');
  const payload = zlib.inflateSync(body);
  assert.equal(payload.length, decompressedLen, 'Decompressed length header must match inflated size');
  return { payload, saveType, decompressedLen, compressedLen };
}

describe('Round-trip PlZ save container safety', () => {
  it('round-trips GVAS payload with exact 12-byte PlZ header lengths', () => {
    const raw = Buffer.concat([Buffer.from('GVAS'), Buffer.alloc(64, 0x2a), Buffer.from('RAW_UNKNOWN_BYTES')]);
    const encoded = encodePlz(raw, 0x32);
    const decoded = decodePlz(encoded);
    assert.equal(decoded.saveType, 0x32);
    assert.equal(Buffer.compare(decoded.payload, raw), 0);
    assert.equal(decoded.decompressedLen, raw.length);
  });

  it('rejects corrupted PlZ header length mismatch', () => {
    const raw = Buffer.from('GVAS_TEST_PAYLOAD');
    const encoded = encodePlz(raw, 0x31);
    encoded.writeUInt32LE(encoded.readUInt32LE(4) + 5, 4);
    assert.throws(() => decodePlz(encoded));
  });
});

describe('PendingChange queue & undo/redo', () => {
  it('stages scoped patches, undoes, redoes, and formats diff summary', () => {
    let q = createEmptyQueue();
    q = stageChange(q, {
      category: 'pal',
      targetId: 'pal-1',
      field: 'ivs.attack',
      oldValue: 50,
      newValue: 100,
      description: 'Normalize attack IV',
    });
    assert.equal(q.staged.length, 1);
    assert.match(formatQueueDiffSummary(q.staged), /Normalize attack IV/);

    const u = undoQueueChange(q);
    assert.equal(u.nextState.staged.length, 0);
    assert.equal(u.nextState.undone.length, 1);

    const r = redoQueueChange(u.nextState);
    assert.equal(r.nextState.staged.length, 1);
    assert.equal(r.redoneChange?.newValue, 100);
  });
});

describe('GUID deduplication & world diff', () => {
  it('generates unique collision-free GUIDs across large batches', () => {
    const seen = new Set<string>();
    for (let i = 0; i < 500; i++) {
      const id = generateFreshGuid();
      assert.equal(seen.has(id), false, `Duplicate GUID generated: ${id}`);
      seen.add(id);
    }
  });

  it('reports zero diff on unchanged world save state', () => {
    const world: WorldSaveState = {
      platform: 'steam',
      savePath: 'Level.sav',
      worldName: 'Test World',
      worldDay: 12,
      predatesEffigyTypes: false,
      players: [],
      pals: [makePal({ uid: 'fixed-uid-1', nickname: 'Alpha Anubis' })],
      guilds: [],
      upsCollections: [],
      palboxCapacity: 960,
    };
    const diff = computeWorldDiff(world, structuredClone(world));
    assert.equal(diff.count, 0);
  });
});

describe('Breeding BFS & condensation engine', () => {
  const miniDataset: BreedingDataset = {
    pal_info: {
      Relaxaurus: { name: 'Relaxaurus', combi_rank: 280, rarity: 4, combi_duplicate_priority: 1 },
      Celaray: { name: 'Celaray', combi_rank: 870, rarity: 2, combi_duplicate_priority: 1 },
      Anubis: { name: 'Anubis', combi_rank: 570, rarity: 6, combi_duplicate_priority: 10 },
      Sparkit: { name: 'Sparkit', combi_rank: 1410, rarity: 1, combi_duplicate_priority: 1 },
    },
    unique_combos: [
      {
        parent_a: 'Relaxaurus',
        parent_b: 'Sparkit',
        child: 'Anubis',
        parent_a_gender: null,
        parent_b_gender: null,
      },
    ],
    child_to_parents_unique: {
      Anubis: [{ parent_a: 'Relaxaurus', parent_b: 'Sparkit' }],
    },
    child_to_parents_formula: {
      Anubis: [{ parent_a: 'Relaxaurus', parent_b: 'Celaray' }],
    },
  };

  it('excludes locked and favorited Pals from condensation fodder', () => {
    const target = makePal({ uid: 'target', rank: 0 });
    const fodder = [
      makePal({ uid: 'f1', rank: 0, lockFlag: 'unlocked' }),
      makePal({ uid: 'f2', rank: 0, lockFlag: 'unlocked' }),
      makePal({ uid: 'f3', rank: 0, lockFlag: 'locked' }),
      makePal({ uid: 'f4', rank: 0, favorite: true }),
    ];
    const all = [target, ...fodder];
    const res = calculateCondensation(target, all, 1);
    assert.equal(res.availableUnits, 2);
    assert.equal(res.excludedProtected.length, 2);
    assert.equal(res.readyForNextRank, false);
    assert.equal(res.shortfallForNext, 2);

    const map = buildCondenseReadinessMap(all);
    assert.equal(map.get('target')?.excludedCount, 2);
  });

  it('finds and scores direct breeding pairs by passives, IVs, and opposite gender', () => {
    const rMale = makePal({
      entityId: 'Relaxaurus',
      gender: 'Male',
      ivs: { hp: 100, attack: 100, defense: 100 },
      passives: ['Legend', 'Artisan'],
    });
    const sFemale = makePal({
      entityId: 'Sparkit',
      gender: 'Female',
      ivs: { hp: 90, attack: 90, defense: 90 },
      passives: ['Serious'],
    });
    const owned = new Map<string, PalInstance[]>([
      ['Relaxaurus', [rMale]],
      ['Sparkit', [sFemale]],
    ]);
    const routes = runBfsBreedingSearch(miniDataset, owned, 'Anubis', ['Legend', 'Artisan'], 2, 5);
    assert.ok(routes.length > 0);
    assert.equal(routes[0].steps[0].child, 'Anubis');
    assert.equal(routes[0].steps[0].genderValid, true);
    assert.equal(routes[0].steps[0].isUnique, true);
    assert.deepEqual(routes[0].steps[0].matchedPassives.sort(), ['Artisan', 'Legend']);
  });
});

describe('Blueprint coordinate transforms, sanitization & spatial-bucket collisions', () => {
  it('round-trips local/world coordinate offsets with yaw rotation', () => {
    const originPalbox = { x: 10000, y: -5000, z: 300 };
    const structWorld = { x: 11200, y: -4600, z: 420 };
    const local = worldToLocalOffset(structWorld, originPalbox);
    assert.deepEqual(local, { localX: 1200, localY: 400, localZ: 120 });

    const rotatedWorld = localToWorldOffset(
      { x: local.localX, y: local.localY, z: local.localZ },
      { x: 0, y: 0, z: 0 },
      90,
    );
    assert.equal(Math.round(rotatedWorld.worldX), -400);
    assert.equal(Math.round(rotatedWorld.worldY), 1200);
    assert.equal(Math.round(rotatedWorld.worldZ), 120);
  });

  it('strips ownership fields, rewires fresh GUIDs, and detects collisions via spatial buckets', () => {
    const raw = {
      version: 1,
      blueprintName: 'Mining Base',
      author: 'Tester',
      createdTimestamp: Date.now(),
      originOffset: { x: 0, y: 0, z: 0 },
      structures: [
        {
          localX: 100,
          localY: 100,
          localZ: 0,
          yawRotation: 0,
          structureId: 'StoneWall',
          objectType: 'StoneWall',
          properties: { owner_player_uid: 'secret-owner', guild_id: 'old-guild', keepProp: 42 },
        },
        {
          localX: 120,
          localY: 110,
          localZ: 0,
          yawRotation: 0,
          structureId: 'StoneWall',
          objectType: 'StoneWall',
          properties: {},
        },
        {
          localX: 5000,
          localY: 0,
          localZ: -900,
          yawRotation: 0,
          structureId: 'FarChest',
          objectType: 'Chest',
          category: 'storage',
          properties: {},
        },
      ],
      workstations: [],
      storageGroups: [],
    };

    const sanitized = parseAndSanitizeBlueprint(raw);
    assert.equal(sanitized.ok, true);
    if (!sanitized.ok) return;

    assert.equal(sanitized.blueprint.ownershipStripped, true);
    assert.equal('owner_player_uid' in sanitized.blueprint.structures[0].properties, false);
    assert.equal(sanitized.blueprint.structures[0].properties.keepProp, 42);

    const preview = transformAndCheckBlueprint(sanitized.blueprint, {
      yawDeg: 0,
      nudgeX: 0,
      nudgeY: 0,
      nudgeZ: 0,
    });
    assert.equal(preview.summary.totalItems, 3);
    assert.equal(preview.summary.outOfBoundsCount, 1);
    assert.equal(preview.summary.overlapCount, 2);
    assert.equal(preview.summary.heightWarningCount, 1);
    assert.equal(preview.summary.hasAnyWarning, true);

    const rewired = regenerateBlueprintGuids(sanitized.blueprint, 'target-base-uuid');
    assert.equal(rewired.targetBaseId, 'target-base-uuid');
    assert.notEqual(rewired.structures[0].newGuid, rewired.structures[1].newGuid);
  });

  it('builds synthetic blueprint from guild base storage metadata', () => {
    const bp = buildBlueprintFromGuildBase('Home', { x: 100, y: 200, z: 300 }, [
      { key: 'c1', label: 'Wood Chest', slotCount: 10 },
    ]);
    assert.equal(bp.structures.length, 1);
    assert.equal(bp.storageGroups?.length, 1);
    assert.equal(bp.ownershipStripped, true);
  });

  it('filters blueprint copy presets and build safeguards (skip unknown, strip passcodes, chest/DPS/guild restoration)', () => {
    const fullBlueprint: BaseBlueprint = {
      version: 2,
      blueprintName: 'Full Fortress',
      author: 'Builder',
      createdTimestamp: Date.now(),
      sourceBaseName: 'Alpha Fort',
      originOffset: { x: 0, y: 0, z: 0 },
      structures: [
        {
          localX: 0,
          localY: 0,
          localZ: 0,
          yawRotation: 0,
          structureId: 'Stone_wall',
          objectType: 'Stone_wall',
          category: 'structure',
          properties: {
            current_hp: 450,
            sign_text: 'Main Gate',
            is_locked: true,
            lock_password: '1234',
            target_recipe_id: 'Ingot',
            current_work_amount: 42,
          },
        },
        {
          localX: 250,
          localY: 0,
          localZ: 0,
          yawRotation: 0,
          structureId: 'ModdedTurboReactor9000',
          objectType: 'ModdedTurboReactor9000',
          category: 'structure',
          properties: {},
        },
      ],
      workstations: [
        {
          localX: 120,
          localY: 80,
          localZ: 0,
          yawRotation: 0,
          workstationId: 'AncientWorkBench',
          assignedPalTemplateId: 'Anubis',
        },
      ],
      storageGroups: [
        {
          localX: -120,
          localY: 80,
          localZ: 0,
          yawRotation: 0,
          containerKey: 'Box_Wood',
          label: 'Wood Chest',
          slotCount: 10,
          items: [{ slotIndex: 0, itemId: 'PalSphere_Master', quantity: 25 }],
        },
      ],
      guildChestItems: [{ slotIndex: 0, itemId: 'Ingot', quantity: 100 }],
      workerPals: [{ entityId: 'Anubis', level: 55, passives: ['Artisan'] }],
      palboxPals: [{ entityId: 'Jetragon', level: 60 }],
      viewingCagePals: [{ entityId: 'Lamball', level: 12 }],
      dimensionPals: [{ entityId: 'Bellanoir', level: 58 }],
      guildLabResearch: [{ researchId: 'WorkSpeed_Lv1', workAmount: 100 }],
    };

    // Structure Only strips recipes, HP, chests, pals, research, identity
    const structureOnly = filterBlueprintForCopy(fullBlueprint, BLUEPRINT_PRESET_OPTIONS.blueprint, 'blueprint');
    assert.equal(structureOnly.structures.length, 2);
    assert.equal(structureOnly.storageGroups?.[0].items, undefined);
    assert.equal(structureOnly.guildChestItems, undefined);
    assert.equal(structureOnly.workerPals, undefined);
    assert.equal(structureOnly.dimensionPals, undefined);
    assert.equal(structureOnly.guildLabResearch, undefined);
    assert.equal(structureOnly.sourceBaseName, undefined);
    assert.equal('current_hp' in structureOnly.structures[0].properties, false);
    assert.equal('lock_password' in structureOnly.structures[0].properties, false);

    // Full Migration keeps everything
    const fullCopy = filterBlueprintForCopy(fullBlueprint, BLUEPRINT_PRESET_OPTIONS.full, 'full');
    assert.equal(fullCopy.storageGroups?.[0].items?.[0].quantity, 25);
    assert.equal(fullCopy.guildChestItems?.length, 1);
    assert.equal(fullCopy.dimensionPals?.length, 1);
    assert.equal(fullCopy.structures[0].properties.lock_password, '1234');

    // Build safeguards skip modded structure and strip passcodes
    const built = filterBlueprintForBuild(fullCopy, {
      ...DEFAULT_BLUEPRINT_BUILD_OPTIONS,
      skipUnknownStructures: true,
      stripPasscodesOnPaste: true,
      dimensionPals: false,
    });
    assert.equal(built.skippedUnknownCount, 1);
    assert.equal(built.blueprint.structures.length, 1);
    assert.equal(built.blueprint.structures[0].structureId, 'Stone_wall');
    assert.equal('lock_password' in built.blueprint.structures[0].properties, false);
    assert.equal(built.blueprint.dimensionPals, undefined);

    // Apply extras + enrich round-trip
    const world: WorldSaveState = {
      platform: 'steam',
      savePath: 'Level.sav',
      worldName: 'Test',
      worldDay: 1,
      predatesEffigyTypes: false,
      players: [],
      pals: [makePal({ uid: 'existing-pal', container: 'dimension', ownerPlayerId: 'player-1', slotIndex: 0 })],
      guilds: [
        {
          id: 'g1',
          name: 'Builders',
          leaderName: 'P1',
          memberCount: 1,
          guildChest: [],
          labResearch: [],
          bases: [
            {
              id: 'b1',
              baseId: 'b1',
              name: 'Fort',
              region: '(0, 0)',
              coordX: 0,
              coordY: 0,
              workerSlots: 15,
              level: 10,
              storageContainers: [],
            },
          ],
        },
      ],
      upsCollections: [],
      palboxCapacity: 960,
    };

    const applied = applyBlueprintExtrasToWorld(world, fullCopy, DEFAULT_BLUEPRINT_BUILD_OPTIONS, {
      guildId: 'g1',
      baseIndex: 1,
      ownerPlayerId: 'player-1',
    });
    assert.equal(applied.addedWorkers, 1);
    assert.equal(applied.addedPalbox, 1);
    assert.equal(applied.addedDimension, 1);
    assert.equal(applied.addedViewingCage, 1);
    assert.equal(applied.addedGuildChest, 1);
    assert.equal(applied.mergedLab, 1);
    assert.equal(applied.nextWorld.guilds[0].guildChest?.[0].itemId, 'Ingot');

    const enriched = enrichBlueprintFromWorld(structureOnly, applied.nextWorld, {
      baseId: 'b1',
      baseIndex: 1,
      guildId: 'g1',
      name: 'Fort',
    });
    assert.equal(enriched.workerPals?.length, 1);
    assert.equal(enriched.dimensionPals?.length, 2);
    assert.equal(enriched.guildChestItems?.length, 1);
  });
});

describe('External modification / Steam Cloud conflict detection', () => {
  it('detects SHA-256 hash drift, deletion, and added files', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'palforge-conflict-test-'));
    try {
      const levelPath = path.join(tmp, 'Level.sav');
      const metaPath = path.join(tmp, 'LevelMeta.sav');
      fs.writeFileSync(levelPath, Buffer.from('original-level'));
      fs.writeFileSync(metaPath, Buffer.from('original-meta'));

      const hash = (p: string) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
      const expected = {
        'Level.sav': hash(levelPath),
        'LevelMeta.sav': hash(metaPath),
      };

      // Simulate external Steam Cloud overwrite + deletion + added file
      fs.writeFileSync(levelPath, Buffer.from('cloud-modified-level'));
      fs.rmSync(metaPath);
      const extraPath = path.join(tmp, 'LocalData.sav');
      fs.writeFileSync(extraPath, Buffer.from('new-localdata'));

      const currentFiles = fs.readdirSync(tmp);
      const modified = currentFiles.filter((f) => expected[f as keyof typeof expected] && hash(path.join(tmp, f)) !== expected[f as keyof typeof expected]);
      const deleted = Object.keys(expected).filter((f) => !currentFiles.includes(f));
      const added = currentFiles.filter((f) => !(f in expected));

      assert.deepEqual(modified, ['Level.sav']);
      assert.deepEqual(deleted, ['LevelMeta.sav']);
      assert.deepEqual(added, ['LocalData.sav']);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});

describe('3D Base Preview accuracy: transforms, chest index binding, bundles & catalog', () => {
  it('preserves pitch/roll/scale, proximity fallback, and binds duplicate-label chests strictly by index', () => {
    const raw = {
      version: 2,
      blueprintName: 'Accuracy Test Base',
      author: 'QA',
      createdTimestamp: Date.now(),
      proximityIncludedCount: 2,
      baseRadiusCm: 4200,
      originOffset: { x: 0, y: 0, z: 0 },
      structures: [
        {
          localX: 0,
          localY: 0,
          localZ: 300,
          yawRotation: 90,
          pitchRotation: 15,
          rollRotation: -10,
          scale: { x: 1.5, y: 1.0, z: 2.0 },
          structureId: 'Wooden_roof',
          objectType: 'Wooden_roof',
          inclusionSource: 'proximity_fallback',
          properties: {},
        },
      ],
      workstations: [],
      storageGroups: [
        {
          localX: 100,
          localY: 0,
          localZ: 0,
          yawRotation: 0,
          containerKey: 'Box_Wood',
          label: 'Wood Chest',
          slotCount: 10,
          items: [
            { slotIndex: 0, itemId: 'Wood', quantity: 999 },
            { slotIndex: 1, itemId: 'Stone', quantity: 500 },
          ],
        },
        {
          localX: -100,
          localY: 0,
          localZ: 0,
          yawRotation: 180,
          containerKey: 'Box_Wood',
          label: 'Wood Chest',
          slotCount: 10,
          items: [],
        },
      ],
    };

    const parsed = parseAndSanitizeBlueprint(raw);
    assert.equal(parsed.ok, true);
    if (!parsed.ok) return;

    assert.equal(parsed.blueprint.proximityIncludedCount, 2);
    assert.equal(parsed.blueprint.baseRadiusCm, 4200);
    assert.equal(parsed.blueprint.structures[0].pitchRotation, 15);
    assert.equal(parsed.blueprint.structures[0].rollRotation, -10);
    assert.deepEqual(parsed.blueprint.structures[0].scale, { x: 1.5, y: 1.0, z: 2.0 });
    assert.equal(parsed.blueprint.structures[0].inclusionSource, 'proximity_fallback');

    const transformed = transformAndCheckBlueprint(parsed.blueprint, {
      yawDeg: 0,
      nudgeX: 0,
      nudgeY: 0,
      nudgeZ: 0,
    });
    const chestItems = transformed.items.filter((i) => i.category === 'storage');
    assert.equal(chestItems.length, 2);
    assert.equal(chestItems[0].storageIndex, 0);
    assert.equal(chestItems[1].storageIndex, 1);
    assert.equal(parsed.blueprint.storageGroups?.[chestItems[0].storageIndex!].items?.length, 2);
    assert.equal(parsed.blueprint.storageGroups?.[chestItems[1].storageIndex!].items, undefined);
  });

  it('parses both single blueprints and palforge-blueprint-library bundles cleanly', () => {
    const single = {
      version: 2,
      blueprintName: 'Outpost',
      originOffset: { x: 0, y: 0, z: 0 },
      structures: [{ localX: 0, localY: 0, localZ: 0, yawRotation: 0, structureId: 'PalBox', objectType: 'PalBox', properties: {} }],
      workstations: [],
      storageGroups: [],
    };
    const singleRes = parseBlueprintBundleOrSingle(single);
    assert.equal(singleRes.ok, true);
    assert.equal(singleRes.kind, 'single');

    const bundleRes = parseBlueprintBundleOrSingle({
      format: 'palforge-blueprint-library',
      version: 1,
      items: [
        { name: 'Alpha', blueprint: single },
        { name: 'Beta', blueprint: { ...single, blueprintName: 'Beta' } },
      ],
    });
    assert.equal(bundleRes.ok, true);
    assert.equal(bundleRes.kind, 'library');
    if (bundleRes.kind === 'library') {
      assert.equal(bundleRes.entries.length, 2);
      assert.equal(bundleRes.entries[0].name, 'Alpha');
      assert.equal(bundleRes.entries[1].name, 'Beta');
    }

    const badRes = parseBlueprintBundleOrSingle({ format: 'palforge-blueprint-library', items: [] });
    assert.equal(badRes.ok, false);
  });

  it('classifies structures and derives material colors from buildings.json catalog + converts Unreal rotations', () => {
    const catalog = new Map<string, BuildingCatalogEntry>([
      [
        'stone_stair',
        { type_a: 'Infrastructure', type_b: 'Infra_Defense', material_type: 'EPalMapObjectMaterialType::Stone' },
      ],
      [
        'itemchest_02',
        { type_a: 'Infrastructure', type_b: 'Infra_Storage', material_type: 'EPalMapObjectMaterialType::Iron' },
      ],
      [
        'glass_wall',
        {
          type_a: 'Infrastructure',
          type_b: 'Infra_Architecture',
          material_type: 'EPalMapObjectMaterialType::Stone',
          material_sub_type: 'EPalMapObjectMaterialSubType::Glass',
        },
      ],
    ]);

    assert.equal(classifyBuildingSubCategory('Stone_stair', 'structure', 'Stone stair', catalog), 'stair');
    assert.equal(classifyBuildingSubCategory('ItemChest_02', 'structure', 'Iron Chest', catalog), 'storage');
    assert.equal(getBuildingMaterialColor('Glass_wall', 'wall', 'Glass Wall', catalog), '#7ac5ea');
    assert.equal(getBuildingMaterialColor('Stone_stair', 'stair', 'Stone Stair', catalog), '#9ba5b3');

    const rot = unrealToThreeRotationRad(0, 0, 90);
    assert.equal(rot.rx, 0);
    assert.equal(rot.rz, 0);
    assert.ok(Math.abs(rot.ry + Math.PI / 2) < 1e-9);
  });

  it('round-trips Palworld MapObject Model/ModuleMap raw bytes with trailing bytes and filters wild objects', () => {
    const pyScript = `
import sys, json
sys.path.insert(0, "python")
import palworld_bridge as pb
from palworld_save_tools.archive import FArchiveWriter, UUID

# Synthetic Model.RawData with 16 trailing versioned bytes wrapped as tuple (matches palworld_save_tools)
w = FArchiveWriter()
inst = UUID.from_str("11111111-1111-1111-1111-111111111111")
conc = UUID.from_str("22222222-2222-2222-2222-222222222222")
base = UUID.from_str("33333333-3333-3333-3333-333333333333")
grp  = UUID.from_str("44444444-4444-4444-4444-444444444444")
zero = UUID.from_str("00000000-0000-0000-0000-000000000000")
w.guid(inst); w.guid(conc); w.guid(base); w.guid(grp)
w.i32(100); w.i32(200)
w.ftransform({
    "rotation": {"x": 0.0, "y": 0.0, "z": 0.0, "w": 1.0},
    "translation": {"x": 1234.5, "y": -678.25, "z": 90.0},
    "scale3d": {"x": 1.0, "y": 1.0, "z": 1.0},
})
w.guid(zero); w.guid(zero); w.guid(zero); w.guid(zero)
w.byte(0); w.guid(zero); w.u32(0); w.i64(42)
tail = bytes.fromhex("50b2f89efb0000000000000000000000")
raw_model = w.bytes() + tail

dec = pb._decode_map_model_raw({"values": tuple(raw_model)})
assert dec is not None
assert pb._uuid_str(dec["base_camp_id_belong_to"]) == "33333333-3333-3333-3333-333333333333"
assert dec["__has_valid_translation"] is True
assert round(dec["initital_transform_cache"]["translation"]["x"], 2) == 1234.5
assert pb._encode_map_model_raw(dec) == raw_model

# Synthetic ItemContainer module with trailing bytes
mw = FArchiveWriter()
cid = UUID.from_str("aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa")
mw.guid(cid)
mw.tarray(lambda ww, v: None, [])
mw.tarray(lambda ww, v: ww.byte(v), [4])
mw.u32(1)
mw.byte(0)
mod_tail = bytes.fromhex("01020304")
raw_ic = mw.bytes() + mod_tail
mdec = pb._decode_module_raw("EPalMapObjectConcreteModelModuleType::ItemContainer", {"values": tuple(raw_ic)})
assert mdec is not None
assert pb._uuid_str(mdec["target_container_id"]) == "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"
assert pb._encode_module_raw("EPalMapObjectConcreteModelModuleType::ItemContainer", mdec) == raw_ic

# Synthetic PasswordLock module with trailing bytes
pw = FArchiveWriter()
pw.byte(1); pw.fstring("1234"); pw.tarray(lambda ww, v: None, [])
raw_pw = pw.bytes() + bytes.fromhex("00000000")
pdec = pb._decode_module_raw("EPalMapObjectConcreteModelModuleType::PasswordLock", {"values": tuple(raw_pw)})
assert pdec is not None and pdec["password"] == "1234"
assert pb._encode_module_raw("EPalMapObjectConcreteModelModuleType::PasswordLock", pdec) == raw_pw

# Non-base wild object filtering
for bad in ("CommonDropItem3D", "DamagableRock0003", "TreasureBox", "PalEgg_Fire", "FastTravelPoint"):
    assert pb._is_non_base_world_object(bad), bad
for good in ("ItemChest_02", "PalBoxV2", "StonePit", "Wooden_foundation", "AncientWorkBench", "CopperPit_2"):
    assert not pb._is_non_base_world_object(good), good

print(json.dumps({"ok": True}))
`;
    const out = execFileSync('python3', ['-c', pyScript], { encoding: 'utf8' });
    const parsed = JSON.parse(out.trim());
    assert.equal(parsed.ok, true);

    const emptyBp = parseAndSanitizeBlueprint({
      version: 2,
      blueprintName: 'Empty',
      structures: [],
      workstations: [],
      storageGroups: [],
    });
    assert.equal(emptyBp.ok, false);
  });

  it('prefers bundled python/vendor/palworld_save_tools over competing system packages and recovers zeroed base origin via PalBox', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'palforge-bridge-test-'));
    try {
      const fakePkg = path.join(tmpDir, 'palworld_save_tools');
      fs.mkdirSync(fakePkg, { recursive: true });
      fs.writeFileSync(path.join(fakePkg, '__init__.py'), 'raise RuntimeError("Shadow package should never be imported")');

      const pyScript = `
import json, os, sys
sys.path.insert(0, ${JSON.stringify(tmpDir)})
sys.path.insert(0, os.path.abspath("python"))
import palworld_bridge as pb

dep = pb.check_dependencies()
assert dep["saveToolsSource"] == "bundled", dep

from palworld_save_tools.archive import FArchiveWriter, UUID
bw = FArchiveWriter()
bc_id = UUID.from_str("55555555-5555-5555-5555-555555555555")
grp_id = UUID.from_str("66666666-6666-6666-6666-666666666666")
bw.guid(bc_id)
bw.fstring("My Base")
bw.byte(1)
bw.ftransform({
    "rotation": {"x": 0.0, "y": 0.0, "z": 0.0, "w": 1.0},
    "translation": {"x": -35000.0, "y": 570000.0, "z": -1800.0},
    "scale3d": {"x": 1.0, "y": 1.0, "z": 1.0},
})
bw.float(3500.0)
bw.guid(grp_id)
bw.ftransform({
    "rotation": {"x": 0.0, "y": 0.0, "z": 0.0, "w": 1.0},
    "translation": {"x": 0.0, "y": 0.0, "z": 0.0},
    "scale3d": {"x": 1.0, "y": 1.0, "z": 1.0},
})
bw.guid(UUID.from_str("00000000-0000-0000-0000-000000000000"))
raw_bc = bw.bytes() + bytes.fromhex("01020304")
bc_dec = pb._decode_base_camp_raw({"values": tuple(raw_bc)})
assert bc_dec is not None
assert bc_dec["name"] == "My Base"
assert round(bc_dec["transform"]["translation"]["x"], 1) == -35000.0

ww = FArchiveWriter()
wd_id = UUID.from_str("77777777-7777-7777-7777-777777777777")
c_id = UUID.from_str("88888888-8888-8888-8888-888888888888")
ww.guid(wd_id)
ww.ftransform({
    "rotation": {"x": 0.0, "y": 0.0, "z": 0.0, "w": 1.0},
    "translation": {"x": 0.0, "y": 0.0, "z": 0.0},
    "scale3d": {"x": 1.0, "y": 1.0, "z": 1.0},
})
ww.byte(0); ww.byte(0)
ww.guid(c_id)
wd_dec = pb._decode_worker_director_raw({"values": tuple(ww.bytes())})
assert wd_dec is not None
assert pb._uuid_str(wd_dec["container_id"]) == "88888888-8888-8888-8888-888888888888"

# Ensure minimal Level.sav with 0 players returns players=[] rather than fabricated Save Owner
from palworld_save_tools.gvas import GvasFile, GvasHeader
from palworld_save_tools.palsav import compress_gvas_to_sav
sav_dir = os.path.join(${JSON.stringify(tmpDir)}, "EmptyWorld")
os.makedirs(sav_dir, exist_ok=True)
g = GvasFile()
h = GvasHeader()
h.magic = 0x53415647
h.save_game_version = 3
h.package_file_version_ue4 = 522
h.package_file_version_ue5 = 1004
h.engine_version_major = 5
h.engine_version_minor = 1
h.engine_version_patch = 1
h.engine_version_changelist = 0
h.engine_version_branch = "++UE5+Release-5.1"
h.custom_version_format = 3
h.custom_versions = []
h.save_game_class_name = "/Script/Pal.PalWorldSaveGame"
g.header = h

# Zeroed BaseCampSaveData + belonging PalBoxV2 + structure should recover origin via PalBox
mw1 = FArchiveWriter()
mw1.guid(UUID.from_str("99999999-9999-9999-9999-999999999991"))
mw1.guid(UUID.from_str("99999999-9999-9999-9999-999999999992"))
mw1.guid(bc_id); mw1.guid(grp_id); mw1.i32(100); mw1.i32(100)
mw1.ftransform({"rotation": {"x": 0.0, "y": 0.0, "z": 0.0, "w": 1.0}, "translation": {"x": -35000.0, "y": 570000.0, "z": -1800.0}, "scale3d": {"x": 1.0, "y": 1.0, "z": 1.0}})
mw2 = FArchiveWriter()
mw2.guid(UUID.from_str("99999999-9999-9999-9999-999999999993"))
mw2.guid(UUID.from_str("99999999-9999-9999-9999-999999999994"))
mw2.guid(bc_id); mw2.guid(grp_id); mw2.i32(100); mw2.i32(100)
mw2.ftransform({"rotation": {"x": 0.0, "y": 0.0, "z": 0.0, "w": 1.0}, "translation": {"x": -34700.0, "y": 570400.0, "z": -1800.0}, "scale3d": {"x": 1.0, "y": 1.0, "z": 1.0}})

bw_zero = FArchiveWriter()
bw_zero.guid(bc_id); bw_zero.fstring("Zeroed Base"); bw_zero.byte(1)
bw_zero.ftransform({"rotation": {"x": 0.0, "y": 0.0, "z": 0.0, "w": 1.0}, "translation": {"x": 0.0, "y": 0.0, "z": 0.0}, "scale3d": {"x": 1.0, "y": 1.0, "z": 1.0}})
bw_zero.float(3500.0); bw_zero.guid(grp_id)

g.properties = {
    "worldSaveData": {
        "struct_type": "PalWorldSaveData",
        "struct_id": UUID.from_str("00000000-0000-0000-0000-000000000000"),
        "id": None,
        "value": {},
        "type": "StructProperty",
    }
}
g.trailer = b"\\x00\\x00\\x00\\x00"
sav_bytes = compress_gvas_to_sav(g.write(), 0x32)
with open(os.path.join(sav_dir, "Level.sav"), "wb") as f:
    f.write(sav_bytes)
parsed_empty = pb._parse_world_folder(sav_dir)
assert parsed_empty["players"] == [], f"Expected empty players list, got {parsed_empty['players']}"

# Verify _export_base_blueprint recovers origin from PalBox when transform translation is (0,0,0)
orig_load = pb._load_gvas
fake_wsd = {
    "BaseCampSaveData": {"value": [{"key": bc_id, "value": {"RawData": {"value": {"values": tuple(bw_zero.bytes())}}}}]},
    "MapObjectSaveData": {"value": [
        {"value": {"MapObjectId": "PalBoxV2", "Model": {"value": {"RawData": {"value": {"values": tuple(mw1.bytes())}}}}}},
        {"value": {"MapObjectId": "WoodWall", "Model": {"value": {"RawData": {"value": {"values": tuple(mw2.bytes())}}}}}},
    ]},
    "ItemContainerSaveData": {"value": []},
}
fake_gvas = type("FG", (), {"properties": {"worldSaveData": {"value": fake_wsd}}})()
pb._load_gvas = lambda _p: (fake_gvas, 0x32)
try:
    bp_res = pb._export_base_blueprint(sav_dir, "base-1")
    assert bp_res["ok"] is True, bp_res
    bp = bp_res["blueprint"]
    assert abs(bp["originOffset"]["x"] - (-35000.0)) < 1.0, bp["originOffset"]
    assert len(bp["structures"]) == 2
    wall = [s for s in bp["structures"] if s["structureId"] == "WoodWall"][0]
    assert abs(wall["localX"] - 300.0) < 1.0 and abs(wall["localY"] - 400.0) < 1.0, wall
finally:
    pb._load_gvas = orig_load

print(json.dumps({"ok": True}))
`;
      const out = execFileSync('python3', ['-c', pyScript], { encoding: 'utf8' });
      const parsed = JSON.parse(out.trim());
      assert.equal(parsed.ok, true);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('tracks guild renames, base additions/moves/deletions, storage chests, and lab research in saveDiff', () => {
    const baseWorld: WorldSaveState = {
      platform: 'steam',
      savePath: 'Level.sav',
      worldName: 'Diff Test',
      worldDay: 1,
      predatesEffigyTypes: false,
      players: [],
      pals: [],
      guilds: [
        {
          id: 'g1',
          name: 'Alpha Guild',
          leaderName: 'Leader',
          memberCount: 1,
          guildChest: [{ slotIndex: 0, itemId: 'Wood', quantity: 10 }],
          labResearch: [{ researchId: 'WorkSpeed_Lv1', workAmount: 50 }],
          bases: [
            {
              id: 'b1',
              baseId: 'b1',
              name: 'Main Base',
              region: '(0, 0)',
              coordX: 100,
              coordY: 200,
              unrealX: 10000,
              unrealY: 20000,
              unrealZ: 500,
              workerSlots: 15,
              level: 10,
              storageContainers: [
                {
                  id: 'c1',
                  key: 'Box_Wood',
                  label: 'Chest',
                  slotCount: 10,
                  slots: [{ slotIndex: 0, itemId: 'Stone', quantity: 5 }],
                },
              ],
            },
          ],
        },
      ],
      upsCollections: [],
      palboxCapacity: 480,
    };

    const nextWorld = structuredClone(baseWorld);
    nextWorld.guilds[0].name = 'Beta Guild';
    nextWorld.guilds[0].guildChest = [{ slotIndex: 0, itemId: 'Wood', quantity: 99 }];
    nextWorld.guilds[0].labResearch = [{ researchId: 'WorkSpeed_Lv1', workAmount: 200 }];
    nextWorld.guilds[0].bases[0].unrealX = 12500;
    nextWorld.guilds[0].bases[0].name = 'Relocated Base';
    nextWorld.guilds[0].bases[0].storageContainers![0].slots = [
      { slotIndex: 0, itemId: 'PalSphere_Master', quantity: 20 },
    ];
    nextWorld.guilds[0].bases.push({
      id: 'b2',
      baseId: 'b2',
      name: 'Outpost Two',
      region: '(50, 50)',
      coordX: 300,
      coordY: 400,
      unrealX: 30000,
      unrealY: 40000,
      unrealZ: 800,
      workerSlots: 15,
      level: 10,
      storageContainers: [],
    });

    const diff = computeWorldDiff(baseWorld, nextWorld);
    assert.ok(diff.changes.some((c) => c.category === 'guild' && /Renamed/.test(c.detail)));
    assert.ok(diff.changes.some((c) => c.category === 'guild' && /Guild chest/.test(c.detail)));
    assert.ok(diff.changes.some((c) => c.category === 'guild' && /Pal Labor Research/.test(c.detail)));
    assert.ok(diff.changes.some((c) => c.category === 'base' && /Relocated/.test(c.detail) && /Storage\/chests/.test(c.detail)));
    assert.ok(diff.changes.some((c) => c.category === 'base' && c.label === 'Outpost Two'));
  });

  it('shifts base structures on move and creates ItemContainerSaveData entries cleanly', () => {
    const pyScript = `
import json, os, sys
sys.path.insert(0, os.path.abspath("python"))
import palworld_bridge as pb
from palworld_save_tools.archive import FArchiveWriter, UUID

inst_id = UUID.from_str("11111111-1111-1111-1111-111111111111")
conc_id = UUID.from_str("22222222-2222-2222-2222-222222222222")
base_id = UUID.from_str("33333333-3333-3333-3333-333333333333")
grp_id  = UUID.from_str("44444444-4444-4444-4444-444444444444")
zero_id = UUID.from_str("00000000-0000-0000-0000-000000000000")

mw = FArchiveWriter()
mw.guid(inst_id); mw.guid(conc_id); mw.guid(base_id); mw.guid(grp_id)
mw.i32(100); mw.i32(100)
mw.ftransform({
    "rotation": {"x": 0.0, "y": 0.0, "z": 0.0, "w": 1.0},
    "translation": {"x": 1000.0, "y": 2000.0, "z": 300.0},
    "scale3d": {"x": 1.0, "y": 1.0, "z": 1.0},
})
mw.guid(zero_id); mw.guid(zero_id); mw.guid(zero_id); mw.guid(zero_id)
mw.byte(0); mw.guid(zero_id); mw.u32(0); mw.i64(1)
dec_before = pb._decode_map_model_raw({"values": tuple(mw.bytes())})
assert dec_before is not None
shifted = pb._shift_map_object_transform(dec_before, 500.0, -250.0, 100.0)
assert shifted is True
encoded_after = pb._encode_map_model_raw(dec_before)
dec_after = pb._decode_map_model_raw({"values": tuple(encoded_after)})
assert dec_after is not None
assert round(dec_after["initital_transform_cache"]["translation"]["x"], 1) == 1500.0
assert round(dec_after["initital_transform_cache"]["translation"]["y"], 1) == 1750.0
assert round(dec_after["initital_transform_cache"]["translation"]["z"], 1) == 400.0

cid_str = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"
ic_entry = pb._create_item_container_entry([], cid_str, slot_count=12, group_id=str(grp_id))
assert pb._uuid_str(ic_entry["key"]["ID"]["value"]) == cid_str
assert pb._val(ic_entry["value"]["SlotNum"]) == 12

print(json.dumps({"ok": True}))
`;
    const out = execFileSync('python3', ['-c', pyScript], { encoding: 'utf8' });
    const parsed = JSON.parse(out.trim());
    assert.equal(parsed.ok, true);
  });
});


