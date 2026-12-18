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

// The Format Painter's mode (slide ADR 723): armed for the next click,
// locked by a double invoke, off by Esc or the painter again.

import { describe, expect, it } from "bun:test";
import { covers } from "@paged-media/test-kit";

import { contentToChar, paragraphTexts } from "@paged-media/plugin-sdk";

import {
  copyFormat,
  PAINTER_DOUBLE_MS,
  PainterMode,
} from "../src/format-painter";

const FMT = {
  shape: { fillColor: "Color/red" },
  text: [],
} as never;

describe("Format Painter", () => {
  it("paints the next shape clicked, then is off", () => {
    covers("command:media.paged.slide.command.formatPainter");
    const m = new PainterMode();
    expect(m.invoke(FMT, "a", 0)).toBe("armed");
    // The source itself, or an empty selection on the way: nothing.
    expect(m.take(["a"])).toBeNull();
    expect(m.take([])).toBeNull();
    expect(m.take(["b"])?.targets).toEqual(["b"]);
    expect(m.armed).toBe(false);
    expect(m.take(["c"])).toBeNull();
  });

  it("twice quickly keeps painting until put down", () => {
    const m = new PainterMode();
    m.invoke(FMT, "a", 1000);
    expect(m.invoke(null, null, 1000 + PAINTER_DOUBLE_MS - 1)).toBe("locked");
    expect(m.take(["b"])?.targets).toEqual(["b"]);
    expect(m.take(["c", "a"])?.targets).toEqual(["c"]);
    expect(m.armed).toBe(true);
    m.off();
    expect(m.armed).toBe(false);
  });

  it("again later puts it down; nothing copied does not arm it", () => {
    const m = new PainterMode();
    m.invoke(FMT, "a", 0);
    expect(m.invoke(null, null, PAINTER_DOUBLE_MS + 1)).toBe("off");
    expect(m.invoke(null, null, 0)).toBe("off");
    expect(m.armed).toBe(false);
  });
});

describe("Copy formatting from the selected text", () => {
  // The selection carries content offsets (one per paragraph break); the
  // story range a property read takes counts characters.
  const content = {
    paragraphs: [{ runs: [{ text: "Title" }] }, { runs: [{ text: "Body" }] }],
  };
  function textHost(selection: { start: number; end: number }) {
    const read: unknown[] = [];
    const sel = { storyId: "s1", ...selection };
    const host = {
      supports: (f: string) => f === "text.selection@1",
      text: {
        selection: () => sel,
        characterRange: async () => {
          const paras = paragraphTexts(content);
          return {
            storyId: sel.storyId,
            start: contentToChar(paras, sel.start),
            end: contentToChar(paras, sel.end),
          };
        },
      },
      document: {
        elementProperties: async (id: unknown) => {
          read.push(id);
          return {
            entries: [
              {
                path: "characterFontSize",
                value: { type: "length", value: 30 },
              },
            ],
          };
        },
      },
    };
    return { host: host as never, read };
  }
  const range = (start: number, end: number) => ({
    kind: "storyRange",
    id: { story_id: "s1", start, end },
  });

  it("samples the second paragraph's first selected character", async () => {
    // "Body" selected: content 6..10, characters 5..9.
    const { host, read } = textHost({ start: 6, end: 10 });
    const copied = await copyFormat(host);
    expect(read).toEqual([range(5, 6)]);
    expect(copied?.text).toEqual([
      { path: "characterFontSize", value: { type: "length", value: 30 } },
    ]);
  });

  it("at a caret, samples the character before it", async () => {
    // "Bo|dy": content 8, character 7.
    const { host, read } = textHost({ start: 8, end: 8 });
    await copyFormat(host);
    expect(read).toEqual([range(6, 7)]);
  });
});
