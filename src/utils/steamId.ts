/**
 * Exact Steam ID / Palworld Player UID / NoSteam UID converter.
 * Ported from oMaN-Rod/palstudio (ps-core/src/steam_id.rs) using exact BigInt
 * CityHash64 over UTF-16-LE and wrapping 32-bit obfuscation arithmetic.
 */

const M64 = (1n << 64n) - 1n;
const K0 = 0xc3a5c85c97cb3127n;
const K1 = 0xb492b66fbe98f273n;
const K2 = 0x9ae16a3b2f90404fn;

function u64(x: bigint): bigint {
  return x & M64;
}

function rotr64(val: bigint, shift: number): bigint {
  if (shift === 0) return u64(val);
  return u64((val >> BigInt(shift)) | (val << BigInt(64 - shift)));
}

function shiftMix(val: bigint): bigint {
  return u64(val ^ (val >> 47n));
}

function readU32LE(bytes: Uint8Array, offset: number): bigint {
  return BigInt(
    (bytes[offset] |
      (bytes[offset + 1] << 8) |
      (bytes[offset + 2] << 16) |
      (bytes[offset + 3] << 24)) >>>
      0,
  );
}

function readU64LE(bytes: Uint8Array, offset: number): bigint {
  const lo = readU32LE(bytes, offset);
  const hi = readU32LE(bytes, offset + 4);
  return u64(lo | (hi << 32n));
}

function hashLen16(u: bigint, v: bigint, mul?: bigint): bigint {
  const kMul = mul ?? 0x9ddfea08eb382d69n;
  let a = u64((u ^ v) * kMul);
  a = u64(a ^ (a >> 47n));
  let b = u64((v ^ a) * kMul);
  b = u64(b ^ (b >> 47n));
  return u64(b * kMul);
}

function hashLen0to16(bytes: Uint8Array): bigint {
  const len = bytes.length;
  if (len >= 8) {
    const mul = u64(K2 + BigInt(len * 2));
    const a = u64(readU64LE(bytes, 0) + K2);
    const b = readU64LE(bytes, len - 8);
    const c = u64(rotr64(b, 37) * mul + a);
    const d = u64((rotr64(a, 25) + b) * mul);
    return hashLen16(c, d, mul);
  }
  if (len >= 4) {
    const mul = u64(K2 + BigInt(len * 2));
    const a = readU32LE(bytes, 0);
    return hashLen16(u64(BigInt(len) + (a << 3n)), readU32LE(bytes, len - 4), mul);
  }
  if (len > 0) {
    const a = bytes[0];
    const b = bytes[len >> 1];
    const c = bytes[len - 1];
    const y = BigInt(a + (b << 8));
    const z = BigInt(len + (c << 2));
    return u64(shiftMix(u64(y * K2) ^ u64(z * K0)) * K2);
  }
  return K2;
}

function hashLen17to32(bytes: Uint8Array): bigint {
  const len = bytes.length;
  const mul = u64(K2 + BigInt(len * 2));
  const a = u64(readU64LE(bytes, 0) * K1);
  const b = readU64LE(bytes, 8);
  const c = u64(readU64LE(bytes, len - 8) * mul);
  const d = u64(readU64LE(bytes, len - 16) * K2);
  return hashLen16(
    u64(rotr64(u64(a + b), 43) + rotr64(c, 30) + d),
    u64(a + rotr64(u64(b + K2), 18) + c),
    mul,
  );
}

function hashLen33to64(bytes: Uint8Array): bigint {
  const len = bytes.length;
  const mul = u64(K2 + BigInt(len * 2));
  let a = u64(readU64LE(bytes, 0) * K2);
  const b = readU64LE(bytes, 8);
  const c = readU64LE(bytes, len - 24);
  const d = readU64LE(bytes, len - 32);
  const e = u64(readU64LE(bytes, 16) * K2);
  const f = u64(readU64LE(bytes, 24) * 9n);
  const g = readU64LE(bytes, len - 8);
  const h = u64(readU64LE(bytes, len - 16) * mul);
  const u = u64(rotr64(u64(a + g), 43) + u64(rotr64(b, 30) + c) * 9n);
  const v = u64((u64(a + g) ^ d) + f + 1n);
  const w = u64(bswap64(u64((u + v) * mul)) + h);
  const x = u64(rotr64(u64(e + f), 42) + c);
  const y = u64((bswap64(u64((v + w) * mul)) + g) * mul);
  const z = u64(e + f + c);
  a = u64(bswap64(u64((x + z) * mul + y)) + b);
  const bb = u64(shiftMix(u64((z + a) * mul + d + h)) * mul);
  return u64(bb + x);
}

function bswap64(x: bigint): bigint {
  let r = 0n;
  let v = u64(x);
  for (let i = 0; i < 8; i++) {
    r = (r << 8n) | (v & 0xffn);
    v >>= 8n;
  }
  return r;
}

function weakHashLen32WithSeeds(
  w: bigint,
  x: bigint,
  y: bigint,
  z: bigint,
  a: bigint,
  b: bigint,
): [bigint, bigint] {
  a = u64(a + w);
  b = rotr64(u64(b + a + z), 21);
  const c = a;
  a = u64(a + x + y);
  b = u64(b + rotr64(a, 44));
  return [u64(a + z), u64(b + c)];
}

function weakHashLen32At(bytes: Uint8Array, offset: number, a: bigint, b: bigint): [bigint, bigint] {
  return weakHashLen32WithSeeds(
    readU64LE(bytes, offset),
    readU64LE(bytes, offset + 8),
    readU64LE(bytes, offset + 16),
    readU64LE(bytes, offset + 24),
    a,
    b,
  );
}

export function cityHash64(bytes: Uint8Array): bigint {
  const len = bytes.length;
  if (len <= 16) return hashLen0to16(bytes);
  if (len <= 32) return hashLen17to32(bytes);
  if (len <= 64) return hashLen33to64(bytes);

  let x = readU64LE(bytes, len - 40);
  let y = u64(readU64LE(bytes, len - 16) + readU64LE(bytes, len - 56));
  let z = hashLen16(
    u64(readU64LE(bytes, len - 48) + BigInt(len)),
    readU64LE(bytes, len - 24),
  );
  let v = weakHashLen32At(bytes, len - 64, BigInt(len), z);
  let w = weakHashLen32At(bytes, len - 32, u64(y + K1), x);
  x = u64(x * K1 + readU64LE(bytes, 0));

  let remaining = (len - 1) & ~63;
  let offset = 0;
  do {
    x = u64(rotr64(u64(x + y + v[0] + readU64LE(bytes, offset + 8)), 37) * K1);
    y = u64(rotr64(u64(y + v[1] + readU64LE(bytes, offset + 48)), 42) * K1);
    x = u64(x ^ w[1]);
    y = u64(y + v[0] + readU64LE(bytes, offset + 40));
    z = u64(rotr64(u64(z + w[0]), 33) * K1);
    v = weakHashLen32At(bytes, offset, u64(v[1] * K1), u64(x + w[0]));
    w = weakHashLen32At(bytes, offset + 32, u64(z + w[1]), u64(y + readU64LE(bytes, offset + 16)));
    const tmp = z;
    z = x;
    x = tmp;
    offset += 64;
    remaining -= 64;
  } while (remaining !== 0);

  return hashLen16(
    u64(hashLen16(v[0], w[0]) + shiftMix(y) * K1 + z),
    u64(hashLen16(v[1], w[1]) + x),
  );
}

function encodeUtf16LE(str: string): Uint8Array {
  const buf = new Uint8Array(str.length * 2);
  for (let i = 0; i < str.length; i++) {
    const code = str.charCodeAt(i);
    buf[i * 2] = code & 0xff;
    buf[i * 2 + 1] = (code >> 8) & 0xff;
  }
  return buf;
}

export function isPalworldUid(raw: string): boolean {
  const t = raw.trim();
  if (/^[0-9a-fA-F]{32}$/.test(t)) return true;
  if (/^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/.test(t)) {
    return true;
  }
  return false;
}

function normalizeUidToHex32(raw: string): string {
  return raw.trim().replace(/-/g, '').toLowerCase();
}

function hex32ToDashedUpper(hex: string): string {
  const h = hex.toUpperCase();
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20, 32)}`;
}

/** Exact port of palstudio's `player_uid_to_nosteam` u32 obfuscation cascade. */
export function playerUidToNoSteam(palworldUid: string): string {
  const hex = normalizeUidToHex32(palworldUid);
  // First 4 bytes read as little-endian u32
  const b0 = parseInt(hex.slice(0, 2), 16);
  const b1 = parseInt(hex.slice(2, 4), 16);
  const b2 = parseInt(hex.slice(4, 6), 16);
  const b3 = parseInt(hex.slice(6, 8), 16);
  const raw = (b0 | (b1 << 8) | (b2 << 16) | (b3 << 24)) >>> 0;

  const a = ((raw << 8) ^ ((2654435769 - raw) >>> 0)) >>> 0;
  const b = ((a >>> 13) ^ (-(raw + a) >>> 0)) >>> 0;
  const c = ((b >>> 12) ^ ((raw - a - b) >>> 0)) >>> 0;
  const d = ((c << 16) ^ ((a - c - b) >>> 0)) >>> 0;
  const e = ((d >>> 5) ^ ((b - d - c) >>> 0)) >>> 0;
  const f = ((e >>> 3) ^ ((c - d - e) >>> 0)) >>> 0;
  const g = ((f << 10) ^ ((d - f - e) >>> 0)) >>> 0;
  const result = ((g >>> 15) ^ ((e - g - f) >>> 0)) >>> 0;

  return `${result.toString(16).toUpperCase().padStart(8, '0')}-0000-0000-0000-000000000000`;
}

export interface SteamIdConversionResult {
  palworldUid: string;
  palworldUidNoDashes: string;
  nosteamUid: string;
  fromUid: boolean;
  steamId64?: string;
}

export function convertSteamIdInput(rawInput: string): { ok: true; result: SteamIdConversionResult } | { ok: false; error: string } {
  const trimmed = rawInput.trim();
  if (!trimmed) return { ok: false, error: 'Enter a Steam64 ID, Steam profile URL, or Palworld UID.' };

  if (isPalworldUid(trimmed)) {
    const hex = normalizeUidToHex32(trimmed);
    const dashed = hex32ToDashedUpper(hex);
    return {
      ok: true,
      result: {
        palworldUid: dashed,
        palworldUidNoDashes: hex.toUpperCase(),
        nosteamUid: playerUidToNoSteam(dashed),
        fromUid: true,
      },
    };
  }

  let text = trimmed;
  if (text.includes('steamcommunity.com/profiles/')) {
    text = text.split('steamcommunity.com/profiles/')[1].split('/')[0].split('?')[0];
  } else if (text.includes('steamcommunity.com/id/')) {
    return {
      ok: false,
      error: 'Vanity URLs (/id/) are not supported offline. Use the numeric Steam64 ID from /profiles/<id>.',
    };
  } else if (text.startsWith('steam_')) {
    text = text.slice(6);
  }

  if (!/^\d+$/.test(text)) {
    return { ok: false, error: `'${text}' is not a numeric Steam64 ID or valid Palworld UID.` };
  }

  let steamIdBig: bigint;
  try {
    steamIdBig = BigInt(text);
  } catch {
    return { ok: false, error: 'Invalid Steam64 ID.' };
  }

  const decimal = steamIdBig.toString(10);
  const hash = cityHash64(encodeUtf16LE(decimal));
  const low = Number(hash & 0xffffffffn) >>> 0;
  const high = Number((hash >> 32n) & 0xffffffffn) >>> 0;
  const uidInt = (low + Math.imul(high, 23)) >>> 0;

  const hexBytes = [
    uidInt & 0xff,
    (uidInt >>> 8) & 0xff,
    (uidInt >>> 16) & 0xff,
    (uidInt >>> 24) & 0xff,
  ]
    .map((b) => b.toString(16).toUpperCase().padStart(2, '0'))
    .join('');

  const hex32 = `${hexBytes}${'0'.repeat(24)}`;
  const dashed = hex32ToDashedUpper(hex32);

  return {
    ok: true,
    result: {
      steamId64: decimal,
      palworldUid: dashed,
      palworldUidNoDashes: hex32,
      nosteamUid: playerUidToNoSteam(dashed),
      fromUid: false,
    },
  };
}
