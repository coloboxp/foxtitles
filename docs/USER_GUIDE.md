# Foxtitles User Guide

Foxtitles is a designer-friendly macOS app for transcribing audio/video locally (Parakeet MLX) plus an After Effects panel that inserts subtitles into your comp.

## Requirements (quick)
- **macOS (Apple Silicon required)**: the bundled app targets M‑series Macs (Intel Macs are not supported).
- **macOS 14.0+** recommended.
- **After Effects**: to use the Foxtitles panel.
- **FFmpeg**: bundled in the packaged app; if running from source, install it (e.g. `brew install ffmpeg`).
- **First run downloads a model**: Foxtitles may download the selected model once (then reuses the cache).

## Typical end-to-end workflow (recommended)
1. In **After Effects**, create a **Text Layer** that represents your subtitle style (font/size/fill/stroke/shadow).
2. Open **Window → Foxtitles** and use the **Process** panel:
   - Pick a comp layer as the audio/video source (or choose a file from disk).
   - Click **Process** to transcribe and insert subtitles in one step.

## Foxtitles App (Python GUI)

### Input
- **Add Files**: pick one or more audio/video files.
- **Add Folder**: recursively adds supported media inside a folder.
- **Remove**: removes the selected items from the list.
- **Clear**: clears the entire list and any loaded results.
- **File list**: multi-select; selecting a file enables preview/results.
- **“X files selected”**: shows how many files are currently queued.
- **Drag & drop**: drop files/folders onto the list (requires `tkinterdnd2`).
- **Recent (dropdown)**: recently added files (saved in `~/Library/Application Support/Parakeet MLX/state.json`).
  - **Add**: adds the selected recent file back into the list.
  - **Clear**: clears the recent list.

Supported extensions: `.wav .mp3 .m4a .flac .ogg .aac .mp4 .mkv .mov`.

### Preview & Results
- **Selected file**: shows the currently selected item from the list.
- **Preview**: opens the selected media file in the default macOS app.
- **Transcription (dropdown)**: available after you generate outputs; picks which saved output to display (e.g. `srt`, `txt`).
- **Open Output Folder**: opens the folder that contains the outputs for the selected file (or the configured Output dir).
- **Results panel**: read-only view of the selected transcription output.

### Model & Output
- **Model**: the Parakeet MLX model id to load (default: `mlx-community/parakeet-tdt-0.6b-v3`).
- **Cache dir** (+ **Browse**): optional model cache location. Leave blank for the library default.
- **Output dir** (+ **Browse**): where outputs are written. When launching from Finder, set this to a writable folder (e.g. `~/Desktop/Subtitles`).
- **Output format**: `srt`, `vtt`, `txt`, `json`, or `all`.
  - To use Foxtitles in After Effects, you must generate **`srt`** (or `all`).
- **Template**: output base name template. Tokens:
  - `{filename}` (input file stem), `{parent}` (input folder), `{date}` (`YYYYMMDD`), `{index}` (1-based list index)
  - Example: `{filename}_{date}_{index}` → `Interview_20260124_1.srt`
  - Tip: if you batch files with the same name, include `{index}` to avoid overwriting.
- **Highlight words in SRT/VTT**: generates per-word cues with `<u>` (SRT) / `<b>` (VTT).
  - Keep this **off** when exporting SRT for After Effects (AE will show the tags as literal text).

### Processing
- **Decoding**
  - **Greedy**: fastest; good default.
  - **Beam**: slower; can improve accuracy.
    - **Beam size**, **Length penalty**, **Patience**, **Duration reward**: beam-search controls (defaults are tuned for general use).
- **Enable chunking (recommended for long audio)**: transcribes in chunks to reduce memory and improve stability.
  - **Chunk duration (sec)**: default `120`
  - **Overlap duration (sec)**: default `15`

### Advanced settings
- **Show advanced settings**: reveals extra controls.

**Sentence Splitting** (leave blank to use model defaults)
- **Max words**: limits words per subtitle sentence.
- **Silence gap (sec)**: split when pauses exceed this duration.
- **Max duration (sec)**: split long segments.

**Precision & Attention**
- **Use FP32 (slower, more precise)**: uses float32 instead of bfloat16.
- **Enable local attention (memory saver)**: reduces memory use; can affect results.
  - **Context size**: local attention window size (default `256`).

### Run + Activity
- **Start Transcription**: loads the model, then processes each file in order.
- **Stop**: stops after the current file finishes (partial outputs remain saved).
- **Status**: shows what the app is doing (loading model, transcribing file N/M, done).
- **Busy indicator**: an indeterminate bar appears while transcription is running.
- **Progress bar**: file-level progress across the list.
- **Clear Log**: clears the Activity panel.

### Files Subtitler writes
- Transcripts: written to your Output dir using the Template + chosen format(s).
- Handoff (for After Effects): `~/Documents/Foxtitles/last_output.json` (written on successful completion).

## Foxtitles (After Effects panel)

### Install / open
1. Copy `after-effects/Foxtitles/Foxtitles.jsx` to:
   - `/Applications/Adobe After Effects <version>/Scripts/ScriptUI Panels/`
   - Or run `INSTALL.command` from the release folder to install both Foxtitles.app and the panel automatically (recommended).
2. In After Effects preferences, enable:
   - **Scripting & Expressions → Allow Scripts to Write Files and Access Network** (required for reading the handoff + launching Subtitler).
3. Open: **Window → Foxtitles**.

### Buttons and controls (what each one does)

**Process**
- **Source**:
  - **Use selected layer**: transcribes the file backing the currently selected video/audio layer.
  - Or pick a specific comp layer from the dropdown.
  - Or **Choose file...** to transcribe a file from disk.
- **Subtitler**:
  - **Choose Foxtitles.app...**: pick your packaged `Foxtitles.app` once (saved in AE settings).
- **Process**: transcribes the source and inserts subtitle layers into the current comp in one step.
  - Press it multiple times to re-process and rebuild.
- **Close after**: optionally closes the floating Foxtitles window after a successful run (ignored if docked as a panel).
- **Advanced...**: optional CLI controls (model, decoding, chunking, etc.). Defaults are tuned for designers; Beam is the default decoder.
- **Insert**: choose **Single layer** (clean timeline) or **Separate layers** (one per subtitle).
- **Fit**: choose **No fit**, **Wrap + shrink**, or **One word per line**.

**Style source**
- **Style source (dropdown)**: chooses the template Text Layer used for styling.
  - `Use selected layer` uses whichever Text Layer is currently selected in the comp.
  - Otherwise pick a specific text layer by name.
- **Refresh**: re-scans the active comp and repopulates the dropdown.

**Options**
- **Layer mode**
  - **Single layer**: one text layer with Source Text keyframes (clean timeline).
  - **Separate layers**: one layer per subtitle (easier per-sub animation, heavier timeline).
- **Fit text**
  - **No fit**: uses the SRT text as-is.
  - **Wrap + shrink**: wraps and reduces font size as needed so subtitles stay within the comp canvas.
  - **One word per line**: forces each word onto its own line (will also shrink if needed).

## Tips / common gotchas
- For After Effects: use **Output format = `srt`** and keep **Highlight words** off.
- If Subtitler can’t write outputs when launched from Finder: set **Output dir** to a folder you own.
- If Foxtitles says “Generate from SRT first.”: click **Generate** (or **Import Latest**) before **Edit/Build/Apply Style**.
- Foxtitles only auto-removes subtitle layers it generated during the current session; if you reload the panel, you may need to delete older generated layers manually before rebuilding.
- Foxtitles expects **standard SRT timestamps** like `00:01:23,456 --> 00:01:26,789` (comma milliseconds). If parsing fails, re-export SRT.
- If subtitles look offset in AE: ensure your comp starts at time `0:00` (non-zero comp start times can desync SRT timing).
- If macOS blocks Foxtitles.app: run `INSTALL.command` or allow it in **System Settings -> Privacy & Security**.
