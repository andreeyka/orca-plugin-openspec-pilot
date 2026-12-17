# Proposal

## Why

Orca's desktop interface is multilingual, while OpenSpec Pilot currently renders every label, status, review checkpoint, hint, and error in English only, and stage action tooltips expose only the raw command preview (`Preview /openspec-...`) instead of explaining what the action does. Supporting English and Russian automatically from Orca's UI locale — with clear, human-readable tooltips and hints in the active language — makes the workflow understandable in Russian-language Orca installations and establishes an extensible catalog for future locales.

## What Changes

- Introduce a zero-dependency, statically typed `src/i18n/` localization layer supporting English (`en`) and Russian (`ru`) with a locale registry structured for additional languages later.
- Resolve the active UI locale automatically from Orca's `env.locale` BCP-47 tag (`ru` / `ru-*` to Russian, all other tags falling back to English) without adding a separate language override setting.
- Translate all user-visible panel UI text (`src/panel.tsx`, `src/spend-format.ts`) and worker-generated UI text (procedure button labels, disabled reasons, review checkpoints, preflight hints and remediations, sealed notices, delivery/target/edit notices, config validation problems, and synthetic spend labels) by passing the resolved locale from the panel to worker requests.
- Replace raw command-preview button tooltips with concise, human-readable descriptions in the active language explaining what each stage action, inspector control, and icon button does.
- Follow a hybrid Russian developer terminology style: translate workflow stages (compactly for the 5-column stepper), buttons, tabs, statuses, checkpoints, hints, and task package metadata labels (`Покрывает:`, `Файлы:`, `Зависит от:`), while keeping OpenSpec/Git syntax tokens (`proposal`, `specs`, `design`, `tasks`, `ADDED`, `MODIFIED`, `REMOVED`, `RENAMED`, `PR/MR`, `OpenSpec`, `Superpowers`) in English.
- Keep all agent-facing commands, built-in prompts (`DEFAULT_PROCEDURES`, `ORCA_OPENSPEC_*_PROMPT`, `translateOpsx`), `"To chat ↗"` artifact pointers (`Regarding openspec/...:`), raw external `openspec validate` diagnostic messages, and static manifest strings in `orca-plugin.json` in English.

## Capabilities

### New Capabilities

- `plugin-localization`: Automatic `env.locale` resolution (`en`/`ru` with English fallback and extensible catalog), full UI and worker-message translation with Russian pluralization, human-readable tooltips and hints, hybrid Russian OpenSpec terminology, and English-invariant agent prompts and pointers.

### Modified Capabilities

- `workspace-task-pilot`: Stage labels, procedure button labels and tooltips, preflight banners, and workflow status/refusal notices render in the resolved UI locale while guided commands and prompts sent to agents stay in English.
- `spec-task-inspector`: Review checkpoints, inspector cards, task package metadata labels, tooltips, and empty states render in the resolved UI locale while `"To chat ↗"` pointers stay in English.

## Impact

Affects the component panel (`src/panel.tsx`, `src/spend-format.ts`), the panel-worker request contract (`src/protocol.ts`), worker modules that produce user-facing text (`src/handlers.ts`, `src/changes.ts`, `src/spec-parser.ts`, `src/preflight.ts`, `src/workspace-task.ts`, `src/orca-chat.ts`, `src/config.ts`, `src/message.ts`, `src/apply.ts`), tests (`src/panel.test.tsx`, `src/worker.test.ts`, unit tests, and new `src/i18n/` tests), and `README.md`. Adds no runtime dependencies and no build step. The worker remains strictly read-only on disk, and `orca-plugin.json` manifest metadata remains unchanged because Orca 1.4.312 does not localize manifest strings.
