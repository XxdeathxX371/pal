/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type { PendingChange } from '../types/pendingChange';

export interface PendingQueueState {
  staged: PendingChange[];
  undone: PendingChange[];
}

export function createEmptyQueue(): PendingQueueState {
  return { staged: [], undone: [] };
}

export function stageChange<T>(
  state: PendingQueueState,
  entry: Omit<PendingChange<T>, 'id' | 'timestamp'>,
): PendingQueueState {
  const change: PendingChange<T> = {
    ...entry,
    id: `chg-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    timestamp: Date.now(),
  };
  return {
    staged: [...state.staged, change],
    undone: [],
  };
}

export function undoQueueChange(state: PendingQueueState): {
  nextState: PendingQueueState;
  undoneChange: PendingChange | null;
} {
  if (state.staged.length === 0) {
    return { nextState: state, undoneChange: null };
  }
  const undoneChange = state.staged[state.staged.length - 1];
  return {
    nextState: {
      staged: state.staged.slice(0, -1),
      undone: [...state.undone, undoneChange],
    },
    undoneChange,
  };
}

export function redoQueueChange(state: PendingQueueState): {
  nextState: PendingQueueState;
  redoneChange: PendingChange | null;
} {
  if (state.undone.length === 0) {
    return { nextState: state, redoneChange: null };
  }
  const redoneChange = state.undone[state.undone.length - 1];
  return {
    nextState: {
      staged: [...state.staged, redoneChange],
      undone: state.undone.slice(0, -1),
    },
    redoneChange,
  };
}

export function formatQueueDiffSummary(changes: PendingChange[]): string {
  if (changes.length === 0) return 'No staged changes.';
  return changes
    .map(
      (c, i) =>
        `${i + 1}. [${c.category.toUpperCase()}] ${c.description} (${c.targetId}.${c.field}: ${JSON.stringify(c.oldValue)} -> ${JSON.stringify(c.newValue)})`,
    )
    .join('\n');
}
