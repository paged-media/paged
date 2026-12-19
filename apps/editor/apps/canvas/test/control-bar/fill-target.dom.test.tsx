/*
 * This file is part of paged (https://paged.media).
 *
 * paged is free software: you may redistribute it and/or modify it under the
 * terms of the GNU Affero General Public License, version 3, as published by
 * the Free Software Foundation, OR under the Paged Media Enterprise License
 * (PMEL), a commercial license available from And The Next GmbH. Full
 * copyright and license information is available in LICENSE.md, distributed
 * with this source code.
 *
 * paged is distributed in the hope that it will be useful, but WITHOUT ANY
 * WARRANTY; without even the implied warranty of MERCHANTABILITY or FITNESS
 * FOR A PARTICULAR PURPOSE. See the licenses for details.
 *
 *  @copyright  Copyright (c) And The Next GmbH
 *  @license    AGPL-3.0-only OR Paged Media Enterprise License (PMEL)
 */

// Direct Layout 09.27 — the fill target on the bar, over the real engine:
// a text frame selected as an object names the paint a colour change acts
// on ("Apply to"), J switches it, the text's fill and the frame's paints
// have chips of their own, and Swap trades the frame's fill and stroke
// only. In raster editing J keeps the Healing tool's meaning: the frame
// tool's key outranks the host's (packages/shell/test/registries/
// keybinding.test.ts, IMG-3).

import { afterEach, describe, expect, test } from "bun:test";
import type { ElementId } from "@paged-media/client";
import { FormattingAffectsProvider, useRegistries } from "@paged-media/shell";
import { BAR_CONTEXT, ControlBar } from "@paged-media/shell/control-bar-ui";
import { useEffect } from "react";

import { registerHostControls } from "../../src/control-bar/contributions";
import { richScene, type RichScene } from "../panels/fixtures";
import { mountPanel, unmountAll, type PanelHarness } from "../panels/harness";

afterEach(unmountAll);

type H = PanelHarness<RichScene>;

function Bar() {
  const registries = useRegistries();
  useEffect(() => registerHostControls(registries), [registries]);
  return (
    <FormattingAffectsProvider>
      <ControlBar width={1680} />
    </FormattingAffectsProvider>
  );
}

const bar = (h: H) =>
  h.root.querySelector<HTMLElement>("[data-paged-control-bar]")!;
const field = (h: H, id: string) =>
  bar(h).querySelector<HTMLElement>(`[data-control-field="${id}"]`);
const address = (id: ElementId) => `${id.kind}:${String(id.id)}`;

async function press(h: H, el: Element | null) {
  expect(el).not.toBeNull();
  await h.click(el!);
}

/** Pick `swatch` in the chooser of the paint chip `id`. */
async function pick(h: H, id: string, swatch: string) {
  await press(h, field(h, id));
  const chip = [
    ...bar(h).querySelectorAll<HTMLElement>(
      "[data-paint-popover] [data-swatch-id]",
    ),
  ].find((e) => e.getAttribute("data-swatch-id") === swatch);
  await press(h, chip ?? null);
}

describe("DL-09.27 — Fill target", () => {
  test("DL-09.27 — the caption's text fill changed, the target switched to the frame and its paints swapped: the text change stays and no text stroke appears", async () => {
    const h = (await mountPanel(Bar, {
      id: "paged.test.fillTarget",
      scene: richScene,
    })) as H;
    const frame = h.scene.textFrame;
    const story = `story:${h.scene.storyId}`;
    // The frame has a stroke to swap: the scene's Spot.
    await h.mutate({
      op: "set",
      args: {
        address: address(frame),
        path: "frameStrokeColor",
        value: { type: "colorRef", value: h.scene.spot },
      },
    } as never);
    await h.select([frame]);
    await h.settle();
    expect(bar(h).getAttribute("data-bar-contexts")!.split(" ")).toContain(
      BAR_CONTEXT.textFrame,
    );
    const strokeBefore = await h.get(story, "characterStrokeColor");

    // The bar names the target: the frame, until J switches it.
    expect(field(h, "apply-to")!.textContent).toBe("Frame fill");
    await press(h, field(h, "switch-target"));
    expect(field(h, "apply-to")!.textContent).toBe("Text fill");
    expect(field(h, "switch-target")!.textContent).toBe("J · Frame fill");
    // With the text as the target, Swap is the frame's and says so.
    expect((field(h, "swap-frame-paints") as HTMLButtonElement).disabled).toBe(
      true,
    );

    // The caption's text fill: one write, all the frame's text.
    await pick(h, "text-fill", h.scene.red);
    expect(
      ((await h.get(address(frame), "frameTextFillColor")) as { value: string })
        .value,
    ).toBe(h.scene.red);
    const fillBefore = await h.get(address(frame), "frameFillColor");

    // Switch to the frame, swap its paints: one step.
    await press(h, field(h, "switch-target"));
    expect(field(h, "apply-to")!.textContent).toBe("Frame fill");
    const steps = (await h.client.undoLog(0)).undoLen;
    await press(h, field(h, "swap-frame-paints"));
    await h.settle();
    expect((await h.client.undoLog(0)).undoLen).toBe(steps + 1);
    expect(
      ((await h.get(address(frame), "frameFillColor")) as { value: string })
        .value,
    ).toBe(h.scene.spot);
    expect(await h.get(address(frame), "frameStrokeColor")).toEqual(fillBefore);
    // The text keeps its fill, and has no stroke it did not have.
    expect(
      ((await h.get(address(frame), "frameTextFillColor")) as { value: string })
        .value,
    ).toBe(h.scene.red);
    expect(await h.get(story, "characterStrokeColor")).toEqual(strokeBefore);
  });
});
