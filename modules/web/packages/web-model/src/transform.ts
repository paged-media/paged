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

// The template pass (concept §6.2): `{{name}}` placeholders and a closed
// list of filters, resolved before a source is shown, stored or laid out.
// The pass is Rust (web-render's `template.rs`, where its rules stand); this
// is its shape for the bundle.

import type { WebDiagnostic } from "./diagnose";
import { ask } from "./rust";
import type { TemplateVars, WebFrameSource } from "./source";

/** The filters, and the only ones. */
export const TEMPLATE_FILTERS = [
  "upper",
  "lower",
  "trim",
  "number-format",
] as const;
export type TemplateFilter = (typeof TEMPLATE_FILTERS)[number];

export interface TemplateResult {
  /** The text with every RESOLVED placeholder substituted; unresolved
   *  ones (unknown variable / malformed / unknown filter) stay
   *  verbatim so the author sees exactly what didn't apply. */
  output: string;
  /** One diagnostic per unresolved/odd placeholder
   *  (`source: "template"`, line = the placeholder's line). */
  diagnostics: WebDiagnostic[];
}

/** Apply the pass to one text: a total function of (text, vars). */
export function applyTemplate(
  text: string,
  vars: TemplateVars,
): TemplateResult {
  return ask("template", text, vars);
}

export interface RenderedWebFrame {
  /** The html the preview/persist lane should consume. */
  html: string;
  /** The css the preview/persist lane should consume. */
  css: string;
  /** Template diagnostics. HTML-lane entries carry editor LINE numbers
   *  (the html editor has the diagnostics gutter); CSS-lane entries are
   *  line-less and "css: "-prefixed (no css gutter exists — a line
   *  number would land in the WRONG editor's gutter). */
  diagnostics: WebDiagnostic[];
  /** Whether the pass ran at all (`source.vars` present). */
  applied: boolean;
}

/**
 * The single seam between an authored source and everything downstream
 * (preview srcdoc, lint, font parity, the engine render): the pass runs when
 * the source carries a `vars` map or names a value of `bound`, which come
 * from outside the source and are escaped for where they stand. Otherwise
 * the source passes through byte for byte.
 */
export function renderWebFrameSource(
  source: WebFrameSource,
  bound?: TemplateVars,
): RenderedWebFrame {
  return ask("render", source, bound);
}

/** The reserved namespaces of BOUND data — values the bundle resolves from
 *  the document, the frame and a data provider rather than from the
 *  source's own variables: `{{doc.title}}`, `{{doc.pages}}`, `{{doc.<key>}}`
 *  (the document's value map), `{{frame.page}}`, `{{data.<field>}}` /
 *  `{{data.<provider>.<field>}}`. */
export const BOUND_NAMESPACES = ["doc", "frame", "data"] as const;

/** Whether a source names any bound value — only then does a render need to
 *  resolve them (a source without such placeholders costs nothing extra). */
export function referencesBoundData(
  source: Pick<WebFrameSource, "html" | "css">,
): boolean {
  return boundNamesIn(source).length > 0;
}

/** The bound names a source uses, in first-use order (the panel lists them). */
export function boundNamesIn(
  source: Pick<WebFrameSource, "html" | "css">,
): string[] {
  // Asked of every web frame of a document: most name none.
  if (!source.html.includes("{{") && !source.css.includes("{{")) return [];
  return ask("boundNames", source.html, source.css);
}
