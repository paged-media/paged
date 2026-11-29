// Layer ▸ Layer Style's effect commands, one shared case run by both of
// their suites: layer-style-commands.spec.ts over the fake editor (the unit
// layer) and headless/layer-style-commands.spec.ts over the real canvas
// engine (the integration layer). The surface gate wants each command
// asserted in both layers; the case is written here once, at the stronger
// of the two suites' assertions.

import { expect } from "bun:test";

import type { ImageSession } from "../src/session";
import { C } from "./command-kit";

/** The bundle with the 4×2 image ingested, on either host. */
export interface StyleRig {
  session: ImageSession;
  run(id: string, payload?: unknown): Promise<void>;
  /** The host's proof that the document received nothing. */
  sentNothing(): void;
}

const depth = (k: StyleRig) => k.session.state().history?.depth ?? 0;

/** `suffix` adds its effect (`key` in the layer's style) to the active
 *  layer with Photoshop's defaults and opens its `pane`, as one undo step;
 *  running it again only opens the pane; undo takes the effect away; the
 *  document receives nothing. */
export async function addsTheEffect(
  k: StyleRig,
  suffix: string,
  pane: string,
  key: string,
) {
  const d0 = depth(k);
  await k.run(`${C}.${suffix}`);
  expect(k.session.state().dialog).toEqual({
    kind: "layerStyle",
    index: 0,
    pane,
  });
  expect(k.session.state().layers.layers[0]!.style).toContain(key);
  expect(depth(k)).toBe(d0 + 1);
  // Running it again only opens the pane: the effect is there.
  await k.run(`${C}.${suffix}`);
  expect(depth(k)).toBe(d0 + 1);
  await k.session.undo();
  expect(k.session.layerStyle(0)).toBeNull();
  k.sentNothing();
}
