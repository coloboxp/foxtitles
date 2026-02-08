# Assets

## Installer Icon

By default, the clickable installer app (`Install Foxtitles.app`) uses the same icon as the main app:

- `assets/foxtitles.icns`

If you want a *different* icon for the installer, place an `.icns` file at:

- `assets/installer.icns`

Then run:

```bash
./scripts/package_release.sh
```

Optional override:

```bash
INSTALLER_ICON=/absolute/path/to/icon.icns ./scripts/package_release.sh
```
