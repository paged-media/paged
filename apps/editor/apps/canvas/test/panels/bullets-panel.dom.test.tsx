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

// Bullets and numbering (paged.bullets-numbering): the current list of
// the paragraphs at the caret (read back where the engine answers, and
// Unknown where it does not), the proposed assignment (a draft, applied
// as one batch), the marker's own fields (one write each) and the named
// lists with their staged continuity editor. Each control: the exact
// message sent, the model reading it back, the panel showing it.

import { afterEach, describe, expect, test } from "bun:test";
import { covers } from "@paged-media/test-kit";

import { BulletsPanel } from "../../src/panels/type/bullets-panel";
import { mountPanel, unmountAll, type PanelHarness } from "./harness";
import { listScene, type ListScene } from "./support/options";

afterEach(unmountAll);

type H = PanelHarness<ListScene>;

const CARET = 2;

const mount = () =>
  mountPanel(BulletsPanel, {
    id: "paged.bullets-numbering",
    scene: listScene,
  });

async function editing(): Promise<H> {
  const h = await mount();
  await h.caret(h.scene.storyId, CARET);
  // The paragraph's list, as the engine numbers it, seeds the draft.
  await until(h, () => q(h, '[data-current-list="read"]') !== null);
  return h;
}

const range = (h: H) => `storyRange:${h.scene.storyId}@${CARET}..${CARET}`;
// A caret's object-model address names its paragraph, the first
// (extensions ADR 1115).
const set = (h: H, path: string, value: unknown) => ({
  op: "set",
  args: { address: `${range(h)}#0`, path, value },
});
// The caret's story range names its paragraph (the first).
const setElement = (h: H, path: string, value: unknown) => ({
  op: "setElementProperty",
  args: {
    elementId: {
      kind: "storyRange",
      id: {
        story_id: h.scene.storyId,
        start: CARET,
        end: CARET,
        paragraph: 0,
      },
    },
    path,
    value,
  },
});

const q = <E extends Element = HTMLElement>(h: H, selector: string) =>
  h.root.querySelector<E>(selector);
const field = (h: H, id: string) =>
  q<HTMLInputElement & HTMLSelectElement>(h, `[data-bullets-field="${id}"]`);
const kind = (h: H, id: string) =>
  q<HTMLButtonElement>(h, `[data-bullets-kind="${id}"]`)!;
const btn = (h: H, id: string) =>
  q<HTMLButtonElement>(h, `[data-cockpit-action="${id}"]`)!;
const num = (h: H, id: string) =>
  q<HTMLInputElement>(h, `[data-num-input="${id}"]`)!;

async function until(h: H, ok: () => boolean): Promise<void> {
  for (let i = 0; i < 60; i++) {
    if (ok()) return;
    await h.settle();
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error("waited too long");
}

/** The labels the engine numbers the story's paragraphs with. */
async function labels(h: H): Promise<string[]> {
  const reply = await h.client.lookup({
    kind: "numbering",
    storyId: h.scene.storyId,
  });
  return (reply.answer as Array<{ label: string | null }>).map((n) =>
    (n.label ?? "").trim(),
  );
}

/** Type into an uncontrolled text field and leave it (Enter blurs). */
async function typeText(h: H, el: HTMLInputElement, text: string) {
  await h.user.clear(el);
  await h.user.type(el, `${text}{Enter}`);
  await h.settle();
}

describe("Bullets and numbering: the current list", () => {
  test("no caret: the panel asks for one; the proposal is off and nothing is sent", async () => {
    covers("panel:paged.bullets-numbering");
    const h = await mount();
    expect(q(h, '[data-current-list="none"]')).not.toBeNull();
    for (const k of ["numbers", "bullets", "none"])
      expect(kind(h, k).disabled).toBe(true);
    expect(btn(h, "bullets-apply").disabled).toBe(true);
    expect(h.mutations()).toEqual([]);
  });

  test("a caret: the paragraph's list is read from the engine; opening writes nothing", async () => {
    covers("panel:paged.bullets-numbering");
    const h = await editing();
    expect(q(h, '[data-current-list="read"]')!.textContent).toBe(
      "Not in a list",
    );
    // The paragraph's list type is read: no list.
    expect(kind(h, "none").getAttribute("aria-selected")).toBe("true");
    expect(btn(h, "bullets-apply").disabled).toBe(true);
    expect(h.mutations()).toEqual([]);
  });
});

describe("Bullets and numbering: the proposed assignment", () => {
  test("Numbers restarting at 7: staged, then ONE batch; one Undo takes it back", async () => {
    covers("panel:paged.bullets-numbering");
    const h = await editing();
    const from = h.mark();
    await h.click(kind(h, "numbers"));
    await h.choose(field(h, "numbering-mode")!, "restart");
    await h.typeInto(num(h, "numbering-start-at"), "7");
    // Nothing is written while the draft is made.
    expect(h.mutations(from)).toEqual([]);
    await h.click(btn(h, "bullets-apply"));
    // The list type, then Restart Numbering at 7 on the caret's paragraph
    // (the engine's op, with its exact undo).
    expect(h.mutations(from)).toEqual([
      {
        op: "batch",
        args: {
          label: "Apply list",
          ops: [
            setElement(h, "paragraphListType", {
              type: "text",
              value: "NumberedList",
            }),
            {
              op: "restartNumbering",
              args: { storyId: h.scene.storyId, start: 0, end: 0, startAt: 7 },
            },
          ],
        },
      },
    ] as never);
    expect(await h.get(range(h), "paragraphListType")).toEqual({
      type: "text",
      value: "NumberedList",
    });
    expect(await labels(h)).toEqual(["7.", ""]);
    // The draft is now what the paragraph carries: nothing left to apply.
    expect(kind(h, "numbers").getAttribute("aria-selected")).toBe("true");
    expect(btn(h, "bullets-apply").disabled).toBe(true);
    // One Undo: the paragraph has no list type of its own again.
    await h.act(() => h.client.undo());
    expect(await h.get(range(h), "paragraphListType")).toEqual({
      type: "text",
      value: "",
    });
    expect(kind(h, "none").getAttribute("aria-selected")).toBe("true");
  });

  test("Cancel drops the draft and writes nothing", async () => {
    covers("panel:paged.bullets-numbering");
    const h = await editing();
    const from = h.mark();
    await h.click(kind(h, "bullets"));
    expect(btn(h, "bullets-apply").disabled).toBe(false);
    await h.click(btn(h, "bullets-cancel"));
    expect(kind(h, "none").getAttribute("aria-selected")).toBe("true");
    expect(h.mutations(from)).toEqual([]);
  });

  test("Number format and the named list ride the same batch; the list then reads by name", async () => {
    covers("panel:paged.bullets-numbering");
    const h = await editing();
    const from = h.mark();
    await h.click(kind(h, "numbers"));
    await h.choose(field(h, "named-list")!, h.scene.list);
    await h.choose(field(h, "numbering-format")!, "I, II, III, IV...");
    await h.click(btn(h, "bullets-apply"));
    expect(h.mutations(from)).toEqual([
      {
        op: "batch",
        args: {
          label: "Apply list",
          ops: [
            setElement(h, "paragraphListType", {
              type: "text",
              value: "NumberedList",
            }),
            setElement(h, "paragraphAppliedNumberingList", {
              type: "text",
              value: h.scene.list,
            }),
            setElement(h, "paragraphNumberingFormat", {
              type: "text",
              value: "I, II, III, IV...",
            }),
          ],
        },
      },
    ] as never);
    expect(await h.get(range(h), "paragraphNumberingFormat")).toEqual({
      type: "text",
      value: "I, II, III, IV...",
    });
    await until(
      h,
      () =>
        q(h, "[data-current-list]")?.getAttribute("data-current-named-list") ===
        h.scene.list,
    );
    expect(q(h, "[data-current-list]")!.textContent).toContain("Steps");
  });

  test("no second engine for the draft's numbers: the panel says why", async () => {
    covers("panel:paged.bullets-numbering");
    const h = await editing();
    await h.click(kind(h, "numbers"));
    await until(h, () => q(h, '[data-bullets-preview="unavailable"]') !== null);
    expect(q(h, '[data-bullets-preview="unavailable"]')!.textContent).toContain(
      "cannot open a second copy of the document",
    );
  });
});

describe("Bullets and numbering: the marker", () => {
  test("Bullets replaces the number controls with glyph, text after and character style", async () => {
    covers("panel:paged.bullets-numbering");
    const h = await editing();
    await h.click(kind(h, "numbers"));
    expect(field(h, "numbering-expression")).not.toBeNull();
    expect(field(h, "bullet-character")).toBeNull();
    await h.click(kind(h, "bullets"));
    expect(field(h, "numbering-expression")).toBeNull();
    expect(field(h, "numbering-format")).toBeNull();
    expect(field(h, "bullet-character")).not.toBeNull();
    expect(field(h, "bullets-text-after")).not.toBeNull();
    expect(field(h, "bullets-char-style")).not.toBeNull();
  });

  test("Number expression, bullet character and text after: each its own write", async () => {
    covers("panel:paged.bullets-numbering");
    const h = await editing();
    for (const [k, id, path, text] of [
      [
        "numbers",
        "numbering-expression",
        "paragraphNumberingExpression",
        "^#.^t",
      ],
      ["bullets", "bullet-character", "paragraphBulletCharacter", "*"],
      ["bullets", "bullets-text-after", "paragraphBulletsTextAfter", "^t"],
    ] as const) {
      await h.click(kind(h, k));
      const from = h.mark();
      await typeText(h, field(h, id)!, text);
      expect(h.mutations(from)).toEqual([
        set(h, path, { type: "text", value: text }),
      ] as never);
      expect(await h.get(range(h), path)).toEqual({
        type: "text",
        value: text,
      });
    }
  });

  test("Character styles of the number and of the bullet", async () => {
    covers("panel:paged.bullets-numbering");
    const h = await editing();
    const style = "CharacterStyle/$ID/[No character style]";
    for (const [k, path] of [
      ["numbers", "paragraphNumberingCharacterStyle"],
      ["bullets", "paragraphBulletsCharacterStyle"],
    ] as const) {
      await h.click(kind(h, k));
      const from = h.mark();
      await h.choose(path, style);
      expect(h.mutations(from)).toEqual([
        set(h, path, { type: "text", value: style }),
      ] as never);
    }
  });
});

describe("Bullets and numbering: named lists", () => {
  const lists = async (h: H) =>
    (await h.client.collection("numberingLists")) as Array<{
      selfId: string;
      name: string;
      continueAcrossStories: boolean;
    }>;
  const open = (h: H) => h.click(q(h, "[data-list-def-options]")!);

  test("the document's list, by name, with how it continues", async () => {
    covers("panel:paged.bullets-numbering");
    const h = await mount();
    const row = q(h, `[data-list-def="${h.scene.list}"]`)!;
    expect(row.querySelector("[data-list-def-name]")!.textContent).toBe(
      "Steps",
    );
    expect(
      row
        .querySelector("[data-list-def-continuity]")!
        .getAttribute("data-list-def-continuity"),
    ).toBe("restart");
  });

  test("New list creates one", async () => {
    covers("panel:paged.bullets-numbering");
    const h = await mount();
    const from = h.mark();
    await h.click(btn(h, "new-numbering-list"));
    expect(h.mutations(from)).toEqual([
      {
        op: "createNumberingList",
        args: {
          spec: {
            selfId: null,
            name: "New list",
            continueAcrossStories: false,
            continueAcrossDocuments: false,
          },
        },
      },
    ] as never);
    expect((await lists(h)).length).toBe(2);
  });

  test("Named list options: name and Across stories are a draft; Save writes them once", async () => {
    covers("panel:paged.bullets-numbering");
    const h = await mount();
    await open(h);
    const from = h.mark();
    const name = q<HTMLInputElement>(h, "[data-named-list-name]")!;
    await h.user.clear(name);
    await h.user.type(name, "Chapters");
    await h.click(q(h, "[data-named-list-across-stories]")!);
    expect(h.mutations(from)).toEqual([]);
    await h.click(btn(h, "named-list-save"));
    expect(h.mutations(from)).toEqual([
      {
        op: "editNumberingList",
        args: {
          listId: h.scene.list,
          spec: {
            selfId: h.scene.list,
            name: "Chapters",
            continueAcrossStories: true,
            continueAcrossDocuments: false,
          },
        },
      },
    ] as never);
    const [list] = await lists(h);
    expect(list!.name).toBe("Chapters");
    expect(list!.continueAcrossStories).toBe(true);
    expect(q(h, "[data-list-def-name]")!.textContent).toBe("Chapters");
  });

  test("Named list options: Cancel writes nothing and keeps the list", async () => {
    covers("panel:paged.bullets-numbering");
    const h = await mount();
    await open(h);
    const from = h.mark();
    await h.click(q(h, "[data-named-list-across-stories]")!);
    await h.click(btn(h, "named-list-cancel"));
    expect(h.mutations(from)).toEqual([]);
    expect((await lists(h))[0]!.continueAcrossStories).toBe(false);
  });

  test("across book documents is unavailable outside a book, and says why; the use count and the story break are read", async () => {
    covers("panel:paged.bullets-numbering");
    const h = await mount();
    await open(h);
    const docs = q<HTMLInputElement>(h, "[data-named-list-across-documents]")!;
    expect(docs.disabled).toBe(true);
    expect(q(h, "[data-named-list-editor]")!.textContent).toContain(
      "Book continuation applies only to documents in the same ordered book.",
    );
    // No paragraph counts in the new list.
    await until(h, () => q(h, '[data-named-list-story-break="none"]') !== null);
    expect(q(h, "[data-named-list-used-by]")!.textContent).toBe("0 stories");
    expect(q(h, '[data-named-list-story-break="none"]')!.textContent).toBe(
      "No paragraph counts in this list.",
    );
  });

  test("Delete removes the list", async () => {
    covers("panel:paged.bullets-numbering");
    const h = await mount();
    const from = h.mark();
    await h.click(h.view.getByRole("button", { name: "Delete list" }));
    expect(h.mutations(from)).toEqual([
      { op: "deleteNumberingList", args: { listId: h.scene.list } },
    ] as never);
    expect(await lists(h)).toEqual([]);
    expect(q(h, "[data-empty-list-definitions]")).not.toBeNull();
  });
});
