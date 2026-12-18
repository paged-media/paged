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

// Index (paged.index; the brief's 17.09): the index topics; Mark reference
// with a topic path (one field per level) over the selected phrase and its
// page; Generate index, which writes the index into a story (replacing its
// text) and, once one exists, updates that one instead of making another.

import { afterEach, describe, expect, test } from "bun:test";
import { covers } from "@paged-media/test-kit";

import { IndexPanel } from "../../src/panels/type/index-panel";
import { mountPanel, unmountAll, type PanelHarness } from "./harness";
import { withInter } from "./support/checks";
import { PAPER_INDEX, paperIndexDocument } from "./support/paper-index";
import { rows, structureIdml, STRUCTURE } from "./support/structure";

afterEach(unmountAll);

const mount = (document: "none" | "blank" | Uint8Array = structureIdml()) =>
  mountPanel(IndexPanel, { id: "paged.index", document });

const generate = (root: Element) =>
  root.querySelector<HTMLButtonElement>("[data-generate-index]")!;

const markButton = (root: Element) =>
  root.querySelector<HTMLButtonElement>(
    '[data-cockpit-action="index-mark-reference"]',
  )!;

const level = (root: Element, n: number) =>
  root.querySelector<HTMLInputElement>(`[data-index-level="${n}"]`)!;

type Paragraph = { paragraphStyle?: string; runs: Array<{ text: string }> };

async function paragraphs(
  h: PanelHarness<unknown>,
  storyId: string,
): Promise<Array<{ style?: string; text: string }>> {
  const reply = (await h.client.send({
    kind: "requestStoryContent",
    payload: { storyId },
  } as never)) as { payload: { content: { paragraphs: Paragraph[] } } };
  return reply.payload.content.paragraphs.map((p) => ({
    style: p.paragraphStyle,
    text: p.runs.map((r) => r.text).join(""),
  }));
}

/** Every Index Title paragraph in the document, by story. */
async function indexTitles(h: PanelHarness<unknown>): Promise<string[]> {
  const reply = (await h.client.send({
    kind: "requestFindText",
    payload: {
      spec: {
        find: ".+",
        mode: "regex",
        paragraphStyle: "ParagraphStyle/$ID/Index Title",
      },
    },
  } as never)) as { payload: { hits: Array<{ storyId: string }> } };
  return reply.payload.hits.map((hit) => hit.storyId);
}

describe("Index panel: states", () => {
  test("no document: the empty state, Generate disabled", async () => {
    covers("panel:paged.index");
    const h = await mount("none");
    expect(h.root.querySelector("[data-empty-index]")?.textContent).toBe(
      "No index topics in this document yet. Mark a reference to add one.",
    );
    expect(generate(h.root).disabled).toBe(true);
  });

  test("lists the topics with their sort order", async () => {
    covers("panel:paged.index");
    const h = await mount();
    expect(rows(h.root).map((r) => [r.key, r.primary, r.secondary])).toEqual([
      [STRUCTURE.topics[0], "Apples", "apples"],
      [STRUCTURE.topics[1], "Bananas", ""],
    ]);
  });

  test("a read that fails is no empty list: it says so, and Retry reads again", async () => {
    covers("panel:paged.index");
    const h = await mount();
    const client = h.client as unknown as {
      collection(name: string): Promise<unknown[]>;
    };
    const real = client.collection.bind(h.client);
    let failing = true;
    client.collection = (name: string) =>
      failing && name === "indexTopics"
        ? Promise.reject(new Error("the engine is not answering"))
        : real(name);
    await h.mutate({
      op: "insertText",
      args: { storyId: STRUCTURE.story, offset: 0, text: "x" },
    } as never);
    expect(
      h.root
        .querySelector("[data-index-panel]")
        ?.getAttribute("data-index-panel"),
    ).toBe("failed");
    expect(h.root.querySelector("[data-empty-index]")).toBeNull();
    expect(
      h.root.querySelector("[data-panel-load-failed]")?.textContent,
    ).toContain("The document's index topics could not be read.");
    failing = false;
    await h.click(h.root.querySelector("[data-panel-retry]")!);
    expect(rows(h.root).length).toBe(2);
  });

  test("Generate needs a caret: disabled with none, its title says where to click", async () => {
    covers("panel:paged.index");
    const h = await mount();
    expect(generate(h.root).disabled).toBe(true);
    expect(generate(h.root).title).toBe(
      "Place the text cursor in the story that will hold the index",
    );
    expect(h.root.querySelector("[data-index-none]")?.textContent).toBe(
      "No generated index yet. It goes into the story with the text cursor, replacing that story's text.",
    );
  });

  test("a caret in a story enables it; leaving the text disables it again", async () => {
    covers("panel:paged.index");
    const h = await mount();
    await h.caret(STRUCTURE.story, 3);
    expect(generate(h.root).disabled).toBe(false);
    await h.leaveText();
    expect(generate(h.root).disabled).toBe(true);
  });
});

describe("Index panel: controls", () => {
  test("Generate index writes the index into the caret's story, then offers to update it", async () => {
    covers("panel:paged.index");
    const h = await mount();
    await h.caret(STRUCTURE.story, 3);
    const from = h.mark();
    await h.click(generate(h.root));
    expect(h.mutations(from)).toEqual([
      { op: "generateIndex", args: { storyId: STRUCTURE.story } },
    ] as never);
    const first = (await paragraphs(h, STRUCTURE.story))[0]!;
    expect(first.style).toBe("ParagraphStyle/$ID/Index Title");
    expect(first.text).toBe("Index");
    expect(h.root.querySelector("[data-generate-index-error]")).toBeNull();
    // The story is a generated index now: Generate updates it.
    expect(
      h.root
        .querySelector("[data-index-existing]")
        ?.getAttribute("data-index-existing"),
    ).toBe(STRUCTURE.story);
    expect(generate(h.root).textContent).toBe("Update index");
    expect(generate(h.root).getAttribute("data-generate-index")).toBe("update");
  });

  test("disabled, it sends nothing", async () => {
    covers("panel:paged.index");
    const h = await mount();
    const from = h.mark();
    await h.click(generate(h.root));
    expect(h.mutations(from)).toEqual([]);
  });

  test("Mark reference needs text and a topic; Add another level stops at four", async () => {
    covers("panel:paged.index");
    const h = await mount();
    expect(markButton(h.root).disabled).toBe(true);
    expect(h.root.querySelector("[data-index-no-caret]")).not.toBeNull();
    await h.caret(STRUCTURE.story, 3);
    expect(markButton(h.root).disabled).toBe(true);
    await h.user.type(level(h.root, 1), "Apples");
    expect(markButton(h.root).disabled).toBe(false);
    const add = () =>
      h.root.querySelector<HTMLButtonElement>(
        '[data-cockpit-action="index-add-level"]',
      );
    await h.click(add()!);
    await h.click(add()!);
    expect(level(h.root, 4)).not.toBeNull();
    expect(add()).toBeNull();
  });
});

describe("Index panel: the brief's acceptance", () => {
  test("DL-17.09 — Accordion fold marked as a subtopic on page 7; after a page is inserted before it, the regenerated index lists page 8 once under Paper techniques, in the one generated index", async () => {
    covers("panel:paged.index");
    const h = await mount(paperIndexDocument());
    await withInter(h);
    const s = PAPER_INDEX;

    // The phrase and its page.
    await h.selectText(s.techniques, s.phrase[0], s.phrase[1]);
    expect(h.root.querySelector("[data-index-phrase]")?.textContent).toBe(
      "“accordion fold”",
    );
    expect(h.root.querySelector("[data-index-folio]")?.textContent).toBe(
      "p. 7",
    );
    // The topic path, the existing topic suggested.
    expect(
      [...h.root.querySelectorAll("datalist option")].map((o) =>
        o.getAttribute("value"),
      ),
    ).toContain("Paper techniques");
    await h.user.type(level(h.root, 1), "Paper techniques");
    await h.user.type(level(h.root, 2), "Accordion fold");
    expect(
      h.root.querySelector("[data-index-entry-preview]")?.textContent,
    ).toBe("Paper techniques › Accordion fold · 7");
    const from = h.mark();
    await h.click(markButton(h.root));
    expect(h.mutations(from)).toEqual([
      {
        op: "insertIndexMarker",
        args: {
          storyId: s.techniques,
          offset: 0,
          contentOffset: s.phrase[0],
          topic: ["Paper techniques", "Accordion fold"],
        },
      },
    ] as never);

    // The first index, into the story on page 8.
    await h.caret(s.index, 0);
    await h.click(generate(h.root));
    const entries = async () =>
      (await paragraphs(h, s.index)).map((p) => p.text);
    expect(
      (await entries()).filter((t) => /^Accordion fold\s+7$/.test(t)),
    ).toHaveLength(1);

    // A page before page 7: the reference moves to page 8.
    await h.mutate({
      op: "insertPage",
      args: { afterPageId: s.pages[5], masterId: null },
    } as never);
    await h.leaveText();
    expect(
      h.root
        .querySelector("[data-index-existing]")
        ?.getAttribute("data-index-existing"),
    ).toBe(s.index);
    expect(
      h.root.querySelector("[data-index-existing]")?.textContent,
    ).toContain("Generated index");
    // Regenerate: the existing index is updated, wherever the cursor is.
    expect(generate(h.root).disabled).toBe(false);
    const again = h.mark();
    await h.click(generate(h.root));
    expect(h.mutations(again)).toEqual([
      { op: "generateIndex", args: { storyId: s.index } },
    ] as never);

    const after = await paragraphs(h, s.index);
    const paper = after.findIndex((p) => p.text === "Paper techniques");
    const fold = after.findIndex((p) => /^Accordion fold\s+8$/.test(p.text));
    expect(paper).toBeGreaterThan(-1);
    expect(fold).toBeGreaterThan(paper);
    expect(after.filter((p) => /^Accordion fold/.test(p.text))).toHaveLength(1);
    expect(after.some((p) => /\b7$/.test(p.text))).toBe(false);
    // One generated index in the document.
    expect(await indexTitles(h)).toEqual([s.index]);
  });
});
