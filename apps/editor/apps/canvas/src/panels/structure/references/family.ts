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

// The References family (Direct Layout 20.02–20.04): Bookmarks,
// Cross-references and Hyperlinks stay three panels, each with its id and
// its Window row, and carry one tab row over them (`FamilyTabs`). Reading
// order (the Articles panel, 20.01) is not a member: it orders page items,
// not places in the text.

import { defineMessages } from "@paged-media/strings";

import type { PanelFamily } from "../../panel-family";

const M = defineMessages("app.referencesFamily", {
  row: "References",
  bookmarks: "Bookmarks",
  crossReferences: "Cross-references",
  hyperlinks: "Hyperlinks",
});

/** The members' panel ids. */
export const REFERENCE_PANELS = {
  bookmarks: "paged.bookmarks",
  crossReferences: "paged.cross-references",
  hyperlinks: "paged.hyperlinks",
} as const;

export const REFERENCES_FAMILY: PanelFamily = {
  id: "references",
  label: M.row,
  members: [
    { panel: REFERENCE_PANELS.bookmarks, label: M.bookmarks },
    { panel: REFERENCE_PANELS.crossReferences, label: M.crossReferences },
    { panel: REFERENCE_PANELS.hyperlinks, label: M.hyperlinks },
  ],
};
