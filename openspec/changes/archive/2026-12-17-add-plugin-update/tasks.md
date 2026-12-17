# Tasks

## 1. Release tags
Covers: plugin-update/Installed and Git version display
Files: scripts/release-tag.sh, .github/workflows/release-tag.yml, README.md
Depends on: none

- [x] 1.1 Add `scripts/release-tag.sh`, which reads the manifest version, skips an existing `v<version>` tag and otherwise creates and pushes an annotated tag, with a `--dry-run` that only reports. Verify on a temporary clone with a local bare remote that `--dry-run` reports the tag it would create, a real run creates and pushes an annotated tag, a second run reports nothing to do, and a lower or malformed version fails.
- [x] 1.2 Add `.github/workflows/release-tag.yml`, which runs the script on pushes to `main` with `contents: write` and a full-history checkout. Verify the workflow's YAML parses and that the step runs the same command as the dry-run. Add a "Releasing" note to the Develop section of `README.md` and check it against the script's options.

## 2. Version model and Git check in the worker
Covers: plugin-update/Installed and Git version display, plugin-update/Update availability check
Files: src/plugin-update.ts, src/plugin-update.test.ts, src/pull-requests.ts, src/disk-io.ts, src/disk-io.test.ts, src/protocol.ts, src/handlers.ts, src/worker.test.ts, orca-plugin.json, src/i18n/en.json, src/i18n/ru.json
Depends on: none

- [x] 2.1 Add version parsing, numeric comparison, tag-list parsing and repository URL checks to `src/plugin-update.ts`. Verify with unit tests for `v1.10.0` against `v1.9.0`, the ignored `v1.5.0-beta.1`, `latest` and `1.6.0` tags, an empty tag list, and refused `http`, `ssh` and credential-bearing URLs.
- [x] 2.2 Add an optional `env` to `RunOptions` and pass it through the disk runner. Run the tag query from the home directory with prompts and credential helpers disabled and a 10-second limit. Verify in `src/disk-io.test.ts` that the environment reaches the child process, and in unit tests that the exact arguments are used.
- [x] 2.3 Add the `plugin.version` request and the `plugin.version.changed` event to `src/protocol.ts`. Implement the stored check (24 hours after success, one hour after failure, `fresh` overriding the setting, shared in-flight checks) in `src/handlers.ts`. Verify with worker tests that the setting being off makes no `git` call, a same-day reopen reuses the result, an unreachable host gives a reason and **Check now** always checks.
- [x] 2.4 Add the `checkForUpdates` setting and bump the manifest to `1.6.0` (first planned as `1.5.0`, which another change took) without new capabilities. Add every new string to both catalogs. Verify with `orca plugin validate .`, `orca plugin inspect .` (unchanged capability list) and the catalog parity test.

## 3. Update through the local Orca CLI
Covers: plugin-update/User-initiated update through Orca, plugin-update/New access approved only by the user, plugin-update/Update offered only for a Git release installation
Files: src/plugin-update.ts, src/plugin-update.test.ts, src/protocol.ts, src/handlers.ts, src/worker.test.ts, src/i18n/en.json, src/i18n/ru.json, AGENTS.md
Depends on: 2

- [x] 3.1 Find the plugin key and the kind of installation from `plugin list --environment local --json` and validate the key. Verify with worker tests using simulated CLI output for a single Git install, a development folder only, a development folder plus an installed copy, an invalid key and an unavailable CLI.
- [x] 3.2 Add the `plugin.update` request: guards for one update at a time and no delivery in flight, the pending record, the CLI call reading JSON from a non-zero exit, and the result record and event. Verify with worker tests for `updated`, an unchanged or pinned answer, `approval_required`, `git_auth_failed`, a timeout, unparseable output, a repeated press, a press during `message.send`, a message submitted during an update, and assert that no CLI call ever contains `--approve`.
- [x] 3.3 Report the outcome after a worker restart: a changed manifest version produces a one-time "updated from → to", and a stale pending record with an unchanged version produces "unfinished". Verify with worker tests that restart a mounted worker over the same storage.
- [x] 3.4 Extend the worker rule in `AGENTS.md`: the worker never writes a file, and plugin updates are Orca's work, requested through the CLI only on the user's press. Verify the wording matches decisions 5 and 6 in `design.md`.

## 4. Version button and card in the panel
Covers: plugin-update/Installed and Git version display, plugin-update/Update availability check, plugin-update/User-initiated update through Orca, plugin-update/New access approved only by the user, plugin-update/Update offered only for a Git release installation
Files: src/panel.tsx, src/panel.test.tsx, src/panel.check.ts, src/i18n/en.json, src/i18n/ru.json, README.md
Depends on: 2, 3

- [x] 4.1 Add the header version button and the version card with **Check now**, **Update to v…**, the GitHub tag link, the copyable approval command and the outcome line. Disable **Update** while `sending` or an update is running. Verify with panel tests in English and Russian for an update available, up to date, Git behind, check off, check failed, a development folder, approval required, a successful update after reload, and no focused workspace.
- [x] 4.2 Add `updateAvailable`, `updateNeedsApproval` and `upToDate` scenarios to `src/panel.check.ts` and confirm with `orca plugin check .` that they render.
- [x] 4.3 Document the version card, the `checkForUpdates` setting, the daily tag request to the repository host, update through Orca, approval of new access and the one-time manual update from versions before `1.6.0` in `README.md`. Verify each statement against the panel tests.

## 5. Integrated verification and documentation review
Covers: plugin-update/Installed and Git version display, plugin-update/Update availability check, plugin-update/User-initiated update through Orca, plugin-update/New access approved only by the user, plugin-update/Update offered only for a Git release installation
Files: README.md, AGENTS.md, orca-plugin.json, src/**, scripts/release-tag.sh, .github/workflows/release-tag.yml, openspec/changes/add-plugin-update/**
Depends on: 1, 2, 3, 4

- [x] 5.1 Run TypeScript against `.orca/types/tsconfig.json`, `orca plugin types .`, `orca plugin validate .`, `orca plugin test .`, `orca plugin check .`, `scripts/check-no-private-refs.sh` and `openspec validate add-plugin-update --type change --strict`. Verify every check exits with status 0.
- [ ] 5.2 On desktop Orca, install an older tag as a test, then confirm that the card shows both versions, **Update** installs the newer tag, the panel reports the update once after reload and an access increase stops at approval. Record the actual JSON from `plugin list` and `plugin update` and resolve the open questions in `design.md`, or record why they remain open.
  Not done at archive time. The change was archived on the owner's decision with this check open; it stays on the pull request's checklist as a check before merging.
- [x] 5.3 As coordinator, review `README.md`, `AGENTS.md`, the manifest description and setting, the panel check scenarios and the spec delta against the integrated diff. Check local links, CLI examples and the documented network request. Record any updates, or why none were needed.

## Workflow follow-up

- Before merging, check that the `v1.2.0`–`v1.3.4` and `v1.5.0` tags listed in the migration plan in `design.md` exist on the remote.
- After acceptance, archive `add-plugin-update`, then run `openspec validate --all --strict` and `openspec validate --archived` before opening the pull request.
- After merging, confirm that the release workflow created `v1.6.0`.

## Verification scope

The local checks cover TypeScript, the manifest, the worker and panel tests (203 after merging the updated `main`), all panel check scenarios including `updateAvailable`, `updateNeedsApproval` and `upToDate`, strict OpenSpec validation and the repository privacy scan. They ran on a headless Orca runtime with the Orca 1.4.309 plugin test kit. The worker-level tests for groups 2 and 3 live in `src/plugin-update.test.ts`, which mounts both the update module and the full worker. `src/worker.test.ts` is unchanged.

The tag query was run once against the real repository and returned its newest tag. A missing repository and an `http` address failed without prompting. During `orca plugin check`, logging stand-ins for `git` and the Orca CLI showed that the scenarios no longer reach the real worker's network calls. The release script ran against a local bare remote only.

An independent code review of the integrated diff found no way for untrusted text to reach a CLI argument and no path that approves access. It did find restart and storage gaps, which were fixed and covered by tests: a success shown only by the old panel, a second update after a restart, a panel stuck in "updating", repeated checks when storage fails, SSH-rewritten GitHub addresses, release tags on commits that failed CI, and a SIGPIPE in the release script.

The `plugin list` and `plugin update` JSON shapes come from the Orca 1.4.309 CLI source, because the plugin service is not available on this runtime. Installing, updating, reloading and stopping at approval on desktop Orca (task 5.2) remain to be checked there.
