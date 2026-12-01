# ADR 0016: Fable usage comes from the cached `/usage` reply

- **Status:** Accepted, 2026-12-01. [ADR 0018](0018-fable-usage-refresh.md) replaces the rule that the meter only reads the cache: a sign-in deletes it, so the meter runs `claude -p /usage` to write it again.

## Context

- Fable has its own weekly limit, apart from the Claude 7-day limit.
- The status-line JSON has only `five_hour`, `seven_day` and `spend_limit`. It has no Fable window.
- A Claude response carries the Fable window only when the request goes to Fable.
- Claude Code keeps its last `/usage` reply in `~/.claude.json`, key `cachedUsageUtilization`. Its `limits` list has a `weekly_scoped` entry for Fable. Claude Code refreshes it while sessions run. (Not correct: only a usage fetch, for example `/usage`, writes it. See [ADR 0018](0018-fable-usage-refresh.md).)

## Decision

- Every 60 s, the meter reads `~/.claude.json` and shows the `weekly_scoped` entry whose `scope.model.display_name` is `Fable` as the row `Fable 7d`.
- The data age is `cachedUsageUtilization.fetchedAtMs`.
- The meter keeps only the percent and the reset time. It reads nothing else from the file.
- The Haiku probe does not refresh this row, so the row shows no spinner.

## Alternatives

| Alternative                                   | Why it lost                                                   |
| --------------------------------------------- | ------------------------------------------------------------- |
| A Fable probe                                 | Costs part of the Fable limit that it measures.               |
| Call `/api/oauth/usage` with the Claude token | Needs the Claude OAuth token in the mod. The data is on disk. |
| A field from the status line                  | The status line has no Fable window.                          |

## Consequences

- The Fable row needs no setup.
- If no Claude Code session ran in the last hour, the row is dimmed and the tooltip shows its age.
- If Claude Code changes the cache format, the row shows a dash until the parser changes.
