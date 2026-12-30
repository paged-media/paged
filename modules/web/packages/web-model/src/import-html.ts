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

// `.html` FILE intake → a WebFrameSource: `<style>` bodies become the CSS,
// the inner content of `<body>` the HTML, sanitised. The reading is Rust
// (web-render's `import_html.rs`), and the one a file opened or placed
// without an editor gets.

import { ask } from "./rust";
import type { SanitizeResult } from "./sanitize";
import type { WebFrameSource } from "./source";

export interface HtmlFileImport {
  source: WebFrameSource;
  /** What the sanitize pass removed (script blocks, handlers, js: URLs). */
  removed: SanitizeResult["removed"];
}

/** The source of an `.html` file's text. Never throws: without a `<body>`
 *  the whole text is the HTML. */
export function sourceFromHtmlFile(text: string): HtmlFileImport {
  return ask("importHtml", text);
}
