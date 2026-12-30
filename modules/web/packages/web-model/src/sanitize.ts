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

// Taking executable HTML out of what is brought in from outside the editor:
// a pasted `<script>`, `onclick=` or `javascript:` URL never reaches the
// source ("page JavaScript never executes", §6.1). The linter only reports
// (diagnose.ts); this enforces. The rules are Rust (web-render's
// `sanitize.rs`), which the template pass applies to bound values too.

import { ask } from "./rust";

/** A label for one class of removed executable surface. */
export type SanitizeRemoval =
  | "<script> element"
  | "event-handler attribute"
  | "javascript: URL"
  | "vbscript: URL"
  | "data: URL"
  | "nested document";

export interface SanitizeResult {
  /** The sanitized HTML — identical to the input when nothing matched. */
  html: string;
  /** Which classes of executable surface were stripped (deduplicated,
   *  in first-seen order). Empty when the input was already clean. */
  removed: SanitizeRemoval[];
}

/** One attribute of an open tag, by position in the scanned text. */
export interface TagAttribute {
  /** The tag's name, lower-cased. */
  tag: string;
  /** The attribute's name, lower-cased. */
  name: string;
  /** Start of the name. */
  start: number;
  /** End of the attribute: past the name, or past the value and its
   *  closing quote. */
  end: number;
  /** The value without its quotes: `[valueStart, valueEnd)`; both `-1`
   *  for an attribute without `=`. */
  valueStart: number;
  valueEnd: number;
  /** The quote the value opens with, `""` for a bare value. */
  quote: '"' | "'" | "";
}

/** The attributes of every open tag in `html`, split the way a browser's
 *  tokenizer splits them (`<svg/onload=…>` and `src="a"onerror=…` count). */
export function scanTagAttributes(html: string): TagAttribute[] {
  return ask("attributes", html);
}

/** An inline event handler: `on<letters>` with a value. */
export function isEventHandlerAttribute(a: TagAttribute): boolean {
  return (
    a.valueStart !== -1 && refusedAttribute("", a.name, "") === "event-handler"
  );
}

/** Why an attribute may not stand as written. */
export type AttributeRefusal =
  "event-handler" | "srcdoc" | "javascript" | "vbscript" | "data";

/**
 * Why an attribute may not stand: an event handler, a `srcdoc` (a nested
 * document), or a URL attribute whose value starts an executable scheme
 * (`data:` only other than a picture on a picture element). `tag` and `name`
 * are lower-cased, `rawValue` is the value as it stands in the markup.
 * `null` when the attribute may stand.
 */
export function refusedAttribute(
  tag: string,
  name: string,
  rawValue: string,
): AttributeRefusal | null {
  return ask("refused", tag, name, rawValue);
}

/** Strip every executable surface from an HTML fragment. Total and
 *  idempotent: a fragment with nothing to strip returns byte-identical with
 *  an empty `removed`. */
export function sanitizeHtml(html: string): SanitizeResult {
  return ask("sanitize", html);
}
