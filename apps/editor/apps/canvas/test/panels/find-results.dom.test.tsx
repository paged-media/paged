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

// Find → Results over the real engine (the brief's 17.06): one story
// threaded through a frame on each of three pages, with five matches laid
// out and one overset; a locked frame and a hidden frame with a match each.
// The results list them by page with the reason a change passes three by;
// Review all states the exact count; Replace changes the five eligible
// matches in one batch; one Undo returns every match and the current match
// is the first one again.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "bun:test";
import { fireEvent } from "@testing-library/react";
import { covers } from "@paged-media/test-kit";
import type { CanvasClient, Mutation } from "@paged-media/client";

import { FindReplaceDialog, FIND_RESULTS_PANEL } from "../../src/find/find-ui";
import { FindResultsPanel } from "../../src/find/find-results";
import { apply, type SceneBuilder } from "./fixtures";
import { mountPanel, unmountAll, type PanelHarness } from "./harness";

afterEach(unmountAll);

/** Two paragraphs fit each frame: five matches are laid out, the sixth
 *  paragraph has none and the seventh's is overset. */
const THREAD = [
  "Press the fold flat",
  "Along the fold line",
  "Score the fold",
  "Reverse the fold",
  "Press the fold",
  "Trim the edge",
  "Last fold here",
];

interface FoldScene {
  pageIds: string[];
  thread: string;
  locked: string;
  hidden: string;
}

async function storyOf(client: CanvasClient, frame: string): Promise<string> {
  const stories = (await client.collection("stories")) as Array<{
    selfId: string;
    frames: string[];
  }>;
  return stories.find((s) => s.frames.includes(frame))!.selfId;
}

const inter = new Uint8Array(
  readFileSync(join(import.meta.dir, "../../public/fonts/Inter.ttf")),
);

const foldScene: SceneBuilder<FoldScene> = async ({ client, handle }) => {
  // A face, so the text lays out and each match has its page.
  await client.registerFont("Inter", inter);
  let pageIds = handle.pageIds.map(String);
  for (let i = 0; i < 2; i++) {
    const added = await apply(client, {
      op: "insertPage",
      args: { afterPageId: pageIds[pageIds.length - 1]!, masterId: null },
    } as Mutation);
    pageIds = [...pageIds, ...(added.createdPages ?? []).map(String)];
  }
  const frames: string[] = [];
  for (const pageId of pageIds) {
    const made = await apply(client, {
      op: "insertTextFrame",
      args: { pageId, bounds: [72, 72, 110, 300] },
    } as Mutation);
    frames.push((made.createdId as { id: string }).id);
  }
  const thread = await storyOf(client, frames[0]!);
  const set = async (storyId: string, text: string) => {
    await apply(client, {
      op: "insertText",
      args: { storyId, offset: 0, text },
    } as Mutation);
    await apply(client, {
      op: "set",
      args: {
        address: `storyRange:${storyId}@0..${text.length}`,
        path: "characterFontFamily",
        value: { type: "text", value: "Inter" },
      },
    } as Mutation);
  };
  await set(thread, THREAD.join("\n"));
  for (let i = 1; i < frames.length; i++)
    await apply(client, {
      op: "linkFrames",
      args: { from: frames[i - 1]!, to: frames[i]! },
    } as Mutation);
  // A locked frame on page 2 and a hidden one on page 3, a match each.
  const lockedOrHidden = async (
    pageId: string,
    path: "elementLocked" | "elementVisible",
    value: boolean,
    text: string,
  ) => {
    const made = await apply(client, {
      op: "insertTextFrame",
      args: { pageId, bounds: [300, 72, 340, 300] },
    } as Mutation);
    const storyId = await storyOf(
      client,
      (made.createdId as { id: string }).id,
    );
    await set(storyId, text);
    await apply(client, {
      op: "setElementProperty",
      args: {
        elementId: made.createdId,
        path,
        value: { type: "bool", value },
      },
    } as Mutation);
    return storyId;
  };
  const locked = await lockedOrHidden(
    pageIds[1]!,
    "elementLocked",
    true,
    "A locked fold",
  );
  const hidden = await lockedOrHidden(
    pageIds[2]!,
    "elementVisible",
    false,
    "A hidden fold",
  );
  return { pageIds, thread, locked, hidden };
};

type H = PanelHarness<FoldScene>;

function ResultsAndDialog() {
  return (
    <>
      <FindResultsPanel />
      <FindReplaceDialog />
    </>
  );
}

const q = (selector: string) => document.querySelector<HTMLElement>(selector);
const all = (selector: string) => [
  ...document.querySelectorAll<HTMLElement>(selector),
];

async function storyText(h: H, storyId: string): Promise<string> {
  const r = (await h.client.send({
    kind: "requestStoryContent",
    payload: { storyId },
  } as never)) as {
    payload: {
      content: { paragraphs: Array<{ runs: Array<{ text: string }> }> };
    };
  };
  return r.payload.content.paragraphs
    .map((p) => p.runs.map((x) => x.text).join(""))
    .join("\n");
}

async function until(h: H, ok: () => boolean, what: string): Promise<void> {
  for (let i = 0; i < 60; i++) {
    if (ok()) return;
    await h.settle();
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error(`waited for ${what}`);
}

describe("Find → Results: scope and eligibility", () => {
  test("DL-17.06 — five eligible matches across three linked frames are replaced in one batch; the locked, hidden and overset matches are passed by and named; one Undo returns them all and the first match is current again", async () => {
    covers("panel:paged.find-results");
    const h = await mountPanel(ResultsAndDialog, {
      id: FIND_RESULTS_PANEL,
      scene: foldScene,
    });
    const field = q("[data-find-search]")!;
    await h.act(() => {
      fireEvent.change(field, { target: { value: "fold" } });
    });
    await h.act(() => {
      fireEvent.change(q("[data-find-replace-with]")!, {
        target: { value: "crease" },
      });
    });
    // The whole publication.
    await h.act(() => {
      fireEvent.change(q("[data-find-scope]")!, {
        target: { value: "publication" },
      });
    });
    await h.act(() => {
      fireEvent.keyDown(field, { key: "Enter" });
    });
    await until(h, () => all("[data-find-hit]").length === 8, "eight hits");

    // By page, in page order: the thread's frame and the locked and hidden
    // frames on their pages; the overset match on no page.
    expect(all("[data-find-page-summary]").map((s) => s.textContent)).toEqual([
      "Page 1 · 2 matches",
      "Page 2 · 3 matches",
      "Page 3 · 2 matches",
      "Not on a page · 1 match",
    ]);
    expect(
      all("[data-find-hit-skip]").map((e) => [
        e.getAttribute("data-find-hit-skip"),
        e.querySelector("mark")!.parentElement!.textContent,
      ]),
    ).toEqual([
      ["locked", "A locked fold"],
      ["hidden", "A hidden fold"],
      ["overset", "Last fold here"],
    ]);
    expect(q("[data-find-eligibility]")!.textContent).toBe(
      "5 editable here. Review 1 locked, 1 hidden and 1 overset matches.",
    );

    // The first match is the current one, named with its place.
    await h.click(q('[data-find-hit="0"]')!);
    expect(q('[data-find-hit="0"]')!.getAttribute("aria-current")).toBe("true");
    expect(
      q('[data-find-hit="0"] [data-find-hit-meta]')!.textContent,
    ).toContain("Match 1 of 8");

    // Review all: the exact count, and what is passed by.
    const from = h.mark();
    await h.click(q("[data-find-review-all]")!);
    await until(
      h,
      () => q('[data-replace-review="ready"]') !== null,
      "the review",
    );
    expect(h.mutations(from)).toEqual([]);
    expect(q("[data-replace-review-summary]")!.textContent).toBe(
      "8 matches on 3 pages",
    );
    expect(q("[data-replace-review-skipped]")!.textContent).toBe(
      "Replace passes by 1 locked, 1 hidden and 1 overset matches.",
    );
    const replace = q('[data-replace-review-action="apply"]')!;
    expect(replace.textContent).toBe("Replace 5");
    await h.click(replace);
    await until(h, () => q("[data-replace-review]") === null, "the replace");

    // One operation, five replacements; the three passed by are as they were.
    const written = h.mutations(from);
    expect(written).toHaveLength(1);
    expect(written[0]!.args).toMatchObject({
      label: "Replace all",
      ops: [{ op: "findReplace" }],
    });
    expect(await storyText(h, h.scene.thread)).toBe(
      [
        "Press the crease flat",
        "Along the crease line",
        "Score the crease",
        "Reverse the crease",
        "Press the crease",
        "Trim the edge",
        "Last fold here",
      ].join("\n"),
    );
    expect(await storyText(h, h.scene.locked)).toBe("A locked fold");
    expect(await storyText(h, h.scene.hidden)).toBe("A hidden fold");

    // One Undo: every match is back, and the first is current again.
    await h.act(() => h.client.undo());
    expect(await storyText(h, h.scene.thread)).toBe(THREAD.join("\n"));
    await until(h, () => all("[data-find-hit]").length === 8, "eight again");
    await until(
      h,
      () => q('[data-find-hit="0"]')?.getAttribute("aria-current") === "true",
      "the first match current",
    );
    expect(
      q('[data-find-hit="0"]')!
        .closest("[data-find-page]")!
        .getAttribute("data-find-page"),
    ).toBe("1");
  });
});
