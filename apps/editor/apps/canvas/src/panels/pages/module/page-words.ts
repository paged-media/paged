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

// The Pages module's strings with the word for a page filled in: "page",
// or what the open document calls its pages (extensions ADR 1111: a deck's
// are slides). A message takes it as {page} and {pages} inside a sentence
// and as {Page} and {Pages} where it starts one.

import { capitalise, useDeclaredPageNoun } from "@paged-media/shell";
import { useStrings, type Strings } from "@paged-media/strings";

import { M } from "./messages";

export function usePageStrings(): Strings {
  const strings = useStrings();
  const noun = useDeclaredPageNoun();
  const page = noun?.one ?? strings.t(M.page);
  const pages = noun?.other ?? strings.t(M.pages);
  const words = {
    page,
    pages,
    Page: capitalise(page),
    Pages: capitalise(pages),
  };
  return {
    ...strings,
    t: (message, params) => strings.t(message, { ...words, ...params }),
  };
}
