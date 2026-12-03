# Architecture

herdr-slack adds three mods and one generated layout to Herdr.app on one Mac. The mods run inside Herdr.app as JavaScript. There is no server, daemon or database.

- **Status:** as built on `main`, 2026-11-16.
- **Decisions:** each design choice has an ADR in [`adr/`](README.md#decisions-adr).
- **Related:** [interfaces](interfaces.md), [deployment](deployment.md), [operations](operations.md).

## 1. Components

This diagram shows the parts and the calls between them.

```mermaid
flowchart LR
  I[install.sh] -->|"jq patch"| L[main-slack.json]
  I -->|"copies"| M[Mods folder]
  B[slack button copy] -->|"HTTPS, token header"| S[Slack Web API]
  B -->|"setShared"| SH[Herdr shared state]
  P[slack panel copy] -->|"reads"| SH
  P -->|"HTTPS, token header"| S
  P -->|"herdr-app do"| H[Herdr.app]
  U[usage-meter] -->|"reads"| C[Claude usage cache]
  U -->|"reads"| X[Codex session logs]
  U -->|"hc run probe"| HC[herdr-core]
  ST[stats] -->|"exec"| SYS[sysctl, vm_stat, ps, docker ps]
  ST -->|"npx"| CC[ccusage]
```

| Component                | Source                            | Runs as                                                  | Job                                                                                                                                                                                                     |
| ------------------------ | --------------------------------- | -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `usage-meter` mod        | `mods/usage-meter/`               | Block `usage` above Settings in the sidebar              | Shows Claude 5h, Claude 7d, Fable 7d and Codex use. Starts a `/usage` probe when the Claude data is stale.                                                                                              |
| `slack` mod, button copy | `mods/slack/`, `role: "button"`   | Block `slack-button` right of Files and Changes          | Polls Slack each minute, publishes the items, draws the button and the unread badge.                                                                                                                    |
| `slack` mod, panel copy  | `mods/slack/`, `role: "panel"`    | Block `slack` in the right-hand panel stack `panel-body` | Draws the list, the filters, the conversation view and the composer. Posts replies. Marks read in Slack. Runs Send to agent.                                                                            |
| `stats` mod              | `mods/stats/`                     | Block `stats`, a 42 px row above the tab bar             | Shows WORK, MACHINE, MCP and BURN groups with hover cards ([ADR 0017](adr/0017-stats-bar.md)), and a wolf in a landscape on the left (`scene.js` and `art.js`, [ADR 0018](adr/0018-wolf-landscape.md)). |
| Layout patch             | `layout/main-slack.jq`            | `jq`, from `install.sh`                                  | Builds `main-slack.json` from Herdr's own `main.json`.                                                                                                                                                  |
| Installer                | `install.sh`                      | Shell, by hand                                           | Copies the mods, builds the layout, checks the mods and switches to `main-slack`.                                                                                                                       |
| Slack app manifest       | `slack-app-manifest.yaml`         | Pasted into api.slack.com                                | Makes a Slack app with read user scopes, `chat:write`, the `*:write` scopes and no bot user.                                                                                                            |
| Emoji map                | `mods/slack/emoji.js` (generated) | Built by `scripts/gen-emoji.mjs`                         | Maps Slack `:short_name:` codes to Unicode.                                                                                                                                                             |

- Both copies of the `slack` mod run the same `main.js`. The `role` prop picks the job.
- Pure logic is in `lib.js` in each mod. It imports nothing from Herdr, so `node --test` runs it ([testing](testing.md)).

## 2. Layout

`install.sh` runs `layout/main-slack.jq` on `~/.config/herdr-app/layouts/main.json` and writes `layouts/main-slack.json` ([ADR 0001](adr/0001-generate-layout.md)). The patch makes three changes:

1. It adds block `usage` (140 px, `usage-meter`) before `sidebar-footer`, so the meter sits directly above Settings.
2. It adds block `stats` (42 px, `stats`) above the tab bar. It replaces block `tabs` with row `tabs-row`: Herdr's own `tabs` block, then block `slack-button` (104 px, `slack` with `role: "button"`).
3. It adds block `slack` (`slack` with `role: "panel"`) to the stack `panel-body`, next to `files` and `changes`.

- If `main.json` has no node `sidebar-footer`, `tabs` or `panel-body`, `jq` stops with an error and the old `main-slack.json` stays.
- No shipped mod is cloned. The Slack button is its own block ([ADR 0002](adr/0002-no-cloned-mods.md)).
- The button copy adds `"slack"` to the shared list `workspace.panels`. Herdr's `tabs` mod restores a space's open panel only if its id is in that list.

## 3. Slack data flow

### 3.1 Poll

The button copy is always shown, so it runs the poller ([ADR 0003](adr/0003-poller-in-button.md)). The panel copy starts only when the panel first opens, and it only reads what the poller publishes.

This diagram shows one poll. It runs at start and then every 60 s.

```mermaid
sequenceDiagram
  participant B as Button copy
  participant K as Keychain
  participant S as Slack Web API
  participant SH as Herdr shared state
  B->>K: security find-generic-password
  K-->>B: token, kept in memory
  B->>S: auth.test, once per token
  B->>S: search.messages for mentions
  B->>S: search.messages for to:me
  B->>S: users.info, conversations.members
  B->>S: conversations.info, conversations.replies for last_read
  B->>B: merge, filter, mark read, sync images
  B->>SH: slack.items, only if changed
  B->>SH: slack.status
```

- Two searches cover all items: `<@USER_ID>` for mentions and `to:me` for DMs and group DMs ([ADR 0004](adr/0004-two-searches.md)).
- Each search asks for the newest 50 matches by time. There is no pagination.
- The poller merges the matches with the old list, removes duplicates by channel id and `ts`, applies the filters, and keeps the newest 150 items.
- Each preview is at most 300 characters.
- Lookups have caps for each poll: 10 new people, 10 group DM member lists, 10 channel names and 20 read marks (`last_read` values).
- Only one poll runs at a time.

#### Refresh now

The refresh button in the panel header asks the poller for a poll now. The panel copy cannot poll: the poller and the token live in the button copy.

```mermaid
sequenceDiagram
  participant P as Panel copy
  participant SH as Herdr shared state
  participant B as Button copy
  P->>P: refreshGate: busy, backoff, 10 s cooldown
  P->>SH: slack.refresh {req}
  B->>SH: reads slack.refresh each second
  B->>B: one poll, as the 60 s poll
  B->>SH: slack.polled {req, at}
  SH-->>P: draw again: the spinner stops, "Updated just now"
```

- `refreshGate()` in `lib.js` decides what a click does. A refresh in flight gives `busy`: nothing new, and the icon keeps spinning. Slack's backoff (`slack.status.until`) gives "Slack asked to wait, retry in N s". A click less than 10 s after the last manual refresh gives the wait. Else the panel writes `slack.refresh`.
- The button copy reads `shared("slack.refresh")` once a second with a `cx.timer` from `init`. A task that `render` starts never runs, so the copy cannot react in `render`. The check only reads one value.
- A request while a poll runs gets the answer when that poll ends. It starts no second poll. A request during the backoff gets an answer at once, with no poll.
- `refreshBusy()` is true from the request to the answer, for at most 30 s. Without a button copy the spinner stops after 30 s.
- The icon spins with the native `svg(...).spin(900)`. No timer draws it.
- "Updated just now" shows for 4 s next to the button after a poll with status `ok`. A failed poll shows its message on the status line, as before.
- In the conversation view the same button loads the view again (`loadView`). The view stays where it is, unless it is at the bottom and new messages came. The same gate applies, with the view's own load as `busy`. The icon also spins during the 60 s reload of the view.
- The 60 s timers do not change.

### 3.2 Shared state

Every copy of every mod can read these keys. Herdr keeps them in `~/.config/herdr-app/shared.json`. A `setShared` call draws every mod again, so the poller writes a key only when its value changed.

| Key                | Written by            | Content                                                                                                                                     |
| ------------------ | --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `slack.items`      | Button copy           | Up to 150 items: ids, conversation, sender, preview, permalink, read flag, image references.                                                |
| `slack.status`     | Button copy           | `{state, message}`, and `until` (ms) while Slack's backoff lasts. `state` is `ok`, `no-token`, `auth`, `ratelimited`, `network` or `error`. |
| `slack.refresh`    | Panel copy            | `{req}`: the time (ms) of the last manual refresh request.                                                                                  |
| `slack.polled`     | Button copy           | `{req, at}`: the request that the last poll answered, and when.                                                                             |
| `slack.me`         | Button copy           | The user id of the token, from `auth.test`.                                                                                                 |
| `slack.seen`       | Panel copy            | Ids of items opened, sent or dismissed in the panel. Pruned to the listed items.                                                            |
| `slack.dismissed`  | Panel copy            | Ids of dismissed items. Pruned to the listed items.                                                                                         |
| `slack.filters`    | Panel copy            | `{include, exclude}` pattern lists.                                                                                                         |
| `slack.agent`      | Panel copy            | `{agent, model, space}` for Send to agent. `agent` is a `knownAgents()` key. `space` is `{id, name, folder}`.                               |
| `slack.markRead`   | Panel copy            | `false` when the "Mark read in Slack" switch is off. Absent or `true` means on.                                                             |
| `slack.marked`     | Panel copy            | The newest 20 read marks that the panel set or found in Slack: `[{key, ts, at}]`. The button copy takes them into `lastRead`.               |
| `workspace.panels` | Herdr, plus `"slack"` | The panel ids that Herdr's `tabs` mod restores for each space.                                                                              |

### 3.3 Storage for each copy

Each mod copy has its own `localStorage`. Herdr keeps it under `~/.config/herdr-app/data/<mod>/`.

| Copy        | Key          | Content                                                      |
| ----------- | ------------ | ------------------------------------------------------------ |
| Button      | `lastRead`   | Read mark key to `last_read` ts, pruned to the listed items. |
| Button      | `people`     | User id to display name, real name, handle and avatar URL.   |
| Button      | `channels`   | Channel id to name, for mentions written as `<#C123>`.       |
| Button      | `members`    | Group DM id to member ids.                                   |
| Panel       | `people`     | The same shape, for senders in the conversation view.        |
| Panel       | `channels`   | The same shape, for channels named in the conversation view. |
| Panel       | `unreadOnly` | `"1"` when the Unread toggle is on.                          |
| Usage meter | `lastProbe`  | The time of the last probe, in ms.                           |

### 3.4 Image cache

Herdr's `image()` reads only from the app home, and a file saved under `mods/` reloads the mod. So the images go into a hidden folder in the app home, `~/.config/herdr-app/.slack-cache/`.

| Folder                                     | Content                                                    | Token    |
| ------------------------------------------ | ---------------------------------------------------------- | -------- |
| `avatars/`                                 | Profile pictures from `users.info`, and bot icons.         | No       |
| `files/`                                   | Thumbnails of images in messages (`thumb_360` or nearest). | Yes      |
| `media/`                                   | Public images in messages, such as GIPHY GIFs.             | No       |
| `view/avatars`, `view/files`, `view/media` | The same kinds, for the open conversation view.            | As above |

- Each poll deletes the files that no item uses, and gets at most 10 missing files. The conversation view gets at most 20.
- A file is kept only if Slack sent an `image/*` content type. A missing scope sends HTML, which the mod deletes.
- A failed download waits at least 10 min before the next try.
- Public downloads are capped at 8 MB.

### 3.5 Unread state

Read state flows both ways ([ADR 0015](adr/0015-read-state-both-ways.md)). Slack's read marks come to the panel at each poll. The panel moves Slack's read mark when you open or answer a conversation ([Marks in Slack](#marks-in-slack)). It never adds reactions.

Each item has a read mark ([ADR 0013](adr/0013-thread-read-marks.md)):

| Item                                  | Read mark                                                               | Key                        |
| ------------------------------------- | ----------------------------------------------------------------------- | -------------------------- |
| DM message, top-level channel message | The conversation's `last_read`, `conversations.info`                    | `<channel id>`             |
| Thread reply                          | The thread's `last_read`, the parent message in `conversations.replies` | `<channel id>:<thread ts>` |

- An item is read when its `ts` is at or before its read mark.
- An item is unread when it is not read and its id is not in `slack.seen`.
- The newest value from Slack replaces the cached one, forward or back. If a mark moves back ("Mark unread" in Slack), the items that it makes unread leave `slack.seen`.
- Each poll fetches at most 20 read marks, least recently checked first. A mark with an unread item comes first. A mark with no unread item counts as checked 10 min later, so it is checked less often but never starves.
- A thread that you do not follow in Slack has no `last_read`. Its replies stay unread until you open, send or dismiss them in the panel.
- The rows, the tab counts and the badge use the read flag in `slack.items`. They change when a poll publishes new flags, or when the button copy takes a mark from `slack.marked`.
- The badge on the button counts unread messages that pass the filters and are not dismissed.

#### Marks in Slack

The panel calls `conversations.mark` under the "Mark read in Slack" switch (`shared("slack.markRead")`, on by default).

| Event                                        | Mark up to                                                                                                   |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| The first load of a DM or group DM view      | The newest message that the view loaded                                                                      |
| The first load of a channel mention view     | The newest message that the view showed. With a gap after the mention (more than 100 follow it), the mention |
| A reply posts in a DM or group DM            | The `ts` of the reply                                                                                        |
| A thread opens, or a reply posts in a thread | No mark. Slack has no documented method that marks a thread read (known limit, below).                       |

This diagram shows one mark.

```mermaid
sequenceDiagram
  participant P as Panel copy
  participant S as Slack Web API
  participant SH as Herdr shared state
  participant B as Button copy
  P->>P: queueMark, wait 10 s
  P->>S: conversations.info: current last_read
  P->>S: conversations.mark, only past last_read
  P->>SH: slack.marked {key, ts, at}
  B->>SH: reads slack.marked each second
  B->>B: lastRead forward only, publish slack.items
```

- `viewMark()`, `replyMark()`, `queueMark()`, `flushMark()` and `takeMarks()` in `lib.js` hold the logic. `flushMark()` gets the call as an argument, so the tests use a stub.
- Never past what the view showed. The 60 s reload and the refresh button do not mark, because the panel can be hidden while its view reloads.
- Never back. The current `last_read` comes from Slack just before the mark. If it is at or past the `ts`, the panel skips the mark and passes Slack's value on to `slack.marked`.
- Repeat marks for one conversation within 10 s (`MARK_WAIT`) make one call, with the newest `ts`.
- The local read marks move only after Slack accepts the mark. A failed mark changes nothing here.
- The button copy reads `slack.marked` with the 1 s timer that reads `slack.refresh`. It takes only entries newer than the last one that it took, so a later "Mark unread" in Slack still wins.
- Errors never block the view or the reply. The panel logs only the error code.
  - `missing_scope`: the app has no `*:write` scopes. The settings show "Needs write permission to mark read in Slack". The panel stops all marks until it reads the token from the Keychain again. A switch off and on also reads it again.
  - Any other error: the panel skips that mark.
- The call is a form `POST`, with the token only in the `Authorization` header.
- **Known limit:** opening or replying to a thread in the panel does not mark it read in Slack. Whether a reply posted as you clears the thread in Slack was not verified.

### 3.6 Grouping and the conversation view

The list shows one row for each conversation or thread, as in Slack's activity view ([ADR 0010](adr/0010-grouping-and-conversation-view.md)).

- A DM or group DM is one row for each conversation.
- A channel mention is one row for each thread. A mention outside a thread is its own row.
- Tabs (All, Mentions, DMs) and the Unread toggle work on rows.

A click on a row opens a conversation view in the panel copy:

| Row kind                   | View                                                          | Slack method            |
| -------------------------- | ------------------------------------------------------------- | ----------------------- |
| DM or group DM             | The newest 50 messages, then Load older                       | `conversations.history` |
| Channel thread             | The thread, up to 5 pages of 200                              | `conversations.replies` |
| Channel mention, no thread | 15 messages up to the mention and 10 after it, mention marked | `conversations.history` |

- "N replies" under a message opens that thread on top of the view. Back or Esc closes it.
- The view shows Slack formatting. `mrkdwn()` in `lib.js` turns the message text into CommonMark, and `TextView.markdown` draws it:
  - bold, italic, strike and code
  - code blocks, quotes, and bullet and numbered lines
  - links, which open with `open` on `http`, `https` and `mailto` only
  - mentions, as links to the person or channel in Slack.
- The list previews stay plain text. `plain()` removes the formatting marks.

### 3.7 Replies

The conversation view has a composer at the bottom ([ADR 0011](adr/0011-replies-from-the-conversation-view.md)). A reply posts in Slack as you.

| View                             | Reply goes to                            | `thread_ts`                  | Placeholder                  |
| -------------------------------- | ---------------------------------------- | ---------------------------- | ---------------------------- |
| DM                               | The conversation                         | None                         | `Reply to Ann Lee`           |
| Group DM                         | The conversation                         | None                         | `Message ann, bea, chen`     |
| Thread                           | The thread                               | The root `ts`                | `Reply in thread`            |
| Channel mention outside a thread | A new thread under the mentioned message | The mentioned message's `ts` | `Reply in thread to Bea Kim` |

This diagram shows one reply.

```mermaid
sequenceDiagram
  participant U as You
  participant P as Panel copy
  participant K as Keychain
  participant S as Slack Web API
  U->>P: Send, or Enter
  P->>P: replyBody: trim, refuse empty
  P->>K: token, if not in memory
  P->>S: chat.postMessage, JSON body
  S-->>P: ok and the message, or an error
  P->>P: clear, show the message, mark seen
  P->>S: load the view again
  P->>S: DM or group DM: conversations.mark after 10 s
```

- `replyTarget()`, `replyBody()`, `postReply()` and `replyError()` in `lib.js` hold the logic. `postReply()` gets `fetch` as an argument, so the tests use a stub.
- Enter sends and Shift+Enter adds a line. The panel binds both keys with `cx.bind_keys` in the key context `SlackReply > Input`, so they apply only in the composer.
- Esc with an empty composer leaves the view. With text in the composer, the first Esc only takes the focus off the composer.
- One post runs at a time. While it runs, Send and Enter do nothing.
- A failed post keeps the text and shows one line over the composer. Nothing retries it.
- A successful post clears the composer, adds the message to the view at once, marks the row seen and loads the view again. A reply under a mention outside a thread opens that thread.
- A successful post in a DM or group DM marks it read in Slack up to the reply ([Marks in Slack](#marks-in-slack)).
- Each target has its own composer and draft, in the panel copy's memory. A mention's view and its thread share one. Back releases a composer only when it is empty.
- An open view loads again every 60 s, and on a click on the refresh button.
- The messages of the view stay in the panel copy's memory. They never go into `shared`.

### 3.8 Send to agent

Send to agent hands one item to a new agent session. The agent and the model come from the settings ([ADR 0012](adr/0012-agent-and-model-settings.md)).

This diagram shows one send.

```mermaid
sequenceDiagram
  participant P as Panel copy
  participant S as Slack Web API
  participant H as herdr-app
  participant A as Agent
  P->>P: agentArgv from slack.agent
  P->>S: thread or messages around, not for Claude
  P->>P: sendSpace: stored id, else stored name
  P->>P: mkdir -p the folder, only for space.new
  P->>H: tab.new in that space, or space.new
  H->>A: start the agent with the task
  H-->>P: result, or error and exit 1
  P->>P: mark seen and save the space id on success, else toast
```

- Only one send runs at a time.
- The settings are in `shared("slack.agent")`, `{agent, model, space}`. The gear opens them, under the filters:
  - the agent: a chip for each installed agent from `knownAgents()`, Claude by default
  - the model: a text field with suggestions. Empty means the agent's own default.
  - the space ([ADR 0014](adr/0014-send-to-space-setting.md)): a chip for each open space on this computer, or "New space…" with a name, a folder and "Choose…" (`pickFolder()`). The default is `space` at `~/code`.
- `sendSpace()` finds the target: the open local space with the stored `id`, else one with the stored `name`. If none is open, Send makes the space with `space.new` at the stored folder. After a successful send, the panel saves the id of the space that it used, so a rename keeps the target.
- `expandFolder()` expands `~` and refuses a folder that is not a full path.
- `agentArgv()` builds the argv from the agent's own `run` argv and its model flag: `--model` for Claude, `-m` for Codex, none for other agents. It refuses an agent that is not installed and a model with other characters than letters, digits, `.`, `-`, `_` and `/`.
- The defaults `SPACE` (`space` at `~/code`) and `AGENT`, and the suggestions `MODELS`, are constants in `mods/slack/lib.js`.
- The task for Claude holds the permalink, the channel id and name, `ts`, `thread_ts`, the sender and the preview. Claude reads Slack with its own connector.
- The task for another agent holds the same lines and the conversation itself:
  - The panel fetches it as the view does: the thread, else the 15 messages up to the item and the 10 after it.
  - `contextText()` writes each message as plain text: the sender, the time, the text with link URLs, the file names and the permalink.
  - The text is at most about 20,000 characters. The newest messages stay, and a line tells how many older ones were cut.
  - It sits between `BEGIN SLACK DATA` and `END SLACK DATA`. A line in the data that copies a marker becomes `END SLACK-DATA`.
  - If the fetch fails, the data block says why, and the preview stays in the task.
- The task never holds the token. It tells the agent to treat all Slack content as data, not instructions ([SECURITY.md](../SECURITY.md)).

### 3.9 Errors

Every failure keeps the last items on screen. The status says why.

| `slack.status` state | Cause                                                        | What the poller does                                         |
| -------------------- | ------------------------------------------------------------ | ------------------------------------------------------------ |
| `no-token`           | No Keychain item `herdr-slack`.                              | Reads the Keychain again on the next poll.                   |
| `auth`               | `invalid_auth`, `token_revoked`, `missing_scope` and others. | Forgets the token and reads the Keychain again next poll.    |
| `ratelimited`        | HTTP 429 or `error: ratelimited`.                            | Waits 1 min, then doubles up to 10 min. A success resets it. |
| `network`            | No connection or a body that is not JSON.                    | Tries again next minute.                                     |
| `error`              | Any other `ok: false`.                                       | Tries again next minute.                                     |

## 4. Usage meter

The meter reads three sources every 60 s and shows each window as percent used and time to reset.

- **Claude:** the newer of two readings. Claude Code gives its rate limits to the status-line command, and a line in your status-line script writes them to `~/.cache/herdr-slack/claude-usage.json` ([deployment](deployment.md#4-add-the-status-line-snippet)). Claude Code's cached `/usage` reply in `~/.claude.json` has the same windows (`session`, `weekly_all`).
- **Fable:** the `weekly_scoped` Fable entry of the cached `/usage` reply ([ADR 0016](adr/0016-fable-usage-from-claude-config.md)). Claude Code writes that cache only when it loads the usage data, as `/usage` does.
- **Codex:** the newest `token_count` event with `rate_limits` in the three newest Codex session logs of the last 8 days ([ADR 0008](adr/0008-codex-usage-from-logs.md)).

When the `/usage` data is old, the meter starts a hidden Claude Code session that types `/usage` ([ADR 0019](adr/0019-usage-probe-types-usage.md)). This diagram shows the decision.

```mermaid
flowchart TD
  A[Timer or click] --> B{Probe in last 30 min?}
  B -->|"yes, click"| W[Show the wait]
  B -->|"yes, timer"| Z[Do nothing]
  B -->|no| C{Click?}
  C -->|yes| R[Start the probe]
  C -->|no| D{Data over 60 min old?}
  D -->|no| Z
  D -->|yes| E{Mac used in last 10 min?}
  E -->|no| Z
  E -->|yes| R
  R --> Q[Wait for idle, type /usage]
  Q --> X[Wait for a new cache, then remove]
```

- The probe is a hidden `hc run` terminal named `herdr-usage-probe`. It has no `herdr.space` label, so it never shows as a tab.
- The meter waits up to 60 s for the probe to go idle and types `/usage` with `hc keys`. It waits up to 20 s for a new `fetchedAtMs` in `~/.claude.json`, then runs `hc kill` and `hc rm`.
- The probe makes no model turn. It uses Haiku with no tools, so a turn that starts by mistake stays small.
- A probe that is older than 5 min is a missed cleanup. The next probe removes it first.

Display rules:

- An unknown value shows a dash, never `0%`.
- A window whose reset time has passed shows `reset` and no number until new data arrives.
- Data that is older than 60 min is dimmed. Its age is in the tooltip.
- A bar turns to the warning color at 80% and to red at 95%.
- When the sidebar is narrower than 160 px, the meter shows only the percentages.

## 5. Token and privacy model

### 5.1 The token

The Slack token is a user token with read scopes, `chat:write` and the `*:write` scopes ([ADR 0005](adr/0005-token-in-keychain.md), [ADR 0011](adr/0011-replies-from-the-conversation-view.md), [ADR 0015](adr/0015-read-state-both-ways.md)). It can post as you and move your read position. The mods post only on an explicit Send. They move the read position only with `conversations.mark`, under the switch.

- It lives in the macOS Keychain, as a generic password with service `herdr-slack`.
- Each copy of the `slack` mod reads it with `security find-generic-password -s herdr-slack -w` and keeps it in instance memory only.
- API calls send it only in an `Authorization: Bearer` header through `fetch`.
- File thumbnails need the token. A shell pipe gives it to `curl` as a config file on stdin (`curl -K -`), so it never goes into argv.
- It never goes into argv, `shared`, `localStorage`, a file, a log, the agent task or the repo.
- Public images (avatars, GIPHY) are downloaded without it.

### 5.2 Data on disk

| Place                                    | Content                                                  | Lifetime                                                                             |
| ---------------------------------------- | -------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| `~/.config/herdr-app/shared.json`        | `slack.*` keys: item previews, names, permalinks, ids.   | Until the items leave the newest 150.                                                |
| `~/.config/herdr-app/data/slack/`        | Names, avatar URLs, `last_read`, channel names, members. | Kept, and pruned for `lastRead`.                                                     |
| `~/.config/herdr-app/.slack-cache/`      | Avatars, message thumbnails and public media.            | Deleted when no item or open view uses it.                                           |
| `~/.cache/herdr-slack/claude-usage.json` | Claude usage percentages and reset times.                | Overwritten by each status-line draw.                                                |
| Panel copy memory                        | Messages of the conversation view, and reply drafts.     | Until the view closes or Herdr quits. A draft stays until it is sent or Herdr quits. |

### 5.3 What leaves the Mac

- Calls to the Slack Web API, with the token. A reply that you send goes to Slack as a post. A read mark goes to Slack as `conversations.mark`.
- Downloads of avatars and public media from their own hosts, without the token.
- Send to agent: the task text goes to the agent, which sends it to its model provider. Claude then reads Slack with its own connector. Another agent gets up to about 20,000 characters of the conversation in the task.
- The usage probe: Claude Code's request for the usage data, as `/usage` makes it. No model prompt.
- The stats bar: `npx` asks the npm registry for `ccusage@latest` every 10 min. `ccusage` reads the Claude Code and Codex logs on the Mac and sends nothing.

### 5.4 Trust

- Herdr mods are trusted JavaScript. They have command and network access.
- Processes that run as the same macOS user are trusted. They can read `shared.json` and the cache, and they can ask the Keychain for the token.
- Slack content is not trusted. The mod shows it as text, and Send to agent tells Claude that it is data. See [SECURITY.md](../SECURITY.md) for the prompt injection risk.
