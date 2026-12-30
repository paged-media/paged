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

// Demo: the viewer. A real publication, its pages and nothing to change
// (profile `viewer`, role viewer). It comes from the sample catalogue on
// modules.paged.media; a page that cannot read that shows the photobook.

import { createEditor, isEditorError, type EditorHandle } from "../embed";
import { demoPage } from "./page";
import { photobook } from "./templates";

const page = demoPage({
  title: "Viewer",
  intro:
    "Proofing inside a review workflow: the document as it prints, read-only.",
});
page.status("opening the publication…");
let editor: EditorHandle;
try {
  editor = await createEditor(page.stage, {
    profile: "viewer",
    sample: "gaggenau",
  });
} catch (error) {
  if (!isEditorError(error) || error.code !== "unknownSample") throw error;
  editor = await createEditor(page.stage, { profile: "viewer" });
  await photobook(editor);
  await editor.setRole("viewer");
}
page.status("ready");
