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

// DIRECT LAYOUT 09.43 — type on a path from the bar: Story, Destination,
// Text, Position and direction, Preview (an outline, the reading
// direction and the first words, nothing written), Cancel (the story where it was, the path
// as it was) and Attach (one undo step), for a free story or one in its
// frame (engine ADR 1398); an ineligible path says why.

import { afterAll, afterEach, beforeAll, describe, expect, it } from "bun:test";

import type { ElementId } from "@paged-media/plugin-api";
import type { HeadlessHost } from "@paged-media/plugin-sdk";

import {
  documentStories,
  drawBundle,
  freeStories,
  setTextOnPathStory,
  textOnPathOf,
} from "../../src";
import { F1_MULTI_SHAPE } from "../fixtures/corpus";
import { openHost } from "../headless/host";
import { settle, teardownPanels } from "../panels/harness";
import { mountBar } from "./bar-harness";

const CTX = "paged.layout.tool:media.paged.draw.tool.typeOnPath";
const ARC = { kind: "polygon", id: "upoly" } as ElementId;
const CAPTION = "The fold caption reads along the second arc here";

/** A story that flows in no frame: type into a new frame, delete the
 *  frame (the story survives). */
async function freeStory(h: HeadlessHost, text: string): Promise<string> {
  const before = new Set((await documentStories(h.host)).map((s) => s.selfId));
  const frame = await h.host.document.mutate({
    op: "insertTextFrame",
    args: { pageId: F1_MULTI_SHAPE.pageId, bounds: [20, 20, 140, 80] },
  });
  if (!frame.applied) throw new Error("insertTextFrame failed");
  const story = (await documentStories(h.host)).find(
    (s) => !before.has(s.selfId),
  )!.selfId;
  await h.host.document.mutate({
    op: "insertText",
    args: { storyId: story, offset: 0, text },
  });
  await h.host.document.mutate({
    op: "deleteFrame",
    args: { frameId: String((frame.createdId as { id: unknown }).id) },
  });
  return story;
}

describe("DL-09.43 — Type on a path from the bar", () => {
  let h: HeadlessHost;
  beforeAll(async () => {
    h = await openHost();
    h.loadBundle(drawBundle);
  });
  afterAll(() => h?.dispose());
  afterEach(() => {
    setTextOnPathStory(null);
    return teardownPanels(h);
  });

  const arcAnchors = async () =>
    JSON.stringify(await h.host.document.pathAnchors(ARC));

  it("DL-09.43 — preview the attachment on the arc, then cancel: the story stays free and the arc keeps its path", async () => {
    await h.load(F1_MULTI_SHAPE.bytes());
    const story = await freeStory(h, CAPTION);
    await h.host.selection.set([ARC]);
    const path = await arcAnchors();
    const bar = await mountBar(h, CTX);
    await settle();
    // Both ends are named, and what will run.
    expect(bar.value('[data-draw-bar-field="typePath.story"]')).toBe(story);
    expect(bar.text()).toContain("The fold caption reads");
    expect(
      bar.get('[data-bar-readout="typePath.destination"]').textContent,
    ).toContain("upoly");
    expect(bar.get('[data-bar-readout="typePath.text"]').textContent).toBe(
      "9 words",
    );

    // Preview: the arc outlined, an arrow the way the text reads and the
    // first words; nothing written.
    await bar.click('[data-bar-segment="center"]');
    await bar.click('[data-bar-action="typePath.preview"]');
    await settle();
    const shapes = h.overlayLayers().flatMap((l) => l.shapes);
    expect(shapes).toHaveLength(3);
    expect(shapes[2]).toMatchObject({
      kind: "text",
      text: "“The fold caption reads along the…” · 9 words",
    });
    expect(await arcAnchors()).toBe(path);
    expect(textOnPathOf(await h.host.document.getMetadata(ARC))).toBeNull();

    // Cancel: the preview goes, the story is still free, the arc unchanged.
    await bar.click('[data-bar-action="typePath.cancel"]');
    await settle();
    expect(h.overlayLayers().flatMap((l) => l.shapes)).toHaveLength(0);
    expect((await freeStories(h.host)).map((s) => s.selfId)).toEqual([story]);
    expect(await arcAnchors()).toBe(path);
    expect(textOnPathOf(await h.host.document.getMetadata(ARC))).toBeNull();

    // Attach: one undo step, centred on the path.
    await bar.click('[data-bar-action="typePath.attach"]');
    await settle();
    const ref = textOnPathOf(await h.host.document.getMetadata(ARC));
    expect(ref?.story).toBe(story);
    expect(await freeStories(h.host)).toEqual([]);
    await h.host.document.undo();
    expect((await freeStories(h.host)).map((s) => s.selfId)).toEqual([story]);
    expect(textOnPathOf(await h.host.document.getMetadata(ARC))).toBeNull();
  });

  it("DL-09.43 — the caption in its frame: preview the attachment on Arc 2, then cancel; the caption stays editable in its frame and Arc 2 keeps its path; attached, it runs along the arc and one undo puts it back", async () => {
    await h.load(F1_MULTI_SHAPE.bytes());
    const before = new Set(
      (await documentStories(h.host)).map((s) => s.selfId),
    );
    const frame = await h.host.document.mutate({
      op: "insertTextFrame",
      args: { pageId: F1_MULTI_SHAPE.pageId, bounds: [20, 20, 140, 80] },
    });
    if (!frame.applied) throw new Error("insertTextFrame failed");
    const caption = (await documentStories(h.host)).find(
      (s) => !before.has(s.selfId),
    )!.selfId;
    await h.host.document.mutate({
      op: "insertText",
      args: { storyId: caption, offset: 0, text: CAPTION },
    });
    const inFrame = async () =>
      (await h.host.document.frameChain(caption)).length;
    expect(await inFrame()).toBe(1);
    await h.host.selection.set([ARC]);
    const path = await arcAnchors();
    const bar = await mountBar(h, CTX);
    await settle();

    // The caption is offered from its frame, and named so.
    bar.change('[data-draw-bar-field="typePath.story"]', caption);
    await settle();
    expect(bar.value('[data-draw-bar-field="typePath.story"]')).toBe(caption);
    expect(bar.text()).toContain("(in a frame)");

    // Preview, then cancel: nothing written.
    await bar.click('[data-bar-action="typePath.preview"]');
    await settle();
    expect(h.overlayLayers().flatMap((l) => l.shapes)).toHaveLength(3);
    await bar.click('[data-bar-action="typePath.cancel"]');
    await settle();
    expect(h.overlayLayers().flatMap((l) => l.shapes)).toHaveLength(0);
    expect(await arcAnchors()).toBe(path);
    expect(textOnPathOf(await h.host.document.getMetadata(ARC))).toBeNull();
    // The caption is still in its frame, and editable there.
    expect(await inFrame()).toBe(1);
    const typed = await h.host.document.mutate({
      op: "insertText",
      args: { storyId: caption, offset: 0, text: "Now " },
    });
    expect(typed.applied).toBe(true);
    await h.host.document.undo();

    // Attach: the caption runs along the arc, its frame keeps a story of
    // its own; one undo puts it back in the frame.
    await bar.click('[data-bar-action="typePath.attach"]');
    await settle();
    expect(textOnPathOf(await h.host.document.getMetadata(ARC))?.story).toBe(
      caption,
    );
    expect(await inFrame()).toBe(0);
    await h.host.document.undo();
    expect(await inFrame()).toBe(1);
    expect(textOnPathOf(await h.host.document.getMetadata(ARC))).toBeNull();
    expect(await arcAnchors()).toBe(path);
  });

  it("DL-09.43 — an ineligible destination says what must change", async () => {
    await h.load(F1_MULTI_SHAPE.bytes());
    await freeStory(h, CAPTION);
    const frame = await h.host.document.mutate({
      op: "insertTextFrame",
      args: { pageId: F1_MULTI_SHAPE.pageId, bounds: [700, 300, 760, 500] },
    });
    if (!frame.applied) throw new Error("insertTextFrame failed");
    await h.host.selection.set([frame.createdId as ElementId]);
    const bar = await mountBar(h, CTX);
    await settle();
    const dest = bar.get('[data-bar-readout="typePath.destination"]');
    expect(dest.getAttribute("data-tone")).toBe("warn");
    expect(dest.getAttribute("title")).toBe(
      "Pick a rectangle, line or polygon to run the story along.",
    );
    expect(
      bar
        .get('[data-bar-action="typePath.attach"]')
        .getAttribute("aria-disabled"),
    ).toBe("true");
  });
});
