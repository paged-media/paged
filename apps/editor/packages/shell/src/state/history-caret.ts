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

// Where the caret goes when the history moves (UXI-TXT-017; editor ADR 1262).
// An undo or redo that changed the text the caret is in leaves the caret at
// the end of what changed, as InDesign does; the reply names that text
// (engine ADR 1517). Any other step can still have shortened the text, or
// taken it away: then the caret is brought back inside it, so what is typed
// next always has a place.

import type { CanvasClient, ContentSelection } from "@paged-media/client";

import { sameStream } from "./selection-ends";

/** An offset past the end of any text. */
const PAST_THE_END = 0x7fff_ffff;

/** Where the text `at` is in ends, or null when the text is gone. */
export function textEnd(
  client: Pick<CanvasClient, "caretNav">,
  at: Pick<ContentSelection, "storyId" | "cell">,
): Promise<number | null> {
  return client.caretNav(at.storyId, PAST_THE_END, "storyEnd", at.cell ?? null);
}

/** The caret after a step that changed `changed`: at its end when it is the
 *  text `held` is in, else null (the step says nothing about this caret). */
export function caretAfterStep(
  held: ContentSelection,
  changed: ContentSelection | null | undefined,
): ContentSelection | null {
  if (!changed || !sameStream(held, changed)) return null;
  return caretAt(held, changed.end);
}

function caretAt(held: ContentSelection, offset: number): ContentSelection {
  return { ...held, start: offset, end: offset, affinity: false };
}

/** `held` inside its text as it is now: itself when it is, a caret at the
 *  text's end when it stood past it, null when the text is gone. */
export async function selectionInText(
  client: Pick<CanvasClient, "caretNav">,
  held: ContentSelection,
): Promise<ContentSelection | null> {
  const end = await textEnd(client, held);
  if (end === null) return null;
  return held.end <= end ? held : caretAt(held, end);
}
