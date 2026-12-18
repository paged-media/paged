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

// Actions' Skipped edits (editor ADR 1240, amendment 2; the brief's 22.01):
// a recording keeps what it captures, but a canvas drag and typed text are
// left out of a run. They are listed under Skipped edits with their count;
// a drag's row can be included on purpose, typing never. The width edit is
// the Object panel's own W field, the drag a committed canvas-transform
// session with its measured intent (what the canvas hands the coordinator),
// the typing a text edit with no command behind it. The fit is a command
// run through the registry, as every menu, key and panel button runs one.

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { useEffect } from "react";

import {
  useInteractionCoordinator,
  type InteractionCoordinator,
} from "@paged-media/shell";
import { covers } from "@paged-media/test-kit";

import { ActionsPanel } from "../../src/panels/automation/actions-panel";
import { ObjectTransformPanel } from "../../src/panels/geometry/object-transform-panel";
import { richScene, type RichScene } from "./fixtures";
import { mountPanel, unmountAll, type PanelHarness } from "./harness";
import { addr } from "./support/frames";

beforeEach(() => localStorage.clear());
afterEach(unmountAll);

type H = PanelHarness<RichScene>;

let coordinator: InteractionCoordinator | null = null;

/** The Object panel (its W field) above the Actions panel, as a dock shows
 *  them; the coordinator the canvas commits its gestures to. */
function ObjectAndActions() {
  const live = useInteractionCoordinator();
  useEffect(() => {
    coordinator = live;
  }, [live]);
  return (
    <>
      <ObjectTransformPanel />
      <ActionsPanel />
    </>
  );
}

const FIT = "paged.test.fitFrameToContent";

async function mount() {
  const fits: unknown[] = [];
  const h = (await mountPanel(ObjectAndActions, {
    id: "paged.actions",
    scene: richScene,
    registries: (r) => {
      r.commands.register({
        id: FIT,
        title: "Fit frame to content",
        handler: (_p: unknown, payload?: unknown) => {
          fits.push(payload ?? null);
        },
      });
    },
  })) as H;
  return { h, fits };
}

const action = (h: H, name: string) =>
  h.root.querySelector<HTMLElement>(`[data-cockpit-action="${name}"]`)!;
const width = (h: H) =>
  h.root.querySelector<HTMLInputElement>('input[aria-label="width"]')!;
const widthOf = async (h: H, id: RichScene["rect"]) => {
  const b = (await h.get(addr(id), "frameBounds")) as { value: number[] };
  return b.value[3]! - b.value[1]!;
};
const previewSteps = (h: H) =>
  [
    ...h.root.querySelectorAll(
      "[data-actions-preview] [data-actions-preview-step]",
    ),
  ].map((s) => s.textContent ?? "");

/** Record the four edits on the rectangle and keep the action. */
async function recordFour(h: H) {
  await h.select([h.scene.rect]);
  await h.click(action(h, "actions-record"));
  // A width edit, in the Object panel's W field.
  await h.typeInto(width(h), "200");
  // A fit command.
  await h.act(() => h.registries.commands.invoke(FIT));
  // A drag on the canvas: the canvas commits its session with the intent
  // it measured (24 pt to the right).
  await h.act(() => {
    const s = coordinator!.begin({
      owner: "canvas-transform",
      kind: "translate",
      pointerId: 1,
      mutating: true,
      onAbort: () => {},
    });
    coordinator!.end(s!, "commit", "pointerup", {
      kind: "move",
      dx: 24,
      dy: 0,
      copy: false,
    });
  });
  // Typing in a text frame: an edit with no command behind it.
  await h.act(() =>
    h.client.mutate({
      op: "insertText",
      args: { storyId: h.scene.storyId, offset: 0, text: "Hello " },
    } as never),
  );
  await h.user.type(
    h.root.querySelector<HTMLInputElement>("[data-actions-name]")!,
    "Width and fit",
  );
  await h.click(action(h, "actions-stop"));
  await h.settle();
}

const savedId = (h: H) =>
  h.root.querySelector("[data-actions-row]")!.getAttribute("data-actions-row")!;

describe("Actions: skipped edits", () => {
  test("DL-22.01 — Record a width edit, a fit command, a drag and typing. Preview on a second frame and verify that only width and fit are replayed", async () => {
    covers("panel:paged.actions");
    const { h, fits } = await mount();
    await recordFour(h);
    const id = savedId(h);
    // Stop opens the action: the drag and the typing are its skipped edits.
    expect(
      h.root.querySelector(`[data-actions-detail="${id}"]`),
    ).not.toBeNull();
    const skipped = h.root.querySelector("[data-actions-skipped]")!;
    expect(skipped.getAttribute("data-actions-skipped")).toBe("2");
    expect(skipped.textContent).toContain("Skipped edits (2)");
    expect(
      skipped.querySelector("[data-actions-skipped-step]")?.textContent,
    ).toContain("Move the selection by 24");
    expect(
      skipped.querySelector("[data-actions-skipped-typing]")?.textContent,
    ).toBe("1 typing edit: never replayed");
    // The replayed steps: the width and the fit, nothing else.
    expect(h.root.querySelectorAll("[data-actions-step]")).toHaveLength(2);

    // Preview on a second frame.
    await h.select([h.scene.oval]);
    const before = await widthOf(h, h.scene.oval);
    expect(before).not.toBe(200);
    fits.length = 0;
    await h.click(action(h, `actions-preview-${id}`));
    await h.settle();
    const steps = previewSteps(h);
    expect(steps).toHaveLength(2);
    expect(steps[0]).toContain("Set frame bounds to [400,72,500,272]");
    expect(steps[0]).toContain("oval:");
    expect(steps[1]).toContain("Fit frame to content");
    // The preview ran nothing.
    expect(fits).toEqual([]);
    expect(await widthOf(h, h.scene.oval)).toBe(before);

    await h.click(action(h, "actions-run"));
    await h.settle();
    expect(fits).toHaveLength(1);
    expect(await widthOf(h, h.scene.oval)).toBe(200);
  });

  test("a drag included on purpose is a step of the next run; typing has no such choice", async () => {
    covers("panel:paged.actions");
    const { h } = await mount();
    await recordFour(h);
    const id = savedId(h);
    const skipped = () => h.root.querySelector("[data-actions-skipped]");
    expect(
      skipped()?.querySelector("[data-actions-skipped-typing] button"),
    ).toBeNull();
    await h.click(
      skipped()!.querySelector<HTMLElement>("[data-actions-include]")!,
    );
    // Only the typing is left out now.
    expect(skipped()?.getAttribute("data-actions-skipped")).toBe("1");
    expect(h.root.querySelectorAll("[data-actions-step]")).toHaveLength(3);
    await h.select([h.scene.oval]);
    await h.click(action(h, `actions-preview-${id}`));
    await h.settle();
    const steps = previewSteps(h);
    expect(steps).toHaveLength(3);
    expect(steps[2]).toContain("Move the selection by 24");
  });
});
