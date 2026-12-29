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

// Character Styles (paged.character-styles): the shared style-manager surface over the
// `appliedCharacterStyle` object-model field (support/style-apply-suite.ts),
// plus what is particular to this family.

import { afterEach, describe, expect, test } from "bun:test";
import { covers } from "@paged-media/test-kit";

import type { CanvasClient } from "@paged-media/client";

import { CharacterStylesPanel } from "../../src/panels/styles/character-styles-panel";
import { insertAt } from "../../src/ui/text-editing/text-edits";
import { richScene } from "./fixtures";
import { mountPanel, unmountAll } from "./harness";
import { styleApplySuite } from "./support/style-apply-suite";
import { applyItem, appliedItem } from "./support/styles";

afterEach(unmountAll);

styleApplySuite({
  panel: CharacterStylesPanel,
  id: "paged.character-styles",
  collection: "characterStyles",
  path: "appliedCharacterStyle",
  scope: "content",
  createOp: "createCharacterStyle",
  deleteOp: "deleteCharacterStyle",
  newName: "New character style",
  rootLabel: "[No character style]",
  styleOf: (s) => s.characterStyle,
  tag: () => covers("panel:paged.character-styles"),
  // A character style applies to a range ("world"); a caret has no
  // characters of its own (the caret case is below).
  range: [6, 11],
});

const mount = () =>
  mountPanel(CharacterStylesPanel, {
    id: "paged.character-styles",
    scene: richScene,
  });

describe("paged.character-styles: the model's runs", () => {
  test("a range inside the Bold run reads Bold applied", async () => {
    covers("panel:paged.character-styles");
    const h = await mount();
    await h.selectText(h.scene.storyId, 1, 4);
    expect(appliedItem(h)).toBe(h.scene.characterStyle);
  });

  test("a range over Bold and plain text reads mixed: no row is marked", async () => {
    covers("panel:paged.character-styles");
    const h = await mount();
    await h.selectText(h.scene.storyId, 0, 11);
    expect(
      h.root
        .querySelector("[data-style-apply]")
        ?.getAttribute("data-binding-state"),
    ).toBe("mixed");
    expect(appliedItem(h)).toBeNull();
  });
});

describe("paged.character-styles: findings", () => {
  // Finding PN-152 (fixed, ADR 236): InDesign keeps a style chosen at an
  // insertion point for the text typed there. The engine stores no style
  // on an empty range, so the caret holds it, and the list marks it.
  test("PN-152: a style chosen at a caret is kept for the caret (the list marks it applied)", async () => {
    covers("panel:paged.character-styles");
    const h = await mount();
    await h.caret(h.scene.storyId, 8);
    await h.click(applyItem(h, h.scene.characterStyle));
    expect(appliedItem(h)).toBe(h.scene.characterStyle);
  });

  test("PN-152: text typed at that caret carries the held style, in one undo step", async () => {
    covers("panel:paged.character-styles");
    const h = await mount();
    await h.caret(h.scene.storyId, 8);
    await h.click(applyItem(h, h.scene.characterStyle));
    const sel = { storyId: h.scene.storyId, start: 8, end: 8, affinity: false };
    const from = h.mark();
    await h.act(() =>
      insertAt(
        h.client as unknown as CanvasClient,
        sel as never,
        "Z",
        () => {},
      ),
    );
    await h.settle();
    expect(h.mutations(from)).toHaveLength(1);
    expect(
      await h.get(
        `storyRange:${h.scene.storyId}@8..9`,
        "appliedCharacterStyle",
      ),
    ).toEqual({ type: "text", value: h.scene.characterStyle });
  });

  // The held style's range counts story characters: in the second
  // paragraph a content offset is one more per break before it, and the
  // style went on the character after the typed one.
  test("PN-152: in the second paragraph the held style goes on the typed character, not the one after it", async () => {
    covers("panel:paged.character-styles");
    const h = await mount();
    // "Second|" — content 18 (the break after "Hello world" counts one),
    // story character 17.
    await h.caret(h.scene.storyId, 18);
    await h.click(applyItem(h, h.scene.characterStyle));
    const sel = {
      storyId: h.scene.storyId,
      start: 18,
      end: 18,
      affinity: false,
    };
    await h.act(() =>
      insertAt(
        h.client as unknown as CanvasClient,
        sel as never,
        "Z",
        () => {},
      ),
    );
    await h.settle();
    const style = (a: number, b: number) =>
      h.get(
        `storyRange:${h.scene.storyId}@${a}..${b}`,
        "appliedCharacterStyle",
      );
    expect(await style(17, 18)).toEqual({
      type: "text",
      value: h.scene.characterStyle,
    });
    expect(await style(18, 19)).not.toEqual({
      type: "text",
      value: h.scene.characterStyle,
    });
  });

  // A content offset counts UTF-8 bytes too: past "ö" (one character, two
  // bytes) it is one more than the character the caret stands at.
  test("PN-152: past a non-ASCII letter the held style goes on the typed character, not the one after it", async () => {
    covers("panel:paged.character-styles");
    const h = await mount();
    const storyId = h.scene.storyId;
    // "Hello world" becomes "Hellö world".
    await h.mutate({
      op: "deleteRange",
      args: { storyId, start: 4, end: 5 },
    } as never);
    await h.mutate({
      op: "insertText",
      args: { storyId, offset: 4, text: "ö" },
    } as never);
    // "Hellö w|orld": content 8, story character 7.
    await h.caret(storyId, 8);
    await h.click(applyItem(h, h.scene.characterStyle));
    const sel = { storyId, start: 8, end: 8, affinity: false };
    await h.act(() =>
      insertAt(
        h.client as unknown as CanvasClient,
        sel as never,
        "Z",
        () => {},
      ),
    );
    await h.settle();
    const style = (a: number, b: number) =>
      h.get(`storyRange:${storyId}@${a}..${b}`, "appliedCharacterStyle");
    const held = { type: "text", value: h.scene.characterStyle };
    expect(await style(7, 8)).toEqual(held);
    expect(await style(8, 9)).not.toEqual(held);
  });

  // A mixed range showed the "[None]" option, which says no style is
  // applied, when two different ones are. Fixed: it says the selection
  // has more than one style, and no row is marked.
  test("PN-153: a mixed range does not show [None] as the applied style", async () => {
    covers("panel:paged.character-styles");
    const h = await mount();
    await h.selectText(h.scene.storyId, 0, 11);
    expect(h.root.querySelector("[data-apply-mixed]")?.textContent).toBe(
      "The selection has more than one style.",
    );
    expect(appliedItem(h)).toBeNull();
  });
});
