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

// Inherited and local values (Direct Layout 11.21) in the Character panel,
// over the real engine: the field shows where its value comes from (the
// engine's batched provenance read, protocol 91), and a local value's reset
// takes the override off with `clearProperty` — one undo step — instead of
// writing a copy of the style's value, so a later change of the style
// reaches the text.

import { afterEach, describe, expect, test } from "bun:test";
import type { Mutation } from "@paged-media/client";
import { covers } from "@paged-media/test-kit";

import { CharacterPanel } from "../../src/panels/type/character-panel";
import {
  apply,
  textScene,
  type SceneBuilder,
  type TextScene,
} from "./fixtures";
import { mountPanel, unmountAll, type PanelHarness } from "./harness";

afterEach(unmountAll);

const STYLE = "ParagraphStyle/Feature title";
const STYLE_ADDRESS = `style:paragraph/${STYLE}`;

/** "Hello world", the headline: its paragraph in Feature title (leading
 *  112 pt), its own leading 106 pt. */
const scene: SceneBuilder<TextScene> = async (ctx) => {
  const text = await textScene(ctx);
  const m = (mutation: unknown) => apply(ctx.client, mutation as Mutation);
  await m({
    op: "createParagraphStyle",
    args: { selfId: STYLE, name: "Feature title" },
  });
  await m({
    op: "set",
    args: {
      address: STYLE_ADDRESS,
      path: "characterLeading",
      value: { type: "length", value: 112 },
    },
  });
  await m({
    op: "applyStyle",
    args: {
      storyId: text.storyId,
      start: 0,
      end: 0,
      style: STYLE,
      scope: "paragraph",
    },
  });
  await m({
    op: "set",
    args: {
      address: `storyRange:${text.storyId}@0..11`,
      path: "characterLeading",
      value: { type: "length", value: 106 },
    },
  });
  return text;
};

type H = PanelHarness<TextScene>;

const headline = (h: H) => `storyRange:${h.scene.storyId}@0..11`;
const leading = (h: H) => h.field("characterLeading");
const shown = (h: H) => leading(h).querySelector("input")!.value;
const standing = (h: H) =>
  leading(h).querySelector("[data-field-state-text]")?.textContent ?? null;

describe("Inherited and local values", () => {
  test("DL-11.21 — Reset local leading from 106 pt to the 112 pt style, then change style leading to 114 pt. This headline follows it. Undo twice to recover its original 106 pt override", async () => {
    covers("panel:paged.character");
    const h = await mountPanel(CharacterPanel, {
      id: "paged.character",
      scene,
    });
    await h.selectText(h.scene.storyId, 0, 11);

    // The local value, with its source and what a reset goes back to.
    expect(shown(h)).toBe("106 pt");
    expect(standing(h)).toBe("Local override of 112 pt from Feature title");
    const reset = leading(h).querySelector<HTMLButtonElement>(
      "[data-numeric-reset]",
    )!;
    expect(reset.getAttribute("aria-label")).toBe("Reset to 112 pt");
    // The fields of the panel asked in one request.
    expect(h.sent("requestProvenance").length).toBe(1);

    // Reset: ONE write, which takes the override off.
    const from = h.mark();
    await h.click(reset);
    expect(h.mutations(from)).toEqual([
      {
        op: "clearProperty",
        args: { address: headline(h), path: "characterLeading" },
      } as Mutation,
    ]);
    expect(shown(h)).toBe("112 pt");
    expect(standing(h)).toBe("From Feature title");
    expect(leading(h).querySelector("[data-numeric-reset]")).toBeNull();

    // The style changes: the headline follows it.
    await h.mutate({
      op: "set",
      args: {
        address: STYLE_ADDRESS,
        path: "characterLeading",
        value: { type: "length", value: 114 },
      },
    } as Mutation);
    await h.settle();
    expect(await h.get(headline(h), "characterLeading")).toEqual({
      type: "length",
      value: 114,
    });
    expect(shown(h)).toBe("114 pt");
    expect(standing(h)).toBe("From Feature title");

    // Undo twice: the style's change, then the reset (one step).
    await h.act(() => h.client.undo());
    await h.act(() => h.client.undo());
    expect(await h.get(headline(h), "characterLeading")).toEqual({
      type: "length",
      value: 106,
    });
    expect(shown(h)).toBe("106 pt");
    expect(standing(h)).toBe("Local override of 112 pt from Feature title");
  });

  test("an inherited value names its source and offers no reset", async () => {
    covers("panel:paged.character");
    const h = await mountPanel(CharacterPanel, {
      id: "paged.character",
      scene,
    });
    // "Second paragraph" takes the document's default leading.
    await h.selectText(h.scene.storyId, 12, 18);
    expect(standing(h)).toBe("From Document default");
    expect(leading(h).querySelector("[data-numeric-reset]")).toBeNull();
    await h.selectText(h.scene.storyId, 0, 5);
    expect(standing(h)).toBe("Local override of 112 pt from Feature title");
  });
});
