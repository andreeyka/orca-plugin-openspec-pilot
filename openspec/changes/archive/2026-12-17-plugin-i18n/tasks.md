# Tasks

## 1. Typed localization catalog and locale resolution
Covers: plugin-localization/Automatic Orca locale resolution, plugin-localization/Human-readable localized tooltips and hints, plugin-localization/Hybrid Russian OpenSpec terminology
Files: src/i18n/index.ts, src/i18n/en.json, src/i18n/ru.json, src/i18n/index.test.ts, tsconfig.json
Depends on: none

- [x] 1.1 Create the zero-dependency JSON localization catalogs (`src/i18n/en.json`, `src/i18n/ru.json`) and shared `t()` engine (`src/i18n/index.ts`) with BCP-47 `resolveLocale` (`ru` / `ru-*` to Russian, fallback to `en`, extensible registry), `Intl.PluralRules` pluralization, hybrid Russian OpenSpec terminology, human-readable tooltips for all stage procedures and controls, and `"resolveJsonModule": true` in `tsconfig.json`. Verify type completeness via `tsc --noEmit`.
- [x] 1.2 Add unit tests in `src/i18n/index.test.ts` covering BCP-47 locale resolution (`ru`, `ru-RU`, `RU-by`, `en-US`, `de-DE`, empty/undefined), `Intl.PluralRules` Russian plural rules (`0`, `1`, `2`, `5`, `11`, `21`, `22`, `25`), EN/RU key and placeholder parity, hybrid Russian tokens, and non-empty explanatory tooltips for every procedure/stage. Verify tests pass with `orca plugin test .`.

## 2. Protocol and worker localization
Covers: plugin-localization/Automatic Orca locale resolution, plugin-localization/End-to-end UI and worker message localization, plugin-localization/English-invariant agent prompts and pointers, workspace-task-pilot/Five-stage workflow progression, workspace-task-pilot/Cross-agent procedure command translation, spec-task-inspector/Calm pre-code review checkpoints, spec-task-inspector/Inputless chat targeting from artifact cards
Files: src/protocol.ts, src/handlers.ts, src/changes.ts, src/spec-parser.ts, src/preflight.ts, src/workspace-task.ts, src/orca-chat.ts, src/config.ts, src/message.ts, src/apply.ts, src/worker.test.ts, src/changes.test.ts, src/spec-parser.test.ts, src/preflight.test.ts, src/workspace-task.test.ts, src/config.test.ts, src/apply.test.ts
Depends on: 1

- [x] 2.1 Add optional `locale?: Locale` to panel-worker request inputs in `src/protocol.ts` and propagate `locale ?? 'en'` through `src/handlers.ts` into `changes.ts`, `spec-parser.ts`, `preflight.ts`, `workspace-task.ts`, `orca-chat.ts`, `config.ts`, `message.ts`, and `apply.ts` refusal messages while keeping all built-in prompts, skill commands, `"To chat ↗"` prefixes (`Regarding openspec/...: `), and raw external `openspec validate` messages in English. Verify with `npx tsc -p .`.
- [x] 2.2 Add Russian and default-English worker tests across `src/worker.test.ts`, `src/changes.test.ts`, `src/spec-parser.test.ts`, `src/preflight.test.ts`, `src/workspace-task.test.ts`, `src/config.test.ts`, and `src/apply.test.ts` verifying localized procedure labels, disabled reasons, checkpoints (with raw CLI message preserved), preflight hints/remediations, config problems, sealed notices, send/target/edit notices, and English-invariant commands/pointers. Verify all worker and unit tests pass with `orca plugin test .`.

## 3. Panel localization, explanatory tooltips, and documentation
Covers: plugin-localization/Automatic Orca locale resolution, plugin-localization/End-to-end UI and worker message localization, plugin-localization/Human-readable localized tooltips and hints, plugin-localization/Hybrid Russian OpenSpec terminology, plugin-localization/English-invariant agent prompts and pointers, workspace-task-pilot/Five-stage workflow progression, spec-task-inspector/Calm pre-code review checkpoints, spec-task-inspector/Inputless chat targeting from artifact cards
Files: src/panel.tsx, src/spend-format.ts, src/spend-format.test.ts, src/panel.test.tsx, README.md
Depends on: 2

- [x] 3.1 Wire `env.locale` resolution into `src/panel.tsx` and `src/spend-format.ts`: pass resolved `locale` on all worker requests (re-fetching if `env.locale` changes), translate all panel headings, five-stage stepper labels, tabs, buttons, composer labels/hints, status badges, metadata prefixes (`Покрывает:`, `Файлы:`, `Зависит от:`), empty states, and spend tables (including synthetic `unknown` and `no task` keys), replace `Preview <command>` button tooltips with localized explanatory tooltips, and replace `heldReason !== SUPERPOWERS_BLOCK_REASON` with a locale-independent check. Verify with `npx tsc -p .`.
- [x] 3.2 Add panel tests in `src/panel.test.tsx` and `src/spend-format.test.ts` using `mount(panel, { locale: 'ru-RU' })` and `mount(panel, { locale: 'de-DE' })` covering Russian five-stage labels, explanatory tooltips, hybrid OpenSpec tokens, Russian spend pluralization and synthetic labels, Superpowers banner deduplication in Russian, Russian note combined with English command preview, `"В чат ↗"` keeping an English pointer, and English fallback for unsupported locales. Verify tests pass with `orca plugin test .`.
- [x] 3.3 Document automatic UI localization (`en` / `ru` from Orca's UI locale, English-invariant prompts, and Orca manifest limitation) in `README.md` and verify all documented behavior matches the implementation.

## 4. Integrated verification and documentation review
Covers: plugin-localization/Automatic Orca locale resolution, plugin-localization/End-to-end UI and worker message localization, plugin-localization/Human-readable localized tooltips and hints, plugin-localization/Hybrid Russian OpenSpec terminology, plugin-localization/English-invariant agent prompts and pointers, workspace-task-pilot/Five-stage workflow progression, workspace-task-pilot/Cross-agent procedure command translation, spec-task-inspector/Calm pre-code review checkpoints, spec-task-inspector/Inputless chat targeting from artifact cards
Files: src/**, README.md, AGENTS.md, orca-plugin.json, openspec/changes/plugin-i18n/**
Depends on: 1, 2, 3

- [x] 4.1 Run full verification checks: `orca plugin types .`, `npx tsc -p .`, `orca plugin validate .`, `orca plugin test .`, `orca plugin check .`, `scripts/check-no-private-refs.sh`, and `openspec validate plugin-i18n --type change --strict`. Verify every check exits with status 0 and zero untranslated UI strings remain in Russian mode.
- [x] 4.2 Review `README.md`, `AGENTS.md`, `orca-plugin.json`, `src/panel.check.ts`, and all three specification deltas against the integrated diff; confirm local links, terminology consistency, and documented limitations, and record any verification limits before archiving.

## Workflow follow-up

- After acceptance, archive `plugin-i18n` with delta synchronization (`openspec archive plugin-i18n --yes`) and verify `openspec validate --all --strict` and `openspec validate --archived` before opening a merge request.
