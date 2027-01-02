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

// What one page of the open document is called (editor ADR 1269): an
// artboard by its own name, where it has one, and by the document's noun and
// its number where it has none.

import { artboardNameOf } from "@paged-media/helpers";

import { useCollection } from "../catalog/use-collection";
import { useDeclaredPageNoun, type PageNoun } from "./page-noun";

export interface PageWords {
  /** Null: pages. */
  noun: PageNoun | null;
  nameOf(pageId: string): string | null;
}

type NamedPage = { selfId: string } & Parameters<typeof artboardNameOf>[0];

export function usePageWords(): PageWords {
  const noun = useDeclaredPageNoun();
  const pages = useCollection<NamedPage>("pages");
  return {
    noun,
    nameOf(pageId) {
      const page = pages?.find((p) => p.selfId === pageId);
      return page ? artboardNameOf(page) : null;
    },
  };
}
