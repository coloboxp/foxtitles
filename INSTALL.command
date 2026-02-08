#!/usr/bin/env bash
set -euo pipefail

# One-time installer for designers (no Python required).
# - Installs Foxtitles.app to ~/Applications
# - Installs Foxtitles.jsx to the per-user After Effects ScriptUI Panels folder
#
# Works when run from:
# - the repo root (after building dist/Foxtitles.app), or
# - an extracted Foxtitles-Release folder (containing Foxtitles.app + after-effects/)

ROOT_DIR="$(cd "$(dirname "$0")" && pwd)"

log() { printf "%s\n" "$*"; }

find_app() {
  if [[ -d "$ROOT_DIR/Foxtitles.app" ]]; then
    printf "%s" "$ROOT_DIR/Foxtitles.app"
    return 0
  fi
  if [[ -d "$ROOT_DIR/dist/Foxtitles.app" ]]; then
    printf "%s" "$ROOT_DIR/dist/Foxtitles.app"
    return 0
  fi
  # Back-compat: older release/build name.
  if [[ -d "$ROOT_DIR/Subtitler.app" ]]; then
    printf "%s" "$ROOT_DIR/Subtitler.app"
    return 0
  fi
  if [[ -d "$ROOT_DIR/dist/Subtitler.app" ]]; then
    printf "%s" "$ROOT_DIR/dist/Subtitler.app"
    return 0
  fi
  return 1
}

find_jsx() {
  if [[ -f "$ROOT_DIR/after-effects/Foxtitles/Foxtitles.jsx" ]]; then
    printf "%s" "$ROOT_DIR/after-effects/Foxtitles/Foxtitles.jsx"
    return 0
  fi
  if [[ -f "$ROOT_DIR/Foxtitles-Release/after-effects/Foxtitles/Foxtitles.jsx" ]]; then
    printf "%s" "$ROOT_DIR/Foxtitles-Release/after-effects/Foxtitles/Foxtitles.jsx"
    return 0
  fi
  return 1
}

APP_SRC="$(find_app || true)"
JSX_SRC="$(find_jsx || true)"

log ""
log "Foxtitles installer"
log ""

ARCH="$(uname -m || true)"
MACOS_VER="$(sw_vers -productVersion 2>/dev/null || true)"
MACOS_MAJOR="${MACOS_VER%%.*}"
if [[ "$ARCH" != "arm64" ]]; then
  log "ERROR: This build requires Apple Silicon (M1/M2/M3/M4)."
  log "Detected CPU architecture: $ARCH"
  log ""
  log "Intel Macs are not supported by the current transcription engine (MLX)."
  exit 1
fi
if [[ -n "$MACOS_MAJOR" && "$MACOS_MAJOR" -lt 14 ]]; then
  log "ERROR: This build requires macOS 14.0 or newer."
  log "Detected macOS: ${MACOS_VER:-unknown}"
  exit 1
fi

if [[ -z "${APP_SRC:-}" ]]; then
  log "ERROR: Foxtitles.app not found."
  log ""
  log "If you're running from the repo:"
  log "  1) Run ./scripts/build_macos_app.sh"
  log "  2) Then run this installer again"
  exit 1
fi

if [[ -z "${JSX_SRC:-}" ]]; then
  log "ERROR: Foxtitles.jsx not found."
  exit 1
fi

DEST_APPS="$HOME/Applications"
DEST_APP="$DEST_APPS/Foxtitles.app"
mkdir -p "$DEST_APPS"

log "Installing Foxtitles.app to:"
log "  $DEST_APP"
/bin/rm -rf "$DEST_APP"
ditto "$APP_SRC" "$DEST_APP"
if command -v xattr >/dev/null 2>&1; then
  # Unsigned apps in zips are often quarantined; clearing this avoids the "damaged" / "can't be opened" trap.
  xattr -dr com.apple.quarantine "$DEST_APP" 2>/dev/null || true
fi

if [[ -d "$DEST_APPS/Subtitler.app" ]]; then
  log ""
  log "Note:"
  log "  An older install was found at:"
  log "    $DEST_APPS/Subtitler.app"
  log "  You can delete it; the current app is:"
  log "    $DEST_APP"
fi

AE_BASE="$HOME/Library/Application Support/Adobe/After Effects"
INSTALLED=0
if [[ -d "$AE_BASE" ]]; then
  while IFS= read -r -d '' verdir; do
    DEST_PANEL="$verdir/Scripts/ScriptUI Panels"
    mkdir -p "$DEST_PANEL"
    cp -f "$JSX_SRC" "$DEST_PANEL/Foxtitles.jsx"
    log "Installed panel to:"
    log "  $DEST_PANEL/Foxtitles.jsx"
    INSTALLED=1
  done < <(find "$AE_BASE" -mindepth 1 -maxdepth 1 -type d -print0)
fi

if [[ "$INSTALLED" -eq 0 ]]; then
  log ""
  log "After Effects user folder not found at:"
  log "  $AE_BASE"
  log ""
  log "Manual install:"
  log "  Copy $JSX_SRC"
  log "  To   ~/Library/Application Support/Adobe/After Effects/<version>/Scripts/ScriptUI Panels/"
fi

log ""
log "Next steps in After Effects:"
log "1) Preferences -> Scripting & Expressions -> enable:"
log "   Allow Scripts to Write Files and Access Network"
log "2) Window -> Foxtitles"
log "3) Click 'Process' (it will auto-detect ~/Applications/Foxtitles.app)"
log ""
# If launched from an Installer.app wrapper (AppleScript), stdin won't be a TTY.
if [[ -t 0 ]]; then
  read -r -p "Press Enter to close... " _
fi
