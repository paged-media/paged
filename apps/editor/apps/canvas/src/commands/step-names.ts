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

// The names of undo steps no command title says (Edit > Undo, the History
// panel): a write of several parts carries one of them, or its command's
// own title (engine ADR 1030, amendment). A single property write needs
// none; the engine names it, and `panels/review/history-steps.ts` puts
// that in the editor's language.

import { defineMessages } from "@paged-media/strings";

export const STEP = defineMessages("app.stepNames", {
  align: "Align",
  distribute: "Distribute",
  transformEach: "Transform each",
  move: "Move",
  duplicate: "Duplicate",
  scale: "Scale",
  rotate: "Rotate",
  resize: "Resize",
  reflect: "Reflect",
  transformAgain: "Transform again",
  corners: "Change corners",
  shape: "Change shape",
  editPath: "Edit path",
  placePicture: "Place picture",
  formatText: "Format text",
  replace: "Replace",
  replaceAll: "Replace all",
  addColors: "Add colors",
  saveColorGroup: "Save color group",
  templateField: "Change template field",
  moveToLayer: "Move to layer",
  cellEdges: "Change cell edges",
});
