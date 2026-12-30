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

// CSS custom properties as a view over a source's CSS (web-render's
// `css_vars.rs`): a scan of its `--name: value` declarations, and a write
// that replaces one value and leaves every other character as it was.

import { ask } from "./rust";

/** One `--name: value` declaration in a css text. */
export interface CssVarDeclaration {
  /** The property name, `--` included (`--brand`). */
  name: string;
  /** The value as written, trimmed, without a trailing `!important`. */
  value: string;
  /** `[start, end)` of `value` in the css text (UTF-16 offsets). */
  start: number;
  end: number;
  /** Whether the declaration carries `!important`. */
  important: boolean;
  /** The preludes of the enclosing blocks, outermost first
   *  (`["@media print", ":root"]`), each trimmed. */
  context: string[];
}

/** Whether `name` is a custom property's (`--` + letters, digits, `_`, `-`). */
export function isCssVarName(name: string): boolean {
  return ask("isCssVarName", name);
}

/** Every custom property declaration in `css`, in source order. */
export function scanCssVars(css: string): CssVarDeclaration[] {
  return ask("cssVars", css);
}

/** Why `value` cannot stand as a declaration's value, or null. */
export function cssVarValueProblem(value: string): string | null {
  return ask("cssVarProblem", value);
}

/** The css with `name`'s FIRST declaration set to `value`; a name the css
 *  does not declare is added as a `:root` rule. Answers the reason instead
 *  when the name or value cannot stand there. */
export function setCssVar(
  css: string,
  name: string,
  value: string,
): { css: string } | { refused: string } {
  return ask("setCssVar", css, name, value);
}
