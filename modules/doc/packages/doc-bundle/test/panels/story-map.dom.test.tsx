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

// Direct Layout 26.06 — the Story map over the real engine: a story
// threaded through two frames on the page numbered vi and a third on vii,
// with more text than the three hold. Its frames are named by order and
// PRINTED folio, each a tab stop the arrow keys move along; the overset
// jump goes to the last frame on vii; and the Story view opened from there
// returns to the same frame.

import { afterEach, describe, expect, it } from "bun:test";

import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import type { ElementId } from "@paged-media/plugin-api";
import { covers } from "@paged-media/test-kit";
import * as React from "react";

import { STORY_MAP_PANEL_ID, STORY_VIEW_ID } from "../../src/story/ids";
import { docxPresent, requireDocx } from "../conformance/harness";
import { docHost, drive, mount, type DocHarness } from "./harness";

let d: DocHarness | null = null;

afterEach(() => {
  cleanup();
  d?.dispose();
  d = null;
});

requireDocx("doc component — the Story map (26.06)");

/** Seven pages, the sixth and seventh numbered vi and vii; a story in two
 *  frames on vi and one on vii, overset. */
async function foldGuide(h: DocHarness) {
  const doc = h.host.document;
  const mutate = async (m: unknown) => {
    const out = await doc.mutate(m as never);
    expect([(m as { op: string }).op, out.applied, out.error]).toEqual([
      (m as { op: string }).op,
      true,
      undefined,
    ]);
    return out as { createdId?: string | { id: string } };
  };
  for (let i = 0; i < 6; i++) {
    const pages = await doc.collection<{ selfId: string }>("pages");
    await mutate({
      op: "insertPage",
      args: { afterPageId: pages[pages.length - 1]!.selfId, masterId: null },
    });
  }
  const pages = await doc.collection<{ selfId: string }>("pages");
  const vi = pages[5]!.selfId;
  const vii = pages[6]!.selfId;
  await mutate({
    op: "insertSection",
    args: { atPage: vi, numberingStyle: "LowerRoman", startAt: 6 },
  });
  const frame = async (pageId: string, bounds: number[]) => {
    const made = (
      await mutate({ op: "insertTextFrame", args: { pageId, bounds } })
    ).createdId!;
    return typeof made === "string" ? made : made.id;
  };
  const f1 = await frame(vi, [72, 72, 200, 540]);
  const f2 = await frame(vi, [400, 72, 528, 540]);
  const f3 = await frame(vii, [72, 72, 200, 540]);
  await mutate({ op: "linkFrames", args: { from: f1, to: f2 } });
  await mutate({ op: "linkFrames", args: { from: f2, to: f3 } });
  const hit = await doc.hitTest(vi as never, [300, 130]);
  const storyId = hit!.storyId!;
  const words = Array.from({ length: 400 }, (_, i) => `fold${i}`).join(" ");
  await mutate({
    op: "insertText",
    args: { storyId, offset: 0, text: `The first fold holds ${words}` },
  });
  return { storyId, frames: [f1, f2, f3], vi, vii };
}

describe.skipIf(!docxPresent)(
  "the Story map (unavailable without bin/docx_js_bg.wasm)",
  () => {
    it("DL-26.06 — on a thread with two frames on folio vi, the second is reached by keyboard, the overset jump goes to the last frame on vii, and Story view returns with that frame selected", async () => {
      covers("panel:media.paged.doc.panel.storyMap");
      d = await docHost({ editor: true });
      const { storyId, frames, vii } = await foldGuide(d);
      const [f1, f2, f3] = frames;
      const view = mount(d.panel(STORY_MAP_PANEL_ID));
      const q = <T extends HTMLElement>(sel: string) =>
        view.container.querySelector<T>(sel);
      const chip = (id: string) =>
        q<HTMLButtonElement>(`[data-story-map-frame="${id}"]`)!;
      await waitFor(
        () => expect(q(`[data-story-map-frame="${f3}"]`)).not.toBeNull(),
        {
          timeout: 5000,
        },
      );

      // Each frame is named by its order, its place in the thread and the
      // page's printed folio.
      expect([f1, f2, f3].map((f) => chip(f!).textContent)).toEqual([
        "Frame 1 · Opening · p. vi",
        "Frame 2 · Continuation · p. vi",
        "Frame 3 · Last frame · p. vii",
      ]);
      expect(q("[data-story-map-summary]")!.textContent).toContain(
        "1 story needs space",
      );

      // The filters come from the summary.
      await drive(() =>
        fireEvent.click(q('[data-story-map-filter="unplaced"]')!),
      );
      expect(q(`[data-story-map-story="${storyId}"]`)).toBeNull();
      await drive(() =>
        fireEvent.click(q('[data-story-map-filter="overset"]')!),
      );
      expect(q(`[data-story-map-story="${storyId}"]`)).not.toBeNull();

      // The second frame on vi, reached by keyboard from the first.
      chip(f1!).focus();
      await drive(() => fireEvent.keyDown(chip(f1!), { key: "ArrowRight" }));
      expect(document.activeElement).toBe(chip(f2!));
      expect(chip(f2!).tabIndex).toBe(0);

      // The overset jump: the last frame, on vii, selected and in view.
      await drive(() =>
        fireEvent.click(q(`[data-story-map-overset="${storyId}"]`)!),
      );
      const selected = () =>
        (d!.host.selection.get() as Array<{ id: string }>).map((e) => e.id);
      expect(selected()).toEqual([f3!]);
      expect(d.editor!.activePage).toBe(vii);
      expect(document.activeElement).toBe(chip(f3!));

      // Open story from there; in the Story view the selection moves on;
      // back in the layout the same frame is selected again.
      await drive(() =>
        fireEvent.click(q(`[data-story-map-open="${storyId}"]`)!),
      );
      const storyView = d.h
        .viewsContributed()
        .find((v) => v.id === STORY_VIEW_ID)!;
      const Surface = storyView.render as React.ComponentType<{
        id: string;
        close(): void;
      }>;
      const shown = render(<Surface id={STORY_VIEW_ID} close={() => {}} />);
      await drive(() => d!.host.selection.set([] as ElementId[]));
      expect(selected()).toEqual([]);
      await waitFor(() =>
        expect(
          shown.container.querySelector("[data-story-view-close]"),
        ).not.toBeNull(),
      );
      await drive(() =>
        fireEvent.click(
          shown.container.querySelector("[data-story-view-close]")!,
        ),
      );
      expect(selected()).toEqual([f3!]);
      expect(d.editor!.activePage).toBe(vii);
    }, 60000);
  },
);
