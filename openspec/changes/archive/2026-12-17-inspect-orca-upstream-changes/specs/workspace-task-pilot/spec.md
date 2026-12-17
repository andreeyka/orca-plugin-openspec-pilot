# Spec Delta

## ADDED Requirements

### Requirement: Terminal input readiness
The panel SHALL allow terminal input only for a selected terminal in `done`. The worker SHALL independently recheck that same terminal in the focused workspace before sending any text and refuse unless its current state is `done`. This rule covers stage actions, Reconcile, Free chat and review references. A refusal SHALL preserve existing drafts and workspace bindings.

#### Scenario: The agent needs a person
- **WHEN** the selected terminal reports `waiting` or `blocked`
- **THEN** the panel disables terminal submission and explains in the active locale that the agent needs the user's attention in the terminal
- **AND** the worker refuses a direct send request in the active locale without typing, pressing Enter or locking an unlocked workspace

#### Scenario: An agent is working or readiness cannot be confirmed
- **WHEN** the terminal is `working`, its state is missing or unrecognized, or the selected terminal disappears before submission
- **THEN** the worker sends nothing and does not redirect the message or change the workspace binding
- **AND** the panel explains the restriction when it learns of the unavailable destination

#### Scenario: The terminal asks a question while the user drafts
- **WHEN** a guided or Free chat draft targets a terminal last shown as `done` and the worker observes `waiting` on submission
- **THEN** the worker refuses the message without sending text or Enter and the panel retains the draft
- **AND** a later refresh showing `done` does not send the draft automatically

#### Scenario: The user submits to a ready terminal
- **WHEN** the user submits an eligible message and the selected terminal is still in `done` at the worker's check
- **THEN** Pilot sends the validated text once with Enter
- **AND** only a confirmed guided delivery can establish a new binding through this send

#### Scenario: A waiting native chat can still receive a message
- **WHEN** the selected native chat reports `waiting` at the last check and Orca then acknowledges the message as queued for that session
- **THEN** the panel reports the queued delivery without requiring the chat to enter `done`

## MODIFIED Requirements

### Requirement: Selected agent readiness
The panel and worker SHALL allow sends to an existing native chat in `waiting` or `done` and to a terminal only in `done`. The worker SHALL recheck the selected recipient before delivery.

#### Scenario: Working or awaiting approval
- **WHEN** the selected agent is `working` or `blocked`
- **THEN** the panel keeps the stage buttons visible, disables dispatch including reconciliation, Free chat and keyboard submission, explains the restriction and preserves drafts
- **AND** a stale submission causes no send, launch or lock change

#### Scenario: Tracking an accepted action
- **WHEN** the panel submits a procedure and Orca accepts it
- **THEN** controls stay disabled through the first fresh agent listing and while the recipient remains busy
- **AND** the submitted procedure stays highlighted while present on the current stage

#### Scenario: Ready for the next message
- **WHEN** the selected native chat enters `waiting` or `done`, or the selected terminal enters `done`
- **THEN** the panel restores eligible actions, clears the running highlight and never submits a draft automatically
- **AND** another busy chat does not block the selected recipient

### Requirement: First-press sending
With a ready native chat or a terminal in `done` selected and no draft open, the panel SHALL send a stage action or a reconciliation on the first press and SHALL name the action and its outcome in the action card. It SHALL open the composer instead for the first guided message of a workspace, the start of implementation, parallel dispatch and finishing. The `confirmBeforeSend` setting SHALL extend that review to every guided action or to none.

#### Scenario: Continuing implementation
- **WHEN** a locked workspace on Implement has a ready chat and the user presses `Continue implementation`
- **THEN** the panel sends the instruction without opening the composer
- **AND** the action card names the action next to the confirmed outcome

#### Scenario: An action that is hard to take back
- **WHEN** the user presses `Start implementation`, `Dispatch parallel workers` or `Finish & archive` with the default setting
- **THEN** the composer opens with the instruction preview and nothing is sent until the user submits

#### Scenario: The first guided message
- **WHEN** the workspace is not locked, including a matched change that is not bound yet, and the user presses a stage action
- **THEN** the composer opens and says that sending locks the workspace
- **AND** once the change is bound, the same action is sent on the first press

#### Scenario: Adding instructions
- **WHEN** an action would be sent on the first press and the user presses `Add instructions…`
- **THEN** the composer opens for the main action of the stage and the note travels with it on submission

#### Scenario: A draft is already open
- **WHEN** a draft is open and the user presses another action
- **THEN** the composer takes that action and nothing is sent

#### Scenario: Nothing can receive the action
- **WHEN** no agent is open, the selected native chat is busy, the selected terminal lacks a confirmed `done` state, no destination is chosen or the action is blocked
- **THEN** the press sends nothing and the action card explains the restriction

#### Scenario: A first-press send fails
- **WHEN** a first-press send is refused or its confirmation is missing
- **THEN** the action card names the action with the refusal or a prompt to check the conversation
- **AND** the actions stay available and the panel does not send again by itself

#### Scenario: Review setting
- **WHEN** `confirmBeforeSend` is `always`
- **THEN** every eligible guided action opens the composer and `Add instructions…` is not offered
- **AND** with `never` every eligible guided action goes to a ready native chat or a terminal in `done` on the first press, including the one that locks the workspace
- **AND** a missing or unrecognised value means `irreversible`

#### Scenario: Skipping review does not bypass terminal readiness
- **WHEN** `confirmBeforeSend` is `never` and the selected terminal is `waiting`
- **THEN** both stage actions and Reconcile are disabled and neither can send a message on the first press
