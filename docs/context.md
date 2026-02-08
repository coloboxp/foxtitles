Context snapshot (handoff branch)

Project goal
- Provide a designer-friendly GUI for Parakeet MLX (local transcription) and an After Effects panel (“Foxtitles”) with a CapCut-like workflow.
- Target: Apple Silicon Macs; distribution to non-technical friends with a painless install.

Repository
- Repo: ../subtitler (clean repo). Current branch: handoff.

Key features in GUI (parakeet_mlx_gui.py)
- Always-light theme (Tk/ttk), busy indicator during transcribe.
- Preview + Results panel: preview selected media, show outputs, open output folder.
- Session output index; on completion prompt to open output folder.
- Handoff file written after successful run:
  - ~/Documents/Foxtitles/last_output.json with output_dir + processed list.
- TCL/TK auto-config in frozen/non-frozen contexts.
- FFMPEG auto-config:
  - looks for bundled ffmpeg in frozen app, then PATH, sets FFMPEG_BIN + PATH.

After Effects panel (after-effects/Foxtitles/Foxtitles.jsx)
- Existing import flow still works (Go! -> SRT picker).
- New CapCut-like flow:
  - Generate (from SRT) -> creates markers on selected layer (with duration).
  - Edit -> ScriptUI dialog to edit subtitles in-place.
  - Build -> creates subtitle layers from edited list.
  - Apply Style -> rebuilds subtitles using selected style source layer.
- Style selector lists text layers in active comp, “Use selected layer” fallback.
- “Run Subtitler” and “Import Latest” from handoff JSON.
- Tracks generated layers for cleanup on rebuild.

Bundling plan for painless distribution
- PyInstaller spec: Foxtitles.spec (bundles ffmpeg if FFMPEG_BIN is set).
- Build script: scripts/build_macos_app.sh
  - Finds python, finds ffmpeg, runs PyInstaller.
- Release packaging: scripts/package_release.sh
  - Produces dist/Foxtitles-Release.zip with Foxtitles.app + AE panel + README.
- All scripts auto re-exec under bash or zsh.

Docs
- README.md updated with:
  - “Quick start for friends (no Terminal)” section.
  - “Build a bundled app” steps.
  - AE workflow steps (Generate/Edit/Build/Apply Style).
  - Handoff JSON location and usage.

Known constraints / assumptions
- ExtendScript cannot be statically analyzed; test in AE via panel and JS console.
- Bundled ffmpeg resolves by FFMPEG_BIN at build time (pyinstaller adds binary).

Pending decisions
- Whether to build/ship now or after more UI polish.
