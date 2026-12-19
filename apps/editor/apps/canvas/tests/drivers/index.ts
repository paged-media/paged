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

// The Direct Layout drivers (plan W0.4): shell-agnostic, by role,
// accessible name and `data-dl-id` only (scope.ts says why).
//
//   import { menus, panels, bar, rail, dialogs, documents } from "../../drivers";
//   await documents.open(page, documents.FIELDWORK);
//   await menus.run(page, ["Type", "Paragraph styles…"]);
//   await panels.open(page, "Swatches");

export * as bar from "./bar";
export * as dialogs from "./dialogs";
export * as docks from "./docks";
export * as documents from "./documents";
export * as matrix from "./matrix";
export * as menus from "./menus";
export * as panels from "./panels";
export * as rail from "./rail";
export * as save from "./save";
export * as workspace from "./workspace";
export {
  cockpit,
  expectShell,
  failsOnDirect,
  legacyOnly,
  shell,
  type Shell,
} from "./shell";
export {
  chromeNames,
  dlId,
  editorScope,
  type ChromeNames,
  type EditorScope,
  type Target,
} from "./scope";
