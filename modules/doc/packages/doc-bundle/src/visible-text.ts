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

/** What the engine's text holds besides words: control characters and the
 *  private-use marks that stand for a note reference or another anchor. A
 *  font has no glyph for them, so a panel that shows them shows boxes. */
const MARKS = /[\p{Cc}\p{Co}]/gu;

/** The text a panel shows: one line, without the marks. */
export const visibleText = (text: string): string =>
  text.replace(/\s+/g, " ").replace(MARKS, "");

/** Whether a text holds a mark, which typing over it would delete. */
export const holdsMark = (text: string): boolean => /\p{Co}/u.test(text);
