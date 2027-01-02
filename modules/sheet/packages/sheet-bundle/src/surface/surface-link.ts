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

// What the parts of a sheet's surface share: the session's operations they
// use, and the text field the bar hands the keys back to.

import { useMemo, useSyncExternalStore, type ComponentType } from "react";
import type {
  BundleHost,
  FrameSurfaceProps,
  NumericFieldProps,
} from "@paged-media/plugin-api";

import type { GridScene } from "../../../sheet-host-model/src";
import type { WorkbookSession } from "../session";
import type { DataToolsApi } from "../data-tools";
import type { WorksheetObjects } from "../worksheet-objects";

/** The operations the surface needs from the session. */
export type FrameSurfaceSession = Pick<
  WorkbookSession,
  | "attachFrameSurface"
  | "pasteSpecialOpen"
  | "closePasteSpecial"
  | "pasteAtSelection"
  | "frameView"
  | "setFrameSheet"
  | "documentTextDefault"
  | "documentSwatchColors"
  | "documentStyleChoices"
  | "applyDocumentSwatch"
  | "styleAtTarget"
  | "setStyle"
  | "documentStyleRevision"
  | "documentStyleLooks"
  | "setFrameViewLock"
  | "pointerDownInFrame"
  | "pointerMoveInFrame"
  | "grabAt"
  | "selectionAreas"
  | "pageWindowsOnLeave"
  | "publicationPreview"
  | "scrollInFrame"
  | "pointerUpInFrame"
  | "wheelInFrame"
  | "handleGridKey"
  | "isCellEditing"
  | "cellEditState"
  | "beginCellEdit"
  | "setCellEditText"
  | "commitCellEdit"
  | "cancelCellEdit"
  | "onDidChange"
  | "activeCell"
  | "selectCell"
  | "extendSelection"
  | "selectionStats"
  | "cellInputAt"
  | "functionList"
  | "sheets"
  | "state"
  | "undoCellEdit"
  | "startCellComment"
  | "cellComments"
  | "showWorksheet"
  | "worksheetView"
  | "worksheetCells"
  | "worksheetPicture"
  | "gridView"
  | keyof WorksheetObjects
  | "autoFit"
  | "sizeTracks"
  | keyof DataToolsApi
>;

/** What draws the cells gets this, and draws what is on them with them. */
export interface CellsProps {
  session: FrameSurfaceSession;
  scene: GridScene;
  /** The heading strips, pt. */
  headW: number;
  headH: number;
  /** The surface, headings included, pt, and CSS pixels for each. */
  widthPt: number;
  heightPt: number;
  pxPerPt: number;
  presentation: FrameSurfaceProps["presentation"];
  frameBoxPt: FrameSurfaceProps["frameBoxPt"];
  /** The cell being typed into. */
  edit: ReturnType<FrameSurfaceSession["cellEditState"]>;
  /** The line a resize follows. */
  guide: { axis: "col" | "row"; at: number } | null;
  circles: ReturnType<FrameSurfaceSession["invalidCircles"]>;
  filter: ReturnType<FrameSurfaceSession["filterButtons"]>;
}

/** The cell editor's text, as the painter draws cell text. */
export const EDITOR_FONT_PT = 10;

/** The session state the surface and its bar draw, re-read on every change. */
export function useSessionView<T>(
  session: FrameSurfaceSession,
  read: () => T,
): T {
  // A JSON snapshot: equal state reads as the same string, so React only
  // re-renders when what is shown changed.
  const json = useSyncExternalStore(
    (onChange) => {
      const sub = session.onDidChange(() => onChange());
      return () => sub.dispose();
    },
    () => JSON.stringify(read() ?? null),
  );
  return useMemo(() => JSON.parse(json) as T, [json]);
}

/** What the surface and its bar share: the session, and the surface's text
 *  field so the bar can hand focus back to the grid. */
export interface SurfaceLink {
  session: FrameSurfaceSession;
  /** The host's numeric field (editor ADR 1216) for the bar's cards. */
  NumericField: ComponentType<NumericFieldProps>;
  /** Opens the canvas the engine draws the cells on. */
  viewSurface: BundleHost["contribute"]["viewSurface"];
}

/** What takes each surface's keys, by link (so the bar can focus it): its text
 *  field, or a chart sheet. */
export const editors = new WeakMap<SurfaceLink, HTMLElement>();

/** Ctrl and a click is the other button there. */
export const IS_MAC =
  typeof navigator !== "undefined" &&
  /Mac|iP(hone|ad)/.test(navigator.platform);

/** The header text of the column the filter menu is open on. */
export function filterHeaderText(session: FrameSurfaceSession): string {
  const card = session.dataCard();
  const fb = session.filterButtons();
  if (card?.kind !== "filter" || !fb) return "";
  return session.cellInputAt(fb.row, card.col);
}
