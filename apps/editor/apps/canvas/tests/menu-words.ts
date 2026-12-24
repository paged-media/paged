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

// The menu rows whose words differ from their address. A menu path is a
// row's public id and keeps its spelling; the words are messages
// (`menu.<segment>`), so one thing has one name on every route and visible
// text is spelled the American way. The drivers find a row by its words.

const WORDS: Readonly<Record<string, string>> = {
  "Publication setup…": "Document setup…",
  "Document setup": "Document setup…",
  "Find panel…": "All panels…",
  Shortcuts: "Keyboard shortcuts",
  Greyscale: "Grayscale",
  "Working grey": "Working gray",
  "Horizontal centres": "Horizontal centers",
  Centimetres: "Centimeters",
  Millimetres: "Millimeters",
  "Vertical centres": "Vertical centers",
};

/** A leaf segment as the English menu shows it. */
export function shownLeaf(segment: string): string {
  return WORDS[segment] ?? segment;
}
