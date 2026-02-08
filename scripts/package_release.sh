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
APP_PATH="$ROOT_DIR/dist/Foxtitles.app"
RELEASE_DIR="$ROOT_DIR/dist/Foxtitles-Release"
ZIP_PATH="$ROOT_DIR/dist/Foxtitles-Release.zip"

# Clean up legacy artifact names to avoid confusion.
/bin/rm -rf "$ROOT_DIR/dist/Subtitler-Release" "$ROOT_DIR/dist/Subtitler-Release.zip" 2>/dev/null || true

if [[ ! -d "$APP_PATH" ]]; then
  printf "%s\n" "Missing $APP_PATH. Run scripts/build_macos_app.sh first."
  exit 1
fi

/bin/rm -rf "$RELEASE_DIR" "$ZIP_PATH"
mkdir -p "$RELEASE_DIR"

cp -R "$APP_PATH" "$RELEASE_DIR/"
cp -R "$ROOT_DIR/after-effects" "$RELEASE_DIR/"
cp "$ROOT_DIR/INSTALL.command" "$RELEASE_DIR/" 2>/dev/null || true
cp "$ROOT_DIR/README.md" "$RELEASE_DIR/"
cp "$ROOT_DIR/docs/USER_GUIDE.md" "$RELEASE_DIR/"
cp "$ROOT_DIR/docs/TECHNICAL.md" "$RELEASE_DIR/"

# Optional: build a friendly clickable installer app with an icon, next to INSTALL.command.
# This avoids designers needing to double-click a Terminal script.
if command -v osacompile >/dev/null 2>&1 && [[ -f "$ROOT_DIR/scripts/Install Foxtitles.applescript" ]]; then
  INSTALLER_APP="$RELEASE_DIR/Install Foxtitles.app"
  /bin/rm -rf "$INSTALLER_APP"
  osacompile -o "$INSTALLER_APP" "$ROOT_DIR/scripts/Install Foxtitles.applescript"
  # Set installer icon:
  # 1) Use INSTALLER_ICON if provided and exists
  # 2) Use repo asset assets/foxtitles.icns (default: same icon as the app)
  # 3) Use repo asset assets/installer.icns if present (custom installer icon)
  # 4) Fallback to Foxtitles.app icon (if present)
  INSTALLER_ICON_PATH=""
  if [[ -n "${INSTALLER_ICON:-}" && -f "${INSTALLER_ICON:-}" ]]; then
    INSTALLER_ICON_PATH="$INSTALLER_ICON"
  elif [[ -f "$ROOT_DIR/assets/foxtitles.icns" ]]; then
    INSTALLER_ICON_PATH="$ROOT_DIR/assets/foxtitles.icns"
  elif [[ -f "$ROOT_DIR/assets/installer.icns" ]]; then
    INSTALLER_ICON_PATH="$ROOT_DIR/assets/installer.icns"
  elif [[ -f "$APP_PATH/Contents/Resources/foxtitles.icns" ]]; then
    INSTALLER_ICON_PATH="$APP_PATH/Contents/Resources/foxtitles.icns"
  elif [[ -f "$APP_PATH/Contents/Resources/subtitler.icns" ]]; then
    INSTALLER_ICON_PATH="$APP_PATH/Contents/Resources/subtitler.icns"
  fi
  if [[ -n "$INSTALLER_ICON_PATH" ]]; then
    cp -f "$INSTALLER_ICON_PATH" "$INSTALLER_APP/Contents/Resources/applet.icns" 2>/dev/null || true
  fi
fi

(
  # IMPORTANT: Use ditto to preserve symlinks and macOS bundle metadata.
  # `zip -r` can de-symlink files inside the app bundle; MLX then fails to load
  # its default metallib after unzip.
  cd "$ROOT_DIR/dist"
  if command -v ditto >/dev/null 2>&1; then
    ditto -c -k --sequesterRsrc --keepParent "Foxtitles-Release" "Foxtitles-Release.zip"
  else
    # Fallback (less ideal): store symlinks as links.
    zip -r -y "Foxtitles-Release.zip" "Foxtitles-Release"
  fi
)

# Reduce clutter: the staging folder is not the deliverable (the zip is).
# Keep it only if explicitly requested.
if [[ -z "${KEEP_RELEASE_DIR:-}" ]]; then
  /bin/rm -rf "$RELEASE_DIR" 2>/dev/null || true
fi

printf "%s\n" "Packaged $ZIP_PATH"
