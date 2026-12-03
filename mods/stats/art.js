// Vector art for the stats scene (ADR 0018): a wolf rig with three poses, and the land.
// Pure: nothing here imports herdr or gpui-kit, so `node --test` runs the same code as
// the mod.
//
// A shape is { cmds, box: [x, y, w, h], fill, stroke? }. The cmds are relative to the
// box, so a gradient fill spans the shape's own box:
//   ["M", x, y]  ["L", x, y]  ["C", c1x, c1y, c2x, c2y, x, y]  ["Z"]
// A fill is a color "#rrggbb[aa]", or { angle, from, to } for a linear gradient
// (CSS angles: 180 is top to bottom, 90 is left to right).

import { sky, night, mix } from "./lib.js";

const TAU = 2 * Math.PI;
const rad = (d) => (d * Math.PI) / 180;
const add = (a, b) => [a[0] + b[0], a[1] + b[1]];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1]];
const mul = (a, k) => [a[0] * k, a[1] * k];
const rot = (p, a) => [
  p[0] * Math.cos(a) - p[1] * Math.sin(a),
  p[0] * Math.sin(a) + p[1] * Math.cos(a),
];
const unit = (p) => mul(p, 1 / (Math.hypot(p[0], p[1]) || 1));
const ease = (u) => u * u * (3 - 2 * u);
const wave = (phase, shift = 0) => Math.sin(TAU * (phase + shift));
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

// A smooth line through points (Catmull-Rom as cubic Beziers). A point [x, y, true]
// is a sharp corner: an ear tip, a tuft of fur.
export function smooth(pts, closed = true) {
  const n = pts.length;
  const at = (i) => (closed ? pts[(i + n) % n] : pts[clamp(i, 0, n - 1)]);
  const tan = (i) =>
    at(i)[2] ? [0, 0] : mul(sub(at(i + 1), at(i - 1)), 1 / 6);
  const cmds = [["M", at(0)[0], at(0)[1]]];
  for (let i = 0; i < (closed ? n : n - 1); i++) {
    const p1 = at(i),
      p2 = at(i + 1),
      t1 = tan(i),
      t2 = tan(i + 1);
    cmds.push([
      "C",
      p1[0] + t1[0],
      p1[1] + t1[1],
      p2[0] - t2[0],
      p2[1] - t2[1],
      p2[0],
      p2[1],
    ]);
  }
  if (closed) cmds.push(["Z"]);
  return cmds;
}

export function ellipse(c, rx, ry = rx, a = 0) {
  const k = 0.5523;
  const pts = [
    [1, 0],
    [1, k],
    [k, 1],
    [0, 1],
    [-k, 1],
    [-1, k],
    [-1, 0],
    [-1, -k],
    [-k, -1],
    [0, -1],
    [k, -1],
    [1, -k],
    [1, 0],
  ].map(([x, y]) => add(c, rot([x * rx, y * ry], a)));
  const cmds = [["M", ...pts[0]]];
  for (let i = 1; i < 13; i += 3)
    cmds.push(["C", ...pts[i], ...pts[i + 1], ...pts[i + 2]]);
  cmds.push(["Z"]);
  return cmds;
}

// Wrap cmds with their box, made relative to it.
export function shape(cmds, fill, more = {}) {
  let x0 = Infinity,
    y0 = Infinity,
    x1 = -Infinity,
    y1 = -Infinity;
  for (const c of cmds)
    for (let i = 1; i < c.length; i += 2) {
      x0 = Math.min(x0, c[i]);
      x1 = Math.max(x1, c[i]);
      y0 = Math.min(y0, c[i + 1]);
      y1 = Math.max(y1, c[i + 1]);
    }
  const pad = more.stroke ?? 0;
  x0 -= pad;
  y0 -= pad;
  x1 += pad;
  y1 += pad;
  return {
    cmds: cmds.map((c) =>
      c.length === 1
        ? c
        : [c[0], ...c.slice(1).map((v, i) => v - (i % 2 ? y0 : x0))],
    ),
    box: [x0, y0, Math.max(1, x1 - x0), Math.max(1, y1 - y0)],
    fill,
    ...more,
  };
}

// Two-bone IK: the joint between a and the target t. bend +1 puts the joint behind
// (an elbow), -1 in front (a knee). The end stops short when t is out of reach.
export function ik(a, t, l1, l2, bend) {
  const d = clamp(
    Math.hypot(t[0] - a[0], t[1] - a[1]),
    Math.abs(l1 - l2) + 0.01,
    l1 + l2 - 0.01,
  );
  const base = Math.atan2(t[1] - a[1], t[0] - a[0]);
  const j =
    base +
    bend * Math.acos(clamp((l1 * l1 + d * d - l2 * l2) / (2 * l1 * d), -1, 1));
  const joint = add(a, [l1 * Math.cos(j), l1 * Math.sin(j)]);
  return [joint, add(joint, mul(unit(sub(t, joint)), l2))];
}

// A tapered outline along joints (the neck). `tufts` roughens one side into fur. One
// outline folds at a tight bend, and the even-odd fill cuts the fold out, so the legs
// and the tail use bones().
function limb(joints, widths, tip, tufts = 0) {
  const n = joints.length,
    back = [],
    front = [];
  for (let i = 0; i < n; i++) {
    const d = unit(
      sub(joints[Math.min(i + 1, n - 1)], joints[Math.max(i - 1, 0)]),
    );
    const nrm = [-d[1], d[0]];
    const rough = tufts && i > 0 && i < n - 1 ? tufts * (i % 2 ? 1 : 0.2) : 0;
    back.push(add(joints[i], mul(nrm, widths[i] / 2 + rough)));
    if (rough) back[i][2] = i % 2 === 1;
    front.push(add(joints[i], mul(nrm, -widths[i] / 2)));
  }
  return smooth([...back, ...tip, ...front.reverse()]);
}

// Bezier cmds for an arc of radius r around c, from the angle a0, turning by `turn`.
function arc(c, r, a0, turn) {
  const n = Math.ceil(Math.abs(turn) / (Math.PI / 2) - 1e-9) || 1,
    d = turn / n,
    k = (4 / 3) * Math.tan(d / 4) * r,
    cmds = [];
  for (let i = 0; i < n; i++) {
    const s = a0 + i * d,
      e = s + d;
    cmds.push([
      "C",
      c[0] + r * Math.cos(s) - k * Math.sin(s),
      c[1] + r * Math.sin(s) + k * Math.cos(s),
      c[0] + r * Math.cos(e) + k * Math.sin(e),
      c[1] + r * Math.sin(e) - k * Math.cos(e),
      c[0] + r * Math.cos(e),
      c[1] + r * Math.sin(e),
    ]);
  }
  return cmds;
}

// One bone from a to b, wa wide at a and wb at b: the hull of a circle at each end, so
// it is convex and cannot fold. `flat` cuts the end at a straight across the bone.
// `tuft` pulls the middle of the left side out into a tuft of fur.
function bone(a, b, wa, wb, flat, tuft) {
  const ra = wa / 2,
    rb = wb / 2,
    d = Math.hypot(b[0] - a[0], b[1] - a[1]),
    th = Math.atan2(b[1] - a[1], b[0] - a[0]);
  // Along the bone, a at (0, 0) and b at (d, 0): the side touches the circle at b at
  // the angle t, and starts at s.
  const t = flat
      ? Math.atan2(ra, -d) - Math.acos(clamp(rb / Math.hypot(d, ra), -1, 1))
      : Math.acos(clamp((ra - rb) / (d || 1), -1, 1)),
    s = flat ? [0, ra] : [ra * Math.cos(t), ra * Math.sin(t)],
    e = [d + rb * Math.cos(t), rb * Math.sin(t)],
    side = sub(e, s),
    mid = add(mul(add(s, e), 0.5), mul(unit([-side[1], side[0]]), tuft));
  const cmds = [
    ["M", ...s],
    ["L", ...mid],
    ["L", ...e],
    ...arc([d, 0], rb, t, -2 * t),
    ["L", s[0], -s[1]],
    ...(flat ? [] : arc([0, 0], ra, -t, 2 * t - TAU)),
    ["Z"],
  ];
  return cmds.map((c) => {
    const out = [c[0]];
    for (let i = 1; i < c.length; i += 2)
      out.push(...add(a, rot([c[i], c[i + 1]], th)));
    return out;
  });
}

// The range [min, max] of cmds along dir, curves sampled.
function span(cmds, dir) {
  let lo = Infinity,
    hi = -Infinity,
    p = [0, 0];
  const at = (x, y) => {
    const v = x * dir[0] + y * dir[1];
    lo = Math.min(lo, v);
    hi = Math.max(hi, v);
  };
  for (const c of cmds) {
    if (c[0] === "C")
      for (let i = 1; i < 16; i++) {
        const t = i / 16,
          u = 1 - t,
          b = (k) =>
            u * u * u * p[k] +
            3 * u * u * t * c[1 + k] +
            3 * u * t * t * c[3 + k] +
            t * t * t * c[5 + k];
        at(b(0), b(1));
      }
    if (c.length > 1) at(...(p = c.slice(-2)));
  }
  return [lo, hi];
}

// A tapered leg or tail: one shape for each bone. Where two bones overlap at a joint,
// the fill paints twice and leaves no hole. GPUI spans a gradient over the path's own
// bounds, so each bone takes the part of the limb's gradient that it covers: then the
// gradient runs on across the joints. `flat` cuts the top of the first bone;
// tufts[i] is bone i's fur.
function bones(joints, widths, fill, flat = false, tufts = []) {
  const all = joints
    .slice(1)
    .map((b, i) =>
      bone(
        joints[i],
        b,
        widths[i],
        widths[i + 1],
        flat && i === 0,
        tufts[i] ?? 0,
      ),
    );
  // Where each bone lies along the gradient (a CSS angle: 0 is up, 90 is right).
  const dir = [Math.sin(rad(fill.angle)), -Math.cos(rad(fill.angle))],
    spans = all.map((cmds) => span(cmds, dir)),
    lo = Math.min(...spans.map((r) => r[0])),
    hi = Math.max(...spans.map((r) => r[1])),
    color = (v) => mix(fill.from, fill.to, (v - lo) / (hi - lo));
  return all.map((cmds, i) =>
    shape(cmds, {
      angle: fill.angle,
      from: color(spans[i][0]),
      to: color(spans[i][1]),
    }),
  );
}

// ---- The wolf ----

export const PALETTE = {
  back: "#3f4652",
  coat: "#7b8291",
  light: "#d3d6dc",
  far: "#363b45",
  farLow: "#555b67",
  leg: "#6a7180",
  legLow: "#b4b9c2",
  ear: "#3a4049",
  earIn: "#24272d",
  eye: "#f2c14e",
  nose: "#121418",
  mouth: "#3a1f22",
  tailTip: "#23262c",
};

// The torso around the spine, from the hip (0, 0) to the shoulder (26, 0), with the
// hackles at the withers. +y is down.
const TORSO = [
  [-6.4, 1],
  [-6, -3.4],
  [-1.5, -5.6],
  [4, -6],
  [12, -5],
  [19, -5.8],
  [22, -6.6, true],
  [23.2, -6.1],
  [24.6, -7.6, true],
  [25.8, -7],
  [27.4, -8.4, true],
  [31, -5.4],
  [33.4, -1],
  [32.6, 4.2],
  [29, 8],
  [23.5, 8.2],
  [17, 5.6],
  [11, 4],
  [5, 5.4],
  [0, 6.6],
  [-4.4, 4.6],
];
// The head around its pivot at the back of the skull. The lower jaw opens around the
// corner of the mouth.
const HEAD_TOP = [
  [-2.6, -1.4],
  [-1.2, -4.8],
  [2.6, -5.6],
  [5.8, -4.6],
  [8.4, -3.1],
  [13, -2],
  [15, -0.7],
  [15.3, 0.6, true],
  [13.8, 1.2],
  [9.4, 1.6],
  [6.6, 2.3, true],
];
const JAW = [
  [12.8, 1.9, true],
  [9.4, 3.1],
  [5.2, 4.4],
];
const THROAT = [
  [1, 4.8],
  [-2.3, 2.9],
];
const MOUTH_CORNER = [6.6, 2.3];
const MUZZLE = [
  [5.6, 1.2],
  [11.6, 0.6],
  [13.8, 1.4],
  [10.4, 3.3],
  [6, 4],
  [3, 3.6],
];
const EAR = [
  [0.4, -4.6],
  [-1.6, -11, true],
  [3.4, -5.4],
];
const EAR_IN = [
  [0.9, -5.2],
  [-0.9, -9.4, true],
  [2.5, -5.6],
];

export const RUN_FRAMES = 16; // one stride, at 30 frames a second
const DUTY = 0.4; // share of a stride that a foot is on the ground

function footPath(phase, reach, lift, center) {
  if (phase < DUTY) return [center + reach * (1 - (2 * phase) / DUTY), 0, 0];
  const u = (phase - DUTY) / (1 - DUTY),
    up = Math.sin(Math.PI * u);
  return [center - reach + 2 * reach * ease(u), -lift * up, up];
}

// The pose: where the body is and where each foot goes. `t` is seconds for the howl
// and sleep, or the stride phase 0..1 for the run.
function pose(name, t) {
  if (name === "run") {
    const p = t;
    return {
      hip: [0, -15 - 1.2 * wave(p, 0.15)],
      angle: rad(-2 + 2.5 * wave(p, 0.4)),
      flex: 1 + 0.05 * wave(p, -0.1),
      head: [33.6, -9.4],
      headAngle: rad(9 + 3 * wave(p, 0.3)),
      ear: rad(-24),
      mouth: 0.18,
      eyes: true,
      tail: [rad(181 + 5 * wave(p, 0.2)), rad(-3)],
      legs: [
        ["hind", true, (p + 0.1) % 1],
        ["front", true, (p + 0.65) % 1],
        ["hind", false, p],
        ["front", false, (p + 0.55) % 1],
      ],
    };
  }
  if (name === "howl") {
    const c = t % 3.6,
      up = c < 0.7 ? ease(c / 0.7) : c < 2.9 ? 1 : 1 - ease((c - 2.9) / 0.7);
    return {
      hip: [0, -3.8],
      angle: rad(-22 - 3 * up),
      flex: 1,
      head: [33.6, -9.4],
      headAngle: rad(-18 - 30 * up + (up === 1 ? 0.8 * Math.sin(t * 19) : 0)),
      ear: rad(-6),
      mouth: up,
      eyes: true,
      howl: up === 1 ? (c - 0.7) / 2.2 : -1,
      tail: [rad(172), rad(4)],
      sit: true,
      breath: 0.4 * Math.sin((t * TAU) / 1.8),
    };
  }
  return {
    hip: [0, -5.8],
    angle: rad(1),
    flex: 1,
    head: [34, 2.2],
    headAngle: rad(10),
    ear: rad(-38),
    mouth: 0,
    eyes: false,
    tail: [rad(150), rad(-26)],
    lie: true,
    breath: 0.7 * Math.sin((t * TAU) / 3.6),
  };
}

// The wolf as shapes, back to front, with (0, 0) on the ground under the hip.
export function wolf(name, t) {
  const P = pose(name, t),
    shapes = [];
  const world = (p) =>
    add(P.hip, rot([13 + (p[0] - 13) * P.flex, p[1]], P.angle));
  const legShapes = [];

  // Legs, placed by IK from the foot path of the pose.
  const legsOf = P.legs ?? [
    ["hind", true],
    ["front", true],
    ["hind", false],
    ["front", false],
  ];
  for (const [kind, far, phase] of legsOf) {
    const hind = kind === "hind",
      anchor = world(
        hind ? [far ? 3 : 2, far ? -0.6 : 0] : [far ? 25 : 24, far ? 0.4 : 1],
      );
    let foot, joints;
    if (P.legs) {
      const [fx, fy, lifted] = footPath(
        phase,
        hind ? 10.5 : 11,
        hind ? 5 : 7,
        hind ? 1 : 2.5,
      );
      foot = [anchor[0] + fx, fy];
      if (hind) {
        const a = rad(25 + 45 * lifted),
          hock = add(foot, [-5 * Math.sin(a), -5 * Math.cos(a)]);
        const [knee, h] = ik(anchor, hock, 7.6, 7.2, -1);
        joints = [anchor, knee, h, add(h, sub(foot, hock))];
      } else {
        const a = rad(12 + 95 * lifted),
          wrist = add(foot, [2.6 * Math.sin(a), -2.6 * Math.cos(a)]);
        const [elbow, w] = ik(anchor, wrist, 6.8, 7.2, 1);
        joints = [anchor, elbow, w, add(w, sub(foot, wrist))];
      }
    } else if (hind) {
      // Folded under the body: the hock on the ground, the foot forward.
      foot = [anchor[0] + (P.sit ? 10 : 9) + (far ? 1.2 : 0), 0];
      const hock = add(foot, [-7.6, -1.2]);
      const [knee, h] = ik(anchor, hock, 7.6, 7.2, -1);
      joints = [anchor, knee, h, foot];
    } else if (P.sit) {
      foot = [anchor[0] + (far ? 2.6 : 1.4), 0];
      const [elbow, w] = ik(anchor, add(foot, [0.5, -2.5]), 6.8, 7.2, 1);
      joints = [anchor, elbow, w, foot];
    } else {
      // Lying: the forelegs stretch forward on the ground.
      foot = [anchor[0] + (far ? 15.5 : 14), 0];
      const [elbow, w] = ik(anchor, add(foot, [-2.8, -0.6]), 6.8, 7.2, 1);
      joints = [anchor, elbow, w, foot];
    }
    const last = unit(sub(joints[3], joints[2]));
    const toe = rot(last, rad(-80));
    // The paw: a soft oval that points forward from the foot, as its own shape so
    // it never overlaps the leg inside one path.
    legShapes.push([
      ...bones(
        joints,
        hind ? [9, 4.8, 3, 2.4] : [7.6, 4.2, 2.8, 2.4],
        {
          angle: 180,
          from: far ? PALETTE.far : PALETTE.leg,
          to: far ? PALETTE.farLow : PALETTE.legLow,
        },
        true,
      ),
      shape(
        ellipse(
          add(joints[3], mul(toe, 1)),
          1.9,
          1.15,
          Math.atan2(toe[1], toe[0]),
        ),
        far ? PALETTE.farLow : PALETTE.legLow,
      ),
    ]);
  }
  shapes.push(...legShapes[0], ...legShapes[1]);

  // Tail: bushy, with a dark tip. On the ground it follows the ground.
  {
    let a = P.tail[0],
      p = world([-5.4, -2.4]);
    const joints = [p];
    for (let i = 0; i < 5; i++) {
      p = add(p, [3.8 * Math.cos(a), 3.8 * Math.sin(a)]);
      if (p[1] > -1.2) p[1] = -1.2;
      joints.push(p);
      a += P.tail[1];
    }
    const end = joints[5],
      dir = unit(sub(end, joints[4]));
    shapes.push(
      ...bones(
        [...joints, add(end, mul(dir, 1.6))],
        [3.4, 4.8, 5.4, 4.8, 3.4, 1.4, 0.2],
        {
          angle: end[0] < joints[0][0] ? 270 : 90,
          from: PALETTE.coat,
          to: PALETTE.tailTip,
        },
        false,
        [0, 0.7, 0, 0.7],
      ),
    );
  }

  // Body, with the hind legs tucked behind it while lying and sitting.
  if (P.lie) shapes.push(...legShapes[2]);
  const torso = TORSO.map((q) => {
    const breath = P.breath && q[1] > 2 ? P.breath * (q[1] / 8) : 0;
    const w = world([q[0], q[1] + breath]);
    return q[2] ? [...w, true] : w;
  });
  shapes.push(
    shape(smooth(torso), { angle: 180, from: PALETTE.back, to: PALETTE.coat }),
  );
  // The light belly and chest.
  shapes.push(
    shape(
      smooth(
        [
          [33, 0],
          [32.2, 4.4],
          [28.6, 7.6],
          [23, 7.6],
          [17, 5.2],
          [11, 3.6],
          [16, 3.4],
          [24, 4.2],
          [30, 1.6],
        ].map((q) =>
          world([
            q[0],
            q[1] + (P.breath && q[1] > 2 ? P.breath * (q[1] / 8) : 0),
          ]),
        ),
      ),
      { angle: 180, from: PALETTE.coat + "00", to: PALETTE.light + "d0" },
    ),
  );
  if (!P.lie) shapes.push(...legShapes[2]);
  shapes.push(...legShapes[3]);

  // Neck with a ruff of fur underneath, then the head.
  const pivot = world(P.head);
  const base = world([26.5, -2.4]);
  const mid = add(mul(add(base, pivot), 0.5), rot([0, -1], P.angle));
  shapes.push(
    shape(limb([base, mid, pivot], [13, 10.5, 8], [], 1.1), {
      angle: 180,
      from: PALETTE.back,
      to: PALETTE.coat,
    }),
  );
  const head = (q) => {
    const w = add(pivot, rot(q, P.headAngle));
    return q[2] ? [...w, true] : w;
  };
  const jawTurn = rad(24 * P.mouth);
  const jaw = (q) => {
    const r = add(MOUTH_CORNER, rot(sub(q, MOUTH_CORNER), jawTurn));
    return head(q[2] ? [...r, true] : r);
  };
  const ear = (pts, dx) =>
    smooth(
      pts.map((q) => {
        const r = add(add([1.2, -5], rot(sub(q, [1.2, -5]), P.ear)), [dx, 0]);
        return head(q[2] ? [...r, true] : r);
      }),
    );
  shapes.push(shape(ear(EAR, -2), PALETTE.back));
  if (P.mouth > 0.05)
    shapes.push(
      shape(
        smooth(
          [head(MOUTH_CORNER), head([14, 1.2]), jaw(JAW[0])].map((q) => [
            ...q,
            true,
          ]),
        ),
        PALETTE.mouth,
      ),
    );
  shapes.push(
    shape(
      smooth([...HEAD_TOP.map(head), ...JAW.map(jaw), ...THROAT.map(head)]),
      {
        angle: 180,
        from: PALETTE.back,
        to: PALETTE.coat,
      },
    ),
  );
  shapes.push(
    shape(smooth(MUZZLE.map((q) => (q[1] > 2 ? jaw(q) : head(q)))), {
      angle: 180,
      from: PALETTE.coat,
      to: PALETTE.light,
    }),
  );
  shapes.push(
    shape(ear(EAR, 0), { angle: 180, from: PALETTE.back, to: PALETTE.ear }),
  );
  shapes.push(shape(ear(EAR_IN, 0), PALETTE.earIn));
  shapes.push(
    shape(ellipse(head([14.5, 0.1]), 0.95, 0.7, P.headAngle), PALETTE.nose),
  );
  if (P.eyes) {
    shapes.push(
      shape(
        ellipse(head([5.6, -2.3]), 1.15, 0.6, P.headAngle - rad(12)),
        PALETTE.eye,
        { part: "eye" },
      ),
    );
    shapes.push(shape(ellipse(head([5.9, -2.3]), 0.4, 0.4), PALETTE.nose));
  } else {
    shapes.push(
      shape(
        smooth([head([4.6, -2.4]), head([5.8, -1.9]), head([7, -2.4])], false),
        "#2a2e35",
        { stroke: 0.5 },
      ),
    );
  }
  // Sound of the howl: three arcs that leave the muzzle and fade. The head points up,
  // close to the top of the strip, so the arcs go forward and stay short: most of each
  // arc stays inside the strip.
  if (P.howl >= 0) {
    const tip = head([15.5, 0]),
      dir = P.headAngle + rad(50);
    for (let i = 0; i < 3; i++) {
      const u = (P.howl * 1.6 + i / 3) % 1,
        r = 3 + u * 4.5;
      const pts = [-0.6, -0.3, 0, 0.3, 0.6].map((s) =>
        add(tip, rot([r, 0], dir + s)),
      );
      shapes.push(
        shape(
          smooth(pts, false),
          `#dfe6ff${Math.round((1 - u) * 150)
            .toString(16)
            .padStart(2, "0")}`,
          {
            stroke: 0.7,
            part: "sound",
          },
        ),
      );
    }
  }
  // Moonlight along the back.
  shapes.push(
    shape(smooth(TORSO.slice(1, 11).map(world), false), "#dfe6ff", {
      stroke: 0.6,
      part: "rim",
    }),
  );
  return shapes.map(scaled);
}

// The wolf at 90%, so the howl fits in the 42 px strip.
const SCALE = 0.9;
const scaled = (s) => ({
  ...s,
  cmds: s.cmds.map((c) =>
    c.length === 1 ? c : [c[0], ...c.slice(1).map((v) => v * SCALE)],
  ),
  box: s.box.map((v) => v * SCALE),
  stroke: s.stroke && s.stroke * SCALE,
});

// The shadow under the wolf, as an ellipse around (0, 0).
export function shadow(name, t) {
  const P = pose(name, t),
    lift = clamp((-P.hip[1] - 15) / 4, 0, 1);
  return scaled(
    shape(ellipse([14, 0.6], 20 - 4 * lift, 1.8 - 0.4 * lift), "#00000059"),
  );
}

// ---- The land ----

export const LAND = 1200; // the land repeats every LAND px

const tri = (x, period) => {
  const f = (((x / period) % 1) + 1) % 1;
  return 1 - 2 * Math.abs(f - 0.5);
};
const peaks = (x) =>
  10 +
  13 * tri(x, 300) ** 2.2 +
  4 * tri(x + 70, 120) ** 1.4 +
  1.4 * tri(x + 13, 48);
const hills = (x) =>
  8 +
  3 * Math.sin((TAU * 2 * x) / LAND) +
  2 * Math.sin((TAU * 5 * x) / LAND + 1) +
  Math.sin((TAU * 11 * x) / LAND);

// Each land layer is built for the world range [x0, x0 + span], with x relative to x0.
// The scene rebuilds a layer when it has slid past its slack.
function ridge(x0, span, bottom, height, step = 4) {
  const cmds = [["M", 0, bottom]];
  for (let x = 0; x <= span; x += step)
    cmds.push(["L", x, bottom - height(x0 + x)]);
  cmds.push(["L", span, bottom], ["Z"]);
  return cmds;
}

// Pines on the hill line: a stack of three tiers. They never overlap.
function pine(x, y, h) {
  const w = h * 0.42,
    pts = [[x, y - h, true]];
  for (let i = 0; i < 3; i++) {
    const top = y - h + (h * (i + 0.7)) / 3.2,
      half = (w * (i + 1.4)) / 3.4;
    pts.push(
      [x + half, top + h * 0.12, true],
      [x + half * 0.45, top + h * 0.05, true],
    );
  }
  pts[pts.length - 1] = [x + w / 2, y, true];
  const right = pts.slice(1);
  const left = right.map(([px, py]) => [2 * x - px, py, true]).reverse();
  return smooth([pts[0], ...right, ...left]);
}
const SPOTS = [
  40, 52, 63, 190, 205, 330, 342, 356, 368, 470, 610, 622, 760, 905, 918, 931,
  1060,
];

export const LAYERS = {
  far: (x0, span, H) => shape(ridge(x0, span, H - 5, peaks), null),
  // Snow: a band along the ridge where a peak is higher than 19 px, thick at the top.
  snow(x0, span, H) {
    const ground = H - 5,
      cmds = [];
    for (
      let c = Math.floor(x0 / 300) * 300 + 150;
      c < x0 + span + 300;
      c += 300
    ) {
      const top = [];
      for (let x = c - 60; x <= c + 60; x += 2)
        if (peaks(x) > 19) top.push([x - x0, ground - peaks(x), peaks(x)]);
      if (top.length < 3) continue;
      const low = top.map(([x, y, h], i) => [
        x,
        y + 0.3 + (h - 19) * 0.55 + (i % 3 === 1 ? 0.8 : 0),
      ]);
      cmds.push(
        ["M", top[0][0], top[0][1]],
        ...top.slice(1).map((p) => ["L", p[0], p[1]]),
        ...low.reverse().map((p) => ["L", ...p]),
        ["Z"],
      );
    }
    return cmds.length ? shape(cmds, null) : null;
  },
  hills: (x0, span, H) => shape(ridge(x0, span, H - 4, hills), null),
  trees(x0, span, H) {
    const cmds = [];
    for (let k = Math.floor(x0 / LAND) - 1; k * LAND < x0 + span + 20; k++)
      for (const [i, s] of SPOTS.entries()) {
        const x = k * LAND + s;
        if (x < x0 - 10 || x > x0 + span + 10) continue;
        cmds.push(...pine(x - x0, H - 5 - hills(x) + 2, 7 + ((i * 7) % 6)));
      }
    return cmds.length ? shape(cmds, null) : null;
  },
  // Grass: short blades in small clumps along the ground.
  grass(x0, span, H) {
    const ground = H - 5,
      cmds = [];
    for (let x = Math.ceil(x0 / 18) * 18; x < x0 + span; x += 18) {
      const k = (x * 37) % 23;
      if (k > 12) continue;
      for (let b = -1; b <= 1; b++)
        cmds.push(
          ["M", x - x0 + b * 1.2, ground + 0.4],
          ["L", x - x0 + b * 2.2 + 0.6, ground - 2.2 - (k % 3)],
        );
    }
    return cmds.length ? shape(cmds, null, { stroke: 0.6 }) : null;
  },
};

// Stars over the left 62% of the sky: [x, y, radius, group]. Four groups blink in turn.
export function starField(W, H) {
  let seed = 11;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  return Array.from({ length: 60 }, (_, i) => [
    rnd() * W * 0.62,
    2 + rnd() * (H - 20),
    0.4 + rnd() ** 3 * 0.7,
    i % 4,
  ]);
}

// The sun or the full moon around (0, 0): rings of soft light [radius, color], then
// the disk and, for the moon, faint marks.
export function orbArt(sun) {
  const ring = (r, a) => [
    r,
    (sun ? "#ffd98a" : "#cfd8ff") +
      Math.round(a * 255)
        .toString(16)
        .padStart(2, "0"),
  ];
  return {
    halos: sun
      ? [ring(16, 0.07), ring(11, 0.1), ring(8, 0.16)]
      : [ring(17, 0.05), ring(12, 0.07), ring(9, 0.1)],
    disk: [
      shape(
        ellipse([0, 0], 6),
        sun ? "#fff1c4" : { angle: 135, from: "#fbf8ee", to: "#d9d4c2" },
      ),
      ...(sun
        ? []
        : [
            shape(
              [
                ...ellipse([-1.8, -1.4], 1.4),
                ...ellipse([1.9, 1.2], 1.1),
                ...ellipse([0.6, -2.9], 0.7),
                ...ellipse([-1.2, 2.4], 0.6),
              ],
              "#c5c0ad99",
            ),
          ]),
    ],
  };
}

// Colors for the hour, for the scene.
const INK = "#080a0e";
// The color at alpha a. A color with its own alpha (#rrggbbaa) keeps it: a times it.
export const alpha = (color, a) =>
  color.slice(0, 7) +
  Math.round(
    clamp(a, 0, 1) * (color.length > 7 ? parseInt(color.slice(7, 9), 16) : 255),
  )
    .toString(16)
    .padStart(2, "0");
export function colors(hour) {
  const [top, bot] = sky(hour),
    n = night(hour);
  return {
    top,
    bot,
    n,
    far: mix(mix(top, bot, 0.5), INK, 0.32 + 0.2 * n),
    snow: alpha(mix("#eef3fb", "#9fb0d6", n), 0.9 - 0.35 * n),
    mist: mix(bot, "#c8d4ee", 0.35),
    mistAlpha: 0.3 - 0.14 * n,
    hills: mix(bot, INK, 0.6 + 0.27 * n),
    trees: mix(mix("#2c5640", bot, 0.25), INK, 0.42 + 0.48 * n),
    ground: mix(bot, INK, 0.86),
    edge: alpha(mix(bot, "#ffffff", 0.4), 0.45),
    grass: mix(mix("#4c7a52", bot, 0.3), INK, 0.35 + 0.5 * n),
    star: "#e6ecff",
    // The wolf takes a little of the night's blue.
    tint: (c) => mix(c.slice(0, 7), "#1e2a48", 0.2 * n) + c.slice(7),
  };
}
