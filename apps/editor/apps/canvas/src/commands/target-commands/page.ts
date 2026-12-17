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

// The page's commands (Direct Layout MN-3, the brief's 08.17) and the
// Document map's lenses. A page command takes `{ pageId }` (the page under
// the pointer, which the context menu resolves) and acts on the current
// page without one.
//
//   Apply master…        the typed Apply master command's dialog, the page
//                        filled in: the user picks the master.
//   Add page after       a fresh page after the page (Layout ▸ Add page's
//                        write).
//   Comment on page      the Comments panel on the page, its field focused.
//   Document map: Headings / Objects   the Document map on its Structure /
//                        Layers lens.

import {
  type CommandApplicability,
  type CommandContribution,
  type PagedEditor,
} from "@paged-media/shell";
import { formatAddress } from "@paged-media/plugin-sdk";
import { t } from "@paged-media/strings";

import { openCoreCommand } from "../core-command-dialog";
import { addPageAfter } from "../insert";
import { currentPageTarget } from "../insert/geometry";
import { requestComment } from "../../panels/review/comment-request";
import { setDocumentMapLens } from "../../panels/pages/document-map-lens";
import type { LensId } from "../../panels/pages/page-lenses";
import { M } from "./messages";
import type { TargetCommandDeps } from "./deps";
import { COMMENTS_PANEL } from "./text";
import {
  HERE,
  asContributions,
  needs,
  panelApplicability,
  showPanel,
} from "./live";

export const PAGE_COMMAND_IDS = {
  applyMaster: "paged.page.applyMaster",
  addPageAfter: "paged.page.addPageAfter",
  commentOnPage: "paged.comments.commentOnPage",
  documentMapHeadings: "paged.documentMap.headings",
  documentMapObjects: "paged.documentMap.objects",
} as const;

const DOCUMENT_MAP_PANEL = "paged.document-map";

/** The `{ pageId }` payload's page, or null. */
export function pageOfPayload(payload: unknown): string | null {
  if (typeof payload !== "object" || payload === null) return null;
  const id = (payload as { pageId?: unknown }).pageId;
  return typeof id === "string" && id !== "" ? id : null;
}

/** The page a page command acts on: the payload's, else the current one. */
function targetPage(paged: PagedEditor, payload: unknown): string | null {
  return pageOfPayload(payload) ?? currentPageTarget(paged)?.pageId ?? null;
}

export function buildPageCommands(
  deps: TargetCommandDeps,
): CommandContribution[] {
  const inPanel =
    (panelId: string) =>
    (state: unknown): CommandApplicability =>
      needs(state, "document") ?? panelApplicability(state, panelId) ?? HERE;
  const lens = (id: LensId) => async (paged: PagedEditor) => {
    setDocumentMapLens(paged.scope, id);
    await showPanel(paged, DOCUMENT_MAP_PANEL);
  };
  return asContributions([
    {
      id: PAGE_COMMAND_IDS.applyMaster,
      title: t(M.applyMaster),
      category: "Layout",
      applicability: (state: unknown) =>
        needs(state, "document", "outsideContext") ?? HERE,
      handler: (paged: PagedEditor, payload?: unknown) => {
        const page = targetPage(paged, payload);
        if (!page) {
          deps.report("error", t(M.needsPage));
          return;
        }
        openCoreCommand(paged.scope, "applyMasterToPage", {
          page: formatAddress({ kind: "page", id: page }),
        });
      },
    },
    {
      id: PAGE_COMMAND_IDS.addPageAfter,
      title: t(M.addPageAfter),
      category: "Layout",
      applicability: (state: unknown) =>
        needs(state, "document", "outsideContext") ?? HERE,
      handler: async (paged: PagedEditor, payload?: unknown) => {
        deps.clear();
        return addPageAfter(
          paged,
          (severity, message) => deps.report(severity, message),
          pageOfPayload(payload),
        );
      },
    },
    {
      id: PAGE_COMMAND_IDS.commentOnPage,
      title: t(M.commentOnPage),
      category: "Review",
      applicability: inPanel(COMMENTS_PANEL),
      handler: async (paged: PagedEditor, payload?: unknown) => {
        const page = targetPage(paged, payload);
        if (!page) {
          deps.report("error", t(M.needsPage));
          return;
        }
        requestComment(
          paged.scope,
          { kind: "page", page },
          {
            elements: paged.selection.elementSelection,
            content: paged.contentSelection.contentSelection,
          },
        );
        await showPanel(paged, COMMENTS_PANEL);
      },
    },
    {
      id: PAGE_COMMAND_IDS.documentMapHeadings,
      title: t(M.documentMapHeadings),
      category: "View",
      applicability: inPanel(DOCUMENT_MAP_PANEL),
      handler: lens("structure"),
    },
    {
      id: PAGE_COMMAND_IDS.documentMapObjects,
      title: t(M.documentMapObjects),
      category: "View",
      applicability: inPanel(DOCUMENT_MAP_PANEL),
      handler: lens("layers"),
    },
  ]);
}
