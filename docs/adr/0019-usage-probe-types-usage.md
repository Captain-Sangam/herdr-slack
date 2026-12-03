# ADR 0019: The probe types `/usage`

- **Status:** Accepted, 2026-12-03. Supersedes [ADR 0007](0007-haiku-usage-probe.md) for how the probe refreshes the data. Corrects a premise of [ADR 0016](0016-fable-usage-from-claude-config.md).

## Context

- The Fable row reads Claude Code's cached `/usage` reply in `~/.claude.json` (ADR 0016). ADR 0016 assumed that Claude Code refreshes this cache while sessions run. That is wrong.
  - Claude Code writes `cachedUsageUtilization` only when it loads the usage data, as the `/usage` command does.
  - On 2026-12-02 the cache was 22 hours old, after four new Claude Code sessions had started and worked.
  - So the Fable row was dimmed nearly all the time. It showed 0% while the real use was 11%.
- The Haiku probe of ADR 0007 makes a model turn. The status line then refreshes the Claude 5h and 7d rows, but not the `/usage` cache, so not Fable.
- The cached `/usage` reply also has the 5-hour session limit and the 7-day limit of all models, with their reset times.
- A test on 2026-12-02: `/usage`, typed as keys into a hidden Claude Code session, rewrote the cache within 1 s. The session made no model turn and cost nothing.
- `hc send` gives text to the session as a message, not as typed input. So `/usage` sent that way is a model prompt, not a command. `hc keys` types keys.

## Decision

- The probe starts a hidden Claude Code session, as before, in `~/code`, with slash commands on. It keeps Haiku, no tools and the "Reply with ok." system prompt, so a turn that starts by mistake stays small.
- The meter waits up to 60 s for the session to be idle (`hc get`, `status.state`). Then it types `/ u s a g e` with `hc keys`, waits 400 ms, and presses Enter.
- The meter reads `~/.claude.json` every 500 ms for up to 20 s, until `fetchedAtMs` changes. Then it removes the session with `hc kill` and `hc rm`.
- The meter reads three windows from the cache:

| Row       | Entry in `limits`                                          |
| --------- | ---------------------------------------------------------- |
| Claude 5h | `kind` `session`                                           |
| Claude 7d | `kind` `weekly_all`                                        |
| Fable 7d  | `kind` `weekly_scoped`, `scope.model.display_name` `Fable` |

- The Claude 5h and 7d rows show the newer of two readings: the status-line cache or the `/usage` cache.
- When the probe runs: the same rules as ADR 0007, with the age of the `/usage` cache. That is, when the cache is older than 60 min and the Mac was in use in the last 10 min, or on a click. At most one probe in 30 min.
- A reset time can have six digits of a second. The meter cuts them to three before `Date.parse`, which is all that QuickJS reads.

## Alternatives

| Alternative                                   | Why it lost                                                            |
| --------------------------------------------- | ---------------------------------------------------------------------- |
| The Haiku probe (ADR 0007)                    | A model turn, and it does not refresh Fable.                           |
| `hc send /usage`                              | Arrives as a message, so it starts a model turn.                       |
| Call `/api/oauth/usage` with the Claude token | Needs Claude Code's OAuth token in the mod. The command does the same. |
| A one-word Fable turn                         | Costs part of the Fable limit that it measures.                        |
| Ask the user to run `/usage` now and then     | The row stays stale between runs.                                      |

## Consequences

- A probe makes no model turn. It costs no tokens.
- All three Claude rows are fresh after a probe, so the probe runs about once an hour while you use the Mac.
- The probe depends on Claude Code's `/usage` command and its cache key. If either changes, the probe fails with a logged error, a click shows a toast, and the rows show their age.
- If `~/code` is not a trusted folder in Claude Code, the session stops at the trust question, the probe times out and removes it.
