// The landscape in the empty left part of the stats strip (ADR 0018): mountains with
// snow, hills with pines, and a sun or a full moon under a sky that follows the hour.
// A wolf runs while an agent works and the land moves past it. It howls at the sky when
// an agent is done or blocked, and sleeps when all are idle. The art is in `art.js`.
//
// A nested view, so its 30 frames a second rebuild only the scene, not the strip and
// its hover cards. GPUI paints a path again in each frame, at a cost that grows with
// its area, so:
// - Paths are built once and only moved. A land layer is built SLACK px wider than the
//   scene and rebuilt only when it has slid that far.
// - Everything that can be a box is a box: the sky and the fade are bands, the stars,
//   the halos and the shadow are rounded boxes.

import { View, div, PathBuilder, Background } from "gpui-kit";
import { theme, agents, settings } from "herdr";
import { orb, wolfMode, mix } from "./lib.js";
import {
  wolf,
  shadow,
  LAYERS,
  starField,
  orbArt,
  colors,
  alpha,
  RUN_FRAMES,
} from "./art.js";

const FPS = 30;
const SPEED = 98; // px a second of the ground: the speed of a foot on the ground
const LOOP = 3.6 * FPS; // frames in one howl and in one breath of sleep
const SLACK = 200;
// Under this width the wolf is under the fade or cut off, so the scene draws nothing.
const MIN_W = 160;
// Each land layer and its speed as a share of the ground's.
const SPEEDS = { far: 0.08, snow: 0.08, hills: 0.35, trees: 0.35, grass: 1 };
const ORBS = { sun: orbArt(true), moon: orbArt(false) };

// A shape's GPUI path, built once and kept on the shape.
function pathOf(s) {
  if (s.path) return s.path;
  let p = s.stroke ? PathBuilder.stroke(s.stroke) : PathBuilder.fill();
  for (const c of s.cmds) {
    if (c[0] === "M") p = p.move_to(c[1], c[2]);
    else if (c[0] === "L") p = p.line_to(c[1], c[2]);
    else if (c[0] === "C")
      p = p.cubic_bezier_to(c[5], c[6], c[1], c[2], c[3], c[4]);
    else p = p.close();
  }
  return (s.path = p.build());
}
const paintOf = (fill) =>
  typeof fill === "string"
    ? fill
    : Background.linear_gradient(fill.angle, fill.from, fill.to);
const box = (x, y, w, h, color) =>
  div().absolute().left(x).top(y).w(w).h(h).bg(color);

export default class Scene extends View {
  init(_props, cx) {
    this.w = 0;
    this.h = 42;
    this.tick = 0;
    this.scroll = 0;
    this.mode = "sleep";
    this.start = 0; // the tick of the last change of mode
    this.frames = { run: [], howl: [], sleep: [] };
    this.layers = {};
    cx.timer.every(1000 / FPS, (cx) => {
      this.tick++;
      if (this.mode === "run") this.scroll += SPEED / FPS;
      if (this.w < MIN_W) return;
      // Sleep moves slowly: 10 frames a second are enough, at a third of the cost.
      if (this.mode !== "sleep" || (this.tick - this.start) % 3 === 0)
        cx.notify();
    });
  }

  // The wolf and its shadow for this frame, built once for each frame of each loop.
  // A loop starts at its first frame when the mode changes, so a howl starts with
  // the head down.
  wolfFrame(mode) {
    const n = this.tick - this.start,
      k = mode === "run" ? n % RUN_FRAMES : n % LOOP;
    const t = mode === "run" ? k / RUN_FRAMES : k / FPS;
    return (this.frames[mode][k] ??= {
      wolf: wolf(mode, t),
      shadow: shadow(mode, t),
    });
  }

  // A land layer and how far to move it left.
  layer(name) {
    const off = this.scroll * SPEEDS[name],
      base = Math.floor(off / SLACK) * SLACK,
      c = this.layers[name];
    if (c?.base !== base || c.w !== this.w || c.h !== this.h)
      this.layers[name] = {
        base,
        w: this.w,
        h: this.h,
        shape: LAYERS[name](base, this.w + SLACK, this.h),
      };
    return [this.layers[name].shape, base - off];
  }

  render(_cx) {
    const W = this.w,
      H = this.h,
      layers = [];
    const mode = wolfMode(agents());
    if (mode !== this.mode) {
      this.mode = mode;
      this.start = this.tick;
    }
    if (W >= MIN_W) {
      this.stars ??= {};
      if (this.stars.w !== W) this.stars = { w: W, list: starField(W, H) };
      const d = new Date(),
        hour = d.getHours() + d.getMinutes() / 60,
        C = colors(hour),
        t = this.tick / FPS,
        ground = H - 5;
      const at = (s, fill, x = 0, y = 0) =>
        s &&
        layers.push(
          window
            .paint_path(pathOf(s), paintOf(fill))
            .absolute()
            .left(x + s.box[0])
            .top(y + s.box[1])
            .w(s.box[2])
            .h(s.box[3]),
        );

      // The sky: 14 bands from the top color to the bottom one.
      for (let i = 0; i < 14; i++)
        layers.push(
          box(
            0,
            (i * H) / 14,
            W,
            H / 14 + 0.5,
            mix(C.top, C.bot, (i + 0.5) / 14),
          ),
        );
      // Stars, in four groups that blink in turn.
      if (C.n > 0) {
        const a = [0, 1, 2, 3].map((g) =>
          alpha(C.star, C.n * (0.55 + 0.4 * Math.sin(t * 2.6 + g * 1.6))),
        );
        for (const [x, y, r, g] of this.stars.list)
          layers.push(box(x - r, y - r, 2 * r, 2 * r, a[g]).rounded(r));
      }
      // The sun or the moon on an arc over the left part, with rings of soft light.
      const o = orb(hour),
        art = ORBS[o.sun ? "sun" : "moon"],
        ox = 18 + o.f * W * 0.45,
        oy = H - 20 - Math.sin(o.f * Math.PI) * (H - 26);
      for (const [r, color] of art.halos)
        layers.push(box(ox - r, oy - r, 2 * r, 2 * r, color).rounded(r));
      for (const s of art.disk) at(s, s.fill, ox, oy);

      // The land, in layers that move at their own speed.
      const [far, farX] = this.layer("far");
      at(far, C.far, farX);
      const [snow, snowX] = this.layer("snow");
      at(snow, C.snow, snowX);
      // Mist at the foot of the mountains: thin bands, faint at the top and bottom.
      for (let i = 0; i < 6; i++)
        layers.push(
          box(
            0,
            ground - 13 + i * 1.5,
            W,
            1.5,
            alpha(C.mist, C.mistAlpha * Math.sin((Math.PI * (i + 0.5)) / 6)),
          ),
        );
      const [hills, hillsX] = this.layer("hills");
      at(hills, C.hills, hillsX);
      const [trees, treesX] = this.layer("trees");
      at(trees, C.trees, treesX);
      layers.push(box(0, ground, W, H - ground, C.ground));
      layers.push(box(0, ground, W, 0.5, C.edge));
      const [grass, grassX] = this.layer("grass");
      at(grass, C.grass, grassX);

      // The wolf, at 30% of the width, on its shadow.
      const x = Math.max(40, W * 0.3),
        f = this.wolfFrame(this.mode),
        sb = f.shadow.box;
      layers.push(
        box(x + sb[0], ground + sb[1], sb[2], sb[3], f.shadow.fill).rounded(
          sb[3] / 2,
        ),
      );
      for (const s of f.wolf) {
        if (s.part === "rim") {
          if (C.n > 0) at(s, alpha("#dfe6ff", 0.55 * C.n), x, ground);
          continue;
        }
        at(
          s,
          typeof s.fill === "string"
            ? C.tint(s.fill)
            : { ...s.fill, from: C.tint(s.fill.from), to: C.tint(s.fill.to) },
          x,
          ground,
        );
      }
      // Fade into the strip before the groups, so the numbers stay easy to read. The
      // bands are translucent, so they have whole-pixel edges and do not overlap: an
      // overlap would be a darker line.
      const chrome = theme().chrome,
        x0 = W * 0.6,
        fw = (W * 0.4) / 24;
      for (let i = 0; i < 24; i++) {
        const l = Math.round(x0 + i * fw),
          r = i < 23 ? Math.round(x0 + (i + 1) * fw) : Math.ceil(W);
        layers.push(box(l, 0, r - l, H, alpha(chrome, (i + 1) / 24)));
      }
    }

    return (
      div()
        .id("scene")
        .flex_1()
        .min_w(0)
        .h_full()
        .relative()
        .overflow_hidden()
        // The sizes are window px: divided by the zoom, they are the px of the layers.
        .on_size_change((s, cx) => {
          const zoom = Number(settings().zoom) || 1,
            w = s.width / zoom,
            h = s.height / zoom;
          if (w === this.w && h === this.h) return;
          this.w = w;
          this.h = h;
          cx.notify();
        })
        .children(layers)
    );
  }
}
