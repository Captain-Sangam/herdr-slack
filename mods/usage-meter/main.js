// Claude 5h, Claude 7d, Fable 7d and Codex use, above Settings in the sidebar.
// Claude numbers come from the status line's cache or Claude Code's /usage cache,
// whichever is newer. Fable comes from the /usage cache only. When that is over an
// hour old and the Mac is in use (or on a click), a hidden Claude Code session types
// /usage, which refreshes it with no model turn (ADR 0019).

import { View, div, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { exec, hc, home, readTextFile, theme, layout, notify } from "herdr";
import {
  parseClaude,
  parseUsage,
  newer,
  parseCodex,
  cell,
  windowName,
  idleSeconds,
  probeDue,
  span,
  MINUTE,
  STALE,
  PROBE_EVERY,
} from "./lib.js";

const PROBE = "herdr-usage-probe";
// Slash commands stay on for /usage. Haiku, no tools and a one-word system prompt keep
// any turn that starts by mistake small.
const PROBE_ARGV = [
  "claude",
  "--model",
  "claude-haiku-5-5",
  "--strict-mcp-config",
  "--tools",
  "",
  "--system-prompt",
  "Reply with ok.",
];
const USAGE_KEYS = ["/", "u", "s", "a", "g", "e"];
// The newest three Codex rollouts of the last 8 days, only their last lines.
const CODEX = `find "$HOME/.codex/sessions" -name 'rollout-*.jsonl' -mtime -8 -exec ls -t {} + 2>/dev/null | head -3 | while IFS= read -r f; do tail -n 400 "$f" | grep '"token_count"' | tail -n 20; done`;

function find(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = find(child, id);
    if (found) return found;
  }
  return null;
}
// The sidebar's rail goes by its width, as in workspace-chrome.
const narrow = () => (find(layout(), "sidebar")?.size?.px ?? Infinity) < 160;

export default class UsageMeter extends View {
  init(_props, cx) {
    this.claude = null;
    this.usage = null;
    this.codex = null;
    this.probing = false;
    this.refresh(cx, false);
    cx.timer.every(60000, (cx) => this.refresh(cx, false));
  }

  cachePath() {
    return `${home()}/.cache/herdr-slack/claude-usage.json`;
  }

  async readUsage() {
    return parseUsage(
      await readTextFile(`${home()}/.claude.json`).catch(() => null),
    );
  }

  refresh(cx, manual) {
    cx.spawn(async (cx) => {
      // A torn or missing read keeps the last good value.
      this.claude =
        parseClaude(await readTextFile(this.cachePath()).catch(() => null)) ??
        this.claude;
      this.usage = (await this.readUsage()) ?? this.usage;
      const codex = await exec("sh", ["-c", CODEX]).catch(() => null);
      this.codex = parseCodex(codex?.stdout) ?? this.codex;
      cx.notify();
      await this.maybeProbe(cx, manual);
    });
  }

  async maybeProbe(cx, manual) {
    if (this.probing) return;
    // Only the probe refreshes the /usage cache, and the Claude rows are never older.
    const now = Date.now(),
      at = this.usage?.at ?? null,
      last = Number(localStorage.getItem("lastProbe")) || 0;
    let idle = null;
    if (
      !manual &&
      last + PROBE_EVERY <= now &&
      (at == null || now - at > STALE)
    ) {
      const r = await exec("ioreg", [
        "-c",
        "IOHIDSystem",
        "-r",
        "-k",
        "HIDIdleTime",
        "-d",
        "1",
      ]).catch(() => null);
      idle = idleSeconds(r?.stdout);
    }
    const due = probeDue({ at, idle, last, now, manual });
    if (manual && !due.probe) {
      notify({
        title: "Claude usage",
        body: `A new check is allowed in ${span(due.wait / 1000)} (one every 30 min).`,
        level: "info",
        timeout: 4000,
      });
      return;
    }
    if (due.probe) await this.probe(cx, manual);
  }

  // ADR 0019: a hidden Claude Code session types /usage, which rewrites the /usage cache
  // in ~/.claude.json. The meter waits for the new cache, then removes the session.
  async probe(cx, manual) {
    this.probing = true;
    localStorage.setItem("lastProbe", String(Date.now()));
    cx.notify();
    let started = false;
    try {
      if (!(await this.sweep())) return;
      const r = await hc([
        "run",
        "--bg",
        "--no-notify",
        "--no-parent",
        "--name",
        PROBE,
        "--cwd",
        `${home()}/code`,
        "--",
        ...PROBE_ARGV,
      ]);
      if (r.code !== 0)
        throw new Error(r.stderr.trim() || `hc run exited ${r.code}`);
      started = true;
      if (!(await this.until(cx, 60, () => this.idle())))
        throw new Error("Claude Code did not get ready in 60 s");
      const before = (await this.readUsage())?.at ?? null;
      await hc(["keys", PROBE, ...USAGE_KEYS]);
      await cx.sleep(400);
      await hc(["keys", PROBE, "enter"]);
      const fresh = await this.until(cx, 20, async () => {
        const u = await this.readUsage();
        return u && u.at !== before ? u : null;
      });
      if (!fresh) throw new Error("/usage did not refresh the usage cache");
      this.usage = fresh;
    } catch (e) {
      console.log(`usage-meter: probe failed: ${e?.message ?? e}`);
      if (manual)
        notify({
          title: "Claude usage check failed",
          body: String(e?.message ?? e),
          level: "error",
        });
    } finally {
      if (started) await this.remove();
      this.probing = false;
      cx.notify();
    }
  }

  // Calls check every 500 ms until it gives a value, for at most `seconds`.
  async until(cx, seconds, check) {
    for (let i = 0; i < seconds * 2; i++) {
      const v = await check();
      if (v) return v;
      await cx.sleep(500);
    }
    return null;
  }

  // Claude Code in the probe is up and waits for input.
  async idle() {
    const r = await hc(["get", PROBE, "--json"]).catch(() => null);
    try {
      return JSON.parse(r?.stdout)?.status?.state === "idle";
    } catch {
      return false;
    }
  }

  // A probe older than 5 min is a missed cleanup: kill and remove it. A younger live one
  // is still running, so no second probe starts.
  async sweep() {
    const r = await hc(["get", PROBE, "--json"]).catch(() => null);
    if (r?.code !== 0) return true;
    let t = null;
    try {
      t = JSON.parse(r.stdout);
    } catch {}
    if (t?.state === "live" && Date.now() - (t.created_ms ?? 0) < 5 * MINUTE)
      return false;
    await this.remove();
    return true;
  }

  async remove() {
    await hc(["kill", PROBE]).catch(() => null);
    await hc(["rm", PROBE]).catch(() => null);
  }

  async close() {
    if (this.probing) {
      await exec("hc", ["kill", PROBE]).catch(() => null);
      await exec("hc", ["rm", PROBE]).catch(() => null);
    }
  }

  rows(now) {
    const c = newer(this.claude, this.usage),
      f = this.usage,
      x = this.codex;
    const rows = [
      {
        id: "c5",
        label: "Claude 5h",
        ...cell(c?.five, c?.at, now),
        w: c?.five,
      },
      {
        id: "c7",
        label: "Claude 7d",
        ...cell(c?.week, c?.at, now),
        w: c?.week,
      },
      {
        id: "f7",
        label: "Fable 7d",
        ...cell(f?.fable, f?.at, now),
        w: f?.fable,
      },
      {
        id: "x1",
        label: `Codex ${x?.primary ? windowName(x.primary.minutes) : "7d"}`,
        ...cell(x?.primary, x?.at, now),
        w: x?.primary,
      },
    ];
    if (x?.secondary)
      rows.push({
        id: "x2",
        label: `Codex ${windowName(x.secondary.minutes)}`,
        ...cell(x.secondary, x.at, now),
        w: x.secondary,
      });
    return rows;
  }

  render(cx) {
    const t = theme(),
      now = Date.now(),
      rows = this.rows(now),
      rail = narrow();
    // A measured value, not unknown and not past its reset.
    const known = (r) => Boolean(r.pct) && r.pct !== "–";
    const level = (r) =>
      !known(r)
        ? t.dim
        : r.w.pct >= 95
          ? t.ansi1
          : r.w.pct >= 80
            ? t.blocked
            : t.foreground;
    // Stale rows are dimmed; their age is in the tooltip.
    const color = (r) => (r.stale ? t.dim : level(r));
    const tip = (r) =>
      `${r.label}: ${r.pct || "–"} ${r.reset === "reset" ? "(reset, waiting for new data)" : `resets in ${r.reset}`}${r.age ? `, data ${r.age} old` : ""}`;
    const spinner = () =>
      svg("mods/workspace-chrome/spinner.svg")
        .size(10)
        .flex_none()
        .text_color(t.dim)
        .spin(900);
    const root = v_flex()
      .id("usage")
      .size_full()
      .justify_center()
      .bg(t.chrome)
      .border_t(1)
      .border_color(t.border)
      .cursor_pointer()
      .hover((s) => s.bg(t.hover))
      .on_click((_e, cx) => this.refresh(cx, true));
    if (rail) {
      return root
        .items_center()
        .gap(4)
        .text_size(10.5)
        .children(
          rows.map((r) =>
            div()
              .id(`rail-${r.id}`)
              .whitespace_nowrap()
              .tooltip(tip(r))
              .text_color(color(r))
              .child(r.reset === "reset" ? "↻" : r.pct),
          ),
        );
    }
    // Fixed columns: label and bar (flexible), percent, reset time. Nothing wraps.
    // The 140 px block (layout/main-slack.jq) minus the rows leaves equal space above,
    // between and below them: 10 px for 4 rows, 5 px for 5.
    return root
      .px(16)
      .gap(rows.length > 4 ? 5 : 10)
      .text_size(12)
      .children(
        rows.map((r) =>
          h_flex()
            .id(`row-${r.id}`)
            .h(22)
            .gap(8)
            .items_center()
            .tooltip(tip(r))
            .child(
              v_flex()
                .flex_1()
                .min_w(0)
                .gap(3)
                .child(
                  h_flex()
                    .min_w(0)
                    .gap(5)
                    .items_center()
                    .child(
                      div()
                        .min_w(0)
                        .truncate()
                        .text_color(r.stale ? t.dim : t.muted)
                        .child(r.label),
                    )
                    .when(this.probing && !r.id.startsWith("x"), (el) =>
                      el.child(spinner()),
                    ),
                )
                .child(
                  div()
                    .w_full()
                    .h(3)
                    .rounded(2)
                    .bg(t.border)
                    .when(known(r), (el) =>
                      el.child(
                        div()
                          .h_full()
                          .rounded(2)
                          .bg(color(r))
                          .w(`${Math.min(100, Math.max(0, r.w.pct))}%`),
                      ),
                    ),
                ),
            )
            .child(
              div()
                .w(36)
                .flex_none()
                .whitespace_nowrap()
                .text_right()
                .text_color(color(r))
                .child(r.pct),
            )
            .child(
              div()
                .w(50)
                .flex_none()
                .whitespace_nowrap()
                .text_right()
                .text_color(t.dim)
                .child(r.reset),
            ),
        ),
      );
  }
}
