# -*- mode: python ; coding: utf-8 -*-
import os
from pathlib import Path
import mlx

app_name = "Foxtitles"
entry_script = "parakeet_mlx_gui.py"

# PyInstaller executes spec files via `exec()` and may not define `__file__`.
# SPECPATH is injected by PyInstaller and points at the directory containing this spec.
root_dir = Path(globals().get("SPECPATH", os.getcwd())).resolve()
icon_path = None
try:
    env_icon = os.environ.get("SUBTITLER_ICON", "")
    if env_icon:
        p = Path(env_icon)
        if p.exists():
            icon_path = str(p)
    if not icon_path:
        # Default icon (repo asset)
        p = root_dir / "assets" / "foxtitles.icns"
        if p.exists():
            icon_path = str(p)
    if not icon_path:
        # Back-compat (older asset name)
        p = root_dir / "assets" / "subtitler.icns"
        if p.exists():
            icon_path = str(p)
except Exception:
    icon_path = None

ffmpeg_bin = os.environ.get("FFMPEG_BIN", "")
binaries = []
if ffmpeg_bin:
    ffmpeg_path = Path(ffmpeg_bin)
    if ffmpeg_path.exists():
        binaries.append((str(ffmpeg_path), "."))

datas = []
# MLX requires its bundled Metal library at runtime.
try:
    mlx_root = Path(list(mlx.__path__)[0])
    metallib = mlx_root / "lib" / "mlx.metallib"
    if metallib.exists():
        datas.append((str(metallib), "mlx/lib"))
except Exception:
    pass

a = Analysis(
    [entry_script],
    pathex=[],
    binaries=binaries,
    datas=datas,
    hiddenimports=["mlx._reprlib_fix"],
    hookspath=[],
    runtime_hooks=[],
    excludes=[],
    noarchive=False,
)

pyz = PYZ(a.pure, a.zipped_data, cipher=None)

exe = EXE(
    pyz,
    a.scripts,
    [],
    exclude_binaries=True,
    name=app_name,
    debug=False,
    bootloader_ignore_signals=False,
    strip=False,
    upx=False,
    console=False,
    target_arch="arm64",
)

coll = COLLECT(
    exe,
    a.binaries,
    a.datas,
    strip=False,
    upx=False,
    name=app_name,
)

app = BUNDLE(
    coll,
    name=f"{app_name}.app",
    bundle_identifier="com.foxtitles.app",
    icon=icon_path,
    info_plist={
        "CFBundleName": app_name,
        "CFBundleDisplayName": app_name,
        "NSRequiresAquaSystemAppearance": True,
    },
)
