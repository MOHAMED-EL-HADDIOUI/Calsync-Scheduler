# CalSync desktop shell

This directory contains the **Electron desktop-shell configuration** for CalSync. It intentionally loads the deployed CalSync web application in a secure native window rather than duplicating the Express/tRPC server or managed database locally. The application therefore retains the web product’s authenticated scheduling flow, managed persistence, and last-schedule browser cache.

## Current handoff state

The configuration has been prepared but no desktop packages have been built or launched, because no local project folder is currently bound. Build and launch verification must occur on the target computer after its folder is connected through Manus Desktop.

| Requirement | Prepared behavior | Verification status |
|---|---|---|
| Native window | 1440×920 initial workspace with 980×680 minimum size and platform-native controls | Deferred to bound computer |
| Application icon | `assets/icon.png` placeholder path, used only when an approved icon is supplied | Asset pending |
| External links | Open in the system browser instead of a privileged Electron window | Deferred to bound computer |
| Security | Isolated renderer, sandbox, disabled Node integration, minimal preload bridge | Code review complete |
| Offline-friendly launch | Uses the deployed web application, whose browser cache retains the last schedule after a prior successful load | Runtime verification deferred |

## Build workflow after a folder is bound

First replace `YOUR-CALSYNC-DOMAIN.manus.space` in `main.cjs` with the published CalSync URL, add an approved `assets/icon.png`, and install the packaging dependencies in this directory:

```bash
pnpm add -D electron electron-builder
pnpm dev
pnpm dist
```

The development command can instead point to a preview or published workspace through `CALSYNC_DESKTOP_URL`. The `dist` command is expected to create an OS-specific installer under `electron/release/`. Installation, first-run authentication, native window behavior, external-link handling, and an offline relaunch after a cached schedule must be tested on the bound local machine before marking native desktop delivery complete.
