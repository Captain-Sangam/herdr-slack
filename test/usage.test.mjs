import test from "node:test";
import assert from "node:assert/strict";
import {
  parseClaude,
  parseFable,
  parseCodex,
  cell,
  span,
  windowName,
  idleSeconds,
  probeDue,
  usageDue,
  HOUR,
  MINUTE,
} from "../mods/usage-meter/lib.js";

const NOW = 1_800_000_000_000; // ms

test("Claude cache parses, and a torn read is null", () => {
  const good = JSON.stringify({
    at: 1_800_000_000,
    rate_limits: {
      five_hour: { used_percentage: 12.5, resets_at: 1_800_003_600 },
      seven_day: { used_percentage: 40, resets_at: 1_800_400_000 },
    },
  });
  const c = parseClaude(good);
  assert.equal(c.at, NOW);
  assert.deepEqual(c.five, { pct: 12.5, reset: 1_800_003_600, minutes: 300 });
  assert.equal(c.week.pct, 40);
  assert.equal(parseClaude(good.slice(0, 40)), null);
  assert.equal(parseClaude(""), null);
  assert.equal(parseClaude(JSON.stringify({ at: 1, rate_limits: null })), null);
});

test("Fable: the weekly_scoped Fable limit of the cached /usage reply", () => {
  const cfg = (limits) =>
    JSON.stringify({
      numStartups: 3,
      cachedUsageUtilization: {
        fetchedAtMs: NOW,
        utilization: { five_hour: { utilization: 8 }, limits },
      },
    });
  const fable = {
    kind: "weekly_scoped",
    percent: 97,
    resets_at: "2027-01-15T08:00:00+00:00",
    scope: { model: { id: null, display_name: "Fable" }, surface: null },
  };
  const f = parseFable(
    cfg([{ kind: "weekly_all", percent: 92, scope: null }, fable]),
  );
  assert.equal(f.at, NOW);
  assert.deepEqual(f.week, {
    pct: 97,
    reset: Date.parse("2027-01-15T08:00:00Z") / 1000,
    minutes: 10080,
  });
  // No Fable entry: a known age and an unknown value, so the row shows a dash.
  assert.deepEqual(parseFable(cfg([])), { at: NOW, week: null });
  assert.equal(parseFable(cfg([fable]).slice(0, 60)), null);
  assert.equal(parseFable(JSON.stringify({ numStartups: 3 })), null);
});

test("Codex: the newest token_count with rate_limits wins", () => {
  const ev = (timestamp, rl) =>
    JSON.stringify({
      timestamp,
      type: "event_msg",
      payload: { type: "token_count", rate_limits: rl },
    });
  const text = [
    ev("2026-11-15T11:00:00Z", {
      primary: {
        used_percent: 20,
        window_minutes: 10080,
        resets_at: 1_800_100_000,
      },
      secondary: null,
    }),
    ev("2026-11-15T12:00:00Z", null),
    "{ torn",
    ev("2026-11-15T11:30:00Z", {
      primary: {
        used_percent: 27,
        window_minutes: 10080,
        resets_at: 1_800_100_000,
      },
      secondary: {
        used_percent: 3,
        window_minutes: 300,
        resets_at: 1_800_001_000,
      },
    }),
    ev("2026-11-15T10:00:00Z", {
      primary: { used_percent: 10, window_minutes: 10080, resets_at: 1 },
      secondary: null,
    }),
  ].join("\n");
  const c = parseCodex(text);
  assert.equal(c.primary.pct, 27);
  assert.equal(c.secondary.pct, 3);
  assert.equal(windowName(c.primary.minutes), "7d");
  assert.equal(windowName(c.secondary.minutes), "5h");
  assert.equal(parseCodex(""), null);
});

test("display: unknown, expired reset, stale age", () => {
  assert.deepEqual(cell(null, null, NOW), {
    pct: "–",
    reset: "–",
    stale: true,
    age: null,
  });
  const w = { pct: 42.4, reset: NOW / 1000 + 4.5 * 3600 };
  assert.deepEqual(cell(w, NOW - MINUTE, NOW), {
    pct: "42%",
    reset: "4h30m",
    stale: false,
    age: null,
  });
  // An expired resets_at shows "reset" and no number.
  assert.deepEqual(
    cell({ pct: 90, reset: NOW / 1000 - 5 }, NOW - MINUTE, NOW),
    { pct: "", reset: "reset", stale: false, age: null },
  );
  const old = cell(w, NOW - 2 * HOUR - 5 * MINUTE, NOW);
  assert.equal(old.stale, true);
  assert.equal(old.age, "2h5m");
  assert.equal(span(5 * 86400 + 7 * 3600 + 100), "5d7h");
  assert.equal(span(30), "1m");
});

test("idle time from ioreg", () => {
  assert.equal(idleSeconds('    |   "HIDIdleTime" = 49221083000\n'), 49.221083);
  assert.equal(idleSeconds("nothing"), null);
});

test("Fable /usage refresh: missing or stale, one per 30 min", () => {
  const old = NOW - 2 * HOUR,
    fresh = NOW - 10 * MINUTE;
  assert.equal(usageDue({ at: null, last: 0, now: NOW }), true);
  assert.equal(usageDue({ at: old, last: 0, now: NOW }), true);
  assert.equal(usageDue({ at: fresh, last: 0, now: NOW }), false);
  assert.equal(
    usageDue({ at: null, last: NOW - 10 * MINUTE, now: NOW }),
    false,
  );
  assert.equal(usageDue({ at: null, last: NOW - 30 * MINUTE, now: NOW }), true);
});

test("probe: stale and in use, one per 30 min, clicks get the wait", () => {
  const fresh = NOW - 10 * MINUTE,
    old = NOW - 2 * HOUR;
  assert.equal(probeDue({ at: old, idle: 30, last: 0, now: NOW }).probe, true);
  assert.equal(probeDue({ at: null, idle: 30, last: 0, now: NOW }).probe, true);
  assert.equal(
    probeDue({ at: fresh, idle: 30, last: 0, now: NOW }).probe,
    false,
  );
  assert.equal(
    probeDue({ at: old, idle: 3600, last: 0, now: NOW }).probe,
    false,
  );
  assert.equal(
    probeDue({ at: old, idle: null, last: 0, now: NOW }).probe,
    false,
  );
  const cooling = probeDue({
    at: old,
    idle: 30,
    last: NOW - 10 * MINUTE,
    now: NOW,
    manual: true,
  });
  assert.deepEqual(cooling, { probe: false, wait: 20 * MINUTE });
  assert.equal(
    probeDue({
      at: fresh,
      idle: 9999,
      last: NOW - 31 * MINUTE,
      now: NOW,
      manual: true,
    }).probe,
    true,
  );
});
