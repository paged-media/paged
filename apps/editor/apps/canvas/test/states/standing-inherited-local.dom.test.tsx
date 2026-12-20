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

// The Inherited and Local states (Direct Layout ch32), in the Character
// panel over the real engine.
//
//   · Inherited: the field names its source and shows the resolved value;
//     "Show Feature title" opens the style's definition and applies
//     nothing; an edit here makes an explicit local override.
//   · Local: the field says it is local and what it overrides; its reset
//     takes off that one property, and another override on the same text
//     and the character style on part of it stay.

import { afterEach, describe, expect, test } from "bun:test";

import type { Mutation } from "@paged-media/client";
import { covers } from "@paged-media/test-kit";

import { installSourceReveal } from "../../src/panels/inspector/source-reveal";
import { StyleOptionsPanel } from "../../src/panels/styles/style-options-panel";
import { STYLE_OPTIONS_PANEL } from "../../src/panels/styles/style-options-target";
import { CharacterPanel } from "../../src/panels/type/character-panel";
import {
  apply,
  textScene,
  type SceneBuilder,
  type TextScene,
} from "../panels/fixtures";
import { mountPanel, unmountAll, type PanelHarness } from "../panels/harness";
import { len, set } from "../panels/support/frames";

afterEach(unmountAll);

const STYLE = "ParagraphStyle/Feature title";
const STYLE_ADDRESS = `style:paragraph/${STYLE}`;
const EMPHASIS = "CharacterStyle/Emphasis";

/** "Hello world" in Feature title (leading 112 pt), nothing set on it. */
const inheritedScene: SceneBuilder<TextScene> = async (ctx) => {
  const text = await textScene(ctx);
  const m = (mutation: unknown) => apply(ctx.client, mutation as Mutation);
  // Another style first: the style options show it until asked otherwise.
  await m({
    op: "createParagraphStyle",
    args: { selfId: "ParagraphStyle/Body", name: "Body" },
  });
  await m({
    op: "createParagraphStyle",
    args: { selfId: STYLE, name: "Feature title" },
  });
  await m(set(STYLE_ADDRESS, "characterLeading", len(112)));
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
  return text;
};

/** The same headline with two local values (leading 106 pt, tracking 20)
 *  and the character style Emphasis (14 pt) on "Hello". */
const localScene: SceneBuilder<TextScene> = async (ctx) => {
  const text = await inheritedScene(ctx);
  const m = (mutation: unknown) => apply(ctx.client, mutation as Mutation);
  const headline = `storyRange:${text.storyId}@0..11`;
  await m({
    op: "createCharacterStyle",
    args: { selfId: EMPHASIS, name: "Emphasis" },
  });
  await m(set(`style:character/${EMPHASIS}`, "characterFontSize", len(14)));
  await m({
    op: "applyStyle",
    args: {
      storyId: text.storyId,
      start: 0,
      end: 5,
      style: EMPHASIS,
      scope: "character",
    },
  });
  await m(set(headline, "characterLeading", len(106)));
  await m(set(headline, "characterTracking", { type: "number", value: 20 }));
  return text;
};

type H = PanelHarness<TextScene>;

/** The Character panel, and the style options a reveal opens (in the app
 *  a dock tab; here beside it, in the same editor). */
function CharacterAndStyleOptions() {
  return (
    <div>
      <CharacterPanel />
      <StyleOptionsPanel />
    </div>
  );
}

const headline = (h: H) => `storyRange:${h.scene.storyId}@0..11`;
const field = (h: H, path: string) =>
  h.root.querySelector<HTMLElement>(
    `[data-property-field="${path}"]:not([data-style-options-panel] *)`,
  )!;
const shown = (h: H, path: string) =>
  field(h, path).querySelector("input")!.value;
const standing = (h: H, path: string) =>
  field(h, path).querySelector("[data-field-state-text]")?.textContent ?? null;
const undoLen = async (h: H) => (await h.client.undoLog(0)).undoLen;

describe("Inherited and Local states", () => {
  test("DL-S-inherited — leading from Feature title names its source and value; Show Feature title opens the style's definition and writes nothing; typing 106 pt makes an explicit local override, and undo returns to the inherited value", async () => {
    covers("panel:paged.character");
    const h = await mountPanel(CharacterAndStyleOptions, {
      id: "paged.character",
      scene: inheritedScene,
      registries: (r) => {
        r.panels.register({
          id: STYLE_OPTIONS_PANEL,
          title: "Style options",
          component: () => null,
        });
      },
    });
    installSourceReveal(h.scope);
    await h.selectText(h.scene.storyId, 0, 11);
    await h.settle();

    // Enter: the source and the resolved value.
    expect(shown(h, "characterLeading")).toBe("112 pt");
    expect(standing(h, "characterLeading")).toBe("From Feature title");
    const reveal = field(h, "characterLeading").querySelector<HTMLElement>(
      "[data-field-reveal]",
    )!;
    expect(reveal.getAttribute("aria-label")).toBe("Show Feature title");

    // Reveal the definition without applying it.
    const options = h.root.querySelector<HTMLElement>(
      "[data-style-options-panel]",
    )!;
    expect(options.getAttribute("data-style-target")).not.toBe(STYLE_ADDRESS);
    const before = await undoLen(h);
    const from = h.mark();
    await h.click(reveal);
    expect(h.dock().active).toBe(STYLE_OPTIONS_PANEL);
    expect(options.getAttribute("data-style-target")).toBe(STYLE_ADDRESS);
    expect(h.mutations(from)).toEqual([]);
    expect(await undoLen(h)).toBe(before);
    expect(h.paged.contentSelection.contentSelection).toMatchObject({
      storyId: h.scene.storyId,
      start: 0,
      end: 11,
    });
    expect(standing(h, "characterLeading")).toBe("From Feature title");

    // Act: an edit here is an explicit local override of the style.
    await h.typeInto(
      field(h, "characterLeading").querySelector("input")!,
      "106",
    );
    expect(await h.get(headline(h), "characterLeading")).toEqual(len(106));
    expect(standing(h, "characterLeading")).toBe(
      "Local override of 112 pt from Feature title",
    );
    expect(
      field(h, "characterLeading").querySelector("[data-field-reveal]"),
    ).toBeNull();
    expect(
      field(h, "characterLeading").querySelector("[data-numeric-reset]"),
    ).not.toBeNull();
    // The style is untouched.
    expect(await h.get(STYLE_ADDRESS, "characterLeading")).toEqual(len(112));

    // Return: one undo, and the value is the style's again.
    await h.act(() => h.client.undo());
    await h.settle();
    expect(shown(h, "characterLeading")).toBe("112 pt");
    expect(standing(h, "characterLeading")).toBe("From Feature title");
  });

  test("DL-S-local — the local leading names what it overrides; its reset takes off only the leading: the local tracking and the Emphasis run keep their values; one undo puts the override back", async () => {
    covers("panel:paged.character");
    const h = await mountPanel(CharacterPanel, {
      id: "paged.character",
      scene: localScene,
    });
    await h.selectText(h.scene.storyId, 0, 11);
    await h.settle();
    const hello = `storyRange:${h.scene.storyId}@0..5`;
    const emphasis = await h.get(hello, "appliedCharacterStyle");
    expect(emphasis).not.toBeNull();

    // Enter: local, with the value it overrides and its source.
    expect(shown(h, "characterLeading")).toBe("106 pt");
    expect(standing(h, "characterLeading")).toBe(
      "Local override of 112 pt from Feature title",
    );
    expect(standing(h, "characterTracking")).toMatch(/^Local override/);
    const reset = field(h, "characterLeading").querySelector<HTMLElement>(
      "[data-numeric-reset]",
    )!;
    expect(reset.getAttribute("aria-label")).toBe("Reset to 112 pt");

    // Act: the reset names one property and takes off only that one.
    const before = await undoLen(h);
    const from = h.mark();
    await h.click(reset);
    expect(h.mutations(from)).toEqual([
      {
        op: "clearProperty",
        args: { address: headline(h), path: "characterLeading" },
      } as Mutation,
    ]);
    expect(await undoLen(h)).toBe(before + 1);
    expect(shown(h, "characterLeading")).toBe("112 pt");
    expect(standing(h, "characterLeading")).toBe("From Feature title");
    // The other override and the character style stay, each on its own.
    expect(await h.get(headline(h), "characterTracking")).toEqual(len(20));
    expect(standing(h, "characterTracking")).toMatch(/^Local override/);
    expect(await h.get(hello, "appliedCharacterStyle")).toEqual(emphasis);
    expect(await h.get(hello, "characterFontSize")).toEqual(len(14));

    // Return: one undo, and the override is back.
    await h.act(() => h.client.undo());
    await h.settle();
    expect(shown(h, "characterLeading")).toBe("106 pt");
    expect(standing(h, "characterLeading")).toBe(
      "Local override of 112 pt from Feature title",
    );
    expect(await h.get(headline(h), "characterTracking")).toEqual(len(20));
  });
});
