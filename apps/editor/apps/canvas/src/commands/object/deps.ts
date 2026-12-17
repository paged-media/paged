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

// What the object verbs need from the app.

import type { CanvasClient, ElementId } from "@paged-media/client";

/** How a command reports back to the user. `info` is a fact about the
 *  edit that DID apply (the within-layer limit); `error` is the
 *  engine's own sentence for one that did not. */
export type ObjectReport = (
  severity: "error" | "info",
  message: string,
) => void;

/** Everything the object verbs need from the app. Supplied by
 *  `CanvasAppIntegration`, which owns the live client + selection. */
export interface ObjectCommandDeps {
  client: Pick<
    CanvasClient,
    | "mutate"
    | "sceneTree"
    | "setElementSelection"
    | "elementGeometry"
    | "layers"
    | "elementProperties"
  >;
  /** The page in view (the viewport's centre), for the "on spread"
   *  verbs when nothing is selected. Absent: only the selection's spread. */
  pageInView?: () => string | null;
  /** The LIVE element selection (read through a ref, never captured). */
  getSelection: () => readonly ElementId[];
  /** Replace the selection — worker first, then the main-thread mirror
   *  and the geometry the overlays key on (the `tree-panel` chain). */
  setSelection: (ids: ElementId[]) => Promise<void>;
  report: ObjectReport;
  /**
   * ADR 024 — the edit context the user is inside, or `null` at the
   * document root.
   *
   * These seven verbs are DOCUMENT-STRUCTURE operations: they reorder
   * and group PAGE ITEMS. Inside a plugin content type there are no
   * page items to arrange — the content is a raster stack, a grid, a
   * DOM — and the host element selection is the FRAME the user entered.
   * So every one of them read that frame and silently reordered or
   * grouped it in the document while the user believed they were
   * editing what was inside it. Ungroup was the destructive one.
   */
  activeEditContext: () => { type: string } | null;
  /**
   * Re-read the geometry the selection chrome is drawn from.
   *
   * The selection mirror caches each element's bounds + transform and
   * refreshes them only on the click, marquee and gesture-commit paths
   * — so after a move that arrives as a plain mutation the handles
   * would stay where the object used to be. A separate door from
   * `setSelection` because a nudge must not CHANGE the selection: a
   * selected group is drawn through its leaves, and re-selecting the
   * group id would ask for geometry a group does not have.
   */
  refreshSelectionGeometry: () => Promise<void>;
}
