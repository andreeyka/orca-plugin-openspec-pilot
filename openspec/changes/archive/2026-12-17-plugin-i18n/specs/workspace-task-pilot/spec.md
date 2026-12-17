# Spec Delta

## MODIFIED Requirements

### Requirement: Five-stage workflow progression
The system SHALL derive the current workflow stage (`start`, `build-plan`, `review-plan`, `apply`, or `verify-finish`) from the OpenSpec artifact graph, strict validation state, task completion counts, archive status, and pull/merge request state, exposing stage-appropriate procedure buttons with labels and human-readable tooltips in the active UI locale.

#### Scenario: Partial planning artifacts expose next-artifact continuation
- **WHEN** `proposal.md` is complete while `specs` or `design` is the next ready artifact in the change's schema
- **THEN** the panel marks `build-plan` active and offers creating the next ready artifact alongside `Explore` and fast-forward options

#### Scenario: Validation error holds the pre-code gate
- **WHEN** all required planning artifacts exist with zero completed tasks, and `openspec validate --strict` reports an `ERROR` issue
- **THEN** the panel marks `review-plan` active, disables `Apply` with the localized validation reason, and promotes plan reconciliation (`update`) as the primary action

#### Scenario: Workspace and action hierarchy
- **WHEN** the panel shows an active OpenSpec workspace in English (`en`)
- **THEN** it shows the workspace name above a smaller branch label when available, followed by five progress segments labeled `Start`, `Build plan`, `Review plan`, `Implement` and `Verify & MR`
- **AND** completed stages are marked, the current stage is emphasized and its action buttons occupy a separate card with human-readable tooltips

#### Scenario: Five-stage progression in Russian locale
- **WHEN** the panel shows an active OpenSpec workspace with `env.locale` set to `ru-RU`
- **THEN** the five progress segments render compact Russian stage labels (`Старт`, `План`, `Ревью`, `Реализация`, `Проверка и MR`) and the actions card displays Russian heading, button labels, and explanatory tooltips

### Requirement: Cross-agent procedure command translation
The system SHALL translate canonical `/opsx:<command>` references in the guided instruction for the selected provider while keeping built-in commands and prompts in English across all UI locales, preserve user notes as literal text and reject control characters in commands and terminal input with localized refusal messages. Native chat notes may include line feeds.

#### Scenario: Translating a procedure across Claude and Codex terminals
- **WHEN** the `continue` procedure is triggered for change `proj-42`
- **THEN** the worker sends `/openspec-continue-change proj-42` to a Claude terminal, `$openspec-continue-change proj-42` to a Codex terminal, and a natural-language skill prompt to agents without slash skill syntax

#### Scenario: Provider change while drafting
- **WHEN** the user changes from Codex to Pi or Kimi with a guided draft open
- **THEN** the preview uses the new agent's skill prefix and retains the typed note verbatim apart from outer whitespace

#### Scenario: Multiline input
- **WHEN** a user adds two lines to a guided instruction
- **THEN** the native chat receives one message with both lines and a terminal destination refuses the input with a localized error before typing anything

#### Scenario: English command preserved under Russian UI locale
- **WHEN** `env.locale` is `ru-RU` and the user prepares a guided procedure with a Russian note
- **THEN** the translated command remains in English for the selected provider while the refusal and preview UI chrome render in Russian
