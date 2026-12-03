# ADR 0016: Fable usage comes from the cached `/usage` reply

- **Status:** Accepted, 2026-12-01. Changed 2026-12-03 by [ADR 0019](0019-usage-probe-types-usage.md): Claude Code does not refresh the cache while sessions run, so the probe types `/usage`.

## Context

- Fable has its own weekly limit, apart from the Claude 7-day limit.
- The status-line JSON has only `five_hour`, `seven_day` and `spend_limit`. It has no Fable window.
- A Claude response carries the Fable window only when the request goes to Fable.
- Claude Code keeps its last `/usage` reply in `~/.claude.json`, key `cachedUsageUtilization`. Its `limits` list has a `weekly_scoped` entry for Fable. Claude Code writes it only when it loads the usage data, as `/usage` does (ADR 0019).

## Decision

- Every 60 s, the meter reads `~/.claude.json` and shows the `weekly_scoped` entry whose `scope.model.display_name` is `Fable` as the row `Fable 7d`.
- The data age is `cachedUsageUtilization.fetchedAtMs`.
- The meter keeps only the percent and the reset time. It reads nothing else from the file.
- The probe refreshes this row (ADR 0019), so the row shows the probe's spinner.

## Alternatives

| Alternative                                   | Why it lost                                                   |
| --------------------------------------------- | ------------------------------------------------------------- |
| A Fable probe                                 | Costs part of the Fable limit that it measures.               |
| Call `/api/oauth/usage` with the Claude token | Needs the Claude OAuth token in the mod. The data is on disk. |
| A field from the status line                  | The status line has no Fable window.                          |

## Consequences

- The Fable row needs no setup.
- If no probe ran in the last hour, for example while the Mac is idle, the row is dimmed and the tooltip shows its age.
- If Claude Code changes the cache format, the row shows a dash until the parser changes.
