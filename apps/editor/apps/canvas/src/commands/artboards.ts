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

// The artboards of a drawing (engine ADR 1011, draw ADR 385): add, duplicate,
// delete and order them. The Artboards panel's buttons, the menus and the
// palette run these; where a board lies is the Artboard tool's and the
// panel's. They act on the board that is selected, else on the one in view;
// a new one comes after the board selected, else after the last.

import type { Mutation } from "@paged-media/client";
import {
  finishToolWork,
  scopeOf,
  type CommandContribution,
  type PagedEditor,
} from "@paged-media/shell";
import { artboardSelectionOf } from "@paged-media/tools";
import { defineMessages, t } from "@paged-media/strings";

import { openBoardExport } from "../asset-export/boards-host";
import { problemsOf } from "../panels/review/problems-store";
import { pageDoorsOf } from "../plugins/plugin-pages";
import { currentPageTarget } from "./insert/geometry";
import { refusalOf } from "./object/report";

export const M = defineMessages("app.artboards", {
  defaultName: "Artboard {n}",
  add: "New artboard",
  duplicate: "Duplicate artboard",
  delete: "Delete artboard",
  earlier: "Move artboard earlier",
  later: "Move artboard later",
  export: "Export artboards…",
  refused: "{action}: {reason}",
});

/** The command of each verb. */
export const ARTBOARD_COMMANDS = {
  add: "paged.artboard.add",
  duplicate: "paged.artboard.duplicate",
  delete: "paged.artboard.delete",
  earlier: "paged.artboard.moveEarlier",
  later: "paged.artboard.moveLater",
} as const;
export type ArtboardVerb = keyof typeof ARTBOARD_COMMANDS;
export const PAGED_ARTBOARD_EXPORT = "paged.artboard.export";

type State = Pick<PagedEditor, "client" | "document" | "camera">;

const boardsOf = (paged: State): readonly string[] =>
  (paged.document.handle?.pageIds ?? []).map(String);

function selectedBoard(paged: State): string | null {
  const selected = artboardSelectionOf(paged.client).get();
  return selected && boardsOf(paged).includes(selected) ? selected : null;
}

/** The board the verbs act on: the one selected, else the one in view. */
export const artboardTarget = (paged: State): string | null =>
  selectedBoard(paged) ??
  currentPageTarget(paged as PagedEditor)?.pageId ??
  null;

/** What a verb does, or null when there is nothing to do. */
function mutationOf(paged: State, verb: ArtboardVerb): Mutation | null {
  const ids = boardsOf(paged);
  if (verb === "add")
    return {
      op: "addArtboard",
      args: { after: selectedBoard(paged) ?? ids.at(-1) },
    };
  const board = artboardTarget(paged);
  if (board === null) return null;
  const at = ids.indexOf(board);
  switch (verb) {
    case "duplicate":
      return { op: "duplicatePage", args: { page: board } };
    case "delete":
      return ids.length > 1
        ? { op: "deletePage", args: { pageId: board } }
        : null;
    case "earlier":
      return at > 0
        ? {
            op: "orderArtboard",
            args: { page: board, after: ids[at - 2] ?? null },
          }
        : null;
    case "later":
      return at >= 0 && at < ids.length - 1
        ? { op: "orderArtboard", args: { page: board, after: ids[at + 1] } }
        : null;
  }
}

/** What a refused verb says, in the Problems list; the next one clears it. */
function report(paged: PagedEditor, message: string | null): void {
  problemsOf(scopeOf(paged)).publish(
    "paged.artboard",
    "artboard",
    message ? [{ severity: "error", message, source: "artboard" }] : [],
  );
}

/** Run `verb` on the board it acts on: one undo step. A board it makes is
 *  selected and shown. */
async function runArtboardVerb(
  paged: PagedEditor,
  verb: ArtboardVerb,
): Promise<boolean> {
  const mutation = mutationOf(paged, verb);
  if (!mutation) return false;
  const reply = await paged.client.mutate(mutation);
  const refusal = refusalOf(reply);
  if (refusal !== null) {
    report(paged, t(M.refused, { action: t(M[verb]), reason: refusal }));
    return false;
  }
  report(paged, null);
  const selection = artboardSelectionOf(paged.client);
  const made =
    reply.kind === "mutationApplied" ? reply.payload.createdPages?.[0] : null;
  if (made) {
    selection.set(made);
    await pageDoorsOf(scopeOf(paged)).pages.goToPage(made, "page");
  } else if (verb === "delete") selection.set(null);
  return true;
}

export function buildArtboardCommands(): CommandContribution[] {
  const command = (verb: ArtboardVerb): CommandContribution => ({
    id: ARTBOARD_COMMANDS[verb],
    get title() {
      return t(M[verb]);
    },
    category: "Object",
    when: (state) => {
      const paged = state as PagedEditor | null;
      if (!paged?.document?.handle || paged.editContext) return false;
      return mutationOf(paged, verb) !== null;
    },
    handler: async (paged) => {
      await runArtboardVerb(paged as PagedEditor, verb);
    },
  });
  return [
    command("add"),
    command("duplicate"),
    command("delete"),
    command("earlier"),
    command("later"),
    {
      id: PAGED_ARTBOARD_EXPORT,
      get title() {
        return t(M.export);
      },
      keywords: "pdf svg png",
      category: "File",
      when: (state) =>
        ((state as PagedEditor | null)?.document?.handle?.pageCount ?? 0) > 0,
      // A path still being drawn is in the files too.
      handler: async (paged) => {
        const scope = scopeOf(paged as PagedEditor);
        if (await finishToolWork(scope)) openBoardExport(scope);
      },
    },
  ];
}
