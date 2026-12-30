#!/usr/bin/env python3
"""
Zero-dependency generator for PalForge desktop icon assets:
  - build/icon.png (256x256 RGBA PNG)
  - build/icon.ico (multi-size PNG-in-ICO: 16, 32, 48, 64, 128, 256)

Draws the minimal PalForge hexagon + diamond emblem on a dark slate badge
with 4x4 supersampled anti-aliasing using only Python stdlib.
"""
import math
import os
import struct
import zlib

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BUILD_DIR = os.path.join(ROOT, "build")

BG_COLOR = (13, 16, 23, 255)       # #0d1017
BORDER_COLOR = (30, 41, 59, 255)   # #1e293b
ACCENT_COLOR = (96, 165, 250, 255) # #60a5fa

HEX_VERTICES = [
    (128.0, 46.0),
    (198.0, 86.0),
    (198.0, 170.0),
    (128.0, 210.0),
    (58.0, 170.0),
    (58.0, 86.0),
]

DIAMOND_VERTICES = [
    (128.0, 92.0),
    (162.0, 128.0),
    (128.0, 164.0),
    (94.0, 128.0),
]


def sd_rounded_box(px: float, py: float, cx: float, cy: float, hx: float, hy: float, r: float) -> float:
    dx = abs(px - cx) - hx + r
    dy = abs(py - cy) - hy + r
    return math.hypot(max(dx, 0.0), max(dy, 0.0)) + min(max(dx, dy), 0.0) - r


def dist_to_segment(px: float, py: float, x1: float, y1: float, x2: float, y2: float) -> float:
    vx, vy = x2 - x1, y2 - y1
    wx, wy = px - x1, py - y1
    c1 = vx * wx + vy * wy
    if c1 <= 0.0:
        return math.hypot(px - x1, py - y1)
    c2 = vx * vx + vy * vy
    if c2 <= c1:
        return math.hypot(px - x2, py - y2)
    t = c1 / c2
    return math.hypot(px - (x1 + t * vx), py - (y1 + t * vy))


def sd_polygon_stroke(px: float, py: float, verts: list[tuple[float, float]], half_width: float) -> float:
    n = len(verts)
    min_d = float("inf")
    for i in range(n):
        x1, y1 = verts[i]
        x2, y2 = verts[(i + 1) % n]
        d = dist_to_segment(px, py, x1, y1, x2, y2)
        if d < min_d:
            min_d = d
    return min_d - half_width


def point_in_convex_or_simple_polygon(px: float, py: float, verts: list[tuple[float, float]]) -> bool:
    inside = False
    n = len(verts)
    j = n - 1
    for i in range(n):
        xi, yi = verts[i]
        xj, yj = verts[j]
        if ((yi > py) != (yj > py)) and (px < (xj - xi) * (py - yi) / (yj - yi) + xi):
            inside = not inside
        j = i
    return inside


def blend(dst: tuple[float, float, float, float], src: tuple[int, int, int, int], alpha: float) -> tuple[float, float, float, float]:
    sa = (src[3] / 255.0) * max(0.0, min(1.0, alpha))
    da = dst[3]
    out_a = sa + da * (1.0 - sa)
    if out_a <= 1e-6:
        return (0.0, 0.0, 0.0, 0.0)
    r = (src[0] * sa + dst[0] * da * (1.0 - sa)) / out_a
    g = (src[1] * sa + dst[1] * da * (1.0 - sa)) / out_a
    b = (src[2] * sa + dst[2] * da * (1.0 - sa)) / out_a
    return (r, g, b, out_a)


def sample_scene(vx: float, vy: float, aa_scale: float) -> tuple[float, float, float, float]:
    col = (0.0, 0.0, 0.0, 0.0)
    # Outer dark rounded square badge
    d_bg = sd_rounded_box(vx, vy, 128.0, 128.0, 120.0, 120.0, 52.0)
    cov_bg = 0.5 - d_bg / max(aa_scale, 1e-4)
    if cov_bg > 0.0:
        col = blend(col, BG_COLOR, cov_bg)
        # Subtle inner border ring
        d_border = abs(d_bg + 2.0) - 2.0
        cov_border = 0.5 - d_border / max(aa_scale, 1e-4)
        if cov_border > 0.0:
            col = blend(col, BORDER_COLOR, cov_border)

    # Outer hexagon stroke
    d_hex = sd_polygon_stroke(vx, vy, HEX_VERTICES, 8.2)
    cov_hex = 0.5 - d_hex / max(aa_scale, 1e-4)
    if cov_hex > 0.0:
        col = blend(col, ACCENT_COLOR, cov_hex)

    # Inner diamond solid core
    d_dia_edge = sd_polygon_stroke(vx, vy, DIAMOND_VERTICES, 0.0)
    inside_dia = point_in_convex_or_simple_polygon(vx, vy, DIAMOND_VERTICES)
    signed_dia = -d_dia_edge if inside_dia else d_dia_edge
    cov_dia = 0.5 - signed_dia / max(aa_scale, 1e-4)
    if cov_dia > 0.0:
        col = blend(col, ACCENT_COLOR, cov_dia)

    return col


def render_png(size: int) -> bytes:
    scale = 256.0 / float(size)
    aa_scale = scale * 1.15
    sub = 2 if size >= 64 else 3
    inv_sub2 = 1.0 / float(sub * sub)

    raw = bytearray()
    for y in range(size):
        raw.append(0)  # PNG filter type 0 (None)
        for x in range(size):
            r_acc = g_acc = b_acc = a_acc = 0.0
            for sy in range(sub):
                vy = (y + (sy + 0.5) / sub) * scale
                for sx in range(sub):
                    vx = (x + (sx + 0.5) / sub) * scale
                    r, g, b, a = sample_scene(vx, vy, aa_scale)
                    r_acc += r * a
                    g_acc += g * a
                    b_acc += b * a
                    a_acc += a
            a_avg = a_acc * inv_sub2
            if a_avg > 1e-6:
                r_out = int(max(0, min(255, round(r_acc / a_acc))))
                g_out = int(max(0, min(255, round(g_acc / a_acc))))
                b_out = int(max(0, min(255, round(b_acc / a_acc))))
                a_out = int(max(0, min(255, round(a_avg * 255.0))))
            else:
                r_out = g_out = b_out = a_out = 0
            raw.extend((r_out, g_out, b_out, a_out))

    def chunk(tag: bytes, data: bytes) -> bytes:
        crc = zlib.crc32(tag + data) & 0xFFFFFFFF
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", crc)

    ihdr = struct.pack(">IIBBBBB", size, size, 8, 6, 0, 0, 0)
    idat = zlib.compress(bytes(raw), level=9)
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr) + chunk(b"IDAT", idat) + chunk(b"IEND", b"")


def build_ico(png_entries: list[tuple[int, bytes]]) -> bytes:
    header = struct.pack("<HHH", 0, 1, len(png_entries))
    offset = 6 + 16 * len(png_entries)
    dir_entries = bytearray()
    payload = bytearray()
    for size, data in png_entries:
        dim = 0 if size >= 256 else size
        dir_entries.extend(struct.pack("<BBBBHHII", dim, dim, 0, 0, 1, 32, len(data), offset))
        payload.extend(data)
        offset += len(data)
    return header + bytes(dir_entries) + bytes(payload)


def main() -> None:
    os.makedirs(BUILD_DIR, exist_ok=True)
    sizes = [16, 32, 48, 64, 128, 256]
    entries = [(s, render_png(s)) for s in sizes]

    png_256 = dict(entries)[256]
    png_path = os.path.join(BUILD_DIR, "icon.png")
    with open(png_path, "wb") as f:
        f.write(png_256)

    ico_path = os.path.join(BUILD_DIR, "icon.ico")
    with open(ico_path, "wb") as f:
        f.write(build_ico(entries))

    print(f"Generated {png_path} ({len(png_256)} bytes) and {ico_path} ({os.path.getsize(ico_path)} bytes)")


if __name__ == "__main__":
    main()
