/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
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
  regenerateBlueprintGuids,
  transformAndCheckBlueprint,
  worldToLocalOffset,
} from '../src/utils/blueprintEngine';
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
