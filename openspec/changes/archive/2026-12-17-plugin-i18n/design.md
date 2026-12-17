# Design

## Context

See [proposal.md](proposal.md) for motivation and scope, and the specifications in [plugin-localization](specs/plugin-localization/spec.md), [workspace-task-pilot](specs/workspace-task-pilot/spec.md), and [spec-task-inspector](specs/spec-task-inspector/spec.md) for required behavior.

Three platform and repository constraints shape the design:

1. In Orca 1.4.312, declarative components panels receive `env.locale: string` (BCP-47) synchronously, while trusted workers (`OrcaWorkerApi`) do not have a host locale API.
2. The plugin has zero runtime dependencies and no build step (`AGENTS.md`); Orca transpiles TypeScript directly on load, and the worker must remain read-only on disk.
3. User-visible strings currently live in both the panel (`src/panel.tsx`, `src/spend-format.ts`) and worker modules (`src/changes.ts`, `src/spec-parser.ts`, `src/preflight.ts`, `src/workspace-task.ts`, `src/handlers.ts`, `src/orca-chat.ts`, `src/config.ts`, `src/message.ts`, `src/apply.ts`), while `orca-plugin.json` manifest strings are not localizable in Orca 1.4.312.

## Goals / Non-Goals

**Goals:**

- Provide a zero-dependency, statically typed `src/i18n/` message catalog for English (`en`) and Russian (`ru`) that catches missing keys and parameter mismatches at compile time.
- Make adding future locales straightforward by centralizing locale matching and dictionary lookup in one registry.
- Localize all panel and worker UI strings, Russian pluralization, and explanatory tooltips while preserving backward compatibility for worker callers that omit `locale`.
- Keep all agent prompts, skill commands, and `"To chat ↗"` artifact pointers invariant in English.

**Non-Goals:**

- Translating built-in agent prompts, `openspec/board.json` custom templates, `"To chat ↗"` pointers (`Regarding openspec/...:`), or raw `openspec validate` CLI diagnostics.
- Adding a plugin `language` setting in `orca-plugin.json` or localizing static manifest metadata.
- Redesigning chat launch (`dsh`) error handling or replacing the panel composer with Orca's native chat input (tracked as a separate change).

## Decisions

1. **Pure JSON dictionaries + single zero-dependency `t()` engine in `src/i18n/` (`en.json`, `ru.json`, `index.ts`)**
   - Store translations as flat, logic-free JSON string catalogs (`src/i18n/en.json`, `src/i18n/ru.json`, loaded via standard ESM JSON imports with `"resolveJsonModule": true` in `tsconfig.json`). Keep all interpolation (`{param}`), pluralization (`new Intl.PluralRules(locale)` with `_one`/`_few`/`_many`/`_other` key suffixes), and fallback resolution inside one shared `t(locale, key, params?)` helper in `src/i18n/index.ts`.
   - Derive `MessageKey = keyof typeof en` (stripping plural suffixes) for compile-time key checking, and verify EN/RU key parity, placeholder parity, and Russian plural categories in `src/i18n/index.test.ts`.
   - *Alternatives considered:* bundling `i18next` (conflicts with the no-runtime-dependencies rule) or writing TypeScript dictionary modules with per-locale formatter functions and switches (duplicates logic across locales and makes adding future languages error-prone).

2. **Automatic BCP-47 resolution via `resolveLocale(raw?: string): Locale`**
   - Match the primary language subtag case-insensitively (`/^ru(?:-|$)/i` → `'ru'`, everything else → `'en'`) using an ordered matcher table so future locales plug in cleanly without touching UI components.
   - `src/panel.tsx` reads `env.locale` during render so panel chrome reflects Orca's locale synchronously on the first paint. If `env.locale` changes across renders without a panel reload, the panel detects the locale change and re-triggers `bootstrap()` to refresh worker-derived text.
   - *Alternatives considered:* exposing a `language` override setting (`auto` / `en` / `ru`) in `orca-plugin.json` (rejected for stage 1 because reading settings asynchronously can flash the fallback language on first render and adds another unlocalizable manifest string).

3. **Pass optional `locale?: Locale` from panel to worker requests**
   - Extend `WorkspaceQueryInput`, `SendMessage`, `chat.target`, `change.edit`, and `chat.context` input in `src/protocol.ts` with optional `locale?: Locale`. Worker handlers (`src/handlers.ts`) resolve `locale ?? 'en'` and pass it to `changes.ts`, `spec-parser.ts`, `preflight.ts`, `workspace-task.ts`, `orca-chat.ts`, `config.ts`, `message.ts`, and `apply.ts` refusal builders.
   - *Alternatives considered:* returning structured message-key descriptors from the worker and rendering all copy exclusively in `src/panel.tsx`. While pure, that would require rewriting `ProcedureAction`, `Checkpoint`, `PreflightReport`, `SendResult`, `problems: string[]`, `panel.check.ts`, and most existing worker unit tests. Passing an optional `locale` keeps the wire contract compact, keeps default `'en'` behavior unchanged for existing tests, and avoids protocol churn.

4. **Human-readable tooltips and hints in `src/i18n/`**
   - Replace `Preview ${action.previewCommand}` on stage buttons in `src/panel.tsx` with concise per-procedure explanatory tooltips in the active locale (accounting for stage context where the same `ProcedureId` serves different stages, such as `explore` on Start vs. Build/Review plan, or `update` on Review vs. Implement). Disabled controls continue to show the localized blocking reason as their tooltip, while the full command remains inspectable in the collapsible `"What the agent will receive"` / `"Что получит агент"` section.
   - Localize all inspector button tooltips, icon button labels/tooltips, composer hints, and status notices.

5. **Remove English-text comparisons and localize synthetic spend keys in UI**
   - Replace the hardcoded `heldReason !== SUPERPOWERS_BLOCK_REASON` check in `src/panel.tsx` with `!snap.preflight?.superpowers` (or comparing against the localized Superpowers block reason) so the duplicate hint line is suppressed reliably in every locale.
   - Keep `UNKNOWN_KEY = 'unknown'` and `NO_TASK_KEY = 'no task'` in `src/spend.ts` as stable data keys for grouping and `taskOrder` sorting, and translate them when formatting display labels in `src/panel.tsx` and `src/spend-format.ts`.

6. **Hybrid Russian terminology glossary**
   - Five-stage stepper labels stay short for `<Grid columns={5}>`: `Старт`, `План`, `Ревью`, `Реализация`, `Проверка и MR`.
   - Tabs: `Спеки`, `Задачи`, `Запуски агентов`.
   - Task package metadata prefixes: `Покрывает:`, `Файлы:`, `Зависит от:`.
   - Preserved English tokens: `proposal`, `specs`, `design`, `tasks`, `ADDED`, `MODIFIED`, `REMOVED`, `RENAMED`, `PR/MR`, `OpenSpec`, `Superpowers`, file paths, CLI commands, and provider names.

## Risks / Trade-offs

- **Narrow sidebar width with longer Russian strings** → Keep five-column stepper labels, tab labels, and button labels concise; verify all workflow states in panel tests under `ru-RU` and default checks.
- **Worker `cliCache` and `unsavedLocks` warnings across locale changes** → `cliCache` stores raw CLI `CliChangeStatus` and `ValidationIssue[]` (locale-independent), while `collectCheckpoints` and lock warnings format text fresh per request using the request's `locale`.
- **`orca plugin check` scenarios run with default host locale only** → `CheckScenario` in `orca/testing` does not expose a `locale` option; cover Russian (`ru-RU`) and fallback (`de-DE`) rendering thoroughly in `src/panel.test.tsx` via `mount(panel, { locale })` and in worker unit tests.
- **Static manifest copy in Orca Settings** → Document in `README.md` that panel/setting metadata in `orca-plugin.json` stays English until Orca supports manifest localization.

## Migration Plan

Additive, backward-compatible change. No persisted storage keys, workspace lock records, or `openspec/board.json` schemas change. Rolling back restores English-only UI without affecting any stored workspace state.
