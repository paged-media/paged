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

// CREATE OUTLINES (Type): the engine's `createOutlines` (engine ADR 1550)
// makes paths of the glyphs it draws, one compound path per colour, and takes
// the text frame away, in one undo step. All of the text or none (draw
// ADR 373): text that does not fit, that runs on into another frame or whose
// letters have a stroke or a gradient stays text, and the command says why.

import type {
  BundleHost,
  Disposable,
  ElementId,
} from "@paged-media/plugin-api";

import { registerCommand } from "../command-registry";
import { draw, idle, noneIsA, sayRefused } from "./drawing";
import { refusalText } from "@paged-media/panel-kit";
import { defineMessages, t } from "@paged-media/strings";
import { hostHere } from "../open-document";

/** Command titles, message keys `registerCommand` reads in the editor's locale. */
const M = defineMessages("draw.createOutlines", {
  title: "Type: Create outlines",
  doing: "convert the text to outlines",
  overset: "some of it does not fit its frame",
  thread: "it runs on into frames that are not selected",
  skipped:
    "{count, plural, one {# letter has a stroke or a gradient} other {# letters have a stroke or a gradient}}",
});

/** The engine's reason, in the reader's language where it is one of those
 *  the text itself gives. */
function reasonOf(why: string): string {
  if (why.includes("does not fit its frame")) return t(M.overset);
  if (why.includes("runs on into frames")) return t(M.thread);
  const letters = /(\d+) letters? ha(?:s|ve) a stroke/.exec(why);
  return letters
    ? t(M.skipped, { count: Number(letters[1]) })
    : refusalText(why);
}

export const CREATE_OUTLINES_COMMAND_ID =
  "media.paged.draw.command.createOutlines";

/** Every create-outlines command id (the activate / manifest assertions). */
export const CREATE_OUTLINES_COMMAND_IDS = [CREATE_OUTLINES_COMMAND_ID];

/** Convert the selected text frames; the ids of the converted frames. */
export async function applyCreateOutlines(
  host: BundleHost,
): Promise<ElementId[]> {
  host = hostHere(host);
  const items = host.selection.get().filter((id) => id.kind === "textFrame");
  if (items.length === 0) {
    idle(host, CREATE_OUTLINES_COMMAND_ID, noneIsA("a text frame"));
    return [];
  }
  const r = await draw(host, { op: "createOutlines", args: { items } });
  if (r.done) return items;
  const label = CREATE_OUTLINES_COMMAND_ID;
  sayRefused(host, label, t(M.doing), r.why, reasonOf(r.why));
  return [];
}

export function contributeCreateOutlinesCommands(host: BundleHost): Disposable {
  const sub = registerCommand(host, {
    id: CREATE_OUTLINES_COMMAND_ID,
    title: M.title,
    category: "Type",
    handler: () => applyCreateOutlines(host),
  });
  return { dispose: () => sub.dispose() };
}
