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

// Into the text of a placeholder or a text box without the pointer (slide ADR
// 730): PowerPoint's Enter on a selected shape, which selects its text, and
// the title a new presentation begins in.

import type {
  BundleHost,
  ElementId,
  TextSelection,
} from "@paged-media/plugin-api";

import type { ImportReport } from "./engine.js";

/** The empty title of a deck's first slide, as its frame's id. */
export function titleFrame(report: ImportReport): string | null {
  const title = report.slides[0]?.items.find(
    (i) => i.kind === "textFrame" && i.placeholder?.[0] === "title",
  );
  return title?.id ?? null;
}

/** All the text of `frame`; null when it has none of its own. */
export async function frameText(
  host: BundleHost,
  frame: ElementId,
): Promise<TextSelection | null> {
  const [geometry] = await host.document.elementGeometry([frame]);
  const storyId = geometry?.storyId;
  if (!storyId) return null;
  const story = await host.document.storyContent(storyId);
  const length = (story?.paragraphs ?? []).reduce(
    (n, p) => n + p.runs.reduce((m, r) => m + [...r.text].length, 0) + 1,
    -1,
  );
  const all = { storyId, start: 0, end: Math.max(0, length) };
  // The engine counts the text's place in bytes.
  return all.end > 0 && host.supports("text.contentRange@1")
    ? host.text.contentRange(all)
    : { ...all, end: 0 };
}

/** The one text frame that is selected while no caret is in a text. */
export function selectedTextFrame(host: BundleHost): ElementId | null {
  const selected = host.selection.get();
  const typing =
    host.supports("text.selection@1") && host.text.selection() !== null;
  const [frame] = selected;
  return !typing && selected.length === 1 && frame?.kind === "textFrame"
    ? frame
    : null;
}

/** Select the text of the selected frame, where the slide stands: what is
 *  typed next replaces it. An empty placeholder gets the caret. */
export async function editSelectedText(host: BundleHost): Promise<boolean> {
  const frame = selectedTextFrame(host);
  const text = frame && (await frameText(host, frame));
  return text ? host.viewport.revealText(text, { move: false }) : false;
}
