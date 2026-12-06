// Pure helpers for the stats bar. Nothing here imports herdr or gpui-kit, so
// `node --test` runs them and the mod imports the same file.

export const MONTHS = "JAN FEB MAR APR MAY JUN JUL AUG SEP OCT NOV DEC".split(
  " ",
);

// The local date as ccusage writes it: 2026-12-01.
export const ymd = (d) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

// WORK. Agents and subagents are agent terminals without and with a parent. Every other
// live terminal is a shell. Status counts cover agents and subagents.
export function work(terminals, agents, spaces) {
  const live = (terminals ?? []).filter((t) => t?.state === "live");
  const status = { working: 0, blocked: 0, done: 0, idle: 0 };
  const apps = {};
  for (const a of agents ?? []) {
    if (a.status in status) status[a.status]++;
    const name = a.program?.name ?? a.app ?? "agent";
    apps[name] = (apps[name] ?? 0) + 1;
  }
  return {
    spaces: (spaces ?? []).length,
    agents: live.filter((t) => t.program?.agent && !t.parent).length,
    sub: live.filter((t) => t.program?.agent && t.parent).length,
    shells: live.filter((t) => !t.program?.agent).length,
    status,
    apps,
  };
}

// MACHINE. The text of
// `sysctl -n hw.ncpu hw.memsize; vm_stat; echo ---; ps -A -o %cpu=,rss=,comm=`.
// RAM used is app memory + wired + compressed, as Activity Monitor counts it.
// CPU is the sum of the processes' %cpu over all cores. `top`: the 4 programs that use
// the most memory, the processes of one program added up, CPU as a share of the Mac.
export function parseMachine(text) {
  const [head = "", procs = ""] = String(text ?? "").split("\n---\n");
  const [ncpu, total] = head.split("\n", 2).map(Number);
  const page = Number(/page size of (\d+) bytes/.exec(head)?.[1]);
  const pages = (key) =>
    Number(new RegExp(`^${key}:\\s+(\\d+)`, "m").exec(head)?.[1]);
  const app = (pages("Anonymous pages") - pages("Pages purgeable")) * page;
  const wired = pages("Pages wired down") * page;
  const compressed = pages("Pages occupied by compressor") * page;
  const used = app + wired + compressed;
  if (!(ncpu > 0 && total > 0 && used >= 0)) return null;
  let sum = 0;
  const by = new Map();
  for (const line of procs.split("\n")) {
    const f = /^\s*([\d.,]+)\s+(\d+)\s+(.+)$/.exec(line);
    if (!f) continue;
    const cpu = Number(f[1].replace(",", ".")) || 0;
    const name = f[3].trim().split("/").pop();
    const p = by.get(name) ?? { name, cpu: 0, mem: 0, n: 0 };
    p.cpu += cpu / ncpu;
    p.mem += Number(f[2]) * 1024;
    p.n++;
    by.set(name, p);
    sum += cpu;
  }
  const top = [...by.values()].sort((a, b) => b.mem - a.mem).slice(0, 4);
  return {
    cpu: Math.min(100, sum / ncpu),
    cores: ncpu,
    used,
    total,
    app,
    wired,
    compressed,
    top,
  };
}

// MCP. `docker ps --format '{{json .}}'` lines. A container is an MCP server when its
// image or name has "mcp" in it. One row for each container: the ones not running
// first, then by image. One image keeps Docker's order, newest first. `status` is the
// short uptime of a running container ("21 min"), else its state ("restarting").
// `sick`: Docker says "(unhealthy)".
// `stats`: `docker stats --no-stream --format '{{json .}}'` lines, matched by ID, give
// each row `cpu` (percent of one core) and `mem` (bytes), or null when missing.
export function parseMcp(text, stats = "") {
  const usage = new Map(
    jsonLines(stats).map((s) => [
      s.ID,
      {
        cpu: Number.parseFloat(s.CPUPerc),
        mem: bytes(String(s.MemUsage).split("/")[0]),
      },
    ]),
  );
  const list = [];
  for (const c of jsonLines(text)) {
    if (!/mcp/i.test(`${c.Image} ${c.Names}`)) continue;
    const u = usage.get(c.ID);
    const state = c.State || "running";
    list.push({
      name: String(c.Image).split("/").pop().split(":")[0],
      state,
      status: state === "running" ? shortUp(c.Status) : state,
      sick: /\(unhealthy\)/.test(c.Status ?? ""),
      cpu: Number.isFinite(u?.cpu) ? u.cpu : null,
      mem: u?.mem ?? null,
    });
  }
  list.sort(
    (a, b) =>
      (a.state === "running") - (b.state === "running") ||
      a.name.localeCompare(b.name),
  );
  const up = list.filter((r) => r.state === "running").length;
  return { up, down: list.length - up, list };
}

// Docker's "Up 21 minutes (healthy)" as "21 min"; "Up About an hour" as "1 hr".
const UNIT = {
  second: "s",
  minute: "min",
  hour: "hr",
  day: "d",
  week: "wk",
  month: "mo",
  year: "yr",
};
export function shortUp(status) {
  const s = String(status ?? "").replace(/^Up /, "");
  const m =
    /^(\d+|About an?|Less than a) (second|minute|hour|day|week|month|year)/.exec(
      s,
    );
  if (!m) return s.replace(/ \(.*\)$/, "");
  const n = /^\d/.test(m[1]) ? m[1] : m[1].startsWith("Less") ? "<1" : "1";
  return `${n} ${UNIT[m[2]]}`;
}

const jsonLines = (text) =>
  String(text ?? "")
    .split("\n")
    .flatMap((line) => {
      try {
        return [JSON.parse(line)];
      } catch {
        return [];
      }
    });

// "105.7MiB" or "1.2GiB" or "512kB" as bytes; null when it does not parse.
const UNITS = {
  b: 1,
  kb: 1e3,
  kib: 2 ** 10,
  mb: 1e6,
  mib: 2 ** 20,
  gb: 1e9,
  gib: 2 ** 30,
};
export function bytes(text) {
  const m = /([\d.]+)\s*([kmg]?i?b)/i.exec(String(text ?? ""));
  return m ? Number(m[1]) * UNITS[m[2].toLowerCase()] : null;
}

// One page of a list. A page past the end shows the last one.
export function pageOf(list, page, size = 5) {
  const pages = Math.max(1, Math.ceil(list.length / size));
  const p = Math.min(Math.max(0, page), pages - 1);
  return { rows: list.slice(p * size, (p + 1) * size), page: p, pages };
}

// BURN. `ccusage daily --since <month start> --json`: one row per day with cost
// at API rates. Claude is the claude-* models; Codex is every other model.
// Tokens count input, output, cache create and cache read, as ccusage's Total Tokens.
const TOKEN_KEYS = [
  "inputTokens",
  "outputTokens",
  "cacheCreationTokens",
  "cacheReadTokens",
];
export function parseBurn(text, today) {
  let rows;
  try {
    rows = JSON.parse(text)?.daily;
  } catch {
    return null;
  }
  if (!Array.isArray(rows)) return null;
  const b = {
    total: 0,
    today: 0,
    claude: 0,
    codex: 0,
    tokens: 0,
    claudeTokens: 0,
    codexTokens: 0,
  };
  for (const r of rows) {
    const cost = Number(r.totalCost) || 0;
    for (const m of r.modelBreakdowns ?? []) {
      const tool = String(m.modelName).startsWith("claude")
        ? "claude"
        : "codex";
      b[tool] += Number(m.cost) || 0;
      for (const k of TOKEN_KEYS) b[`${tool}Tokens`] += Number(m[k]) || 0;
    }
    b.total += cost;
    if (r.period === today) b.today = cost;
    b.tokens += Number(r.totalTokens) || 0;
  }
  return b;
}

// No Intl in the mod runtime, so the thousands commas are a regex.
const commas = (s) => s.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
export const money = (n) => `$${commas(n.toFixed(2))}`;
export const count = (n) => commas(String(Math.round(n)));
// 3.16B, 396.7M, 12.4K. The largest unit that still rounds to 1 or more, so 999.96M is 1.00B.
const SHORT = [
  [1e9, "B", 2],
  [1e6, "M", 1],
  [1e3, "K", 1],
];
export function short(n) {
  for (const [v, unit, d] of SHORT)
    if (Number((n / v).toFixed(d)) >= 1) return `${(n / v).toFixed(d)}${unit}`;
  return count(n);
}
export const gb = (bytes) => (bytes / 2 ** 30).toFixed(1);
export const size = (b) =>
  b >= 2 ** 30
    ? `${(b / 2 ** 30).toFixed(1)} GB`
    : `${Math.round(b / 2 ** 20)} MB`;

// A ring's arc from 12 o'clock, clockwise, for `pct` of a circle of radius r around (c, c).
// Two half arcs make a full one, since one arc cannot end where it starts.
export function arc(pct, c, r) {
  const p = Math.max(0, Math.min(100, pct)) / 100;
  if (p === 0) return null;
  if (p === 1)
    return [
      { to: [c, c + r], large: false },
      { to: [c, c - r], large: false },
    ];
  const a = p * 2 * Math.PI;
  return [{ to: [c + r * Math.sin(a), c - r * Math.cos(a)], large: p > 0.5 }];
}

// SCENE: the landscape left of the groups (ADR 0018).
// The sky at each hour: [hour, top color, bottom color]. Between two keys the colors mix.
const SKY = [
  [0, "#060a1a", "#141d38"],
  [5, "#0d1230", "#2a2748"],
  [6.5, "#2c2b52", "#d9825b"],
  [8, "#2a5d93", "#8cbbe0"],
  [12, "#2a5d93", "#79acd6"],
  [17, "#2f5f96", "#9fc0d8"],
  [18.5, "#251c40", "#b9506a"],
  [20, "#0b1029", "#1c2346"],
  [24, "#060a1a", "#141d38"],
];
const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const hour24 = (h) => ((h % 24) + 24) % 24;

// Two #rrggbb colors mixed: f = 0 is a, f = 1 is b.
export const mix = (a, b, f) =>
  "#" +
  rgb(a)
    .map((v, i) =>
      Math.round(v + (rgb(b)[i] - v) * f)
        .toString(16)
        .padStart(2, "0"),
    )
    .join("");

export function sky(hour) {
  const h = hour24(hour);
  const i = SKY.findIndex(([k]) => k >= h);
  if (i <= 0) return [SKY[0][1], SKY[0][2]];
  const [h0, t0, b0] = SKY[i - 1];
  const [h1, t1, b1] = SKY[i];
  const f = (h - h0) / (h1 - h0);
  return [mix(t0, t1, f), mix(b0, b1, f)];
}

// 1 at night, 0 in the day, a ramp at dawn and at dusk.
export function night(hour) {
  const h = hour24(hour);
  if (h < 5 || h >= 20) return 1;
  if (h < 6.5) return (6.5 - h) / 1.5;
  return h < 18.5 ? 0 : (h - 18.5) / 1.5;
}

// The sun from 6:00 to 18:30, the moon for the rest. f is how far along its arc, 0 to 1.
export function orb(hour) {
  const h = hour24(hour);
  const sun = h >= 6 && h <= 18.5;
  return {
    sun,
    f: sun ? (h - 6) / 12.5 : ((h < 6 ? h + 24 : h) - 18.5) / 11.5,
  };
}

// The wolf runs while an agent works, howls when one is done or blocked, else sleeps.
export function wolfMode(agents) {
  const s = new Set((agents ?? []).map((a) => a.status));
  if (s.has("working")) return "run";
  return s.has("done") || s.has("blocked") ? "howl" : "sleep";
}
