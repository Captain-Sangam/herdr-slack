// The stats strip: one thin line above the tab bar, the full width of it. WORK, MACHINE,
// MCP and BURN groups packed on the right, each a label and its values on one line, each
// with a hover card. Spaces, agents and terminals are live from Herdr. The rest
// is polled from init (render cannot start tasks):
// - MACHINE every 10 s: sysctl, vm_stat and ps.
// - MCP every 30 s: running Docker containers with "mcp" in the image or name.
// - BURN every 10 min: `npx ccusage@latest daily` for this month, as the user's
//   monthly_costs shell function runs it.
// The wolf landscape of `scene.js` fills the empty left part (ADR 0018).

import { View, div, svg, PathBuilder, Background } from "gpui-kit";
import { h_flex, v_flex, HoverCard } from "gpui-base";
import { exec, theme, spaces, agents, terminals } from "herdr";
import {
  MONTHS,
  ymd,
  work,
  parseMachine,
  parseMcp,
  pageOf,
  parseBurn,
  money,
  gb,
  size,
  short,
  arc,
} from "./lib.js";
import Scene from "./scene.js";

// Bright on purpose, the same in every theme, so the two agents stand apart at a glance.
const CLAUDE = "#ff7a3d";
const CODEX = "#b07cff";
// The MACHINE card: the CPU line and the three parts of used RAM.
const CPU_LINE = "#4ade80";
const RAM_APP = "#2dd4bf";
const RAM_WIRED = "#facc15";
const RAM_COMPRESSED = "#f472b6";
// The hover cards: design D, "Tiles", as approved. Fixed like the colors above.
const CARD = "#1a1d23";
const CARD_LINE = "#2f343d";
const TILE = "#20242b";
const TRACK = "#2a2f37";
const MUTED = "#9aa0a8";
const DONE = "#86cfa0";
const SEC = 1000;
const MIN = 60 * SEC;
const MACHINE =
  "sysctl -n hw.ncpu hw.memsize; vm_stat; echo ---; ps -A -o %cpu=,rss=,comm=";
const LONG =
  "January February March April May June July August September October November December".split(
    " ",
  );

export default class Stats extends View {
  init(_props, cx) {
    this.machine = null;
    this.cpuHist = []; // the last 30 CPU samples: 5 min
    this.mcp = null;
    this.mcpPage = 0;
    this.burn = null;
    this.burnAt = null;
    this.burnError = null;
    this.burnBusy = false;
    this.scene = cx.new(Scene);
    this.pollMachine(cx);
    this.pollMcp(cx);
    this.pollBurn(cx);
    cx.timer.every(10 * SEC, (cx) => this.pollMachine(cx));
    cx.timer.every(30 * SEC, (cx) => this.pollMcp(cx));
    cx.timer.every(10 * MIN, (cx) => this.pollBurn(cx));
  }

  pollMachine(cx) {
    cx.spawn(async (cx) => {
      const r = await exec("sh", ["-c", MACHINE]).catch(() => null);
      const m = parseMachine(r?.stdout);
      if (m) {
        this.machine = m;
        this.cpuHist = [...this.cpuHist, m.cpu].slice(-30);
      }
      cx.notify();
    });
  }

  // A failed `docker ps` (no Docker, or its VM is stopped) shows as "off". A failed
  // `docker stats` (about 2 s) only leaves the CPU and RAM columns empty.
  pollMcp(cx) {
    cx.spawn(async (cx) => {
      const json = ["--format", "{{json .}}"];
      const r = await exec("docker", ["ps", ...json], {
        timeout: 15 * SEC,
      }).catch(() => null);
      if (r?.code !== 0) {
        this.mcp = { off: true };
        return cx.notify();
      }
      const s = await exec("docker", ["stats", "--no-stream", ...json], {
        timeout: 20 * SEC,
      }).catch(() => null);
      this.mcp = parseMcp(r.stdout, s?.code === 0 ? s.stdout : "");
      cx.notify();
    });
  }

  // A failed run keeps the last good value and shows the error in the card.
  pollBurn(cx) {
    if (this.burnBusy) return;
    this.burnBusy = true;
    cx.spawn(async (cx) => {
      const now = new Date();
      const since = ymd(
        new Date(now.getFullYear(), now.getMonth(), 1),
      ).replaceAll("-", "");
      try {
        const r = await exec(
          "npx",
          ["--yes", "ccusage@latest", "daily", "--since", since, "--json"],
          { timeout: 3 * MIN },
        );
        const b = r.code === 0 ? parseBurn(r.stdout, ymd(now)) : null;
        if (!b)
          throw new Error(
            r.stderr.trim().split("\n").pop() || `ccusage exited ${r.code}`,
          );
        this.burn = b;
        this.burnAt = Date.now();
        this.burnError = null;
      } catch (e) {
        this.burnError = String(e?.message ?? e);
      } finally {
        this.burnBusy = false;
        cx.notify();
      }
    });
  }

  // A 14 px ring, the size of the tab bar's icons: a full track, then the used part from 12 o'clock.
  ring(pct, color, t) {
    const c = 7,
      r = 5.5,
      w = 2;
    const layer = (path, col) =>
      window.paint_path(path, col).absolute().top(0).left(0).size_full();
    const track = PathBuilder.stroke(w)
      .move_to(c, c - r)
      .arc_to(r, r, 0, false, true, c, c + r)
      .arc_to(r, r, 0, false, true, c, c - r)
      .build();
    const segs = pct == null ? null : arc(pct, c, r);
    return div()
      .size(14)
      .flex_none()
      .relative()
      .child(layer(track, t.border))
      .when(Boolean(segs), (el) => {
        let p = PathBuilder.stroke(w).move_to(c, c - r);
        for (const s of segs) p = p.arc_to(r, r, 0, s.large, true, ...s.to);
        return el.child(layer(p.build(), color));
      });
  }

  // A line chart of the CPU samples with a faint area under it. The top is the peak
  // plus some room, at least 20%, so a quiet Mac still shows its shape.
  spark(hist, color, height) {
    const n = hist.length;
    const top = Math.max(20, ...hist) * 1.15;
    const pts = hist.map((p, i) => [
      `${(i / (n - 1)) * 100}%`,
      `${100 - (p / top) * 100}%`,
    ]);
    const line = pts
      .reduce(
        (b, [x, y], i) => (i ? b.line_to(x, y) : b.move_to(x, y)),
        PathBuilder.stroke(1.5),
      )
      .build();
    const area = PathBuilder.fill()
      .add_polygon([["0%", "100%"], ...pts, ["100%", "100%"]], true)
      .build();
    const layer = (path, bg) =>
      window.paint_path(path, bg).absolute().top(0).left(0).size_full();
    return div()
      .w_full()
      .h(height)
      .relative()
      .child(layer(area, Background.solid(color).opacity(0.12)))
      .child(layer(line, color));
  }

  render(_cx) {
    const t = theme(),
      now = new Date(),
      w = work(terminals(), agents(), spaces()),
      m = this.machine,
      x = this.mcp,
      b = this.burn;
    const level = (p) =>
      p >= 90 ? t.ansi1 : p >= 75 ? t.blocked : t.foreground;
    const pct = (part, all) => (all > 0 ? (part / all) * 100 : 0);
    const dim = (s) => div().text_color(t.dim).child(s);
    const muted = (s) => div().text_color(MUTED).child(s);
    const dot = (color) => div().size(6).rounded(3).flex_none().bg(color);

    // ── The card system: design D, "Tiles" ──
    // A 352 px card: a title with a pill, rows of tiles and panels, a footer line.
    const card = (title, pill, body, foot) =>
      v_flex()
        .w(352)
        .px(8)
        .py(6)
        .gap(6)
        .rounded(12)
        .border_1()
        .border_color(CARD_LINE)
        .bg(CARD)
        .text_size(12)
        .text_color(t.foreground)
        .child(
          h_flex()
            .h(32)
            .pl(6)
            .pr(4)
            .items_center()
            .justify_between()
            .gap(8)
            .child(div().text_size(13).font_weight(600).child(title))
            .when(Boolean(pill), (el) =>
              el.child(
                div()
                  .text_size(11)
                  .text_color(MUTED)
                  .bg(TILE)
                  .rounded(999)
                  .px(9)
                  .py(3)
                  .child(pill),
              ),
            ),
        )
        .children(body)
        .when(Boolean(foot), (el) => el.child(foot));
    const footer = (left, right) =>
      h_flex()
        .h(26)
        .px(6)
        .items_center()
        .justify_between()
        .gap(8)
        .text_size(11)
        .text_color(t.dim)
        .child(div().min_w(0).truncate().child(left))
        .when(Boolean(right), (el) => el.child(right));
    // Tiles in a row: the same width (base 0, equal grow) and the same height.
    const tiles = (...list) => h_flex().items_stretch().gap(6).children(list);
    const cap = (text) =>
      div()
        .text_size(10)
        .line_height("14px")
        .font_weight(600)
        .text_color(MUTED)
        .child(text.toUpperCase());
    const tile = (label, ...content) =>
      v_flex()
        .flex_basis(0)
        .flex_grow(1)
        .min_w(0)
        .bg(TILE)
        .rounded(8)
        .p(10)
        .gap(6)
        .child(cap(label))
        .children(content);
    const panel = (...content) =>
      v_flex().bg(TILE).rounded(8).p(10).gap(4).children(content);
    const big = (text, color = t.foreground) =>
      div()
        .text_size(16)
        .line_height("20px")
        .font_weight(600)
        .text_color(color)
        .child(text);
    // A value with an optional dot before it and a short note after it.
    const value = (text, { color, mark, note } = {}) =>
      h_flex()
        .gap(6)
        .items_center()
        .when(Boolean(mark), (el) => el.child(dot(mark)))
        .child(big(text, color))
        .when(note != null, (el) =>
          el.child(
            div()
              .min_w(0)
              .truncate()
              .text_size(11)
              .text_color(MUTED)
              .child(note),
          ),
        );
    const meter = (p, color) =>
      h_flex()
        .h(4)
        .rounded(2)
        .overflow_hidden()
        .bg(TRACK)
        .child(div().h_full().w(`${p}%`).bg(color));
    const thead = (...cols) =>
      h_flex()
        .gap(8)
        .pb(2)
        .text_size(10)
        .font_weight(600)
        .text_color(MUTED)
        .children(cols);
    const tline = (...cols) =>
      h_flex().h(22).items_center().gap(8).children(cols);
    const col = (width, text, color) =>
      div()
        .w(width)
        .flex_none()
        .text_right()
        .truncate()
        .when(Boolean(color), (el) => el.text_color(color))
        .child(text);
    const name = (text, extra) =>
      h_flex()
        .flex_1()
        .min_w(0)
        .gap(4)
        .child(div().min_w(0).truncate().child(text))
        .when(Boolean(extra), (el) =>
          el.child(div().flex_none().text_color(MUTED).child(extra)),
        );
    const lead = (text) => div().flex_1().child(text);

    // WORK
    const st = w.status;
    const apps = Object.entries(w.apps).sort((a, b) => b[1] - a[1]);
    const appsAll = apps.reduce((n, [, k]) => n + k, 0);
    const appColor = (app) =>
      /claude/i.test(app) ? CLAUDE : /codex/i.test(app) ? CODEX : MUTED;
    const state = (label, n, mark, color) =>
      tile(label, value(String(n), { mark, color: n ? color : MUTED }));
    const workCard = card(
      "Agents",
      `${w.agents + w.sub} total`,
      [
        tiles(
          tile("Main", big(String(w.agents))),
          tile("Sub", big(String(w.sub))),
        ),
        tiles(
          state("Working", st.working, t.working, t.working),
          state("Blocked", st.blocked, t.blocked, t.blocked),
          state("Done", st.done, DONE, t.foreground),
          state("Idle", st.idle, t.idle, t.foreground),
        ),
        ...(apps.length
          ? [
              tiles(
                ...apps.map(([app, k]) => {
                  const p = Math.round(pct(k, appsAll));
                  return tile(
                    app,
                    value(String(k), { mark: appColor(app), note: `${p}%` }),
                    meter(p, appColor(app)),
                  );
                }),
              ),
            ]
          : []),
      ],
      footer(`${w.spaces} spaces · ${w.shells} shells`),
    );

    // MACHINE
    const ram = m ? pct(m.used, m.total) : null;
    const hist = this.cpuHist;
    const mins = Math.max(1, Math.round(((hist.length - 1) * 10) / 60));
    const part = (bytes, color) =>
      div()
        .h_full()
        .w(`${pct(bytes, m.total)}%`)
        .rounded(2)
        .bg(color);
    const machineCard = card(
      "This Mac",
      m ? `${m.cores} cores · ${gb(m.total)} GB` : null,
      !m
        ? [panel(muted("Reading…"))]
        : [
            tiles(
              tile(
                "CPU",
                value(`${Math.round(m.cpu)}%`, {
                  color: level(m.cpu),
                  note: `peak ${Math.round(Math.max(...hist))}%, ${mins} min`,
                }),
                div().flex_1(),
                hist.length < 2
                  ? div()
                      .h(28)
                      .text_size(11)
                      .text_color(MUTED)
                      .child("Collecting…")
                  : this.spark(hist, CPU_LINE, 28),
              ),
              tile(
                "RAM",
                value(`${Math.round(ram)}%`, {
                  color: level(ram),
                  note: `${gb(m.used)} of ${gb(m.total)} GB`,
                }),
                div().flex_1(),
                h_flex()
                  .h(8)
                  .mb(4)
                  .gap(2)
                  .child(part(m.app, RAM_APP))
                  .child(part(m.wired, RAM_WIRED))
                  .child(part(m.compressed, RAM_COMPRESSED))
                  .child(div().h_full().flex_1().rounded(2).bg(TRACK)),
              ),
            ),
            tiles(
              tile("App", value(`${gb(m.app)} GB`, { mark: RAM_APP })),
              tile("Wired", value(`${gb(m.wired)} GB`, { mark: RAM_WIRED })),
              tile(
                "Compressed",
                value(`${gb(m.compressed)} GB`, { mark: RAM_COMPRESSED }),
              ),
            ),
            panel(
              thead(lead("TOP MEMORY"), col(44, "CPU"), col(36, "GB")),
              ...m.top.map((p) =>
                tline(
                  name(p.name, p.n > 1 ? `×${p.n}` : null),
                  col(44, `${p.cpu.toFixed(1)}%`),
                  col(36, gb(p.mem)),
                ),
              ),
            ),
          ],
      footer("CPU % is a share of the whole Mac"),
    );

    // MCP: five containers a page. The card stays open while the pointer is on it, so
    // the pager can be pressed.
    const notUp = x?.list?.filter((r) => r.state !== "running") ?? [];
    const states = [...new Set(notUp.map((r) => r.state))];
    const pg = pageOf(x?.list ?? [], this.mcpPage);
    const first = pg.page * 5;
    const turn = (id, glyph, to, on, edge) =>
      div()
        .id(id)
        .w(28)
        .h_full()
        .flex()
        .items_center()
        .justify_center()
        .text_size(13)
        .text_color(on ? t.foreground : t.dim)
        .when(edge === "right", (el) => el.border_r(1).border_color(CARD_LINE))
        .when(edge === "left", (el) => el.border_l(1).border_color(CARD_LINE))
        .when(on, (el) =>
          el
            .cursor_pointer()
            .hover((s) => s.bg(t.hover))
            .on_click((_e, cx) => {
              this.mcpPage = to;
              cx.notify();
            }),
        )
        .child(glyph);
    const pager = h_flex()
      .h(24)
      .bg(TILE)
      .rounded(6)
      .overflow_hidden()
      .child(turn("mcp-prev", "‹", pg.page - 1, pg.page > 0, "right"))
      .child(
        h_flex()
          .h_full()
          .items_center()
          .px(10)
          .text_color(t.foreground)
          .child(`${pg.page + 1} / ${pg.pages}`),
      )
      .child(
        turn("mcp-next", "›", pg.page + 1, pg.page < pg.pages - 1, "left"),
      );
    const mcpValue = !x
      ? dim("–")
      : x.off
        ? dim("Docker off")
        : h_flex()
            .gap(6)
            .child(h_flex().gap(3).child(String(x.up)).child(dim("up")))
            .when(x.down > 0, (el) =>
              el.child(
                div()
                  .text_color(t.blocked)
                  .child(
                    `${x.down} ${states.length === 1 ? states[0] : "not up"}`,
                  ),
              ),
            );
    const mcpCard = card(
      "MCP containers",
      "Docker",
      !x
        ? [panel(muted("Checking…"))]
        : x.off
          ? [panel(muted("Docker is not running."))]
          : [
              tiles(
                state("Up", x.up, DONE, t.foreground),
                state(
                  states.length === 1 ? states[0] : "Not running",
                  x.down,
                  t.blocked,
                  t.blocked,
                ),
              ),
              x.list.length === 0
                ? panel(muted("No MCP containers."))
                : panel(
                    thead(
                      div().flex_1().pl(14).child("IMAGE"),
                      col(38, "CPU"),
                      col(52, "RAM"),
                      col(48, "UP"),
                    ),
                    ...pg.rows.map((r) =>
                      tline(
                        dot(
                          r.state === "running" && !r.sick ? DONE : t.blocked,
                        ),
                        name(r.name),
                        col(38, r.cpu == null ? "–" : `${r.cpu.toFixed(1)}%`),
                        col(52, r.mem == null ? "–" : size(r.mem)),
                        col(48, r.status, MUTED),
                      ),
                    ),
                  ),
            ],
      x?.list?.length
        ? footer(
            `${first + 1}-${first + pg.rows.length} of ${x.list.length}`,
            pager,
          )
        : null,
    );

    // BURN
    const spent = b ? b.claude + b.codex : 0;
    const claudeShare = Math.round(pct(b?.claude ?? 0, spent));
    const burnValue = h_flex()
      .gap(6)
      .items_center()
      .child(
        svg("mods/stats/flame.svg").size(14).flex_none().text_color(t.blocked),
      )
      .child(b ? money(b.total) : "–")
      .when(Boolean(b), (el) =>
        el.child(dim(`+$${Math.round(b.today)} today`)),
      );
    const tokens = (label, n, mark) =>
      v_flex()
        .flex_1()
        .gap(2)
        .child(muted(label))
        .child(value(short(n), { mark }));
    const ago = this.burnAt
      ? Math.round((Date.now() - this.burnAt) / MIN)
      : null;
    const burnCard = card(
      `${LONG[now.getMonth()]} so far`,
      "API rates",
      !b
        ? [panel(muted(this.burnError ?? "Running ccusage…"))]
        : [
            tiles(
              tile("Total", big(money(b.total))),
              tile("Today", big(money(b.today))),
            ),
            v_flex()
              .bg(TILE)
              .rounded(8)
              .p(10)
              .gap(8)
              .child(cap("By tool"))
              .child(
                h_flex()
                  .h(10)
                  .gap(2)
                  .when(spent > 0, (el) =>
                    el
                      .child(
                        div()
                          .h_full()
                          .w(`${pct(b.claude, spent)}%`)
                          .rounded(3)
                          .bg(CLAUDE),
                      )
                      .child(div().h_full().flex_1().rounded(3).bg(CODEX)),
                  )
                  .when(spent === 0, (el) =>
                    el.child(div().h_full().flex_1().rounded(3).bg(TRACK)),
                  ),
              ),
            tiles(
              tile(
                "Claude",
                value(money(b.claude), {
                  mark: CLAUDE,
                  note: `${claudeShare}%`,
                }),
              ),
              tile(
                "Codex",
                value(money(b.codex), {
                  mark: CODEX,
                  note: `${spent ? 100 - claudeShare : 0}%`,
                }),
              ),
            ),
            panel(
              cap("Tokens"),
              h_flex()
                .gap(8)
                .child(tokens("Claude", b.claudeTokens, CLAUDE))
                .child(tokens("Codex", b.codexTokens, CODEX))
                .child(tokens("Total", b.tokens)),
            ),
          ],
      footer(
        this.burnError ? `ccusage failed: ${this.burnError}` : "From ccusage",
        b ? `Updated ${ago < 1 ? "now" : `${ago} min ago`}` : null,
      ),
    );

    // ── The strip ──
    const num = (n, label) =>
      h_flex().gap(3).child(String(n)).child(dim(label));
    const tint = (n, color, word) =>
      div().text_color(color).child(`${n} ${word}`);
    // A group as wide as its values. When the strip is too narrow, the groups shrink and
    // text is cut at the right.
    const group = (id, label, values, content) =>
      div()
        .flex_initial()
        .min_w(0)
        .h_full()
        .overflow_hidden()
        .flex()
        .items_center()
        .px(4)
        .border_l(1)
        .border_color(t.border)
        .child(
          HoverCard.new(`hover-${id}`)
            .anchor("top_left")
            .open_delay(250)
            .trigger(
              h_flex()
                .id(id)
                .h(26)
                .rounded(6)
                .items_center()
                .gap(6)
                .px(8)
                .whitespace_nowrap()
                .hover((s) => s.bg(t.hover))
                .child(div().text_size(12).text_color(t.dim).child(label))
                .child(
                  h_flex()
                    .flex_initial()
                    .min_w(0)
                    .gap(8)
                    .items_center()
                    .text_size(12)
                    .child(values),
                ),
            )
            .content(content),
        );
    // A ring in its card color, or in the warning color when high.
    const gauge = (p, color, label) =>
      h_flex()
        .gap(4)
        .items_center()
        .child(this.ring(p, p >= 75 ? level(p) : color, t))
        .child(dim(label))
        .child(p != null ? `${Math.round(p)}%` : "–");

    return h_flex()
      .size_full()
      .items_center()
      .justify_end()
      .bg(t.chrome)
      .border_b(1)
      .border_color(t.border)
      .text_color(t.foreground)
      .child(this.scene)
      .child(
        group(
          "work",
          "WORK",
          h_flex()
            .gap(8)
            .child(num(w.spaces, "spaces"))
            .child(num(w.agents, "agents"))
            .child(num(w.sub, "sub"))
            .child(num(w.shells, "shells"))
            .when(st.working > 0, (el) =>
              el.child(tint(st.working, t.working, "working")),
            )
            .when(st.blocked > 0, (el) =>
              el.child(tint(st.blocked, t.blocked, "blocked")),
            )
            .when(st.done > 0, (el) => el.child(num(st.done, "done"))),
          workCard,
        ),
      )
      .child(
        group(
          "machine",
          "MACHINE",
          h_flex()
            .gap(10)
            .child(gauge(m?.cpu, CPU_LINE, "CPU"))
            .child(gauge(ram, RAM_APP, "RAM")),
          machineCard,
        ),
      )
      .child(group("mcp", "MCP", mcpValue, mcpCard))
      .child(
        group("burn", `BURN · ${MONTHS[now.getMonth()]}`, burnValue, burnCard),
      );
  }
}
