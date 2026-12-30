from typing import Sequence

from palworld_save_tools.archive import *


def decode(
    reader: FArchiveReader, type_name: str, size: int, path: str
) -> dict[str, Any]:
    if type_name != "MapProperty":
        raise Exception(f"Expected MapProperty, got {type_name}")
    value = reader.property(type_name, size, path, nested_caller_path=path)
    # Decode the raw bytes and replace the raw data
    group_map = value["value"]
    for group in group_map:
        group_type = group["value"]["GroupType"]["value"]["value"]
        group_bytes = group["value"]["RawData"]["value"]["values"]
        group["value"]["RawData"]["value"] = decode_bytes(
            reader, group_bytes, group_type
        )
    return value


def _decode_legacy_group_tail(
    reader: FArchiveReader, group_type: str
) -> dict[str, Any]:
    out: dict[str, Any] = {}
    if group_type in [
        "EPalGroupType::Guild",
        "EPalGroupType::IndependentGuild",
        "EPalGroupType::Organization",
    ]:
        out["org_type"] = reader.byte()
        out["base_ids"] = reader.tarray(uuid_reader)
    if group_type in ["EPalGroupType::Guild", "EPalGroupType::IndependentGuild"]:
        out["base_camp_level"] = reader.i32()
        out["map_object_instance_ids_base_camp_points"] = reader.tarray(uuid_reader)
        out["guild_name"] = reader.fstring()
    if group_type == "EPalGroupType::IndependentGuild":
        out["player_uid"] = reader.guid()
        out["guild_name_2"] = reader.fstring()
        out["player_info"] = {
            "last_online_real_time": reader.i64(),
            "player_name": reader.fstring(),
        }
    if group_type == "EPalGroupType::Guild":
        out["admin_player_uid"] = reader.guid()
        players = []
        player_count = reader.i32()
        for _ in range(player_count):
            players.append(
                {
                    "player_uid": reader.guid(),
                    "player_info": {
                        "last_online_real_time": reader.i64(),
                        "player_name": reader.fstring(),
                    },
                }
            )
        out["players"] = players
    if not reader.eof():
        raise Exception("Warning: EOF not reached")
    return out


def _decode_v11_group_tail(
    reader: FArchiveReader, group_type: str
) -> dict[str, Any]:
    out: dict[str, Any] = {"_v11_layout": True}
    if group_type in [
        "EPalGroupType::Guild",
        "EPalGroupType::IndependentGuild",
        "EPalGroupType::Organization",
    ]:
        out["v11_org_prefix"] = list(reader.byte_list(4))
        out["org_type"] = reader.byte()
        out["base_ids"] = reader.tarray(uuid_reader)
        out["v11_org_suffix"] = list(reader.byte_list(4))
    if group_type in ["EPalGroupType::Guild", "EPalGroupType::IndependentGuild"]:
        out["base_camp_level"] = reader.i32()
        out["map_object_instance_ids_base_camp_points"] = reader.tarray(uuid_reader)
        out["guild_name"] = reader.fstring()
    if group_type == "EPalGroupType::IndependentGuild":
        out["player_uid"] = reader.guid()
        out["guild_name_2"] = reader.fstring()
        out["player_info"] = {
            "last_online_real_time": reader.i64(),
            "player_name": reader.fstring(),
        }
    if group_type == "EPalGroupType::Guild":
        out["admin_player_uid"] = reader.guid()
        out["v11_guild_mid"] = list(reader.byte_list(36))
        players = []
        player_count = reader.i32()
        if player_count < 0 or player_count > 1024:
            raise Exception(f"Invalid v1.1 guild player count: {player_count}")
        for _ in range(player_count):
            players.append(
                {
                    "player_uid": reader.guid(),
                    "player_info": {
                        "last_online_real_time": reader.i64(),
                        "player_name": reader.fstring(),
                    },
                }
            )
        out["players"] = players
    if not reader.eof():
        out["trailing_bytes"] = [b for b in reader.read_to_end()]
    return out


def decode_bytes(
    parent_reader: FArchiveReader, group_bytes: Sequence[int], group_type: str
) -> dict[str, Any]:
    raw_bytes = bytes(group_bytes)
    reader = parent_reader.internal_copy(raw_bytes, debug=False)
    group_data = {
        "group_type": group_type,
        "group_id": reader.guid(),
        "group_name": reader.fstring(),
        "individual_character_handle_ids": reader.tarray(instance_id_reader),
    }
    tail_bytes = raw_bytes[reader.data.tell() :]
    try:
        tail_reader = parent_reader.internal_copy(tail_bytes, debug=False)
        return group_data | _decode_legacy_group_tail(tail_reader, group_type)
    except Exception:
        v11_reader = parent_reader.internal_copy(tail_bytes, debug=False)
        return group_data | _decode_v11_group_tail(v11_reader, group_type)


def encode(
    writer: FArchiveWriter, property_type: str, properties: dict[str, Any]
) -> int:
    if property_type != "MapProperty":
        raise Exception(f"Expected MapProperty, got {property_type}")
    del properties["custom_type"]
    group_map = properties["value"]
    for group in group_map:
        if "values" in group["value"]["RawData"]["value"]:
            continue
        p = group["value"]["RawData"]["value"]
        encoded_bytes = encode_bytes(p)
        group["value"]["RawData"]["value"] = {"values": [b for b in encoded_bytes]}
    return writer.property_inner(property_type, properties)


def encode_bytes(p: dict[str, Any]) -> bytes:
    writer = FArchiveWriter()
    writer.guid(p["group_id"])
    writer.fstring(p["group_name"])
    writer.tarray(instance_id_writer, p["individual_character_handle_ids"])
    is_v11 = bool(p.get("_v11_layout"))
    if p["group_type"] in [
        "EPalGroupType::Guild",
        "EPalGroupType::IndependentGuild",
        "EPalGroupType::Organization",
    ]:
        if is_v11:
            writer.write(bytes(p.get("v11_org_prefix", [0, 0, 0, 0])))
        writer.byte(p["org_type"])
        writer.tarray(uuid_writer, p["base_ids"])
        if is_v11:
            writer.write(bytes(p.get("v11_org_suffix", [0, 0, 0, 0])))
    if p["group_type"] in ["EPalGroupType::Guild", "EPalGroupType::IndependentGuild"]:
        writer.i32(p["base_camp_level"])
        writer.tarray(uuid_writer, p["map_object_instance_ids_base_camp_points"])
        writer.fstring(p["guild_name"])
    if p["group_type"] == "EPalGroupType::IndependentGuild":
        writer.guid(p["player_uid"])
        writer.fstring(p["guild_name_2"])
        writer.i64(p["player_info"]["last_online_real_time"])
        writer.fstring(p["player_info"]["player_name"])
    if p["group_type"] == "EPalGroupType::Guild":
        writer.guid(p["admin_player_uid"])
        if is_v11:
            writer.write(bytes(p.get("v11_guild_mid", [0] * 36)))
        writer.i32(len(p["players"]))
        for i in range(len(p["players"])):
            writer.guid(p["players"][i]["player_uid"])
            writer.i64(p["players"][i]["player_info"]["last_online_real_time"])
            writer.fstring(p["players"][i]["player_info"]["player_name"])
    if p.get("trailing_bytes"):
        writer.write(bytes(p["trailing_bytes"]))
    encoded_bytes = writer.bytes()
    return encoded_bytes
