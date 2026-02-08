#!/usr/bin/env bash
set -euo pipefail

DIR="$(cd "$(dirname "$0")" && pwd)"

"$DIR/scripts/make_release.sh"

echo ""
read -r -p "Press Enter to close…" _
