/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type { DiagnosticReport } from './pendingChange';

export interface OrphanIssue {
  id: string;
  type: 'orphan_pal' | 'duplicate_guid' | 'invalid_container_slot' | 'detached_base_item' | 'missing_owner';
  severity: 'error' | 'warning' | 'info';
  title: string;
  description: string;
  targetId: string;
  entityName?: string;
  ownerUid?: string;
  suggestedFix: 'quarantine' | 'regenerate_guid' | 'purge' | 'reassign';
}

export interface IntegrityScanResult {
  totalPals: number;
  totalStructures: number;
  totalContainers: number;
  issues: OrphanIssue[];
  quarantinedCount: number;
  readOnlySections?: string[];
  saveFormatSummary?: DiagnosticReport['saveFormatSummary'];
}
