# Stagebook Desktop Edition (Electron — macOS & Windows)

Cross-platform desktop wrapper following [docs/desktop-app-plan.md](../../docs/desktop-app-plan.md). Reuses Stagebook's offline HTML build inside Chromium with strict `contextIsolation: true`, `sandbox: true`, and `nodeIntegration: false`, communicating through the shared `window.StagebookDesktop` adapter ([src/desktop-bridge.js](../../src/desktop-bridge.js)).

## Architecture

- **`main.cjs`**: Serves `Stagebook.html` over an isolated offline `stagebook://app/` protocol (persistent `localStorage` & `IndexedDB`, zero network runtime), blocks remote navigation, opens external links in the OS browser, manages native menus, recent productions, window state, and unsaved-changes close prompts.
- **`preload.cjs`**: Exposes only the narrow `window.StagebookDesktop` IPC bridge via `contextBridge`.
- **`fs-service.cjs`**: Isolated filesystem registry with canonical root checks, symlink & path-traversal protection, atomic writes, recent-projects persistence, and **Managed App Storage** (`<userData>/Library/` by default, with customizable storage location + migration, recursive storage statistics, backup pruning, and orphan deletion; unit-tested in `tests/desktop.test.cjs` under plain Node.js).
- **`lan-room.cjs` & `git-sync.cjs`**: Built-in LAN Rehearsal Room server (zero-dependency Node `http` + Range 206 media streaming + SSE live follow + 4-digit PIN auth) and safe `git` CLI repository sync (`status`, `init`, `pull --ff-only`, `commitAndPush`), unit-tested in `tests/lan-sync.test.cjs` and `tests/git-sync.test.cjs`.
- **`forge.config.cjs`**: Electron Forge packaging configuration for macOS (`.dmg` / `.zip`) and Windows (Squirrel installer / `.zip`).

## Development & Packaging

Prerequisites: Python 3.10+ and Node.js 20+ with `npm`.

```sh
# 1. Build the offline Stagebook HTML editor from the repo root
python3 build.py

# 2. Install Electron & Electron Forge dependencies
cd desktop/electron
npm install

# 3. Run in development
npm start

# 4. Build distributable installers (macOS .dmg/.zip or Windows installer/.zip)
npm run make
```

## Notes

- Public macOS distribution requires Apple Developer ID signing and notarization; public Windows distribution should be Authenticode-signed.
- Generated `out/` and staged `app-web/` files are local build outputs; keep corresponding GPL-3.0-only source archives alongside public installers.
