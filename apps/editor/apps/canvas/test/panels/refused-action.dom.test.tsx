/*
 * This file is part of paged (https://paged.media), the commercial editor
 * for the paged IDML engine.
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

// A refused action (Direct Layout 11.33, the editor's part) with two
// editors open, each over its own engine: moving a locked frame is refused
// in the editor that tried, which says what was refused and why, that
// nothing changed, the remedy and the engine's words behind Details; the
// other editor says nothing. Unlocked, one retry goes through and the
// warning clears.
//
// Not the study's acceptance, which locks the frame's LAYER: the engine
// refuses a move of a locked item (C-77) but not yet of an item on a
// locked layer, which it moves. The refusal names a locked layer and
// offers Layers when the engine refuses one (`lockRefusalOf`).

import { afterEach, describe, expect, test } from "bun:test";
import type { Mutation } from "@paged-media/client";
import { FeedbackToasts, useFeedbackWiring } from "@paged-media/shell";
import { covers } from "@paged-media/test-kit";

import { PropertiesPanel } from "../../src/panels/inspector/properties-panel";
import { richScene, type RichScene } from "./fixtures";
import { mountPanel, unmountAll, type PanelHarness } from "./harness";

afterEach(unmountAll);

/** The Properties panel, and the editor's toast channel beside it, wired
 *  as the shell wires it. */
function PropertiesWithFeedback() {
  useFeedbackWiring();
  return (
    <>
      <PropertiesPanel />
      <FeedbackToasts />
    </>
  );
}

type H = PanelHarness<RichScene>;

const mount = () =>
  mountPanel(PropertiesWithFeedback, {
    id: "paged.properties",
    scene: richScene,
  });

const x = (h: H) =>
  h.root.querySelector<HTMLInputElement>(
    `[data-page-bounds] input[aria-label="x"]`,
  )!;
const toasts = (h: H) => [
  ...h.root.querySelectorAll<HTMLElement>("[data-feedback-toast]"),
];

const setLocked = (h: H, locked: boolean) =>
  h.mutate({
    op: "setElementProperty",
    args: {
      elementId: h.scene.rect,
      path: "elementLocked",
      value: { type: "bool", value: locked },
    },
  } as Mutation);

const UNLOCK = "paged.object.unlockAllOnSpread";

describe("Refused action", () => {
  test("a refused move is said in the editor that tried: what and why, that nothing changed, the remedy and Details; a retry once unlocked clears it", async () => {
    covers("panel:paged.properties");
    const a = await mount();
    const b = await mount();
    const unlock = a.spyCommand(UNLOCK);
    b.spyCommand(UNLOCK);
    await a.select([a.scene.rect]);
    await b.select([b.scene.rect]);
    await setLocked(a, true);
    const where = async (h: H) =>
      JSON.stringify(await h.client.elementGeometry([h.scene.rect]));
    const before = await where(a);

    // Editor A moves the frame: refused, and said there only.
    await a.typeInto(x(a), "100");
    expect(toasts(a)).toHaveLength(1);
    expect(toasts(b)).toHaveLength(0);
    const toast = toasts(a)[0]!;
    expect(toast.getAttribute("data-outcome")).toBe("blocked");
    // What was refused, and why.
    expect(toast.querySelector("[data-feedback-headline]")!.textContent).toBe(
      "Could not move the selection: the object is locked.",
    );
    // That nothing changed.
    expect(toast.querySelector("[data-feedback-change]")!.textContent).toBe(
      "Nothing changed.",
    );
    expect(await where(a)).toBe(before);
    // The engine's own words only behind Details.
    expect(toast.textContent).not.toContain('locked"');
    await a.click(toast.querySelector("[data-feedback-details-toggle]")!);
    expect(
      a.root.querySelector("[data-feedback-detail]")!.textContent,
    ).toContain("locked");

    // The remedy, in this editor only.
    const remedy = toasts(a)[0]!.querySelector<HTMLButtonElement>(
      `[data-feedback-action="${UNLOCK}"]`,
    )!;
    expect(remedy.textContent).toBe("Unlock all on spread");
    await a.click(remedy);
    expect(unlock).toHaveLength(1);
    expect(b.invoked(UNLOCK)).toHaveLength(0);

    // Refused again, then unlocked: one retry goes through and the
    // warning clears.
    await a.typeInto(x(a), "100");
    expect(toasts(a)).toHaveLength(1);
    await setLocked(a, false);
    await a.typeInto(x(a), "100");
    expect(toasts(a)).toHaveLength(0);
    expect(await where(a)).not.toBe(before);
    expect(toasts(b)).toHaveLength(0);
  });
});
