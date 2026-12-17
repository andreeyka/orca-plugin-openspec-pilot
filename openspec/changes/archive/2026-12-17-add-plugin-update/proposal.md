# Proposal

## Why

Users cannot see which OpenSpec Pilot version is installed or whether a newer release exists. Updating means finding the plugin key and running `orca plugin update` by hand. Orca's plugin settings take only typed values, so a button cannot go there. Orca updates a Git install to the newest `vX.Y.Z` tag, but releases `1.2.0`–`1.3.4` were never tagged, so Git installs stayed on `v1.1.0`.

## What Changes

- Show the installed plugin version and the newest version tag on the plugin's Git repository in the panel, whether or not a workspace is focused. A header button names the installed version, adds the newer one when it exists and opens a version card.
- Check the repository's version tags read-only: automatically at most once a day while the new `checkForUpdates` setting is on, and whenever the user presses **Check now**.
- Add an **Update** button that asks the local Orca to update this plugin and reports the outcome. It appears only for a single Git installation with a newer tag. The plugin never approves new access: when the new version asks for more, it explains how to review and approve the update in Orca.
- Tag every release: CI creates the missing `v<version>` tag for the manifest version on `main`. The missing `v1.2.0`–`v1.3.4` and `v1.5.0` tags were added once by hand.
- Add the `checkForUpdates` setting (on by default) and release the feature as version `1.6.0`, because `1.4.x` and `1.5.0` were taken by other changes.4.0` is already taken. The manifest asks for no new capability, so an update keeps its approval.

## Capabilities

### New Capabilities

- `plugin-update`: Installed and Git version display, the update availability check and its setting, a user-initiated update through the local Orca, and keeping approval of new access with the user.

### Modified Capabilities

None. New panel text follows the existing `plugin-localization` requirements. Orca's own update diagnostics count as external CLI messages and stay verbatim.

## Impact

Affects the worker (a new update module, `src/handlers.ts`, the process runner in `src/disk-io.ts` and `src/pull-requests.ts`), the panel–worker contract in `src/protocol.ts`, the panel header and a new version card in `src/panel.tsx`, the English and Russian catalogs, tests, panel check scenarios, `orca-plugin.json`, a new CI workflow and its script, `README.md` and `AGENTS.md`.

The worker gains two new process calls: `git ls-remote` against the manifest's repository URL and `plugin list` / `plugin update` through the local Orca CLI. Orca, not the worker, writes the updated plugin files. The worker still never writes repository files. The change adds no runtime dependency and no build step.
