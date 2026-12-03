# ADR 0018: A wolf in a landscape left of the stats

- **Status:** Accepted, 2026-12-02.

## Context

- The stats groups are packed on the right of the strip ([ADR 0017](0017-stats-bar.md)). On a wide screen, most of the strip is empty.
- The user wanted something fun there that is not more work data.
- Of eight ideas and four styles, the user picked a landscape with an animal that shows the agents. Then the user asked for a wolf and smooth, high-definition art, not pixels.

## Decision

- `mods/stats/scene.js` draws a vector landscape in the empty left part of the strip. It fades into the strip before the groups.
- The sky, the stars and the sun or the full moon follow the local hour. The sun shows from 6:00 to 18:30, the moon for the rest.
- The land has snow-capped mountains, mist, hills with pines, and grass, in layers that move at their own speed.
- A wolf at 30% of the width shows the agents:

| Agents                               | Wolf                                        |
| ------------------------------------ | ------------------------------------------- |
| At least one is working              | It gallops, and the land moves past it.     |
| None working, one is done or blocked | It sits and howls at the sky.               |
| All idle                             | It sleeps, lying down, and breathes slowly. |

- `mods/stats/art.js` has the art as pure functions. `test/stats.test.mjs` tests it.
  - A wolf rig with three poses. Two-bone IK places the legs.
  - The legs and the tail are one shape for each bone, convex with round ends, so no shape folds at a bend. GPUI fills a path with the even-odd rule, so a fold is a hole. A test checks that no wolf shape covers an area twice.
  - The land layers, the stars, the sun and the moon. A browser can draw the same shapes to check the art.
- The scene is a nested view (`cx.new(Scene)`) with its own timer. A frame rebuilds only the scene, not the strip and its hover cards.
- Frames a second: 30 while the wolf runs or howls, 10 while it sleeps.
- A scene narrower than 160 px draws nothing and asks for no frames, because the wolf would be under the fade or cut off. It comes back when the strip gets wider.
- Cost control:
  - A shape becomes a GPUI path once and is then only moved. The wolf's frames are kept: 16 for one stride, 108 for one howl, and 36 for one breath of sleep, because sleep draws every third frame.
  - A land layer is built 200 px wider than the scene and rebuilt only when it has slid that far.
  - The sky, the mist and the fade are bands of plain boxes. The stars, the halos and the shadow are rounded boxes. GPUI paints a path again in each frame, but a box costs almost nothing.

## Alternatives

| Alternative                               | Why it lost                                                                     |
| ----------------------------------------- | ------------------------------------------------------------------------------- |
| A pixel fox at 8 frames a second          | Built first. The user asked for a wolf and smooth, high-definition art.         |
| Horizon line, sky band, day timeline      | The user picked the landscape from the four styles.                             |
| Draw the scene in the stats view          | Each frame would also rebuild the four hover cards.                             |
| Gradient paths for the sky and the fade   | They cost more than bands of boxes, for the same look.                          |
| Native `loop` and `transition` animations | They can move a box, but not bend the wolf's legs. Their redraw costs the same. |

## Consequences

- While the wolf runs, Herdr uses about 13% to 18% more of one core, on a large display with many terminals. About 10% of that is Herdr's redraw of the window at 30 frames a second, which any smooth animation costs. While it sleeps, the cost is about a third.
- The scene runs all the time. It does not stop when the window is hidden.
- When an agent works, the wolf runs. It shows done or blocked only when no agent works.
- To lower the cost, change `FPS` in `scene.js`.
