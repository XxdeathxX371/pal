/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

export interface StorageSaveResult {
  ok: boolean;
  bytesWritten?: number;
  quotaExceeded?: boolean;
  error?: string;
}

export function safeLocalStorageSetJson(key: string, value: unknown): StorageSaveResult {
  try {
    const serialized = JSON.stringify(value);
    const bytesWritten =
      typeof TextEncoder !== 'undefined'
        ? new TextEncoder().encode(serialized).length
        : serialized.length;
    localStorage.setItem(key, serialized);
    return { ok: true, bytesWritten };
  } catch (err) {
    const isQuota =
      err instanceof DOMException &&
      (err.name === 'QuotaExceededError' || err.name === 'NS_ERROR_DOM_QUOTA_REACHED');
    return {
      ok: false,
      quotaExceeded: isQuota,
      error: isQuota
        ? 'Browser storage quota (~5 MB) is full. Export older blueprints to JSON and delete unused entries to free space.'
        : err instanceof Error
          ? err.message
          : 'Could not save to browser storage.',
    };
  }
}

export function safeLocalStorageGetJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}
