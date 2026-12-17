# branch-merge-requests Specification

## Purpose

Discovers open, merged, and closed pull or merge requests for the current workspace branch out of the box across GitHub (`gh`) and GitLab (`glab`), while preserving configurable ticket-based search and explicit opt-out in `openspec/board.json`.

## Requirements

### Requirement: Zero-config branch pull and merge request lookup
When `openspec/board.json` is absent or does not disable pull request tracking, the system SHALL detect the repository's hosting provider from `git remote` and query open, merged, and closed pull/merge requests for the focused workspace's non-default branch via `gh` (for GitHub and GitHub Enterprise remotes) or `glab` (for GitLab and self-hosted GitLab remotes).

#### Scenario: GitHub branch pull request lookup without board.json
- **WHEN** `openspec/board.json` is absent, `origin` points to `github.com`, and the workspace is on branch `feat/proj-42`
- **THEN** the worker queries `gh pr list --head feat/proj-42` and renders any matching open, draft, merged, or closed pull requests on the task view

#### Scenario: Self-hosted GitLab merge request lookup without board.json
- **WHEN** `openspec/board.json` is absent, `origin` points to `git@git.example.com:team/service.git`, and the workspace is on branch `feat/proj-42`
- **THEN** the worker queries `glab mr list --source-branch feat/proj-42` and normalizes `opened`, `merged`, and `closed` merge requests into the panel's pull request model

#### Scenario: Default base branches skip automatic branch lookup
- **WHEN** automatic branch lookup is active and the focused workspace is on `main`, `master`, `develop`, `trunk`, or detached `HEAD`
- **THEN** the worker runs neither `gh pr list` nor `glab mr list` for that branch

### Requirement: Explicit pull request configuration and opt-out
The system SHALL support `pullRequests: true` (default automatic branch lookup), `pullRequests: false` in `openspec/board.json` to disable all `gh` and `glab` calls, `{ "provider": "gitlab" }` for explicit GitLab branch lookup, and `pullRequests` object rules (`provider`, `owner` for GitHub, optional `search` defaulting to `{ticket}`) to look up pull or merge requests by ticket key.

#### Scenario: Disabling pull request lookup in board.json
- **WHEN** `openspec/board.json` sets `"pullRequests": false`
- **THEN** the worker invokes neither `gh` nor `glab` and renders no pull request status

#### Scenario: Graceful degradation when CLI is unavailable in auto mode
- **WHEN** zero-config branch lookup runs on a machine where `gh` or `glab` is not installed or not authenticated
- **THEN** the worker caches the failure window and the panel shows no pull request tab, without blocking workflow stages
