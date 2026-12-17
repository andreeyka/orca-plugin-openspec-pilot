# plugin-update Specification

## Purpose

Lets the user see the installed OpenSpec Pilot version next to the newest version published on its Git repository and update the plugin from the panel through Orca. Approval of any new access stays with the user.

## Requirements

### Requirement: Installed and Git version display
The panel SHALL show the installed plugin version and the newest version tag on the plugin's Git repository, with the time of the last check. The header SHALL carry a version button whether or not a workspace is focused. The button names the installed version, adds the newer Git version when one exists and opens a version card with both versions.

#### Scenario: A newer version is on Git
- **WHEN** version `1.13.1` is installed and the repository has the tags `v1.13.1` and `v1.14.0`
- **THEN** the header button reads `v1.13.1 → v1.14.0` with an accent tone
- **AND** the version card shows `1.13.1` as installed, `v1.14.0` as the version on Git, an **Update to v1.14.0** button, and a release link when the repository is hosted on GitHub

#### Scenario: The installed version is the newest
- **WHEN** version `1.13.1` is installed and the newest tag on the repository is `v1.13.1`
- **THEN** the header button reads `v1.13.1` with a neutral tone and the card reports that the plugin is up to date without an update button

#### Scenario: Git is behind the installed version
- **WHEN** version `1.13.1` is installed and the newest tag on the repository is `v1.12.0`
- **THEN** the card shows both versions, notes that the installed version is newer than the newest tag and offers no update

#### Scenario: Tags that are not plain versions
- **WHEN** the repository also has the tags `v1.14.0-beta.1`, `latest` and `1.15.0`
- **THEN** the version on Git is chosen only from tags of the form `vMAJOR.MINOR.PATCH` and compared numerically, so `v1.10.0` is newer than `v1.9.0`

#### Scenario: No workspace is focused
- **WHEN** the panel shows that no local workspace is focused
- **THEN** the version button and the version card remain available

### Requirement: Update availability check
The worker SHALL read the repository's version tags without changing anything and without prompting for credentials. While `checkForUpdates` is on, it SHALL check automatically at most once a day. It SHALL check on every **Check now** press regardless of the setting. A failed check SHALL keep the installed version visible and offer no update.

#### Scenario: Automatic check is turned off
- **WHEN** `checkForUpdates` is off and the user opens the panel
- **THEN** the worker contacts no Git host and the card says that the automatic check is off
- **AND** pressing **Check now** reads the tags once and shows the result

#### Scenario: Reopening the panel the same day
- **WHEN** a successful check finished less than 24 hours ago and the user reopens the panel
- **THEN** the card shows the stored result and its check time without contacting the Git host

#### Scenario: Repository unreachable
- **WHEN** the Git host cannot be reached, asks for credentials or does not answer within the time limit
- **THEN** the card shows the installed version, says that the version on Git is unavailable, names the host and offers no update
- **AND** no automatic check runs again for one hour, while **Check now** stays available

#### Scenario: Unsafe repository address
- **WHEN** the manifest's repository address is not an `https` URL or carries a user name or token
- **THEN** the worker does not contact it and the card says that the repository address cannot be checked

### Requirement: User-initiated update through Orca
The plugin SHALL update itself only when the user presses **Update**. It SHALL ask the local Orca to update this plugin and report the result in the card. It SHALL run at most one update at a time and keep the button unavailable while a message is being delivered. Orca's diagnostics SHALL be shown verbatim.

#### Scenario: Successful update
- **WHEN** the user presses **Update to v1.14.0** and Orca installs `1.14.0`
- **THEN** after the panel reloads, the card reports once that the plugin was updated from `1.13.1` to `1.14.0` and shows `1.14.0` as installed

#### Scenario: Orca has nothing to install
- **WHEN** Orca answers that the installation is already current or pinned to a commit
- **THEN** the card shows Orca's reason and the installed version stays the same

#### Scenario: Update fails
- **WHEN** Orca cannot read the repository, refuses the new version or does not answer within the time limit
- **THEN** the card shows the failure, the installed version stays the same and **Update** becomes available again

#### Scenario: Repeated press
- **WHEN** the user presses **Update** again while an update is running
- **THEN** the second press starts nothing and the card keeps showing the running update

#### Scenario: An earlier update may still be running
- **WHEN** the worker restarts less than ten minutes after it started an update and the installed version is unchanged
- **THEN** the card offers no update and says that the earlier update may still be running
- **AND** once ten minutes have passed, the card reports that update as unfinished once and offers **Update** again

#### Scenario: A message is being delivered
- **WHEN** the panel is sending a guided message or Free chat message
- **THEN** **Update** is unavailable until delivery finishes, so a worker restart cannot interrupt delivery

#### Scenario: An update is running
- **WHEN** the user submits a message while an update is running
- **THEN** the worker refuses to deliver it and says that the plugin is updating, and the panel keeps the draft

### Requirement: New access approved only by the user
When a newer version asks for more access than the installed one, the plugin SHALL NOT approve it. The running version SHALL stay in place. The card SHALL say that the new version needs approval and give the Orca command the user can run to review the requested access and approve it.

#### Scenario: The new version asks for more access
- **WHEN** Orca answers the update request with `approval_required` or `approval_stale`
- **THEN** the card says that the new version needs approval and offers to copy `<orca> plugin update <plugin-key>` for a terminal, where `<orca>` is the local Orca CLI the plugin runs (`orca-ide` on Linux)
- **AND** the plugin never passes an approval fingerprint to Orca

### Requirement: Update offered only for a Git release installation
The panel SHALL offer **Update** only when Orca lists exactly one installed OpenSpec Pilot and that copy is not a development folder. Otherwise it SHALL still show both versions, explain why it offers no update and say how to update instead.

#### Scenario: Development folder
- **WHEN** Orca lists OpenSpec Pilot only as a development folder
- **THEN** the card shows both versions and says to update the folder with Git and reload it in Orca, without an update button

#### Scenario: More than one copy
- **WHEN** Orca lists both a development folder and an installed copy of OpenSpec Pilot
- **THEN** the card offers no update and tells the user to list copies and update the chosen one with `<orca> plugin list` and `<orca> plugin update <plugin-key>`

#### Scenario: Orca CLI unavailable
- **WHEN** the local Orca CLI cannot list plugins
- **THEN** the card shows both versions, says that Orca could not be reached and offers no update
