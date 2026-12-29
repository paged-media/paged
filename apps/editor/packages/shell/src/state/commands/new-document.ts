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

// Creating a document from the New document dialog's setup (editor ADR
// 1220). The engine makes the whole document (`newBlankDocument`): its pages,
// singly or as facing spreads (engine ADR 1307), with their margins, columns
// and bleed (engine ADR 1529), the one blank document of the editor, the
// command line and the servers. So the setup is how the document was made:
// there is nothing to undo, and it opens clean, "Not saved yet".

import type { PageSetup } from "@paged-media/client";

import { defineMessages, t } from "@paged-media/strings";

import type { CommandContribution } from "../../registries";
import type { NewDocumentSetup } from "../new-document-presets";

/** The command that opens the New document dialog. */
export const PAGED_FILE_NEW_DIALOG = "paged.file.newDialog";

/** The command that opens the open document's Publication setup (Direct
 *  Layout 18.05, 18.11, 19.04, 19.11; the editor registers it). The
 *  document's name in the breadcrumb opens it too. */
export const PAGED_FILE_PUBLICATION_SETUP = "paged.file.publicationSetup";

const M = defineMessages("shell.newDocument", {
  title: "New document…",
});

/** The engine's form of the dialog's setup: every page's margins, columns and
 *  bleed. The inside margin is the binding side, whichever hand the page is. */
export function pageSetupOf(setup: NewDocumentSetup): PageSetup {
  const { top, inside, bottom, outside } = setup.margins;
  const bleed = setup.bleedPt;
  return {
    margins: [top, inside, bottom, outside],
    columns: setup.columns,
    gutter: setup.gutterPt,
    ...(bleed > 0 ? { bleed: [bleed, bleed, bleed, bleed] } : {}),
  };
}

/** File ▸ New document… — opens the New document dialog (editor ADR
 *  1213). `paged.file.new` stays the quick path: a blank Letter page, or
 *  the setup its payload carries, with no dialog (scripts, embeds). */
export function buildNewDocumentDialogCommand(
  open: (paged: unknown) => void,
): CommandContribution {
  return {
    id: PAGED_FILE_NEW_DIALOG,
    title: t(M.title),
    category: "File",
    handler: (paged) => {
      open(paged);
    },
  };
}
