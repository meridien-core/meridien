# Releasing Meridien Core

Releases are built and published by the `Release` GitHub Actions workflow
(`.github/workflows/release.yml`). It builds on Windows and Ubuntu runners and
publishes:

- `Meridien-Core-windows-amd64-setup.exe` — NSIS installer
  (per-user install, no administrator prompt).
- `Meridien-Core-windows-amd64-portable.exe` — standalone executable.
- `Meridien-Core-linux-amd64.deb` — Ubuntu package for amd64 systems.
- `CHANGELOG.md` — release changelog snapshot.
- `SHA256SUMS.txt` — SHA-256 checksums for all release files.

Release notes are taken from the matching version section in
[CHANGELOG.md](../CHANGELOG.md). The workflow fails a tag release before building
if that section is missing.

Asset filenames intentionally do not include the version, so the website and
other links can use GitHub's stable latest-release redirect:

```text
https://github.com/meridien-core/meridien/releases/latest/download/<asset-name>
```

The Windows installer bundles the WebView2 download bootstrapper; current
Windows 10/11 machines normally already have the WebView2 runtime installed.

## Ubuntu package

The `.deb` is built on Ubuntu 24.04 with the WebKit2GTK 4.1 build tag and
installs:

- `/usr/bin/meridien-core`
- `/usr/share/applications/meridien-core.desktop`
- `/usr/share/icons/hicolor/512x512/apps/meridien-core.png`
- `/usr/share/doc/meridien-core/copyright`

It declares runtime dependencies on `libgtk-3-0` and `libwebkit2gtk-4.1-0`.
Download and install the latest release with:

```bash
curl -LO https://github.com/meridien-core/meridien/releases/latest/download/Meridien-Core-linux-amd64.deb
sudo apt install ./Meridien-Core-linux-amd64.deb
```

## Cutting a release

1. Update the development version in `wails.json`, `frontend/package.json`
   (and `frontend/package-lock.json`), and `app.go` to the release version
   (`X.Y.Z`). The release workflow also overrides the version from the tag.
2. Add the release entry to [CHANGELOG.md](../CHANGELOG.md) using a
   `## [X.Y.Z] - YYYY-MM-DD` heading and update the compare links at the bottom.
   Verify extraction locally:

   ```bash
   ./scripts/changelog-section.sh X.Y.Z
   ```

3. Run the manual smoke pass in [SMOKE_TEST.md](SMOKE_TEST.md) and update
   [SMOKE_TEST_REPORT.md](SMOKE_TEST_REPORT.md) with the date, commit/binary,
   results, and any untested gaps.
4. Run `./scripts/verify.sh`, commit the release changes, and push `main`.
   Wait for the `CI` workflow on that commit to finish green.
5. Tag and push the release:

   ```bash
   git tag -a vX.Y.Z -m "Meridien Core vX.Y.Z"
   git push origin vX.Y.Z
   ```

6. The workflow computes the version from the tag, validates and extracts the
   matching changelog section, builds the Windows app and NSIS installer,
   builds the Linux app and `.deb`, then publishes a GitHub Release containing
   the assets, checksums, `CHANGELOG.md`, and the extracted release notes.
7. Verify the published GitHub Release: notes match the changelog, all assets
   and checksums are present, and the tag points to the intended commit.

Pushing the tag is the source of truth: if the tag is `v0.3.0`, the app version,
Windows file metadata, and Linux package version all become `0.3.0`. Release
asset filenames stay versionless so `/releases/latest/download/...` links
remain stable across releases.

## Manual workflow run

Running the workflow from **Actions → Release → Run workflow** builds both
platforms and uploads their artifacts to the workflow run without creating a
GitHub Release or publishing notes. It uses the `productVersion` in `wails.json`
as the version.

## Building the Windows installer locally

Prerequisites: Go 1.26+, Node.js 20+, Wails v2.17.4, and NSIS (`makensis` on
`PATH`; for example `choco install nsis`).

```powershell
cd frontend
npm ci
cd ..
go install github.com/wailsapp/wails/v2/cmd/wails@v2.17.4

wails build -clean -platform windows/amd64 -nsis -installscope user `
  -trimpath -webview2 download `
  -ldflags "-s -w -X main.appVersion=0.3.0"
```

Outputs land in `build/bin/`:

- `meridien-core.exe`
- the generated `*-amd64-installer.exe`

## Building the Ubuntu package locally

Prerequisites on Ubuntu 24.04+: Go 1.26+, Node.js 20+, Wails v2.17.4,
`libgtk-3-dev`, `libwebkit2gtk-4.1-dev`, and `dpkg-deb` (part of `dpkg`).

```bash
sudo apt-get install -y libgtk-3-dev libwebkit2gtk-4.1-dev
cd frontend
npm ci
cd ..
go install github.com/wailsapp/wails/v2/cmd/wails@v2.17.4

wails build -clean -platform linux/amd64 -tags webkit2_41 \
  -trimpath -ldflags "-s -w -X main.appVersion=0.3.0"
./scripts/package-deb.sh 0.3.0
```

The local packaging script writes the versioned package to
`dist/Meridien-Core-<version>-linux-amd64.deb`. The release workflow renames it
to `Meridien-Core-linux-amd64.deb` before publishing.

## Code signing

Windows installers and Linux packages are currently unsigned. Windows
SmartScreen may therefore show an "unknown publisher" warning. To remove it,
add a code-signing certificate and `signtool` steps to the workflow (and the
`#!finalize` / `#!uninstfinalize` hooks in
`build/windows/installer/project.nsi`). Keep certificate material in GitHub
Actions secrets, never in the repository.
