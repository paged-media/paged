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

// A multi-line text field over the real engine (Direct Layout DL-11.04;
// the panel kit's DraftTextarea behind the shell's PropertyField): what an
// input method composes and the line breaks typed stay in the draft
// through a failed save, a retry saves them once, the canvas selection
// does not move, and one Undo returns the previous text.

import { afterEach, describe, expect, test } from "bun:test";
import { act, fireEvent } from "@testing-library/react";
import { PropertyField } from "@paged-media/shell";

import { TEXT, textScene, type TextScene } from "./fixtures";
import { mountPanel, unmountAll, type PanelHarness } from "./harness";

afterEach(unmountAll);

/** The story the field edits, known once the scene is built. */
let story = "";

function DescriptionPanel() {
  return <PropertyField path="content" targets={[story]} label="Description" />;
}

const content = async (h: PanelHarness<TextScene>) =>
  ((await h.get(story, "content")) as { value: unknown }).value;
const undoLen = async (h: PanelHarness<TextScene>) =>
  (await h.client.undoLog(0)).undoLen;

describe("Multi-line text", () => {
  test("DL-11.04 — two lines typed through an input method survive a failed save and a retry once; the selection stays; Undo returns the old text", async () => {
    const h = await mountPanel(DescriptionPanel, {
      id: "test.description",
      scene: async (ctx) => {
        const s = await textScene(ctx);
        story = `story:${s.storyId}`;
        return s;
      },
    });
    await h.select([h.scene.textFrame]);
    const box = h.root.querySelector<HTMLTextAreaElement>(
      '[data-property-field="content"] textarea',
    )!;
    expect(box.value).toBe(TEXT);
    const before = await undoLen(h);
    const from = h.mark();

    // The first save fails (a write the object model refuses); the
    // second goes through.
    const objects = h.objects.model.objects;
    const realSet = objects.set.bind(objects);
    const writes: unknown[] = [];
    let failures = 1;
    objects.set = async (address, path, value, opts) => {
      writes.push(value);
      if (failures-- > 0)
        return { applied: false, undoSteps: 0, code: "failed" };
      return realSet(address, path, value, opts);
    };

    // Two lines, the second composed by an input method. Enter inside
    // the composition completes it; it neither saves nor leaves.
    const two = "Paper fold\n折り紙";
    await act(async () => box.focus());
    fireEvent.change(box, { target: { value: "Paper fold\n" } });
    fireEvent.compositionStart(box);
    fireEvent.change(box, { target: { value: "Paper fold\nおりがみ" } });
    fireEvent.keyDown(box, { key: "Enter", isComposing: true, keyCode: 229 });
    fireEvent.change(box, { target: { value: two } });
    fireEvent.compositionEnd(box);
    // A plain Enter is a line break, not a save.
    fireEvent.keyDown(box, { key: "Enter" });
    await h.settle();
    expect(writes).toEqual([]);

    // Leaving the field saves; the save fails, the draft stays.
    await act(async () => {
      fireEvent.blur(box);
    });
    await h.settle();
    expect(writes).toEqual([two]);
    expect(box.value).toBe(two);
    expect(h.root.querySelector("[data-draft-failure]")).not.toBeNull();
    expect(await content(h)).toBe(TEXT);
    expect(await undoLen(h)).toBe(before);

    // A retry saves both lines, once.
    await h.click(
      h.root.querySelector<HTMLButtonElement>("[data-draft-retry]")!,
    );
    await h.settle();
    expect(writes).toEqual([two, two]);
    expect(await content(h)).toBe(two);
    expect(box.value).toBe(two);
    expect(h.root.querySelector("[data-draft-failure]")).toBeNull();
    expect(await undoLen(h)).toBe(before + 1);

    // The canvas selection never moved, and nothing reached it.
    expect(h.sent("setElementSelection", from)).toEqual([]);
    expect(h.sent("setSelection", from)).toEqual([]);

    // One Undo returns the previous text, in the model and the field.
    await h.act(() => h.client.undo());
    expect(await content(h)).toBe(TEXT);
    expect(box.value).toBe(TEXT);
  });
});
