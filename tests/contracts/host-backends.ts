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

// What a headless host has only when it is handed one: the page doors, the
// shell doors and text navigation. They do nothing; they make the bundles
// register what they offer on such a host.

import type { ManifestConformanceOptions } from "@paged-media/plugin-sdk";

type Backends = Pick<ManifestConformanceOptions, "pages" | "shell" | "text">;

const shell: NonNullable<Backends["shell"]> = {
  openPanel: () => {},
  closePanel: () => {},
  pickFile: async () => [],
  saveFile: async () => false,
  enterEditContext: async () => false,
};

/** The backends each bundle's registrations wait on. */
export const BACKENDS: Readonly<Record<string, Backends>> = {
  // Export original (`shell.saveFile@1`).
  "media.paged.doc": { shell },
  // The picture as an application's document (`shell.enterEditContext@1`),
  // and Back to frame, offered only where a command can leave an edit
  // context (`shell.exitEditContext@1`, editor ADR 207's amendment: no row
  // that does nothing).
  "media.paged.image": {
    shell: { ...shell, exitEditContext: async () => false },
  },
  // The HTML page as an application's document (`shell.enterEditContext@1`).
  "media.paged.web": { shell },
  // The Slides and Notes panels (`viewport.pages@1`), Insert ▸ Shapes…
  // (`shell.openPanel@1`), Edit text (`viewport.revealText@2`) and Export
  // original (`shell.saveFile@1`).
  "media.paged.slide": {
    pages: {
      goToPage: () => false,
      activePage: () => null,
      onDidChangeActivePage: () => () => {},
    },
    shell,
    text: { revealText: () => false },
  },
};
