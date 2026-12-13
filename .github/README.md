# Orca, unofficial custom build

This is an unofficial fork of [stablyai/orca](https://github.com/stablyai/orca), the app that runs coding agents in parallel, each in its own worktree. It is upstream Orca plus a small stack of patches, rebuilt on every upstream release. It is MIT licensed like upstream, and the original license and copyright notice stay in [LICENSE](../LICENSE). One person maintains it, for personal use. It is not affiliated with or endorsed by the Orca team.

It keeps upstream's bundle id (`com.stablyai.orca`) and the app name Orca, and no patch changes where Orca stores its data. So it replaces the official app in place, and your existing settings should still be there.

[Latest release](https://github.com/balakumardev/orca/releases/latest) | [Install](#install) | [Upstream README](../README.md)

<p align="center">
  <img src="readme/stacked-sidebar.png" alt="The left sidebar in light and dark theme: the workspace list on top, the Activity list below it, and the agent in the active tab highlighted in both" width="460">
</p>

## What this fork adds

This build is upstream Orca plus the changes below. Click a name for its details further down. Opt-in features stay off until you turn them on. Cmd+J means the worktree palette ("Switch worktree" in Settings), which a new profile opens with Cmd+K.

| Feature                                                                                                                                                                     | What it does                                                                                                                                                                                       | How to use it                                                                                                                                                                             | Why it helps                                                                                                           | Screenshot                                                                                                                                                                                                                                                                                                        |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Stacked sidebar](#stacked-sidebar-sidebar-layout)<br>`sidebar-layout`                                                                                                      | The workspace list and the Activity list share the left sidebar, split by a draggable divider. Search, Tasks, Automations and Orca Mobile move into a Quick links popover.                         | Drag the divider. Open Quick links from the title-bar button next to the sidebar toggle. Tick **Show description** in the Activity options to show card descriptions.                     | You see your worktrees and every agent at once, without switching views.                                               | <a href="readme/quick-links.png"><img src="readme/quick-links.png" alt="The Quick links popover" width="160"></a><br><a href="readme/activity-options.png"><img src="readme/activity-options.png" alt="The Activity options menu" width="160"></a>                                                                |
| [Project TODOs](#project-todos-in-the-sidebar-project-todos)<br>`project-todos`                                                                                             | Each project in the sidebar gets its own TODO list. A TODO can link to a worktree or start a new one, and deleting that worktree ticks the TODO off.                                               | Hover a project header and click the TODO button. Enter adds an item, double-click edits it, and **Clear done** removes finished ones.                                                    | Quick ideas sit next to the project they belong to and close themselves when the work is done.                         | <a href="readme/project-todos.png"><img src="readme/project-todos.png" alt="A project's TODO list in the sidebar" width="160"></a>                                                                                                                                                                                |
| [Activity keys](#activity-keys-activity-shortcuts)<br>`activity-shortcuts`                                                                                                  | Keys that step through the agents in Activity and show or hide the Activity pane.                                                                                                                  | `Cmd+Shift+;` previous agent, `Cmd+Shift+'` next agent, `Cmd+Shift+L` toggle the pane. They work while a terminal has focus. Change them in Settings > Shortcuts.                         | Move between agents without the mouse.                                                                                 | —                                                                                                                                                                                                                                                                                                                 |
| [Activity follows your focus](#activity-follows-the-focused-agent-activity-follow)<br>`activity-follow`                                                                     | The highlighted Activity row follows the agent in the pane you are working in, and the list scrolls to it.                                                                                         | Automatic. A row you click yourself takes priority.                                                                                                                                       | The list always shows which agent you are looking at.                                                                  | [Top image](readme/stacked-sidebar.png)                                                                                                                                                                                                                                                                           |
| [Live agents stay listed](#live-agents-stay-in-activity-activity-presence)<br>`activity-presence`                                                                           | Agents that are running but idle stay in Activity, including a new chat before its first turn. **Clear** removes finished history and keeps them.                                                  | Automatic.                                                                                                                                                                                | An idle agent no longer disappears, and it adds no unread or working count.                                            | <a href="readme/activity-idle-light.png"><img src="readme/activity-idle-light.png" alt="Idle Activity cards" width="160"></a>                                                                                                                                                                                     |
| [Done until opened](#done-until-opened-done-until-opened)<br>`done-until-opened`                                                                                            | A finished agent stays green Done until you open its tab, then reads Idle. A finish you were watching is no longer marked seen at once.                                                            |
| [Only agents you started](#only-agents-you-started-activity-only-mine-filter)<br>`activity-only-mine-filter`                                                                | Activity can hide every agent you did not start: workers that another agent or a bot dispatched, and agents in workspaces a bot or a bot group owns or an automation or the CLI created.           | Tick **Show only agents I started** in the Activity options.                                                                                                                              | Your own agents are not lost among a bot's or a coordinator's workers, even the one that is open.                      | <a href="readme/activity-options.png"><img src="readme/activity-options.png" alt="The Activity options menu with Show only agents I started ticked" width="160"></a>                                                                                                                                              |
| [Status colors in Activity](#status-colors-in-activity-activity-status-colors)<br>`activity-status-colors`                                                                  | Each Activity card shows its status in color: amber while it works, orange when it waits for you, red when it failed and green when it is done. Idle cards get a grey stripe only.                 | Automatic.                                                                                                                                                                                | You see at a glance which agents are done, waiting or still working.                                                   | <a href="readme/activity-status-colors-light.png"><img src="readme/activity-status-colors-light.png" alt="Activity cards in every status, color coded" width="160"></a>                                                                                                                                           |
| [Session names on cards](#activity-card-titles-activity-title)<br>`activity-title`                                                                                          | Activity cards are titled with the agent session's name instead of the last prompt. Claude cards no longer get a title made of shell output.                                                       | Automatic.                                                                                                                                                                                | Cards are easier to tell apart.                                                                                        | —                                                                                                                                                                                                                                                                                                                 |
| [New worktree from Cmd+J](#cmdj-a-new-worktree-in-a-project-project-jump)<br>`project-jump`                                                                                 | Pick a project in Cmd+J, type a name and press Enter. Orca's own New worktree dialog does the work out of sight, so your default agent and setup script still apply.                               | `Cmd+Enter` on a highlighted row, `Cmd+Shift+Enter` for the project you are in, or type `project/name`. Esc goes back.                                                                    | A new worktree takes a few keystrokes.                                                                                 | <a href="readme/palette-project-row.png"><img src="readme/palette-project-row.png" alt="New worktree rows in Cmd+J" width="160"></a><br><a href="readme/palette-name-step.png"><img src="readme/palette-name-step.png" alt="The name step in Cmd+J" width="160"></a>                                              |
| [Folders in Cmd+J](#cmdj-folders-folder-jump)<br>`folder-jump`                                                                                                              | Cmd+J also lists folders that Orca does not track yet. Enter adds one as a project, as a git project or a plain folder.                                                                            | Just type. Choose where it looks in Settings > General > Workspace folder > **Folder search locations** (your home folder by default).                                                    | Add a project without a file picker.                                                                                   | <a href="readme/palette-remote-folders.png"><img src="readme/palette-remote-folders.png" alt="Folder results in Cmd+J" width="160"></a>                                                                                                                                                                           |
| [Sessions in Cmd+J](#cmdj-sessions-session-search-opt-in)<br>`session-search`, opt-in                                                                                       | Cmd+J lists past agent conversations that match your text. Enter reopens the chat or resumes it in its workspace.                                                                                  | Turn on **Search inside sessions** in Settings (Agent Session Search), then type 2 or more characters.                                                                                    | Find an old conversation and pick it up again. The index is not encrypted, and excerpts can show up in a screen share. | <a href="readme/palette-sessions.png"><img src="readme/palette-sessions.png" alt="Session results in Cmd+J" width="160"></a>                                                                                                                                                                                      |
| [Cmd+J across computers](#cmdj-across-computers-remote-cmdj)<br>`remote-cmdj`                                                                                               | Cmd+J also searches your paired Orca servers. Each result names its computer, and opening or resuming stays on that computer.                                                                      | Pair an Orca server, then narrow results with the host filters. Remote folders need a server that supports `folderSearch.v1`.                                                             | One palette for all your machines.                                                                                     | <a href="readme/palette-remote-folders.png"><img src="readme/palette-remote-folders.png" alt="The same folder on two computers in Cmd+J" width="160"></a>                                                                                                                                                         |
| [No task rows in Cmd+J](#cmdj-no-task-rows-cmdj-no-tasks)<br>`cmdj-no-tasks`                                                                                                | Cmd+J no longer lists or searches GitHub, Linear, Jira or GitLab tasks. The Tasks page is still there.                                                                                             | Automatic. One constant brings the upstream behavior back.                                                                                                                                | The palette stays on worktrees, folders and sessions, and sends no task searches while you type.                       | —                                                                                                                                                                                                                                                                                                                 |
| [Smarter Cmd+J order](#cmdj-smarter-order-cmdj-smart-order)<br>`cmdj-smart-order`                                                                                           | Cmd+J remembers what you pick. Workspaces, projects and actions you use often move up the list, and the workspace you just left stays first.                                                       | Automatic. A better match always wins. Your habits only decide between matches that are equally good.                                                                                     | The thing you want is near the top, with fewer keystrokes.                                                             | —                                                                                                                                                                                                                                                                                                                 |
| [Kinds and hosts in Cmd+J](#cmdj-kinds-and-hosts-cmdj-kind-cues)<br>`cmdj-kind-cues`                                                                                        | Every Cmd+J row has a colored stripe for what it is: git worktree, folder workspace, tab, project, folder or session. A chip shows where it runs: this computer, a paired Orca server, SSH or WSL. | Automatic.                                                                                                                                                                                | You see at a glance if a row is a worktree or a plain folder, and if it lives on this Mac or on a server.              | <a href="readme/palette-kinds-dark.png"><img src="readme/palette-kinds-dark.png" alt="Cmd+J rows with kind stripes and host chips" width="160"></a>                                                                                                                                                               |
| [A Claude account per project](#a-claude-account-for-each-project-project-agent-accounts)<br>`project-agent-accounts`                                                       | A project can use one of your Claude accounts, or System default, instead of the active account. Its terminals, agents, chats and commit or PR text use it, and a status bar chip shows it.        | Settings > AI Provider Accounts > Claude > **Pin a project...**, or **Claude account** in Project settings. It applies to terminals opened afterwards, for git projects on this computer. | Keep work and personal Claude usage apart without switching the active account.                                        | <a href="readme/project-accounts-settings.png"><img src="readme/project-accounts-settings.png" alt="Accounts per project in Settings" width="160"></a><br><a href="readme/project-accounts-chip.png"><img src="readme/project-accounts-chip.png" alt="The pinned account chip in the status bar" width="160"></a> |
| [Stay awake with the lid closed](#stay-awake-with-the-lid-closed-lid-closed-awake-opt-in-macos)<br>`lid-closed-awake`, opt-in, macOS                                        | Keeps the Mac awake with the lid closed while an agent works in Agent mode. It stops at a battery floor (30%), a serious thermal state or a time limit (12 h).                                     | Settings > Agents > **Stay awake with the lid closed**, then approve one admin prompt. The status bar shows the hold and has **Release now**.                                             | Close the laptop and let the agent finish. Not yet tested with a real closed lid.                                      | —                                                                                                                                                                                                                                                                                                                 |
| [Screen stays on](#screen-stays-on-while-agents-work-keep-display-awake-macos-macos)<br>`keep-display-awake-macos`, macOS                                                   | Keep computer awake (On or Agent) also keeps the screen on, not only the Mac. Upstream's Mac build held idle sleep only, so the screen went dark while agents worked.                              | Automatic when **Keep computer awake** is On or Agent in Settings > Agents.                                                                                                               | The screen stays lit while an agent works, as on Windows and Linux.                                                    | —                                                                                                                                                                                                                                                                                                                 |
| [Opinionated defaults](#opinionated-defaults-opinionated-defaults)<br>`opinionated-defaults`                                                                                | A new profile starts with a dark theme, Claude as the default agent, a tree view for changes, Smart sorting, no app rail and the other defaults listed below.                                      | Automatic for a new profile. A profile that already exists keeps what it saved.                                                                                                           | A fresh install is ready to use without a round of Settings changes.                                                   | —                                                                                                                                                                                                                                                                                                                 |
| [Updates from this fork](#updates-from-this-fork-self-updater-disable-updater)<br>`self-updater`, `disable-updater`                                                         | Upstream's updater is off. The app checks this fork's releases and checks the hash, the signing team and Apple notarization before it stages an update.                                            | Automatic, about 90 seconds after start and then every 4 hours. You can also check from the menu or Settings. The restart button on the update card installs it.                          | Upstream's own update would replace this build and fail its signature check.                                           | —                                                                                                                                                                                                                                                                                                                 |
| [Signed, notarized builds](#build-identity-and-signing-build-identity-release-signing-team)<br>`build-identity`, `release-signing-team`, `macos-native-helper-entitlements` | Releases are signed with the fork owner's Developer ID and notarized by Apple. The small helper programs get only the entitlements they need.                                                      | Download a release, see [Install](#install).                                                                                                                                              | Gatekeeper opens it like any notarized app.                                                                            | —                                                                                                                                                                                                                                                                                                                 |

## Details

The current changes come first. Each name in `code` is the patch name from the commit trailer `Orca-Custom-Patch: <name>`, and it is the name used in the release notes. Keys use Cmd. Every key below is either a built-in default or a fixed key. None comes from a personal settings file.

### Project TODOs in the sidebar (`project-todos`)

- Each project in the left sidebar has an inline TODO list under its header for quick ideas. Hover a project header and click the TODO button to open it. When a project has open items, the header shows a count pill instead.
- Press Enter in the input to add an item, or double-click an item to edit it. Checked items move under a **Done** toggle with a **Clear done** action.
- You can link an open TODO to an existing worktree in that project, or start a new worktree from it with the name prefilled from the TODO text. Clicking a linked worktree pill switches to that worktree.
- Deleting or cleaning up a linked worktree marks its TODO as done. Putting a worktree to sleep leaves the TODO open.

### Stacked sidebar (`sidebar-layout`)

- The left sidebar shows the workspace list on top and the Activity list below it. A draggable splitter sits between them. Focus the splitter and press the Up or Down arrow key to resize it. The switch between the two views is gone.
- Search, Tasks, Automations and Orca Mobile moved into a **Quick links** popover. Open it with the button in the title bar, next to the sidebar toggle. Artifacts, Skills and Agent Dashboard appear in the same popover when you turn them on in Settings (a new profile starts with Artifacts and Skills on, see [Opinionated defaults](#opinionated-defaults-opinionated-defaults)).
- Activity cards hide the description line by default. Open the options menu in the Activity header and tick **Show description** to see it. Orca remembers the choice.
- When you click an agent in Activity, its workspace is also expanded and scrolled into view in the list above.

<p align="center">
  <img src="readme/quick-links.png" alt="The Quick links popover open under the title bar, listing Search, Tasks, Automations and Orca Mobile" width="480">
  <img src="readme/activity-options.png" alt="The Activity options menu with Show description ticked, and the agent cards beside it showing a description line" width="420">
</p>

### Activity keys (`activity-shortcuts`)

| Action in Settings > Shortcuts (group Agents) | Default       |
| --------------------------------------------- | ------------- |
| Previous agent in Activity                    | `Cmd+Shift+;` |
| Next agent in Activity                        | `Cmd+Shift+'` |
| Toggle Activity pane                          | `Cmd+Shift+L` |

The two cycle keys walk the visible Activity rows, skip collapsed groups, wrap at both ends and work while a terminal has focus. The toggle shows or hides the Activity pane. You can change all three in Settings > Shortcuts or in `~/.orca/keybindings.json`.

### Activity follows the focused agent (`activity-follow`)

The highlighted row in Activity follows the agent in the pane you are working in. It moves when an agent starts in a new tab, and when you switch tab, workspace or pane. The list scrolls to the row, and a collapsed group opens first. This only moves the highlight. It does not refocus a terminal or switch workspace. A row you clicked yourself wins over the follow. If the focused pane runs no agent (a plain shell, an editor), the highlight stays where it was.

### Live agents stay in Activity (`activity-presence`)

Activity keeps confirmed-live agents visible while they are idle, including a newly opened chat before its first turn. **Clear** removes completed history while leaving those live agents in the list. Idle presence adds no unread completion or working count; genuine unread turns and requests for input keep their usual behavior. The existing search, host and read filters still apply.

An agent on a paired Orca server or remote runtime now reads Idle once you have read its finished turn, for as long as its terminal is alive there. Before, it stayed Done, because only panes on this computer were checked for a running agent, and Idle also lapsed after 30 minutes. Orca now goes by the pane, not by who wrote its status: the terminal belongs to the paired server and is alive, the last turn is finished, and the terminal title is not a plain shell. It makes no difference whether you opened the tab, or whether the agent was started by Orca or typed by hand. If the server refuses you, is removed or loses its connection, the row reads Done again and returns to Idle when contact does. An agent that quit but left a title that is not a shell name still reads Idle while its terminal lives.

<p>
  <img src="readme/activity-idle-light.png" alt="Idle Activity cards in the light theme" width="320">
  <img src="readme/activity-idle-dark.png" alt="Idle Activity cards in the dark theme" width="320">
</p>

### Done until opened (`done-until-opened`)

A finished agent turn shows green Done until you open that tab, then it reads Idle. Upstream marks a turn seen as soon as it finishes on a screen you are already looking at, so the row went from Working to Idle and you never saw Done, also when you came back after a few idle minutes and moved the mouse. Now Done stays until you leave the tab and come back, refocus the window, click the row, or mark it read. Clicking or typing inside a tab that is already open does not clear it. This holds for the Activity list, the dashboard and the workspace cards alike. Tab unread dots behave as before. A native chat you are watching still reads at once. To get upstream's behavior back, set `WATCHED_FINISH_COUNTS_AS_SEEN` to `true` in `src/renderer/src/attention/watched-finish-seen-policy.ts`.

### Only agents you started (`activity-only-mine-filter`)

Tick **Show only agents I started** in the Activity options to hide every agent that something other than you started. Orca hides a card when it has a record of that: the agent is a worker that another agent, a bot or `orca orchestration` dispatched (finished or still running), or it runs in the home folder of a bot or a bot group, or in a workspace under one (where a bot's chats and scheduled runs and a group's conversations run), or in a workspace that a bot created or was handed, or in a git worktree that an automation or the CLI created. The open card is hidden too, and so is a running worker, which **Show child agents** never hides. The options button counts the filter, and Orca remembers the choice. Like the other filters, it also leaves those agents out of the bell's Needs You and Working counts, and **Mark all read** still marks them read.

The two older checkboxes now read **Hide automation-created workspaces** and **Hide CLI-created workspaces**. They check where the workspace came from, not who started the agent, so they never hid a bot's worker inside a project you added yourself.

Orca has no record, so the filter cannot hide them, for an agent that the `orca` CLI starts in a workspace you created, or an automation run in one of your existing workspaces. A folder workspace never counts as created by an automation or the CLI, because Orca keeps that record for git worktrees only. Once a bot is deleted, a workspace it created counts as yours again.

<p align="center">
  <img src="readme/activity-options.png" alt="The Activity options menu with Show only agents I started and Show description ticked, beside color-coded agent cards" width="420">
</p>

### Status colors in Activity (`activity-status-colors`)

Each Activity card shows its status in the color of its state dot: a stripe on the left edge and, while the card is at rest, a faint tint. Working and monitoring are amber, waiting for input and blocked are orange, failed is red and done is green. Idle, interrupted and "no recent update" get a stripe only. The tint stays faint (4 to 6% in the light theme, 10% in the dark theme), so all text on a card keeps at least 4.5:1 contrast. The open card, selected cards and the card under the pointer show only the stripe, because their own highlight already darkens them.

<p align="center">
  <img src="readme/activity-status-colors-light.png" alt="Activity cards in every status in the light theme" width="320">
  <img src="readme/activity-status-colors-dark.png" alt="Activity cards in every status in the dark theme" width="320">
</p>

### Activity card titles (`activity-title`)

An Activity card is titled with the agent session name instead of the last prompt you typed. When the session has no real name yet, the card keeps showing the prompt. In a split tab, each card uses the title of its own pane. This is a port of an upstream change (stablyai/orca#31802).

A named session also beats the tab's own name on Activity cards, sidebar rows and dashboard cards. Orca puts labels of its own in that slot, such as "Setup" on a worktree's setup-script tab, so an agent that ran in such a tab used to show "Setup" instead of its name. Orca cannot tell those labels from a name you typed, so a name you typed loses the same way while the session has a name; the tab strip still shows it. A tab with no named session keeps its tab name. A worker started by an orchestration run can still show its task label.

### Cmd+J across computers (`remote-cmdj`)

The desktop palette searches this computer and connected paired Orca servers. Folder and session results show their computer's name, and host filters narrow the search. Machines managed through SSH use their paired Orca server.

Opening a folder, creating a worktree and resuming a session stay on the selected computer, even when two computers have the same path or project name. If that connection is replaced during the action, the saved selection is rejected. Folder discovery needs an updated server with `folderSearch.v1` support. Session search uses each computer's own indexing setting; leaving it off locally does not hide an enabled remote index.

![Two folder results for the same path, labeled Local Mac and Folder search server](readme/palette-remote-folders.png)

### Cmd+J: a new worktree in a project (`project-jump`)

Cmd+J opens the worktree palette. Its action name in Settings is "Switch worktree". Orca's own default for it is Cmd+K on a new profile and Cmd+J on a profile that existed before Orca moved it. This README says Cmd+J.

Making a worktree in a project now takes two steps in the palette. First pick the project. Then type a name.

| Keys                                                      | What it does                                                                                                                     |
| --------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| Cmd+Enter on a highlighted row                            | Starts the name step for the git project that row belongs to. The highlighted row shows a `Cmd+Enter  New worktree` hint         |
| Cmd+Enter on a folder row that is an untracked git folder | Adds the folder as a project, then starts the name step. The row shows `Cmd+Enter  Add + new worktree`. Enter still only adds it |
| Cmd+Shift+Enter                                           | Starts the name step for the project of the workspace you are in, even with an empty search                                      |
| Enter on a "New worktree in `<Project>`" row              | Starts the name step. A typed Enter never lands on this row. Move to it first                                                    |
| Type `project/name`                                       | The last Create row reads `Create "name" in <Project>`. This works only when `project` is the whole title of one git project     |

The footer shows these keys with an empty search too, and each one only when it applies: `Cmd+Enter` with the project of the highlighted row, or `Add + new worktree` on an untracked git folder, and `Cmd+Shift+Enter` with the project of the workspace you are in when that is another project. Task rows, which this fork turns off, would replace them with a `Create workspace` hint. The `Cmd+Enter` hint on a row appears only on the highlighted row, and only where the key does something. It is hidden in a narrow window.

The Create group at the end of the list reads: a "New worktree in `<Project>`" row for each project that matches your text, then the plain Create row. That plain row says which project it opens the New worktree dialog on, for example `Create "notes" in acme-web`. Only the label and the order changed. Enter still opens the workspace you highlighted, never one of these rows.

In the name step, Enter creates the worktree. An empty name does nothing. Esc, or Backspace on an empty name, goes back to your search. These keys are fixed in the palette. They are not in the shortcut settings.

Enter does not create the worktree itself. It hands the name to Orca's New worktree dialog, which stays hidden and presses its own Create button. So your default agent, setup script and branch naming work as they do in that dialog. If the dialog needs input (a setup prompt, an error), it opens in front of you.

![The Cmd+J palette after typing "notes" while in the acme-web project: the highlighted workspace shows a Cmd+Enter "New worktree" hint, the Create group ends the list with "New worktree in notes" and `Create "notes" in acme-web`, and the footer names both projects](readme/palette-project-row.png)

![The name step of the palette with "search-filters" typed, and the footer hints Enter for Create worktree and Esc for Back](readme/palette-name-step.png)

### Cmd+J: folders (`folder-jump`)

While you type, Cmd+J also lists folders that Orca does not track yet on each connected computer. Each computer scans its saved **Folder search locations** under Settings > General > Workspace folder, defaulting to its home directory. Enter adds the folder as a project on that computer: a git folder as a git project, any other folder as a plain folder. A folder row is never the highlighted row until you move to it, so a typed Enter cannot add a folder by accident. On a git folder, Cmd+Enter adds it and then asks for a worktree name in it (see the table above). Broad locations can return a partial list because scans have depth, entry and time limits.

### Cmd+J: sessions (`session-search`, opt-in)

Cmd+J can list past agent conversations that match what you type. It reads the search index of Orca's Agent Session History on each connected computer where **Search inside sessions** is enabled in Settings (Agent Session Search). Each computer opts in independently. The fork never turns it on.

Read this before you turn it on. The index holds the text of your agent conversations on your disk, and Orca does not encrypt it. With it on, every search of two or more characters in Cmd+J can show excerpts of those conversations. A screen share can show them too. **Clear search data** in the same settings removes the index.

Enter on a session row reopens its chat, jumps to the pane that still holds it, or resumes it in the workspace that owns its folder. It resumes in a new terminal tab when Settings open that agent as CLI, and in a new chat tab when they open it as Chat. A session in a folder Orca does not track, or one that cannot be resumed that way, shows as a dimmed row that Enter skips. A typed Enter never opens a session. You must move to the row first.

![The Sessions section of the palette for the search "retried": three past conversations with the agent, the project and a text excerpt, and the Create row highlighted](readme/palette-sessions.png)

### Cmd+J: no task rows (`cmdj-no-tasks`)

Cmd+J no longer lists tasks from GitHub, Linear, Jira or GitLab, and it starts no search for them. The Tasks page is still there. One constant, `CMD_J_TASK_SEARCH_ENABLED` in `cmd-j-task-search-switch.ts`, brings the upstream behavior back.

### Cmd+J: smarter order (`cmdj-smart-order`)

Cmd+J keeps a small pick history in this app's own storage. A pick counts when you open a workspace, one of its tabs, a project or group, or an action or setting from the palette. Folders, sessions, bots and create rows are not counted. Each pick fades with a 14 day half-life, so a habit you drop stops helping on its own. At most 400 entries are kept.

A habit does not change how well a row matches. It moves the row's "last active" time toward now, by 2 hours for a light habit, 8 hours for a regular one and 24 hours for a daily one, but never more than halfway. So a habit cannot jump over a workspace you used more recently than that halfway point. A row with a strictly better match still comes first. Between equal matches, the one you pick more often comes first. Your first credit comes with about the third pick, because each pick fades a little before the next.

With no text typed, Recent Workspaces keeps the workspace you were on just before in the first place, so the key still jumps back. The rest are ordered by when you visited them plus the habit bonus. With no pick history at all, every list is in exactly the order it had before this change.

The list does not move while Cmd+J is open: the history is read when the palette opens.

### Cmd+J: kinds and hosts (`cmdj-kind-cues`)

Color is never the only signal. Each kind also has its own icon or label, and each host chip has an icon and a tooltip.

| Row                                                       | Stripe  |
| --------------------------------------------------------- | ------- |
| Git worktree                                              | violet  |
| Folder workspace (not a git worktree), with a folder icon | teal    |
| Open tab (terminal, chat, editor, browser, simulator)     | slate   |
| Project, repo group, and "New worktree in ..."            | fuchsia |
| Folder that Orca does not track yet                       | lime    |
| Past session                                              | pink    |
| Action or setting                                         | none    |

The section headings carry a dot in the same color. Host chips only show when the palette already labels hosts, which is when a paired server is connected or a host filter is on. A paired Orca server or SSH host shows a server icon and its name on a blue chip. WSL shows the penguin. A disconnected SSH host shows a red crossed-out server. This computer shows a small laptop icon.

The hues stay clear of the state colors (yellow, orange, green, red and the blue of unread). Stripe and icon colors were measured to at least 3:1 against the palette and its selected row in light and dark. This deliberately departs from the style guide's rule that color means state, as the Activity status colors do.

<p>
  <img src="readme/palette-kinds-light.png" alt="Cmd+J in the light theme: violet worktree rows, a teal folder workspace, slate tabs and host chips for two servers, WSL and this computer" width="420">
  <img src="readme/palette-kinds-dark.png" alt="The same Cmd+J rows in the dark theme" width="420">
</p>

### Stay awake with the lid closed (`lid-closed-awake`, opt-in, macOS)

Upstream's **Keep computer awake** in Agent mode stops idle sleep, but closing the lid still puts a Mac to sleep. This option, in Settings > Agents, keeps the Mac awake with the lid closed while an agent is working in Agent mode. It is off until you turn it on.

It needs a one-time admin step. Orca installs a small root helper and a sudoers rule that allows only two fixed commands (`hold` and `reset`) for your account. Orca then holds sleep off through that helper. The helper lets go by itself if Orca quits, crashes or hangs. **Remove** in the same setting deletes the helper and the rule.

A Mac kept awake in a bag runs warm and loses battery, so the hold has limits and tells you about them. It stops at a battery level you choose (default 30%, on battery power only), when macOS reports a serious thermal state, and after a time limit you choose (default 12 hours). It waits 60 seconds after the agents go idle before it lets go. A status bar item shows when it is holding, with the battery and the time left, and has a **Release now** button. Orca also sends a notification when it starts holding, when the battery gets near the limit, when it stops and why, and when you open the lid ("held awake for 2 h 10 min, battery 80% to 45%"). If an earlier run left the Mac set to never sleep, Orca puts it back at the next start.

It does not hold in On mode, in `orca serve` mode, or for agents on SSH or paired hosts.

### Screen stays on while agents work (`keep-display-awake-macos`, macOS)

On a Mac, upstream's **Keep computer awake** asks macOS to prevent idle sleep only. The Mac keeps running, but the screen still goes dark after your display-sleep time. This fork adds one flag (`-d`) to the `caffeinate` call Orca already makes, so the same call also holds the display awake. It lets go when the setting stops holding, or when Orca quits. Windows and Linux already kept the screen on.

The screen staying lit costs battery. On mode holds for as long as Orca runs, not only while agents work. With the lid closed under **Stay awake with the lid closed**, the screen hold may keep an external monitor lit; that was not measured. The setting's English text says that the screen stays on. The other languages still show the older wording.

### A Claude account for each project (`project-agent-accounts`)

Orca keeps several Claude accounts, but one account was active for every project. Now a project can have its own. Open **Settings > AI Provider Accounts > Claude**: the **Accounts per project** block lists the projects you pinned and has a **Pin a project...** button. Project settings has the same **Claude account** choice. There are three choices:

- **Follow active account.** This is the default. Nothing changes.
- **System default.** Your normal `~/.claude` login.
- **One of your Orca accounts.**

A pinned project's terminals and chats open under its account. That covers `claude` typed in a terminal, agents Orca starts, native chats and their automatic names, commit and pull request text, first-work branch names and `orca claude-teams`. Switching the active account does not move a pinned project, and its terminals are left out of the "restart sessions?" question. The status bar shows a small chip with the account when the open project is pinned. If you remove an account, its pins go with it and those terminals fall back to System default.

A change applies to terminals and chats you open after it. A terminal that is already open keeps its account until you reopen it. Terminals outside Orca are not touched. Pins are saved in `project-agent-accounts.json` next to Orca's settings.

Limits: it works for Git projects on this computer. Projects on SSH or other hosts, projects in WSL and folder workspaces keep using the active account. The usage numbers in the status bar describe the active account; a pinned account's usage updates on the normal poll. There is no command-line option yet. Codex and other agents can be added later with one small adapter each.

### Opinionated defaults (`opinionated-defaults`)

A profile that is created from now on starts with these settings instead of upstream's. A profile that already exists keeps every value it saved; only a setting it never saved takes the new default. You can still change each one in Settings.

- Look: dark theme, the Black Metal (Mayhem) terminal theme, the Watercolor app icon, and the Branch property on workspace cards. Classic workspace cards and no app rail, because upstream turned both on for new profiles.
- Agents: Claude is the default agent, agent skill sharing is on, and the computer stays awake while agents run. The experimental terminal attention option is on. Tab titles stay upstream's (not generated): with **Auto-generate tab titles** on, the Activity list names an agent after its tab, so two agents in one split tab show the same name and this fork's Activity specs cannot tell them apart. You can still turn it on in Settings > Agents.
- Notifications: terminal bell alerts are on, with the two-tone sound.
- Sidebar and Activity: Smart sorting, the full agent activity display, child agents shown, the default-branch workspace not exempt from Hide sleeping, and a usage line in the status bar (`{provider} | {5h}:{5h.reset} | Week {7d}:{7d.reset} |`).
- Other: source control changes as a tree, the local base branch refreshed when a worktree is created, the Artifacts and Skills buttons shown and the Mobile button hidden, and the desktop takes a terminal's size back 60 seconds after the phone leaves it (upstream holds it until you press Restore).

It leaves out anything specific to one setup (which editor to open in, task providers, accounts, plugins, which agents are disabled), voice dictation, the automatic workspace cleanup and the Claude Code theme sync. The code is `src/shared/orca-profiles/fork-default-overrides.ts`, plus two lines in `new-profile-cohort-seeds.ts` so a profile created before its first launch gets the same rail and card choices. The floating terminal follows upstream's own rule for new profiles; this fork does not change it.

### Updates from this fork (`self-updater`, `disable-updater`)

Upstream's built-in updater is off in this build. It would offer upstream's own newer build, which is signed by a different Apple team and would fail the signature check. Instead, the app looks at this fork's releases about 90 seconds after it starts and then every 4 hours. You can also check from the menu or from Settings. It downloads the newest `+custom` release, checks the sha256, the signing team, Apple notarization and the stapled ticket, and stages the update. The restart button on the update card installs it. Nothing quits by itself.

### Build identity and signing (`build-identity`, `release-signing-team`)

Release builds are signed with the fork owner's own Developer ID. Two build-time switches make that possible without changing upstream's code paths. `ORCA_MAC_TEAM_ID` sets the team that the terminal host check expects. `ORCA_BUILD_COMMIT` makes skill-install pins use the upstream tag commit, because the fork's own commit does not exist upstream. The release signer also gives the small Swift helpers (keyboard layout, process footprint, notification status) empty entitlements instead of Electron's broad set, and keeps the Computer Use helper's own profile (`macos-native-helper-entitlements`).

## More coming

This list is short on purpose. It names only things that exist or are written down.

- Every new upstream release is merged in. The open [pull requests](https://github.com/balakumardev/orca/pulls) show the one in progress.
- Ideas, not promises. They come from the known gaps in the [patch index](../.claude/skills/fork-add-customization/SKILL.md): a branch and base preview in the name step, session search for direct SSH and WSL hosts without a paired server, and following the floating terminal in the Activity highlight. More Cmd+J and sidebar work is possible. There is no schedule.

## Install

Only macOS on Apple Silicon (arm64) is published. There are no Windows or Linux builds, and no Intel Mac build.

1. Open the [latest release](https://github.com/balakumardev/orca/releases/latest) and download `Orca-<version>-arm64-mac.zip`. A `.sha256` file for it is next to it.
2. Quit Orca if it is running. This applies to the official app and to an older copy of this fork.
3. Unzip the file and drag `Orca.app` into `/Applications`. Replace the old copy.
4. Start it. The build is signed with a Developer ID (team `KHD36T7C97`) and notarized by Apple, so Gatekeeper accepts it. macOS may still ask the usual "downloaded from the internet" question on the first start.

The signing team is not the one that signs the official app. So on the first start macOS may ask for Keychain access again. Computer Use may also need Accessibility granted to "Orca Computer Use" and Screen Recording granted to "Orca" and "Orca Computer Use" again. If Screen Recording stays off while its toggle is on, remove both entries in System Settings > Privacy & Security > Screen & System Audio Recording (or run `tccutil reset ScreenCapture com.stablyai.orca` and `tccutil reset ScreenCapture com.stablyai.orca.computer-use`), grant it again and choose Later on Quit & Reopen. After that, updates come from inside the app.

To check the download yourself:

```sh
# in the folder that holds both downloaded files
shasum -a 256 -c 'Orca-<version>-arm64-mac.zip.sha256'
# after you installed the app
codesign -dv --verbose=2 /Applications/Orca.app 2>&1 | grep TeamIdentifier
spctl -a -vvv -t exec /Applications/Orca.app
```

You should see `TeamIdentifier=KHD36T7C97` and `source=Notarized Developer ID`. The release page also lists the patches in each build and the commit it was built from.

## How the fork is maintained

- The default branch `custom` is an upstream release tag plus the patches. It is never rebased or force-pushed. Changes land only through a pull request, and the check `gates / result` must pass first.
- Each patch commit carries a trailer `Orca-Custom-Patch: <name>`. Patches keep edits to upstream files tiny and put new logic in new files, so upstream merges stay clean.
- A scheduled workflow checks every 3 hours for a newer upstream release. It merges the release tag. Scripts resolve what they can. A cloud AI model resolves conflicts in files the patches own.
- Scripts then run the gates: typecheck, lint, format, unit tests, localization and the end-to-end specs of the patches. The sync opens a pull request. When every gate is green and `custom` has not moved, the workflow merges it by itself, with no human review, and a release starts. Otherwise the pull request stays open for the owner to review.
- Every push to `custom` publishes a release named `v<upstream version>+custom.<N>`. `N` only grows. So even a change to this README makes a new release.
- The list of patches, what each one touches and its known gaps is in [`.claude/skills/fork-add-customization/SKILL.md`](../.claude/skills/fork-add-customization/SKILL.md). The sync and release steps are in [`.claude/skills/fork-release-and-sync/SKILL.md`](../.claude/skills/fork-release-and-sync/SKILL.md). The rules for contributors are in [`CLAUDE.md`](../CLAUDE.md).
- Issues are turned off on this repository. A bug in Orca itself belongs in [stablyai/orca](https://github.com/stablyai/orca/issues). For a problem that only this fork has, open a pull request.

## Known limits

- The patches were checked in a headless test harness on macOS and by the author's daily use. Cmd+J folder routing was also checked between two paired test instances on one Mac. Windows, Linux, WSL and a separately deployed SSH host were not driven end to end for these changes.
- Apple Silicon only.
- Session search is opt-in on each computer, stores conversation text without encryption, and waits for that computer's first full index pass, which can take a while on a large history. These custom folder and session sources are desktop-only.
- The Activity keys do not fire while an embedded browser or a text input has focus. The Activity highlight does not follow the floating terminal or the full-page Activity view. It does not highlight an agent that a filter hides.
- The name step in Cmd+J shows no branch or base preview.
- The Cmd+J pick history lives in the app's browser storage, so every profile on this Mac shares it, and a paired server has its own. Kind stripes use fixed colors that do not follow custom themes.
- Stay awake with the lid closed was checked with unit tests and an offline run of its installer, not yet with a real closed lid. macOS itself decides whether `pmset disablesleep` holds a closed lid on a given Mac, and sources disagree. Try it with the Mac plugged in first, and watch the first runs.
- The first-run tour step about sidebar navigation may point at buttons that moved into the Quick links popover. This was a known gap at the last review.
- In-app updating is new and has had little real use. If an update does not install, download the zip from the releases page and replace the app by hand.
- This fork is unofficial. The Orca team does not support it. Please do not report its problems to them.
