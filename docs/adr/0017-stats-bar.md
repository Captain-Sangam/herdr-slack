# ADR 0017: A thin stats strip above the tab bar

- **Status:** Accepted, 2026-12-01. Changed 2026-12-02: 42 px high with 12 px text, as the tab bar, and the groups packed on the right.

## Context

- The user wants to see, at the top right: spaces, agents, subagents, shells, CPU, RAM, the MCP servers that run as Docker containers, and the month's cost.
- Of four mockups (a text strip, icons with bars, one button with a panel, labelled groups), the user picked labelled groups, with the flame icon beside the cost.
- `+`, Files and Changes are inside Herdr's own `tabs` mod. A block cannot go between them and the tabs.
- A layout block has a fixed width (`px`) or a share (`weight`). It cannot size to its content.
- The user's `monthly_costs` shell function runs `npx ccusage@latest monthly`.

## Decision

- A new mod `stats` in block `stats`: a 42 px row above `tabs-row`, full width, with the groups packed on the right. The height, the 12 px text (labels too), the 14 px icons and the 26 px hover shape match the tab bar.
- Four groups on one line, each a small label then its values, with a `HoverCard` for details:

| Group   | Values                                  | Source                                                                                                    | Refresh |
| ------- | --------------------------------------- | --------------------------------------------------------------------------------------------------------- | ------- |
| WORK    | Spaces, agents, subagents, shells       | `spaces()`, `terminals()`, `agents()` from Herdr                                                          | Live    |
| MACHINE | CPU and RAM percent, as rings           | `sysctl`, `vm_stat`, `ps`                                                                                 | 10 s    |
| MCP     | Running MCP containers, and others      | `docker ps` (containers with `mcp` in the image or name), then `docker stats --no-stream` for CPU and RAM | 30 s    |
| BURN    | Month cost and today's cost, flame icon | `npx --yes ccusage@latest daily --since <month start> --json`                                             | 10 min  |

- An agent is an agent terminal without a `parent`. A subagent has one. A shell is any other live terminal.
- RAM used is app memory + wired + compressed, as Activity Monitor counts it.
- Claude cost is the `claude-*` models. Codex cost is every other model.
- The four hover cards share one design, picked from four mockups: "Tiles". Each card is 352 px wide, with a title and a pill, rows of tiles (an upper-case label over a 16 px value), panels for tables, and a footer line. Its surface colors are fixed (card `#1a1d23`, tile `#20242b`, border `#2f343d`), as the user approved them. Done and running containers are soft green `#86cfa0`, never blue.
- The MCP card shows 5 containers a page, each with CPU and RAM from `docker stats --no-stream`.

## Alternatives

| Alternative                     | Why it lost                                                      |
| ------------------------------- | ---------------------------------------------------------------- |
| Stats left of Files and Changes | Needs a change to Herdr's shipped `tabs` mod.                    |
| Stats in the tab bar, two lines | Built first. Too thick, and it took 670 px from the tabs.        |
| Resize the block to its content | `layout.resize` from render is a loop risk for a few px.         |
| Install `ccusage` globally      | One more setup step. `npx` is what `monthly_costs` already uses. |

## Consequences

- The window has 42 px less height for terminals. The tab bar keeps its full width.
- BURN needs Node and the npm registry. When `npx` fails, the bar keeps the last value and the card shows the error.
- MCP shows "Docker off" when `docker ps` fails. When `docker stats` fails, the card shows the containers without CPU and RAM.
- `docker stats --no-stream` takes about 2 s every 30 s.
- Cost is at API rates. It is not what a subscription bills.
