#!/usr/bin/env bash
if [ -z "${BASH_VERSION:-}" ]; then
  if command -v bash >/dev/null 2>&1; then
    exec bash "$0" "$@"
  elif command -v zsh >/dev/null 2>&1; then
    exec zsh "$0" "$@"
  fi
fi
set -euo pipefail

PYTHON_BIN="${PYTHON:-.venv/bin/python}"
if [[ ! -x "$PYTHON_BIN" ]]; then
  PYTHON_BIN="$(command -v python3)"
fi

# Attempt to hint Tcl/Tk if a bundled library exists for this Python.
TCL_BASE="$($PYTHON_BIN - <<'PY'
import os
import sys
from pathlib import Path

base = Path(sys.base_prefix)
for tcl_dir in (base / "lib" / "tcl8.6",):
    tk_dir = base / "lib" / "tk8.6"
    if tcl_dir.exists() and tk_dir.exists():
        print(f"{tcl_dir}::{tk_dir}")
        break
PY
)"
if [[ -n "$TCL_BASE" ]]; then
  export TCL_LIBRARY="${TCL_BASE%%::*}"
  export TK_LIBRARY="${TCL_BASE##*::}"
fi

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
exec "$PYTHON_BIN" "$ROOT_DIR/parakeet_mlx_gui.py" "$@"
