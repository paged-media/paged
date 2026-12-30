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

// The starter templates of a new web frame (web-render's `starters.rs`):
// small, complete, with nothing from outside the document.

import { askAtStart } from "./rust";
import type { WebFrameSource } from "./source";

export interface WebTemplate {
  /** Stable id (used as the picker option value / persisted choice). */
  id: string;
  /** Human label for the picker. */
  label: string;
  /** One-line description of what the template seeds. */
  description: string;
  /** Seed HTML — the frame's `source.html`. */
  html: string;
  /** Seed CSS — the frame's `source.css`. */
  css: string;
}

/** The templates in the picker's order, the empty one first. */
export const WEB_TEMPLATES: readonly WebTemplate[] = askAtStart(
  "templates",
  [],
);

/** Look a template up by id, or `undefined`. */
export function templateById(id: string): WebTemplate | undefined {
  return WEB_TEMPLATES.find((t) => t.id === id);
}

/** A source with a template's HTML and CSS and the caller's options (so that
 *  a template does not reset what the author chose already). */
export function sourceFromTemplate(
  template: WebTemplate,
  options: WebFrameSource["options"],
): WebFrameSource {
  return { html: template.html, css: template.css, options: { ...options } };
}
