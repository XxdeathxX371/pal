/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type { WorldSaveState } from './palstudio';

export type LockFlag = 'unlocked' | 'locked' | 'favorite';

export interface PendingChange<T = unknown> {
  id: string;
  timestamp: number;
  category: 'pal' | 'structure' | 'item' | 'tech' | 'guild' | 'integrity' | 'localdata' | 'mission' | 'raw';
  targetId: string;
  field: string;
  oldValue: T;
  newValue: T;
  description: string;
}

export interface FileFingerprint {
  relativePath: string;
  sha256: string;
  mtimeMs: number;
  bytes: number;
}

export interface SaveConflictReport {
  hasConflict: boolean;
  checkedAt: number;
  changedFiles: Array<{
    relativePath: string;
    reason: 'modified' | 'deleted' | 'added';
    expectedHash?: string;
    currentHash?: string;
    expectedMtimeMs?: number;
    currentMtimeMs?: number;
  }>;
}

export interface NormalizedSave {
  schemaVersion: number;
  readOnly: boolean;
  readOnlyReasons: string[];
  fingerprints: Record<string, FileFingerprint>;
  world: WorldSaveState;
  quarantinedPalUids: string[];
}

export interface DiagnosticReport {
  generatedAt: string;
  tool: string;
  saveFormatSummary: Array<{
    name: string;
    magic: string;
    saveType: string;
    bytes: number;
    compression: string;
  }>;
  counts: {
    totalPals: number;
    totalStructures: number;
    totalContainers: number;
    totalIssues: number;
    duplicateGuids: number;
    orphanPals: number;
    detachedStructures: number;
    quarantinedCount: number;
  };
  readOnlySections: string[];
  issues: Array<{
    id: string;
    type: string;
    severity: string;
    title: string;
    targetId: string;
    suggestedFix: string;
  }>;
}
