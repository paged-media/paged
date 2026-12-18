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

// The words of the panel-hide shortcut (ADR 1201 D-03, amendment of
// 2026-12-17). German in packages/shell/locales/de.json.

import { defineMessages } from "@paged-media/strings";

export const CHORD = defineMessages("shell.chromeChord", {
  command: "Panel-hide shortcut…",
  title: "Panel-hide shortcut",
  explain:
    "Hides the panels and the tools. {keys} always works: the host keeps it.",
  yours: "Your shortcut",
  press: "Press a shortcut",
  none: "None",
  malformed: "That is not a shortcut.",
  unmodified: "Add Cmd, Ctrl or Alt: a key alone would type.",
  reserved: "The host keeps this shortcut.",
  browser: "The browser keeps this shortcut.",
  taken: "{command} already uses this shortcut.",
  defaultOnly: "Use the default only",
  cancel: "Cancel",
  save: "Save",
});

defineMessages("menu", {
  "Panel-hide shortcut…": "Panel-hide shortcut…",
});
