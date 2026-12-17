# Design

## Context

The component panel can read the focused workspace and provider status. In Orca 1.4.312 these interfaces expose neither the selected native chat tab nor the editor's unsent draft. The local CLI lists open chats by Orca session ID and can launch a native chat and send a message. See the [proposal](proposal.md), [workspace requirements](specs/workspace-task-pilot/spec.md) and [inspector requirements](specs/spec-task-inspector/spec.md).

## Goals / Non-Goals

**Goals**

- Keep stage derivation in the worker and show progress separately from actions.
- Share one typed path for rendering and verifying a message. Keep user text in panel memory until submission.
- Preserve workspace isolation and the existing artifact file checks.

**Non-Goals**

- Intercepting manual chat submissions, operating the microphone, selecting a tab by activity or opening another workspace.
- Altering task scheduling, pull request lookup or the spend model.

## Decisions

1. **Use the component kit.** A two-line workspace header and a five-column progress grid keep workflow labels distinct from buttons. Keep a single conversation's title on a separate expandable row. A generic agent label alone makes conversations with the same provider indistinguishable. For multiple chats use a selector above the header and disambiguate duplicate names.
2. **Select by session identity.** Resolve only the local workspace. Offer native session IDs when chats exist, explicitly identified terminals when only terminal agents exist and installed providers for a new conversation when none are running. Recheck the destination before dispatch. Provider session IDs, list order and activity timestamps cannot prove the intended address.
3. **Separate preparation from delivery.** A discriminated intent identifies a stage action, open task or Free chat. Both panel and worker derive the instruction from their workspace snapshot. The worker rejects stale selections and checks the provider again. Only the instruction is translated. A note follows the command and is subject to the destination's control-character rules. Directly editing a native draft would require an unavailable API.
4. **Require native confirmation.** Launch without a prompt, confirm a structured handle, then send to that ID. A one-call launch with a prompt risks typing it into a terminal fallback. Require acceptance for the requested session, keep uncertain drafts for user review and guard against concurrent sends. Only confirmed guided delivery or change binding starts the one-way lock. Store failed lock writes in memory and retry storage without repeating delivery.
5. **Keep inspection read-only.** Check shared and known provider skill roots and local configuration with the selected provider's profile. Restrict symlink discovery to skill directories. Preserve the existing allowlist for inspector files. Use Git history for delivered specifications while retaining dirty files for active-change detection.

## Risks / Trade-offs

- **Focus unavailable** → show the remembered destination and require a choice on ambiguity. Never redirect an open draft when its target disappears.
- **Partial launch or lost receipt** → a new tab can remain empty. Preserve the confirmed handle when known, show the failure and ask the user to inspect the chat before retrying.
- **CLI argument visibility** → use direct execution, keep text out of logs and error notices, and document that other local processes might observe arguments.
- **Configuration variation** → document supported local settings and test provider aliases and overrides. Remote marketplace state and custom paths may be invisible.
- **Storage unavailable** → warn that the lock is temporary until it can be saved.

## Migration Plan

Update panel and worker together with the manifest. Use Orca 1.4.312 or newer and review the launch permission before activation. Existing workspace locks retain their shape. The new destination key stores a session selection independent of legacy provider IDs. Rolling back the plugin restores the prior interaction model without deleting locks or modifying workspace files.
