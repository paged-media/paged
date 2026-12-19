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

// What the target-typed commands need of the app beyond the live editor
// handle their handlers receive (Direct Layout MN-3).

import type { ElementId, Role } from "@paged-media/client";
import type { OperationReport } from "@paged-media/shell";

import type { TableCellTarget } from "./table";

export type TargetReport = (
  severity: "error" | "warning" | "info",
  message: string,
) => void;

export interface TargetCommandDeps {
  /** Say a refusal where the user sees it (the Problems panel). */
  report: TargetReport;
  /** Clear the last run's report (every run starts from a clean slate). */
  clear(): void;
  /** The session's role now: who may author a template. */
  role(): Role;
  /** An element's object-model address (`rectangle:u12`). */
  addressOf(id: ElementId): string;
  /** The Table panel's selected cell, when no caret is in one. */
  tableCell?(): TableCellTarget | null;
  /** Select a table cell, as a click on it with the Selection tool does;
   *  with `focus`, the range from it to that far corner, as a Shift-click
   *  there then does (Direct Layout 09.22). */
  selectTableCell?(
    cell: TableCellTarget,
    focus?: { row: number; col: number },
  ): void;
  /** Pick a new picture for a frame (File ▸ Place's picker, then relink). */
  replacePicture?(paged: unknown, frameSelfId: string): Promise<void>;
  /** Say a refusal as this editor's operation feedback (a toast, and a
   *  row in Activity and errors with its remedy and Retry; Direct Layout
   *  22.15). Without it a refusal goes to `report`. */
  refuse?(report: OperationReport): void;
}
