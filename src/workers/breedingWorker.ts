/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type { PalInstance } from '../types/palstudio';
import {
  type BfsBreedingRoute,
  type BreedingDataset,
  runBfsBreedingSearch,
} from '../utils/breedingEngine';

export interface BreedingWorkerRequest {
  requestId: number;
  data: BreedingDataset;
  ownedEntries: Array<[string, PalInstance[]]>;
  targetChild: string;
  desiredPassives: string[];
  maxDepth: number;
  maxResults: number;
}

export interface BreedingWorkerResponse {
  requestId: number;
  routes: BfsBreedingRoute[];
  elapsedMs: number;
}

self.onmessage = (ev: MessageEvent<BreedingWorkerRequest>) => {
  const start = performance.now();
  const { requestId, data, ownedEntries, targetChild, desiredPassives, maxDepth, maxResults } =
    ev.data;
  const ownedBySpecies = new Map<string, PalInstance[]>(ownedEntries);
  const routes = runBfsBreedingSearch(
    data,
    ownedBySpecies,
    targetChild,
    desiredPassives,
    maxDepth,
    maxResults,
  );
  const payload: BreedingWorkerResponse = {
    requestId,
    routes,
    elapsedMs: Math.round((performance.now() - start) * 10) / 10,
  };
  self.postMessage(payload);
};
