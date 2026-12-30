#!/usr/bin/env python3
"""
PalForge Save Bridge for Palworld 1.1 (.sav <-> WorldSaveState JSON).
Supports system `palworld-save-tools` or bundled `python/vendor/palworld_save_tools`.
"""
import argparse
import contextlib
import copy
import glob
import json
import os
import re
import sys
import time
import traceback
import uuid
from typing import Any, Dict, List, Optional, Tuple

_CJK_RE = re.compile(r"[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7af]")

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
VENDOR_DIR = os.path.join(SCRIPT_DIR, "vendor")
if not getattr(sys, "frozen", False) and os.path.isdir(VENDOR_DIR) and VENDOR_DIR not in sys.path:
    sys.path.append(VENDOR_DIR)

ZERO_GUID = "00000000-0000-0000-0000-000000000000"


class SaveFormatError(Exception):
    def __init__(self, code: str, message: str, details: Optional[Dict[str, Any]] = None):
        super().__init__(message)
        self.code = code
        self.details = details or {}


class _NativeLibOoz:
    """Thin ctypes wrapper around compiled python/native/libpalooz.so (GPLv3 libooz)."""

    SAFE_SPACE_PADDING = 128
    KRAKEN = 8
    LEVEL_NORMAL = 4

    def __init__(self, so_path: str):
        import ctypes

        self._ctypes = ctypes
        lib = ctypes.CDLL(so_path)
        lib.Ooz_Decompress.argtypes = [
            ctypes.c_char_p,
            ctypes.c_int,
            ctypes.c_char_p,
            ctypes.c_size_t,
            ctypes.c_int,
            ctypes.c_int,
            ctypes.c_int,
            ctypes.c_char_p,
            ctypes.c_size_t,
            ctypes.c_void_p,
            ctypes.c_void_p,
            ctypes.c_void_p,
            ctypes.c_size_t,
            ctypes.c_int,
        ]
        lib.Ooz_Decompress.restype = ctypes.c_int
        lib.Ooz_Compress.argtypes = [
            ctypes.c_int,
            ctypes.c_char_p,
            ctypes.c_int,
            ctypes.c_char_p,
            ctypes.c_size_t,
            ctypes.c_int,
        ]
        lib.Ooz_Compress.restype = ctypes.c_int
        self._lib = lib

    def decompress(self, payload: bytes, uncompressed_len: int) -> bytes:
        out = self._ctypes.create_string_buffer(uncompressed_len + self.SAFE_SPACE_PADDING)
        rc = self._lib.Ooz_Decompress(
            payload,
            len(payload),
            out,
            uncompressed_len,
            0,
            0,
            0,
            None,
            0,
            None,
            None,
            None,
            0,
            0,
        )
        if rc != uncompressed_len:
            raise RuntimeError(f"Ooz_Decompress failed (expected {uncompressed_len} bytes, got {rc})")
        return out.raw[:uncompressed_len]

    def compress(self, compressor: int, level: int, data: bytes, uncompressed_len: int) -> bytes:
        # Allocate generous scratch buffer matching libooz worst-case expansion
        dst_cap = uncompressed_len + (uncompressed_len // 16) + 65536
        dst = self._ctypes.create_string_buffer(dst_cap)
        clen = self._lib.Ooz_Compress(compressor, data, uncompressed_len, dst, dst_cap, level)
        if clen <= 0:
            raise RuntimeError(f"Ooz_Compress failed (code {clen})")
        return dst.raw[:clen]


_CACHED_OODLE: Tuple[Any, Optional[str]] = (None, None)
_OODLE_PROBED = False
_SAV_MAGIC_REGISTRY: Dict[int, bytes] = {}


def _import_oodle_module() -> Tuple[Any, Optional[str]]:
    """Load ooz, palooz, or bundled python/native/libpalooz.so via ctypes."""
    global _CACHED_OODLE, _OODLE_PROBED
    if _OODLE_PROBED:
        return _CACHED_OODLE
    _OODLE_PROBED = True
    for mod_name in ("ooz", "palooz"):
        try:
            mod = __import__(mod_name)
            if callable(getattr(mod, "decompress", None)):
                _CACHED_OODLE = (mod, mod_name)
                return _CACHED_OODLE
        except Exception:
            continue
    so_candidates = [
        os.path.join(SCRIPT_DIR, "native", "libpalooz.so"),
        os.path.join(SCRIPT_DIR, "libpalooz.so"),
    ]
    for so_path in so_candidates:
        if os.path.isfile(so_path):
            try:
                _CACHED_OODLE = (_NativeLibOoz(so_path), "libpalooz")
                return _CACHED_OODLE
            except Exception:
                continue
    _CACHED_OODLE = (None, None)
    return _CACHED_OODLE


def _inspect_sav_header(raw_bytes: bytes, file_name: str = "Level.sav") -> Dict[str, Any]:
    size = len(raw_bytes)
    if size < 12:
        raise SaveFormatError(
            "CORRUPT_HEADER",
            f"{file_name} is too small ({size} bytes) to be a valid Palworld .sav file.",
            {"fileName": file_name, "fileBytes": size},
        )
    uncompressed_len = int.from_bytes(raw_bytes[0:4], byteorder="little")
    compressed_len = int.from_bytes(raw_bytes[4:8], byteorder="little")
    magic = raw_bytes[8:11]
    save_type = raw_bytes[11]
    data_offset = 12
    is_chunked = False
    if magic == b"CNK":
        if size < 24:
            raise SaveFormatError(
                "CORRUPT_HEADER",
                f"{file_name} has a truncated CNK header ({size} bytes).",
                {"fileName": file_name, "magic": "CNK", "isChunked": True, "fileBytes": size},
            )
        is_chunked = True
        uncompressed_len = int.from_bytes(raw_bytes[12:16], byteorder="little")
        compressed_len = int.from_bytes(raw_bytes[16:20], byteorder="little")
        magic = raw_bytes[20:23]
        save_type = raw_bytes[23]
        data_offset = 24
    magic_str = magic.decode("ascii", errors="replace")
    return {
        "fileName": file_name,
        "magicBytes": magic,
        "magic": magic_str,
        "saveType": save_type,
        "saveTypeHex": f"0x{save_type:02X}",
        "uncompressedBytes": uncompressed_len,
        "compressedBytes": compressed_len,
        "fileBytes": size,
        "dataOffset": data_offset,
        "isChunked": is_chunked,
    }


def check_dependencies() -> Dict[str, Any]:
    py_ver = f"{sys.version_info.major}.{sys.version_info.minor}.{sys.version_info.micro}"
    oodle_mod, oodle_provider = _import_oodle_module()
    oodle_available = oodle_mod is not None
    try:
        import palworld_save_tools  # noqa: F401
        from palworld_save_tools.gvas import GvasFile  # noqa: F401
        from palworld_save_tools.palsav import decompress_sav_to_gvas, compress_gvas_to_sav  # noqa: F401

        supported = ["PlZ", "0x30", "JSON"]
        if oodle_available:
            supported.insert(0, "PlM")

        return {
            "ok": True,
            "pythonVersion": py_ver,
            "saveToolsAvailable": True,
            "oodleAvailable": oodle_available,
            "oodleProvider": oodle_provider,
            "supportedFormats": supported,
            "installHint": None if oodle_available else "Build palooz (PalworldSaveTools) on a local host to open PlM Oodle saves directly, or convert PlM to PlZ zlib.",
        }
    except Exception as exc:
        return {
            "ok": True,
            "pythonVersion": py_ver,
            "saveToolsAvailable": False,
            "oodleAvailable": oodle_available,
            "oodleProvider": oodle_provider,
            "supportedFormats": ["JSON"],
            "error": str(exc),
            "installHint": "pip install palworld-save-tools",
        }


WORK_SUITABILITY_TO_APP = {
    "EPalWorkSuitability::EmitFlame": "Kindling",
    "EPalWorkSuitability::Watering": "Watering",
    "EPalWorkSuitability::Seeding": "Planting",
    "EPalWorkSuitability::GenerateElectricity": "Generating Electricity",
    "EPalWorkSuitability::Handcraft": "Handiwork",
    "EPalWorkSuitability::Collection": "Gathering",
    "EPalWorkSuitability::Deforest": "Lumbering",
    "EPalWorkSuitability::Mining": "Mining",
    "EPalWorkSuitability::OilExtraction": "Oil",
    "EPalWorkSuitability::ProductMedicine": "Medicine",
    "EPalWorkSuitability::Cool": "Cooling",
    "EPalWorkSuitability::Transport": "Transporting",
    "EPalWorkSuitability::MonsterFarm": "Farming",
}
APP_TO_WORK_SUITABILITY = {v: k for k, v in WORK_SUITABILITY_TO_APP.items()}

STATUS_NAME_HP = "最大HP"
STATUS_NAME_SP = "最大SP"
STATUS_NAME_ATK = "攻撃力"
STATUS_NAME_WEIGHT = "所持重量"
STATUS_NAME_WORK = "作業速度"


def _val(prop: Any, default: Any = None) -> Any:
    if prop is None:
        return default
    if isinstance(prop, dict) and "value" in prop:
        v = prop["value"]
        if isinstance(v, dict) and "value" in v and len(v) <= 3:
            return v["value"]
        return v
    return prop


def _get_array_values(prop: Any) -> List[Any]:
    if prop is None:
        return []
    if isinstance(prop, list):
        return prop
    if isinstance(prop, dict):
        v = prop.get("value")
        if isinstance(v, list):
            return v
        if isinstance(v, dict) and isinstance(v.get("values"), list):
            return v["values"]
        if isinstance(prop.get("values"), list):
            return prop["values"]
    return []


def _set_struct_array_values(prop: Any, new_values: List[Any]) -> None:
    if not isinstance(prop, dict):
        return
    v = prop.get("value")
    if isinstance(v, dict):
        v["values"] = new_values
    else:
        prop["value"] = new_values


def _uuid_str(u: Any) -> str:
    if u is None:
        return ""
    if isinstance(u, dict) and "value" in u:
        u = u["value"]
    if isinstance(u, dict) and "InstanceId" in u:
        return _uuid_str(u["InstanceId"])
    if isinstance(u, dict) and "ID" in u:
        return _uuid_str(u["ID"])
    s = str(u).strip().lower()
    return s


def _to_guid(val: str):
    from palworld_save_tools.archive import UUID

    try:
        return UUID.from_str(str(uuid.UUID(val)))
    except Exception:
        return UUID.from_str(ZERO_GUID)


def _normalize_uid(raw_uid: Any) -> str:
    s = str(raw_uid or "").strip()
    try:
        return str(uuid.UUID(s)).lower()
    except Exception:
        # Deterministic UUIDv5 from arbitrary app uid (e.g. pal-123-abc)
        return str(uuid.uuid5(uuid.NAMESPACE_DNS, s or str(uuid.uuid4()))).lower()


_ESSENTIAL_CUSTOM_PROPERTIES = {
    ".worldSaveData.CharacterSaveParameterMap.Value.RawData",
    ".worldSaveData.CharacterContainerSaveData.Value.Slots.Slots.RawData",
    ".worldSaveData.ItemContainerSaveData.Value.RawData",
    ".worldSaveData.BaseCampSaveData.Value.RawData",
    ".worldSaveData.BaseCampSaveData.Value.WorkerDirector.RawData",
}


def _make_safe_custom_codec(prop_path: str, orig_decode: Any, orig_encode: Any):
    def safe_decode(reader: Any, type_name: str, size: int, path: str):
        pos = reader.data.tell()
        try:
            return orig_decode(reader, type_name, size, path)
        except Exception as exc:
            reader.data.seek(pos)
            fallback = reader.property(type_name, size, path, nested_caller_path=path)
            if isinstance(fallback, dict):
                fallback["__raw_fallback"] = True
                fallback["__raw_fallback_reason"] = f"{prop_path}: {exc}"
            return fallback

    def safe_encode(writer: Any, property_type: str, properties: Dict[str, Any]):
        if isinstance(properties, dict) and properties.get("__raw_fallback"):
            clean = {k: v for k, v in properties.items() if k not in ("custom_type", "__raw_fallback", "__raw_fallback_reason")}
            return writer.property_inner(property_type, clean)
        return orig_encode(writer, property_type, properties)

    return (safe_decode, safe_encode)


def _active_custom_properties():
    from palworld_save_tools.paltypes import DISABLED_PROPERTIES, PALWORLD_CUSTOM_PROPERTIES

    # Only decode properties that the 5 editor workflows actually read/edit.
    # Non-essential properties (Foliage, Work, MapObject, GroupSaveDataMap, etc.) stay raw
    # so newer Palworld versions never fail with "Warning: EOF not reached" and round-trip verbatim.
    return {
        k: _make_safe_custom_codec(k, v[0], v[1])
        for k, v in PALWORLD_CUSTOM_PROPERTIES.items()
        if k not in DISABLED_PROPERTIES and k in _ESSENTIAL_CUSTOM_PROPERTIES
    }


def _compression_label(magic: str, save_type_hex: str) -> str:
    if magic == "PlM":
        return f"Oodle (PlM / {save_type_hex})"
    if magic == "PlZ":
        return f"Zlib (PlZ / {save_type_hex})"
    if magic == "GVA":
        return f"Raw GVAS ({save_type_hex})"
    return f"{magic or 'Unknown'} ({save_type_hex})"


def _collect_raw_fallbacks(obj: Any, prefix: str = "", out: Optional[List[str]] = None) -> List[str]:
    if out is None:
        out = []
    if len(out) >= 50:
        return out
    if isinstance(obj, dict):
        if obj.get("__raw_fallback"):
            out.append(str(obj.get("__raw_fallback_reason") or prefix or "unknown_raw_fallback"))
        for k, v in obj.items():
            if k in ("RawData",) and isinstance(v, dict) and isinstance(v.get("values"), (bytes, bytearray, tuple)):
                continue
            _collect_raw_fallbacks(v, f"{prefix}.{k}" if prefix else str(k), out)
    elif isinstance(obj, list):
        for idx, item in enumerate(obj):
            if isinstance(item, (dict, list)):
                _collect_raw_fallbacks(item, f"{prefix}[{idx}]", out)
    return out


def _inspect_file_diagnostic(sav_path: str, rel_path: Optional[str] = None) -> Dict[str, Any]:
    name = os.path.basename(sav_path)
    rel = rel_path or name
    try:
        with open(sav_path, "rb") as f:
            head = f.read(32)
        file_bytes = os.path.getsize(sav_path)
        if file_bytes >= 4 and head[:4] == b"GVAS":
            return {
                "name": name,
                "relativePath": rel,
                "bytes": file_bytes,
                "magic": "GVAS",
                "saveType": "raw",
                "compression": "Raw GVAS",
                "uncompressedBytes": file_bytes,
                "compressedBytes": file_bytes,
                "isChunked": False,
                "status": "ok",
            }
        hdr = _inspect_sav_header(head if len(head) >= 12 else head, name)
        return {
            "name": name,
            "relativePath": rel,
            "bytes": file_bytes,
            "magic": hdr["magic"],
            "saveType": hdr["saveTypeHex"],
            "compression": _compression_label(hdr["magic"], hdr["saveTypeHex"]),
            "uncompressedBytes": hdr["uncompressedBytes"],
            "compressedBytes": hdr["compressedBytes"],
            "isChunked": hdr["isChunked"],
            "status": "ok",
        }
    except Exception as exc:
        return {
            "name": name,
            "relativePath": rel,
            "bytes": os.path.getsize(sav_path) if os.path.isfile(sav_path) else 0,
            "magic": "ERR",
            "saveType": "ERR",
            "compression": "Unknown",
            "status": "error",
            "error": str(exc),
        }


def _load_gvas_with_meta(sav_path: str):
    from palworld_save_tools.gvas import GvasFile
    from palworld_save_tools.palsav import decompress_sav_to_gvas
    from palworld_save_tools.paltypes import PALWORLD_TYPE_HINTS

    file_name = os.path.basename(sav_path)
    with open(sav_path, "rb") as f:
        raw_bytes = f.read()

    if len(raw_bytes) >= 4 and raw_bytes[:4] == b"GVAS":
        gvas = GvasFile.read(raw_bytes, PALWORLD_TYPE_HINTS, _active_custom_properties(), allow_nan=True)
        _SAV_MAGIC_REGISTRY[id(gvas)] = b"GVAS"
        meta = {
            "name": file_name,
            "bytes": len(raw_bytes),
            "magic": "GVAS",
            "saveType": "0x00",
            "compression": "Raw GVAS",
            "uncompressedBytes": len(raw_bytes),
            "compressedBytes": len(raw_bytes),
            "isChunked": False,
            "status": "ok",
        }
        return gvas, 0x30, meta

    header = _inspect_sav_header(raw_bytes, file_name)
    if header["magicBytes"] == b"PlM":
        oodle_mod, provider = _import_oodle_module()
        details = {
            "fileName": header["fileName"],
            "magic": "PlM",
            "saveType": header["saveTypeHex"],
            "compressedBytes": header["compressedBytes"],
            "uncompressedBytes": header["uncompressedBytes"],
            "fileBytes": header["fileBytes"],
            "isChunked": header["isChunked"],
            "requiresOodle": True,
            "oodleProvider": provider,
        }
        if oodle_mod is None:
            raise SaveFormatError(
                "OODLE_UNSUPPORTED",
                f"{file_name} uses Oodle compression (PlM, {header['saveTypeHex']}). Convert it to zlib (PlZ) or open it on a host with palooz/ooz installed.",
                details,
            )
        try:
            payload = raw_bytes[header["dataOffset"]:]
            decompressed = oodle_mod.decompress(payload, header["uncompressedBytes"])
        except Exception as oodle_exc:
            raise SaveFormatError(
                "OODLE_DECOMPRESS_ERROR",
                f"Failed to decompress Oodle stream in {file_name}: {oodle_exc}",
                details,
            )
        try:
            gvas = GvasFile.read(decompressed, PALWORLD_TYPE_HINTS, _active_custom_properties(), allow_nan=True)
        except Exception as gvas_exc:
            tb = traceback.extract_tb(gvas_exc.__traceback__)
            loc = f"{os.path.basename(tb[-1].filename)}:{tb[-1].lineno} ({tb[-1].name})" if tb else "unknown"
            details["trace"] = loc
            raise SaveFormatError(
                "PARSE_ERROR",
                f"Oodle decompression succeeded ({len(decompressed):,} bytes), but GVAS parsing failed in {file_name} at {loc}: {type(gvas_exc).__name__}: {gvas_exc}",
                details,
            )
        _SAV_MAGIC_REGISTRY[id(gvas)] = b"PlM"
        meta = {
            "name": file_name,
            "bytes": header["fileBytes"],
            "magic": "PlM",
            "saveType": header["saveTypeHex"],
            "compression": _compression_label("PlM", header["saveTypeHex"]),
            "uncompressedBytes": len(decompressed),
            "compressedBytes": header["compressedBytes"],
            "isChunked": header["isChunked"],
            "status": "ok",
        }
        return gvas, header["saveType"], meta

    if header["magicBytes"] == b"\x00\x00\x00" and header["uncompressedBytes"] == 0 and header["compressedBytes"] == 0:
        raise SaveFormatError(
            "CORRUPT_HEADER",
            f"{file_name} contains only null bytes in its header and appears corrupted.",
            {
                "fileName": header["fileName"],
                "fileBytes": header["fileBytes"],
            },
        )

    if header["magicBytes"] != b"PlZ":
        raise SaveFormatError(
            "CORRUPT_HEADER",
            f"{file_name} is not a recognized Palworld .sav header (found {header['magic']!r} instead of 'PlZ' or 'PlM').",
            {
                "fileName": header["fileName"],
                "magic": header["magic"],
                "saveType": header["saveTypeHex"],
                "fileBytes": header["fileBytes"],
            },
        )

    raw_gvas, save_type = decompress_sav_to_gvas(raw_bytes)
    try:
        gvas = GvasFile.read(raw_gvas, PALWORLD_TYPE_HINTS, _active_custom_properties(), allow_nan=True)
    except Exception as gvas_exc:
        tb = traceback.extract_tb(gvas_exc.__traceback__)
        loc = f"{os.path.basename(tb[-1].filename)}:{tb[-1].lineno} ({tb[-1].name})" if tb else "unknown"
        raise SaveFormatError(
            "PARSE_ERROR",
            f"GVAS parsing failed in {file_name} at {loc}: {type(gvas_exc).__name__}: {gvas_exc}",
            {
                "fileName": header["fileName"],
                "magic": header["magic"],
                "saveType": header["saveTypeHex"],
                "fileBytes": header["fileBytes"],
                "trace": loc,
            },
        )
    _SAV_MAGIC_REGISTRY[id(gvas)] = b"PlZ"
    meta = {
        "name": file_name,
        "bytes": header["fileBytes"],
        "magic": header["magic"],
        "saveType": header["saveTypeHex"],
        "compression": _compression_label(header["magic"], header["saveTypeHex"]),
        "uncompressedBytes": len(raw_gvas),
        "compressedBytes": header["compressedBytes"],
        "isChunked": header["isChunked"],
        "status": "ok",
    }
    return gvas, save_type, meta


def _load_gvas(sav_path: str):
    gvas, save_type, _ = _load_gvas_with_meta(sav_path)
    return gvas, save_type


def _save_gvas(gvas: Any, save_type: int, out_path: str):
    from palworld_save_tools.palsav import compress_gvas_to_sav

    raw_gvas = gvas.write(_active_custom_properties())
    orig_magic = _SAV_MAGIC_REGISTRY.pop(id(gvas), b"PlZ")
    if orig_magic == b"GVAS":
        sav_bytes = raw_gvas
    elif orig_magic == b"PlM":
        oodle_mod, _ = _import_oodle_module()
        if oodle_mod is not None and callable(getattr(oodle_mod, "compress", None)):
            compressed_data = oodle_mod.compress(8, 4, raw_gvas, len(raw_gvas))
            result = bytearray()
            result.extend(len(raw_gvas).to_bytes(4, byteorder="little"))
            result.extend(len(compressed_data).to_bytes(4, byteorder="little"))
            result.extend(b"PlM")
            result.extend(bytes([save_type]))
            result.extend(compressed_data)
            sav_bytes = bytes(result)
        else:
            # Safe fallback to double-zlib PlZ if host can decompress but not compress Oodle
            sav_bytes = compress_gvas_to_sav(raw_gvas, 0x32)
    else:
        sav_bytes = compress_gvas_to_sav(raw_gvas, save_type)
    os.makedirs(os.path.dirname(os.path.abspath(out_path)), exist_ok=True)
    tmp_path = f"{out_path}.tmp.{int(time.time() * 1000)}"
    with open(tmp_path, "wb") as f:
        f.write(sav_bytes)
        f.flush()
        os.fsync(f.fileno())
    # Round-trip verification: re-parse temp file back in memory before atomic swap
    try:
        verify_gvas, _, _ = _load_gvas_with_meta(tmp_path)
        if not verify_gvas.properties and gvas.properties:
            raise SaveFormatError(
                "ROUND_TRIP_FAILED",
                f"Round-trip verification failed for {os.path.basename(out_path)}: re-parsed property tree was empty.",
            )
    except Exception as exc:
        try:
            os.remove(tmp_path)
        except OSError:
            pass
        raise SaveFormatError(
            "ROUND_TRIP_FAILED",
            f"Round-trip verification aborted write to {os.path.basename(out_path)}: {exc}",
        )
    os.replace(tmp_path, out_path)


def _set_byte_prop(sp: Dict[str, Any], key: str, value: int):
    clamped = max(0, min(255, int(value)))
    sp[key] = {"id": None, "value": {"type": "None", "value": clamped}, "type": "ByteProperty"}


def _set_prop(sp: Dict[str, Any], key: str, prop_type: str, value: Any):
    if prop_type == "ByteProperty":
        _set_byte_prop(sp, key, int(value))
        return
    if key in sp and isinstance(sp[key], dict):
        cur_type = sp[key].get("type")
        cur_val = sp[key].get("value")
        if cur_type == "ByteProperty":
            if isinstance(cur_val, dict):
                if cur_val.get("type", "None") == "None":
                    cur_val["value"] = max(0, min(255, int(value)))
                else:
                    cur_val["value"] = value
            else:
                sp[key]["value"] = {"type": "None", "value": max(0, min(255, int(value)))}
        else:
            sp[key]["value"] = value
    else:
        sp[key] = {"id": None, "value": value, "type": prop_type}


def _set_bool_prop(sp: Dict[str, Any], key: str, value: bool):
    if key in sp and isinstance(sp[key], dict):
        sp[key]["value"] = bool(value)
    elif value:
        sp[key] = {"id": None, "value": True, "type": "BoolProperty"}


def _set_enum_prop(sp: Dict[str, Any], key: str, enum_type: str, value: str):
    if key in sp and isinstance(sp[key], dict):
        cur = sp[key].get("value")
        if isinstance(cur, dict):
            cur["type"] = enum_type
            cur["value"] = value
            return
    sp[key] = {"id": None, "value": {"type": enum_type, "value": value}, "type": "EnumProperty"}


def _set_array_prop(sp: Dict[str, Any], key: str, array_type: str, values: List[str]):
    if key in sp and isinstance(sp[key], dict):
        val = sp[key].get("value")
        if isinstance(val, dict):
            val["values"] = list(values)
            return
    sp[key] = {
        "array_type": array_type,
        "id": None,
        "value": {"values": list(values)},
        "type": "ArrayProperty",
    }


def _set_fixed_point_hp(sp: Dict[str, Any], key: str, hp_val: int):
    scaled = int(max(1, hp_val) * 1000)
    if key in sp and isinstance(sp[key], dict):
        v = sp[key].get("value")
        if isinstance(v, dict) and isinstance(v.get("Value"), dict):
            v["Value"]["value"] = scaled
            return
        if isinstance(v, int):
            sp[key]["value"] = scaled
            return
    sp[key] = {
        "struct_type": "FixedPoint64",
        "struct_id": _to_guid(ZERO_GUID),
        "id": None,
        "value": {"Value": {"id": None, "value": scaled, "type": "Int64Property"}},
        "type": "StructProperty",
    }


def _parse_status_point_list(raw_list: Any) -> Dict[str, int]:
    out: Dict[str, int] = {}
    vals = raw_list.get("values", []) if isinstance(raw_list, dict) else []
    for item in vals:
        if not isinstance(item, dict):
            continue
        name = str(_val(item.get("StatusName"), ""))
        pts = int(_val(item.get("StatusPoint"), 0) or 0)
        if name:
            out[name] = pts
    return out


def _write_status_point_list(sp: Dict[str, Any], key: str, points: Dict[str, int]):
    entries = []
    for status_name, pt_val in points.items():
        if pt_val <= 0 and key not in sp:
            continue
        entries.append({
            "StatusName": {"id": None, "value": status_name, "type": "NameProperty"},
            "StatusPoint": {"id": None, "value": max(0, int(pt_val)), "type": "IntProperty"},
        })
    if key in sp and isinstance(sp[key], dict):
        v = sp[key].get("value")
        if isinstance(v, dict):
            v["values"] = entries
            return
    if entries:
        sp[key] = {
            "array_type": "StructProperty",
            "id": None,
            "value": {
                "prop_name": key,
                "prop_type": "StructProperty",
                "values": entries,
                "type_name": "PalGotStatusPointInfo",
                "id": _to_guid(ZERO_GUID),
            },
            "type": "ArrayProperty",
        }


def _extract_pal_from_save_param(
    uid: str,
    param_struct: Dict[str, Any],
    container: str,
    slot_index: int,
    owner_player_id: str,
    base_index: Optional[int] = None,
) -> Dict[str, Any]:
    sp = param_struct.get("SaveParameter", {}).get("value", param_struct)
    entity_id = str(_val(sp.get("CharacterID"), "SheepBall"))
    nickname = str(_val(sp.get("NickName"), "") or "")
    level = max(1, min(255, int(_val(sp.get("Level"), 1) or 1)))
    xp = int(_val(sp.get("Exp"), 0) or 0)
    rank = max(0, min(254, int(_val(sp.get("Rank"), 1) or 1) - 1))

    raw_gender = str(_val(sp.get("Gender"), ""))
    gender = "Male" if "Male" in raw_gender else ("Female" if "Female" in raw_gender else "Female")

    is_alpha = bool(_val(sp.get("IsBoss"), False)) or (
        entity_id.upper().startswith("BOSS_")
        and entity_id.lower() not in ("boss_kingwhale_otomo", "boss_worldtreedragon_otomo")
    )
    is_lucky = bool(_val(sp.get("IsRarePal"), False))
    is_awakened = bool(_val(sp.get("bIsAwakening"), _val(sp.get("IsAwakened"), False)))
    is_favorite = int(_val(sp.get("FavoriteIndex"), 0) or 0) > 0

    hp_raw = _val(sp.get("Hp"), {})
    hp_num = int(_val(hp_raw.get("Value"), 500000) if isinstance(hp_raw, dict) else (hp_raw or 500000))
    hp_val = max(1, hp_num // 1000 if hp_num > 10000 else hp_num)
    max_hp_raw = _val(sp.get("MaxHp"), {})
    max_hp_num = int(
        _val(max_hp_raw.get("Value"), hp_num) if isinstance(max_hp_raw, dict) else (max_hp_raw or hp_num)
    )
    max_hp = max(hp_val, max_hp_num // 1000 if max_hp_num > 10000 else max_hp_num)

    hunger = max(0, min(9999, int(float(_val(sp.get("FullStomach"), 100) or 100))))
    san = max(0, min(9999, int(float(_val(sp.get("SanityValue"), 100) or 100))))
    friendship = max(0, min(255, int(_val(sp.get("FriendshipPoint"), 50) or 50)))

    ivs = {
        "hp": max(0, min(255, int(_val(sp.get("Talent_HP"), 50) or 50))),
        "attack": max(0, min(255, int(_val(sp.get("Talent_Shot"), _val(sp.get("Talent_Melee"), 50)) or 50))),
        "defense": max(0, min(255, int(_val(sp.get("Talent_Defense"), 50) or 50))),
    }
    souls = {
        "hp": max(0, min(255, int(_val(sp.get("Rank_HP"), 0) or 0))),
        "attack": max(0, min(255, int(_val(sp.get("Rank_Attack"), 0) or 0))),
        "defense": max(0, min(255, int(_val(sp.get("Rank_Defence"), 0) or 0))),
        "workSpeed": max(0, min(255, int(_val(sp.get("Rank_CraftSpeed"), 0) or 0))),
    }

    passive_raw = _val(sp.get("PassiveSkillList"), {})
    passives = list(passive_raw.get("values", [])) if isinstance(passive_raw, dict) else []

    equip_raw = _val(sp.get("EquipWaza"), {})
    active_skills = list(equip_raw.get("values", [])) if isinstance(equip_raw, dict) else []

    master_raw = _val(sp.get("MasteredWaza"), {})
    learned_skills = list(master_raw.get("values", [])) if isinstance(master_raw, dict) else []

    work_overrides: Dict[str, int] = {}
    work_add_raw = _val(sp.get("GotWorkSuitabilityAddRankList"), {})
    work_entries = work_add_raw.get("values", []) if isinstance(work_add_raw, dict) else []
    catalog_meta = _load_pals_catalog_meta()
    base_meta = catalog_meta.get(entity_id.lower()) or (
        catalog_meta.get(entity_id[5:].lower()) if entity_id.upper().startswith("BOSS_") else None
    )
    base_work = base_meta.get("work", {}) if isinstance(base_meta, dict) else {}
    for entry in work_entries:
        if isinstance(entry, dict):
            w_type = str(_val(entry.get("WorkSuitability"), ""))
            rank_val = int(_val(entry.get("Rank"), 0) or 0)
            app_key = WORK_SUITABILITY_TO_APP.get(w_type)
            if app_key and rank_val > 0:
                work_overrides[app_key] = max(0, min(255, int(base_work.get(app_key, 0)) + rank_val))

    pal_obj: Dict[str, Any] = {
        "uid": uid,
        "entityId": entity_id,
        "nickname": nickname,
        "level": level,
        "xp": xp,
        "rank": rank,
        "gender": gender,
        "isAlpha": is_alpha,
        "isLucky": is_lucky,
        "isAwakened": is_awakened,
        "favorite": is_favorite,
        "hp": hp_val,
        "maxHp": max_hp,
        "hunger": hunger,
        "san": san,
        "friendship": friendship,
        "slotIndex": slot_index,
        "container": container,
        "ownerPlayerId": owner_player_id,
        "ivs": ivs,
        "souls": souls,
        "activeSkills": active_skills[:3],
        "learnedSkills": learned_skills,
        "passives": passives[:4],
        "workOverrides": work_overrides,
        "upsCollectionIds": [],
    }
    if base_index is not None:
        pal_obj["baseIndex"] = base_index
    return pal_obj


def _make_dummy_reader():
    from palworld_save_tools.archive import FArchiveReader
    from palworld_save_tools.paltypes import PALWORLD_TYPE_HINTS

    return FArchiveReader(b"", PALWORLD_TYPE_HINTS, {})


def _decode_item_slot(
    slot: Dict[str, Any],
    idx: int,
    warnings: Optional[List[str]] = None,
    container_label: Optional[str] = None,
) -> Optional[Dict[str, Any]]:
    from palworld_save_tools.rawdata import item_container_slots

    rd_prop = slot.get("RawData")
    if isinstance(rd_prop, dict):
        rd_val = rd_prop.get("value")
        if isinstance(rd_val, dict) and "item" in rd_val:
            slot_idx = int(rd_val.get("slot_index", idx))
            static_id = str(rd_val.get("item", {}).get("static_id", "") or "")
            count = int(rd_val.get("count", 0) or 0)
            if static_id and static_id != "None" and count > 0:
                return {"slotIndex": slot_idx, "itemId": static_id, "quantity": count, "_decoded": rd_val}
            return None
        rd_bytes = rd_val.get("values") if isinstance(rd_val, dict) else rd_val
        if isinstance(rd_bytes, (bytes, bytearray, list, tuple)) and len(rd_bytes) > 0:
            try:
                decoded = item_container_slots.decode_bytes(_make_dummy_reader(), rd_bytes)
                if isinstance(decoded, dict):
                    slot_idx = int(decoded.get("slot_index", idx))
                    static_id = str(decoded.get("item", {}).get("static_id", "") or "")
                    count = int(decoded.get("count", 0) or 0)
                    if static_id and static_id != "None" and count > 0:
                        return {"slotIndex": slot_idx, "itemId": static_id, "quantity": count, "_decoded": decoded}
                    return None
            except Exception as exc:
                if warnings is not None and len(warnings) < 50:
                    path_prefix = container_label or "ItemContainerSaveData"
                    warnings.append(f"{path_prefix}.Slots[{idx}].RawData decode failed: {exc}")

    # Legacy fallback (older Palworld ItemId/StackCount format)
    slot_idx = int(_val(slot.get("SlotIndex"), idx) if slot.get("SlotIndex") is not None else idx)
    item_id_struct = _val(slot.get("ItemId"), {})
    static_id = str(_val(item_id_struct.get("StaticId"), "") if isinstance(item_id_struct, dict) else "")
    stack_count = int(_val(slot.get("StackCount"), 0) or 0)
    if static_id and static_id != "None" and stack_count > 0:
        return {"slotIndex": slot_idx, "itemId": static_id, "quantity": stack_count}
    return None


def _read_item_container(
    item_containers: Dict[str, Dict[str, Any]],
    cid: str,
    warnings: Optional[List[str]] = None,
    container_label: Optional[str] = None,
) -> List[Dict[str, Any]]:
    if not cid or cid == ZERO_GUID:
        return []
    entry = item_containers.get(cid)
    if not entry:
        if warnings is not None and len(warnings) < 50:
            label = container_label or "ItemContainer"
            warnings.append(f"Missing {label} container ({cid}) in Level.sav ItemContainerSaveData.")
        return []
    slots = _get_array_values(entry.get("value", {}).get("Slots"))
    items_out: List[Dict[str, Any]] = []
    path_label = f"{container_label or 'ItemContainer'}[{cid[:8]}]"
    for idx, slot in enumerate(slots):
        if not isinstance(slot, dict):
            continue
        decoded = _decode_item_slot(slot, idx, warnings, path_label)
        if decoded:
            items_out.append({
                "slotIndex": decoded["slotIndex"],
                "itemId": decoded["itemId"],
                "quantity": decoded["quantity"],
            })
    return items_out


def _make_item_slot_struct(slot_index: int, static_id: str, qty: int, template_slot: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
    if template_slot:
        slot = copy.deepcopy(template_slot)
    else:
        slot = {
            "SlotIndex": {"id": None, "value": slot_index, "type": "IntProperty"},
            "ItemId": {
                "struct_type": "PalItemId",
                "struct_id": _to_guid(ZERO_GUID),
                "id": None,
                "value": {
                    "StaticId": {"id": None, "value": static_id, "type": "NameProperty"},
                    "DynamicId": {
                        "struct_type": "PalItemDynamicId",
                        "struct_id": _to_guid(ZERO_GUID),
                        "id": None,
                        "value": {
                            "CreatedWorldId": {"struct_type": "Guid", "struct_id": _to_guid(ZERO_GUID), "id": None, "value": _to_guid(ZERO_GUID), "type": "StructProperty"},
                            "LocalIdInCreatedWorld": {"struct_type": "Guid", "struct_id": _to_guid(ZERO_GUID), "id": None, "value": _to_guid(ZERO_GUID), "type": "StructProperty"},
                        },
                        "type": "StructProperty",
                    },
                },
                "type": "StructProperty",
            },
            "StackCount": {"id": None, "value": qty, "type": "IntProperty"},
            "RawData": {"array_type": "ByteProperty", "id": None, "value": {"values": []}, "type": "ArrayProperty"},
        }
    _set_prop(slot, "SlotIndex", "IntProperty", int(slot_index))
    _set_prop(slot, "StackCount", "IntProperty", max(0, int(qty)))
    item_id_val = slot.get("ItemId", {}).get("value", {})
    if isinstance(item_id_val, dict):
        old_id = str(_val(item_id_val.get("StaticId"), ""))
        _set_prop(item_id_val, "StaticId", "NameProperty", static_id or "None")
        if old_id != static_id and isinstance(item_id_val.get("DynamicId"), dict):
            dyn = item_id_val["DynamicId"].get("value", {})
            if isinstance(dyn, dict):
                if "CreatedWorldId" in dyn and isinstance(dyn["CreatedWorldId"], dict):
                    dyn["CreatedWorldId"]["value"] = _to_guid(ZERO_GUID)
                if "LocalIdInCreatedWorld" in dyn and isinstance(dyn["LocalIdInCreatedWorld"], dict):
                    dyn["LocalIdInCreatedWorld"]["value"] = _to_guid(ZERO_GUID)
    return slot


def _make_rawdata_item_slot(
    slot_index: int,
    static_id: str,
    qty: int,
    existing_slot: Optional[Dict[str, Any]] = None,
    template_slot: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    from palworld_save_tools.rawdata import item_container_slots

    slot = copy.deepcopy(existing_slot or template_slot) if (existing_slot or template_slot) else {
        "RawData": {"array_type": "ByteProperty", "id": None, "value": {"values": b""}, "type": "ArrayProperty"},
        "CustomVersionData": {"array_type": "ByteProperty", "id": None, "value": {"values": b""}, "type": "ArrayProperty"},
    }
    prev_decoded = None
    src_rd = (existing_slot or {}).get("RawData", {}).get("value", {})
    if isinstance(src_rd, dict):
        if "item" in src_rd:
            prev_decoded = copy.deepcopy(src_rd)
        elif isinstance(src_rd.get("values"), (bytes, bytearray, list, tuple)) and len(src_rd["values"]) > 0:
            try:
                prev_decoded = item_container_slots.decode_bytes(_make_dummy_reader(), src_rd["values"])
            except Exception:
                prev_decoded = None

    if isinstance(prev_decoded, dict) and prev_decoded.get("item", {}).get("static_id") == static_id:
        payload_dict = prev_decoded
        payload_dict["slot_index"] = int(slot_index)
        payload_dict["count"] = max(1, int(qty))
    else:
        trailing = list(prev_decoded.get("trailing_bytes", [0] * 20)) if isinstance(prev_decoded, dict) else [0] * 20
        if len(trailing) < 20:
            trailing = [0] * 20
        payload_dict = {
            "slot_index": int(slot_index),
            "count": max(1, int(qty)),
            "item": {
                "static_id": static_id,
                "dynamic_id": {
                    "created_world_id": _to_guid(ZERO_GUID),
                    "local_id_in_created_world": _to_guid(ZERO_GUID),
                },
            },
            "trailing_bytes": trailing,
        }

    encoded_bytes = item_container_slots.encode_bytes(payload_dict)
    rd_prop = slot.get("RawData")
    if isinstance(rd_prop, dict) and isinstance(rd_prop.get("value"), dict):
        if isinstance(rd_prop["value"].get("values"), (list, tuple)):
            rd_prop["value"]["values"] = [int(b) for b in encoded_bytes]
        else:
            rd_prop["value"]["values"] = encoded_bytes
    else:
        slot["RawData"] = {
            "array_type": "ByteProperty",
            "id": None,
            "value": {"values": encoded_bytes},
            "type": "ArrayProperty",
        }
    return slot


def _write_item_container(
    item_containers: Dict[str, Dict[str, Any]],
    cid: str,
    desired_slots: List[Dict[str, Any]],
):
    entry = item_containers.get(cid)
    if not entry:
        return
    slots_prop = entry.get("value", {}).get("Slots", {})
    slots_val = slots_prop.get("value") if isinstance(slots_prop, dict) else None
    if not isinstance(slots_val, dict) or not isinstance(slots_val.get("values"), list):
        return
    existing_list: List[Dict[str, Any]] = slots_val["values"]
    template_slot = next((s for s in existing_list if isinstance(s, dict)), None)

    uses_rawdata = any(
        isinstance(s, dict) and "RawData" in s and "ItemId" not in s
        for s in existing_list
    ) or (len(existing_list) == 0)

    desired_by_idx = {
        int(d.get("slotIndex", 0)): d
        for d in desired_slots
        if d and d.get("itemId") and int(d.get("quantity", 0)) > 0
    }

    if uses_rawdata:
        existing_by_idx: Dict[int, Dict[str, Any]] = {}
        for idx, s in enumerate(existing_list):
            if not isinstance(s, dict):
                continue
            dec = _decode_item_slot(s, idx)
            si = dec["slotIndex"] if dec else idx
            existing_by_idx[si] = s
        new_list: List[Dict[str, Any]] = []
        for si, d in sorted(desired_by_idx.items()):
            new_list.append(
                _make_rawdata_item_slot(
                    si,
                    str(d["itemId"]),
                    int(d["quantity"]),
                    existing_slot=existing_by_idx.get(si),
                    template_slot=template_slot,
                )
            )
        slots_val["values"] = new_list
        return

    by_idx: Dict[int, Dict[str, Any]] = {}
    for idx, s in enumerate(existing_list):
        if isinstance(s, dict):
            si = int(_val(s.get("SlotIndex"), idx) if s.get("SlotIndex") is not None else idx)
            by_idx[si] = s

    # Clear or update existing slots (legacy ItemId/StackCount)
    for si, slot in list(by_idx.items()):
        if si in desired_by_idx:
            d = desired_by_idx[si]
            updated = _make_item_slot_struct(si, str(d["itemId"]), int(d["quantity"]), slot)
            idx_in_list = existing_list.index(slot)
            existing_list[idx_in_list] = updated
        else:
            cleared = _make_item_slot_struct(si, "None", 0, slot)
            idx_in_list = existing_list.index(slot)
            existing_list[idx_in_list] = cleared

    # Append slots that didn't exist yet
    for si, d in sorted(desired_by_idx.items()):
        if si not in by_idx:
            existing_list.append(_make_item_slot_struct(si, str(d["itemId"]), int(d["quantity"]), template_slot))


def _looks_like_weapon_id(item_id: str) -> bool:
    low = item_id.lower()
    if any(
        tok in low
        for tok in (
            "blueprint", "ammo", "bullet", "arrow", "seed", "berries", "cake",
            "ore", "ingot", "wood", "stone", "skillcard", "skillunlock", "palsphere",
        )
    ):
        return False
    return any(
        tok in low
        for tok in (
            "rifle", "gun", "bow", "sword", "spear", "axe", "pickaxe", "launcher",
            "shotgun", "pistol", "crossbow", "bat", "club", "torch", "yakushimagun",
            "gatling", "throw", "grapple", "grappling", "fishingrod", "lance", "musket",
            "grenade", "cleaver", "baton", "wand", "staff", "katana", "laser",
            "plasma", "minigun", "flamethrower", "repairkit", "megaphone", "boomerang",
            "slingshot", "scythe", "hammer", "knife", "dagger", "revolver", "handgun",
            "assault", "sniper", "beam",
        )
    )


def _score_bag_container(items: List[Dict[str, Any]]) -> Tuple[int, int]:
    """Score a 42..60-slot container to prefer a player's active Common bag over a Guild/Storage chest."""
    score = 0
    for it in items:
        low = str(it.get("itemId", "")).lower()
        qty = int(it.get("quantity", 0) or 0)
        if low.startswith("palsphere"):
            score += 8
        elif "arrow" in low or "bullet" in low or low in ("money",):
            score += 6
        elif _looks_like_weapon_id(low) or any(t in low for t in ("armor", "helmet", "shield", "glider")):
            score += 5
        elif low.startswith(("blueprint_", "skillcard_", "expboost_", "elixir_", "lotus_", "treasureboxkey")):
            score += 3
        elif qty >= 500 and any(t in low for t in ("wood", "stone", "fiber", "ore", "ingot", "steel", "aicore", "chromium", "coal", "sulfur", "quartz", "crudeoil")):
            score -= 3
    return (score, len(items))


_FOOD_CATALOG_CACHE: Optional[set[str]] = None


def _load_catalog_food_ids() -> set[str]:
    """Load genuine Food/Consumable item IDs from bundled Palworld catalog JSON."""
    global _FOOD_CATALOG_CACHE
    if _FOOD_CATALOG_CACHE is not None:
        return _FOOD_CATALOG_CACHE
    ids: set[str] = set()
    candidates = [
        os.path.join(os.getcwd(), "public", "assets", "data", "items.json"),
        os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "public", "assets", "data", "items.json"),
        os.path.join(os.getcwd(), "src", "data", "generatedCatalog.json"),
    ]
    for path_cand in candidates:
        if not os.path.isfile(path_cand):
            continue
        try:
            with open(path_cand, "r", encoding="utf-8") as fh:
                data = json.load(fh)
            if isinstance(data, dict) and "items" in data and isinstance(data["items"], dict):
                items_dict = data["items"]
                for k, v in items_dict.items():
                    if not isinstance(v, dict):
                        continue
                    type_a = str(v.get("typeA", v.get("type_a", ""))).lower()
                    type_b = str(v.get("typeB", v.get("type_b", ""))).lower()
                    if "consume" in type_a or "food" in type_a or "food" in type_b:
                        ids.add(str(k).lower())
            elif isinstance(data, dict):
                for k, v in data.items():
                    if not isinstance(v, dict):
                        continue
                    group_val = str(v.get("group", "")).lower()
                    type_a = str(v.get("type_a", v.get("typeA", ""))).lower()
                    type_b = str(v.get("type_b", v.get("typeB", ""))).lower()
                    if group_val == "food" or type_a == "food" or "food" in type_b or (type_a == "consume" and (v.get("restore_satiety", 0) or v.get("restore_hp", 0))):
                        ids.add(str(k).lower())
            if ids:
                break
        except Exception as exc:
            print(f"[palworld_bridge] Warning: failed reading food catalog {path_cand}: {exc}", file=sys.stderr)
    _FOOD_CATALOG_CACHE = ids
    return ids


_RELIC_ENUM_TO_ID: Dict[str, str] = {
    "epalrelictype::capturepower": "capture_power",
    "epalrelictype::hungerreduction": "hunger_reduction",
    "epalrelictype::swimspeed": "swim_speed",
    "epalrelictype::fooddecayreduction": "food_decay_reduction",
    "epalrelictype::jumppower": "jump_power",
    "epalrelictype::gliderspeed": "glider_speed",
    "epalrelictype::climbspeed": "climb_speed",
    "epalrelictype::statusailmentresist": "status_ailment_resist",
    "epalrelictype::staminareduction": "stamina_reduction",
    "epalrelictype::spherehoming": "sphere_homing",
    "epalrelictype::expbonus": "exp_bonus",
    "epalrelictype::rainbowpassiverate": "rainbow_passive_rate",
    "epalrelictype::movespeed": "move_speed",
}

_ID_TO_RELIC_ENUM: Dict[str, str] = {
    "capture_power": "EPalRelicType::CapturePower",
    "hunger_reduction": "EPalRelicType::HungerReduction",
    "swim_speed": "EPalRelicType::SwimSpeed",
    "food_decay_reduction": "EPalRelicType::FoodDecayReduction",
    "jump_power": "EPalRelicType::JumpPower",
    "glider_speed": "EPalRelicType::GliderSpeed",
    "climb_speed": "EPalRelicType::ClimbSpeed",
    "status_ailment_resist": "EPalRelicType::StatusAilmentResist",
    "stamina_reduction": "EPalRelicType::StaminaReduction",
    "sphere_homing": "EPalRelicType::SphereHoming",
    "exp_bonus": "EPalRelicType::ExpBonus",
    "rainbow_passive_rate": "EPalRelicType::RainbowPassiveRate",
    "move_speed": "EPalRelicType::MoveSpeed",
}


def _relic_enum_to_id(raw_key: Any) -> str:
    s = str(_val(raw_key, "")).strip()
    low = s.lower()
    if low in _RELIC_ENUM_TO_ID:
        return _RELIC_ENUM_TO_ID[low]
    if "::" in low:
        suffix = low.split("::", 1)[1]
        for ek, ev in _RELIC_ENUM_TO_ID.items():
            if ek.endswith(f"::{suffix}"):
                return ev
    return low


_RELIC_DATA_CACHE: Optional[Dict[str, Dict[str, Any]]] = None


def _load_relic_data() -> Dict[str, Dict[str, Any]]:
    global _RELIC_DATA_CACHE
    if _RELIC_DATA_CACHE is not None:
        return _RELIC_DATA_CACHE
    out: Dict[str, Dict[str, Any]] = {}
    for root in (
        os.path.join(os.getcwd(), "public", "assets", "data"),
        os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "public", "assets", "data"),
    ):
        p = os.path.join(root, "relic_data.json")
        if os.path.isfile(p):
            try:
                with open(p, "r", encoding="utf-8") as fh:
                    raw = json.load(fh)
                if isinstance(raw, dict):
                    out = raw
                    break
            except Exception:
                pass
    _RELIC_DATA_CACHE = out
    return out


def _relic_count_to_rank(relic_id: str, count: int) -> int:
    c = max(0, int(count or 0))
    info = _load_relic_data().get(relic_id)
    if not isinstance(info, dict):
        return c
    per_rank = info.get("per_rank")
    if not isinstance(per_rank, list) or not per_rank:
        return c
    acc = 0
    rank = 0
    for step in per_rank:
        acc += int(step or 1)
        if c >= acc:
            rank += 1
        else:
            break
    return rank


def _relic_rank_to_count(relic_id: str, rank: int) -> int:
    r = max(0, int(rank or 0))
    info = _load_relic_data().get(relic_id)
    if not isinstance(info, dict):
        return r
    per_rank = info.get("per_rank")
    if not isinstance(per_rank, list) or not per_rank:
        return r
    return sum(int(x or 1) for x in per_rank[:r])


_BOSS_REWARD_CACHE: Optional[Tuple[Dict[str, str], Dict[str, List[str]], Dict[str, str]]] = None


def _load_boss_reward_maps() -> Tuple[Dict[str, str], Dict[str, List[str]], Dict[str, str]]:
    """Map NormalBossDefeatFlag spawner_ids <-> BossDefeatReward_* item IDs using bundled JSON."""
    global _BOSS_REWARD_CACHE
    if _BOSS_REWARD_CACHE is not None:
        return _BOSS_REWARD_CACHE

    spawner_to_reward: Dict[str, str] = {}
    reward_to_spawners: Dict[str, List[str]] = {}
    reward_lower_to_id: Dict[str, str] = {}

    base_roots = [
        os.path.join(os.getcwd(), "public", "assets", "data"),
        os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "public", "assets", "data"),
    ]
    data_dir = next((p for p in base_roots if os.path.isdir(p)), "")
    if data_dir:
        items_path = os.path.join(data_dir, "items.json")
        bosses_path = os.path.join(data_dir, "bosses.json")
        try:
            if os.path.isfile(items_path):
                with open(items_path, "r", encoding="utf-8") as fh:
                    items_data = json.load(fh)
                if isinstance(items_data, dict):
                    for k in items_data.keys():
                        if str(k).startswith("BossDefeatReward_"):
                            reward_lower_to_id[str(k).lower()] = str(k)
            if os.path.isfile(bosses_path) and reward_lower_to_id:
                with open(bosses_path, "r", encoding="utf-8") as fh:
                    bosses_data = json.load(fh)
                entries = bosses_data.values() if isinstance(bosses_data, dict) else (bosses_data if isinstance(bosses_data, list) else [])
                for entry in entries:
                    if not isinstance(entry, dict):
                        continue
                    sp_id = str(entry.get("spawner_id", "")).strip()
                    char_id = str(entry.get("character_id", "")).strip()
                    if not sp_id or not char_id or char_id.lower() == "none":
                        continue
                    base_name = char_id[5:] if char_id.lower().startswith("boss_") else char_id
                    canon = reward_lower_to_id.get(f"bossdefeatreward_{base_name}".lower())
                    if canon:
                        spawner_to_reward[sp_id] = canon
                        lst = reward_to_spawners.setdefault(canon, [])
                        if sp_id not in lst:
                            lst.append(sp_id)
        except Exception as exc:
            print(f"[palworld_bridge] Warning: failed reading boss reward maps: {exc}", file=sys.stderr)

    _BOSS_REWARD_CACHE = (spawner_to_reward, reward_to_spawners, reward_lower_to_id)
    return _BOSS_REWARD_CACHE


def _read_bounty_tokens_from_record(rec_dict: Dict[str, Any]) -> Tuple[List[str], List[str], List[str]]:
    """Extract owned BossDefeatReward_* tokens, raw true flags, and toggleable token IDs from RecordData."""
    spawner_to_reward, reward_to_spawners, reward_lower_to_id = _load_boss_reward_maps()
    flag_prop = rec_dict.get("NormalBossDefeatFlag") if isinstance(rec_dict, dict) else None
    flag_entries = flag_prop.get("value", []) if isinstance(flag_prop, dict) else []

    owned_tokens: set[str] = set()
    true_flags: List[str] = []
    if isinstance(flag_entries, list):
        for entry in flag_entries:
            if not isinstance(entry, dict):
                continue
            fkey = str(_val(entry.get("key"), "")).strip()
            fval = bool(_val(entry.get("value"), False))
            if not fkey or not fval:
                continue
            true_flags.append(fkey)
            reward_id = spawner_to_reward.get(fkey)
            if not reward_id:
                low_k = fkey.lower()
                for marker in ("_boss_", "_fboss_"):
                    if marker in low_k:
                        suffix = fkey[low_k.rfind(marker) + len(marker):]
                        reward_id = reward_lower_to_id.get(f"bossdefeatreward_{suffix}".lower())
                        if reward_id:
                            break
            if reward_id:
                owned_tokens.add(reward_id)

    toggleable_ids = sorted(reward_to_spawners.keys())
    return sorted(owned_tokens), sorted(set(true_flags)), toggleable_ids


def _looks_like_food_pouch(items: List[Dict[str, Any]], slot_num: int = 5) -> bool:
    """Detect player Food Pouch containers using bundled item catalog first, then safe fallback tokens."""
    if not items:
        return slot_num == 5
    chest_blockers = (
        "money", "stone", "ore", "bait", "treasure", "blueprint", "expboost",
        "palegg", "crudeoil", "dogcoin", "worksuitability", "arrow", "bullet",
        "palsphere", "pan", "lotus", "skillcard", "cement", "palupgrade",
        "wood", "fiber", "ingot", "copper", "coal", "sulfur", "quartz",
    )
    food_toks = (
        "bakedmeat", "salad", "pizza", "burger", "jambun", "toast", "grilled",
        "stew", "omelet", "pancake", "chowder", "cheese", "dumpling", "minestrone",
        "marinated", "curry", "ramen", "carbonara", "bolognese", "roast", "cottoncandy",
        "berries", "meat_", "meatand", "honey", "milk", "egg", "bread", "cake", "mushroom",
        "lettuce", "tomato", "wheat", "flour", "apple", "potato", "carrot", "onion",
        "herbs", "soup", "skewer", "fried", "boil", "sashimi", "springroll", "sushi",
        "tempura", "noodle", "pie", "cookie", "jam", "juice", "tea", "coffee",
    )
    catalog_foods = _load_catalog_food_ids()
    for it in items:
        low = str(it.get("itemId", "")).lower()
        if not low:
            continue
        if any(b in low for b in chest_blockers):
            return False
        if catalog_foods and low in catalog_foods:
            continue
        if not any(f in low for f in food_toks):
            return False
    return True


def _extract_object_container_ids(wsd: Dict[str, Any], item_containers: Dict[str, Dict[str, Any]]) -> set[str]:
    """Identify all ItemContainerSaveData GUIDs owned by MapObjects (chests, feed boxes, workbenches, guilds) via 16-byte binary scan."""
    import struct

    if not item_containers:
        return set()

    sig_to_cid: Dict[bytes, str] = {}
    for cid in item_containers:
        try:
            u = uuid.UUID(cid)
        except Exception:
            continue
        sig_to_cid[u.bytes] = cid
        sig_to_cid[u.bytes_le] = cid
        a, b, c, d = struct.unpack(">IIII", u.bytes)
        sig_to_cid[struct.pack("<IIII", a, b, c, d)] = cid

    excluded: set[str] = set()

    def scan(obj: Any) -> None:
        if isinstance(obj, (bytes, bytearray)) or (
            isinstance(obj, tuple) and len(obj) >= 16 and isinstance(obj[0], int)
        ):
            raw_b = obj if isinstance(obj, (bytes, bytearray)) else bytes(obj)
            mv = memoryview(raw_b)
            n = len(mv)
            if n >= 16:
                for i in range(0, n - 15):
                    hit = sig_to_cid.get(bytes(mv[i:i + 16]))
                    if hit:
                        excluded.add(hit)
        elif isinstance(obj, dict):
            for v in obj.values():
                scan(v)
        elif isinstance(obj, list):
            for v in obj:
                scan(v)

    for key in (
        "MapObjectSaveData",
        "MapObjectSpawnerInStageSaveData",
        "WorkSaveData",
        "GuildExtraSaveDataMap",
        "SupplySaveData",
        "DynamicItemSaveData",
    ):
        if key in wsd:
            scan(wsd.get(key))

    return excluded


def _decode_groups(wsd: Dict[str, Any], warnings: List[str]) -> Tuple[List[Dict[str, Any]], Dict[str, Dict[str, Any]]]:
    from palworld_save_tools.rawdata import group as group_raw

    decoded_guilds: List[Dict[str, Any]] = []
    guild_by_id: Dict[str, Dict[str, Any]] = {}
    reader = _make_dummy_reader()
    for entry in _get_array_values(wsd.get("GroupSaveDataMap")):
        if not isinstance(entry, dict):
            continue
        gid = _uuid_str(entry.get("key"))
        val = entry.get("value", {})
        gtype = str(_val(val.get("GroupType"), ""))
        rd_val = val.get("RawData", {}).get("value", {})
        if isinstance(rd_val, dict) and "values" in rd_val:
            raw_bytes = rd_val["values"]
        elif isinstance(rd_val, dict):
            raw_bytes = None
            dec = rd_val
        else:
            raw_bytes = None
            dec = None

        if raw_bytes is not None:
            try:
                dec = group_raw.decode_bytes(reader, raw_bytes, gtype)
            except Exception as exc:
                warnings.append(f"GroupSaveDataMap[{gid}] ({gtype}) decode failed: {exc}")
                dec = None
        if isinstance(dec, dict):
            rec = {"groupId": gid, "groupType": gtype, **dec}
            decoded_guilds.append(rec)
            if gid:
                guild_by_id[gid] = rec
    return decoded_guilds, guild_by_id


def _infer_containers_for_level_only(
    players_list: List[Dict[str, Any]],
    item_containers: Dict[str, Dict[str, Any]],
    existing_item_cids_by_player: Dict[str, Dict[str, str]],
    warnings: List[str],
    object_container_ids: Optional[set[str]] = None,
) -> Dict[str, Dict[str, str]]:
    """
    When Players/*.sav is absent alongside Level.sav, exclude world MapObject containers
    (storage chests, Feed Boxes, workbenches, guild chests) and cluster the remaining
    player-owned containers by ItemContainerSaveData creation proximity to match every player cleanly.
    """
    inferred_by_player: Dict[str, Dict[str, str]] = {}
    need_inference = [p for p in players_list if not any(existing_item_cids_by_player.get(p["id"], {}).values())]
    if not need_inference:
        return inferred_by_player

    already_claimed = {
        cid
        for cids in existing_item_cids_by_player.values()
        for cid in cids.values()
        if cid
    }
    excluded = (object_container_ids or set()) | already_claimed

    common_slot_nums = (42, 45, 48, 51, 54, 57, 60)
    tagged: List[Tuple[int, str, str, int, int, int]] = []  # (ics_idx, role, cid, score, slot_num, pop)

    for ics_idx, (cid, entry) in enumerate(item_containers.items()):
        if cid in excluded:
            continue
        val = entry.get("value", {})
        slot_num = int(_val(val.get("SlotNum"), 0) or 0)
        if slot_num not in (42, 45, 48, 51, 54, 57, 60, 230, 240, 250, 260, 300, 9, 6, 5, 4, 3, 2):
            continue
        items = _read_item_container(item_containers, cid)
        pop = len(items)
        if slot_num in common_slot_nums:
            bag_score, _ = _score_bag_container(items)
            tagged.append((ics_idx, "common", cid, bag_score, slot_num, pop))
        elif slot_num >= 230:
            tagged.append((ics_idx, "essential", cid, pop, slot_num, pop))
        elif slot_num == 9:
            tagged.append((ics_idx, "armor", cid, pop, slot_num, pop))
        elif slot_num == 6:
            if pop == 0 or all(_looks_like_weapon_id(it["itemId"]) for it in items):
                tagged.append((ics_idx, "weapon", cid, pop, slot_num, pop))
        elif slot_num in (2, 3, 4, 5) and _looks_like_food_pouch(items, slot_num):
            # Ignore populated 2..4 supply chests unless genuinely food; allow empty SlotNum==5 player FoodEquip pouch
            if pop > 0 or slot_num == 5:
                tagged.append((ics_idx, "food", cid, pop, slot_num, pop))

    # Group player containers into contiguous creation clusters (all 5 player containers sit within <= 16 indices)
    clusters: List[Dict[str, Any]] = []
    for ics_idx, role, cid, score, slot_num, pop in tagged:
        placed = False
        for cl in reversed(clusters):
            if ics_idx - cl["last_idx"] <= 16 and role not in cl["roles"]:
                cl["roles"][role] = cid
                cl["meta"][role] = (score, slot_num, pop)
                cl["last_idx"] = ics_idx
                placed = True
                break
        if not placed:
            clusters.append({
                "start_idx": ics_idx,
                "last_idx": ics_idx,
                "roles": {role: cid},
                "meta": {role: (score, slot_num, pop)},
            })

    # Keep genuine player clusters (must contain at least common or essential)
    player_clusters = [c for c in clusters if "common" in c["roles"] or "essential" in c["roles"]]

    def _cluster_rank(cl: Dict[str, Any]) -> Tuple[int, int, int, int]:
        meta = cl["meta"]
        ess_pop = meta.get("essential", (0, 0, 0))[2]
        com_score, com_slots, com_pop = meta.get("common", (0, 42, 0))
        arm_pop = meta.get("armor", (0, 0, 0))[2]
        wpn_pop = meta.get("weapon", (0, 0, 0))[2]
        food_pop = meta.get("food", (0, 0, 0))[2]
        prog = ess_pop * 10 + max(0, com_slots - 42) * 3 + (arm_pop + wpn_pop + food_pop) * 4 + com_score
        return (-prog, -(com_pop + ess_pop), cl["start_idx"], len(cl["roles"]))

    if len(player_clusters) >= len(need_inference):
        player_clusters.sort(key=_cluster_rank)
        need_sorted = sorted(need_inference, key=lambda p: (-int(p.get("level", 1)), -int(p.get("xp", 0)), p["id"]))
        for idx, pl in enumerate(need_sorted):
            if idx < len(player_clusters):
                inferred_by_player[pl["id"]] = dict(player_clusters[idx]["roles"])
        return inferred_by_player

    # Fallback role-by-role ranking if cluster structure is split/incomplete
    by_role: Dict[str, List[Tuple[int, int, int, str]]] = {r: [] for r in ("common", "essential", "armor", "weapon", "food")}
    for ics_idx, role, cid, score, slot_num, pop in tagged:
        by_role[role].append((score, pop, slot_num, cid))
    for role in by_role:
        if role == "common":
            by_role[role].sort(key=lambda x: (-x[2], -x[0], -x[1], x[3]))
        else:
            by_role[role].sort(key=lambda x: (-x[1], -x[2], x[3]))

    need_sorted = sorted(need_inference, key=lambda p: (-int(p.get("level", 1)), -int(p.get("xp", 0)), p["id"]))
    for idx, pl in enumerate(need_sorted):
        cids: Dict[str, str] = {}
        for role in ("common", "essential", "armor", "weapon", "food"):
            if idx < len(by_role[role]):
                cids[role] = by_role[role][idx][3]
        inferred_by_player[pl["id"]] = cids

    return inferred_by_player


def _build_player_item_views(
    item_containers: Dict[str, Dict[str, Any]],
    item_cids: Dict[str, str],
    warnings: Optional[List[str]] = None,
    owner_label: str = "",
) -> Tuple[List[Dict[str, Any]], List[Dict[str, Any]], Dict[str, Any]]:
    sfx = f" for {owner_label}" if owner_label else ""
    inv_items = _read_item_container(item_containers, item_cids.get("common", ""), warnings, f"CommonBag{sfx}") if item_cids.get("common") else []
    key_items = _read_item_container(item_containers, item_cids.get("essential", ""), warnings, f"EssentialKeyItems{sfx}") if item_cids.get("essential") else []

    weapon_items = _read_item_container(item_containers, item_cids["weapon"], warnings, f"WeaponLoadout{sfx}") if item_cids.get("weapon") else []
    max_w_idx = max([int(w.get("slotIndex", 0)) for w in weapon_items] + [3])
    weapons_arr: List[Optional[str]] = [None] * max(4, min(12, max_w_idx + 1))
    for w in weapon_items:
        si = int(w.get("slotIndex", 0))
        if 0 <= si < len(weapons_arr):
            weapons_arr[si] = w["itemId"]

    food_items = _read_item_container(item_containers, item_cids["food"], warnings, f"FoodEquip{sfx}") if item_cids.get("food") else []
    max_f_idx = max([int(f.get("slotIndex", 0)) for f in food_items] + [4])
    food_arr: List[Optional[Dict[str, Any]]] = [None] * max(5, min(10, max_f_idx + 1))
    for f_item in food_items:
        si = int(f_item.get("slotIndex", 0))
        if 0 <= si < len(food_arr):
            food_arr[si] = f_item

    armor_map = (
        {a["slotIndex"]: a["itemId"] for a in _read_item_container(item_containers, item_cids["armor"], warnings, f"EquipArmor{sfx}")}
        if item_cids.get("armor")
        else {}
    )
    accessories_arr: List[Optional[str]] = [
        armor_map.get(2),
        armor_map.get(3),
        armor_map.get(6),
        armor_map.get(7),
    ]
    equipment = {
        "weapons": weapons_arr,
        "accessories": accessories_arr,
        "food": food_arr,
        "head": armor_map.get(0),
        "body": armor_map.get(1),
        "shield": armor_map.get(4),
        "glider": armor_map.get(5),
        "sphereModule": armor_map.get(8),
    }
    return inv_items, key_items, equipment


def _sanitize_base_name(raw_name: Any, idx: int) -> str:
    text = str(raw_name or "").strip()
    if not text or "テンプレート" in text or _CJK_RE.search(text):
        return f"Base #{idx + 1}"
    return text


def _list_player_sav_files(players_dir: str) -> List[str]:
    if not os.path.isdir(players_dir):
        return []
    skip_names = {"localdata.sav", "level.sav", "levelmeta.sav", "worldoption.sav", "globalpalstorage.sav"}
    out: List[str] = []
    for fname in sorted(os.listdir(players_dir)):
        low = fname.lower()
        if not low.endswith(".sav") or low.endswith("_dps.sav") or low in skip_names:
            continue
        full = os.path.join(players_dir, fname)
        if os.path.isfile(full):
            out.append(full)
    return out


def _parse_world_folder(save_dir: str, platform: str = "steam", gps_override: Optional[str] = None) -> Dict[str, Any]:
    level_sav = os.path.join(save_dir, "Level.sav")
    if not os.path.isfile(level_sav):
        raise FileNotFoundError(f"Level.sav not found inside {save_dir}")

    file_diagnostics: List[Dict[str, Any]] = []
    warnings: List[str] = []

    gvas, _, level_meta = _load_gvas_with_meta(level_sav)
    level_meta["relativePath"] = "Level.sav"
    file_diagnostics.append(level_meta)

    for extra_name in ("LevelMeta.sav", "WorldOption.sav", "LocalData.sav"):
        extra_path = os.path.join(save_dir, extra_name)
        if os.path.isfile(extra_path):
            file_diagnostics.append(_inspect_file_diagnostic(extra_path, extra_name))

    wsd = gvas.properties.get("worldSaveData", {}).get("value", {})

    # Index CharacterContainerSaveData (using _get_array_values!)
    char_containers = _get_array_values(wsd.get("CharacterContainerSaveData"))
    container_slots: Dict[str, Dict[str, int]] = {}
    container_slot_nums: Dict[str, int] = {}
    for entry in char_containers:
        if not isinstance(entry, dict):
            continue
        cid = _uuid_str(entry.get("key", {}).get("ID"))
        val = entry.get("value", {})
        slots = _get_array_values(val.get("Slots"))
        container_slot_nums[cid] = int(_val(val.get("SlotNum"), len(slots)) or len(slots))
        slot_map: Dict[str, int] = {}
        for idx, slot in enumerate(slots):
            raw_data = _val(slot.get("RawData"), {}) if isinstance(slot, dict) else {}
            inst_id = _uuid_str(raw_data.get("instance_id") if isinstance(raw_data, dict) else None)
            if inst_id and inst_id != ZERO_GUID:
                s_idx = int(_val(slot.get("SlotIndex"), idx)) if isinstance(slot, dict) else idx
                slot_map[inst_id] = s_idx
        container_slots[cid] = slot_map

    # Index ItemContainerSaveData & count non-empty containers
    item_containers_raw = _get_array_values(wsd.get("ItemContainerSaveData"))
    item_containers: Dict[str, Dict[str, Any]] = {}
    non_empty_item_containers = 0
    for entry in item_containers_raw:
        if not isinstance(entry, dict):
            continue
        cid = _uuid_str(entry.get("key", {}).get("ID"))
        if cid:
            item_containers[cid] = entry
            slots = _get_array_values(entry.get("value", {}).get("Slots"))
            if any(_decode_item_slot(s, idx) is not None for idx, s in enumerate(slots) if isinstance(s, dict)):
                non_empty_item_containers += 1

    # Decode GroupSaveDataMap (Guilds + member names)
    decoded_groups, _ = _decode_groups(wsd, warnings)
    guild_records = [g for g in decoded_groups if "Guild" in str(g.get("groupType")) or g.get("players")]
    guild_player_names: Dict[str, str] = {}
    guild_by_player: Dict[str, Dict[str, Any]] = {}
    for gr in guild_records:
        for gp in gr.get("players", []):
            puid = _uuid_str(gp.get("player_uid"))
            pname = str(gp.get("player_info", {}).get("player_name") or "").strip()
            if puid:
                if pname:
                    guild_player_names[puid] = pname
                guild_by_player[puid] = gr

    # Extract GuildExtraSaveDataMap (Guild Chest container ID + Lab Research progress)
    guild_extra_by_id: Dict[str, Dict[str, Any]] = {}
    for ge in _get_array_values(wsd.get("GuildExtraSaveDataMap")):
        if not isinstance(ge, dict):
            continue
        ge_id = _uuid_str(ge.get("key"))
        ge_val = ge.get("value", {}) if isinstance(ge.get("value"), dict) else {}
        if not ge_id:
            continue
        chest_cid = ""
        gis = ge_val.get("GuildItemStorage")
        if isinstance(gis, dict):
            gis_rd = _val(gis.get("value", {}).get("RawData") if isinstance(gis.get("value"), dict) else gis.get("RawData"), {})
            if isinstance(gis_rd, dict):
                chest_cid = _uuid_str(gis_rd.get("container_id"))
        lab_list: List[Dict[str, Any]] = []
        lab_obj = ge_val.get("Lab")
        if isinstance(lab_obj, dict):
            lab_rd = _val(lab_obj.get("value", {}).get("RawData") if isinstance(lab_obj.get("value"), dict) else lab_obj.get("RawData"), {})
            if isinstance(lab_rd, dict):
                for ri in lab_rd.get("research_info", []) or []:
                    if isinstance(ri, dict) and ri.get("research_id"):
                        lab_list.append({
                            "researchId": str(ri.get("research_id")),
                            "workAmount": float(ri.get("work_amount") or 0.0),
                        })
        guild_extra_by_id[ge_id] = {
            "chestCid": chest_cid,
            "labResearch": lab_list,
        }

    # Index MapObjectSaveData storage containers grouped by base_camp_id_belong_to
    base_storage_map: Dict[str, List[Dict[str, Any]]] = {}
    ignored_storage_keys = {"none", "empty", "treasurebox", "palegg", "commondropitem"}
    for mo in _get_array_values(wsd.get("MapObjectSaveData")):
        if not isinstance(mo, dict):
            continue
        mo_val = mo.get("value", {}) if isinstance(mo.get("value"), dict) else mo
        if not isinstance(mo_val, dict):
            continue
        model = mo_val.get("Model")
        if not isinstance(model, dict):
            continue
        model_val = model.get("value", {}) if isinstance(model.get("value"), dict) else model
        model_rd = _val(model_val.get("RawData"), {}) if isinstance(model_val, dict) else {}
        if not isinstance(model_rd, dict):
            continue
        base_uuid = _uuid_str(model_rd.get("base_camp_id_belong_to"))
        if not base_uuid or base_uuid == ZERO_GUID:
            continue
        obj_id = str(model_rd.get("map_object_id") or _val(mo_val.get("MapObjectId")) or "Storage").strip()
        if obj_id.lower() in ignored_storage_keys:
            continue
        concrete = mo_val.get("ConcreteModel")
        if not isinstance(concrete, dict):
            continue
        c_val = concrete.get("value", {}) if isinstance(concrete.get("value"), dict) else concrete
        mod_map = _get_array_values(c_val.get("ModuleMap")) if isinstance(c_val, dict) else []
        for me in mod_map:
            if not isinstance(me, dict):
                continue
            mkey = str(me.get("key") or "")
            if "itemcontainer" not in mkey.lower():
                continue
            m_val = me.get("value", {}) if isinstance(me.get("value"), dict) else {}
            m_rd = _val(m_val.get("RawData"), {}) if isinstance(m_val, dict) else {}
            if not isinstance(m_rd, dict):
                continue
            scid = _uuid_str(m_rd.get("target_container_id"))
            if scid and scid in item_containers:
                c_slots = _read_item_container(item_containers, scid, warnings, f"BaseStorage_{obj_id}")
                base_storage_map.setdefault(base_uuid, []).append({
                    "id": scid,
                    "key": obj_id,
                    "label": obj_id.replace("_", " "),
                    "slotCount": int(container_slot_nums.get(scid, max(len(c_slots), 24))),
                    "slots": c_slots,
                })

    # Parse ALL Base Camps (strict English sanitization, no CJK template leaks)
    base_container_to_index: Dict[str, int] = {}
    base_camps = _get_array_values(wsd.get("BaseCampSaveData"))
    base_entries = []
    guild_base_map: Dict[str, List[Dict[str, Any]]] = {}
    for idx, bc in enumerate(base_camps):
        if not isinstance(bc, dict):
            continue
        bc_key_uid = _uuid_str(bc.get("key"))
        bc_val = bc.get("value", {})
        raw_bc = _val(bc_val.get("RawData"), {})
        raw_name = (raw_bc.get("name") if isinstance(raw_bc, dict) else None) or ""
        bc_name = _sanitize_base_name(raw_name, idx)
        bc_id_uid = bc_key_uid or (_uuid_str(raw_bc.get("id")) if isinstance(raw_bc, dict) else "")
        trans = raw_bc.get("transform", {}).get("translation", {}) if isinstance(raw_bc, dict) else {}
        unreal_x = float(trans.get("x", 0.0) or 0.0)
        unreal_y = float(trans.get("y", 0.0) or 0.0)
        unreal_z = float(trans.get("z", 0.0) or 0.0)
        coord_x = round(unreal_x / 100.0)
        coord_y = round(unreal_y / 100.0)
        map_x = round((unreal_y - 157664.0) / 459.0)
        map_y = round((unreal_x + 123888.0) / 459.0)
        group_owner_id = _uuid_str(raw_bc.get("group_id_belong_to")) if isinstance(raw_bc, dict) else ""
        worker_cid = _uuid_str(
            _val(bc_val.get("WorkerDirector", {}).get("value", {}).get("RawData", {}), {}).get("container_id")
            if isinstance(bc_val.get("WorkerDirector"), dict)
            else None
        )
        if worker_cid:
            base_container_to_index[worker_cid] = idx + 1
        worker_slots = max(20, container_slot_nums.get(worker_cid, 20)) if worker_cid else 20
        owner_guild = next((gr for gr in guild_records if gr.get("groupId") == group_owner_id), None)
        bc_level = int(owner_guild.get("base_camp_level") or 25) if owner_guild else 25
        base_obj = {
            "id": f"base-{idx + 1}",
            "baseId": bc_id_uid,
            "name": bc_name,
            "region": "World Base",
            "coordX": coord_x,
            "coordY": coord_y,
            "unrealX": round(unreal_x, 1),
            "unrealY": round(unreal_y, 1),
            "unrealZ": round(unreal_z, 1),
            "mapX": map_x,
            "mapY": map_y,
            "workerSlots": worker_slots,
            "level": bc_level,
            "storageContainers": base_storage_map.get(bc_id_uid, []),
        }
        base_entries.append(base_obj)
        if group_owner_id:
            guild_base_map.setdefault(group_owner_id, []).append(base_obj)

    primary_guild = guild_records[0] if guild_records else None
    raw_guild_name = str(primary_guild.get("guild_name") or "").strip() if primary_guild else ""
    primary_guild_name = (
        raw_guild_name
        if raw_guild_name and not _CJK_RE.search(raw_guild_name)
        else "World Guild"
    )
    admin_uid = _uuid_str(primary_guild.get("admin_player_uid")) if primary_guild else ""
    guilds_out: List[Dict[str, Any]] = []
    if guild_records:
        for g_idx, gr in enumerate(guild_records):
            gid = gr.get("groupId") or f"guild-{g_idx + 1}"
            rname = str(gr.get("guild_name") or "").strip()
            gname = rname if rname and not _CJK_RE.search(rname) else (f"Guild #{g_idx + 1}" if g_idx > 0 else "World Guild")
            g_admin = _uuid_str(gr.get("admin_player_uid"))
            g_members = [
                {
                    "playerUid": _uuid_str(gp.get("player_uid")),
                    "name": str(gp.get("player_info", {}).get("player_name") or "Player").strip(),
                    "lastOnline": int(gp.get("player_info", {}).get("last_online_real_time") or 0),
                }
                for gp in gr.get("players", [])
                if _uuid_str(gp.get("player_uid"))
            ]
            member_count = len(g_members) or len(gr.get("individual_character_handle_ids", []) or []) or (1 if g_idx == 0 else 0)
            g_bases = guild_base_map.get(gid) or (base_entries if g_idx == 0 else [])
            g_extra = guild_extra_by_id.get(gid, {})
            chest_cid = g_extra.get("chestCid") or ""
            chest_slots = _read_item_container(item_containers, chest_cid, warnings, "GuildChest") if (chest_cid and chest_cid in item_containers) else []
            chest_slot_num = int(container_slot_nums.get(chest_cid, max(len(chest_slots), 54))) if chest_cid else 54
            guilds_out.append({
                "id": gid,
                "name": gname,
                "adminPlayerUid": g_admin or (g_members[0]["playerUid"] if g_members else ""),
                "leaderName": guild_player_names.get(g_admin, g_members[0]["name"] if g_members else "Player"),
                "memberCount": member_count,
                "baseCampLevel": int(gr.get("base_camp_level") or 0) or None,
                "guildChestContainerId": chest_cid or None,
                "guildChestSlotCount": chest_slot_num,
                "guildChest": chest_slots,
                "labResearch": g_extra.get("labResearch", []),
                "members": g_members,
                "bases": g_bases,
            })
    else:
        guilds_out.append({
            "id": "guild-1",
            "name": primary_guild_name,
            "leaderName": guild_player_names.get(admin_uid, "Player"),
            "memberCount": 1,
            "guildChestContainerId": None,
            "guildChestSlotCount": 54,
            "guildChest": [],
            "labResearch": [],
            "bases": base_entries,
        })

    # Index CharacterSaveParameterMap
    char_map = _get_array_values(wsd.get("CharacterSaveParameterMap"))
    char_by_uid: Dict[str, Dict[str, Any]] = {}
    level_player_entries: Dict[str, Tuple[str, Dict[str, Any]]] = {}  # player_uid -> (inst_id, raw_obj)
    for entry in char_map:
        if not isinstance(entry, dict):
            continue
        inst_id = _uuid_str(entry.get("key", {}).get("InstanceId"))
        p_uid_key = _uuid_str(entry.get("key", {}).get("PlayerUId"))
        val = entry.get("value", {}).get("RawData", {}).get("value", {})
        if inst_id and isinstance(val, dict):
            char_by_uid[inst_id] = val
            sp = val.get("object", {}).get("SaveParameter", {}).get("value", {})
            if isinstance(sp, dict) and _val(sp.get("IsPlayer"), False):
                if p_uid_key and p_uid_key != ZERO_GUID:
                    level_player_entries[p_uid_key] = (inst_id, val)

    # Parse Players/*.sav (case-insensitive extension, excluding *_dps.sav and root .savs)
    players_dir = os.path.join(save_dir, "Players")
    player_files = _list_player_sav_files(players_dir)

    players_out: List[Dict[str, Any]] = []
    party_container_ids: Dict[str, str] = {}
    palbox_container_ids: Dict[str, str] = {}
    dim_container_ids: Dict[str, str] = {}
    item_cids_by_player: Dict[str, Dict[str, str]] = {}
    seen_player_uids: set[str] = set()
    players_from_sav_count = 0

    # Authentic effigy keys matching bundled public/assets/data/relic_data.json
    effigy_keys = [
        "capture_power", "hunger_reduction", "swim_speed", "food_decay_reduction",
        "jump_power", "glider_speed", "climb_speed", "status_ailment_resist",
        "stamina_reduction", "sphere_homing", "exp_bonus", "rainbow_passive_rate",
        "move_speed",
    ]
    any_per_type_effigies = False

    def _find_first_prop(mapping: Dict[str, Any], candidates: Tuple[str, ...]) -> Tuple[Optional[str], Any]:
        for cand in candidates:
            if cand in mapping:
                return cand, mapping[cand]
        lower_map = {str(k).lower(): k for k in mapping.keys()}
        for cand in candidates:
            hit = lower_map.get(cand.lower())
            if hit is not None:
                return hit, mapping[hit]
        return None, None

    def _read_relic_state(psd_dict: Optional[Dict[str, Any]]) -> Tuple[Optional[int], str, Dict[str, int], Dict[str, Any]]:
        """Read authentic relic/effigy fields without fabricating fake 20-cap buckets."""
        if not psd_dict:
            return None, "unavailable", {}, {"relicLocation": None, "relicKeys": [], "recordDataKeys": [], "perTypeSource": None}
        rec_raw = psd_dict.get("RecordData")
        rec_val = rec_raw.get("value", {}) if isinstance(rec_raw, dict) else {}
        if isinstance(rec_val, dict) and isinstance(rec_val.get("Struct"), dict):
            rec_dict = rec_val["Struct"]
        elif isinstance(rec_val, dict):
            rec_dict = rec_val
        else:
            rec_dict = {}

        relic_keys_found = [str(k) for k in psd_dict.keys() if "relic" in str(k).lower() or "effig" in str(k).lower()]
        rec_relic_keys = [str(k) for k in rec_dict.keys() if "relic" in str(k).lower() or "effig" in str(k).lower()]

        r_key, r_prop = _find_first_prop(psd_dict, ("RelicPossessNum", "RelicObtainNum"))
        r_loc: Optional[str] = f"SaveData.{r_key}" if r_key else None
        if r_prop is None and rec_dict:
            rk2, rp2 = _find_first_prop(rec_dict, ("RelicPossessNum", "RelicObtainNum"))
            if rp2 is not None:
                r_key, r_prop = rk2, rp2
                r_loc = f"SaveData.RecordData.{rk2}"

        relic_num: Optional[int] = None
        if r_prop is not None:
            relic_num = max(0, int(_val(r_prop, 0) or 0))

        # Check for genuine per-type effigy records: combine RelicPossessNumMap & RelicObtainForInstanceFlagByType
        possess_counts: Dict[str, int] = {}
        obtained_counts: Dict[str, int] = {}
        per_type_src: Optional[str] = None
        for scope_name, scope_dict in (("RecordData", rec_dict), ("SaveData", psd_dict)):
            for cand_map in ("RelicPossessNumMap", "RelicEnhanceLevelMap", "RelicLevelMap", "EffigyLevelMap", "EffigyRankMap", "RelicTypeLevelMap"):
                if cand_map in scope_dict:
                    raw_map = scope_dict[cand_map]
                    vals = raw_map.get("value", raw_map) if isinstance(raw_map, dict) else raw_map
                    if isinstance(vals, list):
                        for entry in vals:
                            if isinstance(entry, dict) and "key" in entry and "value" in entry:
                                ek = _relic_enum_to_id(entry["key"])
                                ev = max(0, int(_val(entry["value"], 0) or 0))
                                if ek:
                                    possess_counts[ek] = max(possess_counts.get(ek, 0), ev)
                        if possess_counts and not per_type_src:
                            per_type_src = f"{scope_name}.{cand_map}"
                            break
            if per_type_src:
                break

        for scope_name, scope_dict in (("RecordData", rec_dict), ("SaveData", psd_dict)):
            if "RelicObtainForInstanceFlagByType" in scope_dict:
                raw_bt = _val(scope_dict["RelicObtainForInstanceFlagByType"], {})
                bt_vals = raw_bt.get("values", []) if isinstance(raw_bt, dict) else []
                if isinstance(bt_vals, list):
                    for item in bt_vals:
                        if not isinstance(item, dict):
                            continue
                        ek = _relic_enum_to_id(item.get("Type"))
                        flags = _val(item.get("Flags"), [])
                        if ek and isinstance(flags, list):
                            true_cnt = sum(1 for f in flags if isinstance(f, dict) and _val(f.get("value"), False))
                            obtained_counts[ek] = max(obtained_counts.get(ek, 0), true_cnt)
                    if obtained_counts and not per_type_src:
                        per_type_src = f"{scope_name}.RelicPossessNumMap"
                break

        eff_counts: Dict[str, int] = {}
        eff_out: Dict[str, int] = {}
        if possess_counts or obtained_counts:
            for ek in effigy_keys:
                if ek in possess_counts or ek in obtained_counts:
                    raw_c = max(possess_counts.get(ek, 0), obtained_counts.get(ek, 0))
                    eff_counts[ek] = raw_c
                    eff_out[ek] = _relic_count_to_rank(ek, raw_c)
            for ek in set(possess_counts.keys()) | set(obtained_counts.keys()):
                if ek not in eff_out:
                    raw_c = max(possess_counts.get(ek, 0), obtained_counts.get(ek, 0))
                    eff_counts[ek] = raw_c
                    eff_out[ek] = _relic_count_to_rank(ek, raw_c)

        meta = {
            "relicLocation": r_loc,
            "relicKeys": sorted(set(relic_keys_found + [f"RecordData.{k}" for k in rec_relic_keys])),
            "recordDataKeys": sorted(str(k) for k in rec_dict.keys())[:40],
            "perTypeSource": per_type_src,
            "rawRelicCounts": eff_counts,
            "rawRelicRanks": dict(eff_out),
        }
        if eff_out:
            return relic_num if relic_num is not None else sum(eff_counts.values()), "per_type", eff_out, meta
        if relic_num is not None:
            return relic_num, "legacy_count_only", {}, meta
        return 0, "legacy_count_only", {}, meta

    def _extract_transform_xyz(container: Any) -> Optional[Tuple[float, float, float]]:
        if not isinstance(container, dict):
            return None
        for key in ("LastTransform", "last_transform", "Transform", "RespawnLocation", "LastPosition"):
            prop = container.get(key)
            if not isinstance(prop, dict):
                continue
            val = _val(prop, {})
            if isinstance(val, dict):
                # StructProperty(Transform) -> Translation -> {x, y, z}
                trans = val.get("Translation") or val.get("translation") or val.get("Location") or val.get("location")
                if isinstance(trans, dict):
                    tval = _val(trans, trans)
                    if isinstance(tval, dict) and ("x" in tval or "X" in tval):
                        x = float(tval.get("x", tval.get("X", 0.0)) or 0.0)
                        y = float(tval.get("y", tval.get("Y", 0.0)) or 0.0)
                        z = float(tval.get("z", tval.get("Z", 0.0)) or 0.0)
                        if x != 0.0 or y != 0.0:
                            return (x, y, z)
                # Direct Vector {x, y, z}
                if "x" in val or "X" in val:
                    x = float(val.get("x", val.get("X", 0.0)) or 0.0)
                    y = float(val.get("y", val.get("Y", 0.0)) or 0.0)
                    z = float(val.get("z", val.get("Z", 0.0)) or 0.0)
                    if x != 0.0 or y != 0.0:
                        return (x, y, z)
        return None

    def _build_player_profile(
        player_uid: str,
        inst_uid: str,
        psd: Optional[Dict[str, Any]],
        fallback_idx: int,
        item_cids: Dict[str, str],
        player_sav_file: Optional[str] = None,
    ) -> Dict[str, Any]:
        nonlocal any_per_type_effigies
        p_raw_obj = char_by_uid.get(inst_uid, {}).get("object", {})
        p_param = p_raw_obj.get("SaveParameter", {}).get("value", {})
        raw_nick = str(_val(p_param.get("NickName"), "") or guild_player_names.get(player_uid) or f"Player {fallback_idx + 1}")
        p_lv = max(1, min(255, int(_val(p_param.get("Level"), 1) or 1)))
        p_xp = int(_val(p_param.get("Exp"), 0) or 0)
        p_hunger = max(0, min(9999, int(float(_val(p_param.get("FullStomach"), 100) or 100))))

        # Extract player world coordinates (check Level.sav object, SaveParameter, and Players/*.sav)
        p_coords = (
            _extract_transform_xyz(p_raw_obj)
            or _extract_transform_xyz(p_param)
            or (_extract_transform_xyz(psd) if psd is not None else None)
        )
        p_guild = guild_by_player.get(player_uid)
        p_guild_id = p_guild.get("groupId") if isinstance(p_guild, dict) and p_guild.get("groupId") else guilds_out[0]["id"]
        player_unreal_x: Optional[float] = round(p_coords[0], 1) if p_coords else None
        player_unreal_y: Optional[float] = round(p_coords[1], 1) if p_coords else None
        player_unreal_z: Optional[float] = round(p_coords[2], 1) if p_coords else None
        player_map_x: Optional[int] = round((p_coords[1] - 157935.0) / 459.0) if p_coords else None
        player_map_y: Optional[int] = round((p_coords[0] + 123930.0) / 459.0) if p_coords else None

        got_pts = _parse_status_point_list(_val(p_param.get("GotStatusPointList"), {}))
        ex_pts = _parse_status_point_list(_val(p_param.get("GotExStatusPointList"), {}))

        elix_hp = ex_pts.get(STATUS_NAME_HP, 0)
        elix_atk = ex_pts.get(STATUS_NAME_ATK, 0)
        elix_stam = ex_pts.get(STATUS_NAME_SP, 0)
        elix_wt = ex_pts.get(STATUS_NAME_WEIGHT, 0)
        elix_work = ex_pts.get(STATUS_NAME_WORK, 0)

        stat_hp = 500 + (got_pts.get(STATUS_NAME_HP, 0) + elix_hp) * 100
        stat_stam = 100 + (got_pts.get(STATUS_NAME_SP, 0) + elix_stam) * 10
        stat_atk = 100 + (got_pts.get(STATUS_NAME_ATK, 0) + elix_atk) * 2
        stat_wt = 300 + (got_pts.get(STATUS_NAME_WEIGHT, 0) + elix_wt) * 50
        stat_work = 100 + (got_pts.get(STATUS_NAME_WORK, 0) + elix_work) * 50

        hp_raw = _val(p_param.get("Hp"), {})
        hp_num = int(_val(hp_raw.get("Value"), stat_hp * 1000) if isinstance(hp_raw, dict) else (hp_raw or stat_hp * 1000))
        cur_hp = max(1, hp_num // 1000 if hp_num > 10000 else hp_num)
        max_hp = max(stat_hp, cur_hp)

        if psd is not None:
            tech_key, tech_prop = _find_first_prop(psd, ("UnlockedRecipeTechnologyNames",))
            raw_techs = _get_array_values(tech_prop)
            unlocked_techs = [str(_val(t, "")).strip() for t in raw_techs if str(_val(t, "")).strip()]

            pt_key, pt_prop = _find_first_prop(psd, ("TechnologyPoint", "technologyPoint"))
            tech_points = max(0, int(_val(pt_prop, 0) or 0)) if pt_prop is not None else 0

            apt_key, apt_prop = _find_first_prop(psd, ("bossTechnologyPoint", "BossTechnologyPoint"))
            ancient_points = max(0, int(_val(apt_prop, 0) or 0)) if apt_prop is not None else 0

            relic_num, effigy_mode, effigies_map, relic_meta = _read_relic_state(psd)
            if effigy_mode == "per_type":
                any_per_type_effigies = True
            rec_raw = psd.get("RecordData")
            rec_val = rec_raw.get("value", {}) if isinstance(rec_raw, dict) else {}
            rec_dict = rec_val["Struct"] if isinstance(rec_val, dict) and isinstance(rec_val.get("Struct"), dict) else (rec_val if isinstance(rec_val, dict) else {})
            bounty_token_ids, defeated_boss_flags, toggleable_bounty_ids = _read_bounty_tokens_from_record(rec_dict)
            completed_missions = [
                str(x).strip()
                for x in (_get_array_values(psd.get("CompletedQuestArray_FullRelease")) or _get_array_values(psd.get("CompletedQuestArray")))
                if str(x).strip()
            ]
            ordered_missions = []
            for oq in _get_array_values(psd.get("OrderedQuestArray_FullRelease")) or _get_array_values(psd.get("OrderedQuestArray")):
                if isinstance(oq, dict):
                    qname = str(_val(oq.get("QuestName"), "")).strip()
                    if qname:
                        ordered_missions.append(qname)
                elif str(oq).strip():
                    ordered_missions.append(str(oq).strip())
            unlocked_ft = [
                str(_val(e.get("key"), "")).strip()
                for e in (rec_dict.get("FastTravelPointUnlockFlag", {}).get("value", []) if isinstance(rec_dict.get("FastTravelPointUnlockFlag"), dict) else [])
                if isinstance(e, dict) and bool(_val(e.get("value"), False)) and str(_val(e.get("key"), "")).strip()
            ]
            defeated_towers = [
                str(_val(e.get("key"), "")).strip()
                for e in (rec_dict.get("TowerBossDefeatFlag", {}).get("value", []) if isinstance(rec_dict.get("TowerBossDefeatFlag"), dict) else [])
                if isinstance(e, dict) and bool(_val(e.get("value"), False)) and str(_val(e.get("key"), "")).strip()
            ]
            collected_relics = [
                str(_val(e.get("key"), "")).strip()
                for e in (rec_dict.get("RelicObtainForInstanceFlag", {}).get("value", []) if isinstance(rec_dict.get("RelicObtainForInstanceFlag"), dict) else [])
                if isinstance(e, dict) and bool(_val(e.get("value"), False)) and str(_val(e.get("key"), "")).strip()
            ]
            player_data_source = "players_sav"
            raw_fields = {
                "techKey": tech_key,
                "techCount": len(unlocked_techs),
                "techPointKey": pt_key,
                "ancientTechPointKey": apt_key,
                "saveDataKeys": sorted(str(k) for k in psd.keys())[:60],
                "defeatedBossCount": len(defeated_boss_flags),
                "bountyTokenCount": len(bounty_token_ids),
                **relic_meta,
            }
        else:
            unlocked_techs = []
            tech_points = 0
            ancient_points = 0
            relic_num, effigy_mode, effigies_map = None, "unavailable", {}
            bounty_token_ids, defeated_boss_flags, toggleable_bounty_ids = [], [], []
            completed_missions, ordered_missions, unlocked_ft, defeated_towers, collected_relics = [], [], [], [], []
            player_data_source = "level_sav_only"
            raw_fields = {
                "techKey": None,
                "techCount": 0,
                "techPointKey": None,
                "ancientTechPointKey": None,
                "relicLocation": None,
                "relicKeys": [],
                "recordDataKeys": [],
                "saveDataKeys": [],
                "perTypeSource": None,
                "defeatedBossCount": 0,
                "bountyTokenCount": 0,
            }

        in_level_map = bool(inst_uid and inst_uid in char_by_uid)
        owner_tag = raw_nick
        if player_sav_file:
            owner_tag = f"{raw_nick} ({player_sav_file}" + ("" if in_level_map else " — not in Level.sav") + ")"
        inv_items, key_items, equipment = _build_player_item_views(item_containers, item_cids, warnings, owner_label=owner_tag)

        return {
            "id": player_uid,
            "name": raw_nick,
            "playerUid": player_uid,
            "guildId": p_guild_id,
            "unrealX": player_unreal_x,
            "unrealY": player_unreal_y,
            "unrealZ": player_unreal_z,
            "mapX": player_map_x,
            "mapY": player_map_y,
            "level": p_lv,
            "xp": p_xp,
            "xpNext": 100000,
            "hp": cur_hp,
            "maxHp": max_hp,
            "stamina": stat_stam,
            "maxStamina": stat_stam,
            "hunger": p_hunger,
            "maxHunger": 100,
            "stats": {
                "hp": max_hp,
                "attack": stat_atk,
                "stamina": stat_stam,
                "carryWeight": stat_wt,
                "workSpeed": stat_work,
                "defense": 100 + p_lv * 2,
                "elixirsHp": elix_hp,
                "elixirsAtk": elix_atk,
                "elixirsStam": elix_stam,
                "elixirsWeight": elix_wt,
                "elixirsWork": elix_work,
            },
            "techPoints": tech_points,
            "ancientTechPoints": ancient_points,
            "lastActive": time.strftime("%Y-%m-%d %H:%M"),
            "inventory": inv_items,
            "keyItems": key_items,
            "equipment": equipment,
            "unlockedTechIds": unlocked_techs,
            "effigies": effigies_map,
            "relicPossessNum": relic_num,
            "effigyMode": effigy_mode,
            "bountyTokenIds": bounty_token_ids,
            "defeatedBossFlags": defeated_boss_flags,
            "toggleableBountyIds": toggleable_bounty_ids,
            "unlockedFastTravelIds": unlocked_ft,
            "defeatedTowerIds": defeated_towers,
            "collectedRelicIds": collected_relics,
            "playerDataSource": player_data_source,
            "playerSavFile": player_sav_file,
            "rawPlayerFields": raw_fields,
            "completedMissionIds": completed_missions,
            "orderedMissionIds": ordered_missions,
        }

    for idx, pf in enumerate(player_files):
        fname = os.path.basename(pf)
        try:
            pgvas, _, pmeta = _load_gvas_with_meta(pf)
            pmeta["relativePath"] = f"Players/{fname}"
            file_diagnostics.append(pmeta)
        except Exception as exc:
            err_diag = _inspect_file_diagnostic(pf, f"Players/{fname}")
            err_diag["status"] = "error"
            err_diag["error"] = str(exc)
            file_diagnostics.append(err_diag)
            warnings.append(f"Failed parsing Players/{fname}: {exc}")
            continue

        players_from_sav_count += 1
        psd = pgvas.properties.get("SaveData", {}).get("value", {})
        player_uid = _uuid_str(_val(psd.get("IndividualId", {}).get("value", {}).get("PlayerUId")))
        inst_uid = _uuid_str(_val(psd.get("IndividualId", {}).get("value", {}).get("InstanceId")))
        if not player_uid:
            player_uid = os.path.splitext(fname)[0].lower()

        party_cid = _uuid_str(_val(psd.get("OtomoCharacterContainerId", {}).get("value", {}).get("ID")))
        palbox_cid = _uuid_str(_val(psd.get("PalStorageContainerId", {}).get("value", {}).get("ID")))
        dim_cid = _uuid_str(_val(psd.get("DimensionPalStorageContainerId", {}).get("value", {}).get("ID")))

        if party_cid:
            party_container_ids[party_cid] = player_uid
        if palbox_cid:
            palbox_container_ids[palbox_cid] = player_uid
        if dim_cid:
            dim_container_ids[dim_cid] = player_uid

        inv_info = _val(psd.get("InventoryInfo"), {})
        item_cids = {
            "common": _uuid_str(_val(inv_info.get("CommonContainerId", {}).get("value", {}).get("ID"))) if isinstance(inv_info, dict) else "",
            "essential": _uuid_str(_val(inv_info.get("EssentialContainerId", {}).get("value", {}).get("ID"))) if isinstance(inv_info, dict) else "",
            "weapon": _uuid_str(_val(inv_info.get("WeaponLoadOutContainerId", {}).get("value", {}).get("ID"))) if isinstance(inv_info, dict) else "",
            "armor": _uuid_str(_val(inv_info.get("PlayerEquipArmorContainerId", {}).get("value", {}).get("ID"))) if isinstance(inv_info, dict) else "",
            "food": _uuid_str(_val(inv_info.get("FoodEquipContainerId", {}).get("value", {}).get("ID"))) if isinstance(inv_info, dict) else "",
        }
        item_cids_by_player[player_uid] = item_cids
        seen_player_uids.add(player_uid)
        players_out.append(_build_player_profile(player_uid, inst_uid, psd, idx, item_cids, f"Players/{fname}"))

    # Include any real players discovered in Level.sav CharacterSaveParameterMap who lacked Players/*.sav
    missing_sav_players: List[str] = []
    for p_uid, (inst_uid, _) in level_player_entries.items():
        if p_uid in seen_player_uids:
            continue
        seen_player_uids.add(p_uid)
        missing_sav_players.append(p_uid)
        item_cids_by_player[p_uid] = {}
        players_out.append(_build_player_profile(p_uid, inst_uid, None, len(players_out), {}))

    # When Players/*.sav was absent, infer character containers (party/palbox) by OwnerPlayerUId + container size
    if missing_sav_players:
        # Map each CharacterContainerSaveData CID to its owning players from CharacterSaveParameterMap
        cid_owner_counts: Dict[str, Dict[str, int]] = {}
        for inst_id, raw_obj in char_by_uid.items():
            sp = raw_obj.get("object", {}).get("SaveParameter", {}).get("value", {})
            if _val(sp.get("IsPlayer"), False):
                continue
            cid = _uuid_str(_val(sp.get("SlotId", {}).get("value", {}).get("ContainerId", {}).get("value", {}).get("ID")))
            owner = _uuid_str(_val(sp.get("OwnerPlayerUId")))
            if cid and owner and owner != ZERO_GUID:
                cid_owner_counts.setdefault(cid, {})
                cid_owner_counts[cid][owner] = cid_owner_counts[cid].get(owner, 0) + 1

        for cid, owners in cid_owner_counts.items():
            if cid in base_container_to_index or cid in party_container_ids or cid in palbox_container_ids or cid in dim_container_ids:
                continue
            top_owner = max(owners.items(), key=lambda kv: kv[1])[0]
            slot_num = container_slot_nums.get(cid, len(container_slots.get(cid, {})))
            if slot_num <= 5:
                party_container_ids[cid] = top_owner
            elif slot_num >= 100:
                palbox_container_ids[cid] = top_owner

        # Infer Inventory/Equipment containers for players without Players/*.sav
        object_cids = _extract_object_container_ids(wsd, item_containers)
        inferred_items = _infer_containers_for_level_only(
            players_out, item_containers, item_cids_by_player, warnings, object_container_ids=object_cids
        )
        for pl in players_out:
            pid = pl["id"]
            cids = inferred_items.get(pid)
            if cids and any(cids.values()):
                item_cids_by_player[pid] = cids
                inv_items, key_items, equipment = _build_player_item_views(item_containers, cids, warnings)
                pl["inventory"] = inv_items
                pl["keyItems"] = key_items
                pl["equipment"] = equipment

        warnings.append(
            f"Level.sav was loaded without Players/*.sav ({len(missing_sav_players)} player profile(s) built from Level.sav). "
            "Inventory, Key Items, Weapon, Armor, and Food containers were resolved from non-MapObject Level.sav ItemContainerSaveData clusters; "
            "upload the full save folder or Players/*.sav for exact Technology and Effigy bindings."
        )

    if not players_out:
        players_out.append({
            "id": "player-1",
            "name": "Save Owner",
            "playerUid": "00000000-0000-0000-0000-000000000001",
            "guildId": guilds_out[0]["id"],
            "level": 1,
            "xp": 0,
            "xpNext": 50,
            "hp": 500,
            "maxHp": 500,
            "stamina": 100,
            "maxStamina": 100,
            "hunger": 100,
            "maxHunger": 100,
            "stats": {
                "hp": 500, "attack": 100, "stamina": 100, "carryWeight": 300,
                "workSpeed": 100, "defense": 100, "elixirsHp": 0, "elixirsAtk": 0,
                "elixirsStam": 0, "elixirsWeight": 0, "elixirsWork": 0,
            },
            "techPoints": 0,
            "ancientTechPoints": 0,
            "lastActive": time.strftime("%Y-%m-%d %H:%M"),
            "inventory": [],
            "keyItems": [],
            "equipment": {
                "weapons": [None, None, None, None],
                "accessories": [None, None, None, None],
                "food": [None, None, None, None, None],
                "head": None, "body": None, "shield": None, "glider": None, "sphereModule": None,
            },
            "unlockedTechIds": [],
            "effigies": {},
            "completedMissionIds": [],
        })

    # Sort players so active/admin or highest-level player appears first
    players_out.sort(
        key=lambda p: (
            0 if p["id"] == admin_uid else 1,
            -int(p.get("level", 1)),
            -len(p.get("inventory", [])),
        )
    )

    default_owner = players_out[0]["id"]
    pals_out: List[Dict[str, Any]] = []
    orphan_pals_count = 0
    seen_pal_keys: set[Tuple[str, str]] = set()
    duplicate_uid_count = 0

    for inst_id, raw_obj in char_by_uid.items():
        obj = raw_obj.get("object", {})
        sp = obj.get("SaveParameter", {}).get("value", {})
        if _val(sp.get("IsPlayer"), False):
            continue

        cid = _uuid_str(_val(sp.get("SlotId", {}).get("value", {}).get("ContainerId", {}).get("value", {}).get("ID")))
        slot_idx = int(_val(sp.get("SlotId", {}).get("value", {}).get("SlotIndex"), 0) or 0)
        owner = _uuid_str(_val(sp.get("OwnerPlayerUId")))
        if not owner or owner == ZERO_GUID:
            owner = default_owner

        container = "palbox"
        base_idx: Optional[int] = None
        if cid in party_container_ids:
            container = "party"
            owner = party_container_ids[cid]
            slot_idx = container_slots.get(cid, {}).get(inst_id, slot_idx)
        elif cid in base_container_to_index:
            container = "base"
            base_idx = base_container_to_index[cid]
            owner = default_owner
            slot_idx = container_slots.get(cid, {}).get(inst_id, slot_idx)
        elif cid in dim_container_ids:
            container = "dimension"
            owner = dim_container_ids[cid]
            slot_idx = container_slots.get(cid, {}).get(inst_id, slot_idx)
        elif cid in palbox_container_ids:
            container = "palbox"
            owner = palbox_container_ids[cid]
            slot_idx = container_slots.get(cid, {}).get(inst_id, slot_idx)
        else:
            orphan_pals_count += 1
            continue

        dedup_key = (container, inst_id)
        if dedup_key in seen_pal_keys:
            duplicate_uid_count += 1
            continue
        seen_pal_keys.add(dedup_key)

        pals_out.append(
            _extract_pal_from_save_param(inst_id, obj, container, slot_idx, owner, base_idx)
        )

    # Parse standalone Dimensional Pal Storage (*_dps.sav) files if present
    dps_files: List[str] = []
    if os.path.isdir(players_dir):
        for fname in sorted(os.listdir(players_dir)):
            if not fname.lower().endswith("_dps.sav"):
                continue
            dps_path = os.path.join(players_dir, fname)
            if not os.path.isfile(dps_path):
                continue
            dps_files.append(fname)
            try:
                dps_pals, dps_meta = _load_dps_file_with_meta(dps_path, default_owner)
                dps_meta["relativePath"] = f"Players/{fname}"
                file_diagnostics.append(dps_meta)
                pals_out.extend(dps_pals)
            except Exception as exc:
                err_diag = _inspect_file_diagnostic(dps_path, f"Players/{fname}")
                err_diag["status"] = "error"
                err_diag["error"] = str(exc)
                file_diagnostics.append(err_diag)
                warnings.append(f"Failed parsing Players/{fname}: {exc}")

    gps_path = gps_override if (gps_override and os.path.isfile(gps_override)) else None
    if not gps_path:
        abs_save_dir = os.path.abspath(save_dir)
        parent_1 = os.path.dirname(abs_save_dir)
        parent_2 = os.path.dirname(parent_1)
        for cand_dir in (abs_save_dir, parent_1, parent_2):
            if not cand_dir or not os.path.isdir(cand_dir):
                continue
            for entry_name in os.listdir(cand_dir):
                if entry_name.lower() == "globalpalstorage.sav":
                    candidate = os.path.join(cand_dir, entry_name)
                    if os.path.isfile(candidate):
                        gps_path = candidate
                        break
            if gps_path:
                break

    if gps_path:
        try:
            gps_pals, gps_meta, gps_warnings = _load_gps_file_with_meta(gps_path, default_owner)
            gps_meta["relativePath"] = "GlobalPalStorage.sav"
            file_diagnostics.append(gps_meta)
            warnings.extend(gps_warnings)
            pals_out.extend(gps_pals)
        except Exception as exc:
            err_diag = _inspect_file_diagnostic(gps_path, "GlobalPalStorage.sav")
            err_diag["status"] = "error"
            err_diag["error"] = str(exc)
            file_diagnostics.append(err_diag)
            warnings.append(f"Failed parsing GlobalPalStorage.sav: {exc}")

    raw_fallbacks = _collect_raw_fallbacks(wsd)
    if raw_fallbacks:
        warnings.extend(f"Raw fallback property: {r}" for r in raw_fallbacks[:10])

    # Build container GUID + slot count audit list
    player_party_by_owner = {owner: cid for cid, owner in party_container_ids.items()}
    player_palbox_by_owner = {owner: cid for cid, owner in palbox_container_ids.items()}
    player_dim_by_owner = {owner: cid for cid, owner in dim_container_ids.items()}
    container_bindings = []
    for pl in players_out:
        pid = pl["id"]
        cids = item_cids_by_player.get(pid, {})
        has_sav = pid not in missing_sav_players and players_from_sav_count > 0
        equip = pl.get("equipment", {})
        armor_slots_count = (
            len([a for a in equip.get("accessories", []) if a])
            + sum(1 for k in ("head", "body", "shield", "glider", "sphereModule") if equip.get(k))
        )
        weapon_slots_count = len([w for w in equip.get("weapons", []) if w])
        food_slots_count = len([f for f in equip.get("food", []) if isinstance(f, dict) and f.get("itemId")])
        container_bindings.append({
            "playerUid": pid,
            "playerName": pl["name"],
            "source": "players_sav" if has_sav else "inferred_from_level_sav",
            "common": cids.get("common", ""),
            "essential": cids.get("essential", ""),
            "weapon": cids.get("weapon", ""),
            "armor": cids.get("armor", ""),
            "food": cids.get("food", ""),
            "party": player_party_by_owner.get(pid, ""),
            "palbox": player_palbox_by_owner.get(pid, ""),
            "dimension": player_dim_by_owner.get(pid, ""),
            "slotCounts": {
                "common": len(pl.get("inventory", [])),
                "essential": len(pl.get("keyItems", [])),
                "weapon": weapon_slots_count,
                "armor": armor_slots_count,
                "food": food_slots_count,
                "party": len([p for p in pals_out if p["container"] == "party" and p["ownerPlayerId"] == pid]),
                "palbox": len([p for p in pals_out if p["container"] == "palbox" and p["ownerPlayerId"] == pid]),
                "dimension": len([p for p in pals_out if p["container"] == "dimension" and p["ownerPlayerId"] == pid]),
            },
        })

    # Final deduplication pass across Level.sav, *_dps.sav, and GlobalPalStorage.sav
    final_pals: List[Dict[str, Any]] = []
    final_seen: set[Tuple[str, str]] = set()
    for p in pals_out:
        dk = (str(p.get("container", "")), str(p.get("uid", "")))
        if dk in final_seen:
            duplicate_uid_count += 1
            continue
        final_seen.add(dk)
        final_pals.append(p)
    pals_out = final_pals

    counts = {
        "playersFromSav": players_from_sav_count,
        "playersFromLevel": len(level_player_entries),
        "itemContainersTotal": len(item_containers),
        "nonEmptyItemContainers": non_empty_item_containers,
        "matchedInventoryContainers": sum(len([v for v in item_cids_by_player.get(p["id"], {}).values() if v]) for p in players_out),
        "characterSaveParameterMap": len(char_map),
        "palboxPals": len([p for p in pals_out if p["container"] == "palbox"]),
        "partyPals": len([p for p in pals_out if p["container"] == "party"]),
        "basePals": len([p for p in pals_out if p["container"] == "base"]),
        "dimensionPals": len([p for p in pals_out if p["container"] == "dimension"]),
        "globalPals": len([p for p in pals_out if p["container"] == "global"]),
        "orphanPals": orphan_pals_count,
        "duplicateUidCount": duplicate_uid_count,
        "baseCamps": len(base_camps),
        "groups": len(decoded_groups),
        "rawFallbacks": len(raw_fallbacks),
    }

    diagnostics = {
        "files": file_diagnostics,
        "counts": counts,
        "containerBindings": container_bindings,
        "warnings": warnings,
        "rawFallbacks": raw_fallbacks,
    }

    print(
        f"[palworld_bridge] Loaded {save_dir}: files={len(file_diagnostics)}, "
        f"players={len(players_out)} (sav={players_from_sav_count}, level={len(level_player_entries)}), "
        f"itemContainers={len(item_containers)} (nonEmpty={non_empty_item_containers}), "
        f"charParams={len(char_map)}, pals(party={counts['partyPals']}, palbox={counts['palboxPals']}, "
        f"base={counts['basePals']}, dim={counts['dimensionPals']}, global={counts['globalPals']}, "
        f"orphans={orphan_pals_count}, dups={duplicate_uid_count}), "
        f"warnings={len(warnings)}",
        file=sys.stderr,
    )

    world_name = os.path.basename(os.path.abspath(save_dir)) or "Palworld Save"
    return {
        "platform": platform,
        "savePath": os.path.abspath(level_sav),
        "saveDirPath": os.path.abspath(save_dir),
        "globalStoragePath": gps_path,
        "hasGlobalStorage": bool(gps_path),
        "hasDps": len(dps_files) > 0,
        "dpsFiles": dps_files,
        "worldName": world_name,
        "worldDay": 1,
        "predatesEffigyTypes": not any_per_type_effigies,
        "players": players_out,
        "pals": pals_out,
        "guilds": guilds_out,
        "upsCollections": [],
        "palboxCapacity": max(960, len([p for p in pals_out if p["container"] == "palbox"]) + 120),
        "diagnostics": diagnostics,
    }


def _find_pal_array_prop(props: Dict[str, Any]):
    for key in ("SaveParameterArray", "GlobalPalData", "SaveDataArray"):
        if props.get(key) is not None:
            return key, props.get(key)
    for key, val in props.items():
        if isinstance(val, dict) and val.get("type") == "ArrayProperty":
            inner = _get_array_values(val)
            if inner and isinstance(inner[0], dict) and "SaveParameter" in inner[0]:
                return key, val
    return None, None


def _extract_gps_item_uid(item: Dict[str, Any], prefix: str, idx: int, seen: set[str]) -> str:
    inst = item.get("InstanceId")
    cand = _uuid_str(inst)
    if cand and cand != ZERO_GUID and cand not in seen:
        seen.add(cand)
        return cand
    uid = f"{prefix}-{idx}-{uuid.uuid4().hex[:8]}"
    seen.add(uid)
    return uid


def _load_dps_file_with_meta(dps_path: str, owner_id: str = "player-1") -> Tuple[List[Dict[str, Any]], Dict[str, Any]]:
    gvas, _, meta = _load_gvas_with_meta(dps_path)
    _, save_prop = _find_pal_array_prop(gvas.properties)
    save_data = _get_array_values(save_prop)
    base_name = os.path.basename(dps_path)
    pals_out: List[Dict[str, Any]] = []
    seen_uids: set[str] = set()
    for idx, item in enumerate(save_data):
        if not isinstance(item, dict):
            continue
        sp_wrap = item.get("SaveParameter") or item
        sp = sp_wrap.get("value", sp_wrap) if isinstance(sp_wrap, dict) else {}
        char_id = str(_val(sp.get("CharacterID"), "") or "")
        if not char_id or char_id == "None":
            continue
        uid = _extract_gps_item_uid(item, f"dps-{base_name}", idx, seen_uids)
        pals_out.append(
            _extract_pal_from_save_param(uid, {"SaveParameter": sp_wrap}, "dimension", idx, owner_id)
        )
    return pals_out, meta


def _load_dps_file(dps_path: str, owner_id: str = "player-1") -> List[Dict[str, Any]]:
    pals, _ = _load_dps_file_with_meta(dps_path, owner_id)
    return pals


def _load_gps_file_with_meta(gps_path: str, owner_id: str = "player-1") -> Tuple[List[Dict[str, Any]], Dict[str, Any], List[str]]:
    gvas, _, meta = _load_gvas_with_meta(gps_path)
    props = gvas.properties
    save_prop = props.get("SaveParameterArray") if props.get("SaveParameterArray") is not None else props.get("GlobalPalData")
    if save_prop is None:
        _, save_prop = _find_pal_array_prop(props)
    save_data = _get_array_values(save_prop)
    pals_out: List[Dict[str, Any]] = []
    seen_uids: set[str] = set()
    skipped_empty = 0
    for idx, item in enumerate(save_data):
        if not isinstance(item, dict):
            continue
        sp_wrap = item.get("SaveParameter") or item
        sp = sp_wrap.get("value", sp_wrap) if isinstance(sp_wrap, dict) else {}
        char_id = str(_val(sp.get("CharacterID"), "") or "")
        if not char_id or char_id == "None":
            skipped_empty += 1
            continue
        uid = _extract_gps_item_uid(item, "gps", idx, seen_uids)
        pals_out.append(_extract_pal_from_save_param(uid, {"SaveParameter": sp_wrap}, "global", idx, owner_id))

    warnings: List[str] = []
    raw_fallbacks = _collect_raw_fallbacks(props)
    if raw_fallbacks:
        warnings.extend(f"GPS raw fallback: {r}" for r in raw_fallbacks[:10])
    if len(save_data) == 0:
        warnings.append(f"GlobalPalStorage.sav contains 0 SaveParameterArray entries (keys: {list(props.keys())}).")
    print(
        f"[palworld_bridge] Loaded GPS {os.path.basename(gps_path)}: totalSlots={len(save_data)}, occupiedPals={len(pals_out)}, emptySlots={skipped_empty}",
        file=sys.stderr,
    )
    return pals_out, meta, warnings


def _load_gps_file(gps_path: str, owner_id: str = "player-1") -> List[Dict[str, Any]]:
    pals, _, _ = _load_gps_file_with_meta(gps_path, owner_id)
    return pals


_CANONICAL_CHARACTER_IDS = {
    "robinhood_ground": "Robinhood_Ground",
    "ghostanglerfish": "GhostAnglerFish",
    "ghostanglerfish_fire": "GhostAnglerFish_Fire",
    "kingwhale": "BOSS_KingWhale_otomo",
    "boss_kingwhale": "BOSS_KingWhale_otomo",
    "kingwhale_otomo": "BOSS_KingWhale_otomo",
    "boss_kingwhale_otomo": "BOSS_KingWhale_otomo",
    "worldtreedragon": "BOSS_WorldTreeDragon_otomo",
    "boss_worldtreedragon": "BOSS_WorldTreeDragon_otomo",
    "worldtreedragon_otomo": "BOSS_WorldTreeDragon_otomo",
    "boss_worldtreedragon_otomo": "BOSS_WorldTreeDragon_otomo",
}

_IMMUTABLE_BOSS_ENTITY_IDS = {
    "boss_kingwhale_otomo",
    "boss_worldtreedragon_otomo",
}

_NO_SYNTHETIC_BOSS_PREFIX_RE = re.compile(
    r"^(?:predator_|gym_|summon_|raid_|quest_|yakushima)"
    r"|_(?:gold|flower|oilrig|tower|max)$"
    r"|_quest(?:_|$)",
    re.IGNORECASE,
)

_PALS_META_CACHE: Optional[Dict[str, Dict[str, Any]]] = None


def _load_pals_catalog_meta() -> Dict[str, Dict[str, Any]]:
    global _PALS_META_CACHE
    if _PALS_META_CACHE is not None:
        return _PALS_META_CACHE
    out: Dict[str, Dict[str, Any]] = {}
    candidates = [
        os.path.join(os.getcwd(), "public", "assets", "data", "pals.json"),
        os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "public", "assets", "data", "pals.json"),
    ]
    for path_cand in candidates:
        if not os.path.isfile(path_cand):
            continue
        try:
            with open(path_cand, "r", encoding="utf-8") as fh:
                data = json.load(fh)
            if isinstance(data, dict):
                for k, v in data.items():
                    if isinstance(v, dict):
                        raw_ws = v.get("work_suitability", {})
                        base_work: Dict[str, int] = {}
                        if isinstance(raw_ws, dict):
                            for rk, ak in WORK_SUITABILITY_TO_APP.items():
                                short_k = rk.split("::", 1)[1]
                                val_w = int(raw_ws.get(short_k, 0) or 0)
                                if val_w > 0:
                                    base_work[ak] = val_w
                        out[str(k).lower()] = {
                            "id": str(k),
                            "is_pal": bool(v.get("is_pal")),
                            "pal_deck_index": int(v.get("pal_deck_index", -1) or -1),
                            "work": base_work,
                        }
            if out:
                break
        except Exception:
            continue
    _PALS_META_CACHE = out
    return out


def _canonical_character_id(raw_id: Any) -> str:
    cid = str(raw_id or "Sheepball").strip() or "Sheepball"
    if cid.lower() in _CANONICAL_CHARACTER_IDS:
        return _CANONICAL_CHARACTER_IDS[cid.lower()]
    meta = _load_pals_catalog_meta().get(cid.lower())
    if meta:
        return meta["id"]
    return cid


def _resolve_save_character_id(raw_id: Any, is_alpha: bool) -> str:
    cid = _canonical_character_id(raw_id)
    low = cid.lower()

    # In Palworld, the rideable companion entities for Panthalus (#203) and Astralym (#204)
    # are BOSS_KingWhale_otomo and BOSS_WorldTreeDragon_otomo. Stripping _otomo or using
    # disabled wild IDs (KingWhale, WorldTreeDragon, BOSS_KingWhale) breaks mount capability.
    if low in ("kingwhale", "boss_kingwhale", "kingwhale_otomo", "boss_kingwhale_otomo"):
        return "BOSS_KingWhale_otomo"
    if low in ("worldtreedragon", "boss_worldtreedragon", "worldtreedragon_otomo", "boss_worldtreedragon_otomo"):
        return "BOSS_WorldTreeDragon_otomo"

    if low in _IMMUTABLE_BOSS_ENTITY_IDS:
        return cid

    catalog = _load_pals_catalog_meta()
    has_boss_prefix = low.startswith("boss_")
    base_raw = cid[5:] if has_boss_prefix else cid
    base_canon = _canonical_character_id(base_raw)
    base_low = base_canon.lower()

    if is_alpha:
        if has_boss_prefix:
            return f"BOSS_{base_canon}" if not low.startswith("boss_") or base_low in _CANONICAL_CHARACTER_IDS or base_low in catalog else cid
        if _NO_SYNTHETIC_BOSS_PREFIX_RE.search(base_low):
            return cid
        boss_entry = catalog.get(f"boss_{base_low}")
        if boss_entry:
            return boss_entry["id"]
        base_entry = catalog.get(base_low)
        if base_entry is None:
            # Unknown/custom ID: allow BOSS_ prefix unless unsafe pattern matched above
            return f"BOSS_{base_canon}"
        if base_entry.get("is_pal") and base_entry.get("pal_deck_index", -1) > 0:
            return f"BOSS_{base_canon}"
        return cid

    if has_boss_prefix:
        if _NO_SYNTHETIC_BOSS_PREFIX_RE.search(base_low):
            return cid
        if base_low in catalog or not catalog:
            return base_canon
    return cid


def _patch_pal_into_save_param(sp: Dict[str, Any], pal: Dict[str, Any], experimental: bool = False):
    max_lvl = 255 if experimental else 80
    max_rank = 255 if experimental else 5
    max_bond = 255 if experimental else 100
    max_iv = 255 if experimental else 100
    max_soul = 255 if experimental else 20
    max_work = 255 if experimental else 10

    nickname = str(pal.get("nickname", "") or "")
    if nickname or "NickName" in sp:
        _set_prop(sp, "NickName", "StrProperty", nickname)
    is_alpha = bool(pal.get("isAlpha", False))
    _set_prop(
        sp,
        "CharacterID",
        "NameProperty",
        _resolve_save_character_id(pal.get("entityId", "Sheepball"), is_alpha),
    )
    _set_byte_prop(sp, "Level", max(1, min(max_lvl, int(pal.get("level", 1)))))
    _set_prop(sp, "Exp", "Int64Property", max(0, int(pal.get("xp", 0))))
    _set_byte_prop(sp, "Rank", max(1, min(max_rank, int(pal.get("rank", 0)) + 1)))

    gender = str(pal.get("gender", "Female"))
    if gender in ("Male", "Female"):
        _set_enum_prop(sp, "Gender", "EPalGenderType", f"EPalGenderType::{gender}")

    if is_alpha:
        _set_bool_prop(sp, "IsBoss", True)
    else:
        sp.pop("IsBoss", None)
    _set_bool_prop(sp, "IsRarePal", bool(pal.get("isLucky", False)))
    awakened_val = bool(pal.get("isAwakened", False))
    sp.pop("IsAwakened", None)
    _set_bool_prop(sp, "bIsAwakening", awakened_val)

    if bool(pal.get("favorite", False)):
        existing_fav = int(_val(sp.get("FavoriteIndex"), 0) or 0)
        _set_byte_prop(sp, "FavoriteIndex", max(1, existing_fav))
    else:
        sp.pop("FavoriteIndex", None)
        sp.pop("bFavoriteChangedByFriendship", None)

    _set_fixed_point_hp(sp, "Hp", max(1, int(pal.get("hp", 500))))
    if "MaxHp" in sp:
        _set_fixed_point_hp(sp, "MaxHp", max(1, int(pal.get("maxHp", pal.get("hp", 500)))))

    _set_prop(sp, "SanityValue", "FloatProperty", float(pal.get("san", 100)))
    _set_prop(sp, "FullStomach", "FloatProperty", float(pal.get("hunger", 100)))
    _set_prop(sp, "FriendshipPoint", "IntProperty", max(0, min(max_bond, int(pal.get("friendship", 50)))))

    ivs = pal.get("ivs", {})
    sp.pop("Talent_Melee", None)
    _set_byte_prop(sp, "Talent_HP", max(0, min(max_iv, int(ivs.get("hp", 50)))))
    _set_byte_prop(sp, "Talent_Shot", max(0, min(max_iv, int(ivs.get("attack", 50)))))
    _set_byte_prop(sp, "Talent_Defense", max(0, min(max_iv, int(ivs.get("defense", 50)))))

    souls = pal.get("souls", {})
    _set_byte_prop(sp, "Rank_HP", max(0, min(max_soul, int(souls.get("hp", 0)))))
    _set_byte_prop(sp, "Rank_Attack", max(0, min(max_soul, int(souls.get("attack", 0)))))
    _set_byte_prop(sp, "Rank_Defence", max(0, min(max_soul, int(souls.get("defense", 0)))))
    _set_byte_prop(sp, "Rank_CraftSpeed", max(0, min(max_soul, int(souls.get("workSpeed", 0)))))

    _set_array_prop(sp, "PassiveSkillList", "NameProperty", list(pal.get("passives", []))[:4])
    _set_array_prop(sp, "EquipWaza", "EnumProperty", list(pal.get("activeSkills", []))[:3])
    _set_array_prop(sp, "MasteredWaza", "EnumProperty", list(pal.get("learnedSkills", [])))

    work_overrides = pal.get("workOverrides", {})
    if isinstance(work_overrides, dict) and (work_overrides or "GotWorkSuitabilityAddRankList" in sp):
        if "GotWorkSuitabilityAddRankList" not in sp or not isinstance(sp["GotWorkSuitabilityAddRankList"], dict):
            sp["GotWorkSuitabilityAddRankList"] = {
                "array_type": "StructProperty",
                "id": None,
                "value": {
                    "prop_name": "GotWorkSuitabilityAddRankList",
                    "prop_type": "StructProperty",
                    "values": [],
                    "type_name": "PalWorkSuitabilityInfo",
                    "id": _to_guid(ZERO_GUID),
                },
                "type": "ArrayProperty",
            }
        val = sp["GotWorkSuitabilityAddRankList"].get("value")
        if isinstance(val, dict) and isinstance(val.get("values"), list):
            existing = {
                str(_val(item.get("WorkSuitability"), "")): item
                for item in val["values"]
                if isinstance(item, dict)
            }
            catalog_meta = _load_pals_catalog_meta()
            raw_cid = str(pal.get("entityId", "") or "")
            base_meta = catalog_meta.get(raw_cid.lower()) or (
                catalog_meta.get(raw_cid[5:].lower()) if raw_cid.upper().startswith("BOSS_") else None
            )
            base_work = base_meta.get("work", {}) if isinstance(base_meta, dict) else {}
            for app_key, rank_val in work_overrides.items():
                ws_enum = APP_TO_WORK_SUITABILITY.get(app_key)
                if not ws_enum:
                    continue
                base_val = int(base_work.get(app_key, 0) or 0)
                clamped_rank = max(0, min(max_work, int(rank_val) - base_val))
                if ws_enum in existing:
                    _set_prop(existing[ws_enum], "Rank", "IntProperty", clamped_rank)
                elif clamped_rank > 0:
                    new_ws = {
                        "WorkSuitability": {
                            "id": None,
                            "value": {"type": "EPalWorkSuitability", "value": ws_enum},
                            "type": "EnumProperty",
                        },
                        "Rank": {"id": None, "value": clamped_rank, "type": "IntProperty"},
                    }
                    val["values"].append(new_ws)
                    existing[ws_enum] = new_ws


def _update_pal_slot_id(sp: Dict[str, Any], container_uuid: str, slot_index: int, owner_uid: str):
    if owner_uid:
        if "OwnerPlayerUId" in sp and isinstance(sp["OwnerPlayerUId"], dict):
            sp["OwnerPlayerUId"]["value"] = _to_guid(owner_uid)
        else:
            sp["OwnerPlayerUId"] = {
                "struct_type": "Guid",
                "struct_id": _to_guid(ZERO_GUID),
                "id": None,
                "value": _to_guid(owner_uid),
                "type": "StructProperty",
            }
    if "SlotId" not in sp or not isinstance(sp["SlotId"], dict):
        sp["SlotId"] = {
            "struct_type": "PalCharacterSlotId",
            "struct_id": _to_guid(ZERO_GUID),
            "id": None,
            "value": {
                "ContainerId": {
                    "struct_type": "PalContainerId",
                    "struct_id": _to_guid(ZERO_GUID),
                    "id": None,
                    "value": {
                        "ID": {
                            "struct_type": "Guid",
                            "struct_id": _to_guid(ZERO_GUID),
                            "id": None,
                            "value": _to_guid(container_uuid),
                            "type": "StructProperty",
                        }
                    },
                    "type": "StructProperty",
                },
                "SlotIndex": {"id": None, "value": int(slot_index), "type": "IntProperty"},
            },
            "type": "StructProperty",
        }
    else:
        slot_val = sp["SlotId"].get("value", {})
        if isinstance(slot_val, dict):
            _set_prop(slot_val, "SlotIndex", "IntProperty", int(slot_index))
            cid_wrap = slot_val.get("ContainerId", {}).get("value", {})
            if isinstance(cid_wrap, dict) and isinstance(cid_wrap.get("ID"), dict):
                cid_wrap["ID"]["value"] = _to_guid(container_uuid)


def _build_default_pal_char_template(default_group_id: Any = None) -> Dict[str, Any]:
    """Synthesize a clean CharacterSaveParameterMap Pal entry when Level.sav has 0 existing Pals."""
    grp = copy.deepcopy(default_group_id) if default_group_id is not None else _to_guid(ZERO_GUID)
    return {
        "key": {
            "PlayerUId": {
                "struct_type": "Guid",
                "struct_id": _to_guid(ZERO_GUID),
                "id": None,
                "value": _to_guid(ZERO_GUID),
                "type": "StructProperty",
            },
            "InstanceId": {
                "struct_type": "Guid",
                "struct_id": _to_guid(ZERO_GUID),
                "id": None,
                "value": _to_guid(ZERO_GUID),
                "type": "StructProperty",
            },
            "DebugName": {"id": None, "value": "", "type": "StrProperty"},
        },
        "value": {
            "RawData": {
                "array_type": "ByteProperty",
                "id": None,
                "value": {
                    "object": {
                        "SaveParameter": {
                            "struct_type": "PalIndividualCharacterSaveParameter",
                            "struct_id": _to_guid(ZERO_GUID),
                            "id": None,
                            "value": {
                                "CharacterID": {"id": None, "value": "Sheepball", "type": "NameProperty"},
                                "Level": {"id": None, "value": {"type": "None", "value": 1}, "type": "ByteProperty"},
                                "Exp": {"id": None, "value": 0, "type": "Int64Property"},
                                "Hp": {
                                    "struct_type": "FixedPoint64",
                                    "struct_id": _to_guid(ZERO_GUID),
                                    "id": None,
                                    "value": {"Value": {"id": None, "value": 500000, "type": "Int64Property"}},
                                    "type": "StructProperty",
                                },
                                "FullStomach": {"id": None, "value": 100.0, "type": "FloatProperty"},
                                "SanityValue": {"id": None, "value": 100.0, "type": "FloatProperty"},
                                "IsPlayer": {"id": None, "value": False, "type": "BoolProperty"},
                            },
                            "type": "StructProperty",
                        }
                    },
                    "unknown_bytes": [0, 0, 0, 0],
                    "group_id": grp,
                },
                "type": "ArrayProperty",
                "custom_type": ".worldSaveData.CharacterSaveParameterMap.Value.RawData",
            }
        },
    }


def _build_default_char_slot_template() -> Dict[str, Any]:
    """Synthesize a clean PalCharacterSlotSaveData entry when CharacterContainerSaveData has 0 slots."""
    return {
        "SlotIndex": {"id": None, "value": 0, "type": "IntProperty"},
        "RawData": {
            "array_type": "ByteProperty",
            "id": None,
            "value": {
                "player_uid": _to_guid(ZERO_GUID),
                "instance_id": _to_guid(ZERO_GUID),
                "permission_tribe_id": 0,
            },
            "type": "ArrayProperty",
            "custom_type": ".worldSaveData.CharacterContainerSaveData.Value.Slots.Slots.RawData",
        },
    }


def _create_new_char_entry(
    template_entry: Dict[str, Any],
    inst_uuid: str,
    pal: Dict[str, Any],
    container_uuid: str,
    slot_index: int,
    owner_uid: str,
    default_group_id: Any,
    experimental: bool = False,
) -> Dict[str, Any]:
    entry = copy.deepcopy(template_entry)
    key = entry.get("key", {})
    key_player_uid = owner_uid if owner_uid and owner_uid != ZERO_GUID else ZERO_GUID
    if isinstance(key, dict):
        if "PlayerUId" in key and isinstance(key["PlayerUId"], dict):
            key["PlayerUId"]["value"] = _to_guid(key_player_uid)
        if "InstanceId" in key and isinstance(key["InstanceId"], dict):
            key["InstanceId"]["value"] = _to_guid(inst_uuid)

    raw_val = entry.get("value", {}).get("RawData", {}).get("value", {})
    if isinstance(raw_val, dict):
        if default_group_id is not None:
            raw_val["group_id"] = copy.deepcopy(default_group_id)
        sp = raw_val.get("object", {}).get("SaveParameter", {}).get("value", {})
        if isinstance(sp, dict):
            if "IsPlayer" in sp:
                _set_bool_prop(sp, "IsPlayer", False)
            for transient_k in (
                "MapObjectConcreteInstanceIdAssignedToWork",
                "FoodWithStatusEffect",
                "WorkerSick",
                "HungerType",
                "BaseCampWorkerEventProgressTime",
                "BaseCampWorkerEventType",
                "CurrentWorkSuitability",
                "UniqueNPCID",
                "bDisableSaleInPalLost",
                "FavoriteIndex",
                "bFavoriteChangedByFriendship",
            ):
                sp.pop(transient_k, None)
            if owner_uid and owner_uid != ZERO_GUID and "OldOwnerPlayerUIds" in sp and isinstance(sp["OldOwnerPlayerUIds"], dict):
                old_val = sp["OldOwnerPlayerUIds"].get("value")
                if isinstance(old_val, dict):
                    old_val["values"] = [_to_guid(owner_uid)]
            _patch_pal_into_save_param(sp, pal, experimental=experimental)
            _update_pal_slot_id(sp, container_uuid, slot_index, owner_uid)
    return entry


def _patch_player_equip_containers(
    item_containers: Dict[str, Dict[str, Any]],
    item_cids: Dict[str, str],
    pl: Dict[str, Any],
) -> None:
    if item_cids.get("common"):
        _write_item_container(item_containers, item_cids["common"], list(pl.get("inventory", [])))
    if item_cids.get("essential"):
        _write_item_container(item_containers, item_cids["essential"], list(pl.get("keyItems", [])))

    equip = pl.get("equipment", {})
    if item_cids.get("weapon") and isinstance(equip.get("weapons"), list):
        weapons_len = len(equip["weapons"])
        w_slots = [
            {"slotIndex": i, "itemId": wid, "quantity": 1}
            for i, wid in enumerate(equip["weapons"])
            if wid
        ]
        # Preserve any untouched higher weapon indices beyond UI list length if present
        for existing_w in _read_item_container(item_containers, item_cids["weapon"]):
            if int(existing_w.get("slotIndex", 0)) >= weapons_len and existing_w.get("itemId"):
                w_slots.append(existing_w)
        _write_item_container(item_containers, item_cids["weapon"], w_slots)

    if item_cids.get("food") and isinstance(equip.get("food"), list):
        f_slots = [
            {"slotIndex": i, "itemId": f["itemId"], "quantity": int(f.get("quantity", 1))}
            for i, f in enumerate(equip["food"])
            if isinstance(f, dict) and f.get("itemId")
        ]
        _write_item_container(item_containers, item_cids["food"], f_slots)

    if item_cids.get("armor"):
        accs = equip.get("accessories", []) if isinstance(equip.get("accessories"), list) else []
        armor_pairs = [
            (0, equip.get("head")),
            (1, equip.get("body")),
            (2, accs[0] if len(accs) > 0 else None),
            (3, accs[1] if len(accs) > 1 else None),
            (4, equip.get("shield")),
            (5, equip.get("glider")),
            (6, accs[2] if len(accs) > 2 else None),
            (7, accs[3] if len(accs) > 3 else None),
            (8, equip.get("sphereModule")),
        ]
        a_slots = [
            {"slotIndex": si, "itemId": item_id, "quantity": 1}
            for si, item_id in armor_pairs
            if item_id
        ]
        for existing_a in _read_item_container(item_containers, item_cids["armor"]):
            if int(existing_a.get("slotIndex", 0)) >= 9 and existing_a.get("itemId"):
                a_slots.append(existing_a)
        _write_item_container(item_containers, item_cids["armor"], a_slots)


def _patch_player_save_param(sp: Dict[str, Any], pl: Dict[str, Any], experimental: bool = False) -> None:
    max_lvl = 255 if experimental else 80
    _set_prop(sp, "NickName", "StrProperty", str(pl.get("name", "Player")))
    _set_prop(sp, "Level", "IntProperty", max(1, min(max_lvl, int(pl.get("level", 1)))))
    _set_prop(sp, "Exp", "IntProperty", max(0, int(pl.get("xp", 0))))
    _set_fixed_point_hp(sp, "Hp", max(1, int(pl.get("hp", 500))))
    if experimental and "MaxHp" in sp:
        _set_fixed_point_hp(sp, "MaxHp", max(1, int(pl.get("maxHp", pl.get("hp", 500)))))
    _set_prop(sp, "FullStomach", "FloatProperty", float(pl.get("hunger", 100)))

    st = pl.get("stats", {})
    ex_pts = {
        STATUS_NAME_HP: max(0, int(st.get("elixirsHp", 0))),
        STATUS_NAME_ATK: max(0, int(st.get("elixirsAtk", 0))),
        STATUS_NAME_SP: max(0, int(st.get("elixirsStam", 0))),
        STATUS_NAME_WEIGHT: max(0, int(st.get("elixirsWeight", 0))),
        STATUS_NAME_WORK: max(0, int(st.get("elixirsWork", 0))),
    }
    _write_status_point_list(sp, "GotExStatusPointList", ex_pts)

    stat_pts = {
        STATUS_NAME_HP: max(0, (int(st.get("hp", 500)) - 500) // 100 - ex_pts[STATUS_NAME_HP]),
        STATUS_NAME_SP: max(0, (int(st.get("stamina", 100)) - 100) // 10 - ex_pts[STATUS_NAME_SP]),
        STATUS_NAME_ATK: max(0, (int(st.get("attack", 100)) - 100) // 2 - ex_pts[STATUS_NAME_ATK]),
        STATUS_NAME_WEIGHT: max(0, (int(st.get("carryWeight", 300)) - 300) // 50 - ex_pts[STATUS_NAME_WEIGHT]),
        STATUS_NAME_WORK: max(0, (int(st.get("workSpeed", 100)) - 100) // 50 - ex_pts[STATUS_NAME_WORK]),
    }
    # Preserve additional non-base status entries (e.g. capture power, movement speed) already in GotStatusPointList
    existing_got = _parse_status_point_list(_val(sp.get("GotStatusPointList"), {}))
    merged_pts = {**existing_got, **stat_pts}
    _write_status_point_list(sp, "GotStatusPointList", merged_pts)


def _save_world_folder(save_dir: str, out_dir: str, payload: Dict[str, Any]):
    level_sav = os.path.join(save_dir, "Level.sav")
    gvas, save_type = _load_gvas(level_sav)
    wsd = gvas.properties.get("worldSaveData", {}).get("value", {})

    world_data = payload.get("world", payload)
    experimental = bool(world_data.get("experimentalMode", payload.get("experimentalMode", False)))
    requested_palbox_cap = int(world_data.get("palboxCapacity", 0) or 0)
    players_list = world_data.get("players", [])
    players_by_uid = {str(pl.get("id")).lower(): pl for pl in players_list if pl.get("id")}
    world_pals = [p for p in world_data.get("pals", []) if p.get("container") != "global"]

    players_dir = os.path.join(save_dir, "Players")
    out_players_dir = os.path.join(out_dir, "Players")
    os.makedirs(out_players_dir, exist_ok=True)

    player_gvas_list: List[Tuple[str, Any, int, str, str, Dict[str, str], Dict[str, str]]] = []
    char_containers_by_player: Dict[str, Dict[str, str]] = {}
    player_files = _list_player_sav_files(players_dir)

    for pf in player_files:
        pgvas, p_save_type = _load_gvas(pf)
        psd = pgvas.properties.get("SaveData", {}).get("value", {})
        player_uid = _uuid_str(_val(psd.get("IndividualId", {}).get("value", {}).get("PlayerUId")))
        inst_uid = _uuid_str(_val(psd.get("IndividualId", {}).get("value", {}).get("InstanceId")))
        if not player_uid:
            player_uid = os.path.splitext(os.path.basename(pf))[0].lower()

        char_cids = {
            "party": _uuid_str(_val(psd.get("OtomoCharacterContainerId", {}).get("value", {}).get("ID"))),
            "palbox": _uuid_str(_val(psd.get("PalStorageContainerId", {}).get("value", {}).get("ID"))),
            "dimension": _uuid_str(_val(psd.get("DimensionPalStorageContainerId", {}).get("value", {}).get("ID"))),
        }
        inv_info = _val(psd.get("InventoryInfo"), {})
        item_cids = {
            "common": _uuid_str(_val(inv_info.get("CommonContainerId", {}).get("value", {}).get("ID"))) if isinstance(inv_info, dict) else "",
            "essential": _uuid_str(_val(inv_info.get("EssentialContainerId", {}).get("value", {}).get("ID"))) if isinstance(inv_info, dict) else "",
            "weapon": _uuid_str(_val(inv_info.get("WeaponLoadOutContainerId", {}).get("value", {}).get("ID"))) if isinstance(inv_info, dict) else "",
            "armor": _uuid_str(_val(inv_info.get("PlayerEquipArmorContainerId", {}).get("value", {}).get("ID"))) if isinstance(inv_info, dict) else "",
            "food": _uuid_str(_val(inv_info.get("FoodEquipContainerId", {}).get("value", {}).get("ID"))) if isinstance(inv_info, dict) else "",
        }
        char_containers_by_player[player_uid] = char_cids
        player_gvas_list.append((pf, pgvas, p_save_type, player_uid, inst_uid, char_cids, item_cids))

    # Map ALL BaseCamp worker container IDs
    base_index_to_cid: Dict[int, str] = {}
    base_camps = _get_array_values(wsd.get("BaseCampSaveData"))
    for idx, bc in enumerate(base_camps):
        if not isinstance(bc, dict):
            continue
        bc_val = bc.get("value", {})
        worker_cid = _uuid_str(
            _val(bc_val.get("WorkerDirector", {}).get("value", {}).get("RawData", {}), {}).get("container_id")
            if isinstance(bc_val.get("WorkerDirector"), dict)
            else None
        )
        if worker_cid:
            base_index_to_cid[idx + 1] = worker_cid

    # Index ItemContainerSaveData & update player inventory/equipment
    item_containers_raw = _get_array_values(wsd.get("ItemContainerSaveData"))
    item_containers: Dict[str, Dict[str, Any]] = {
        _uuid_str(e.get("key", {}).get("ID")): e
        for e in item_containers_raw
        if isinstance(e, dict) and _uuid_str(e.get("key", {}).get("ID"))
    }

    player_inst_to_profile: Dict[str, Dict[str, Any]] = {}
    item_cids_by_player: Dict[str, Dict[str, str]] = {}
    for pf, pgvas, p_save_type, player_uid, inst_uid, _char_cids, item_cids in player_gvas_list:
        psd = pgvas.properties.get("SaveData", {}).get("value", {})
        pl = players_by_uid.get(player_uid)
        item_cids_by_player[player_uid] = item_cids
        if pl:
            if inst_uid:
                player_inst_to_profile[inst_uid] = pl

            raw_meta = pl.get("rawPlayerFields") if isinstance(pl.get("rawPlayerFields"), dict) else {}
            pt_key = str(raw_meta.get("techPointKey") or ("technologyPoint" if "technologyPoint" in psd else "TechnologyPoint"))
            apt_key = str(raw_meta.get("ancientTechPointKey") or ("BossTechnologyPoint" if "BossTechnologyPoint" in psd else "bossTechnologyPoint"))
            tech_key = str(raw_meta.get("techKey") or "UnlockedRecipeTechnologyNames")
            # Only overwrite tech/points/relic fields when player data truly originated from Players/*.sav
            if pl.get("playerDataSource") != "level_sav_only":
                _set_prop(psd, pt_key, "IntProperty", max(0, int(pl.get("techPoints", 0))))
                _set_prop(psd, apt_key, "IntProperty", max(0, int(pl.get("ancientTechPoints", 0))))
                # Preserve exact raw unlocked recipe IDs verbatim (including unknown/new-patch IDs)
                _set_array_prop(psd, tech_key, "NameProperty", list(pl.get("unlockedTechIds", [])))
                # Missions: CompletedQuestArray(_FullRelease) & OrderedQuestArray(_FullRelease)
                if "completedMissionIds" in pl and isinstance(pl.get("completedMissionIds"), list):
                    comp_key = "CompletedQuestArray_FullRelease" if "CompletedQuestArray_FullRelease" in psd else (
                        "CompletedQuestArray" if "CompletedQuestArray" in psd else "CompletedQuestArray_FullRelease"
                    )
                    desired_completed = [str(x).strip() for x in pl["completedMissionIds"] if str(x).strip()]
                    _set_array_prop(psd, comp_key, "NameProperty", desired_completed)
                    comp_set = set(desired_completed)
                    for ord_key in ("OrderedQuestArray_FullRelease", "OrderedQuestArray"):
                        ord_prop = psd.get(ord_key)
                        if isinstance(ord_prop, dict):
                            val_obj = ord_prop.get("value")
                            if isinstance(val_obj, dict) and isinstance(val_obj.get("values"), list):
                                kept = []
                                for oq in val_obj["values"]:
                                    qname = str(_val(oq.get("QuestName"), "")).strip() if isinstance(oq, dict) else str(oq).strip()
                                    if qname and qname not in comp_set:
                                        kept.append(oq)
                                val_obj["values"] = kept
                eff_mode = pl.get("effigyMode")
                relic_loc = raw_meta.get("relicLocation")
                if eff_mode == "legacy_count_only" and pl.get("relicPossessNum") is not None:
                    rval = max(0, int(pl.get("relicPossessNum", 0)))
                    if isinstance(relic_loc, str) and relic_loc.startswith("SaveData.RecordData."):
                        rkey = relic_loc.split(".", 2)[2]
                        rec_raw = psd.get("RecordData")
                        rec_val = rec_raw.get("value", {}) if isinstance(rec_raw, dict) else {}
                        target_rec = rec_val["Struct"] if isinstance(rec_val, dict) and isinstance(rec_val.get("Struct"), dict) else rec_val
                        if isinstance(target_rec, dict):
                            _set_prop(target_rec, rkey, "IntProperty", rval)
                    else:
                        rkey = relic_loc.split(".", 1)[1] if isinstance(relic_loc, str) and relic_loc.startswith("SaveData.") else "RelicPossessNum"
                        _set_prop(psd, rkey, "IntProperty", rval)
                elif eff_mode == "per_type":
                    per_src = raw_meta.get("perTypeSource") or "RecordData.RelicPossessNumMap"
                    eff_dict = pl.get("effigies", {}) if isinstance(pl.get("effigies"), dict) else {}
                    orig_ranks = raw_meta.get("rawRelicRanks") if isinstance(raw_meta.get("rawRelicRanks"), dict) else {}
                    if isinstance(per_src, str) and "." in per_src and eff_dict:
                        scope_name, map_name = per_src.split(".", 1)
                        scope_dict = psd
                        if scope_name == "RecordData":
                            rec_raw = psd.get("RecordData")
                            rec_val = rec_raw.get("value", {}) if isinstance(rec_raw, dict) else {}
                            scope_dict = rec_val["Struct"] if isinstance(rec_val, dict) and isinstance(rec_val.get("Struct"), dict) else rec_val
                        if isinstance(scope_dict, dict):
                            if map_name == "RelicPossessNumMap" and not isinstance(scope_dict.get(map_name), dict):
                                scope_dict[map_name] = {
                                    "key_type": "EnumProperty",
                                    "value_type": "IntProperty",
                                    "key_struct_type": None,
                                    "value_struct_type": None,
                                    "id": None,
                                    "value": [],
                                    "type": "MapProperty",
                                }
                            if isinstance(scope_dict.get(map_name), dict):
                                raw_map = scope_dict[map_name].get("value", [])
                                if isinstance(raw_map, list):
                                    updated_ids: set[str] = set()
                                    for entry in raw_map:
                                        if isinstance(entry, dict) and "key" in entry and "value" in entry:
                                            ek = _relic_enum_to_id(entry["key"])
                                            if ek in eff_dict:
                                                new_rank = max(0, int(eff_dict[ek] or 0))
                                                if ek in orig_ranks and new_rank == int(orig_ranks.get(ek) or 0):
                                                    updated_ids.add(ek)
                                                    continue
                                                new_count = _relic_rank_to_count(ek, new_rank)
                                                if isinstance(entry["value"], dict) and "value" in entry["value"]:
                                                    entry["value"]["value"] = new_count
                                                else:
                                                    entry["value"] = new_count
                                                updated_ids.add(ek)
                                    # Append any newly raised or edited effigy types missing from the map
                                    if map_name == "RelicPossessNumMap":
                                        for eff_id, eff_val in eff_dict.items():
                                            new_rank = max(0, int(eff_val or 0))
                                            if eff_id not in updated_ids and new_rank > 0 and eff_id in _ID_TO_RELIC_ENUM:
                                                if eff_id in orig_ranks and new_rank == int(orig_ranks.get(eff_id) or 0):
                                                    continue
                                                raw_map.append({
                                                    "key": _ID_TO_RELIC_ENUM[eff_id],
                                                    "value": _relic_rank_to_count(eff_id, new_rank),
                                                })

                # Toggleable Bounty Tokens <-> SaveData.RecordData.NormalBossDefeatFlag
                if "bountyTokenIds" in pl and isinstance(pl.get("bountyTokenIds"), list):
                    desired_rewards = {str(x).strip() for x in pl["bountyTokenIds"] if str(x).strip()}
                    spawner_to_reward, reward_to_spawners, reward_lower_to_id = _load_boss_reward_maps()
                    rec_raw = psd.get("RecordData")
                    rec_val = rec_raw.get("value", {}) if isinstance(rec_raw, dict) else {}
                    target_rec = rec_val["Struct"] if isinstance(rec_val, dict) and isinstance(rec_val.get("Struct"), dict) else rec_val
                    if isinstance(target_rec, dict):
                        flag_prop = target_rec.get("NormalBossDefeatFlag")
                        if not isinstance(flag_prop, dict) or not isinstance(flag_prop.get("value"), list):
                            if desired_rewards:
                                flag_prop = {
                                    "key_type": "NameProperty",
                                    "value_type": "BoolProperty",
                                    "key_struct_type": None,
                                    "value_struct_type": None,
                                    "id": None,
                                    "value": [],
                                    "type": "MapProperty",
                                }
                                target_rec["NormalBossDefeatFlag"] = flag_prop
                            else:
                                flag_prop = None
                        flag_list = flag_prop["value"] if isinstance(flag_prop, dict) else []
                        satisfied_rewards: set[str] = set()
                        for entry in flag_list:
                            if not isinstance(entry, dict):
                                continue
                            fkey = str(_val(entry.get("key"), "")).strip()
                            reward_id = spawner_to_reward.get(fkey)
                            if not reward_id:
                                low_k = fkey.lower()
                                for marker in ("_boss_", "_fboss_"):
                                    if marker in low_k:
                                        suffix = fkey[low_k.rfind(marker) + len(marker):]
                                        reward_id = reward_lower_to_id.get(f"bossdefeatreward_{suffix}".lower())
                                        if reward_id:
                                            break
                            if not reward_id:
                                # Preserve non-token flags (e.g. human NPC bosses) untouched
                                continue
                            should_be_true = reward_id in desired_rewards
                            if isinstance(entry.get("value"), dict) and "value" in entry["value"]:
                                entry["value"]["value"] = should_be_true
                            else:
                                entry["value"] = should_be_true
                            if should_be_true:
                                satisfied_rewards.add(reward_id)
                        for reward_id in sorted(desired_rewards - satisfied_rewards):
                            spawners = reward_to_spawners.get(reward_id) or []
                            if spawners:
                                flag_list.append({"key": spawners[0], "value": True})

            _patch_player_equip_containers(item_containers, item_cids, pl)

        _save_gvas(pgvas, p_save_type, os.path.join(out_players_dir, os.path.basename(pf)))

    # Support saving Inventory/Equipment & Stats for Level.sav-only sessions when Players/*.sav wasn't uploaded
    if any(p["id"].lower() not in item_cids_by_player for p in players_list if p.get("id")):
        # Use any containerBindings attached on payload diagnostics first, or deterministic inference
        diag_bindings = (world_data.get("diagnostics") or {}).get("containerBindings", [])
        bound_from_diag = {
            str(b.get("playerUid")).lower(): b
            for b in diag_bindings
            if isinstance(b, dict) and b.get("playerUid")
        }
        object_cids = _extract_object_container_ids(wsd, item_containers)
        inferred = _infer_containers_for_level_only(
            players_list, item_containers, item_cids_by_player, [], object_container_ids=object_cids
        )
        for pl in players_list:
            pid = str(pl.get("id", "")).lower()
            if not pid or pid in item_cids_by_player:
                continue
            b = bound_from_diag.get(pid)
            inf_pid = inferred.get(pl.get("id", ""), {})
            cids = {
                "common": (b.get("common") if b else "") or inf_pid.get("common", ""),
                "essential": (b.get("essential") if b else "") or inf_pid.get("essential", ""),
                "weapon": (b.get("weapon") if b else "") or inf_pid.get("weapon", ""),
                "armor": (b.get("armor") if b else "") or inf_pid.get("armor", ""),
                "food": (b.get("food") if b else "") or inf_pid.get("food", ""),
            }
            if any(cids.values()):
                _patch_player_equip_containers(item_containers, cids, pl)
            if b:
                cc = char_containers_by_player.setdefault(pid, {})
                for k in ("party", "palbox", "dimension"):
                    if b.get(k) and not cc.get(k):
                        cc[k] = b[k]

    # Process CharacterSaveParameterMap (Players + Pals update/add/delete)
    char_map = _get_array_values(wsd.get("CharacterSaveParameterMap"))
    default_owner = players_list[0].get("id") if players_list else ZERO_GUID

    # Also infer party/palbox char containers if Players/*.sav was absent
    for entry in char_map:
        if not isinstance(entry, dict):
            continue
        sp = entry.get("value", {}).get("RawData", {}).get("value", {}).get("object", {}).get("SaveParameter", {}).get("value", {})
        if not isinstance(sp, dict) or _val(sp.get("IsPlayer"), False):
            continue
        cid = _uuid_str(_val(sp.get("SlotId", {}).get("value", {}).get("ContainerId", {}).get("value", {}).get("ID")))
        owner = _uuid_str(_val(sp.get("OwnerPlayerUId")))
        if cid and owner and owner != ZERO_GUID and cid not in base_index_to_cid.values():
            cc = char_containers_by_player.setdefault(owner, {})
            if "palbox" not in cc or "party" not in cc:
                # Classify using CharacterContainerSaveData slot num
                for ce in _get_array_values(wsd.get("CharacterContainerSaveData")):
                    if _uuid_str(ce.get("key", {}).get("ID")) == cid:
                        snum = int(_val(ce.get("value", {}).get("SlotNum"), 0) or 0)
                        if snum <= 5 and "party" not in cc:
                            cc["party"] = cid
                        elif snum >= 100 and "palbox" not in cc:
                            cc["palbox"] = cid
                        break

    palbox_cids = {pc.get("palbox", "") for pc in char_containers_by_player.values() if pc.get("palbox")}
    base_cids = set(base_index_to_cid.values())
    all_managed_cids = set(base_cids)
    for pc in char_containers_by_player.values():
        for cid in pc.values():
            if cid:
                all_managed_cids.add(cid)

    pal_template_palbox_clean = None
    pal_template_owned_clean = None
    pal_template_clean = None
    pal_template_any = None
    default_group_id = None
    player_group_id_by_uid: Dict[str, Any] = {}
    existing_entries_by_uid: Dict[str, Dict[str, Any]] = {}
    player_entries: List[Dict[str, Any]] = []
    unmanaged_entries: List[Dict[str, Any]] = []

    for entry in char_map:
        if not isinstance(entry, dict):
            continue
        inst_id = _uuid_str(entry.get("key", {}).get("InstanceId"))
        p_uid_key = _uuid_str(entry.get("key", {}).get("PlayerUId"))
        raw_val = entry.get("value", {}).get("RawData", {}).get("value", {})
        sp = raw_val.get("object", {}).get("SaveParameter", {}).get("value", {})
        if not isinstance(sp, dict):
            continue
        if default_group_id is None and isinstance(raw_val, dict) and "group_id" in raw_val:
            default_group_id = raw_val["group_id"]

        if _val(sp.get("IsPlayer"), False):
            pl = player_inst_to_profile.get(inst_id) or players_by_uid.get(p_uid_key)
            if pl:
                _patch_player_save_param(sp, pl, experimental=experimental)
                pl_gid = _normalize_uid(str(pl.get("guildId") or ""))
                if pl_gid and pl_gid != ZERO_GUID and isinstance(raw_val, dict):
                    raw_val["group_id"] = _to_guid(pl_gid)
                if isinstance(raw_val, dict) and "group_id" in raw_val:
                    player_group_id_by_uid[str(pl.get("id", "")).lower()] = raw_val["group_id"]
            if p_uid_key and isinstance(raw_val, dict) and "group_id" in raw_val:
                player_group_id_by_uid.setdefault(p_uid_key, raw_val["group_id"])
            player_entries.append(entry)
        else:
            if pal_template_any is None:
                pal_template_any = copy.deepcopy(entry)
            char_id_str = str(_val(sp.get("CharacterID"), "") or "")
            is_boss_flag = bool(_val(sp.get("IsBoss"), False)) or char_id_str.upper().startswith("BOSS_")
            own_uid_str = _uuid_str(_val(sp.get("OwnerPlayerUId")))
            src_cid = _uuid_str(_val(sp.get("SlotId", {}).get("value", {}).get("ContainerId", {}).get("value", {}).get("ID")))
            if not is_boss_flag and pal_template_clean is None:
                pal_template_clean = copy.deepcopy(entry)
            if not is_boss_flag and own_uid_str and own_uid_str != ZERO_GUID and pal_template_owned_clean is None:
                pal_template_owned_clean = copy.deepcopy(entry)
            if not is_boss_flag and own_uid_str and own_uid_str != ZERO_GUID and src_cid in palbox_cids and pal_template_palbox_clean is None:
                pal_template_palbox_clean = copy.deepcopy(entry)
            if src_cid in all_managed_cids:
                if inst_id:
                    existing_entries_by_uid[inst_id] = entry
            else:
                # Preserve unmanaged wild NPCs / viewing cage / non-player entries untouched
                unmanaged_entries.append(entry)

    pal_template_entry = (
        pal_template_palbox_clean
        or pal_template_owned_clean
        or pal_template_clean
        or pal_template_any
        or _build_default_pal_char_template(default_group_id)
    )

    managed_container_pals: Dict[str, List[Tuple[str, str, int]]] = {}
    next_char_entries: List[Dict[str, Any]] = list(player_entries) + list(unmanaged_entries)
    entries_by_inst_id: Dict[str, Dict[str, Any]] = {}
    seen_inst_ids = set()
    desired_guild_handles: Dict[str, List[Tuple[str, str]]] = {}

    for pal in world_pals:
        raw_uid = str(pal.get("uid", ""))
        norm_uid = _normalize_uid(raw_uid)
        while norm_uid in seen_inst_ids:
            norm_uid = str(uuid.uuid4()).lower()
        seen_inst_ids.add(norm_uid)

        owner_uid = str(pal.get("ownerPlayerId") or default_owner).lower()
        p_cids = char_containers_by_player.get(owner_uid) or (
            next(iter(char_containers_by_player.values())) if char_containers_by_player else {}
        )
        container = str(pal.get("container", "palbox"))
        if container == "party":
            target_cid = p_cids.get("party", "")
        elif container == "base":
            target_cid = base_index_to_cid.get(int(pal.get("baseIndex") or 1), "") or p_cids.get("palbox", "")
        elif container == "dimension":
            target_cid = p_cids.get("dimension", "")
        else:
            target_cid = p_cids.get("palbox", "")

        slot_idx = max(0, int(pal.get("slotIndex", 0)))
        group_id_for_pal = player_group_id_by_uid.get(owner_uid, default_group_id)

        existing = existing_entries_by_uid.get(raw_uid.lower()) or existing_entries_by_uid.get(norm_uid)
        if existing is not None:
            sp = existing.get("value", {}).get("RawData", {}).get("value", {}).get("object", {}).get("SaveParameter", {}).get("value", {})
            if isinstance(sp, dict):
                _patch_pal_into_save_param(sp, pal, experimental=experimental)
                if target_cid:
                    _update_pal_slot_id(sp, target_cid, slot_idx, owner_uid)
            next_char_entries.append(existing)
            inst_for_slot = _uuid_str(existing.get("key", {}).get("InstanceId"))
            if inst_for_slot:
                entries_by_inst_id[inst_for_slot] = existing
        elif pal_template_entry is not None and target_cid:
            created = _create_new_char_entry(
                pal_template_entry,
                norm_uid,
                pal,
                target_cid,
                slot_idx,
                owner_uid,
                group_id_for_pal,
                experimental=experimental,
            )
            next_char_entries.append(created)
            inst_for_slot = norm_uid
            entries_by_inst_id[inst_for_slot] = created
        elif container == "dimension":
            # Dimension Pal Storage entries live in *_dps.sav, not Level.sav
            continue
        elif not target_cid:
            raise SaveFormatError(
                "MISSING_CONTAINER",
                f"Cannot save {pal.get('nickname') or pal.get('entityId')}: target '{container}' container ID is missing from Level.sav.",
                {"container": container, "entityId": pal.get("entityId")},
            )
        else:
            raise SaveFormatError(
                "MISSING_TEMPLATE",
                f"Cannot add new Pal {pal.get('nickname') or pal.get('entityId')}: no existing Pal entry in Level.sav to clone as template.",
                {"entityId": pal.get("entityId")},
            )

        if target_cid:
            managed_container_pals.setdefault(target_cid, []).append((inst_for_slot, owner_uid, slot_idx))
            gid_str = _uuid_str(group_id_for_pal)
            if gid_str and gid_str != ZERO_GUID:
                desired_guild_handles.setdefault(gid_str, []).append((owner_uid, inst_for_slot))

    if isinstance(wsd.get("CharacterSaveParameterMap"), dict):
        wsd["CharacterSaveParameterMap"]["value"] = next_char_entries

    # Keep Guild individual_character_handle_ids in sync (add new Pals, prune deleted Pals)
    from palworld_save_tools.rawdata import group as group_raw
    active_char_insts = {
        _uuid_str(ce.get("key", {}).get("InstanceId"))
        for ce in next_char_entries
        if isinstance(ce, dict) and _uuid_str(ce.get("key", {}).get("InstanceId"))
    }
    group_reader = _make_dummy_reader()
    for g_entry in _get_array_values(wsd.get("GroupSaveDataMap")):
        if not isinstance(g_entry, dict):
            continue
        gid = _uuid_str(g_entry.get("key"))
        g_val = g_entry.get("value", {})
        g_type = str(_val(g_val.get("GroupType"), ""))
        rd_wrap = g_val.get("RawData") if isinstance(g_val, dict) else None
        rd_val = rd_wrap.get("value") if isinstance(rd_wrap, dict) else None
        is_raw_bytes = isinstance(rd_val, dict) and "values" in rd_val
        if is_raw_bytes:
            try:
                dec = group_raw.decode_bytes(group_reader, rd_val["values"], g_type)
            except Exception:
                continue
        elif isinstance(rd_val, dict):
            dec = rd_val
        else:
            continue
        if not isinstance(dec, dict) or not isinstance(dec.get("individual_character_handle_ids"), list):
            continue
        cur_handles = [
            h for h in dec["individual_character_handle_ids"]
            if isinstance(h, dict) and _uuid_str(h.get("instance_id")) in active_char_insts
        ]
        existing_h_insts = {_uuid_str(h.get("instance_id")) for h in cur_handles if isinstance(h, dict)}
        for own_u, ins_u in desired_guild_handles.get(gid, []):
            if ins_u not in existing_h_insts:
                cur_handles.append({
                    "guid": _to_guid(own_u if own_u and own_u != ZERO_GUID else ZERO_GUID),
                    "instance_id": _to_guid(ins_u),
                })
                existing_h_insts.add(ins_u)
        dec["individual_character_handle_ids"] = cur_handles
        if is_raw_bytes:
            rd_val["values"] = [b for b in group_raw.encode_bytes(dec)]

    char_containers = _get_array_values(wsd.get("CharacterContainerSaveData"))
    global_slot_template: Optional[Dict[str, Any]] = None
    for ce in char_containers:
        if not isinstance(ce, dict):
            continue
        ce_slots = _get_array_values(ce.get("value", {}).get("Slots"))
        for s in ce_slots:
            if isinstance(s, dict) and isinstance(s.get("RawData"), dict) and isinstance(s["RawData"].get("value"), dict):
                global_slot_template = copy.deepcopy(s)
                break
        if global_slot_template is not None:
            break

    def _make_slot_entry(template: Dict[str, Any], slot_index: int, owner_uid: str, inst_uid: str) -> Dict[str, Any]:
        slot_obj = copy.deepcopy(template)
        _set_prop(slot_obj, "SlotIndex", "IntProperty", int(slot_index))
        rd_val = slot_obj.get("RawData", {}).get("value")
        if isinstance(rd_val, dict):
            rd_val["player_uid"] = _to_guid(owner_uid if owner_uid else ZERO_GUID)
            rd_val["instance_id"] = _to_guid(inst_uid if inst_uid else ZERO_GUID)
        return slot_obj

    for c_entry in char_containers:
        if not isinstance(c_entry, dict):
            continue
        cid = _uuid_str(c_entry.get("key", {}).get("ID"))
        if cid not in all_managed_cids:
            continue
        c_val = c_entry.get("value", {})
        slots_prop = c_val.get("Slots")
        existing_slots = _get_array_values(slots_prop)
        orig_slot_num = int(_val(c_val.get("SlotNum"), 0) or 0)
        slot_num = orig_slot_num
        assigned = managed_container_pals.get(cid, [])
        if cid in palbox_cids and requested_palbox_cap > slot_num:
            slot_num = requested_palbox_cap
            _set_prop(c_val, "SlotNum", "IntProperty", slot_num)
        elif cid in base_cids and assigned:
            needed_base = min(20, max(slot_num, len(assigned), max((s_idx for _, _, s_idx in assigned), default=-1) + 1))
            if needed_base > slot_num:
                slot_num = needed_base
                _set_prop(c_val, "SlotNum", "IntProperty", slot_num)
        slot_cap = max(slot_num, len(existing_slots))

        if not assigned and not existing_slots:
            continue

        if slot_cap > 0 and len(assigned) > slot_cap:
            raise SaveFormatError(
                "CONTAINER_FULL",
                f"Container {cid} has {len(assigned)} Pals, exceeding its capacity ({slot_cap}). Expand Palbox or remove extra Pals before saving.",
                {"containerId": cid, "count": len(assigned), "slotNum": slot_cap},
            )

        local_template = None
        for s in existing_slots:
            if isinstance(s, dict) and isinstance(s.get("RawData"), dict) and isinstance(s["RawData"].get("value"), dict):
                local_template = copy.deepcopy(s)
                break
        slot_template = local_template or global_slot_template or _build_default_char_slot_template()

        existing_by_idx: Dict[int, Dict[str, Any]] = {}
        for i, s in enumerate(existing_slots):
            if isinstance(s, dict):
                s_idx = int(_val(s.get("SlotIndex"), i))
                existing_by_idx[s_idx] = s

        # Preserve dense layout when container already materialized all slots; otherwise write sparse occupied slots
        keep_dense = orig_slot_num > 0 and len(existing_slots) >= orig_slot_num and slot_cap <= 1920
        target_cap = slot_cap if slot_cap > 0 else max(len(assigned), len(existing_slots))

        placed_slots: Dict[int, Tuple[str, str]] = {}
        for inst_uid, owner_uid, preferred_idx in assigned:
            target_idx = (
                preferred_idx
                if 0 <= preferred_idx < target_cap and preferred_idx not in placed_slots
                else None
            )
            if target_idx is None:
                target_idx = next((i for i in range(target_cap) if i not in placed_slots), None)
            if target_idx is None:
                raise SaveFormatError(
                    "CONTAINER_FULL",
                    f"Container {cid} ran out of free slots while placing {inst_uid} (capacity {target_cap}).",
                    {"containerId": cid, "capacity": target_cap},
                )
            placed_slots[target_idx] = (owner_uid, inst_uid)
            c_item = entries_by_inst_id.get(inst_uid)
            if c_item is not None:
                c_sp = c_item.get("value", {}).get("RawData", {}).get("value", {}).get("object", {}).get("SaveParameter", {}).get("value", {})
                if isinstance(c_sp, dict):
                    _update_pal_slot_id(c_sp, cid, target_idx, owner_uid)

        new_slots: List[Dict[str, Any]] = []
        if keep_dense:
            for idx in range(target_cap):
                base_slot = existing_by_idx.get(idx) or slot_template
                if idx in placed_slots:
                    own_u, ins_u = placed_slots[idx]
                    new_slots.append(_make_slot_entry(base_slot, idx, own_u, ins_u))
                else:
                    new_slots.append(_make_slot_entry(base_slot, idx, ZERO_GUID, ZERO_GUID))
        else:
            for idx in sorted(placed_slots.keys()):
                own_u, ins_u = placed_slots[idx]
                base_slot = existing_by_idx.get(idx) or slot_template
                new_slots.append(_make_slot_entry(base_slot, idx, own_u, ins_u))

        if isinstance(slots_prop, dict):
            _set_struct_array_values(slots_prop, new_slots)
        else:
            c_val["Slots"] = {
                "array_type": "StructProperty",
                "id": None,
                "value": {
                    "prop_name": "Slots",
                    "prop_type": "StructProperty",
                    "values": new_slots,
                    "type_name": "PalCharacterSlotSaveData",
                    "id": _to_guid(ZERO_GUID),
                },
                "type": "ArrayProperty",
            }

    # Persist Guild & BaseCamp edits (guild name, leader, members, bases, deletions, guild chest, lab research, base storage)
    guilds_payload = world_data.get("guilds") or []
    if guilds_payload:
        guild_by_gid = {str(g.get("id") or "").lower(): g for g in guilds_payload if g.get("id")}
        base_updates_by_id: Dict[str, Dict[str, Any]] = {}
        base_owner_guild_by_id: Dict[str, str] = {}
        for g in guilds_payload:
            gid_low = str(g.get("id") or "").lower()
            chest_cid = str(g.get("guildChestContainerId") or "")
            if chest_cid and chest_cid in item_containers and isinstance(g.get("guildChest"), list):
                _write_item_container(item_containers, chest_cid, g.get("guildChest") or [])
            for b in g.get("bases") or []:
                bid = str(b.get("baseId") or "").lower()
                if bid:
                    base_updates_by_id[bid] = b
                    if gid_low:
                        base_owner_guild_by_id[bid] = gid_low
                for sc in b.get("storageContainers") or []:
                    scid = str(sc.get("id") or "")
                    if scid and scid in item_containers and isinstance(sc.get("slots"), list):
                        _write_item_container(item_containers, scid, sc.get("slots") or [])

        # Update GroupSaveDataMap (guild_name, base_camp_level, admin_player_uid, players, base_ids) + delete removed guilds + create split guilds
        group_map_prop = wsd.get("GroupSaveDataMap")
        group_entries = _get_array_values(group_map_prop)
        guild_template_entry = None
        kept_groups: List[Dict[str, Any]] = []
        present_gids: set[str] = set()
        for g_entry in group_entries:
            if not isinstance(g_entry, dict):
                kept_groups.append(g_entry)
                continue
            gid_low = _uuid_str(g_entry.get("key")).lower()
            g_val = g_entry.get("value", {})
            g_type = str(_val(g_val.get("GroupType"), ""))
            is_guild_type = "Guild" in g_type
            if is_guild_type and guild_template_entry is None:
                guild_template_entry = copy.deepcopy(g_entry)

            if is_guild_type and gid_low not in guild_by_gid:
                # Only prune real guilds that the user explicitly deleted in UI (never prune non-guild organizations)
                continue

            g_upd = guild_by_gid.get(gid_low)
            if g_upd:
                present_gids.add(gid_low)
                rd_wrap = g_val.get("RawData") if isinstance(g_val, dict) else None
                rd_val = rd_wrap.get("value") if isinstance(rd_wrap, dict) else None
                is_raw_bytes = isinstance(rd_val, dict) and "values" in rd_val
                dec = None
                if is_raw_bytes:
                    try:
                        dec = group_raw.decode_bytes(group_reader, rd_val["values"], g_type)
                    except Exception:
                        dec = None
                elif isinstance(rd_val, dict):
                    dec = rd_val
                if isinstance(dec, dict):
                    if isinstance(g_upd.get("name"), str) and g_upd["name"].strip():
                        dec["guild_name"] = g_upd["name"].strip()
                    if g_upd.get("baseCampLevel") is not None:
                        dec["base_camp_level"] = max(1, min(30, int(g_upd["baseCampLevel"] or 1)))
                    upd_members = g_upd.get("members") or []
                    existing_member_info: Dict[str, Dict[str, Any]] = {}
                    for m in dec.get("players") or []:
                        if isinstance(m, dict):
                            muid = _uuid_str(m.get("player_uid")).lower()
                            if muid:
                                existing_member_info[muid] = m
                    if upd_members:
                        new_players_list: List[Dict[str, Any]] = []
                        for um in upd_members:
                            muid = _normalize_uid(str(um.get("playerUid") or ""))
                            if not muid:
                                continue
                            prev_m = existing_member_info.get(muid)
                            pl_prof = players_by_uid.get(muid)
                            pname = str(um.get("name") or (pl_prof.get("name") if pl_prof else "") or "Player").strip()
                            last_on = int(
                                um.get("lastOnline")
                                or ((prev_m or {}).get("player_info") or {}).get("last_online_real_time")
                                or 0
                            )
                            new_players_list.append({
                                "player_uid": _to_guid(muid),
                                "player_info": {
                                    "last_online_real_time": last_on,
                                    "player_name": pname,
                                },
                            })
                        if new_players_list and g_type == "EPalGroupType::Guild":
                            dec["players"] = new_players_list
                    desired_admin = _normalize_uid(str(g_upd.get("adminPlayerUid") or ""))
                    if g_type == "EPalGroupType::Guild" and desired_admin:
                        dec["admin_player_uid"] = _to_guid(desired_admin)
                    if isinstance(dec.get("base_ids"), list):
                        dec["base_ids"] = [
                            _to_guid(_normalize_uid(str(b.get("baseId") or "")))
                            for b in (g_upd.get("bases") or [])
                            if _normalize_uid(str(b.get("baseId") or ""))
                        ]
                    if is_raw_bytes:
                        rd_val["values"] = [b for b in group_raw.encode_bytes(dec)]
            kept_groups.append(g_entry)

        # Create any newly added guilds (e.g., member split into solo guild) using existing guild template
        if guild_template_entry is not None:
            for gid_low, g_upd in guild_by_gid.items():
                if gid_low in present_gids or not _normalize_uid(gid_low):
                    continue
                new_g = copy.deepcopy(guild_template_entry)
                new_g["key"] = _to_guid(_normalize_uid(gid_low))
                ng_val = new_g.get("value", {})
                ng_type = str(_val(ng_val.get("GroupType"), "EPalGroupType::Guild"))
                rd_wrap = ng_val.get("RawData") if isinstance(ng_val, dict) else None
                rd_val = rd_wrap.get("value") if isinstance(rd_wrap, dict) else None
                is_raw_bytes = isinstance(rd_val, dict) and "values" in rd_val
                dec = group_raw.decode_bytes(group_reader, rd_val["values"], ng_type) if is_raw_bytes else (rd_val if isinstance(rd_val, dict) else None)
                if isinstance(dec, dict):
                    dec["group_id"] = _to_guid(_normalize_uid(gid_low))
                    dec["guild_name"] = str(g_upd.get("name") or "New Guild").strip()
                    dec["base_camp_level"] = max(1, min(30, int(g_upd.get("baseCampLevel") or 1)))
                    dec["base_ids"] = [
                        _to_guid(_normalize_uid(str(b.get("baseId") or "")))
                        for b in (g_upd.get("bases") or [])
                        if _normalize_uid(str(b.get("baseId") or ""))
                    ]
                    dec["map_object_instance_ids_base_camp_points"] = []
                    dec["individual_character_handle_ids"] = [
                        {"guid": _to_guid(own_u), "instance_id": _to_guid(ins_u)}
                        for own_u, ins_u in desired_guild_handles.get(_normalize_uid(gid_low), [])
                    ]
                    upd_members = g_upd.get("members") or []
                    desired_admin = _normalize_uid(str(g_upd.get("adminPlayerUid") or (upd_members[0]["playerUid"] if upd_members else ZERO_GUID)))
                    if ng_type == "EPalGroupType::Guild":
                        dec["admin_player_uid"] = _to_guid(desired_admin)
                        dec["players"] = [
                            {
                                "player_uid": _to_guid(_normalize_uid(str(um.get("playerUid") or ""))),
                                "player_info": {
                                    "last_online_real_time": int(um.get("lastOnline") or 0),
                                    "player_name": str(um.get("name") or "Player"),
                                },
                            }
                            for um in upd_members
                            if _normalize_uid(str(um.get("playerUid") or ""))
                        ]
                    if is_raw_bytes:
                        rd_val["values"] = [b for b in group_raw.encode_bytes(dec)]
                kept_groups.append(new_g)

        _set_struct_array_values(group_map_prop, kept_groups)

        # Update / delete BaseCampSaveData entries & prune MapObjectSaveData for deleted bases
        bc_prop = wsd.get("BaseCampSaveData")
        bc_list = _get_array_values(bc_prop)
        deleted_base_ids: set[str] = set()
        deleted_worker_cids: set[str] = set()
        kept_bases: List[Dict[str, Any]] = []
        existing_base_ids: set[str] = set()
        base_template = None
        for bc in bc_list:
            if not isinstance(bc, dict):
                kept_bases.append(bc)
                continue
            if base_template is None:
                base_template = copy.deepcopy(bc)
            bc_id = _uuid_str(bc.get("key")).lower()
            existing_base_ids.add(bc_id)
            b_upd = base_updates_by_id.get(bc_id)
            if not b_upd:
                deleted_base_ids.add(bc_id)
                wd_rd = _val((bc.get("value") or {}).get("WorkerDirector", {}).get("value", {}).get("RawData"), None)
                w_cid = _uuid_str(wd_rd.get("container_id")) if isinstance(wd_rd, dict) else ""
                if w_cid:
                    deleted_worker_cids.add(w_cid)
                continue
            bc_val = bc.get("value", {})
            raw_bc = _val(bc_val.get("RawData"), None)
            if isinstance(raw_bc, dict):
                if isinstance(b_upd.get("name"), str):
                    raw_bc["name"] = b_upd["name"]
                if b_upd.get("unrealX") is not None and b_upd.get("unrealY") is not None:
                    tf = raw_bc.get("transform")
                    if isinstance(tf, dict) and isinstance(tf.get("translation"), dict):
                        tf["translation"]["x"] = float(b_upd["unrealX"])
                        tf["translation"]["y"] = float(b_upd["unrealY"])
                        if b_upd.get("unrealZ") is not None:
                            tf["translation"]["z"] = float(b_upd["unrealZ"])
                owner_gid = base_owner_guild_by_id.get(bc_id)
                if owner_gid and _normalize_uid(owner_gid):
                    raw_bc["group_id_belong_to"] = _to_guid(_normalize_uid(owner_gid))
            kept_bases.append(bc)

        if base_template is not None:
            for bid_low, b_upd in base_updates_by_id.items():
                if bid_low in existing_base_ids or not _normalize_uid(bid_low):
                    continue
                new_bc = copy.deepcopy(base_template)
                norm_bid = _normalize_uid(bid_low)
                new_bc["key"] = _to_guid(norm_bid)
                nb_val = new_bc.get("value", {})
                raw_bc = _val(nb_val.get("RawData"), None)
                if isinstance(raw_bc, dict):
                    raw_bc["id"] = _to_guid(norm_bid)
                    raw_bc["name"] = str(b_upd.get("name") or "New Base")
                    owner_gid = base_owner_guild_by_id.get(bid_low)
                    if owner_gid and _normalize_uid(owner_gid):
                        raw_bc["group_id_belong_to"] = _to_guid(_normalize_uid(owner_gid))
                    tf = raw_bc.get("transform")
                    if isinstance(tf, dict) and isinstance(tf.get("translation"), dict) and b_upd.get("unrealX") is not None:
                        tf["translation"]["x"] = float(b_upd["unrealX"])
                        tf["translation"]["y"] = float(b_upd["unrealY"] or 0.0)
                        tf["translation"]["z"] = float(b_upd["unrealZ"] or 0.0)
                wd_rd = _val((nb_val.get("WorkerDirector") or {}).get("value", {}).get("RawData"), None)
                if isinstance(wd_rd, dict):
                    new_wcid = str(uuid.uuid4())
                    wd_rd["id"] = _to_guid(str(uuid.uuid4()))
                    wd_rd["container_id"] = _to_guid(new_wcid)
                    cc_prop = wsd.get("CharacterContainerSaveData")
                    cc_list = _get_array_values(cc_prop)
                    tmpl_cc = next((ce for ce in cc_list if isinstance(ce, dict)), None)
                    if tmpl_cc is not None:
                        new_cc = copy.deepcopy(tmpl_cc)
                        new_cc["key"]["ID"]["value"] = _to_guid(new_wcid)
                        _set_prop(new_cc["value"], "SlotNum", "IntProperty", max(15, int(b_upd.get("workerSlots") or 20)))
                        _set_struct_array_values(new_cc["value"].get("Slots"), [])
                        cc_list.append(new_cc)
                        _set_struct_array_values(cc_prop, cc_list)
                kept_bases.append(new_bc)

        _set_struct_array_values(bc_prop, kept_bases)

        if deleted_base_ids:
            mo_prop = wsd.get("MapObjectSaveData")
            mo_list = _get_array_values(mo_prop)
            kept_mos = []
            for mo in mo_list:
                if not isinstance(mo, dict):
                    kept_mos.append(mo)
                    continue
                mo_val = mo.get("value", {}) if isinstance(mo.get("value"), dict) else mo
                model_rd = _val(((mo_val.get("Model") or {}).get("value") or {}).get("RawData"), {}) if isinstance(mo_val, dict) else {}
                mo_base = _uuid_str(model_rd.get("base_camp_id_belong_to")).lower() if isinstance(model_rd, dict) else ""
                if mo_base and mo_base in deleted_base_ids:
                    continue
                kept_mos.append(mo)
            _set_struct_array_values(mo_prop, kept_mos)
            if deleted_worker_cids:
                cc_prop = wsd.get("CharacterContainerSaveData")
                cc_vals = _get_array_values(cc_prop)
                _set_struct_array_values(
                    cc_prop,
                    [
                        ce for ce in cc_vals
                        if not (isinstance(ce, dict) and _uuid_str(ce.get("key", {}).get("ID")).lower() in deleted_worker_cids)
                    ],
                )

        # Write Lab Research & prune deleted guilds from GuildExtraSaveDataMap
        ge_prop = wsd.get("GuildExtraSaveDataMap")
        ge_vals = _get_array_values(ge_prop)
        kept_ge: List[Dict[str, Any]] = []
        for ge in ge_vals:
            if not isinstance(ge, dict):
                kept_ge.append(ge)
                continue
            ge_id = _uuid_str(ge.get("key")).lower()
            if ge_id and ge_id not in guild_by_gid:
                continue
            g_upd = guild_by_gid.get(ge_id)
            if g_upd and isinstance(g_upd.get("labResearch"), list):
                ge_val = ge.get("value", {}) if isinstance(ge.get("value"), dict) else {}
                lab_obj = ge_val.get("Lab")
                if isinstance(lab_obj, dict):
                    lab_rd = _val(lab_obj.get("value", {}).get("RawData") if isinstance(lab_obj.get("value"), dict) else lab_obj.get("RawData"), None)
                    if isinstance(lab_rd, dict):
                        lab_rd["research_info"] = [
                            {
                                "research_id": str(r.get("researchId") or ""),
                                "work_amount": float(r.get("workAmount") or 0.0),
                            }
                            for r in g_upd["labResearch"]
                            if r.get("researchId")
                        ]
            kept_ge.append(ge)
        _set_struct_array_values(ge_prop, kept_ge)

    out_level = os.path.join(out_dir, "Level.sav")
    _save_gvas(gvas, save_type, out_level)

    if os.path.isdir(players_dir):
        dps_pals = [p for p in world_data.get("pals", []) if p.get("container") == "dimension"]
        for fname in sorted(os.listdir(players_dir)):
            if not fname.lower().endswith("_dps.sav"):
                continue
            src_dps = os.path.join(players_dir, fname)
            dst_dps = os.path.join(out_dir, "Players", fname)
            try:
                _save_dps_file(src_dps, dst_dps, dps_pals, experimental=experimental)
            except Exception as exc:
                print(f"[palworld_bridge] Warning: failed writing {fname}, copying untouched ({exc})", file=sys.stderr)
                if os.path.abspath(src_dps) != os.path.abspath(dst_dps):
                    os.makedirs(os.path.dirname(dst_dps), exist_ok=True)
                    with open(src_dps, "rb") as rf, open(dst_dps, "wb") as wf:
                        wf.write(rf.read())


def _patch_pal_array_file(save_prop: Any, pals: List[Dict[str, Any]], experimental: bool = False) -> None:
    save_data = _get_array_values(save_prop)
    if not isinstance(save_data, list):
        raise ValueError("Unsupported Pal array structure.")
    template_item = None
    empty_template = None
    by_inst_uid: Dict[str, Dict[str, Any]] = {}
    for item in save_data:
        if not isinstance(item, dict):
            continue
        sp_wrap = item.get("SaveParameter") or item
        sp = sp_wrap.get("value", sp_wrap) if isinstance(sp_wrap, dict) else {}
        char_id = str(_val(sp.get("CharacterID"), "") or "") if isinstance(sp, dict) else ""
        if char_id and char_id != "None":
            if template_item is None:
                template_item = copy.deepcopy(item)
            uid = _uuid_str(item.get("InstanceId"))
            if uid and uid != ZERO_GUID:
                by_inst_uid[uid] = item
        elif empty_template is None:
            empty_template = copy.deepcopy(item)

    if template_item is None and save_data:
        template_item = copy.deepcopy(save_data[0])

    max_slot = max([int(p.get("slotIndex", 0)) for p in pals] + [len(save_data) - 1, -1])
    total_slots = max(len(save_data), max_slot + 1)
    if total_slots == 0 and not pals:
        _set_struct_array_values(save_prop, [])
        return

    placed: Dict[int, Dict[str, Any]] = {}
    unassigned: List[Dict[str, Any]] = []
    for idx, pal in enumerate(pals):
        pal_uid = str(pal.get("uid", "")).lower()
        si = int(pal.get("slotIndex", idx))
        orig_item = by_inst_uid.get(pal_uid)
        if orig_item is None and 0 <= si < len(save_data) and isinstance(save_data[si], dict):
            orig_item = save_data[si]
        if orig_item is None and idx < len(save_data) and isinstance(save_data[idx], dict):
            orig_item = save_data[idx]

        if orig_item is not None:
            item = copy.deepcopy(orig_item)
        elif template_item is not None:
            item = copy.deepcopy(template_item)
            if isinstance(item.get("InstanceId"), dict):
                inst_val = item["InstanceId"].get("value")
                if isinstance(inst_val, dict) and isinstance(inst_val.get("InstanceId"), dict):
                    inst_val["InstanceId"]["value"] = _to_guid(_normalize_uid(pal_uid or str(uuid.uuid4())))
        else:
            continue

        sp_wrap = item.get("SaveParameter") or item
        if isinstance(sp_wrap, dict) and isinstance(sp_wrap.get("value"), dict):
            _patch_pal_into_save_param(sp_wrap["value"], pal, experimental=experimental)

        si = int(pal.get("slotIndex", idx))
        if 0 <= si < total_slots and si not in placed:
            placed[si] = item
        else:
            unassigned.append(item)

    for item in unassigned:
        free_si = next((i for i in range(total_slots) if i not in placed), None)
        if free_si is None:
            free_si = total_slots
            total_slots += 1
        placed[free_si] = item

    new_list: List[Dict[str, Any]] = []
    for i in range(total_slots):
        if i in placed:
            new_list.append(placed[i])
        elif i < len(save_data) and isinstance(save_data[i], dict) and empty_template is None:
            # Clear slot if original array didn't provide an empty slot template
            blank = copy.deepcopy(save_data[i])
            sp_wrap = blank.get("SaveParameter") or blank
            if isinstance(sp_wrap, dict) and isinstance(sp_wrap.get("value"), dict):
                _set_prop(sp_wrap["value"], "CharacterID", "NameProperty", "None")
            new_list.append(blank)
        elif empty_template is not None:
            new_list.append(copy.deepcopy(empty_template))
        elif template_item is not None:
            blank = copy.deepcopy(template_item)
            sp_wrap = blank.get("SaveParameter") or blank
            if isinstance(sp_wrap, dict) and isinstance(sp_wrap.get("value"), dict):
                _set_prop(sp_wrap["value"], "CharacterID", "NameProperty", "None")
            new_list.append(blank)

    _set_struct_array_values(save_prop, new_list)


def _save_dps_file(source_file: str, out_file: str, pals: List[Dict[str, Any]], experimental: bool = False):
    gvas, save_type = _load_gvas(source_file)
    _, save_prop = _find_pal_array_prop(gvas.properties)
    if save_prop is None:
        raise ValueError("Unsupported *_dps.sav structure.")
    _patch_pal_array_file(save_prop, pals, experimental=experimental)
    _save_gvas(gvas, save_type, out_file)


def _save_gps_file(source_file: str, out_file: str, pals: List[Dict[str, Any]], experimental: bool = False):
    gvas, save_type = _load_gvas(source_file)
    props = gvas.properties
    save_prop = props.get("SaveParameterArray") if props.get("SaveParameterArray") is not None else props.get("GlobalPalData")
    if save_prop is None:
        _, save_prop = _find_pal_array_prop(props)
    if save_prop is None:
        raise ValueError("Unsupported GlobalPalStorage.sav structure.")
    _patch_pal_array_file(save_prop, pals, experimental=experimental)
    _save_gvas(gvas, save_type, out_file)


def _swap_guid_in_tree(obj: Any, uid_a: str, uid_b: str, counts: Dict[str, int]) -> None:
    """Recursively swap two UUID strings/GUID objects inside GVAS property trees."""
    if isinstance(obj, dict):
        for k, v in list(obj.items()):
            if isinstance(v, str):
                nv = _normalize_uid(v)
                if nv == uid_a:
                    obj[k] = _uuid_str(uid_b)
                    counts["refs"] = counts.get("refs", 0) + 1
                elif nv == uid_b:
                    obj[k] = _uuid_str(uid_a)
                    counts["refs"] = counts.get("refs", 0) + 1
            elif hasattr(v, "uuid") or (type(v).__name__ == "UUID"):
                nv = _normalize_uid(str(v))
                if nv == uid_a:
                    obj[k] = _to_guid(uid_b)
                    counts["refs"] = counts.get("refs", 0) + 1
                elif nv == uid_b:
                    obj[k] = _to_guid(uid_a)
                    counts["refs"] = counts.get("refs", 0) + 1
            else:
                _swap_guid_in_tree(v, uid_a, uid_b, counts)
    elif isinstance(obj, list):
        for i, item in enumerate(obj):
            if isinstance(item, str):
                nv = _normalize_uid(item)
                if nv == uid_a:
                    obj[i] = _uuid_str(uid_b)
                    counts["refs"] = counts.get("refs", 0) + 1
                elif nv == uid_b:
                    obj[i] = _uuid_str(uid_a)
                    counts["refs"] = counts.get("refs", 0) + 1
            elif hasattr(item, "uuid") or (type(item).__name__ == "UUID"):
                nv = _normalize_uid(str(item))
                if nv == uid_a:
                    obj[i] = _to_guid(uid_b)
                    counts["refs"] = counts.get("refs", 0) + 1
                elif nv == uid_b:
                    obj[i] = _to_guid(uid_a)
                    counts["refs"] = counts.get("refs", 0) + 1
            else:
                _swap_guid_in_tree(item, uid_a, uid_b, counts)


def _swap_player_uids(save_dir: str, out_dir: str, raw_uid_a: str, raw_uid_b: str) -> Dict[str, int]:
    """Swap two players' UIDs across Level.sav and Players/*.sav files."""
    import shutil

    uid_a = _normalize_uid(raw_uid_a)
    uid_b = _normalize_uid(raw_uid_b)
    if not uid_a or not uid_b or uid_a == uid_b:
        raise ValueError("Two distinct valid player UIDs are required.")

    os.makedirs(out_dir, exist_ok=True)
    # Copy untouched files first
    if os.path.abspath(save_dir) != os.path.abspath(out_dir):
        for entry in os.listdir(save_dir):
            src = os.path.join(save_dir, entry)
            dst = os.path.join(out_dir, entry)
            if os.path.isfile(src):
                shutil.copy2(src, dst)
            elif os.path.isdir(src) and entry.lower() == "players":
                os.makedirs(dst, exist_ok=True)
                for pf in os.listdir(src):
                    psrc = os.path.join(src, pf)
                    if os.path.isfile(psrc):
                        shutil.copy2(psrc, os.path.join(dst, pf))

    level_path = os.path.join(save_dir, "Level.sav")
    if not os.path.exists(level_path):
        raise FileNotFoundError(f"Level.sav not found in {save_dir}")

    gvas, save_type = _load_gvas(level_path)
    wsd = _val(gvas.properties.get("worldSaveData"), {})
    counts: Dict[str, int] = {"refs": 0, "pals": 0, "groups": 0, "files": 0}

    # Swap CharacterSaveParameterMap keys & OwnerPlayerUId/OldOwnerPlayerUIds
    for entry in _get_array_values(wsd.get("CharacterSaveParameterMap")):
        if not isinstance(entry, dict):
            continue
        key = entry.get("key")
        if isinstance(key, dict):
            puid = _normalize_uid(str(_val(key.get("PlayerUId"), "")))
            if puid == uid_a:
                _set_prop(key, "PlayerUId", "StructProperty", _to_guid(uid_b))
                counts["refs"] += 1
            elif puid == uid_b:
                _set_prop(key, "PlayerUId", "StructProperty", _to_guid(uid_a))
                counts["refs"] += 1
        sp = entry.get("value", {}).get("RawData", {}).get("value", {}).get("object", {}).get("SaveParameter", {}).get("value", {})
        if isinstance(sp, dict):
            owner_u = _normalize_uid(str(_val(sp.get("OwnerPlayerUId"), "")))
            if owner_u == uid_a:
                sp["OwnerPlayerUId"]["value"] = _to_guid(uid_b)
                counts["pals"] += 1
            elif owner_u == uid_b:
                sp["OwnerPlayerUId"]["value"] = _to_guid(uid_a)
                counts["pals"] += 1
            _swap_guid_in_tree(sp.get("OldOwnerPlayerUIds"), uid_a, uid_b, counts)
            _swap_guid_in_tree(sp.get("SlotID") or sp.get("SlotId"), uid_a, uid_b, counts)

    # Swap GroupSaveDataMap (raw decoded bytes if available)
    for g_entry in _get_array_values(wsd.get("GroupSaveDataMap")):
        if not isinstance(g_entry, dict):
            continue
        g_val = g_entry.get("value", {})
        _swap_guid_in_tree(g_val, uid_a, uid_b, counts)
        counts["groups"] += 1

    # Swap remaining references inside GuildExtraSaveDataMap / MapObjectSaveData
    _swap_guid_in_tree(wsd.get("GuildExtraSaveDataMap"), uid_a, uid_b, counts)
    _swap_guid_in_tree(wsd.get("MapObjectSaveData"), uid_a, uid_b, counts)

    _save_gvas(gvas, save_type, os.path.join(out_dir, "Level.sav"))

    # Swap Players/*.sav and *_dps.sav filenames & internal PlayerUId fields
    players_out = os.path.join(out_dir, "Players")
    if os.path.isdir(players_out):
        hex_a = uid_a.replace("-", "").upper()
        hex_b = uid_b.replace("-", "").upper()
        temp_suffix = ".swap_tmp"
        renames: List[Tuple[str, str]] = []
        for fname in sorted(os.listdir(players_out)):
            upper = fname.upper()
            if upper == f"{hex_a}.SAV":
                renames.append((os.path.join(players_out, fname), os.path.join(players_out, f"{hex_b}.sav")))
            elif upper == f"{hex_b}.SAV":
                renames.append((os.path.join(players_out, fname), os.path.join(players_out, f"{hex_a}.sav")))
            elif upper == f"{hex_a}_DPS.SAV":
                renames.append((os.path.join(players_out, fname), os.path.join(players_out, f"{hex_b}_dps.sav")))
            elif upper == f"{hex_b}_DPS.SAV":
                renames.append((os.path.join(players_out, fname), os.path.join(players_out, f"{hex_a}_dps.sav")))
        for src_p, dst_p in renames:
            tmp_p = dst_p + temp_suffix
            os.replace(src_p, tmp_p)
            counts["files"] += 1
        for _src_p, dst_p in renames:
            tmp_p = dst_p + temp_suffix
            if os.path.exists(tmp_p):
                os.replace(tmp_p, dst_p)
                if dst_p.lower().endswith(".sav") and not dst_p.lower().endswith("_dps.sav"):
                    try:
                        pg, pt = _load_gvas(dst_p)
                        _swap_guid_in_tree(pg.properties, uid_a, uid_b, counts)
                        _save_gvas(pg, pt, dst_p)
                    except Exception:
                        pass

    return counts


def _transfer_player(source_dir: str, target_dir: str, out_dir: str, payload: Dict[str, Any]) -> Dict[str, Any]:
    """Transfer a player's character/stats, inventory, pals, tech, and appearance from source save to target save."""
    import copy
    import shutil

    src_uid = _normalize_uid(str(payload.get("sourcePlayerUid") or ""))
    tgt_uid = _normalize_uid(str(payload.get("targetPlayerUid") or src_uid))
    do_char = bool(payload.get("transferCharacter", True))
    do_inv = bool(payload.get("transferInventory", True))
    do_pals = bool(payload.get("transferPals", True))
    do_tech = bool(payload.get("transferTech", True))
    do_appearance = bool(payload.get("transferAppearance", True))

    if not src_uid:
        raise ValueError("Source player UID is required.")

    os.makedirs(out_dir, exist_ok=True)
    if os.path.abspath(target_dir) != os.path.abspath(out_dir):
        for entry in os.listdir(target_dir):
            src = os.path.join(target_dir, entry)
            dst = os.path.join(out_dir, entry)
            if os.path.isfile(src):
                shutil.copy2(src, dst)
            elif os.path.isdir(src) and entry.lower() == "players":
                os.makedirs(dst, exist_ok=True)
                for pf in os.listdir(src):
                    psrc = os.path.join(src, pf)
                    if os.path.isfile(psrc):
                        shutil.copy2(psrc, os.path.join(dst, pf))

    src_gvas, _ = _load_gvas(os.path.join(source_dir, "Level.sav"))
    tgt_gvas, tgt_save_type = _load_gvas(os.path.join(target_dir, "Level.sav"))
    src_wsd = _val(src_gvas.properties.get("worldSaveData"), {})
    tgt_wsd = _val(tgt_gvas.properties.get("worldSaveData"), {})

    transferred = {"character": False, "pals": 0, "playerSav": False}

    # Transfer character parameter entry and/or pals
    src_chars = _get_array_values(src_wsd.get("CharacterSaveParameterMap"))
    tgt_chars = _get_array_values(tgt_wsd.get("CharacterSaveParameterMap"))
    tgt_inst_ids = {
        _uuid_str(e.get("key", {}).get("InstanceId"))
        for e in tgt_chars
        if isinstance(e, dict)
    }

    for entry in src_chars:
        if not isinstance(entry, dict):
            continue
        key = entry.get("key", {})
        p_uid = _normalize_uid(str(_val(key.get("PlayerUId"), "")))
        sp = entry.get("value", {}).get("RawData", {}).get("value", {}).get("object", {}).get("SaveParameter", {}).get("value", {})
        is_player = bool(_val(sp.get("IsPlayer"), False)) if isinstance(sp, dict) else False
        owner_uid = _normalize_uid(str(_val(sp.get("OwnerPlayerUId"), ""))) if isinstance(sp, dict) else ""

        if is_player and p_uid == src_uid and (do_char or do_appearance):
            cloned = copy.deepcopy(entry)
            if tgt_uid != src_uid:
                _swap_guid_in_tree(cloned, src_uid, tgt_uid, {})
            # Replace matching player entry in target or append
            replaced = False
            for idx, te in enumerate(tgt_chars):
                if isinstance(te, dict) and _normalize_uid(str(_val(te.get("key", {}).get("PlayerUId"), ""))) == tgt_uid:
                    if do_char:
                        tgt_chars[idx] = cloned
                    elif do_appearance:
                        tsp = te.get("value", {}).get("RawData", {}).get("value", {}).get("object", {}).get("SaveParameter", {}).get("value", {})
                        csp = cloned.get("value", {}).get("RawData", {}).get("value", {}).get("object", {}).get("SaveParameter", {}).get("value", {})
                        if isinstance(tsp, dict) and isinstance(csp, dict):
                            for ak in ("VoiceID", "SkinName", "PlayerSkinData"):
                                if ak in csp:
                                    tsp[ak] = csp[ak]
                    replaced = True
                    break
            if not replaced and do_char:
                tgt_chars.append(cloned)
            transferred["character"] = True

        elif do_pals and not is_player and owner_uid == src_uid:
            inst_id = _uuid_str(key.get("InstanceId"))
            if inst_id and inst_id not in tgt_inst_ids:
                cloned = copy.deepcopy(entry)
                csp = cloned.get("value", {}).get("RawData", {}).get("value", {}).get("object", {}).get("SaveParameter", {}).get("value", {})
                if isinstance(csp, dict) and tgt_uid != src_uid:
                    _swap_guid_in_tree(csp, src_uid, tgt_uid, {})
                tgt_chars.append(cloned)
                tgt_inst_ids.add(inst_id)
                transferred["pals"] += 1

    _save_gvas(tgt_gvas, tgt_save_type, os.path.join(out_dir, "Level.sav"))

    # Copy player .sav if tech/inventory/character requested
    src_hex = src_uid.replace("-", "").upper()
    tgt_hex = tgt_uid.replace("-", "").upper()
    src_players = os.path.join(source_dir, "Players")
    out_players = os.path.join(out_dir, "Players")
    os.makedirs(out_players, exist_ok=True)
    if os.path.isdir(src_players) and (do_inv or do_tech or do_char):
        for fname in os.listdir(src_players):
            if fname.upper() == f"{src_hex}.SAV":
                dst_p = os.path.join(out_players, f"{tgt_hex}.sav")
                shutil.copy2(os.path.join(src_players, fname), dst_p)
                if tgt_uid != src_uid:
                    try:
                        pg, pt = _load_gvas(dst_p)
                        _swap_guid_in_tree(pg.properties, src_uid, tgt_uid, {})
                        _save_gvas(pg, pt, dst_p)
                    except Exception:
                        pass
                transferred["playerSav"] = True

    return {"transferred": transferred, "sourcePlayerUid": src_uid, "targetPlayerUid": tgt_uid}


def _convert_save_format(save_dir: str, out_dir: str, target_format: str) -> Dict[str, Any]:
    """Convert a Palworld save folder between Steam (.sav hierarchy) and GamePass/Xbox container layout."""
    import shutil
    import uuid as _uuid_mod

    os.makedirs(out_dir, exist_ok=True)
    converted_files: List[str] = []

    if target_format == "steam":
        # Flatten any GUID-named GamePass container blobs or preserve Level.sav / Players/*.sav
        players_out = os.path.join(out_dir, "Players")
        os.makedirs(players_out, exist_ok=True)
        for root, _, files in os.walk(save_dir):
            if "/backup/" in f"/{root.replace(os.sep, '/').lower()}/":
                continue
            for f in files:
                src = os.path.join(root, f)
                fl = f.lower()
                if fl == "level.sav":
                    shutil.copy2(src, os.path.join(out_dir, "Level.sav"))
                    converted_files.append("Level.sav")
                elif fl == "levelmeta.sav":
                    shutil.copy2(src, os.path.join(out_dir, "LevelMeta.sav"))
                    converted_files.append("LevelMeta.sav")
                elif fl == "localdata.sav":
                    shutil.copy2(src, os.path.join(out_dir, "LocalData.sav"))
                    converted_files.append("LocalData.sav")
                elif fl == "worldoption.sav":
                    shutil.copy2(src, os.path.join(out_dir, "WorldOption.sav"))
                    converted_files.append("WorldOption.sav")
                elif fl.endswith(".sav"):
                    shutil.copy2(src, os.path.join(players_out, f))
                    converted_files.append(f"Players/{f}")
    else:
        # Steam -> GamePass container layout + metadata manifest (compatible with Xbox save importers)
        containers: List[Dict[str, str]] = []
        for root, _, files in os.walk(save_dir):
            if "/backup/" in f"/{root.replace(os.sep, '/').lower()}/":
                continue
            for f in sorted(files):
                if not f.lower().endswith(".sav"):
                    continue
                src = os.path.join(root, f)
                rel = os.path.relpath(src, save_dir).replace(os.sep, "/")
                container_name = rel.replace("/", "-").replace(".sav", "").replace(".SAV", "")
                if container_name == "Level":
                    container_name = "Level"
                cid = _uuid_mod.uuid4().hex.upper()
                cdir = os.path.join(out_dir, cid)
                os.makedirs(cdir, exist_ok=True)
                shutil.copy2(src, os.path.join(cdir, "Data"))
                containers.append({
                    "name": container_name,
                    "originalPath": rel,
                    "containerId": cid,
                })
                converted_files.append(f"{cid}/Data ({rel})")
        with open(os.path.join(out_dir, "palforge_gamepass_manifest.json"), "w", encoding="utf-8") as mf:
            json.dump({"format": "gamepass", "containers": containers}, mf, indent=2)

    return {"targetFormat": target_format, "fileCount": len(converted_files), "files": converted_files[:64]}


def _scan_world_integrity(save_dir: str) -> Dict[str, Any]:
    level_sav = os.path.join(save_dir, "Level.sav")
    if not os.path.isfile(level_sav):
        raise FileNotFoundError(f"Level.sav not found inside {save_dir}")
    gvas, save_type = _load_gvas(level_sav)
    wsd = gvas.properties.get("worldSaveData", {}).get("value", {})
    
    issues = []
    total_pals = 0
    total_structures = 0
    total_containers = 0
    
    known_player_uids = set()
    char_save_map = _get_array_values(wsd.get("CharacterSaveParameterMap"))
    for entry in char_save_map:
        if isinstance(entry, dict):
            k = entry.get("key", {})
            puid = _uuid_str(k.get("PlayerUId") or k.get("PlayerUid"))
            if puid and puid != ZERO_GUID:
                known_player_uids.add(puid)
    
    decoded_groups, _ = _decode_groups(wsd, [])
    for gr in decoded_groups:
        for gp in gr.get("players", []):
            puid = _uuid_str(gp.get("player_uid"))
            if puid:
                known_player_uids.add(puid)

    seen_instance_ids = set()
    char_containers = _get_array_values(wsd.get("CharacterContainerSaveData"))
    for entry in char_containers:
        if not isinstance(entry, dict):
            continue
        cid = _uuid_str(entry.get("key", {}).get("ID"))
        slots = _get_array_values(entry.get("value", {}).get("Slots"))
        total_containers += 1
        for idx, slot in enumerate(slots):
            if not isinstance(slot, dict):
                continue
            raw_data = _val(slot.get("RawData"), {})
            if not isinstance(raw_data, dict):
                continue
            inst_id = _uuid_str(raw_data.get("instance_id"))
            if not inst_id or inst_id == ZERO_GUID:
                continue
            total_pals += 1
            
            if inst_id in seen_instance_ids:
                issues.append({
                    "id": f"dup-{inst_id[:8]}",
                    "type": "duplicate_guid",
                    "severity": "error",
                    "title": "Duplicate Pal Instance GUID",
                    "description": f"Pal instance ID {inst_id} appears multiple times in container {cid[:8]} slot {idx}.",
                    "targetId": inst_id,
                    "suggestedFix": "regenerate_guid"
                })
            else:
                seen_instance_ids.add(inst_id)
                
            owner = _uuid_str(raw_data.get("owner_uid") or raw_data.get("individual_id", {}).get("PlayerUId"))
            if owner and owner != ZERO_GUID and owner not in known_player_uids:
                issues.append({
                    "id": f"orphan-{inst_id[:8]}",
                    "type": "orphan_pal",
                    "severity": "warning",
                    "title": "Orphaned Pal Reference",
                    "description": f"Pal {inst_id[:8]} in container {cid[:8]} belongs to missing player UID {owner}.",
                    "targetId": inst_id,
                    "ownerUid": owner,
                    "suggestedFix": "quarantine"
                })

    map_objects = _get_array_values(wsd.get("MapObjectSaveData"))
    total_structures = len(map_objects)
    base_camps = _get_array_values(wsd.get("BaseCampSaveData"))
    base_ids = {_uuid_str(bc.get("id")) for bc in base_camps if isinstance(bc, dict)}
    
    for mo in map_objects:
        if not isinstance(mo, dict):
            continue
        base_belong = _uuid_str(mo.get("base_camp_id_belong_to"))
        if base_belong and base_belong != ZERO_GUID and base_belong not in base_ids:
            mo_id = _uuid_str(mo.get("id"))
            issues.append({
                "id": f"detached-{mo_id[:8] if mo_id else 'struct'}",
                "type": "detached_base_item",
                "severity": "info",
                "title": "Detached Base Structure",
                "description": f"Structure {mo_id[:8] if mo_id else ''} references non-existent base ID {base_belong[:8]}.",
                "targetId": mo_id or "",
                "suggestedFix": "purge"
            })

    quarantined_count = sum(1 for i in issues if i["type"] == "orphan_pal")
    read_only_sections: List[str] = []
    # Never-Guess safeguard: inspect unfamiliar RawData wrappers
    for key_name, prop_obj in wsd.items():
        if isinstance(prop_obj, dict) and prop_obj.get("type") == "StructProperty":
            val = prop_obj.get("value")
            if isinstance(val, dict) and "RawData" in val:
                rd = val.get("RawData")
                if isinstance(rd, dict) and rd.get("type") == "ArrayProperty" and isinstance(rd.get("value"), dict):
                    vals = rd["value"].get("values")
                    if isinstance(vals, list) and len(vals) > 0 and isinstance(vals[0], int):
                        read_only_sections.append(str(key_name))

    level_diag = _inspect_file_diagnostic(level_sav, "Level.sav")
    save_format_summary = [
        {
            "name": level_diag.get("name", "Level.sav"),
            "magic": level_diag.get("magic", "PlZ"),
            "saveType": level_diag.get("saveType", "0x32"),
            "bytes": level_diag.get("bytes", 0),
            "compression": level_diag.get("compression", "zlib"),
        }
    ]
    for extra in ("LevelMeta.sav", "WorldOption.sav", "LocalData.sav", "GlobalPalStorage.sav"):
        ep = os.path.join(save_dir, extra)
        if os.path.isfile(ep):
            ed = _inspect_file_diagnostic(ep, extra)
            save_format_summary.append({
                "name": ed.get("name", extra),
                "magic": ed.get("magic", "PlZ"),
                "saveType": ed.get("saveType", "0x32"),
                "bytes": ed.get("bytes", 0),
                "compression": ed.get("compression", "zlib"),
            })

    return {
        "ok": True,
        "totalPals": total_pals,
        "totalStructures": total_structures,
        "totalContainers": total_containers,
        "issues": issues,
        "quarantinedCount": quarantined_count,
        "readOnlySections": sorted(set(read_only_sections)),
        "saveFormatSummary": save_format_summary,
    }


def _fix_world_integrity(save_dir: str, out_dir: str, fix_payload: Dict[str, Any]) -> Dict[str, Any]:
    level_sav = os.path.join(save_dir, "Level.sav")
    if not os.path.isfile(level_sav):
        raise FileNotFoundError(f"Level.sav not found inside {save_dir}")
    gvas, save_type = _load_gvas(level_sav)
    wsd = gvas.properties.get("worldSaveData", {}).get("value", {})
    
    actions = fix_payload.get("actions", [])
    action_map = {a.get("targetId"): a.get("fixType") for a in actions if isinstance(a, dict)}
    
    fixed_count = 0
    char_containers = _get_array_values(wsd.get("CharacterContainerSaveData"))
    for entry in char_containers:
        if not isinstance(entry, dict):
            continue
        slots = _get_array_values(entry.get("value", {}).get("Slots"))
        for slot in slots:
            if not isinstance(slot, dict):
                continue
            raw_data = _val(slot.get("RawData"), {})
            if not isinstance(raw_data, dict):
                continue
            inst_id = _uuid_str(raw_data.get("instance_id"))
            if not inst_id:
                continue
            fix = action_map.get(inst_id)
            if fix == "regenerate_guid":
                new_guid_str = str(uuid.uuid4())
                if "instance_id" in raw_data:
                    raw_data["instance_id"] = _to_guid(new_guid_str)
                fixed_count += 1
            elif fix == "quarantine" or fix == "purge":
                slot["RawData"] = None
                fixed_count += 1

    _save_gvas(gvas, save_type, os.path.join(out_dir, "Level.sav"))
    return {"ok": True, "fixedCount": fixed_count}


_WORKSTATION_KEYWORDS = (
    "work", "bench", "factory", "furnace", "crusher", "mill", "cook", "pot",
    "sphere", "weapon", "assembly", "line", "lab", "ranch", "breeding", "farm",
    "mine", "pit", "logging", "heater", "cooler", "generator", "electric", "medicine",
)
_OWNERSHIP_STRIP_KEYS = {
    "build_player_uid",
    "owner_player_uid",
    "group_id_belong_to",
    "base_camp_id_belong_to",
    "player_uid",
    "guild_id",
}


def _quat_to_yaw_deg(rot: Dict[str, Any]) -> float:
    import math
    if not isinstance(rot, dict):
        return 0.0
    x = float(rot.get("x", 0.0) or 0.0)
    y = float(rot.get("y", 0.0) or 0.0)
    z = float(rot.get("z", 0.0) or 0.0)
    w = float(rot.get("w", 1.0) or 1.0)
    siny_cosp = 2.0 * (w * z + x * y)
    cosy_cosp = 1.0 - 2.0 * (y * y + z * z)
    return round(math.degrees(math.atan2(siny_cosp, cosy_cosp)) % 360.0, 2)


def _rotate_xy_deg(lx: float, ly: float, yaw_deg: float) -> Tuple[float, float]:
    import math
    rad = math.radians(yaw_deg)
    c, s = math.cos(rad), math.sin(rad)
    return lx * c - ly * s, lx * s + ly * c


def _apply_yaw_to_quat(rot: Dict[str, Any], delta_yaw_deg: float) -> Dict[str, float]:
    import math
    base_yaw = _quat_to_yaw_deg(rot)
    half = math.radians((base_yaw + delta_yaw_deg) * 0.5)
    return {"x": 0.0, "y": 0.0, "z": math.sin(half), "w": math.cos(half)}


def _classify_map_object(obj_id: str, has_item_container: bool) -> str:
    if has_item_container:
        return "storage"
    lower = obj_id.lower()
    if any(k in lower for k in _WORKSTATION_KEYWORDS):
        return "workstation"
    return "structure"


def _export_base_blueprint(
    save_dir: str,
    base_id: str,
    blueprint_name: str = "",
    author: str = "PalForge",
    options: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    opts = options if isinstance(options, dict) else {}
    include_structures = opts.get("structures", True) is not False
    include_workstations = opts.get("workstations", True) is not False
    include_storages = opts.get("storageContainers", True) is not False
    include_identity = opts.get("baseIdentity", True) is not False
    level_sav = os.path.join(save_dir, "Level.sav")
    if not os.path.isfile(level_sav):
        raise FileNotFoundError(f"Level.sav not found inside {save_dir}")
    gvas, _ = _load_gvas(level_sav)
    wsd = gvas.properties.get("worldSaveData", {}).get("value", {})

    # Locate origin base camp transform
    base_camps = _get_array_values(wsd.get("BaseCampSaveData"))
    target_bc = None
    target_name = "Base Camp"
    resolved_base_id = (base_id or "").strip().lower()
    res_clean = resolved_base_id.replace("-", "")
    for idx, bc in enumerate(base_camps):
        if not isinstance(bc, dict):
            continue
        bc_key = _uuid_str(bc.get("key"))
        bc_val = bc.get("value", {})
        raw_bc = _val(bc_val.get("RawData"), {})
        bc_id = bc_key or (_uuid_str(raw_bc.get("id")) if isinstance(raw_bc, dict) else "")
        bc_clean = bc_id.replace("-", "").lower()
        if (
            bc_id.lower() == resolved_base_id
            or (res_clean and bc_clean == res_clean)
            or (not resolved_base_id and idx == 0)
            or f"base-{idx + 1}" == resolved_base_id
            or f"base-{idx}" == resolved_base_id
            or str(idx) == resolved_base_id
            or str(idx + 1) == resolved_base_id
        ):
            target_bc = raw_bc if isinstance(raw_bc, dict) else {}
            target_name = _sanitize_base_name(target_bc.get("name") or "", idx)
            resolved_base_id = bc_id.lower()
            res_clean = resolved_base_id.replace("-", "")
            break

    if target_bc is None:
        return {"ok": False, "code": "BASE_NOT_FOUND", "error": f"Base camp {base_id!r} not found in Level.sav."}

    trans = target_bc.get("transform", {}).get("translation", {}) if isinstance(target_bc.get("transform"), dict) else {}
    origin_x = float(trans.get("x", 0.0) or 0.0)
    origin_y = float(trans.get("y", 0.0) or 0.0)
    origin_z = float(trans.get("z", 0.0) or 0.0)

    container_slot_nums: Dict[str, int] = {}
    for entry in _get_array_values(wsd.get("ItemContainerSaveData")):
        if isinstance(entry, dict):
            cid = _uuid_str(entry.get("key", {}).get("ID"))
            val = entry.get("value", {})
            slots = _get_array_values(val.get("Slots"))
            if cid:
                container_slot_nums[cid] = int(_val(val.get("SlotNum"), len(slots)) or max(len(slots), 24))

    structures: List[Dict[str, Any]] = []
    workstations: List[Dict[str, Any]] = []
    storage_groups: List[Dict[str, Any]] = []

    for mo in _get_array_values(wsd.get("MapObjectSaveData")):
        if not isinstance(mo, dict):
            continue
        mo_val = mo.get("value", {}) if isinstance(mo.get("value"), dict) else mo
        if not isinstance(mo_val, dict):
            continue
        model = mo_val.get("Model")
        if not isinstance(model, dict):
            continue
        model_val = model.get("value", {}) if isinstance(model.get("value"), dict) else model
        model_rd = _val(model_val.get("RawData"), {}) if isinstance(model_val, dict) else {}
        if not isinstance(model_rd, dict):
            continue
        mo_base = _uuid_str(model_rd.get("base_camp_id_belong_to")).lower()
        if not mo_base or (mo_base != resolved_base_id and mo_base.replace("-", "") != res_clean):
            continue

        obj_id = str(model_rd.get("map_object_id") or _val(mo_val.get("MapObjectId")) or "Structure").strip()
        mo_trans = model_rd.get("initial_transform_cache", {}).get("translation") if isinstance(model_rd.get("initial_transform_cache"), dict) else None
        if not isinstance(mo_trans, dict):
            mo_trans = model_rd.get("transform", {}).get("translation", {}) if isinstance(model_rd.get("transform"), dict) else {}
        mo_rot = model_rd.get("initial_transform_cache", {}).get("rotation") if isinstance(model_rd.get("initial_transform_cache"), dict) else None
        if not isinstance(mo_rot, dict):
            mo_rot = model_rd.get("transform", {}).get("rotation", {}) if isinstance(model_rd.get("transform"), dict) else {}

        wx = float(mo_trans.get("x", origin_x) or origin_x)
        wy = float(mo_trans.get("y", origin_y) or origin_y)
        wz = float(mo_trans.get("z", origin_z) or origin_z)
        lx = round(wx - origin_x, 1)
        ly = round(wy - origin_y, 1)
        lz = round(wz - origin_z, 1)
        yaw = _quat_to_yaw_deg(mo_rot)

        concrete = mo_val.get("ConcreteModel")
        c_val = concrete.get("value", {}) if isinstance(concrete, dict) and isinstance(concrete.get("value"), dict) else {}
        mod_map = _get_array_values(c_val.get("ModuleMap")) if isinstance(c_val, dict) else []
        has_container = False
        slot_count = 24
        for me in mod_map:
            if not isinstance(me, dict):
                continue
            if "itemcontainer" in str(me.get("key") or "").lower():
                has_container = True
                m_rd = _val((me.get("value") or {}).get("RawData"), {})
                if isinstance(m_rd, dict):
                    scid = _uuid_str(m_rd.get("target_container_id"))
                    if scid and scid in container_slot_nums:
                        slot_count = container_slot_nums[scid]

        category = _classify_map_object(obj_id, has_container)
        # Strip ownership fields cleanly
        clean_props = {
            k: str(v) if hasattr(v, "hex") else v
            for k, v in model_rd.items()
            if k not in _OWNERSHIP_STRIP_KEYS and isinstance(v, (str, int, float, bool))
        }

        if category == "storage":
            storage_groups.append({
                "localX": lx,
                "localY": ly,
                "localZ": lz,
                "yawRotation": yaw,
                "containerKey": obj_id,
                "label": obj_id.replace("_", " "),
                "slotCount": slot_count,
            })
        elif category == "workstation":
            workstations.append({
                "localX": lx,
                "localY": ly,
                "localZ": lz,
                "yawRotation": yaw,
                "workstationId": obj_id,
            })
        else:
            structures.append({
                "localX": lx,
                "localY": ly,
                "localZ": lz,
                "yawRotation": yaw,
                "structureId": obj_id,
                "objectType": obj_id,
                "category": "structure",
                "properties": clean_props,
            })

    blueprint = {
        "version": 1,
        "blueprintName": blueprint_name.strip() or f"{target_name} Blueprint",
        "author": author.strip() or "PalForge",
        "createdTimestamp": int(time.time() * 1000),
        "sourceBaseName": target_name if include_identity else "Sanitized Base",
        "originOffset": {"x": round(origin_x, 1), "y": round(origin_y, 1), "z": round(origin_z, 1)},
        "structures": structures if include_structures else [],
        "workstations": workstations if include_workstations else [],
        "storageGroups": storage_groups if include_storages else [],
        "ownershipStripped": True,
    }
    return {"ok": True, "blueprint": blueprint}


def _paste_base_blueprint(save_dir: str, out_dir: str, payload: Dict[str, Any]) -> Dict[str, Any]:
    level_sav = os.path.join(save_dir, "Level.sav")
    if not os.path.isfile(level_sav):
        raise FileNotFoundError(f"Level.sav not found inside {save_dir}")
    gvas, save_type = _load_gvas(level_sav)
    wsd = gvas.properties.get("worldSaveData", {}).get("value", {})

    target_base_id = str(payload.get("targetBaseId") or "").strip().lower()
    target_clean = target_base_id.replace("-", "")
    new_base_info = payload.get("newBase") or {}
    blueprint = payload.get("blueprint") or {}
    yaw_deg = float(payload.get("yawDeg", 0.0) or 0.0)
    nudge_x = float(payload.get("nudgeX", 0.0) or 0.0)
    nudge_y = float(payload.get("nudgeY", 0.0) or 0.0)
    nudge_z = float(payload.get("nudgeZ", 0.0) or 0.0)
    build_options = payload.get("buildOptions") or {}

    bc_prop = wsd.get("BaseCampSaveData")
    base_camps = _get_array_values(bc_prop)
    target_bc = None
    resolved_base_id = ""
    for idx, bc in enumerate(base_camps):
        if not isinstance(bc, dict):
            continue
        bc_key = _uuid_str(bc.get("key"))
        bc_val = bc.get("value", {})
        raw_bc = _val(bc_val.get("RawData"), {})
        bc_id = bc_key or (_uuid_str(raw_bc.get("id")) if isinstance(raw_bc, dict) else "")
        bc_clean = bc_id.replace("-", "").lower()
        if (
            bc_id.lower() == target_base_id
            or (target_clean and bc_clean == target_clean)
            or f"base-{idx + 1}" == target_base_id
            or (not target_base_id and not new_base_info and idx == 0)
        ):
            target_bc = raw_bc if isinstance(raw_bc, dict) else {}
            resolved_base_id = bc_id
            break

    if target_bc is None and (new_base_info or target_base_id):
        norm_bid = _normalize_uid(new_base_info.get("id") or target_base_id or str(uuid.uuid4()))
        base_template = None
        for bc in base_camps:
            if isinstance(bc, dict):
                base_template = copy.deepcopy(bc)
                break
        if base_template is not None:
            new_bc = base_template
            new_bc["key"] = _to_guid(norm_bid)
            nb_val = new_bc.get("value", {})
            raw_bc = _val(nb_val.get("RawData"), None)
            if isinstance(raw_bc, dict):
                raw_bc["id"] = _to_guid(norm_bid)
                raw_bc["name"] = str(new_base_info.get("name") or blueprint.get("blueprintName") or "New Base")
                target_gid = new_base_info.get("guildId")
                if target_gid and _normalize_uid(target_gid):
                    raw_bc["group_id_belong_to"] = _to_guid(_normalize_uid(target_gid))
                tf = raw_bc.get("transform")
                if isinstance(tf, dict) and isinstance(tf.get("translation"), dict):
                    tf["translation"]["x"] = float(new_base_info.get("unrealX", 0.0) or 0.0)
                    tf["translation"]["y"] = float(new_base_info.get("unrealY", 0.0) or 0.0)
                    tf["translation"]["z"] = float(new_base_info.get("unrealZ", 0.0) or 0.0)

            wd_rd = _val((nb_val.get("WorkerDirector") or {}).get("value", {}).get("RawData"), None)
            if isinstance(wd_rd, dict):
                new_wcid = str(uuid.uuid4())
                wd_rd["id"] = _to_guid(str(uuid.uuid4()))
                wd_rd["container_id"] = _to_guid(new_wcid)
                cc_prop = wsd.get("CharacterContainerSaveData")
                cc_list = _get_array_values(cc_prop)
                tmpl_cc = next((ce for ce in cc_list if isinstance(ce, dict)), None)
                if tmpl_cc is not None:
                    new_cc = copy.deepcopy(tmpl_cc)
                    new_cc["key"]["ID"]["value"] = _to_guid(new_wcid)
                    _set_prop(new_cc["value"], "SlotNum", "IntProperty", 20)
                    _set_struct_array_values(new_cc["value"].get("Slots"), [])
                    cc_list.append(new_cc)
                    _set_struct_array_values(cc_prop, cc_list)

            group_map_prop = wsd.get("GroupSaveDataMap")
            groups = _get_array_values(group_map_prop)
            target_gid_norm = _normalize_uid(new_base_info.get("guildId", "")) if new_base_info.get("guildId") else None
            for g in groups:
                if not isinstance(g, dict):
                    continue
                g_key = _uuid_str(g.get("key"))
                g_val = g.get("value", {})
                g_rd = _val(g_val.get("RawData"), {})
                if not isinstance(g_rd, dict):
                    continue
                if not target_gid_norm or g_key == target_gid_norm or _uuid_str(g_rd.get("group_id")) == target_gid_norm:
                    base_ids_list = g_rd.get("base_ids")
                    if isinstance(base_ids_list, list):
                        base_ids_list.append(_to_guid(norm_bid))
                    break

            base_camps.append(new_bc)
            _set_struct_array_values(bc_prop, base_camps)
            target_bc = raw_bc
            resolved_base_id = norm_bid

    if target_bc is None or not resolved_base_id:
        return {"ok": False, "code": "BASE_NOT_FOUND", "error": f"Target base {target_base_id!r} not found."}

    if new_base_info and new_base_info.get("unrealX") is not None:
        tx = float(new_base_info.get("unrealX", 0.0) or 0.0)
        ty = float(new_base_info.get("unrealY", 0.0) or 0.0)
        tz = float(new_base_info.get("unrealZ", 0.0) or 0.0)
    else:
        trans = target_bc.get("transform", {}).get("translation", {}) if isinstance(target_bc.get("transform"), dict) else {}
        tx = float(trans.get("x", 0.0) or 0.0)
        ty = float(trans.get("y", 0.0) or 0.0)
        tz = float(trans.get("z", 0.0) or 0.0)

    map_objects_prop = wsd.get("MapObjectSaveData")
    map_objects = _get_array_values(map_objects_prop)

    resolved_clean = resolved_base_id.replace("-", "").lower()
    if build_options.get("replaceExistingStructures"):
        map_objects = [
            mo for mo in map_objects
            if not (
                isinstance(mo, dict)
                and _uuid_str(
                    _val(
                        (((mo.get("value") or {}).get("Model") or {}).get("value") or {}).get("RawData"),
                        {}
                    ).get("base_camp_id_belong_to")
                ).replace("-", "").lower() == resolved_clean
            )
        ]

    # Build template index by map_object_id so real cloned records preserve unknown GVAS properties
    template_by_id: Dict[str, Dict[str, Any]] = {}
    fallback_template: Optional[Dict[str, Any]] = None
    for mo in map_objects:
        if not isinstance(mo, dict):
            continue
        if fallback_template is None:
            fallback_template = mo
        mo_val = mo.get("value", {}) if isinstance(mo.get("value"), dict) else mo
        m_rd = _val(((mo_val.get("Model") or {}).get("value") or {}).get("RawData"), {}) if isinstance(mo_val, dict) else {}
        if isinstance(m_rd, dict):
            oid = str(m_rd.get("map_object_id") or "")
            if oid and oid not in template_by_id:
                template_by_id[oid] = mo

    def _clone_and_rebind(obj_id: str, lx: float, ly: float, lz: float, item_yaw: float) -> Tuple[Optional[Dict[str, Any]], str]:
        new_guid = str(uuid.uuid4())
        tpl = template_by_id.get(obj_id) or fallback_template
        if tpl is None:
            return None, new_guid
        cloned = copy.deepcopy(tpl)
        rx, ry = _rotate_xy_deg(lx, ly, yaw_deg)
        wx = tx + rx + nudge_x
        wy = ty + ry + nudge_y
        wz = tz + lz + nudge_z

        mo_val = cloned.get("value", {}) if isinstance(cloned.get("value"), dict) else cloned
        if isinstance(mo_val, dict):
            if "MapObjectId" in mo_val:
                _set_prop(mo_val, "MapObjectId", "NameProperty", obj_id)
            model = mo_val.get("Model")
            if isinstance(model, dict):
                m_val = model.get("value", {}) if isinstance(model.get("value"), dict) else model
                m_rd = _val(m_val.get("RawData"), {}) if isinstance(m_val, dict) else {}
                if isinstance(m_rd, dict):
                    m_rd["instance_id"] = _to_guid(new_guid)
                    m_rd["map_object_id"] = obj_id
                    m_rd["base_camp_id_belong_to"] = _to_guid(resolved_base_id)
                    m_rd["build_player_uid"] = _to_guid(ZERO_GUID)
                    for tf_key in ("initial_transform_cache", "transform"):
                        tf = m_rd.get(tf_key)
                        if isinstance(tf, dict):
                            tf["translation"] = {"x": wx, "y": wy, "z": wz}
                            tf["rotation"] = _apply_yaw_to_quat(tf.get("rotation") or {}, item_yaw + yaw_deg)
            concrete = mo_val.get("ConcreteModel")
            if isinstance(concrete, dict):
                c_val = concrete.get("value", {}) if isinstance(concrete.get("value"), dict) else concrete
                c_rd = _val(c_val.get("RawData"), {}) if isinstance(c_val, dict) else {}
                if isinstance(c_rd, dict) and "instance_id" in c_rd:
                    c_rd["instance_id"] = _to_guid(str(uuid.uuid4()))
                if isinstance(c_val, dict):
                    for me in _get_array_values(c_val.get("ModuleMap")):
                        if not isinstance(me, dict):
                            continue
                        me_rd = _val((me.get("value") or {}).get("RawData"), {})
                        if isinstance(me_rd, dict) and "target_container_id" in me_rd:
                            me_rd["target_container_id"] = _to_guid(str(uuid.uuid4()))
        return cloned, new_guid

    rebound_guids: List[str] = []
    appended_count = 0
    total_items = 0

    has_palbox = any(
        "palbox" in str(entry.get("structureId") or entry.get("objectType") or "").lower()
        for entry in (blueprint.get("structures") or [])
        if isinstance(entry, dict)
    )
    if new_base_info and not has_palbox:
        palbox_tpl = template_by_id.get("PalBox") or template_by_id.get("ItemBox") or fallback_template
        if palbox_tpl is not None:
            palbox_cloned, palbox_gid = _clone_and_rebind("PalBox", 0.0, 0.0, 0.0, 0.0)
            if palbox_cloned is not None and isinstance(map_objects, list):
                map_objects.append(palbox_cloned)
                appended_count += 1
                rebound_guids.append(palbox_gid)

    for entry in (blueprint.get("structures") or []):
        if not isinstance(entry, dict):
            continue
        total_items += 1
        cloned, gid = _clone_and_rebind(
            str(entry.get("structureId") or entry.get("objectType") or "Structure"),
            float(entry.get("localX", 0.0) or 0.0),
            float(entry.get("localY", 0.0) or 0.0),
            float(entry.get("localZ", 0.0) or 0.0),
            float(entry.get("yawRotation", 0.0) or 0.0),
        )
        rebound_guids.append(gid)
        if cloned is not None and isinstance(map_objects, list):
            map_objects.append(cloned)
            appended_count += 1

    for entry in (blueprint.get("workstations") or []):
        if not isinstance(entry, dict):
            continue
        total_items += 1
        cloned, gid = _clone_and_rebind(
            str(entry.get("workstationId") or "Workstation"),
            float(entry.get("localX", 0.0) or 0.0),
            float(entry.get("localY", 0.0) or 0.0),
            float(entry.get("localZ", 0.0) or 0.0),
            float(entry.get("yawRotation", 0.0) or 0.0),
        )
        rebound_guids.append(gid)
        if cloned is not None and isinstance(map_objects, list):
            map_objects.append(cloned)
            appended_count += 1

    for entry in (blueprint.get("storageGroups") or []):
        if not isinstance(entry, dict):
            continue
        total_items += 1
        cloned, gid = _clone_and_rebind(
            str(entry.get("containerKey") or "Storage"),
            float(entry.get("localX", 0.0) or 0.0),
            float(entry.get("localY", 0.0) or 0.0),
            float(entry.get("localZ", 0.0) or 0.0),
            float(entry.get("yawRotation", 0.0) or 0.0),
        )
        rebound_guids.append(gid)
        if cloned is not None and isinstance(map_objects, list):
            map_objects.append(cloned)
            appended_count += 1

    _set_struct_array_values(map_objects_prop, map_objects)
    _save_gvas(gvas, save_type, os.path.join(out_dir, "Level.sav"))
    return {
        "ok": True,
        "targetBaseId": resolved_base_id,
        "pastedCount": appended_count,
        "requestedCount": total_items,
        "regeneratedGuids": len(rebound_guids),
    }


def _find_local_data_root(gvas: Any) -> Dict[str, Any]:
    props = gvas.properties if isinstance(gvas.properties, dict) else {}
    for key in ("LocalData", "SaveData", "WorldMapData"):
        entry = props.get(key)
        if isinstance(entry, dict) and isinstance(entry.get("value"), dict):
            return entry["value"]
    return props


def _inspect_local_data(file_path: str) -> Dict[str, Any]:
    if not os.path.isfile(file_path):
        raise FileNotFoundError(f"LocalData.sav not found: {file_path}")
    gvas, save_type, meta = _load_gvas_with_meta(file_path)
    root = _find_local_data_root(gvas)

    # Extract fast-travel unlock flags if present
    ft_flags: List[Dict[str, Any]] = []
    for key in ("FastTravelPointUnlockFlag", "Local_FastTravelPointUnlockFlag", "UnlockedFastTravelPoints"):
        node = root.get(key)
        if isinstance(node, dict) and isinstance(node.get("value"), list):
            for entry in node["value"]:
                if isinstance(entry, dict):
                    k = entry.get("key")
                    v = entry.get("value")
                    if k:
                        ft_flags.append({"id": str(k), "unlocked": bool(v)})
        if ft_flags:
            break

    # Extract custom map markers
    markers: List[Dict[str, Any]] = []
    for key in ("Local_CustomMarkerSaveData", "CustomMarkerSaveData"):
        node = root.get(key)
        arr = _get_array_values(node)
        for idx, m in enumerate(arr):
            if isinstance(m, dict):
                markers.append({
                    "index": idx,
                    "iconType": str(_val(m.get("IconType"), "Default")),
                    "location": str(_val(m.get("Location"), "")),
                })

    # Inspect fog-of-war mask bytes
    fog_found = False
    fog_length = 0
    fog_revealed_pct = 0.0
    for k, v in gvas.properties.items():
        if "mask" in str(k).lower() or "fog" in str(k).lower():
            if isinstance(v, dict) and isinstance(v.get("value"), dict):
                vals = v["value"].get("values")
                if isinstance(vals, list) and len(vals) > 0:
                    fog_found = True
                    fog_length = len(vals)
                    non_zero = sum(1 for b in vals if b)
                    fog_revealed_pct = round((non_zero / fog_length) * 100.0, 2)
                    break

    return {
        "ok": True,
        "meta": meta,
        "topLevelKeys": list(gvas.properties.keys()),
        "fastTravelFlags": ft_flags,
        "markers": markers,
        "fog": {
            "found": fog_found,
            "byteLength": fog_length,
            "revealedPercent": fog_revealed_pct,
        },
    }


def _update_local_data(file_path: str, out_path: str, payload: Dict[str, Any]) -> Dict[str, Any]:
    if not os.path.isfile(file_path):
        raise FileNotFoundError(f"LocalData.sav not found: {file_path}")
    gvas, save_type, _ = _load_gvas_with_meta(file_path)
    root = _find_local_data_root(gvas)

    fog_action = str(payload.get("fogAction") or "keep")
    ft_updates = payload.get("fastTravelUpdates") or {}
    updated_ft = 0
    updated_fog_bytes = 0

    if isinstance(ft_updates, dict) and ft_updates:
        for key in ("FastTravelPointUnlockFlag", "Local_FastTravelPointUnlockFlag", "UnlockedFastTravelPoints"):
            node = root.get(key)
            if isinstance(node, dict) and isinstance(node.get("value"), list):
                for entry in node["value"]:
                    if isinstance(entry, dict) and str(entry.get("key") or "") in ft_updates:
                        entry["value"] = bool(ft_updates[str(entry["key"])])
                        updated_ft += 1

    if fog_action in ("reveal_all", "reset_fog"):
        fill_val = 255 if fog_action == "reveal_all" else 0
        for k, v in gvas.properties.items():
            if "mask" in str(k).lower() or "fog" in str(k).lower():
                if isinstance(v, dict) and isinstance(v.get("value"), dict):
                    vals = v["value"].get("values")
                    if isinstance(vals, list) and len(vals) > 0:
                        v["value"]["values"] = [fill_val] * len(vals)
                        updated_fog_bytes = len(vals)
                        break

    _save_gvas(gvas, save_type, out_path)
    return {
        "ok": True,
        "updatedFastTravelCount": updated_ft,
        "updatedFogBytes": updated_fog_bytes,
        "fogAction": fog_action,
    }


def _copy_save_folder(save_dir: str, out_dir: str) -> None:
    import shutil

    os.makedirs(out_dir, exist_ok=True)
    if os.path.abspath(save_dir) == os.path.abspath(out_dir):
        return
    for entry in os.listdir(save_dir):
        src = os.path.join(save_dir, entry)
        dst = os.path.join(out_dir, entry)
        if os.path.isfile(src):
            shutil.copy2(src, dst)
        elif os.path.isdir(src) and entry.lower() == "players":
            os.makedirs(dst, exist_ok=True)
            for pf in os.listdir(src):
                psrc = os.path.join(src, pf)
                if os.path.isfile(psrc):
                    shutil.copy2(psrc, os.path.join(dst, pf))


def _find_player_sav_file(players_dir: str, uid: str) -> Optional[str]:
    norm = _normalize_uid(uid)
    if not norm or not os.path.isdir(players_dir):
        return None
    target_hex = norm.replace("-", "").upper()
    for pf in _list_player_sav_files(players_dir):
        stem = os.path.splitext(os.path.basename(pf))[0].replace("-", "").upper()
        if stem == target_hex:
            return pf
        try:
            pg, _ = _load_gvas(pf)
            psd = pg.properties.get("SaveData", {}).get("value", {})
            p_uid = _normalize_uid(str(_val(psd.get("IndividualId", {}).get("value", {}).get("PlayerUId"), "")))
            if p_uid == norm:
                return pf
        except Exception:
            continue
    return None


def _add_player_to_world(save_dir: str, out_dir: str, payload: Dict[str, Any]) -> Dict[str, Any]:
    """Clone an existing player slot to add a new/custom-UID player cleanly into Level.sav & Players/*.sav."""
    from palworld_save_tools.rawdata import group as group_raw

    _copy_save_folder(save_dir, out_dir)
    level_path = os.path.join(out_dir, "Level.sav")
    if not os.path.isfile(level_path):
        raise FileNotFoundError(f"Level.sav not found inside {save_dir}")
    gvas, save_type = _load_gvas(level_path)
    wsd = _val(gvas.properties.get("worldSaveData"), {})

    raw_new_uid = str(payload.get("newPlayerUid") or "").strip()
    new_uid = _normalize_uid(raw_new_uid) if raw_new_uid else str(uuid.uuid4()).lower()
    if not new_uid or new_uid == ZERO_GUID:
        raise ValueError("Invalid player UID. Provide a 32-hex or UUID string.")

    new_name = str(payload.get("name") or "New Player").strip() or "New Player"
    new_level = max(1, min(80, int(payload.get("level") or 1)))
    template_uid = _normalize_uid(str(payload.get("templatePlayerUid") or ""))
    target_guild_id = _normalize_uid(str(payload.get("guildId") or ""))

    players_out = os.path.join(out_dir, "Players")
    os.makedirs(players_out, exist_ok=True)
    if _find_player_sav_file(players_out, new_uid):
        raise ValueError(f"A player with UID {new_uid} already exists in this save.")

    char_map_prop = wsd.get("CharacterSaveParameterMap")
    char_map = _get_array_values(char_map_prop)
    tmpl_char_entry = None
    for entry in char_map:
        if not isinstance(entry, dict):
            continue
        puid = _normalize_uid(str(_val(entry.get("key", {}).get("PlayerUId"), "")))
        sp = entry.get("value", {}).get("RawData", {}).get("value", {}).get("object", {}).get("SaveParameter", {}).get("value", {})
        if not isinstance(sp, dict) or not _val(sp.get("IsPlayer"), False):
            continue
        if puid == new_uid:
            raise ValueError(f"Player UID {new_uid} already exists in CharacterSaveParameterMap.")
        if tmpl_char_entry is None or (template_uid and puid == template_uid):
            tmpl_char_entry = copy.deepcopy(entry)

    src_psav = _find_player_sav_file(players_out, template_uid) if template_uid else None
    if not src_psav:
        savs = _list_player_sav_files(players_out)
        src_psav = savs[0] if savs else None
    if not src_psav:
        raise SaveFormatError("MISSING_PLAYER_TEMPLATE", "At least one existing Players/*.sav file is required to clone a new player.")

    pgvas, p_save_type = _load_gvas(src_psav)
    pg_copy = copy.deepcopy(pgvas)
    psd = pg_copy.properties.get("SaveData", {}).get("value", {})

    new_inst_id = str(uuid.uuid4()).lower()
    new_char_cids = {
        "party": str(uuid.uuid4()).lower(),
        "palbox": str(uuid.uuid4()).lower(),
        "dimension": str(uuid.uuid4()).lower(),
    }
    new_item_cids = {
        "common": str(uuid.uuid4()).lower(),
        "essential": str(uuid.uuid4()).lower(),
        "weapon": str(uuid.uuid4()).lower(),
        "armor": str(uuid.uuid4()).lower(),
        "food": str(uuid.uuid4()).lower(),
    }

    old_party_cid = _uuid_str(_val(psd.get("OtomoCharacterContainerId", {}).get("value", {}).get("ID")))
    old_palbox_cid = _uuid_str(_val(psd.get("PalStorageContainerId", {}).get("value", {}).get("ID")))
    old_dim_cid = _uuid_str(_val(psd.get("DimensionPalStorageContainerId", {}).get("value", {}).get("ID")))
    old_inv_info = _val(psd.get("InventoryInfo"), {})
    old_item_cids = {
        "common": _uuid_str(_val(old_inv_info.get("CommonContainerId", {}).get("value", {}).get("ID"))) if isinstance(old_inv_info, dict) else "",
        "essential": _uuid_str(_val(old_inv_info.get("EssentialContainerId", {}).get("value", {}).get("ID"))) if isinstance(old_inv_info, dict) else "",
        "weapon": _uuid_str(_val(old_inv_info.get("WeaponLoadOutContainerId", {}).get("value", {}).get("ID"))) if isinstance(old_inv_info, dict) else "",
        "armor": _uuid_str(_val(old_inv_info.get("PlayerEquipArmorContainerId", {}).get("value", {}).get("ID"))) if isinstance(old_inv_info, dict) else "",
        "food": _uuid_str(_val(old_inv_info.get("FoodEquipContainerId", {}).get("value", {}).get("ID"))) if isinstance(old_inv_info, dict) else "",
    }

    # Update IndividualId + container references inside new player .sav
    ind = psd.get("IndividualId", {}).get("value", {})
    if isinstance(ind, dict):
        if isinstance(ind.get("PlayerUId"), dict):
            ind["PlayerUId"]["value"] = _to_guid(new_uid)
        if isinstance(ind.get("InstanceId"), dict):
            ind["InstanceId"]["value"] = _to_guid(new_inst_id)
    for key_name, new_cid in (
        ("OtomoCharacterContainerId", new_char_cids["party"]),
        ("PalStorageContainerId", new_char_cids["palbox"]),
        ("DimensionPalStorageContainerId", new_char_cids["dimension"]),
    ):
        node = psd.get(key_name, {}).get("value", {}) if isinstance(psd.get(key_name), dict) else None
        if isinstance(node, dict) and isinstance(node.get("ID"), dict):
            node["ID"]["value"] = _to_guid(new_cid)
    if isinstance(old_inv_info, dict):
        for field_name, role in (
            ("CommonContainerId", "common"),
            ("EssentialContainerId", "essential"),
            ("WeaponLoadOutContainerId", "weapon"),
            ("PlayerEquipArmorContainerId", "armor"),
            ("FoodEquipContainerId", "food"),
        ):
            fnode = old_inv_info.get(field_name, {}).get("value", {}) if isinstance(old_inv_info.get(field_name), dict) else None
            if isinstance(fnode, dict) and isinstance(fnode.get("ID"), dict):
                fnode["ID"]["value"] = _to_guid(new_item_cids[role])

    _set_array_prop(psd, "UnlockedRecipeTechnologyNames", "NameProperty", [])
    _set_prop(psd, "TechnologyPoint" if "TechnologyPoint" in psd else "technologyPoint", "IntProperty", max(0, new_level * 2))
    _set_prop(psd, "BossTechnologyPoint" if "BossTechnologyPoint" in psd else "bossTechnologyPoint", "IntProperty", 0)
    for qkey in ("CompletedQuestArray_FullRelease", "CompletedQuestArray"):
        if qkey in psd:
            _set_array_prop(psd, qkey, "NameProperty", [])

    # Create fresh empty CharacterContainerSaveData entries
    cc_prop = wsd.get("CharacterContainerSaveData")
    cc_list = _get_array_values(cc_prop)
    cc_by_id = {_uuid_str(e.get("key", {}).get("ID")).lower(): e for e in cc_list if isinstance(e, dict)}
    tmpl_cc_any = next((e for e in cc_list if isinstance(e, dict)), None)
    for role, old_cid, default_slots in (
        ("party", old_party_cid, 5),
        ("palbox", old_palbox_cid, 960),
        ("dimension", old_dim_cid, 960),
    ):
        src_cc = cc_by_id.get(old_cid) or tmpl_cc_any
        if src_cc is None:
            continue
        new_cc = copy.deepcopy(src_cc)
        new_cc["key"]["ID"]["value"] = _to_guid(new_char_cids[role])
        _set_prop(new_cc["value"], "SlotNum", "IntProperty", default_slots)
        _set_struct_array_values(new_cc["value"].get("Slots"), [])
        cc_list.append(new_cc)
    _set_struct_array_values(cc_prop, cc_list)

    # Create fresh empty ItemContainerSaveData entries
    ic_prop = wsd.get("ItemContainerSaveData")
    ic_list = _get_array_values(ic_prop)
    ic_by_id = {_uuid_str(e.get("key", {}).get("ID")).lower(): e for e in ic_list if isinstance(e, dict)}
    tmpl_ic_any = next((e for e in ic_list if isinstance(e, dict)), None)
    for role, default_slots in (("common", 42), ("essential", 250), ("weapon", 6), ("armor", 9), ("food", 5)):
        src_ic = ic_by_id.get(old_item_cids.get(role, "")) or tmpl_ic_any
        if src_ic is None:
            continue
        new_ic = copy.deepcopy(src_ic)
        new_ic["key"]["ID"]["value"] = _to_guid(new_item_cids[role])
        if role == "common":
            _set_prop(new_ic["value"], "SlotNum", "IntProperty", max(default_slots, int(_val(new_ic["value"].get("SlotNum"), default_slots) or default_slots)))
        else:
            _set_prop(new_ic["value"], "SlotNum", "IntProperty", default_slots)
        _set_struct_array_values(new_ic["value"].get("Slots"), [])
        ic_list.append(new_ic)
    _set_struct_array_values(ic_prop, ic_list)

    # Add player to target guild in GroupSaveDataMap
    chosen_gid = target_guild_id
    group_reader = _make_dummy_reader()
    for g_entry in _get_array_values(wsd.get("GroupSaveDataMap")):
        if not isinstance(g_entry, dict):
            continue
        gid = _uuid_str(g_entry.get("key")).lower()
        g_val = g_entry.get("value", {})
        g_type = str(_val(g_val.get("GroupType"), ""))
        if g_type != "EPalGroupType::Guild":
            continue
        if chosen_gid and gid != chosen_gid:
            continue
        chosen_gid = gid
        rd_wrap = g_val.get("RawData") if isinstance(g_val, dict) else None
        rd_val = rd_wrap.get("value") if isinstance(rd_wrap, dict) else None
        is_raw_bytes = isinstance(rd_val, dict) and "values" in rd_val
        dec = group_raw.decode_bytes(group_reader, rd_val["values"], g_type) if is_raw_bytes else (rd_val if isinstance(rd_val, dict) else None)
        if isinstance(dec, dict) and isinstance(dec.get("players"), list):
            dec["players"].append({
                "player_uid": _to_guid(new_uid),
                "player_info": {"last_online_real_time": 0, "player_name": new_name},
            })
            if is_raw_bytes:
                rd_val["values"] = [b for b in group_raw.encode_bytes(dec)]
        break

    # Add player CharacterSaveParameterMap entry
    if tmpl_char_entry is not None:
        key = tmpl_char_entry.get("key", {})
        if isinstance(key.get("PlayerUId"), dict):
            key["PlayerUId"]["value"] = _to_guid(new_uid)
        if isinstance(key.get("InstanceId"), dict):
            key["InstanceId"]["value"] = _to_guid(new_inst_id)
        raw_val = tmpl_char_entry.get("value", {}).get("RawData", {}).get("value", {})
        if isinstance(raw_val, dict):
            if chosen_gid:
                raw_val["group_id"] = _to_guid(chosen_gid)
            sp = raw_val.get("object", {}).get("SaveParameter", {}).get("value", {})
            if isinstance(sp, dict):
                _set_prop(sp, "NickName", "StrProperty", new_name)
                _set_prop(sp, "Level", "IntProperty", new_level)
                _set_prop(sp, "Exp", "IntProperty", 0)
        char_map.append(tmpl_char_entry)
        _set_struct_array_values(char_map_prop, char_map)

    new_hex = new_uid.replace("-", "").upper()
    _save_gvas(pg_copy, p_save_type, os.path.join(players_out, f"{new_hex}.sav"))
    _save_gvas(gvas, save_type, level_path)
    return {"playerUid": new_uid, "name": new_name, "guildId": chosen_gid or None}


def _delete_player_from_world(save_dir: str, out_dir: str, payload: Dict[str, Any]) -> Dict[str, Any]:
    """Delete a player from Level.sav & Players/*.sav with transfer-or-delete option for owned Pals."""
    from palworld_save_tools.rawdata import group as group_raw

    _copy_save_folder(save_dir, out_dir)
    level_path = os.path.join(out_dir, "Level.sav")
    if not os.path.isfile(level_path):
        raise FileNotFoundError(f"Level.sav not found inside {save_dir}")

    del_uid = _normalize_uid(str(payload.get("playerUid") or ""))
    pal_action = str(payload.get("palAction") or "delete")  # 'delete' | 'transfer'
    transfer_uid = _normalize_uid(str(payload.get("transferToUid") or ""))
    if not del_uid:
        raise ValueError("Target player UID is required.")
    if pal_action == "transfer" and (not transfer_uid or transfer_uid == del_uid):
        raise ValueError("Select a different destination player to transfer Pals to.")

    players_out = os.path.join(out_dir, "Players")
    savs = _list_player_sav_files(players_out)
    if len(savs) <= 1:
        raise ValueError("Cannot delete the only remaining player in the world save.")

    gvas, save_type = _load_gvas(level_path)
    wsd = _val(gvas.properties.get("worldSaveData"), {})

    del_psav = _find_player_sav_file(players_out, del_uid)
    del_cids: set[str] = set()
    if del_psav and os.path.isfile(del_psav):
        try:
            dpg, _ = _load_gvas(del_psav)
            dpsd = dpg.properties.get("SaveData", {}).get("value", {})
            for kn in ("OtomoCharacterContainerId", "PalStorageContainerId", "DimensionPalStorageContainerId"):
                cid = _uuid_str(_val(dpsd.get(kn, {}).get("value", {}).get("ID")))
                if cid:
                    del_cids.add(cid.lower())
            inv_info = _val(dpsd.get("InventoryInfo"), {})
            if isinstance(inv_info, dict):
                for fn in ("CommonContainerId", "EssentialContainerId", "WeaponLoadOutContainerId", "PlayerEquipArmorContainerId", "FoodEquipContainerId"):
                    cid = _uuid_str(_val(inv_info.get(fn, {}).get("value", {}).get("ID")))
                    if cid:
                        del_cids.add(cid.lower())
        except Exception:
            pass
        os.remove(del_psav)
    del_dps = os.path.join(players_out, f"{del_uid.replace('-', '').upper()}_dps.sav")
    if os.path.isfile(del_dps):
        os.remove(del_dps)

    tgt_palbox_cid = ""
    if pal_action == "transfer" and transfer_uid:
        tgt_psav = _find_player_sav_file(players_out, transfer_uid)
        if tgt_psav:
            tpg, _ = _load_gvas(tgt_psav)
            tpsd = tpg.properties.get("SaveData", {}).get("value", {})
            tgt_palbox_cid = _uuid_str(_val(tpsd.get("PalStorageContainerId", {}).get("value", {}).get("ID"))).lower()

    char_map_prop = wsd.get("CharacterSaveParameterMap")
    char_map = _get_array_values(char_map_prop)
    kept_chars: List[Dict[str, Any]] = []
    removed_inst_ids: set[str] = set()
    transferred_pals: List[str] = []
    next_slot_idx = 0
    cc_prop = wsd.get("CharacterContainerSaveData")
    cc_list = _get_array_values(cc_prop)
    tgt_palbox_entry = next((c for c in cc_list if isinstance(c, dict) and _uuid_str(c.get("key", {}).get("ID")).lower() == tgt_palbox_cid), None)
    if tgt_palbox_entry is not None:
        used_slots = {
            int(_val(s.get("SlotIndex"), i))
            for i, s in enumerate(_get_array_values(tgt_palbox_entry.get("value", {}).get("Slots")))
            if isinstance(s, dict) and _uuid_str(_val(s.get("RawData"), {}).get("instance_id") if isinstance(_val(s.get("RawData"), {}), dict) else None) not in ("", ZERO_GUID)
        }
    else:
        used_slots = set()

    for entry in char_map:
        if not isinstance(entry, dict):
            kept_chars.append(entry)
            continue
        puid = _normalize_uid(str(_val(entry.get("key", {}).get("PlayerUId"), "")))
        inst_id = _uuid_str(entry.get("key", {}).get("InstanceId")).lower()
        sp = entry.get("value", {}).get("RawData", {}).get("value", {}).get("object", {}).get("SaveParameter", {}).get("value", {})
        is_player = isinstance(sp, dict) and _val(sp.get("IsPlayer"), False)
        owner_u = _normalize_uid(str(_val(sp.get("OwnerPlayerUId"), ""))) if isinstance(sp, dict) else ""

        if is_player and puid == del_uid:
            if inst_id:
                removed_inst_ids.add(inst_id)
            continue
        if not is_player and owner_u == del_uid:
            if pal_action == "transfer" and transfer_uid and tgt_palbox_cid:
                while next_slot_idx in used_slots:
                    next_slot_idx += 1
                used_slots.add(next_slot_idx)
                _update_pal_slot_id(sp, tgt_palbox_cid, next_slot_idx, transfer_uid)
                if inst_id:
                    transferred_pals.append(inst_id)
                kept_chars.append(entry)
            else:
                if inst_id:
                    removed_inst_ids.add(inst_id)
            continue
        kept_chars.append(entry)

    _set_struct_array_values(char_map_prop, kept_chars)

    if del_cids:
        _set_struct_array_values(
            cc_prop,
            [c for c in cc_list if not (isinstance(c, dict) and _uuid_str(c.get("key", {}).get("ID")).lower() in del_cids)],
        )
        ic_prop = wsd.get("ItemContainerSaveData")
        ic_list = _get_array_values(ic_prop)
        _set_struct_array_values(
            ic_prop,
            [c for c in ic_list if not (isinstance(c, dict) and _uuid_str(c.get("key", {}).get("ID")).lower() in del_cids)],
        )

    if transferred_pals and tgt_palbox_entry is not None:
        pb_val = tgt_palbox_entry.get("value", {})
        slots_prop = pb_val.get("Slots")
        cur_slots = _get_array_values(slots_prop)
        slot_tmpl = next((copy.deepcopy(s) for s in cur_slots if isinstance(s, dict)), None) or _build_default_char_slot_template()
        for inst_id in transferred_pals:
            free_si = 0
            taken = {
                int(_val(s.get("SlotIndex"), i))
                for i, s in enumerate(cur_slots)
                if isinstance(s, dict) and _uuid_str(_val(s.get("RawData"), {}).get("instance_id") if isinstance(_val(s.get("RawData"), {}), dict) else None) not in ("", ZERO_GUID)
            }
            while free_si in taken:
                free_si += 1
            ns = copy.deepcopy(slot_tmpl)
            _set_prop(ns, "SlotIndex", "IntProperty", free_si)
            rd = ns.get("RawData", {}).get("value")
            if isinstance(rd, dict):
                rd["player_uid"] = _to_guid(transfer_uid)
                rd["instance_id"] = _to_guid(inst_id)
            cur_slots.append(ns)
        _set_struct_array_values(slots_prop, cur_slots)

    # Remove player & deleted pals from GroupSaveDataMap (auto-promote new admin if needed)
    group_reader = _make_dummy_reader()
    for g_entry in _get_array_values(wsd.get("GroupSaveDataMap")):
        if not isinstance(g_entry, dict):
            continue
        g_val = g_entry.get("value", {})
        g_type = str(_val(g_val.get("GroupType"), ""))
        rd_wrap = g_val.get("RawData") if isinstance(g_val, dict) else None
        rd_val = rd_wrap.get("value") if isinstance(rd_wrap, dict) else None
        is_raw_bytes = isinstance(rd_val, dict) and "values" in rd_val
        dec = group_raw.decode_bytes(group_reader, rd_val["values"], g_type) if is_raw_bytes else (rd_val if isinstance(rd_val, dict) else None)
        if not isinstance(dec, dict):
            continue
        if isinstance(dec.get("individual_character_handle_ids"), list) and removed_inst_ids:
            dec["individual_character_handle_ids"] = [
                h for h in dec["individual_character_handle_ids"]
                if not (isinstance(h, dict) and _uuid_str(h.get("instance_id")).lower() in removed_inst_ids)
            ]
        if g_type == "EPalGroupType::Guild" and isinstance(dec.get("players"), list):
            dec["players"] = [
                p for p in dec["players"]
                if not (isinstance(p, dict) and _uuid_str(p.get("player_uid")).lower() == del_uid)
            ]
            if _uuid_str(dec.get("admin_player_uid")).lower() == del_uid and dec["players"]:
                dec["admin_player_uid"] = dec["players"][0]["player_uid"]
        if is_raw_bytes:
            rd_val["values"] = [b for b in group_raw.encode_bytes(dec)]

    _save_gvas(gvas, save_type, level_path)
    return {"deletedUid": del_uid, "transferredPals": len(transferred_pals)}


def _merge_players_in_world(save_dir: str, out_dir: str, payload: Dict[str, Any]) -> Dict[str, Any]:
    """Merge source player's pals, tech, missions, exploration, inventory, and leadership into target player."""
    from palworld_save_tools.rawdata import group as group_raw

    _copy_save_folder(save_dir, out_dir)
    src_uid = _normalize_uid(str(payload.get("sourceUid") or ""))
    tgt_uid = _normalize_uid(str(payload.get("targetUid") or ""))
    if not src_uid or not tgt_uid or src_uid == tgt_uid:
        raise ValueError("Two distinct player UIDs are required to merge.")

    do_pals = bool(payload.get("mergePals", True))
    do_tech = bool(payload.get("mergeTech", True))
    do_missions = bool(payload.get("mergeMissions", True))
    do_explore = bool(payload.get("mergeExploration", True))
    do_inv = bool(payload.get("mergeInventory", False))
    do_leader = bool(payload.get("transferGuildLeadership", True))
    delete_after = bool(payload.get("deleteSourceAfter", False))

    level_path = os.path.join(out_dir, "Level.sav")
    gvas, save_type = _load_gvas(level_path)
    wsd = _val(gvas.properties.get("worldSaveData"), {})
    players_out = os.path.join(out_dir, "Players")
    src_psav = _find_player_sav_file(players_out, src_uid)
    tgt_psav = _find_player_sav_file(players_out, tgt_uid)

    summary = {"palsMoved": 0, "techsAdded": 0, "missionsAdded": 0, "itemsMoved": 0}

    tgt_palbox_cid = ""
    src_common_cid, tgt_common_cid = "", ""
    if src_psav and tgt_psav:
        spg, _ = _load_gvas(src_psav)
        tpg, t_type = _load_gvas(tgt_psav)
        spsd = spg.properties.get("SaveData", {}).get("value", {})
        tpsd = tpg.properties.get("SaveData", {}).get("value", {})
        tgt_palbox_cid = _uuid_str(_val(tpsd.get("PalStorageContainerId", {}).get("value", {}).get("ID"))).lower()
        sinv = _val(spsd.get("InventoryInfo"), {})
        tinv = _val(tpsd.get("InventoryInfo"), {})
        if isinstance(sinv, dict) and isinstance(tinv, dict):
            src_common_cid = _uuid_str(_val(sinv.get("CommonContainerId", {}).get("value", {}).get("ID"))).lower()
            tgt_common_cid = _uuid_str(_val(tinv.get("CommonContainerId", {}).get("value", {}).get("ID"))).lower()

        if do_tech:
            s_tech = [str(_val(x, "")).strip() for x in _get_array_values(spsd.get("UnlockedRecipeTechnologyNames")) if str(_val(x, "")).strip()]
            t_tech = [str(_val(x, "")).strip() for x in _get_array_values(tpsd.get("UnlockedRecipeTechnologyNames")) if str(_val(x, "")).strip()]
            t_set = set(t_tech)
            added = [x for x in s_tech if x not in t_set]
            _set_array_prop(tpsd, "UnlockedRecipeTechnologyNames", "NameProperty", t_tech + added)
            summary["techsAdded"] = len(added)
            for ptk in ("TechnologyPoint", "technologyPoint", "BossTechnologyPoint", "bossTechnologyPoint"):
                if ptk in spsd and ptk in tpsd:
                    _set_prop(tpsd, ptk, "IntProperty", max(int(_val(tpsd.get(ptk), 0) or 0), int(_val(spsd.get(ptk), 0) or 0)))

        if do_missions:
            for qk in ("CompletedQuestArray_FullRelease", "CompletedQuestArray"):
                if qk in spsd or qk in tpsd:
                    s_m = [str(x).strip() for x in _get_array_values(spsd.get(qk)) if str(x).strip()]
                    t_m = [str(x).strip() for x in _get_array_values(tpsd.get(qk)) if str(x).strip()]
                    t_set = set(t_m)
                    add_m = [x for x in s_m if x not in t_set]
                    _set_array_prop(tpsd, qk, "NameProperty", t_m + add_m)
                    summary["missionsAdded"] += len(add_m)
                    break

        if do_explore:
            s_rec = (spsd.get("RecordData") or {}).get("value", {})
            if isinstance(s_rec, dict) and isinstance(s_rec.get("Struct"), dict):
                s_rec = s_rec["Struct"]
            t_rec = (tpsd.get("RecordData") or {}).get("value", {})
            if isinstance(t_rec, dict) and isinstance(t_rec.get("Struct"), dict):
                t_rec = t_rec["Struct"]
            if isinstance(s_rec, dict) and isinstance(t_rec, dict):
                for map_k in ("FastTravelPointUnlockFlag", "TowerBossDefeatFlag", "NormalBossDefeatFlag", "RelicObtainForInstanceFlag"):
                    sm = s_rec.get(map_k, {}).get("value", []) if isinstance(s_rec.get(map_k), dict) else []
                    tm_prop = t_rec.get(map_k)
                    if isinstance(sm, list) and isinstance(tm_prop, dict) and isinstance(tm_prop.get("value"), list):
                        t_entries = {str(_val(e.get("key"), "")): e for e in tm_prop["value"] if isinstance(e, dict)}
                        for se in sm:
                            if not isinstance(se, dict) or not bool(_val(se.get("value"), False)):
                                continue
                            k = str(_val(se.get("key"), ""))
                            if k in t_entries:
                                if isinstance(t_entries[k].get("value"), dict):
                                    t_entries[k]["value"]["value"] = True
                                else:
                                    t_entries[k]["value"] = True
                            else:
                                tm_prop["value"].append(copy.deepcopy(se))

        _save_gvas(tpg, t_type, tgt_psav)

    if do_inv and src_common_cid and tgt_common_cid:
        ic_list = _get_array_values(wsd.get("ItemContainerSaveData"))
        ic_map = {_uuid_str(c.get("key", {}).get("ID")).lower(): c for c in ic_list if isinstance(c, dict)}
        s_items = _read_item_container(ic_map, src_common_cid)
        t_items = _read_item_container(ic_map, tgt_common_cid)
        used_idx = {int(it["slotIndex"]) for it in t_items}
        slot_cap = int(_val((ic_map.get(tgt_common_cid) or {}).get("value", {}).get("SlotNum"), 42) or 42)
        free_idx = 0
        for sit in s_items:
            while free_idx in used_idx:
                free_idx += 1
            if free_idx >= slot_cap:
                break
            t_items.append({"slotIndex": free_idx, "itemId": sit["itemId"], "quantity": sit["quantity"]})
            used_idx.add(free_idx)
            summary["itemsMoved"] += 1
        _write_item_container(ic_map, tgt_common_cid, t_items)

    if do_pals and tgt_palbox_cid:
        cc_list = _get_array_values(wsd.get("CharacterContainerSaveData"))
        tgt_pb = next((c for c in cc_list if isinstance(c, dict) and _uuid_str(c.get("key", {}).get("ID")).lower() == tgt_palbox_cid), None)
        tgt_slots = _get_array_values(tgt_pb.get("value", {}).get("Slots")) if tgt_pb else []
        taken_slots = {
            int(_val(s.get("SlotIndex"), i))
            for i, s in enumerate(tgt_slots)
            if isinstance(s, dict) and _uuid_str(_val(s.get("RawData"), {}).get("instance_id") if isinstance(_val(s.get("RawData"), {}), dict) else None) not in ("", ZERO_GUID)
        }
        slot_tmpl = next((copy.deepcopy(s) for s in tgt_slots if isinstance(s, dict)), None) or _build_default_char_slot_template()
        next_si = 0
        moved_insts: List[str] = []
        for entry in _get_array_values(wsd.get("CharacterSaveParameterMap")):
            if not isinstance(entry, dict):
                continue
            sp = entry.get("value", {}).get("RawData", {}).get("value", {}).get("object", {}).get("SaveParameter", {}).get("value", {})
            if not isinstance(sp, dict) or _val(sp.get("IsPlayer"), False):
                continue
            owner_u = _normalize_uid(str(_val(sp.get("OwnerPlayerUId"), "")))
            if owner_u != src_uid:
                continue
            while next_si in taken_slots:
                next_si += 1
            taken_slots.add(next_si)
            _update_pal_slot_id(sp, tgt_palbox_cid, next_si, tgt_uid)
            inst_id = _uuid_str(entry.get("key", {}).get("InstanceId")).lower()
            if inst_id:
                moved_insts.append(inst_id)
                if tgt_pb is not None:
                    ns = copy.deepcopy(slot_tmpl)
                    _set_prop(ns, "SlotIndex", "IntProperty", next_si)
                    rd = ns.get("RawData", {}).get("value")
                    if isinstance(rd, dict):
                        rd["player_uid"] = _to_guid(tgt_uid)
                        rd["instance_id"] = _to_guid(inst_id)
                    tgt_slots.append(ns)
            summary["palsMoved"] += 1
        if tgt_pb is not None:
            _set_struct_array_values(tgt_pb.get("value", {}).get("Slots"), tgt_slots)

    if do_leader:
        group_reader = _make_dummy_reader()
        for g_entry in _get_array_values(wsd.get("GroupSaveDataMap")):
            if not isinstance(g_entry, dict):
                continue
            g_val = g_entry.get("value", {})
            g_type = str(_val(g_val.get("GroupType"), ""))
            if g_type != "EPalGroupType::Guild":
                continue
            rd_wrap = g_val.get("RawData") if isinstance(g_val, dict) else None
            rd_val = rd_wrap.get("value") if isinstance(rd_wrap, dict) else None
            is_raw_bytes = isinstance(rd_val, dict) and "values" in rd_val
            dec = group_raw.decode_bytes(group_reader, rd_val["values"], g_type) if is_raw_bytes else (rd_val if isinstance(rd_val, dict) else None)
            if isinstance(dec, dict) and _uuid_str(dec.get("admin_player_uid")).lower() == src_uid:
                dec["admin_player_uid"] = _to_guid(tgt_uid)
                if isinstance(dec.get("players"), list) and not any(_uuid_str(p.get("player_uid")).lower() == tgt_uid for p in dec["players"] if isinstance(p, dict)):
                    dec["players"].append({"player_uid": _to_guid(tgt_uid), "player_info": {"last_online_real_time": 0, "player_name": "Merged Leader"}})
                if is_raw_bytes:
                    rd_val["values"] = [b for b in group_raw.encode_bytes(dec)]

    _save_gvas(gvas, save_type, level_path)
    if delete_after:
        _delete_player_from_world(out_dir, out_dir, {"playerUid": src_uid, "palAction": "delete"})
    return summary


def _change_player_uid_in_world(save_dir: str, out_dir: str, payload: Dict[str, Any]) -> Dict[str, Any]:
    old_uid = _normalize_uid(str(payload.get("oldUid") or ""))
    new_uid = _normalize_uid(str(payload.get("newUid") or ""))
    if not old_uid or not new_uid or old_uid == new_uid:
        raise ValueError("Provide a valid new UID different from the existing player UID.")
    players_dir = os.path.join(save_dir, "Players")
    if _find_player_sav_file(players_dir, new_uid):
        raise ValueError(f"UID {new_uid} is already assigned to another player. Use Swap UIDs instead.")
    counts = _swap_player_uids(save_dir, out_dir, old_uid, new_uid)
    return {"oldUid": old_uid, "newUid": new_uid, "swappedCounts": counts}


def main():
    parser = argparse.ArgumentParser()
    sub = parser.add_subparsers(dest="cmd", required=True)

    sub.add_parser("check")

    p_load = sub.add_parser("load")
    p_load.add_argument("--dir", required=True)
    p_load.add_argument("--platform", default="steam")
    p_load.add_argument("--gps", default=None)

    p_save = sub.add_parser("save")
    p_save.add_argument("--dir", required=True)
    p_save.add_argument("--out", required=True)
    p_save.add_argument("--payload", required=True)

    p_scan = sub.add_parser("scan-integrity")
    p_scan.add_argument("--dir", required=True)

    p_fix = sub.add_parser("fix-integrity")
    p_fix.add_argument("--dir", required=True)
    p_fix.add_argument("--out", required=True)
    p_fix.add_argument("--payload", required=True)

    p_bp_exp = sub.add_parser("export-blueprint")
    p_bp_exp.add_argument("--dir", required=True)
    p_bp_exp.add_argument("--base-id", required=True)
    p_bp_exp.add_argument("--name", default="")
    p_bp_exp.add_argument("--author", default="PalForge")
    p_bp_exp.add_argument("--options", default="")

    p_bp_paste = sub.add_parser("paste-blueprint")
    p_bp_paste.add_argument("--dir", required=True)
    p_bp_paste.add_argument("--out", required=True)
    p_bp_paste.add_argument("--payload", required=True)

    p_ld_in = sub.add_parser("inspect-localdata")
    p_ld_in.add_argument("--file", required=True)

    p_ld_out = sub.add_parser("update-localdata")
    p_ld_out.add_argument("--file", required=True)
    p_ld_out.add_argument("--out", required=True)
    p_ld_out.add_argument("--payload", required=True)

    p_gps_in = sub.add_parser("load-gps")
    p_gps_in.add_argument("--file", required=True)

    p_gps_out = sub.add_parser("save-gps")
    p_gps_out.add_argument("--file", required=True)
    p_gps_out.add_argument("--out", required=True)
    p_gps_out.add_argument("--payload", required=True)

    p_swap = sub.add_parser("swap-uid")
    p_swap.add_argument("--dir", required=True)
    p_swap.add_argument("--out", required=True)
    p_swap.add_argument("--uid-a", required=True)
    p_swap.add_argument("--uid-b", required=True)

    p_add_pl = sub.add_parser("add-player")
    p_add_pl.add_argument("--dir", required=True)
    p_add_pl.add_argument("--out", required=True)
    p_add_pl.add_argument("--payload", required=True)

    p_del_pl = sub.add_parser("delete-player")
    p_del_pl.add_argument("--dir", required=True)
    p_del_pl.add_argument("--out", required=True)
    p_del_pl.add_argument("--payload", required=True)

    p_merge_pl = sub.add_parser("merge-player")
    p_merge_pl.add_argument("--dir", required=True)
    p_merge_pl.add_argument("--out", required=True)
    p_merge_pl.add_argument("--payload", required=True)

    p_chg_uid = sub.add_parser("change-player-uid")
    p_chg_uid.add_argument("--dir", required=True)
    p_chg_uid.add_argument("--out", required=True)
    p_chg_uid.add_argument("--payload", required=True)

    p_transfer = sub.add_parser("transfer-player")
    p_transfer.add_argument("--source", required=True)
    p_transfer.add_argument("--target", required=True)
    p_transfer.add_argument("--out", required=True)
    p_transfer.add_argument("--payload", required=True)

    p_convert = sub.add_parser("convert-save")
    p_convert.add_argument("--dir", required=True)
    p_convert.add_argument("--out", required=True)
    p_convert.add_argument("--target-format", required=True, choices=["steam", "gamepass"])

    args = parser.parse_args()

    real_stdout = sys.stdout

    def _emit(payload: Dict[str, Any], exit_code: int = 0) -> None:
        real_stdout.write(json.dumps(payload) + "\n")
        real_stdout.flush()
        if exit_code:
            sys.exit(exit_code)

    try:
        with contextlib.redirect_stdout(sys.stderr):
            if args.cmd == "check":
                res = check_dependencies()
            elif args.cmd == "load":
                world = _parse_world_folder(args.dir, args.platform, args.gps)
                res = {"ok": True, "world": world, "diagnostics": world.get("diagnostics")}
            elif args.cmd == "scan-integrity":
                res = _scan_world_integrity(args.dir)
            elif args.cmd == "fix-integrity":
                with open(args.payload, "r", encoding="utf-8") as f:
                    payload = json.load(f)
                res = _fix_world_integrity(args.dir, args.out, payload)
            elif args.cmd == "export-blueprint":
                bp_opts = json.loads(args.options) if getattr(args, "options", "") else None
                res = _export_base_blueprint(args.dir, args.base_id, args.name, args.author, bp_opts)
            elif args.cmd == "paste-blueprint":
                with open(args.payload, "r", encoding="utf-8") as f:
                    payload = json.load(f)
                res = _paste_base_blueprint(args.dir, args.out, payload)
            elif args.cmd == "inspect-localdata":
                res = _inspect_local_data(args.file)
            elif args.cmd == "update-localdata":
                with open(args.payload, "r", encoding="utf-8") as f:
                    payload = json.load(f)
                res = _update_local_data(args.file, args.out, payload)
            elif args.cmd == "save":
                with open(args.payload, "r", encoding="utf-8") as f:
                    payload = json.load(f)
                _save_world_folder(args.dir, args.out, payload)
                res = {"ok": True}
            elif args.cmd == "swap-uid":
                counts = _swap_player_uids(args.dir, args.out, args.uid_a, args.uid_b)
                res = {"ok": True, "swappedCounts": counts}
            elif args.cmd == "add-player":
                with open(args.payload, "r", encoding="utf-8") as f:
                    payload = json.load(f)
                res = {"ok": True, **_add_player_to_world(args.dir, args.out, payload)}
            elif args.cmd == "delete-player":
                with open(args.payload, "r", encoding="utf-8") as f:
                    payload = json.load(f)
                res = {"ok": True, **_delete_player_from_world(args.dir, args.out, payload)}
            elif args.cmd == "merge-player":
                with open(args.payload, "r", encoding="utf-8") as f:
                    payload = json.load(f)
                res = {"ok": True, **_merge_players_in_world(args.dir, args.out, payload)}
            elif args.cmd == "change-player-uid":
                with open(args.payload, "r", encoding="utf-8") as f:
                    payload = json.load(f)
                res = {"ok": True, **_change_player_uid_in_world(args.dir, args.out, payload)}
            elif args.cmd == "transfer-player":
                with open(args.payload, "r", encoding="utf-8") as f:
                    payload = json.load(f)
                summary = _transfer_player(args.source, args.target, args.out, payload)
                res = {"ok": True, **summary}
            elif args.cmd == "convert-save":
                summary = _convert_save_format(args.dir, args.out, args.target_format)
                res = {"ok": True, **summary}
            elif args.cmd == "load-gps":
                gps_pals, gps_meta, gps_warnings = _load_gps_file_with_meta(args.file)
                gps_meta["relativePath"] = os.path.basename(args.file)
                gps_diag = {
                    "files": [gps_meta],
                    "counts": {
                        "playersFromSav": 0,
                        "playersFromLevel": 0,
                        "itemContainersTotal": 0,
                        "nonEmptyItemContainers": 0,
                        "matchedInventoryContainers": 0,
                        "characterSaveParameterMap": 0,
                        "palboxPals": 0,
                        "partyPals": 0,
                        "basePals": 0,
                        "dimensionPals": 0,
                        "globalPals": len(gps_pals),
                        "baseCamps": 0,
                        "groups": 0,
                        "rawFallbacks": 0,
                    },
                    "containerBindings": [],
                    "warnings": gps_warnings,
                    "rawFallbacks": [],
                }
                res = {"ok": True, "pals": gps_pals, "diagnostics": gps_diag}
            elif args.cmd == "save-gps":
                with open(args.payload, "r", encoding="utf-8") as f:
                    payload = json.load(f)
                pals_list = payload if isinstance(payload, list) else list(payload.get("pals", []))
                exp_flag = False if isinstance(payload, list) else bool(payload.get("experimentalMode", False))
                _save_gps_file(args.file, args.out, pals_list, experimental=exp_flag)
                res = {"ok": True}
            else:
                res = {"ok": False, "code": "UNKNOWN_CMD", "error": f"Unknown command: {args.cmd}"}
        _emit(res, 0 if res.get("ok") else 1)
    except SaveFormatError as exc:
        _emit({"ok": False, "code": exc.code, "error": str(exc), "details": exc.details}, 1)
    except FileNotFoundError as exc:
        _emit({"ok": False, "code": "MISSING_LEVEL_SAV", "error": str(exc)}, 1)
    except Exception as exc:
        tb = traceback.extract_tb(exc.__traceback__)
        loc = f"{os.path.basename(tb[-1].filename)}:{tb[-1].lineno} ({tb[-1].name})" if tb else "unknown"
        _emit({"ok": False, "code": "PARSE_ERROR", "error": f"{type(exc).__name__}: {exc} (at {loc})", "details": {"trace": loc}}, 1)


if __name__ == "__main__":
    main()
