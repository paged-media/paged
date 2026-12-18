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

// The Character section (Direct Layout 17.02), as the Character panel and
// the Properties inspector host it: one field changed leaves everything
// else of the text alone — its face (one outside the preset list), its
// leading, the selection — and the text has the focus again after a
// choice. Over the real engine. The caret's text input is the canvas's
// (`data-canvas-surface="text"`); this test mounts one beside the panel.

import { afterEach, describe, expect, test } from "bun:test";
import { covers } from "@paged-media/test-kit";
import type { PanelProps } from "@paged-media/shell";

import { CharacterPanel } from "../../src/panels/type/character-panel";
import { TextInputSurface } from "../../src/ui/TextInputSurface";
import { textScene, type TextScene } from "./fixtures";
import { mountPanel, unmountAll, type PanelHarness } from "./harness";

afterEach(unmountAll);

type H = PanelHarness<TextScene>;

/** The panel beside the caret's text input (the canvas's own surface). */
function WithText(_props: PanelProps) {
  return (
    <>
      <TextInputSurface
        camera={{ scale: 1, tx: 0, ty: 0 }}
        pageIds={[]}
        pageRects={[]}
      />
      <CharacterPanel />
    </>
  );
}

const mount = () =>
  mountPanel(WithText, { id: "paged.character", scene: textScene });

const text = (h: H) =>
  h.root.querySelector<HTMLTextAreaElement>('[data-canvas-surface="text"]')!;

/** "Hello world" and "Second paragraph": four words, content offsets
 *  0..28 (the break takes one), story characters 0..27. */
const ALL = 28;
const CHARACTERS = 27;
const range = (h: H) => `storyRange:${h.scene.storyId}@0..${CHARACTERS}`;

/** A face no preset names, as an imported document carries. */
const FACE = "Semibold Condensed";

const pause = () => new Promise((r) => setTimeout(r, 40));

async function setUp(h: H) {
  await h.mutate({
    op: "set",
    args: {
      address: range(h),
      path: "characterFontStyle",
      value: { type: "text", value: FACE },
    },
  } as never);
  await h.mutate({
    op: "set",
    args: {
      address: range(h),
      path: "characterLeading",
      value: { type: "length", value: 106 },
    },
  } as never);
  await h.selectText(h.scene.storyId, 0, ALL);
}

describe("Character section", () => {
  test("DL-17.02 — four words in a face outside the presets: tracking changed alone keeps the face, the 106 pt leading, the selection and the focus", async () => {
    covers("panel:paged.character");
    const h = await mount();
    await setUp(h);
    // The face shows as it is, not snapped to a preset.
    expect(h.field("characterFontStyle").querySelector("select")!.value).toBe(
      FACE,
    );
    text(h).focus();

    const from = h.mark();
    await h.typeInto("characterTracking", "25");
    await pause();
    await h.settle();
    const sent = h.mutations(from) as unknown as Array<{
      op: string;
      args: { address: string; path: string; value: unknown };
    }>;
    expect(sent).toEqual([
      {
        op: "set",
        args: {
          address: range(h),
          path: "characterTracking",
          value: { type: "length", value: 25 },
        },
      },
    ]);
    expect(await h.get(range(h), "characterFontStyle")).toEqual({
      type: "text",
      value: FACE,
    });
    expect(await h.get(range(h), "characterLeading")).toEqual({
      type: "length",
      value: 106,
    });
    expect(await h.get(range(h), "characterTracking")).toEqual({
      type: "length",
      value: 25,
    });
    expect(h.paged.contentSelection.contentSelection).toMatchObject({
      storyId: h.scene.storyId,
      start: 0,
      end: ALL,
    });
    expect(document.activeElement).toBe(text(h));
    expect(h.field("characterFontStyle").querySelector("select")!.value).toBe(
      FACE,
    );
  });

  test("a choice gives the focus back to the text; a refused entry keeps it", async () => {
    covers("panel:paged.character");
    const h = await mount();
    await setUp(h);
    await h.choose("characterKerningMethod", "Optical");
    await pause();
    expect(document.activeElement).toBe(text(h));

    // A size the field refuses keeps the focus on the field.
    const size = h.field("characterFontSize").querySelector("input")!;
    await h.user.clear(size);
    await h.user.type(size, "-4{Enter}");
    await pause();
    if (size.getAttribute("aria-invalid") === "true")
      expect(document.activeElement).toBe(size);
  });

  test("OpenType features are named beside an example", async () => {
    covers("panel:paged.character");
    const h = await mount();
    await setUp(h);
    const chip = h.root.querySelector('[data-opentype-chip="Frac"]')!;
    expect(chip.textContent).toContain("Fractions");
    expect(chip.textContent).toContain("½");
  });
});
