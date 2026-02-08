#!/usr/bin/env bash
set -euo pipefail

APP_NAME="Foxtitles"
ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
DIST_DIR="$ROOT_DIR/dist"
APP_PATH="$DIST_DIR/${APP_NAME}.app"

mkdir -p "$DIST_DIR"

cat > "$DIST_DIR/launcher.applescript" <<'APPLESCRIPT'
set appPath to POSIX path of (path to me)
set appDir to do shell script "dirname " & quoted form of appPath
set scriptPath to appDir & "/scripts/run_gui.sh"

do shell script quoted form of scriptPath
APPLESCRIPT

osacompile -o "$APP_PATH" "$DIST_DIR/launcher.applescript"

rm -f "$DIST_DIR/launcher.applescript"

cat <<EOF
Launcher created at:
$APP_PATH

Place the .app next to the repo folder so it can find scripts/run_gui.sh.
EOF
