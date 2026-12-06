import test from "node:test";
import assert from "node:assert/strict";
import {
  ymd,
  work,
  parseMachine,
  parseMcp,
  pageOf,
  bytes,
  shortUp,
  size,
  parseBurn,
  money,
  gb,
  count,
  short,
  arc,
  mix,
  sky,
  night,
  orb,
  wolfMode,
} from "../mods/stats/lib.js";
import { wolf, ik, LAYERS, RUN_FRAMES, alpha } from "../mods/stats/art.js";

test("work: agents, subagents, shells and status counts", () => {
  const claude = { agent: true, shell: false, name: "Claude Code" };
  const zsh = { agent: false, shell: true, name: "zsh" };
  const terms = [
    { state: "live", program: claude },
    { state: "live", program: claude, parent: "t1" },
    { state: "live", program: zsh },
    { state: "live", program: { agent: false, shell: false } },
    { state: "finished", program: claude },
  ];
  const agents = [
    { status: "working", program: claude },
    { status: "idle", program: claude },
    { status: "done", program: { name: "Codex" } },
  ];
  assert.deepEqual(work(terms, agents, [{}, {}]), {
    spaces: 2,
    agents: 1,
    sub: 1,
    shells: 2,
    status: { working: 1, blocked: 0, done: 1, idle: 1 },
    apps: { "Claude Code": 2, Codex: 1 },
  });
  assert.equal(work(null, null, null).agents, 0);
});

test("machine: CPU over all cores, RAM as app + wired + compressed", () => {
  const text = [
    "4",
    String(16 * 2 ** 30),
    "Mach Virtual Memory Statistics: (page size of 16384 bytes)",
    "Pages free:                                    100.",
    "Pages wired down:                             1000.",
    "Pages purgeable:                               200.",
    "Anonymous pages:                              5200.",
    "Pages occupied by compressor:                 2000.",
    "---",
    " 50.0   1024 /usr/local/bin/agent",
    "150,0   2048 agent",
    "  0.0    512 /Applications/Some App.app/Contents/MacOS/Some App",
  ].join("\n");
  const m = parseMachine(text);
  assert.equal(m.cores, 4);
  assert.equal(m.cpu, 50);
  assert.equal(m.used, 8000 * 16384);
  assert.equal(m.app, 5000 * 16384);
  assert.equal(m.wired, 1000 * 16384);
  assert.equal(m.compressed, 2000 * 16384);
  assert.equal(m.total, 16 * 2 ** 30);
  assert.deepEqual(m.top, [
    { name: "agent", cpu: 50, mem: 3072 * 1024, n: 2 },
    { name: "Some App", cpu: 0, mem: 512 * 1024, n: 1 },
  ]);
  assert.equal(parseMachine(""), null);
  assert.equal(parseMachine("sysctl: unknown oid"), null);
});

test("mcp: one row for each mcp container, not running first", () => {
  const line = (Image, Names, State, Status) =>
    JSON.stringify({ ID: Names, Image, Names, State, Status });
  const stats = [
    JSON.stringify({
      ID: "zen_a",
      CPUPerc: "1.50%",
      MemUsage: "105.7MiB / 10.93GiB",
    }),
    "not json",
  ].join("\n");
  const x = parseMcp(
    [
      line("example-db-mcp:local", "zen_a", "running", "Up 2 hours (healthy)"),
      line("example-db-mcp:local", "zen_b", "running", "Up 3 hours"),
      line(
        "public.ecr.aws/x/fetch-mcp-server:latest",
        "c",
        "restarting",
        "Restarting (1) 5 s ago",
      ),
      line("postgres:16", "db", "running", "Up 1 day"),
      "not json",
    ].join("\n"),
    stats,
  );
  assert.equal(x.up, 2);
  const a = x.list.find((r) => r.status === "2 hr");
  assert.equal(a.cpu, 1.5);
  assert.equal(a.mem, 105.7 * 2 ** 20);
  assert.equal(x.list.find((r) => r.status === "3 hr").mem, null);
  assert.equal(x.down, 1);
  assert.deepEqual(
    x.list.map((r) => [r.name, r.state, r.status]),
    [
      ["fetch-mcp-server", "restarting", "restarting"],
      ["example-db-mcp", "running", "2 hr"],
      ["example-db-mcp", "running", "3 hr"],
    ],
  );
  assert.deepEqual(parseMcp(""), { up: 0, down: 0, list: [] });
});

test("short uptimes and unhealthy", () => {
  assert.equal(shortUp("Up 21 minutes (healthy)"), "21 min");
  assert.equal(shortUp("Up About an hour"), "1 hr");
  assert.equal(shortUp("Up Less than a second"), "<1 s");
  assert.equal(shortUp("Up 3 days"), "3 d");
  assert.equal(shortUp("Up Paused"), "Paused");
  const x = parseMcp(
    JSON.stringify({
      ID: "a",
      Image: "x-mcp",
      State: "running",
      Status: "Up 2 hours (unhealthy)",
    }),
  );
  assert.equal(x.list[0].sick, true);
  assert.equal(x.list[0].status, "2 hr");
});

test("bytes from docker sizes", () => {
  assert.equal(bytes("512kB"), 512e3);
  assert.equal(bytes("1.5GiB "), 1.5 * 2 ** 30);
  assert.equal(bytes("0B"), 0);
  assert.equal(bytes("--"), null);
  assert.equal(size(105.7 * 2 ** 20), "106 MB");
  assert.equal(size(1.5 * 2 ** 30), "1.5 GB");
});

test("pages of 5, clamped to the list", () => {
  const list = [1, 2, 3, 4, 5, 6, 7];
  assert.deepEqual(pageOf(list, 0), {
    rows: [1, 2, 3, 4, 5],
    page: 0,
    pages: 2,
  });
  assert.deepEqual(pageOf(list, 1), { rows: [6, 7], page: 1, pages: 2 });
  assert.equal(pageOf(list, 9).page, 1);
  assert.deepEqual(pageOf([], 3), { rows: [], page: 0, pages: 1 });
});

test("burn: month total, today, Claude and Codex split, tokens", () => {
  const day = (period, totalCost, models) => ({
    period,
    agent: "all",
    totalCost,
    totalTokens: models.length * 1000,
    modelBreakdowns: models.map(([modelName, cost]) => ({
      modelName,
      cost,
      inputTokens: 100,
      outputTokens: 200,
      cacheCreationTokens: 300,
      cacheReadTokens: 400,
    })),
  });
  const text = JSON.stringify({
    daily: [
      day("2026-12-01", 30, [
        ["claude-opus-5-5", 20],
        ["gpt-6-astra", 10],
      ]),
      day("2026-12-02", 12.5, [["claude-fable-5-2", 12.5]]),
    ],
    totals: {},
  });
  const b = parseBurn(text, "2026-12-02");
  assert.equal(b.total, 42.5);
  assert.equal(b.today, 12.5);
  assert.equal(b.claude, 32.5);
  assert.equal(b.codex, 10);
  assert.equal(b.claudeTokens, 2000);
  assert.equal(b.codexTokens, 1000);
  assert.equal(b.tokens, 3000);
  assert.equal(parseBurn(text, "2026-12-03").today, 0);
  assert.equal(parseBurn("npm error", "2026-12-02"), null);
  assert.equal(parseBurn("{}", "2026-12-02"), null);
});

test("formats and ring arcs", () => {
  assert.equal(ymd(new Date(2026, 11, 1)), "2026-12-01");
  assert.equal(money(1284.1), "$1,284.10");
  assert.equal(money(126.125), "$126.13");
  assert.equal(gb(38 * 2 ** 30), "38.0");
  assert.equal(count(1_595_113), "1,595,113");
  assert.equal(count(827), "827");
  assert.equal(short(3_162_513_672), "3.16B");
  assert.equal(short(396_698_083), "396.7M");
  assert.equal(short(999_960_000), "1.00B");
  assert.equal(short(19_954), "20.0K");
  assert.equal(short(827), "827");
  assert.equal(arc(0, 8, 6), null);
  assert.equal(arc(100, 8, 6).length, 2);
  const [half] = arc(50, 8, 6);
  assert.deepEqual(
    half.to.map((v) => Math.round(v)),
    [8, 14],
  );
  assert.equal(half.large, false);
  assert.equal(arc(75, 8, 6)[0].large, true);
});

test("scene: sky colors, night, sun and moon, wolf mode", () => {
  assert.equal(mix("#000000", "#ffffff", 0.5), "#808080");
  assert.deepEqual(sky(12), ["#2a5d93", "#79acd6"]);
  assert.deepEqual(sky(24), sky(0));
  assert.equal(night(2), 1);
  assert.equal(night(12), 0);
  assert.equal(night(19.25), 0.5);
  assert.deepEqual(orb(6), { sun: true, f: 0 });
  assert.equal(orb(12.25).f, 0.5);
  assert.deepEqual(orb(0.25), { sun: false, f: 0.5 });
  assert.equal(wolfMode([{ status: "idle" }, { status: "working" }]), "run");
  assert.equal(wolfMode([{ status: "idle" }, { status: "done" }]), "howl");
  assert.equal(wolfMode([{ status: "idle" }]), "sleep");
  assert.equal(wolfMode(undefined), "sleep");
  assert.equal(alpha("#102030", 0.5), "#10203080");
  assert.equal(
    alpha("#10203080", 0.5),
    "#10203040",
    "a theme's own alpha stays",
  );
});

test("art: the wolf fits in the 42 px strip in every pose, and IK keeps bone lengths", () => {
  const frames = [
    ...Array.from({ length: RUN_FRAMES }, (_, i) => ["run", i / RUN_FRAMES]),
    ...[0, 0.5, 1, 2, 3, 3.5].flatMap((t) => [
      ["howl", t],
      ["sleep", t],
    ]),
  ];
  for (const [pose, t] of frames) {
    const shapes = wolf(pose, t).filter((s) => !s.part);
    const top = Math.min(...shapes.map((s) => s.box[1]));
    assert.ok(top >= -35, `${pose} ${t}: top ${top}`);
    for (const s of shapes)
      for (const c of s.cmds)
        assert.ok(c.slice(1).every(Number.isFinite), pose);
  }
  // Most of each sound arc of the howl is inside the scene: 41 px high, the ground at 36.
  for (let k = 0; k < 108; k++)
    for (const s of wolf("howl", k / 30).filter((s) => s.part === "sound")) {
      const ys = edges(s).map(([, q]) => q[1] + s.box[1]);
      const inside = ys.filter((y) => y >= -36).length / ys.length;
      assert.ok(
        inside > 0.5,
        `howl ${k / 30}: ${inside} of a sound arc inside`,
      );
    }
  const [joint, end] = ik([0, 0], [3, 10], 7, 7, 1);
  assert.ok(Math.abs(Math.hypot(...joint) - 7) < 1e-9);
  assert.ok(
    Math.abs(Math.hypot(end[0] - joint[0], end[1] - joint[1]) - 7) < 1e-9,
  );
  assert.ok(joint[0] < 0, "bend +1 puts the joint behind");
  for (const name of Object.keys(LAYERS))
    assert.ok(LAYERS[name](1234, 2400, 42), name);
});

// A shape's outline as straight edges [p, q] relative to its box, curves flattened.
function edges(s) {
  const out = [];
  let start, p;
  for (const c of s.cmds) {
    const q = c[0] === "Z" ? start : c.slice(-2);
    if (c[0] === "M") start = q;
    else if (c[0] === "C")
      for (let i = 1, r = p; i <= 8; i++) {
        const t = i / 8,
          u = 1 - t,
          b = (k) =>
            u * u * u * p[k] +
            3 * u * u * t * c[1 + k] +
            3 * u * t * t * c[3 + k] +
            t * t * t * c[5 + k];
        out.push([r, (r = [b(0), b(1)])]);
      }
    else out.push([p, q]);
    p = q;
  }
  return out;
}

// The area of a filled shape where the winding number is 2 or more, by scanlines over
// its outline. GPUI fills with the even-odd rule, so that area is a hole.
function doubled(s, dy = 0.05) {
  const E = edges(s);
  let area = 0;
  for (let y = dy / 2; y < s.box[3]; y += dy) {
    const xs = [];
    for (const [a, b] of E)
      if (a[1] <= y !== b[1] <= y)
        xs.push([
          a[0] + ((y - a[1]) * (b[0] - a[0])) / (b[1] - a[1]),
          b[1] > a[1] ? 1 : -1,
        ]);
    xs.sort((m, n) => m[0] - n[0]);
    let w = 0;
    for (let i = 0; i < xs.length - 1; i++)
      if (Math.abs((w += xs[i][1])) >= 2)
        area += (xs[i + 1][0] - xs[i][0]) * dy;
  }
  return area;
}

test("art: no wolf shape covers an area twice, so the even-odd fill cuts no holes", () => {
  const frames = [
    ...Array.from({ length: RUN_FRAMES }, (_, k) => ["run", k / RUN_FRAMES]),
    ...Array.from({ length: 108 }, (_, k) => ["howl", k / 30]),
    ...Array.from({ length: 108 }, (_, k) => ["sleep", k / 30]),
  ];
  for (const [pose, t] of frames)
    wolf(pose, t).forEach((s, i) => {
      if (s.stroke) return;
      const a = doubled(s);
      assert.ok(a < 1e-3, `${pose} ${t}: shape ${i} doubled ${a} px²`);
    });
});
