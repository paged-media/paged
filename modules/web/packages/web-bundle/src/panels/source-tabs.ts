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

// The Web source panel's four tabs (Direct Layout 27.01): Code (HTML, CSS,
// tags, element inspection), Inputs (sample data, variables, bound values),
// Layout (media and overflow, the thread) and Check (the browser preview,
// diagnostics, the last saved rendering). Pure.

import { SOURCE_TEXT as S } from "./source-text";

export type SourceTab = "code" | "inputs" | "layout" | "check";

export const SOURCE_TABS: readonly SourceTab[] = [
  "code",
  "inputs",
  "layout",
  "check",
];

export const SOURCE_TAB_LABEL: Record<SourceTab, string> = {
  code: S.tabCode,
  inputs: S.tabInputs,
  layout: S.tabLayout,
  check: S.tabCheck,
};

/** How many rules a style sheet holds at its top level (an `@media` block
 *  is one); comments and strings are skipped. */
export function cssRuleCount(css: string): number {
  let depth = 0;
  let rules = 0;
  for (let i = 0; i < css.length; i++) {
    const c = css[i]!;
    if (c === "/" && css[i + 1] === "*") {
      const end = css.indexOf("*/", i + 2);
      i = end < 0 ? css.length : end + 1;
    } else if (c === '"' || c === "'") {
      let j = i + 1;
      while (j < css.length && css[j] !== c) j += css[j] === "\\" ? 2 : 1;
      i = j;
    } else if (c === "{") depth += 1;
    else if (c === "}" && depth > 0) {
      depth -= 1;
      if (depth === 0) rules += 1;
    }
  }
  return rules;
}
