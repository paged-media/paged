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

// A linked collection field (the shell's collection select over the
// panel kit's `collectionChoices`) against the real engine: two
// paragraph styles named "Feature title", one in Headings and one in
// Archive, the Headings one on twelve paragraphs.

import { afterEach, expect, test } from "bun:test";
import type { Mutation } from "@paged-media/client";
import { PropertyField } from "@paged-media/shell";

import { apply, textScene, type TextScene } from "./fixtures";
import { mountPanel, unmountAll, type PanelHarness } from "./harness";

afterEach(unmountAll);

const HEADINGS = "ParagraphStyle/Headings%3aFeature title";
const ARCHIVE = "ParagraphStyle/Archive%3aFeature title";

interface Scene extends TextScene {
  /** Where each of the twelve Headings paragraphs starts. */
  headings: number[];
  /** A caret in the paragraph the field targets. */
  target: number;
}

const scene = async (ctx: Parameters<typeof textScene>[0]): Promise<Scene> => {
  const text = await textScene(ctx);
  const { client } = ctx;
  // Twelve more paragraphs after the scene's two, one at a time at the
  // story's end, each remembered by an offset inside it.
  const headings: number[] = [];
  for (let i = 1; i <= 12; i++) {
    const stories = (await client.collection("stories")) as Array<{
      selfId: string;
      characterCount: number;
    }>;
    const end = stories.find((s) => s.selfId === text.storyId)!.characterCount;
    await apply(client, {
      op: "insertText",
      args: { storyId: text.storyId, offset: end, text: `\nFeature ${i}` },
    } as Mutation);
    headings.push(end + 3);
  }
  for (const [selfId, size] of [
    [HEADINGS, 24],
    [ARCHIVE, 10],
  ] as const) {
    await apply(client, {
      op: "createParagraphStyle",
      args: { selfId, name: "Feature title" },
    } as Mutation);
    await apply(client, {
      op: "set",
      args: {
        address: `style:paragraph/${selfId}`,
        path: "characterFontSize",
        value: { type: "number", value: size },
      },
    } as Mutation);
  }
  // A document's worth of other styles, so the field offers its filter.
  for (const name of [
    "Body",
    "Caption",
    "Byline",
    "Pull quote",
    "Subhead",
    "Credit",
  ])
    await apply(client, {
      op: "createParagraphStyle",
      args: { selfId: `ParagraphStyle/${name}`, name },
    } as Mutation);
  for (const start of headings)
    await apply(client, {
      op: "applyStyle",
      args: {
        storyId: text.storyId,
        start,
        end: start,
        style: HEADINGS,
        scope: "paragraph",
      },
    } as Mutation);
  return { ...text, headings, target: 3 };
};

function Field() {
  return (
    <PropertyField
      path="appliedParagraphStyle"
      label="Paragraph style"
      scope="content"
      style="collection"
      collection="paragraphStyles"
    />
  );
}

type H = PanelHarness<Scene>;

const at = (h: H, offset: number) =>
  `storyRange:${h.scene.storyId}@${offset}..${offset}`;
const select = (h: H) =>
  h.root.querySelector<HTMLSelectElement>(
    'select[data-collection="paragraphStyles"]',
  )!;
const filter = (h: H) =>
  h.root.querySelector<HTMLInputElement>("[data-collection-filter]");
const labelOf = (h: H, selfId: string) =>
  [...select(h).options].find((o) => o.value === selfId)?.textContent;
/** The type size of the character at `offset` (a one-character range:
 *  what the text is set in, not a caret's typing attributes). */
const sizeAt = async (h: H, offset: number) =>
  (
    (await h.get(
      `storyRange:${h.scene.storyId}@${offset}..${offset + 1}`,
      "characterFontSize",
    )) as { value: number }
  ).value;

test("DL-11.06 — the archived Feature title applied, then renamed: the field follows its identity, the twelve Headings paragraphs keep theirs", async () => {
  const h = await mountPanel(Field, { id: "test.linked-collection", scene });
  await h.caret(h.scene.storyId, h.scene.target);

  // Same name, told apart by group path.
  expect(labelOf(h, HEADINGS)).toBe("Feature title · Headings");
  expect(labelOf(h, ARCHIVE)).toBe("Feature title · Archive");
  for (const start of h.scene.headings) expect(await sizeAt(h, start)).toBe(24);

  // Apply the archived one: one write, by identity.
  const from = h.mark();
  await h.choose(select(h), ARCHIVE);
  expect(h.mutations(from)).toHaveLength(1);
  expect(await h.get(at(h, h.scene.target), "appliedParagraphStyle")).toEqual({
    type: "text",
    value: ARCHIVE,
  });
  expect(select(h).value).toBe(ARCHIVE);

  // Rename it: the field keeps the same entry, under its new name, and
  // the names no longer collide.
  await h.mutate({
    op: "renameParagraphStyle",
    args: { styleId: ARCHIVE, name: "Feature title (archived)" },
  } as Mutation);
  await h.settle();
  expect(select(h).value).toBe(ARCHIVE);
  expect(select(h).selectedOptions[0]!.textContent).toBe(
    "Feature title (archived)",
  );
  expect(labelOf(h, HEADINGS)).toBe("Feature title");
  expect(await h.get(at(h, h.scene.target), "appliedParagraphStyle")).toEqual({
    type: "text",
    value: ARCHIVE,
  });
  expect(await sizeAt(h, h.scene.target)).toBe(10);

  // The twelve paragraphs linked to Headings keep their style and format.
  for (const start of h.scene.headings) {
    expect(await h.get(at(h, start), "appliedParagraphStyle")).toEqual({
      type: "text",
      value: HEADINGS,
    });
    expect(await sizeAt(h, start)).toBe(24);
  }

  // The filter: the current entry stays in reach while it is filtered out.
  const find = filter(h)!;
  expect(find).not.toBe(null);
  await h.act(() => {
    find.focus();
  });
  await h.user.type(find, "Headings");
  await h.settle();
  const values = [...select(h).options].map((o) => o.value);
  expect(values).toContain(HEADINGS);
  expect(values).toContain(ARCHIVE);
  expect(
    select(h)
      .querySelector("[data-collection-pinned] option")
      ?.getAttribute("value"),
  ).toBe(ARCHIVE);
  expect(select(h).value).toBe(ARCHIVE);
  expect(values).not.toContain("ParagraphStyle/Body");
  // Escape clears the filter: every entry again.
  await h.user.keyboard("{Escape}");
  await h.settle();
  expect(find.value).toBe("");
  expect(select(h).querySelector("[data-collection-pinned]")).toBe(null);
  // "[None]" and the nine styles.
  expect(select(h).options).toHaveLength(10);
});
