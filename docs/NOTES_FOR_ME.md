# Foxtitles Release Notes (Builder)

This repo is optimized for motion designers using After Effects:

- Designers should not install Python, ffmpeg, or any dependencies.
- Designers install `Foxtitles.app` + `Foxtitles.jsx` and use the **Foxtitles -> Process** button.

## Target Platform

- Apple Silicon (arm64) only.
- macOS 14+ recommended.
- First run may download model weights (requires internet once).

## Release Build (Fresh)

1. Install ffmpeg (builder machine only):
   - `brew install ffmpeg`
2. Build the bundled app:
   - `./scripts/build_macos_app.sh`
3. Sanity check the packaged CLI (should not crash):
   - `dist/Foxtitles.app/Contents/MacOS/Foxtitles --cli --help`
4. Package the release zip:
   - `./scripts/package_release.sh`
   - output: `dist/Foxtitles-Release.zip`

## What To Share

- Share `dist/Foxtitles-Release.zip` with designers.

Designers run:
- `INSTALL.command` (inside the unzipped release folder)

It installs:
  - `~/Applications/Foxtitles.app`
- `~/Library/Application Support/Adobe/After Effects/<version>/Scripts/ScriptUI Panels/Foxtitles.jsx` (per-user)

## Gatekeeper Notes

- Unsigned apps distributed via zip are often quarantined.
- `INSTALL.command` clears `com.apple.quarantine` on the installed app to reduce friction.
- If users still see a block, they can allow it via:
  - System Settings -> Privacy & Security -> Open anyway

## Key Implementation Notes

- Foxtitles calls the bundled executable:
  - `Foxtitles.app/Contents/MacOS/Foxtitles --cli ...`
- MLX requires `mlx.metallib` at runtime.
  - `Foxtitles.spec` bundles it into the app (`datas=(...,"mlx/lib")`).

## Known Limitations

- Intel Macs not supported (MLX).
- Layer-backed source only works for footage layers that have an on-disk `source.file`.
  - For precomps/solids/etc, the user must use “Choose file...”.
