# -*- mode: python ; coding: utf-8 -*-
"""
PyInstaller spec for PalForge's standalone save bridge executable (palforge-bridge.exe).

Bundles:
  - python/palworld_bridge.py
  - This repository's patched python/vendor/palworld_save_tools package
  - Native platform `pyooz` / `ooz` extension installed in the build Python environment

Run from the repository root on Windows (or via .github/workflows/build-windows-exe.yml):
  pyinstaller --noconfirm --clean --distpath dist-bridge --workpath build/pyinstaller python/palforge-bridge.spec
"""
import os
import sys
from PyInstaller.utils.hooks import collect_all, collect_submodules

ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(SPEC)), ".."))
VENDOR_DIR = os.path.join(ROOT, "python", "vendor")
BRIDGE_SCRIPT = os.path.join(ROOT, "python", "palworld_bridge.py")

datas = []
binaries = []
hiddenimports = []

# Collect repo's patched palworld_save_tools submodules (prefer python/vendor over PyPI)
sys.path.insert(0, VENDOR_DIR)
hiddenimports += collect_submodules("palworld_save_tools")

# Collect native pyooz / ooz installed in the build environment (Windows .pyd on Windows)
for mod_name in ("ooz", "pyooz"):
    try:
        d, b, h = collect_all(mod_name)
        datas += d
        binaries += b
        hiddenimports += h
    except Exception:
        pass

# Filter out Linux .so artifacts if ever collected on a non-Linux build target
if sys.platform == "win32":
    binaries = [item for item in binaries if not str(item[0]).lower().endswith(".so")]
    datas = [item for item in datas if not str(item[0]).lower().endswith(".so")]

a = Analysis(
    [BRIDGE_SCRIPT],
    pathex=[VENDOR_DIR, os.path.join(ROOT, "python")],
    binaries=binaries,
    datas=datas,
    hiddenimports=hiddenimports,
    hookspath=[],
    hooksconfig={},
    runtime_hooks=[],
    excludes=["tkinter", "matplotlib", "numpy", "pandas", "PIL"],
    noarchive=False,
)

pyz = PYZ(a.pure)

exe = EXE(
    pyz,
    a.scripts,
    a.binaries,
    a.datas,
    [],
    name="palforge-bridge",
    debug=False,
    bootloader_ignore_signals=False,
    strip=False,
    upx=False,
    console=True,
    disable_windowed_traceback=False,
)
