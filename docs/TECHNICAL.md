# Technical Notes, Architecture, and Credits

This document explains how Foxtitles.app (Python GUI) and the Foxtitles (After Effects panel) are put together, what model stack they use, and where key third-party components come from.

## High-level architecture
Foxtitles.app and the Foxtitles panel are intentionally decoupled:
- **Foxtitles.app (Python/Tkinter)** transcribes media to files on disk (SRT/VTT/TXT/JSON) and writes a small “handoff” JSON file pointing at the latest outputs.
- **Foxtitles (After Effects / ExtendScript)** reads an SRT file (picked manually or via the handoff), then builds AE markers and/or subtitle layers in the current comp.

Key files:
- `parakeet_mlx_gui.py`: Foxtitles app GUI + transcription pipeline.
- `after-effects/Foxtitles/Foxtitles.jsx`: Foxtitles panel (ScriptUI).
- `Foxtitles.spec`: PyInstaller spec for bundling the macOS app.
- `scripts/`: run/build/package scripts.

## Model stack (what runs the transcription)
Foxtitles.app uses **Parakeet MLX** via the `parakeet-mlx` Python package (`requirements.txt`) and runs inference with **Apple MLX** (`mlx.core`).

Default model id (editable in the GUI):
- `mlx-community/parakeet-tdt-0.6b-v3`

Model loading and caching:
- The GUI passes the “Model” field directly to `parakeet_mlx.from_pretrained(model_id, ...)`.
- “Cache dir” is optional and is passed as `cache_dir=...`; leave it blank to use the library default.
- Dtype is `bfloat16` by default; enabling **Use FP32** switches to `float32`.

## Foxtitles.app internals (Python GUI)

### Media decoding (FFmpeg)
Foxtitles.app configures `FFMPEG_BIN` and `PATH` on startup (`parakeet_mlx_gui.py:_configure_ffmpeg`) so downstream audio/video decoding can find `ffmpeg`.
- In a bundled app, it tries to use a bundled `ffmpeg`.
- Otherwise it falls back to a system `ffmpeg` found on `PATH`.

### Transcription loop
For each queued file, Foxtitles.app calls `model.transcribe(...)` and writes outputs:
- Output formats: `srt`, `vtt`, `txt`, `json`, or `all`.
- Output naming is controlled by **Template** with these variables:
  - `{filename}`, `{parent}`, `{date}`, `{index}`

Decoding options:
- **Greedy**: uses `parakeet_mlx.parakeet.Greedy`.
- **Beam**: uses `parakeet_mlx.parakeet.Beam` with tunables (beam size, length penalty, patience, duration reward).

Chunking:
- “Enable chunking” passes `chunk_duration` (seconds) and `overlap_duration` to `model.transcribe(...)`.

Sentence splitting / alignment shaping:
- Advanced “Sentence Splitting” fields populate `SentenceConfig(max_words, silence_gap, max_duration)` inside `DecodingConfig`.

Local attention:
- When enabled, Subtitler calls `model.encoder.set_attention_model("rel_pos_local_attn", (ctx, ctx))`.

### Persistence and handoff
Subtitler writes two local files:
- **Recents/state**: `~/Library/Application Support/Parakeet MLX/state.json` (currently only stores `recent_files`).
- **After Effects handoff**: `~/Documents/Foxtitles/last_output.json` (written on successful completion, not on “Stop”).

Handoff schema (current):
```json
{
  "output_dir": "/path/to/output",
  "processed": [
    {
      "input": "/path/to/media.mov",
      "outputs": { "srt": "/path/to/output/Name.srt", "txt": "..." }
    }
  ],
  "updated_at": "2026-01-24T18:00:00.000000"
}
```

## Foxtitles internals (After Effects panel)

### Origins (the “original plugin”)
`after-effects/Foxtitles/Foxtitles.jsx` started from **JK_SubtitleImport v0.1.2** by **Jakub Kowalski (2018)**.
- The original header and GPL notice are retained at the top of the file.
- The panel has been extended with a Generate/Edit/Build workflow, style selection, and Subtitler handoff integration.

### What Foxtitles does with an SRT
Foxtitles parses an SRT into an in-memory `allSubtitles` list and then offers multiple actions:
- **Generate**: clears markers on a target layer and adds markers (one per subtitle) with marker duration.
- **Edit**: opens an edit dialog to modify subtitle text (edits are stored in memory for the current session).
- **Build / Apply Style**:
  - **Single layer** mode: duplicates the style Text Layer and keyframes Source Text over time.
  - **Separate layers** mode: duplicates the style layer once per subtitle, sets in/out points, and sets Source Text directly.

Timing/rounding:
- “Keyframe rounding” chooses how times snap to frames (up/down/math/none).
- `fixAEMath(...)` is used to avoid floating-point edge cases in comparisons.

Settings storage:
- Foxtitles stores UI selections using `app.settings` under the “Foxtitles” section (alignment, rounding, style layer choice, launcher path, etc.).

### Subtitler integration
- **Run Subtitler** uses `system.callSystem(...)` to launch either a `.app` (via `open`) or a `.sh` script (via `bash`).
- **Import Latest** reads the handoff JSON at `~/Documents/Foxtitles/last_output.json`, selects the most recent processed entry, and imports its `.srt`.
- **One-click Process** (new): Foxtitles can run Foxtitles.app headlessly via `--cli`, then immediately build subtitle layers from the generated SRT.
  - Packaged app executable path is typically `Foxtitles.app/Contents/MacOS/Foxtitles`.
  - Foxtitles exposes the most relevant CLI knobs in an “Advanced...” panel (beam parameters, chunking, etc.).

## Packaging and release assembly
This repo supports both “run from source” and “bundle for friends”.

Run from source:
- `./scripts/run_gui.sh` launches `parakeet_mlx_gui.py` and tries to set Tcl/Tk hints for macOS.

Bundled app:
- `Foxtitles.spec` defines a PyInstaller build (arm64) and can bundle `ffmpeg` if `FFMPEG_BIN` is set at build time.
- `./scripts/build_macos_app.sh` installs PyInstaller, locates `ffmpeg`, and builds `dist/Foxtitles.app`.
  - This build targets Apple Silicon (arm64) and is intended for macOS 14+.

Release zip:
- `./scripts/package_release.sh` creates `dist/Foxtitles-Release.zip` with:
  - `dist/Foxtitles.app`
  - `after-effects/` (Foxtitles panel)
  - `README.md` and `docs/USER_GUIDE.md`

## Credits and third‑party components
- **JK_SubtitleImport v0.1.2** — Jakub Kowalski — GPLv3+ (see header in `after-effects/Foxtitles/Foxtitles.jsx`).
- **Parakeet MLX** (`parakeet-mlx`) — transcription library used by Subtitler.
- **Apple MLX** (`mlx`) — underlying ML runtime used for inference.
- **FFmpeg** (`ffmpeg`) — used for audio/video decoding in the transcription pipeline.
- **PyInstaller** — used to bundle the macOS `.app` (via `Foxtitles.spec`).
- **tkinterdnd2** — optional dependency to enable drag-and-drop in the GUI.

Licensing note (important): the Foxtitles panel includes GPL-licensed code. If you redistribute Foxtitles (modified or unmodified), ensure your distribution complies with the GPL’s requirements.
