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

log() {
  printf "%s\n" "$*"
}

log ""
log "Foxtitles: build a shareable release zip"
log ""
log "This will create:"
log "  - dist/Foxtitles.app"
log "  - dist/Foxtitles-Release.zip (share this with friends)"
log ""

BOOTSTRAP_PY=""
if [[ -n "${PYTHON:-}" ]]; then
  BOOTSTRAP_PY="$PYTHON"
elif [[ -x "$ROOT_DIR/.venv/bin/python" ]]; then
  BOOTSTRAP_PY="$ROOT_DIR/.venv/bin/python"
elif command -v python3.11 >/dev/null 2>&1; then
  BOOTSTRAP_PY="$(command -v python3.11)"
elif command -v python3 >/dev/null 2>&1; then
  BOOTSTRAP_PY="$(command -v python3)"
fi

if [[ -z "$BOOTSTRAP_PY" || ! -x "$BOOTSTRAP_PY" ]]; then
  log "ERROR: Python not found."
  log ""
  log "Install Python 3.11+ from python.org, then run this again."
  exit 1
fi

if [[ ! -d "$ROOT_DIR/.venv" ]]; then
  log "Creating .venv (one-time setup)..."
  "$BOOTSTRAP_PY" -m venv "$ROOT_DIR/.venv"
fi

VENV_PY="$ROOT_DIR/.venv/bin/python"
if [[ ! -x "$VENV_PY" ]]; then
  log "ERROR: Virtual environment python not found at:"
  log "  $VENV_PY"
  exit 1
fi

log "Installing Python dependencies (first run can take a while)..."
if command -v uv >/dev/null 2>&1; then
  uv pip install -r "$ROOT_DIR/requirements.txt" --python "$VENV_PY"
  uv pip install pyinstaller --python "$VENV_PY"
else
  "$VENV_PY" -m pip install -U pip
  "$VENV_PY" -m pip install -r "$ROOT_DIR/requirements.txt"
  "$VENV_PY" -m pip install pyinstaller
fi

FFMPEG_BIN="$(command -v ffmpeg || true)"
if [[ -z "$FFMPEG_BIN" && -x "/opt/homebrew/bin/ffmpeg" ]]; then
  FFMPEG_BIN="/opt/homebrew/bin/ffmpeg"
fi
if [[ -z "$FFMPEG_BIN" && -x "/usr/local/bin/ffmpeg" ]]; then
  FFMPEG_BIN="/usr/local/bin/ffmpeg"
fi

if [[ -z "$FFMPEG_BIN" ]]; then
  log ""
  log "ERROR: FFmpeg not found."
  log ""
  log "Install it, then run this again:"
  log "  brew install ffmpeg"
  exit 1
fi

export FFMPEG_BIN

log "Building Foxtitles.app..."
cd "$ROOT_DIR"
"$VENV_PY" -m PyInstaller -y Foxtitles.spec

log "Packaging Foxtitles-Release.zip..."
"$ROOT_DIR/scripts/package_release.sh"

log ""
log "Done."
log "Share this file:"
log "  $ROOT_DIR/dist/Foxtitles-Release.zip"
