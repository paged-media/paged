/*
 * This file is part of paged (https://paged.media).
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

// Why a file was not imported (draw ADR 372). An importer that returns has
// imported: the host says "imported" then, and hears a failure only as a
// throw. The message is for the person; what the engine said is the cause,
// which the host keeps behind Details.

import { defineMessages, t } from "@paged-media/strings";

const M = defineMessages("draw.import", {
  unreadable: "the file is damaged, empty or not a drawing Paged can read",
  tooLarge: "the file is larger than {mb} MB",
  noPage: "there is no page to put it on",
  notTaken: "the document did not take the drawing",
  nothing: "there is nothing in it that Paged can draw",
  noBox: "it does not say how large it is (it has no bounding box)",
  noPdf: "Illustrator files are read by the PDF module, which is not loaded",
  aiWithoutPdf:
    "it was saved without PDF content; save it again in Illustrator with Create PDF Compatible File on",
  manyPages:
    "it has {count} pages; choose one with File > Import artwork > PDF or AI as vectors",
  leftDocument: "another document came on screen",
});

export type RefusalReason = keyof typeof M;

export class ImportRefusal extends Error {
  constructor(
    readonly reason: RefusalReason,
    cause?: unknown,
    vars: Record<string, string | number> = {},
  ) {
    super(t(M[reason], vars), cause === undefined ? undefined : { cause });
    this.name = "ImportRefusal";
  }
}
