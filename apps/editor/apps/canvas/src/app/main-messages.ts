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

import { defineMessages } from "@paged-media/strings";

// The app's own words (`app.main`): the file commands' failures, the
// Ask Claude command and the start-up notices.
export const M = defineMessages("app.main", {
  openPdf: "Open PDF",
  saveAsIdml: "Export IDML copy",
  savePaged: "Save (.paged)",
  fileFailed: "{what} failed — {message}",
  saveFailed:
    "The document could not be saved: {message}. It is still open, and your changes are kept.",
  askClaude: "Ask Claude",
  defaultFontUnavailable:
    "The default font is unavailable — text in documents with missing " +
    "fonts will not render.",
  initialising: "Starting the editor…",
});
