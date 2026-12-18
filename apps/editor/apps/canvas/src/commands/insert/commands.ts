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

// The `paged.insert.*` command contributions.

import type { CommandContribution, PagedEditor } from "@paged-media/shell";
import { commandNeeds } from "@paged-media/shell";
import type { PlaceDropPayload } from "@paged-media/shell";
import { t } from "@paged-media/strings";
import { M } from "./messages";
import {
  PAGED_INSERT_APPEND_PAGE,
  PAGED_INSERT_DELETE_PAGE,
  PAGED_INSERT_ELLIPSE,
  PAGED_INSERT_FACING_PAGES,
  PAGED_INSERT_GENERATE_IMAGE,
  PAGED_INSERT_LINE,
  PAGED_INSERT_NEW_PAGE,
  PAGED_INSERT_PLACE_IMAGE,
  PAGED_INSERT_RECTANGLE,
  PAGED_INSERT_TABLE,
  PAGED_INSERT_TEXT_FRAME,
} from "./ids";
import { insertApplies } from "./guards";
import { isPlaceDropPayload } from "./place-image";
import { deletePageApplies, facingOf } from "./pages";

/** The seven closures a host binds to the seven commands. Each
 *  receives the LIVE `PagedEditor` the registry materialises at
 *  invoke time — never captured state. */
export interface InsertCommandHandlers {
  textFrame: (paged: PagedEditor) => unknown | Promise<unknown>;
  rectangle: (paged: PagedEditor) => unknown | Promise<unknown>;
  ellipse: (paged: PagedEditor) => unknown | Promise<unknown>;
  line: (paged: PagedEditor) => unknown | Promise<unknown>;
  /** `{ rows, cols }` (Insert ▸ Table…); absent: the default size. */
  table: (paged: PagedEditor, payload?: unknown) => unknown | Promise<unknown>;
  /** `dropped`: a file dropped on the canvas and where (F-03). */
  placeImage: (
    paged: PagedEditor,
    dropped?: PlaceDropPayload,
  ) => unknown | Promise<unknown>;
  /** `{ prompt, aspect?, seed?, steps? }`: Generate Image into the
   *  selected frame or a new one (editor ADR 313). */
  generateImage: (
    paged: PagedEditor,
    payload?: unknown,
  ) => unknown | Promise<unknown>;
  /** Insert after the named page; `payload` is `{ count, master }`. */
  newPage: (
    paged: PagedEditor,
    payload?: unknown,
  ) => unknown | Promise<unknown>;
  /** Append after the last page; `payload` as `newPage`'s. */
  appendPage: (
    paged: PagedEditor,
    payload?: unknown,
  ) => unknown | Promise<unknown>;
  deletePage: (paged: PagedEditor) => unknown | Promise<unknown>;
  /** `facing` absent: toggle (engine ADR 1312). */
  facingPages: (
    paged: PagedEditor,
    facing?: boolean,
  ) => unknown | Promise<unknown>;
}

/** Build the insert command set. Same shape as `buildObjectCommands`
 *  so both register through one path in `CanvasAppIntegration`. */
export function buildInsertCommands(
  handlers: InsertCommandHandlers,
): CommandContribution[] {
  const cmd = (
    id: string,
    title: string,
    run: (paged: PagedEditor) => unknown | Promise<unknown>,
  ): CommandContribution => ({
    id,
    title,
    category: "Insert",
    when: insertApplies,
    applicability: commandNeeds("document", "outsideContext"),
    handler: (paged) => run(paged as PagedEditor),
  });
  return [
    cmd(PAGED_INSERT_TEXT_FRAME, t(M.insertTextFrame), handlers.textFrame),
    cmd(PAGED_INSERT_RECTANGLE, t(M.insertRectangle), handlers.rectangle),
    cmd(PAGED_INSERT_ELLIPSE, t(M.insertEllipse), handlers.ellipse),
    cmd(PAGED_INSERT_LINE, t(M.insertLine), handlers.line),
    {
      ...cmd(PAGED_INSERT_TABLE, t(M.insertTable), handlers.table),
      handler: (paged, payload) =>
        handlers.table(paged as PagedEditor, payload),
    },
    {
      ...cmd(PAGED_INSERT_DELETE_PAGE, t(M.deletePage), handlers.deletePage),
      // Direct Layout 18.18 — unavailable in a one-page document, and the
      // menu and palette say why.
      when: (state) => insertApplies(state) && deletePageApplies(state),
      applicability: (state) => {
        const needs = commandNeeds("document", "outsideContext")(state);
        if (needs.state !== "here" || deletePageApplies(state)) return needs;
        return { state: "disabled", reason: t(M.onlyPage) };
      },
    },
    {
      ...cmd(PAGED_INSERT_PLACE_IMAGE, t(M.placeImage), handlers.placeImage),
      handler: (paged, payload) =>
        handlers.placeImage(
          paged as PagedEditor,
          isPlaceDropPayload(payload) ? payload : undefined,
        ),
    },
    {
      ...cmd(
        PAGED_INSERT_GENERATE_IMAGE,
        t(M.generateImage),
        handlers.generateImage,
      ),
      handler: (paged, payload) =>
        handlers.generateImage(paged as PagedEditor, payload),
    },
    {
      ...cmd(PAGED_INSERT_NEW_PAGE, t(M.addPage), handlers.newPage),
      handler: (paged, payload) =>
        handlers.newPage(paged as PagedEditor, payload),
    },
    {
      ...cmd(PAGED_INSERT_APPEND_PAGE, t(M.appendPage), handlers.appendPage),
      handler: (paged, payload) =>
        handlers.appendPage(paged as PagedEditor, payload),
    },
    {
      ...cmd(PAGED_INSERT_FACING_PAGES, t(M.facingPages), handlers.facingPages),
      category: "Layout",
      handler: (paged, payload) =>
        handlers.facingPages(paged as PagedEditor, facingOf(payload)),
    },
  ];
}
