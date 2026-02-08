# Repository Guidelines

## Project Structure & Module Organization
- `parakeet_mlx_gui.py`: main Tkinter GUI and transcription pipeline (Parakeet MLX).
- `scripts/`: developer scripts to run, build, and package the macOS app.
- `after-effects/Foxtitles/Foxtitles.jsx`: After Effects ScriptUI panel (Foxtitles).
- `Foxtitles.spec`: PyInstaller spec used for bundling (can bundle `ffmpeg` via `FFMPEG_BIN`).
- `dist/`: build/release artifacts (e.g., `Foxtitles.app`, `Foxtitles-Release.zip`).

## Build, Test, and Development Commands
- Install (Python 3.11+ recommended):
  - `python3 -m venv .venv && . .venv/bin/activate`
  - `pip install -U pip && pip install -r requirements.txt`
  - Optional drag-and-drop: `pip install tkinterdnd2`
- Run the GUI: `./scripts/run_gui.sh`
- Build bundled macOS app (Apple Silicon): `./scripts/build_macos_app.sh` (needs `ffmpeg`, e.g. `brew install ffmpeg`)
- Package release: `./scripts/package_release.sh` → `dist/Foxtitles-Release.zip`
- Package source zip: `./scripts/package_source_zip.sh` → `dist/Foxtitles-Source.zip`

Environment knobs:
- `PYTHON=/path/to/python3` to override the interpreter used by scripts.
- `FFMPEG_BIN=/path/to/ffmpeg` to control which `ffmpeg` binary is bundled at build time.

## Coding Style & Naming Conventions
- Python: 4-space indentation, `snake_case` for functions/variables, `UPPER_SNAKE_CASE` for constants; prefer `pathlib.Path` over string paths.
- Shell scripts: keep `bash`-compatible, preserve `set -euo pipefail`, and keep scripts idempotent.
- ExtendScript (`.jsx`): keep ES3-compatible syntax (`var`, function declarations) and the existing 2-space indentation.

## Testing Guidelines
There is no automated test suite yet. Please do a manual smoke pass:
- Run `./scripts/run_gui.sh` on a short media file; verify outputs (SRT/VTT/TXT) and `~/Documents/Subtitler/last_output.json`.
- In After Effects, load `after-effects/Foxtitles/Foxtitles.jsx` and verify Generate/Edit/Build/Apply Style.

## Commit & Pull Request Guidelines
- Commits use short, imperative summaries (e.g., “Add …”, “Fix …”); keep one logical change per commit.
- PRs should include: what changed, how to test (exact commands), and screenshots/GIFs for GUI/panel changes.
- Avoid committing regenerated `dist/` artifacts unless the PR is explicitly a release/build update.
