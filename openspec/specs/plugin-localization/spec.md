# plugin-localization Specification

## Purpose

Provides automatic UI localization for OpenSpec Pilot driven by Orca's UI locale (`env.locale`), supporting English and Russian with an extensible catalog, human-readable localized tooltips and hints, hybrid Russian OpenSpec terminology, and English-invariant agent prompts and pointers.

## Requirements

### Requirement: Automatic Orca locale resolution
The system SHALL resolve the active UI locale automatically from Orca's `env.locale` BCP-47 tag without requiring a plugin language setting, mapping Russian tags (`ru` and `ru-*`, case-insensitive) to Russian (`ru`), falling back to English (`en`) for all unsupported or missing tags, and structuring the locale catalog so additional locales can be registered without rewriting UI components.

#### Scenario: Russian Orca locale selects Russian UI
- **WHEN** Orca mounts the panel with `env.locale` set to `ru` or `ru-RU`
- **THEN** the panel and its worker requests resolve the active locale to `ru` and render Russian UI copy on the first paint

#### Scenario: Unsupported locale falls back to English
- **WHEN** Orca mounts the panel with `env.locale` set to `de-DE` or an empty string
- **THEN** the panel and worker fall back to `en` and render complete English UI copy without missing keys

#### Scenario: Direct worker request omits locale
- **WHEN** a worker request handler is invoked without an explicit `locale` field
- **THEN** the worker defaults to `en` so existing callers and tests remain backward-compatible

### Requirement: End-to-end UI and worker message localization
The system SHALL localize all user-facing panel chrome and worker-generated messages in the resolved locale—including stages, tabs, statuses, composer copy, empty states, spend summaries with locale-appropriate pluralization and synthetic keys, procedure labels, disabled reasons, preflight hints, checkpoints, sealed notices, config problems, and delivery notices—while preserving raw external CLI diagnostics such as `openspec validate` messages verbatim.

#### Scenario: Worker-generated checkpoints and notices render in Russian
- **WHEN** the active locale is `ru` and the workspace has an uncovered requirement checkpoint, a `board.json` validation problem, and a confirmed chat send
- **THEN** the worker returns Russian checkpoint titles and details, Russian configuration problem text, and a Russian delivery confirmation notice

#### Scenario: External OpenSpec validation message is preserved inside localized chrome
- **WHEN** the active locale is `ru` and `openspec validate --strict` returns an `ERROR` issue with an English CLI message
- **THEN** the checkpoint displays a Russian title and localized action buttons/tooltips while preserving the CLI's raw issue path and message verbatim

#### Scenario: Russian pluralization and synthetic spend labels
- **WHEN** the active locale is `ru` and the panel renders task counts or agent spend summaries containing `unknown` or `no task` rows
- **THEN** Russian plural forms match Russian grammar (`1 запуск`, `2 запуска`, `5 запусков`) and synthetic spend keys render in Russian rather than raw English keys

#### Scenario: Superpowers conflict hides duplicate disabled reason in every locale
- **WHEN** the active locale is `ru` and a Superpowers conflict blocks guided procedures
- **THEN** the panel shows the localized Superpowers warning callout without duplicating the localized Superpowers block reason line beneath the action buttons

### Requirement: Human-readable localized tooltips and hints
The system SHALL display concise, human-readable tooltips and inline hints in the resolved locale on stage action buttons, inspector buttons, icon controls, and disabled controls that explain what the action does or why it is blocked, rather than displaying only a raw command preview string.

#### Scenario: Stage action tooltip explains the procedure in Russian
- **WHEN** the active locale is `ru` and an `Explore decisions` or `Draft full plan` button is enabled
- **THEN** its button tooltip describes in Russian what that workflow step will do instead of showing `Preview /openspec-...`

#### Scenario: Disabled action tooltip explains the blocking reason in the active locale
- **WHEN** a stage action or inspector button is disabled because of a validation error, Superpowers conflict, uncommitted parallel plan, or busy terminal
- **THEN** its tooltip displays the localized blocking reason in the active locale

### Requirement: Hybrid Russian OpenSpec terminology
In Russian UI (`ru`), the system SHALL translate workflow stages compactly for the five-column stepper, buttons, tabs, status badges, checkpoints, hints, and task package metadata prefixes (`Покрывает:`, `Файлы:`, `Зависит от:`), while keeping OpenSpec and Git syntax tokens (`proposal`, `specs`, `design`, `tasks`, `ADDED`, `MODIFIED`, `REMOVED`, `RENAMED`, `PR/MR`, `OpenSpec`, `Superpowers`) in English.

#### Scenario: Active Russian task card preserves OpenSpec syntax tokens
- **WHEN** the active locale is `ru` and the panel renders an active change with artifacts, delta requirements, and a task package declaring `Covers:`, `Files:`, and `Depends on:`
- **THEN** delta badges keep `ADDED`/`MODIFIED`/`REMOVED`/`RENAMED`, and task package metadata renders Russian prefixes (`Покрывает:`, `Файлы:`, `Зависит от:`)

### Requirement: Russian names for planning documents
In Russian UI (`ru`), the planning document icons SHALL name the standard documents in Russian, while every file name in their tooltips stays as written.

#### Scenario: Planning documents carry Russian names and English file names
- **WHEN** the active locale is `ru` and the panel renders the document icons of an active change
- **THEN** the standard documents are named `Описание`, `Требования`, `Решения` and `Задачи`, and an artifact of a custom schema keeps its own id
- **AND** each tooltip keeps the file name as written, such as `proposal.md`

### Requirement: English-invariant agent prompts and pointers
The system SHALL keep all guided procedure commands, built-in prompts (`DEFAULT_PROCEDURES`, `ORCA_OPENSPEC_*_PROMPT`, `translateOpsx`), and `"To chat ↗"` artifact context prefixes (`Regarding openspec/...: `) in English regardless of the active UI locale, while preserving user-typed notes verbatim in any language.

#### Scenario: Russian UI still sends English command with Russian user note
- **WHEN** the active locale is `ru` and the user triggers `Explore decisions` with a Russian note in the composer
- **THEN** the preview and delivered message contain the English OpenSpec command/prompt followed by the user's Russian note verbatim
