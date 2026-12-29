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

// Type → Lists over the real engine (the brief's 17.01 and 17.10): an
// imported document with the named list "Workshop steps" over two stories,
// Prepare (three items) and Fold (six items, continued from a frame on the
// first page into the linked frame on the second). The current list is the
// engine's numbering; a draft's numbers are previewed from a copy of the
// document in a second engine, and only Apply list or Save list writes.
// With the list continuing across stories, Fold counts on from Prepare: the
// `numbering` lookup reads the labels the page prints (engine ADR 1394).

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { useState } from "react";
import { afterEach, describe, expect, test } from "bun:test";
import { buildFixtureIdml, covers, textFrame } from "@paged-media/test-kit";
import { CanvasClient, type ParagraphNumbering } from "@paged-media/client";
import { createEditorScope, type EditorScope } from "@paged-media/shell";

import { setSideEngineFactory } from "../../src/compare/side-engine";
import { BulletsPanel } from "../../src/panels/type/bullets-panel";
import { EngineWorker, headlessEngine } from "./engine-worker";
import type { SceneBuilder } from "./fixtures";
import { mountPanel, unmountAll, type PanelHarness } from "./harness";

afterEach(unmountAll);

const LIST = "NumberingList/uWorkshop";

const item = (text: string) => ({
  text,
  paragraphAttrs: `BulletsAndNumberingListType="NumberedList" AppliedNumberingList="${LIST}" NumberingContinue="true"`,
  characterAttrs: `AppliedFont="Inter" FontStyle="Regular" PointSize="12"`,
});

const PREPARE = ["Gather the paper", "Square the corners", "Clear the bench"];
/** Three items fit the first frame; the fourth opens the linked frame. */
const FOLD = [
  "Score the sheet",
  "Reverse the crease",
  "Press the fold",
  "Trim the edge",
  "Check the fold",
  "Stack the sheets",
];

/** The workshop document; `across`: its list continues across stories. */
const workshopIdml = (across: boolean) =>
  buildFixtureIdml({
    name: "Workshop",
    documentItems: [
      `<NumberingList Self="${LIST}" Name="Workshop steps" ContinueNumbersAcrossStories="${across}" ContinueNumbersAcrossDocuments="false"/>`,
    ],
    pages: [
      {
        id: "p1",
        items: [
          textFrame("tfPrepare", [72, 72, 140, 300], "uPrepare"),
          textFrame("tfFold1", [400, 72, 450, 300], "uFold", {
            next: "tfFold2",
          }),
        ],
      },
      {
        id: "p2",
        items: [
          textFrame("tfFold2", [72, 72, 300, 300], "uFold", {
            previous: "tfFold1",
          }),
        ],
      },
    ],
    stories: [
      { id: "uPrepare", paragraphs: PREPARE.map(item) },
      { id: "uFold", paragraphs: FOLD.map(item) },
    ],
  });

const inter = new Uint8Array(
  readFileSync(join(import.meta.dir, "../../public/fonts/Inter.ttf")),
);

interface Workshop {
  prepare: string;
  fold: string;
  /** Fold's frames, in thread order. */
  foldFrames: string[];
}

const workshop: SceneBuilder<Workshop> = async ({ client }) => {
  // The face the stories are set in, so the text lays out.
  await client.registerFont("Inter", inter);
  const stories = (await client.collection("stories")) as Array<{
    selfId: string;
    excerpt?: string;
    frames?: string[];
  }>;
  const by = (start: string) =>
    stories.find((s) => (s.excerpt ?? "").startsWith(start))!;
  return {
    prepare: by("Gather").selfId,
    fold: by("Score").selfId,
    foldFrames: by("Score").frames ?? [],
  };
};

type H = PanelHarness<Workshop>;

/** A scope whose second engines (the previews') come from a pool made
 *  up front. */
async function previewScope(engines: number): Promise<EditorScope> {
  const scope = createEditorScope();
  const pool: EngineWorker[] = [];
  for (let i = 0; i < engines; i++)
    pool.push(new EngineWorker((await headlessEngine()).worker));
  setSideEngineFactory(scope, () => {
    const engine = pool.shift();
    if (!engine) throw new Error("no second engine left");
    return new CanvasClient({
      workerFactory: () => engine as unknown as Worker,
    });
  });
  return scope;
}

/** Bullets and numbering, opened and dismissed the way a dock tab is. */
function ListsTab() {
  const [open, setOpen] = useState(true);
  return (
    <>
      <button type="button" data-lists-tab="" onClick={() => setOpen(!open)}>
        Lists
      </button>
      {open ? <BulletsPanel /> : null}
    </>
  );
}

const q = (h: H, selector: string) =>
  h.root.querySelector<HTMLElement>(selector);
const all = (h: H, selector: string) => [
  ...h.root.querySelectorAll<HTMLElement>(selector),
];

async function until(h: H, ok: () => boolean, what: string): Promise<void> {
  for (let i = 0; i < 100; i++) {
    if (ok()) return;
    await h.settle();
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error(`waited for ${what}`);
}

async function numbering(h: H, storyId: string): Promise<string[]> {
  const reply = await h.client.lookup({ kind: "numbering", storyId });
  return (reply.answer as ParagraphNumbering[]).map((n) =>
    (n.label ?? "").trim(),
  );
}

/** Each paragraph's list assignment as stored: its list type, named list
 *  and whether it continues or restarts (read on its first character). */
async function assignments(
  h: H,
  storyId: string,
  paragraphs: readonly string[],
): Promise<unknown[]> {
  const out: unknown[] = [];
  let at = 0;
  for (const text of paragraphs) {
    const address = `storyRange:${storyId}@${at}..${at + 1}`;
    out.push(
      await Promise.all(
        [
          "paragraphListType",
          "paragraphAppliedNumberingList",
          "paragraphNumberingContinue",
          "paragraphNumberingStartAt",
        ].map((path) => h.get(address, path)),
      ),
    );
    at += [...text].length;
  }
  return out;
}

describe("Type → Lists: Bullets and numbering", () => {
  test("DL-17.01 — an imported continued list: opening and dismissing writes nothing; three items restarted at 7 read 7, 8, 9 and the next item, in the linked frame, reads 10", async () => {
    covers("panel:paged.bullets-numbering");
    const scope = await previewScope(3);
    const h = await mountPanel(ListsTab, {
      id: "paged.bullets-numbering",
      document: workshopIdml(false),
      scene: workshop,
      scope,
    });
    const { fold, foldFrames } = h.scene;
    // Fold's list continues from its first frame into the linked one.
    expect(await numbering(h, fold)).toEqual([
      "1.",
      "2.",
      "3.",
      "4.",
      "5.",
      "6.",
    ]);

    // Open with a caret in Fold's second item: the current list is read.
    await h.caret(fold, FOLD[0]!.length + 1 + 2);
    await until(
      h,
      () => q(h, '[data-current-list="read"]') !== null,
      "the current list",
    );
    const current = q(h, "[data-current-list]")!;
    expect(current.getAttribute("data-current-kind")).toBe("numbers");
    expect(current.getAttribute("data-current-named-list")).toBe(LIST);
    expect(current.textContent).toContain("Workshop steps");
    expect(current.textContent).toContain("2.");
    // Dismiss the panel: nothing was written.
    await h.click(q(h, "[data-lists-tab]")!);
    expect(q(h, "[data-bullets-panel]")).toBeNull();
    expect(h.mutations()).toEqual([]);

    // Reopen over the three items in Fold's first frame.
    await h.click(q(h, "[data-lists-tab]")!);
    const end = FOLD.slice(0, 3).join("\n").length;
    await h.selectText(fold, 0, end);
    await until(
      h,
      () => q(h, '[data-current-list="read"]') !== null,
      "the current list again",
    );
    expect(q(h, "[data-current-list]")!.textContent).toContain("1.–3.");
    await h.choose(
      q(h, '[data-bullets-field="numbering-mode"]') as HTMLSelectElement,
      "restart",
    );
    await h.typeInto(q(h, '[data-num-input="numbering-start-at"]')!, "7");
    // The draft's numbers, from the second engine; nothing written yet.
    await until(
      h,
      () =>
        q(h, '[data-bullets-preview="draft"]') !== null &&
        q(h, "[data-bullets-next]")?.getAttribute("data-bullets-next") ===
          "10.",
      "the draft's numbers",
    );
    expect(
      all(h, "[data-bullets-preview-label]").map((c) => c.textContent),
    ).toEqual(["7.", "8.", "9."]);
    expect(q(h, "[data-bullets-next]")!.textContent).toBe("Next item · 10.");
    expect(h.mutations()).toEqual([]);

    // Apply list: one batch — the first item restarts at 7, the other two
    // continue.
    await h.click(q(h, '[data-cockpit-action="bullets-apply"]')!);
    const a = FOLD[0]!.length;
    const b = a + FOLD[1]!.length + FOLD[2]!.length;
    expect(h.mutations()).toEqual([
      {
        op: "batch",
        args: {
          label: "Apply list",
          ops: [
            {
              op: "restartNumbering",
              args: { storyId: fold, start: 0, end: 0, startAt: 7 },
            },
            {
              op: "restartNumbering",
              args: {
                storyId: fold,
                start: a,
                end: b,
                continueNumbering: true,
              },
            },
          ],
        },
      },
    ] as never);
    expect(await numbering(h, fold)).toEqual([
      "7.",
      "8.",
      "9.",
      "10.",
      "11.",
      "12.",
    ]);
    // The item numbered 10 is the first in the linked frame.
    const found = (await h.client.send({
      kind: "requestFindText",
      payload: {
        spec: {
          find: FOLD[3]!,
          storyId: fold,
          mode: "literal",
          matchCase: true,
          wholeWord: false,
        },
      },
    } as never)) as { payload: { hits: Array<{ frameId?: string | null }> } };
    expect(found.payload.hits[0]!.frameId).toBe(foldFrames[1]!);
    // One Undo: Fold counts from 1 again.
    await h.act(() => h.client.undo());
    expect((await numbering(h, fold))[0]).toBe("1.");
  });
});

describe("Type → Lists: Named lists", () => {
  test("DL-17.10 — With three items in Prepare, turn Across stories off and on: Fold previews 1, then 4; Cancel changes no paragraph assignment or numbering setting", async () => {
    covers("panel:paged.bullets-numbering");
    const scope = await previewScope(2);
    const h = await mountPanel(BulletsPanel, {
      id: "paged.bullets-numbering",
      document: workshopIdml(true),
      scene: workshop,
      scope,
    });
    const { prepare, fold } = h.scene;
    // The list continues across stories: Fold prints 4 to 9.
    expect(await numbering(h, prepare)).toEqual(["1.", "2.", "3."]);
    expect(await numbering(h, fold)).toEqual([
      "4.",
      "5.",
      "6.",
      "7.",
      "8.",
      "9.",
    ]);
    const before = {
      prepare: await numbering(h, prepare),
      fold: await numbering(h, fold),
      lists: await h.client.collection("numberingLists"),
      assigned: [
        await assignments(h, prepare, PREPARE),
        await assignments(h, fold, FOLD),
      ],
    };
    const row = q(h, `[data-list-def="${LIST}"]`)!;
    await h.click(row.querySelector("[data-list-def-options]")!);
    await until(
      h,
      () => q(h, '[data-named-list-story-break="read"]') !== null,
      "the story break",
    );
    expect(q(h, "[data-named-list-used-by]")!.textContent).toBe("2 stories");
    const cell = (story: string, which: "first" | "last") =>
      q(
        h,
        `[data-named-list-story="${story}"] [data-story-${which}]`,
      )!.getAttribute(`data-story-${which}`);
    expect([cell(prepare, "first"), cell(prepare, "last")]).toEqual(["1", "3"]);
    expect([cell(fold, "first"), cell(fold, "last")]).toEqual(["4", "9"]);
    expect(
      q(h, "[data-named-list-pages]")!.getAttribute("data-named-list-pages"),
    ).toBe("p1–p2");

    // Across stories off: Fold restarts at 1 in the preview.
    const from = h.mark();
    await h.click(q(h, "[data-named-list-across-stories]")!);
    await until(
      h,
      () => q(h, '[data-named-list-story-break="draft"]') !== null,
      "the draft's story break",
    );
    expect([cell(prepare, "first"), cell(prepare, "last")]).toEqual(["1", "3"]);
    expect([cell(fold, "first"), cell(fold, "last")]).toEqual(["1", "6"]);
    // On again: the draft is the list as it is, and Fold reads 4.
    await h.click(q(h, "[data-named-list-across-stories]")!);
    await until(
      h,
      () => q(h, '[data-named-list-story-break="read"]') !== null,
      "the story break again",
    );
    expect([cell(fold, "first"), cell(fold, "last")]).toEqual(["4", "9"]);
    expect(h.mutations(from)).toEqual([]);

    // Cancel: nothing written, no paragraph and no list setting changed.
    await h.click(q(h, '[data-cockpit-action="named-list-cancel"]')!);
    expect(h.mutations(from)).toEqual([]);
    expect(await numbering(h, prepare)).toEqual(before.prepare);
    expect(await numbering(h, fold)).toEqual(before.fold);
    expect(await h.client.collection("numberingLists")).toEqual(before.lists);
    // Every paragraph keeps its style and its list assignment.
    expect([
      await assignments(h, prepare, PREPARE),
      await assignments(h, fold, FOLD),
    ]).toEqual(before.assigned);
    expect(before.assigned[0]![0]).toEqual([
      { type: "text", value: "NumberedList" },
      { type: "text", value: LIST },
      expect.anything(),
      expect.anything(),
    ]);
  });
});
