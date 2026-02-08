#!/usr/bin/env bash
if [ -z "${BASH_VERSION:-}" ]; then
  if command -v bash >/dev/null 2>&1; then
    exec bash "$0" "$@"
  elif command -v zsh >/dev/null 2>&1; then
    exec zsh "$0" "$@"
  fi
fi
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"

if [[ -n "${PYTHON:-}" ]]; then
  PYTHON_BIN="$PYTHON"
elif [[ -x "$ROOT_DIR/.venv/bin/python3" ]]; then
  PYTHON_BIN="$ROOT_DIR/.venv/bin/python3"
else
  PYTHON_BIN="/usr/local/bin/python3"
fi

if [[ ! -x "$PYTHON_BIN" ]]; then
  printf "%s\n" "Python not found. Install python.org Python 3.11+ and try again."
  exit 1
fi

FFMPEG_BIN="$(command -v ffmpeg || true)"
if [[ -z "$FFMPEG_BIN" && -x "/opt/homebrew/bin/ffmpeg" ]]; then
  FFMPEG_BIN="/opt/homebrew/bin/ffmpeg"
fi
if [[ -z "$FFMPEG_BIN" && -x "/usr/local/bin/ffmpeg" ]]; then
  FFMPEG_BIN="/usr/local/bin/ffmpeg"
fi
if [[ -z "$FFMPEG_BIN" ]]; then
  printf "%s\n" "FFmpeg not found. Install with: brew install ffmpeg"
  exit 1
fi
export FFMPEG_BIN

cd "$ROOT_DIR"

# Clean up legacy build artifact names.
/bin/rm -rf "$ROOT_DIR/dist/Subtitler.app" "$ROOT_DIR/dist/Subtitler" 2>/dev/null || true

"$PYTHON_BIN" -m pip install -U pip pyinstaller
"$PYTHON_BIN" -m PyInstaller -y Foxtitles.spec

printf "%s\n" "Built dist/Foxtitles.app"

# Reduce clutter: PyInstaller also leaves a `dist/Foxtitles/` collect dir that we don't ship.
# Keep it only if explicitly requested.
if [[ -z "${KEEP_PYINSTALLER_COLLECT_DIR:-}" ]]; then
  /bin/rm -rf "$ROOT_DIR/dist/Foxtitles" 2>/dev/null || true
fi
