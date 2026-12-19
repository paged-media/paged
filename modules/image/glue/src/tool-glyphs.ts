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

// The image module's own tool glyphs (Direct Layout 10.18): the tone and
// detail tools each get a face of their own instead of sharing the Clone
// stamp's. Drawn to the editor's icon rules (apps/editor/CLAUDE.md,
// "Icons"): 24×24 line glyphs in currentColor, 1.6 stroke, round caps and
// joins. A tool carries its glyph as `iconSvg` (extensions ADR 348,
// amendment 5), so the host's first load holds none of them.

const T = "media.paged.image.tool";

/** One glyph's inner markup, its strokes in the rules' pen. */
const glyph = (body: string): string =>
  '<g fill="none" stroke="currentColor" stroke-width="1.6" ' +
  `stroke-linecap="round" stroke-linejoin="round">${body}</g>`;

/** The glyphs by tool id. */
export const IMAGE_TOOL_GLYPHS: Readonly<Record<string, string>> = {
  // Dodge lightens: a sun.
  [`${T}.dodge`]: glyph(
    '<circle cx="12" cy="12" r="3.6"/>' +
      '<path d="M12 3.5v2.2M12 18.3v2.2M3.5 12h2.2M18.3 12h2.2' +
      'M6 6l1.6 1.6M16.4 16.4L18 18M6 18l1.6-1.6M16.4 7.6L18 6"/>',
  ),
  // Burn darkens: a crescent moon.
  [`${T}.burn`]: glyph(
    '<path d="M12 3.6a6 6 0 0 0 8.4 8.4A8.4 8.4 0 1 1 12 3.6z"/>',
  ),
  // Sponge moves saturation: two drops.
  [`${T}.sponge`]: glyph(
    '<path d="M9.5 4.5c2.6 3.1 4.1 5.5 4.1 7.5a4.1 4.1 0 0 1-8.2 0c0-2 1.5-4.4 4.1-7.5z"/>' +
      '<path d="M17 11.2c1.4 1.7 2.2 3 2.2 4.1a2.2 2.2 0 0 1-4.4 0c0-1.1.8-2.4 2.2-4.1z"/>',
  ),
  // Blur softens: one drop with a soft inner edge.
  [`${T}.blur`]: glyph(
    '<path d="M12 3.8c3.3 4 5.2 7 5.2 9.6a5.2 5.2 0 0 1-10.4 0c0-2.6 1.9-5.6 5.2-9.6z"/>' +
      '<path d="M9.6 14.2a2.6 2.6 0 0 0 2.4 2.2"/>',
  ),
  // Sharpen raises edge detail: a point.
  [`${T}.sharpen`]: glyph('<path d="M12 4l7 15.5H5z"/><path d="M12 10.5v5"/>'),
  // Smudge smears: waves under a fingertip's drag.
  [`${T}.smudge`]: glyph(
    '<path d="M4 8.5c1.3-1.3 2.7-1.3 4 0s2.7 1.3 4 0 2.7-1.3 4 0 2.7 1.3 4 0"/>' +
      '<path d="M4 12.5c1.3-1.3 2.7-1.3 4 0s2.7 1.3 4 0 2.7-1.3 4 0 2.7 1.3 4 0"/>' +
      '<path d="M4 16.5c1.3-1.3 2.7-1.3 4 0s2.7 1.3 4 0"/>',
  ),
};
