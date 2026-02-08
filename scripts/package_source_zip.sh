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
ZIP_PATH="$ROOT_DIR/dist/Foxtitles-Source.zip"

mkdir -p "$ROOT_DIR/dist"
rm -f "$ZIP_PATH"

(
  cd "$ROOT_DIR"
  zip -r "$ZIP_PATH" . \
    -x ".git/*" \
    -x ".venv/*" \
    -x "dist/*" \
    -x "build/*" \
    -x "__pycache__/*" \
    -x "*.pyc" \
    -x ".DS_Store"
)

printf "%s\n" "Packaged $ZIP_PATH"
