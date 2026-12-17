# Design

## Context

See the [proposal](proposal.md) for the motivation and the [plugin-update requirements](specs/plugin-update/spec.md) for the behavior. The constraints that shape the approach:

- `contributes.settings` accepts only `string`, `number`, `integer` and `boolean` values. Orca's plugin Settings page cannot hold a button.
- No plugin capability manages plugins. The local Orca CLI can: `plugin list` lists keys, versions and development folders. `plugin update <key>` moves a tag-based Git install to the newest `vX.Y.Z` tag, re-copies a folder install and leaves commit pins in place. An update that asks for more access fails with `approval_required` (exit code 3) and leaves the running version in place. Approval needs `--approve <fingerprint>`.
- The worker already runs the Orca CLI with `--environment local --json` for agent commands (`src/orca-chat.ts`) and runs `git` through the shared runner (`src/disk-io.ts`).
- An update replaces the plugin's files, so Orca restarts the worker and reloads the panel. A request in flight may never be answered.
- Until this change, the repository's newest tag was `v1.1.0`, while `main` had shipped up to `1.3.4`.

## Goals / Non-Goals

**Goals:**

- Show the version from the running plugin's own manifest and the newest version tag from its repository with a single tag query, without credentials.
- Run the update through Orca so Orca keeps control of files, integrity checks and approval.
- Keep every user-visible outcome correct across the worker restart an update causes.

**Non-Goals:**

- Approving new access, picking a specific older version, or rolling back from the panel.
- Release notes inside the panel. The card links to the tag page only for GitHub-hosted repositories.
- Catalog installs. If OpenSpec Pilot is later listed in a catalog, the Git version stays informative and **Update** still delegates to Orca.
- A command palette entry or status bar item. Either would add a contribution that needs fresh approval.

## Decisions

1. **The version card lives in the panel. Settings holds only the switch.** A header button shows `v<installed>`, or `v<installed> → v<git>` with an accent tone when Git is ahead. It toggles a version card, the same way **Spend** toggles its table. Orca remembers whether the card is open between panel runs, and a reported outcome opens it. The card shows the installed version, the Git version and the check time, plus **Check now**, **Update to v<git>**, a GitHub tag link and the last outcome. `checkForUpdates` (boolean, default `true`) sits in Orca Settings.
   *Alternatives:* a boolean in Settings that triggers an update when switched on and resets itself. It would act on a settings change without showing the outcome, and a reset switch misleads the user. A palette command needs approval for a new contribution.

2. **The installed version comes from the bundled manifest.** The worker imports `../orca-plugin.json` the same way the catalogs import JSON (`with { type: 'json' }`) and reads `version` and `repository`. The manifest belongs to the code that is actually running.
   *Alternative:* the version from `plugin list`. That depends on the CLI and is ambiguous when a development copy and an installed copy coexist.

3. **The Git version comes from one read-only tag query.** The command is `git -c credential.helper= -c protocol.allow=never -c protocol.https.allow=always -c protocol.ssh.allow=always ls-remote --tags --refs -- <repository> 'refs/tags/v*'`. It runs in the user's home directory, so no workspace Git configuration can redirect it. Prompts are disabled (`GIT_TERMINAL_PROMPT=0`, empty `GIT_ASKPASS` and `SSH_ASKPASS`, `GIT_SSH_COMMAND='ssh -o BatchMode=yes'`) and the time limit is 10 seconds. Developers often rewrite GitHub addresses to SSH in their global Git configuration, so SSH stays allowed: in batch mode it uses keys the agent already holds and fails instead of asking for a passphrase or a host key. Every other transport is refused. Only an `https` URL without user information is used. Only `^v(\d+)\.(\d+)\.(\d+)$` tags count, compared numerically, matching Orca's own notion of a version tag. The runner gains an optional `env` in `RunOptions`.
   *Alternatives:* the GitHub API through `gh` works only on GitHub and needs authentication. `plugin update` has no dry-run.

4. **Check results are kept in plugin storage.** `plugin-update:check` holds `{ at, latest, failed }`. A `plugin.version` request triggers an automatic check only when `checkForUpdates` is on and the last success is more than 24 hours old, or the last failure more than one hour old. `{ fresh: true }` from **Check now** always checks. Concurrent checks share one promise.

5. **The update starts on request and reports through a storage record.** `plugin.update` validates the preconditions and stores `plugin-update:pending = { from, to, key, startedAt, reported }`. It answers `{ started: true }` and then runs `<orca> plugin update <key> --environment local --json` with a 10-minute limit, reading JSON from standard output even on a non-zero exit. The outcome goes into `plugin-update:outcome`, the pending record is removed and the worker posts `plugin.version.changed`. A success keeps the record, marked as done, because the panel reloads with the restarted worker. The old worker shows the success once from memory, and the new worker reports it again from the record. When a worker starts, it compares its manifest version with `pending.from`. A changed version records `updated from → to`, removes the record and posts `plugin.version.changed`, so a panel that outlived the restart reads the version again. With an unchanged version, a record younger than the 10-minute update limit means Orca may still be updating. The card then offers no update and explains why, but messages are not held back. An older record is reported once as unfinished with the manual command. It stays, marked as reported, so a later restart with a new version still reports the update. Records older than 24 hours are dropped. The last check is also kept in memory, so a storage failure neither hides **Check now**'s result nor lifts the daily limit. A result appears in the card once and is then cleared. The plugin never passes `--approve`. On `approval_required` the card shows `orca plugin update <key>` in a copyable code view. In a terminal, Orca itself lists the requested access and the exact approval command.

6. **Guards before the CLI runs.** The key comes from `plugin list`: an entry whose key ends in `.openspec-pilot` and matches `^[A-Za-z0-9][A-Za-z0-9-]*\.openspec-pilot$`. **Update** is offered only for exactly one such entry that is not a development folder, and only while Git is ahead. The worker refuses while an update is starting or running, or a `message.send` is in flight. `message.send` refuses only once the CLI runs, not during the checks before it. While an update runs, the panel reads the version again every 30 seconds. The panel disables the button while `sending` is set. Everything passed to the CLI is fixed text or the validated key. No user text reaches it.

7. **CI tags releases.** `scripts/release-tag.sh` reads the manifest version and exits successfully if `v<version>` exists. Otherwise it creates and pushes the annotated tag; `--dry-run` only reports. A workflow runs it with `contents: write` when the CI workflow completes successfully for a push to `main`. It checks out exactly the commit CI checked, so a commit that fails the privacy scan is never tagged, and each version bump on `main` receives the tag Orca installs.
   *Alternative:* tagging by hand. That is how `v1.2.0`–`v1.3.4` went missing.

## Risks / Trade-offs

- [Orca may refuse `plugin update` or `plugin list` from a plugin worker, or the plugin service may be unavailable] → the card shows Orca's message and the manual command. End-to-end behavior is checked on desktop Orca before archive (task 5.2).
- [The worker restart may stop the CLI client mid-update] → Orca performs the update in its own process. If no result arrives, the pending record turns into an "unfinished, check Orca" notice instead of a false success.
- [Contacting the Git host reveals the user's IP address and the plugin's use] → one request a day at most, an off switch in Settings, and a README note naming the request.
- [A fork keeps the upstream `repository` in its manifest] → the Git version follows the manifest address, which the README states. Orca still updates from the actual install source.
- [A newer version needs a newer Orca] → Orca refuses the update and the card shows its message verbatim.
- [Users on versions before `1.6.0` have no button] → the README and release notes tell them to run `orca plugin update` once by hand.

## Migration Plan

1. Before merging, push the missing tags to the `main` merge commits that carry each version (done with `gh api` while applying this change). Afterwards `git ls-remote --tags origin` lists all of them.

   | Tag | Commit |
   |---|---|
   | `v1.2.0` | `96c1321` |
   | `v1.2.1` | `6417026` |
   | `v1.2.2` | `608ddba` |
   | `v1.2.3` | `07728f7` |
   | `v1.3.0` | `c346ffd` |
   | `v1.3.1` | `11669bb` |
   | `v1.3.2` | `bfe496e` |
   | `v1.3.3` | `b117b9d` |
   | `v1.3.4` | `7337cb6` |
   | `v1.5.0` | `5ed9d36` |

2. Merge with the manifest at `1.6.0` and the new setting. The release workflow tags `v1.6.0`. The manifest requests no new capability, so updates from earlier versions keep their approval.
3. Rollback: `orca plugin install <owner>/<repo>@v1.5.0`. The stored check and result records are ignored by earlier versions.

## Open Questions

- Does `plugin list --json` expose the install source? If it does, the tag query could follow the actual source instead of the manifest address. Decision 3 holds either way.
- Resolved from the Orca 1.4.309 CLI source while applying: with `--json`, errors go to standard output as `{ ok: false, error: { code, message, data } }` and success as `{ ok: true, result }`, so the worker reads standard output on a non-zero exit. Output that cannot be parsed is still reported as an unconfirmed update with the manual command. Simulated responses in tests cover both.
