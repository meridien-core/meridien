# Releasing Meridien Core

Releases are built and published by the `Release` GitHub Actions workflow
(`.github/workflows/release.yml`). It runs on a `windows-latest` runner and
produces:

- `Meridien-Core-<version>-windows-amd64-setup.exe` — NSIS installer
  (per-user install, no administrator prompt).
- `Meridien-Core-<version>-windows-amd64-portable.exe` — standalone executable.
- `SHA256SUMS.txt` — SHA-256 checksums for both files.

The installer bundles the WebView2 download bootstrapper; current Windows 10/11
machines normally already have the WebView2 runtime installed.

## Cutting a release

1. Make sure `main` is green in CI and run the manual smoke pass in
   [SMOKE_TEST.md](SMOKE_TEST.md).
2. Optionally update the development version `0.1.0` in `wails.json` and
   `app.go` (the release workflow overrides both from the tag).
3. Tag and push:

   ```bash
   git tag -a v0.1.0 -m "Meridien Core v0.1.0"
   git push origin v0.1.0
   ```

4. The workflow computes the version from the tag, builds the frontend, embeds
   it into the Go binary, generates the NSIS installer, and creates a published
   GitHub Release with auto-generated notes and the assets above.

Pushing the tag is the source of truth: if the tag is `v0.2.0`, the app version,
Windows file metadata and asset names all become `0.2.0`.

## Manual workflow run

Running the workflow from **Actions → Release → Run workflow** builds and
uploads the same artifacts to the workflow run without creating a GitHub
Release. It uses the `productVersion` in `wails.json` as the version.

## Building the installer locally on Windows

Prerequisites: Go 1.26+, Node.js 20+, Wails v2.17.4, and NSIS (`makensis` on
`PATH`; for example `choco install nsis`).

```powershell
cd frontend
npm ci
cd ..
go install github.com/wailsapp/wails/v2/cmd/wails@v2.17.4

wails build -clean -platform windows/amd64 -nsis -installscope user `
  -trimpath -webview2 download `
  -ldflags "-s -w -X main.appVersion=0.1.0"
```

Outputs land in `build/bin/`:

- `meridien-core.exe`
- the generated `*-amd64-installer.exe`

## Code signing

Installers are currently unsigned, so Windows SmartScreen may show an
"unknown publisher" warning. To remove it, add a code-signing certificate and
`signtool` steps to the workflow (and the `#!finalize` / `#!uninstfinalize`
hooks in `build/windows/installer/project.nsi`). Keep certificate material in
GitHub Actions secrets, never in the repository.
