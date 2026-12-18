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

// Glyphs (paged.glyphs; the brief's 17.08): Common characters, found by
// name, code point or the character; the focused one shown with its
// Unicode name and code point; Insert at the text caret through
// `insertText`, Copy with or without one; arrow keys through the grid.

import { afterEach, describe, expect, test } from "bun:test";
import { covers } from "@paged-media/test-kit";

import { GlyphsPanel } from "../../src/panels/type/glyphs-panel";
import { richScene, TEXT, type RichScene } from "./fixtures";
import { mountPanel, unmountAll, type PanelHarness } from "./harness";

afterEach(unmountAll);

type H = PanelHarness<RichScene>;

const mount = () =>
  mountPanel(GlyphsPanel, { id: "paged.glyphs", scene: richScene });

const glyph = (h: H, g: string, grid = "all") =>
  h.root.querySelector<HTMLButtonElement>(
    `[data-glyph-grid="${grid}"] [data-glyph="${g}"]`,
  )!;

const $ = <E extends Element = HTMLElement>(h: H, sel: string) =>
  h.root.querySelector<E>(sel)!;

const focused = (h: H) => [
  $(h, "[data-glyph-focused]").getAttribute("data-glyph-focused"),
  $(h, "[data-glyph-name]").textContent,
  $(h, "[data-glyph-code]").textContent,
];

/** Insert `g`: focus it, then Insert. */
async function insert(h: H, g: string): Promise<void> {
  await h.click(glyph(h, g));
  await h.click($(h, "[data-glyphs-insert]"));
}

/** The story's text as the model holds it. */
async function storyText(h: H): Promise<string> {
  const reply = (await h.client.send({
    kind: "requestStoryContent",
    payload: { storyId: h.scene.storyId },
  } as never)) as {
    payload: {
      content: { paragraphs: Array<{ runs: Array<{ text: string }> }> };
    };
  };
  return reply.payload.content.paragraphs
    .map((p) => p.runs.map((r) => r.text).join(""))
    .join("\n");
}

/** A clipboard that records what is written to it. */
function clipboard(): string[] {
  const copied: string[] = [];
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText: async (t: string) => void copied.push(t) },
  });
  return copied;
}

describe("Glyphs: states", () => {
  test("no caret: Insert is disabled and says why; Copy stays", async () => {
    covers("panel:paged.glyphs");
    const h = await mount();
    expect($(h, "[data-glyphs-hint]").textContent).toBe(
      "Insert needs a text caret: click into text with the Type tool. Copy works without one.",
    );
    expect($<HTMLButtonElement>(h, "[data-glyphs-insert]").disabled).toBe(true);
    expect($<HTMLButtonElement>(h, "[data-glyphs-copy]").disabled).toBe(false);
    const from = h.mark();
    await h.click(glyph(h, "—"));
    await h.click($(h, "[data-glyphs-insert]"));
    expect(h.mutations(from)).toEqual([]);
  });

  test("the grid is Common characters, a subset with no seams", async () => {
    covers("panel:paged.glyphs");
    const h = await mount();
    expect($(h, '[data-glyph-grid="all"]').getAttribute("aria-label")).toBe(
      "Common characters",
    );
    expect(h.root.querySelectorAll("[data-glyph]").length).toBe(50);
    expect(h.root.querySelectorAll("[data-seam]").length).toBe(0);
    expect(h.root.textContent).not.toContain("Entire Font");
  });

  test("the font select lists the document's families", async () => {
    covers("panel:paged.glyphs");
    const h = await mount();
    const select = $<HTMLSelectElement>(h, "select[data-glyphs-font]");
    expect(select.disabled).toBe(false);
    expect([...select.options][0]!.text).toBe("Document font");
  });

  test("a focused character shows its name and code point", async () => {
    covers("panel:paged.glyphs");
    const h = await mount();
    await h.click(glyph(h, "©"));
    expect(focused(h)).toEqual(["©", "Copyright sign", "U+00A9"]);
  });

  test("arrow keys move through the grid", async () => {
    covers("panel:paged.glyphs");
    const h = await mount();
    await h.click(glyph(h, "–"));
    await h.user.keyboard("{ArrowRight}");
    expect(focused(h)[0]).toBe("—");
    await h.user.keyboard("{ArrowDown}");
    // Eight to a row: the character below Em dash.
    expect(focused(h)[0]).toBe("„");
    expect(document.activeElement?.getAttribute("data-glyph")).toBe("„");
    await h.user.keyboard("{ArrowLeft}{ArrowUp}");
    expect(focused(h)[0]).toBe("–");
  });

  test("Find: by code point, by the character, and nothing found says so", async () => {
    covers("panel:paged.glyphs");
    const h = await mount();
    const find = $<HTMLInputElement>(h, "[data-glyphs-find]");
    expect(find.placeholder).toBe("Find character or Unicode value");
    await h.user.type(find, "U+00B6");
    expect(
      [...h.root.querySelectorAll('[data-glyph-grid="all"] [data-glyph]')].map(
        (b) => b.getAttribute("data-glyph"),
      ),
    ).toEqual(["¶"]);
    await h.user.clear(find);
    await h.user.type(find, "€");
    expect(focused(h)[0]).toBe("€");
    await h.user.clear(find);
    await h.user.type(find, "snowman");
    expect($(h, "[data-glyphs-no-match]").textContent).toBe(
      "No common character matches “snowman”.",
    );
  });
});

describe("Glyphs: inserting", () => {
  test("a character goes in at the caret, and joins Recently used", async () => {
    covers("panel:paged.glyphs");
    const h = await mount();
    await h.caret(h.scene.storyId, 2);
    expect($(h, "[data-glyphs-hint]")).toBe(null);
    expect($(h, "[data-glyphs-insert]").textContent).toBe("Insert –");
    const from = h.mark();
    await insert(h, "—");
    expect(h.mutations(from)).toEqual([
      {
        op: "insertText",
        args: { storyId: h.scene.storyId, offset: 2, text: "—" },
      },
    ] as never);
    expect(await storyText(h)).toBe(`He—${TEXT.slice(2)}`);
    const recent = h.root.querySelectorAll(
      "[data-glyph-grid=recent] [data-glyph]",
    );
    expect([...recent].map((b) => b.getAttribute("data-glyph"))).toEqual(["—"]);
  });

  test("Recently used keeps the latest first, once each", async () => {
    covers("panel:paged.glyphs");
    const h = await mount();
    await h.caret(h.scene.storyId, 2);
    await insert(h, "—");
    await insert(h, "©");
    await insert(h, "—");
    const recent = h.root.querySelectorAll(
      "[data-glyph-grid=recent] [data-glyph]",
    );
    expect([...recent].map((b) => b.getAttribute("data-glyph"))).toEqual([
      "—",
      "©",
    ]);
  });

  // Finding PN-210 (fixed): a glyph moves the caret past itself, as a typed
  // character does, so two inserts land in the order made.
  test("PN-210: two glyphs inserted in a row land in the order inserted", async () => {
    covers("panel:paged.glyphs");
    const h = await mount();
    await h.caret(h.scene.storyId, 2);
    await insert(h, "—");
    await insert(h, "©");
    expect(await storyText(h)).toBe(`He—©${TEXT.slice(2)}`);
  });

  // Finding PN-211 (fixed with PN-210): with a range selected the glyph
  // replaces it, as a typed character does (InDesign too).
  test("PN-211: a glyph inserted over a selected range replaces it", async () => {
    covers("panel:paged.glyphs");
    const h = await mount();
    await h.selectText(h.scene.storyId, 0, 5);
    await insert(h, "©");
    expect(await storyText(h)).toBe(`©${TEXT.slice(5)}`);
  });

  test("Enter in the grid inserts the focused character", async () => {
    covers("panel:paged.glyphs");
    const h = await mount();
    await h.caret(h.scene.storyId, 2);
    await h.click(glyph(h, "§"));
    await h.user.keyboard("{Enter}");
    await h.settle();
    expect(await storyText(h)).toBe(`He§${TEXT.slice(2)}`);
  });
});

describe("Glyphs: the brief's acceptance", () => {
  test("DL-17.08 — U+FB01 found by name goes in at the caret, the caret follows one character; with no caret Copy leaves the story unchanged", async () => {
    covers("panel:paged.glyphs");
    const h = await mount();
    const story = h.scene.storyId;
    await h.caret(story, 2);
    await h.user.type($(h, "[data-glyphs-find]"), "ligature fi");
    expect(
      [...h.root.querySelectorAll('[data-glyph-grid="all"] [data-glyph]')].map(
        (b) => b.getAttribute("data-glyph"),
      ),
    ).toEqual(["ﬁ"]);
    expect(focused(h)).toEqual(["ﬁ", "Latin small ligature fi", "U+FB01"]);
    const from = h.mark();
    await h.click($(h, "[data-glyphs-insert]"));
    expect(h.mutations(from)).toEqual([
      { op: "insertText", args: { storyId: story, offset: 2, text: "ﬁ" } },
    ] as never);
    expect((await storyText(h)).split("\n")[0]).toBe(`Heﬁ${TEXT.slice(2, 11)}`);
    // The caret is past the one character: U+FB01 is three bytes of UTF-8.
    expect($(h, "[data-glyphs-panel]").getAttribute("data-glyphs-caret")).toBe(
      `${story}@5..5`,
    );

    // No caret: Copy works, the story stays as it is.
    await h.leaveText();
    const copied = clipboard();
    const text = await storyText(h);
    const quiet = h.mark();
    expect($<HTMLButtonElement>(h, "[data-glyphs-insert]").disabled).toBe(true);
    await h.click($(h, "[data-glyphs-copy]"));
    expect(copied).toEqual(["ﬁ"]);
    expect($(h, "[data-glyphs-copied]").textContent).toBe("Copied ﬁ.");
    expect(h.mutations(quiet)).toEqual([]);
    expect(await storyText(h)).toBe(text);
  });
});
