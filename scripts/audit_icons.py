#!/usr/bin/env python3
"""
Deterministic Icon Audit & Manifest Sync for PalForge.

Verifies every entity in src/data/generatedCatalog.json against real local
assets on disk (public/assets/{pals,npcs,items}) derived from OP.GG / Palworld
canonical IDs — with ZERO guessed IDs, ZERO index offsets, ZERO broad substring
keyword remaps, and ZERO bossdefeatreward medallion substitutions.

Resolution tiers (strictly mirrored in src/utils/assetResolver.ts):
  Tier 1 (exact):         Canonical ID + variant asset exists on disk.
  Tier 2 (base_fallback): Only strips encounter/wrapper prefixes & suffixes
                          (never strips elemental/form suffixes like _Ice,
                          _Fire, _Dark, _Ground, _Gold, _Flower, etc.).
  Tier 3 (fallback):      Clean category fallback:
                            - pal: /assets/items/t_unknown_icon_normal.webp
                            - npc/merchant: /assets/npcs/t_commonhuman_icon_normal.webp

Usage:
  python3 scripts/audit_icons.py            # audit + write report (dry run)
  python3 scripts/audit_icons.py --write    # audit + update catalog & manifest
  python3 scripts/audit_icons.py --compare /tmp/before_audit/generatedCatalog.json --write
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import sys
from collections import defaultdict
from pathlib import Path
from typing import Dict, List, Optional, Tuple

ROOT = Path(__file__).resolve().parent.parent
CATALOG_PATH = ROOT / "src/data/generatedCatalog.json"
MANIFEST_PATH = ROOT / "src/data/manifests/pals.manifest.json"
PUBLIC_DIR = ROOT / "public"
ASSETS_PALS = PUBLIC_DIR / "assets/pals"
ASSETS_NPCS = PUBLIC_DIR / "assets/npcs"
ASSETS_ITEMS = PUBLIC_DIR / "assets/items"

PAL_FALLBACK = "/assets/items/t_unknown_icon_normal.webp"
NPC_FALLBACK = "/assets/npcs/t_commonhuman_icon_normal.webp"

# Encounter/wrapper patterns ONLY — elemental & form variants are NEVER stripped!
WRAPPER_PREFIX_RE = re.compile(
    r"^(?:BOSS|PREDATOR|SUMMON|RAID|Arena|Quest_[^_]+)_", re.IGNORECASE
)
WRAPPER_SUFFIX_RE = re.compile(
    r"(?:"
    r"_Quest_.*$"
    r"|_Quest$"
    r"|_Oilrig$"
    r"|_LargeOilrig$"
    r"|_MiniOilrig$"
    r"|_MiiniOilrig$"
    r"|_Otomo$"
    r"|_MAX$"
    r"|_Tower$"
    r"|_Small$"
    r"|_Invader$"
    r"|_EnemyGroup$"
    r"|_Seabase$"
    r"|_Field$"
    r"|_Camp\d+$"
    r"|_Relax$"
    r"|_Prisoner$"
    r"|_[23]$"
    r"|_v\d+$"
    r")",
    re.IGNORECASE,
)

# Elemental / form suffixes that MUST NEVER be silently collapsed to a base Pal icon.
ELEMENT_VARIANT_RE = re.compile(
    r"_(?:Ice|Fire|Dark|Electric|Thunder|Ground|Water|Grass|Gold|Neutral|Flower|Black|Green|Blue|Pink|Purple|Rainbow|Red)$",
    re.IGNORECASE,
)

# Explicitly verified Arena_* -> canonical NPC archetype overrides where the
# catalog ID adds/renames a weapon or role wrapper around a real NPC icon.
EXACT_WRAPPER_ALIASES: Dict[str, str] = {
    "Arena_DarkTrader": "Male_DarkTrader01",
    "Arena_Female_Presenter": "Female_Presenter01",
    "Arena_Female_Soldier02": "Female_Soldier02",
    "Arena_Female_Soldier03": "Female_Soldier03",
    "Arena_Female_Soldier04": "Female_Soldier04",
    "Arena_FireCult_FlameThrower": "FireCult_FlameThrower",
    "Arena_Hunter_Fat_GatlingGun": "Hunter_Fat_GatlingGun",
    "Arena_Male_DarkTrader02": "Male_DarkTrader02",
    "Arena_Male_Police_old": "Male_Police_old",
    "Arena_Male_Soldier02": "Male_Soldier02",
    "Arena_Male_Soldier02_Invader": "Male_Soldier02",
    "Arena_Male_Soldier03": "Male_Soldier03",
    "Arena_Male_Soldier04": "Male_Soldier04",
    "Arena_Ninja": "Male_Ninja01",
    "Arena_NinjaElite": "Male_NinjaElite01",
    "Arena_Scientist_LaserRifle": "Male_Scientist01_LaserRifle",
    "Arena_Soldier": "Male_Soldier01",
    "Arena_Viking": "Viking",
    "Arena_VikingElite": "Viking_Elite",
    "GYM_Horus_otomo_Quest_DesertBoss": "GYM_Horus_otomo",
    "GYM_BlackGriffon": "GYM_BlackGriffon_otomo",
    "GYM_BlackGriffon_2": "GYM_BlackGriffon_otomo",
    "GYM_BlueSkyDragon": "GYM_BlueSkyDragon_otomo",
    "GYM_BlueSkyDragon_2": "GYM_BlueSkyDragon_otomo",
    "GYM_ElecPanda": "GYM_ElecPanda_Otomo",
    "GYM_ElecPanda_2": "GYM_ElecPanda_Otomo",
    "GYM_Horus": "GYM_Horus_otomo",
    "GYM_Horus_2": "GYM_Horus_otomo",
    "GYM_LilyQueen": "GYM_LilyQueen_otomo",
    "GYM_LilyQueen_2": "GYM_LilyQueen_otomo",
    "GYM_MoonQueen": "GYM_MoonQueen_otomo",
    "GYM_MoonQueen_2": "GYM_MoonQueen_otomo",
    "GYM_SnowTigerBeastman": "GYM_SnowTigerBeastman_otomo",
    "GYM_SnowTigerBeastman_2": "GYM_SnowTigerBeastman_otomo",
    "GYM_ThunderDragonMan": "GYM_ThunderDragonMan_otomo",
    "GYM_ThunderDragonMan_2": "GYM_ThunderDragonMan_otomo",
    "GYM_WorldTreeDragon_2": "GYM_WorldTreeDragon",
    "GYM_WorldTreeDragon_3": "GYM_WorldTreeDragon",
    "BOSS_KingWhale_Otomo": "KingWhale",
    "ForestBoss_Quest_Ally": "ForestBoss",
    "VikingBoss_Quest_Ally": "VikingBoss",
    "Male_DarkTrader01_Quest": "Male_DarkTrader01",
    "Believer_Fat_Cane_Quest": "Believer_Fat_Cane",
    "Believer_Fat_Cane_Tower": "Believer_Fat_Cane",
    "Hunter_Rifle_Tower": "Hunter_Rifle",
    "BOSS_Police_old": "Male_Police_old",
    "Police_old_Prisoner": "Male_Police_old",
}


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()


def index_dir(directory: Path) -> Dict[str, str]:
    out: Dict[str, str] = {}
    if not directory.is_dir():
        return out
    for name in sorted(os.listdir(directory)):
        if name.lower().endswith((".webp", ".png")):
            out[name.lower()] = name
    return out


def strip_encounter_wrappers(entity_id: str) -> str:
    s = entity_id
    # Strip repeated wrapper prefixes (e.g. BOSS_ / PREDATOR_ / Quest_X_)
    for _ in range(3):
        nxt = WRAPPER_PREFIX_RE.sub("", s)
        if nxt == s:
            break
        s = nxt
    # Strip wrapper suffixes WITHOUT touching elemental/form suffixes
    for _ in range(3):
        nxt = WRAPPER_SUFFIX_RE.sub("", s)
        if nxt == s:
            break
        s = nxt
    return s


def lookup_exact_asset(
    entity_id: str,
    kind: str,
    pals_idx: Dict[str, str],
    npcs_idx: Dict[str, str],
    items_idx: Dict[str, str],
) -> Optional[str]:
    low = entity_id.lower()

    if kind == "pal":
        # Prefer exact canonical Pal portrait in /assets/pals/
        if f"{low}.webp" in pals_idx:
            return f"/assets/pals/{pals_idx[f'{low}.webp']}"
        if f"{low}.png" in pals_idx:
            return f"/assets/pals/{pals_idx[f'{low}.png']}"
        # Next: exact UI portrait in /assets/items/t_<id>_icon_normal.webp
        # (NEVER bossdefeatreward medallions!)
        item_key = f"t_{low}_icon_normal.webp"
        if item_key in items_idx:
            return f"/assets/items/{items_idx[item_key]}"
        # Special tower boss avatars in /assets/npcs/
        if low.startswith("gym_"):
            if f"{low}.webp" in npcs_idx:
                return f"/assets/npcs/{npcs_idx[f'{low}.webp']}"
            if f"{low}.png" in npcs_idx:
                return f"/assets/npcs/{npcs_idx[f'{low}.png']}"
        return None

    # NPC / Merchant:
    # 1. Exact verified OP.GG portrait in /assets/npcs/<id>.webp
    if f"{low}.webp" in npcs_idx:
        return f"/assets/npcs/{npcs_idx[f'{low}.webp']}"
    # 2. Exact portrait in /assets/items/t_boss_npc_<id>.webp (strictly exact!)
    boss_key = f"t_boss_npc_{low}.webp"
    if boss_key in items_idx:
        return f"/assets/items/{items_idx[boss_key]}"
    # 3. Exact legacy PNG in /assets/npcs/boss_npc_<id>.png (strictly exact!)
    npc_boss_key = f"boss_npc_{low}.png"
    if npc_boss_key in npcs_idx:
        return f"/assets/npcs/{npcs_idx[npc_boss_key]}"
    return None


def resolve_entity(
    entity_id: str,
    entity: dict,
    pals_idx: Dict[str, str],
    npcs_idx: Dict[str, str],
    items_idx: Dict[str, str],
    fallback_hashes: set,
) -> Tuple[str, str, Optional[str]]:
    """Returns (sprite_path, match_type, base_id)."""
    kind = entity.get("kind", "pal")
    fallback = PAL_FALLBACK if kind == "pal" else NPC_FALLBACK

    # Tier 1: Exact canonical ID + variant match
    exact = lookup_exact_asset(entity_id, kind, pals_idx, npcs_idx, items_idx)
    if exact:
        fp = PUBLIC_DIR / exact.lstrip("/")
        if fp.is_file() and sha256_file(fp) not in fallback_hashes:
            # Special case: ensure BOSS_Police_old uses exact NPC boss portrait if present
            return (exact, "exact", None)

    # Check exact verified wrapper alias map (Tier 2: base_fallback)
    alias = EXACT_WRAPPER_ALIASES.get(entity_id)
    if alias:
        aliased_sprite = lookup_exact_asset(alias, kind, pals_idx, npcs_idx, items_idx)
        if not aliased_sprite and kind != "pal":
            aliased_sprite = lookup_exact_asset(alias, "pal", pals_idx, npcs_idx, items_idx)
        if aliased_sprite:
            fp = PUBLIC_DIR / aliased_sprite.lstrip("/")
            if fp.is_file() and sha256_file(fp) not in fallback_hashes:
                return (aliased_sprite, "base_fallback", alias)

    # Tier 2: Normalized encounter-wrapper strip (NEVER strips elemental/form variants!)
    stripped = strip_encounter_wrappers(entity_id)
    if stripped and stripped != entity_id:
        base_sprite = lookup_exact_asset(stripped, kind, pals_idx, npcs_idx, items_idx)
        if base_sprite:
            fp = PUBLIC_DIR / base_sprite.lstrip("/")
            if fp.is_file() and sha256_file(fp) not in fallback_hashes:
                return (base_sprite, "base_fallback", stripped)

    # Legacy exact boss_npc_male_police_old check for *_Police_old NPCs only
    if kind != "pal" and entity_id.lower() in ("arena_male_police_old", "boss_police_old", "male_police_old", "police_old_prisoner"):
        if "boss_npc_police_old.png" in npcs_idx:
            return (f"/assets/npcs/{npcs_idx['boss_npc_police_old.png']}", "base_fallback", "Male_Police_old")

    # Tier 3: Clean category fallback (NEVER wrong Pal/NPC!)
    return (fallback, "fallback", None)


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--write", action="store_true", help="Write updated catalog and manifest")
    parser.add_argument("--compare", type=str, default="", help="Path to previous generatedCatalog.json for diff")
    args = parser.parse_args()

    catalog = json.loads(CATALOG_PATH.read_text(encoding="utf-8"))
    manifest = json.loads(MANIFEST_PATH.read_text(encoding="utf-8"))
    before_entities = {}
    if args.compare and Path(args.compare).is_file():
        before_entities = json.loads(Path(args.compare).read_text(encoding="utf-8")).get("entities", {})
    else:
        before_entities = {k: dict(v) for k, v in catalog["entities"].items()}

    pals_idx = index_dir(ASSETS_PALS)
    npcs_idx = index_dir(ASSETS_NPCS)
    items_idx = index_dir(ASSETS_ITEMS)

    pal_fb_sha = sha256_file(PUBLIC_DIR / PAL_FALLBACK.lstrip("/"))
    npc_fb_sha = sha256_file(PUBLIC_DIR / NPC_FALLBACK.lstrip("/"))
    fallback_hashes = {pal_fb_sha, npc_fb_sha}

    entities = catalog["entities"]
    new_entries: Dict[str, dict] = {}
    new_variant_to_base: Dict[str, str] = {}

    counts = {"exact": 0, "base_fallback": 0, "fallback": 0}
    changed: List[Tuple[str, str, str, str]] = []  # (id, before_sprite, after_sprite, matchType)
    missing_assets: List[Tuple[str, str, str]] = []  # (id, name, kind)
    hash_to_base_pals: Dict[str, List[str]] = defaultdict(list)
    hash_to_npcs: Dict[str, List[str]] = defaultdict(list)
    broken_files: List[Tuple[str, str]] = []
    medallion_hits: List[str] = []

    for eid in sorted(entities.keys()):
        ent = entities[eid]
        kind = ent.get("kind", "pal")
        old_sprite = ent.get("sprite", "")
        new_sprite, match_type, base_id = resolve_entity(
            eid, ent, pals_idx, npcs_idx, items_idx, fallback_hashes
        )

        # Safety assertions
        if "bossdefeatreward" in new_sprite.lower():
            medallion_hits.append(eid)
        fp = PUBLIC_DIR / new_sprite.lstrip("/")
        if not fp.is_file():
            broken_files.append((eid, new_sprite))
            new_sprite = PAL_FALLBACK if kind == "pal" else NPC_FALLBACK
            match_type = "fallback"
            base_id = None

        counts[match_type] += 1
        asset_bytes = fp.stat().st_size
        asset_sha = sha256_file(fp)

        if old_sprite != new_sprite:
            changed.append((eid, old_sprite, new_sprite, match_type))

        if match_type == "fallback":
            missing_assets.append((eid, ent.get("name", eid), kind))
        else:
            if kind == "pal" and match_type == "exact":
                hash_to_base_pals[asset_sha[:12]].append(eid)
            elif kind != "pal":
                hash_to_npcs[asset_sha[:12]].append(eid)

        if base_id:
            new_variant_to_base[eid] = base_id

        # Update catalog sprite cleanly
        ent["sprite"] = new_sprite

        # Build clean verified manifest entry (NO unverified palworld-db.com URLs!)
        paldeck_id = ent.get("paldeckId", "NPC" if kind != "pal" else "#?")
        if kind != "pal":
            paldeck_id = "NPC"
        entry = {
            "id": eid,
            "name": ent.get("name", eid),
            "paldeckId": paldeck_id,
            "kind": kind,
            "sprite": new_sprite,
            "matchType": match_type,
            "assetBytes": asset_bytes,
            "assetSha256": asset_sha,
        }
        if base_id:
            entry["baseId"] = base_id
        new_entries[eid] = entry

    # Diff against --compare snapshot
    diff_rows: List[Tuple[str, str, str, str]] = []
    for eid in sorted(entities.keys()):
        old_sp = before_entities.get(eid, {}).get("sprite", "")
        new_sp = entities[eid]["sprite"]
        if old_sp != new_sp:
            diff_rows.append((eid, old_sp, new_sp, new_entries[eid]["matchType"]))

    print("=== PalForge Deterministic Icon Audit ===")
    print(f"Total entries audited: {len(entities)}")
    print(f"  Tier 1 (exact canonical match):   {counts['exact']}")
    print(f"  Tier 2 (wrapper base_fallback):   {counts['base_fallback']}")
    print(f"  Tier 3 (clean fallback missing):  {counts['fallback']}")
    print(f"Broken file refs:                   {len(broken_files)}")
    print(f"Boss-medallion substitutions:       {len(medallion_hits)}")
    print(f"Total changed vs snapshot:          {len(diff_rows)}")

    # Variant collision audit among exact kind=pal
    pal_dups = {h: ids for h, ids in hash_to_base_pals.items() if len(ids) > 1}
    print(f"\nDuplicate hashes among exact Pals: {len(pal_dups)}")
    for h, ids in sorted(pal_dups.items()):
        print(f"  {h}: {ids}")

    # Element-variant isolation check: ensure no element variant shares a base Pal hash
    elem_leaks = []
    for h, ids in pal_dups.items():
        bases = {ELEMENT_VARIANT_RE.sub("", i) for i in ids}
        if len(bases) < len(ids):
            elem_leaks.append((h, ids))
    print(f"Element-variant -> base collisions: {len(elem_leaks)}")
    for leak in elem_leaks:
        print("  LEAK:", leak)

    # Top shared NPC hashes (genuine Palworld archetype sharing from OP.GG)
    npc_dups = sorted(((len(v), h, v) for h, v in hash_to_npcs.items() if len(v) > 1), reverse=True)
    print(f"\nShared hashes among NPCs/merchants (OP.GG archetype sharing): {len(npc_dups)} groups")
    for cnt, h, ids in npc_dups[:10]:
        print(f"  {cnt:2d} | {h} | {ids[:4]}{'...' if len(ids) > 4 else ''}")

    print(f"\nMissing assets using clean fallback ({len(missing_assets)}):")
    for eid, name, kind in missing_assets:
        print(f"  [{kind}] {eid} ({name})")

    print(f"\nSample changed entries (first 35 of {len(diff_rows)}):")
    for eid, old_sp, new_sp, mt in diff_rows[:35]:
        print(f"  {eid}: {old_sp}  ->  {new_sp} [{mt}]")

    # Save structured audit report
    report = {
        "totalAudited": len(entities),
        "exact": counts["exact"],
        "baseFallback": counts["base_fallback"],
        "fallback": counts["fallback"],
        "brokenFiles": broken_files,
        "medallionHits": medallion_hits,
        "elementVariantLeaks": elem_leaks,
        "palDuplicateHashes": pal_dups,
        "totalChanged": len(diff_rows),
        "changedSample": [
            {"id": e, "before": o, "after": n, "matchType": m} for e, o, n, m in diff_rows
        ],
        "missingAssets": [
            {"id": e, "name": n, "kind": k} for e, n, k in missing_assets
        ],
    }
    report_path = ROOT / "scripts/icon_audit_report.json"
    if args.write:
        manifest["schemaVersion"] = 2
        manifest["fallbackIcon"] = PAL_FALLBACK
        manifest["npcFallbackIcon"] = NPC_FALLBACK
        manifest["fallbackBytes"] = (PUBLIC_DIR / PAL_FALLBACK.lstrip("/")).stat().st_size
        manifest["fallbackSha256"] = pal_fb_sha
        manifest["count"] = len(new_entries)
        manifest["variantToBaseMap"] = new_variant_to_base
        manifest["entries"] = new_entries

        CATALOG_PATH.write_text(json.dumps(catalog, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
        MANIFEST_PATH.write_text(json.dumps(manifest, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
        report_path.write_text(json.dumps(report, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
        print(f"\nWrote updated catalog, manifest (v2), and {report_path.relative_to(ROOT)}")

    return 1 if (broken_files or medallion_hits or elem_leaks) else 0


if __name__ == "__main__":
    sys.exit(main())
