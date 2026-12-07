# Stagebook macOS Native Edition (Swift + WKWebView)

A lightweight native macOS application shell that embeds Stagebook's offline HTML editor inside `WKWebView` using a custom `stagebook://app/` offline scheme, native macOS file dialogs, recent-productions tracking, and unsaved-changes close protection.

## Requirements

- macOS 12.0+ with Apple Command Line Tools (`swiftc`, `sips`, `iconutil`, `codesign`, `hdiutil`)
- Python 3.10+

## Build

From the repository root:

```sh
python3 desktop/macos/build_macos.py --smoke-test
```

Outputs (gitignored under `desktop/macos/build/`):

- `desktop/macos/build/Stagebook.app` — double-clickable macOS application bundle (ad-hoc signed for local use)
- `desktop/macos/build/Stagebook-v<VERSION>-macOS-<arch>.dmg` — compressed drag-to-Applications disk image

Pass `--no-dmg` to skip disk-image creation, or `--skip-web-build` to reuse an existing `dist/Stagebook.html`.

## Features

- **Managed App Storage & Storage Manager (`⌥⌘L`)**: automatically stores productions, audio, rehearsal videos, and timestamped backups in `~/Library/Application Support/Stagebook/Library/` (standard `stagebook-library` v1 layout), with in-app disk usage breakdown, custom location migration (e.g. to iCloud Drive / Dropbox), backup pruning, orphan asset cleanup, ZIP merge import, and **Reveal App Storage in Finder**
- **Team Sync & LAN Rehearsal Room (`⌥⌘T`)**: built-in `Network.framework` HTTP + Range-streaming + SSE server lets phones, iPads, and lighting desks on the same rehearsal Wi-Fi scan a QR code to pull the latest production, stream MP3/MP4 directly, and follow the director's playhead in real time; also includes native Git / GitHub repository sync for async team edits
- **Native project folder open & save** via `NSOpenPanel` and the shared `window.StagebookDesktop` bridge (`src/desktop-bridge.js`)
- **Native ZIP / cast share export** via `NSSavePanel` with atomic writes
- **Open Recent** submenu and **Reveal Production Folder in Finder**
- **Unsaved changes guard** on window close and `⌘Q` with Save / Don't Save / Cancel
- **Drag-and-drop / Finder open** support for `.zip` production packages and folders
- **Persistent offline storage** (`localStorage` and `IndexedDB` recovery drafts) via the `stagebook://app/` origin
- **Zero external runtime dependencies** — small few-MB application bundle

## Notes & Public Distribution

- `WKWebView` uses macOS WebKit; verify WebM rehearsal-video playback and stage video recording on your target macOS version. For identical Chromium media/export parity across macOS and Windows, see [desktop/electron](../electron/README.md).
- Ad-hoc signing works for local testing and team pilots. Public macOS distribution without Gatekeeper prompts requires signing with your own Apple Developer ID and notarization (`notarytool`).
