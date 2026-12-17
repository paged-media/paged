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

// The words of the Direct Layout's Focus workspace options (the brief's
// 07.12). German in packages/shell/locales/de.json.

import { defineMessages } from "@paged-media/strings";

export const FOCUS = defineMessages("shell.directLayout.focus", {
  options: "Focus workspace options…",
  title: "Focus workspace",
  visible: "Visible while focused",
  contextToolbar: "Context toolbar",
  toolRail: "Left tools",
  docks: "Panel docks",
  shelf: "Page and zoom controls",
  independent: "Not changed by Focus",
  preview: "Preview",
  simulatePrint: "Simulate print",
  on: "On",
  off: "Off",
  returnTo: "Return to Direct Layout",
  note: "The return control stays visible. Your saved workspace keeps its arrangement.",
  cancel: "Cancel",
  enter: "Enter focus",
});

defineMessages("menu", {
  "Focus workspace options…": "Focus workspace options…",
});
