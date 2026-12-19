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

// The workspaces' bars over the real engine (Direct Layout 09.58, 09.59,
// 09.62): the controls a workflow mode adds after the selection's, on the
// shell's `ControlBar` with the host's controls registered. Each study
// asserts what lands in the document, the undo history, the selection and
// the focus.

import { afterEach, describe, expect, test } from "bun:test";
import type { CommentSummary, ElementId } from "@paged-media/client";
import {
  createValueStore,
  getFocusedThread,
  setCockpitPageNavigator,
  useContentSelection,
  useRegistries,
  useSelection,
  useWorkflowMode,
} from "@paged-media/shell";
import { ControlBar, modeContext } from "@paged-media/shell/control-bar-ui";
import { covers } from "@paged-media/test-kit";
import { useEffect, useSyncExternalStore } from "react";

import { registerHostControls } from "../../src/control-bar/contributions";
import { pageCommentMutation } from "../../src/panels/review/comments-model";
import { richScene, type RichScene } from "../panels/fixtures";
import { withInter } from "../panels/support/checks";
import { greyPng } from "../panels/support/png";
import { mountPanel, unmountAll, type PanelHarness } from "../panels/harness";

afterEach(unmountAll);

type H = PanelHarness<RichScene>;

const width = createValueStore(1680);

/** What the editor holds beside the bar, for the assertions. */
const seen = {
  mode: "design" as string,
  setMode: (_: string) => {},
  selection: [] as readonly ElementId[],
  content: null as ReturnType<typeof useContentSelection>["contentSelection"],
};

function Bar() {
  const registries = useRegistries();
  useEffect(() => registerHostControls(registries), [registries]);
  const w = useSyncExternalStore(width.subscribe, width.get, width.get);
  const { mode, setMode } = useWorkflowMode();
  const { elementSelection } = useSelection();
  const { contentSelection } = useContentSelection();
  useEffect(() => {
    seen.mode = mode;
    seen.setMode = setMode;
    seen.selection = elementSelection;
    seen.content = contentSelection;
  });
  return <ControlBar width={w} />;
}

async function mount(): Promise<H> {
  localStorage.clear();
  width.set(1680);
  return (await mountPanel(Bar, {
    id: "paged.test.modeBar",
    scene: richScene,
  })) as H;
}

const bar = (h: H) =>
  h.root.querySelector<HTMLElement>("[data-paged-control-bar]")!;
const entries = (h: H) =>
  [...bar(h).querySelectorAll<HTMLElement>(":scope > [data-bar-entry]")].map(
    (e) => e.getAttribute("data-bar-entry")!,
  );
const contexts = (h: H) => bar(h).getAttribute("data-bar-contexts")!.split(" ");
const field = (h: H, id: string) =>
  bar(h).querySelector<HTMLElement>(`[data-control-field="${id}"]`);

async function press(h: H, el: Element | null) {
  expect(el).not.toBeNull();
  await h.click(el!);
}

async function setMode(h: H, mode: string) {
  await h.act(() => seen.setMode(mode));
  await h.settle();
}

const undoLen = async (h: H) => (await h.client.undoLog(0)).undoLen;

/** A frame holding a 40 × 20 px picture, placed. */
async function pictureFrame(h: H): Promise<ElementId> {
  const placed = await h.mutate({
    op: "insertFrame",
    args: { pageId: h.handle!.pageIds[0], bounds: [300, 300, 400, 400] },
  } as never);
  const frame = (placed as { payload: { createdId: ElementId } }).payload
    .createdId;
  await h.mutate({
    op: "placeImage",
    args: { elementId: String(frame.id), uri: "file:///fold-detail.png" },
  } as never);
  await h.mutate({
    op: "replaceImageBytes",
    args: { elementId: String(frame.id), bytes: Array.from(greyPng(40, 20)) },
  } as never);
  return frame;
}

/** A type setting the bar offers: a field over a character or paragraph
 *  path, or one of the text bar's groups. */
const typeSettings = (h: H) => [
  ...bar(h).querySelectorAll(
    '[data-property^="character"], [data-property^="paragraph"]',
  ),
  ...entries(h).filter((id) =>
    /paragraphStyle|characterStyle|\.font$|sizeLeading|alignment/.test(id),
  ),
];

describe("DL-09.58 — Content without a caret: story choice and style management come first", () => {
  test("Switch to Content with a picture selected: Choose story opens the story list, and no type setting can reach the picture or an unrelated story", async () => {
    covers("panel:paged.stories");
    const h = await mount();
    h.registerPanel({
      id: "paged.stories",
      title: "Stories",
      component: () => null,
    } as never);
    const picture = await pictureFrame(h);
    await h.select([picture]);
    await setMode(h, "content");
    expect(contexts(h)).toContain(modeContext("content"));
    expect(contexts(h)).toContain("paged.layout.picture");
    expect(contexts(h)).not.toContain("paged.layout.text");
    // The Content bar: story choice and style management come first,
    // ahead of the picture's groups; the arrows and Focus after them.
    const ids = entries(h);
    const content = [
      "paged.layout.content.choose",
      "paged.layout.content.browse",
      "paged.layout.content.find",
      "paged.layout.content.manage",
    ];
    expect(ids.slice(0, 4)).toEqual(content);
    expect(ids).toContain("paged.layout.picture");
    expect(ids.indexOf("paged.layout.picture")).toBeGreaterThan(3);
    const more = bar(h).querySelector("[data-bar-more]");
    if (more) {
      await press(h, more);
      const offered = [
        ...bar(h).querySelectorAll("[data-more-popover] [data-more-entry]"),
      ].map((e) => e.getAttribute("data-more-entry"));
      for (const id of [
        "paged.layout.content.navigation",
        "paged.layout.content.view",
      ])
        expect([...ids, ...offered]).toContain(id);
      await press(h, more);
    } else {
      expect(ids).toContain("paged.layout.content.navigation");
      expect(ids).toContain("paged.layout.content.view");
    }
    expect(field(h, "content-story-count")!.textContent).toMatch(
      /^\d+ stor(y|ies)$/,
    );
    // No type setting is offered: nothing here can write into the
    // picture or into a story the user did not choose.
    expect(typeSettings(h)).toEqual([]);

    const mark = h.mark();
    const steps = await undoLen(h);
    await press(h, field(h, "content-choose-story"));
    expect(h.dock().active).toBe("paged.stories");
    // Choosing writes nothing and keeps the picture selected.
    expect(h.mutations(mark)).toEqual([]);
    expect(await undoLen(h)).toBe(steps);
    expect(seen.selection.map((id) => String(id.id))).toEqual([
      String(picture.id),
    ]);
    expect(seen.content).toBeNull();

    // One text frame selected: the bar names its story and edits that
    // one, the type fields then scoped to it.
    await h.select([h.scene.textFrame]);
    const edit = field(h, "content-edit-story")!;
    expect(edit.textContent).toBe("Edit Hello world Second…");
    await press(h, edit);
    expect(seen.content).toMatchObject({
      storyId: h.scene.storyId,
      start: 0,
      end: 0,
    });
    expect(contexts(h)[0]).toBe("paged.layout.text");
    expect(h.mutations(mark)).toEqual([]);
  });
});

describe("DL-09.59 — Content with a range: the Direct Layout text bar as it is, plus the story's fit", () => {
  test("Switch from Design to Content with the headline highlighted: the words, the local leading, the style and the active end stay identical", async () => {
    const h = await mount();
    // Room for both: what a narrow bar gives way is the allocator's.
    await h.act(() => width.set(2400));
    // A face to compose with: the fit is the composition's.
    await withInter(h);
    const frame = h.scene.textFrame as unknown as { kind: string; id: unknown };
    await h.mutate({
      op: "set",
      args: {
        address: `${frame.kind}:${frame.id}`,
        path: "itemName",
        value: { type: "text", value: "Headline" },
      },
    } as never);
    // The whole story in Inter, the "Heading" style, a local 106 pt
    // leading: written over the story's own characters.
    const stories = (await h.client.collection("stories")) as Array<{
      selfId: string;
      characterCount: number;
    }>;
    const chars = stories.find(
      (s) => s.selfId === h.scene.storyId,
    )!.characterCount;
    const whole = `storyRange:${h.scene.storyId}@0..${chars}`;
    await h.mutate({
      op: "set",
      args: {
        address: whole,
        path: "characterFontFamily",
        value: { type: "text", value: "Inter" },
      },
    } as never);
    await h.mutate({
      op: "applyStyle",
      args: {
        storyId: h.scene.storyId,
        start: 0,
        end: chars,
        style: h.scene.paragraphStyle,
        scope: "paragraph",
      },
    } as never);
    await h.mutate({
      op: "set",
      args: {
        address: whole,
        path: "characterLeading",
        value: { type: "length", value: 106 },
      },
    } as never);
    const end = h.scene.text.length;
    // The headline highlighted, its active end where the range ends.
    await h.selectText(h.scene.storyId, 0, end);
    await h.settle();

    const read = () => {
      const leading = bar(h).querySelector<HTMLElement>(
        '[data-property="characterLeading"]',
      );
      const style = bar(h).querySelector<HTMLElement>(
        '[data-bar-entry*="paragraphStyle"]',
      );
      return {
        target: bar(h).querySelector("[data-bar-target-name]")!.textContent,
        leading: leading?.querySelector("input")?.value ?? null,
        standing: leading?.getAttribute("data-field-standing") ?? null,
        style:
          style?.querySelector("select")?.selectedOptions[0]?.textContent ??
          style?.textContent ??
          null,
        selection: { ...seen.content },
        text: entries(h).filter((id) => !id.includes(".content.")),
      };
    };
    const design = read();
    expect(design.target).toBe("Headline · 4 words");
    expect(design.selection).toMatchObject({ start: 0, end });
    expect(design.standing).toBe("local");
    expect(design.leading).toContain("106");
    expect(design.style).toContain("Heading");
    expect(entries(h).some((id) => id.includes(".content."))).toBe(false);

    const mark = h.mark();
    await setMode(h, "content");
    const content = read();
    // Same target, same fields in the same order, the same local leading
    // and style, the same range with its active end.
    expect(content).toEqual(design);
    expect(contexts(h)[0]).toBe("paged.layout.text");
    expect(contexts(h).at(-1)).toBe(modeContext("content"));
    // Plus the story's fit, after the text bar's groups.
    const story = entries(h).indexOf("paged.layout.content.story");
    expect(story).toBeGreaterThan(entries(h).indexOf(design.text.at(-1)!));
    expect(
      field(h, "content-story-fit")!
        .querySelector("[data-story-fit]")!
        .getAttribute("data-story-fit"),
    ).toBe("fits");
    expect(field(h, "content-story-fit")!.textContent).toBe("Fits");
    // Switching wrote nothing.
    expect(h.mutations(mark)).toEqual([]);

    // A story that runs over says where, once composed.
    await h.mutate({
      op: "insertText",
      args: {
        storyId: h.scene.storyId,
        offset: chars,
        text: " overflow".repeat(400),
      },
    } as never);
    await h.settle();
    expect(
      field(h, "content-story-fit")!
        .querySelector("[data-story-fit]")!
        .getAttribute("data-story-fit"),
    ).toBe("overset");
    expect(field(h, "content-story-fit")!.textContent).toMatch(
      /^Overset · page /,
    );
  });
});

describe("DL-09.62 — Comments on a page: a focused review task inside the layout", () => {
  test("Show the second open pin and resolve it: the next open thread takes the focus, and undo restores the thread and its history", async () => {
    covers("panel:paged.comments");
    const h = await mount();
    const page = h.handle!.pageIds[0]!;
    const reviewer = { name: "Mina Cole" };
    const now = () => "2026-12-18T10:00:00Z";
    for (const text of ["Fold the corner", "Crease here", "Trim", "Bleed"])
      await h.mutate(pageCommentMutation(page, text, reviewer, now) as never);
    // A thread on another spread, outside "This spread".
    await h.mutate(
      pageCommentMutation(
        h.scene.page2Id,
        "Next spread",
        reviewer,
        now,
      ) as never,
    );
    const rows = async () =>
      (await h.client.collection("comments")) as CommentSummary[];
    const second = (await rows()).find((c) => c.text === "Crease here")!;
    await h.mutate({
      op: "replyComment",
      args: {
        parentId: second.id,
        comment: {
          author: "Ola Berg",
          initials: "OB",
          date: now(),
          text: "Agreed",
        },
      },
    } as never);
    await h.select([h.scene.rect]);
    const navigated: number[][] = [];
    setCockpitPageNavigator(h.scope, (pages) => navigated.push(pages));

    await setMode(h, "review");
    expect(contexts(h).at(-1)).toBe(modeContext("review"));
    // No approval: the editor cannot store a decision.
    expect(bar(h).textContent).not.toMatch(/Approve|Request changes/);
    expect(field(h, "review-thread")!.textContent).toBe("4 threads");

    await press(h, field(h, "review-next"));
    await press(h, field(h, "review-next"));
    expect(field(h, "review-thread")!.textContent).toBe("2 of 4");
    expect(getFocusedThread(h.scope)).toBe(second.id);

    // Show pin: its page, the selection kept.
    await press(h, field(h, "review-show-pin"));
    expect(navigated.at(-1)).toEqual([0]);
    expect(seen.selection.map((id) => String(id.id))).toEqual([
      String(h.scene.rect.id),
    ]);

    const before = await rows();
    const steps = await undoLen(h);
    const resolve = field(h, "review-resolve")!;
    await press(h, resolve);
    await h.settle();
    const after = await rows();
    // The thread, its reply with it, is resolved; no other thread moves.
    const of = (cs: CommentSummary[], inThread: boolean) =>
      cs
        .filter((c) => (c.threadId === second.threadId) === inThread)
        .map((c) => c.resolved);
    expect(of(after, true)).toEqual([true, true]);
    expect(of(after, false)).toEqual(of(before, false));
    expect(await undoLen(h)).toBe(steps + 1);
    // The next open thread takes the focus, where the resolved one was.
    const third = before.find((c) => c.text === "Trim")!;
    expect(getFocusedThread(h.scope)).toBe(third.id);
    expect(field(h, "review-thread")!.textContent).toBe("2 of 3");

    // Undo: the thread is open again, with its reply, as it was.
    await h.act(() => h.client.undo());
    await h.settle();
    expect(await rows()).toEqual(before);
    expect(field(h, "review-thread")!.textContent).toBe("3 of 4");

    // Return: back to the Design workspace's bar.
    await press(h, field(h, "review-return"));
    expect(seen.mode).toBe("design");
    expect(contexts(h)).not.toContain(modeContext("review"));
  });
});
