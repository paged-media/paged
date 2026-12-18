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

// The export result's first detail line: which revision of which job the
// export checked ("Checked revision 48 · Press edition · All pages"), so
// the result names what its findings are about. With no revision known
// (an engine that does not echo one), no line: never "revision 0".

import type { Strings } from "@paged-media/strings";

import type { CheckRun } from "../../state/check-results";
import type { DocumentRevision } from "../../state/style-impact";
import { jobWords, pagesWords } from "../checks/check-words";
import { CHECK } from "../checks/messages";

export function checkedLine(
  strings: Pick<Strings, "t">,
  run: CheckRun,
  answered?: DocumentRevision | null,
): string | null {
  const revision = answered?.revision ?? run.at?.revision;
  if (revision === undefined) return null;
  return strings.t(CHECK.checkedLine, {
    revision,
    job: jobWords(run.job),
    pages: pagesWords(strings, run.job.range),
  });
}
