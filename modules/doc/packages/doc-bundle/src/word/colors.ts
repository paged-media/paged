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

// Word's status bar (doc ADR 608, editor ADR 298): page X of Y and the

// The text colours an application of Word files offers (doc ADR 633): the
// standard ones of Word's palette, under its names, then the document's own.
// The engine's colours are swatches, and a standard one becomes the
// document's when it is first used, under the id the importer gives the same
// colour of a file.

import type { BundleHost } from "@paged-media/plugin-api";
import { t } from "@paged-media/strings";

import { WORD } from "../messages.js";
import type { WordSnapshot } from "./word-state.js";

/** Word's black is the text's own ("automatic"). */
const BLACK = "Color/Black";

const STANDARD = [
  ["000000", WORD.black],
  ["FFFFFF", WORD.white],
  ["C00000", WORD.darkRed],
  ["FF0000", WORD.red],
  ["FFC000", WORD.orange],
  ["FFFF00", WORD.yellow],
  ["92D050", WORD.lightGreen],
  ["00B050", WORD.green],
  ["00B0F0", WORD.lightBlue],
  ["0070C0", WORD.blue],
  ["002060", WORD.darkBlue],
  ["7030A0", WORD.purple],
] as const;

const idOf = (hex: string) => (hex === "000000" ? BLACK : `Color/docx-${hex}`);

export interface ColorChoice {
  id: string;
  name: string;
}

/** The standard colours, and the others the document has. */
export function textColors(swatches: WordSnapshot["swatches"]): {
  standard: ColorChoice[];
  own: ColorChoice[];
} {
  const standard = STANDARD.map(([hex, name]) => ({
    id: idOf(hex),
    name: t(name),
  }));
  const named = new Set(standard.map((c) => c.id));
  const own = swatches
    // None is no text colour, and Paper is the white above.
    .filter((s) => !named.has(s.selfId) && !/\/(None|Paper)$/.test(s.selfId))
    .map((s) => ({
      id: s.selfId,
      name: s.name
        .replace(/^\$ID\//, "")
        .replace(/^docx (?=[\dA-F]{6}$)/i, "#"),
    }));
  return { standard, own };
}

/** Set the selected text in `id`. A standard colour the document has not got
 *  yet is made with it, in one step over a selection. */
export async function setTextColor(
  host: BundleHost,
  swatches: WordSnapshot["swatches"],
  id: string,
): Promise<unknown> {
  const write = {
    path: "characterFillColor" as const,
    value: { type: "colorRef" as const, value: id },
  };
  const hex = /^Color\/docx-([\dA-F]{6})$/.exec(id)?.[1];
  if (!hex || swatches.some((s) => s.selfId === id))
    return host.text.format([write]);
  const make = {
    op: "createSwatch" as const,
    args: {
      spec: {
        selfId: id,
        name: `docx ${hex}`,
        space: "RGB",
        value: [0, 2, 4].map((at) =>
          Number.parseInt(hex.slice(at, at + 2), 16),
        ),
      },
    },
  };
  const sel = host.text.selection();
  if (!sel || sel.start === sel.end) {
    await host.document.mutate(make);
    return host.text.format([write]);
  }
  return host.document.mutate({
    op: "batch",
    args: {
      ops: [
        make,
        {
          op: "formatText",
          args: {
            storyId: sel.storyId,
            start: sel.start,
            end: sel.end,
            writes: [write],
          },
        },
      ],
    },
  });
}
