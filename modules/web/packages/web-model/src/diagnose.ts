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

// What a source's HTML says about itself before anything is laid out
// (web-render's `lint.rs`): scripts and event handlers, which never run in a
// web frame, and tags that do not balance. The engine's own findings come
// with a render.

import { ask } from "./rust";

export interface WebDiagnostic {
  severity: "error" | "warning" | "info";
  message: string;
  source?: string;
  line?: number;
  /** 1-based column of the tag the finding is about, on `line`. */
  column?: number;
  /** The tag's length in characters, from `column`. */
  length?: number;
  /** What was found and what it is about, for who says it in another
   *  language than `message`. */
  code?: string;
  values?: Readonly<Record<string, string>>;
}

/** The findings in an HTML fragment, each at its tag. */
export function diagnoseHtml(html: string): WebDiagnostic[] {
  return ask("htmlFindings", html);
}
