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

// Where a template field's label and a picture's Replace button stand on
// the page (template-fields.tsx), in screen px: every number here is the
// size it has on screen, at any zoom. Pure.
//
// A label is 12 px on a chip of its own, above its field. Fields often
// stand line under line (a card's name, title and phone): a label above one
// would cover the line before it, so it goes where it covers no other field
// and no other label, under the field or beside it, then shortened, and
// where nothing is free there is none (the outline stays, and the form names
// the field). The button stands inside the picture's frame, as an icon where
// its words do not fit.

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

export const LABEL_FONT_PX = 12;
export const LABEL_H = 16;
/** A character of the label's type, and the chip's sides. */
const CHAR_W = 6.7;
export const LABEL_PAD = 4;
/** Between a field and its label. */
const GAP = 2;
/** The least of a caption that still names something. */
const MIN_CHARS = 4;

export const labelWidth = (text: string): number =>
  Math.ceil(text.length * CHAR_W) + 2 * LABEL_PAD;

export interface PlacedLabel extends Box {
  text: string;
  side: "above" | "right" | "left" | "below";
}

const overlaps = (a: Box, b: Box): boolean =>
  a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;

/** The label's box at `side` of `field`, `w` wide. Above and below it begins
 *  where the field does, or ends where the page does: a narrow field at the
 *  page's edge has a label longer than itself. */
function at(side: PlacedLabel["side"], field: Box, page: Box, w: number): Box {
  const along = Math.max(
    Math.min(field.x, page.x + page.w - w),
    Math.min(field.x, page.x),
  );
  const beside = field.y + Math.max(0, Math.min(field.h, 24) - LABEL_H) / 2;
  const { x, y } = {
    above: { x: along, y: field.y - GAP - LABEL_H },
    right: { x: field.x + field.w + 2 * GAP, y: beside },
    left: { x: field.x - 2 * GAP - w, y: beside },
    below: { x: along, y: field.y + field.h + GAP },
  }[side];
  return { x, y, w, h: LABEL_H };
}

/** In the order they are tried: under the field its label still begins where
 *  the field does; what stands beside a field is often the design's (a bar,
 *  a logo), which the overlay does not know. */
const SIDES = ["above", "below", "right", "left"] as const;

/**
 * A place for each field's label, in the fields' order; null for one that
 * would cover something wherever it stood. `page` bounds what stands beside
 * a field: off the page a phone's view cuts it.
 */
export function placeLabels(
  fields: ReadonlyArray<{ box: Box; page: Box; text: string }>,
): (PlacedLabel | null)[] {
  const placed: PlacedLabel[] = [];
  return fields.map(({ box, page, text }, i) => {
    const free = (b: Box, side: PlacedLabel["side"]) =>
      (side === "above" ||
        side === "below" ||
        (b.x >= page.x && b.x + b.w <= page.x + page.w)) &&
      !fields.some((f, j) => j !== i && overlaps(b, f.box)) &&
      !placed.some((p) => overlaps(b, p));
    const tryText = (t: string): PlacedLabel | null => {
      for (const side of SIDES) {
        const b = at(side, box, page, labelWidth(t));
        if (free(b, side)) return { ...b, side, text: t };
      }
      return null;
    };
    let found = tryText(text);
    for (let n = text.length - 1; !found && n >= MIN_CHARS; n--)
      found = tryText(`${text.slice(0, n - 1).trimEnd()}…`);
    if (found) placed.push(found);
    return found;
  });
}

export interface PlacedButton extends Box {
  /** Its words fit; else it is the icon alone. */
  words: boolean;
}

/** The space a button keeps to the frame's edge. */
const INSET = 4;

/** The Replace button in a picture's frame: `size` high (28 px, 44 on a
 *  touch screen), at the frame's top left; its words where they fit, else
 *  the icon, centred over a frame that is smaller than itself. */
export function placeReplace(
  frame: Box,
  words: string,
  size: number,
): PlacedButton {
  const char = size >= 44 ? 7.8 : 6.7;
  const wide = Math.ceil(words.length * char) + 24;
  const fits = (n: number, room: number) => n + 2 * INSET <= room;
  const withWords = fits(wide, frame.w) && fits(size, frame.h);
  const w = withWords ? wide : size;
  const inset = (room: number, n: number) =>
    fits(n, room) ? INSET : (room - n) / 2;
  return {
    x: frame.x + inset(frame.w, w),
    y: frame.y + inset(frame.h, size),
    w,
    h: size,
    words: withWords,
  };
}
