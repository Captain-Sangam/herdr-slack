# ADR 0018: A `/usage` call refreshes the Fable cache

- **Status:** Accepted, 2026-12-01. Replaces one rule of [ADR 0016](0016-fable-usage-from-claude-config.md): the meter only reads the cache and never refreshes it.

## Context

- The Fable row reads `cachedUsageUtilization` in `~/.claude.json` ([ADR 0016](0016-fable-usage-from-claude-config.md)).
- A sign-in or a logout in Claude Code deletes that key, together with `oauthAccount` and the other caches.
- Claude Code writes the key again only when it fetches usage, for example for `/usage`. A normal session does not write it. After a sign-in, the row showed a dash until the next `/usage`.
- `claude -p /usage` runs the local command. It fetches usage and writes the key. It sends no prompt to a model, so it costs no usage. It takes about 4 s with `--strict-mcp-config`.

## Decision

- Each 60 s refresh reads the Fable cache. If the key is missing or older than 60 min, the meter runs:

  ```sh
  claude -p --strict-mcp-config --no-session-persistence /usage
  ```

  in the home folder, with a 60 s timeout. Then it reads the cache again.

- One run in 30 min at most. The time of the last run is `localStorage` key `lastUsage`.
- The meter ignores the output. A failed run keeps the last good value.
- No run while `herdr-app check` loads the mod.

## Alternatives

| Alternative                                   | Why it lost                                                      |
| --------------------------------------------- | ---------------------------------------------------------------- |
| Keep the read-only rule                       | Each sign-in breaks the row until the user runs `/usage`.        |
| Call `/api/oauth/usage` with the Claude token | Needs the Claude OAuth token in the mod.                         |
| A Fable probe                                 | Costs part of the Fable limit that it measures.                  |
| Run `/usage` in the Haiku probe terminal      | The probe starts only for old Claude data, and it is a terminal. |

## Consequences

- The Fable row comes back within about 1 min of a sign-in.
- The meter starts `claude` at most once in 30 min, and only while the Fable data is missing or old.
- `--strict-mcp-config` skips the MCP servers. `--no-session-persistence` writes no transcript. Claude Code hooks still run.
- If `/usage` stops writing the cache, the row is dimmed or shows a dash, as before.
