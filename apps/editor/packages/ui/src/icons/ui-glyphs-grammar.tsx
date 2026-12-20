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

import type { ReactNode } from "react";

// Design system — the object grammar of the Direct Layout brief (§04,
// "Type, geometry and icon grammar"): the glyphs that tell a frame from a
// shape from a content target, a caret from a text selection, frame paint
// from content paint, a linked asset from an embedded one, an overset
// story from a missing link and a parent page from a page instance, with
// the tool-family marker and the detail arrow. Part of the `ui-*`
// registry (ui-glyphs.tsx spreads it in); authored in house to the kit's
// rules — 24×24, line style, currentColor, 1.5–1.9 stroke, round caps
// and joins — never traced from another set.
//
// The other two marks of the grammar are existing glyphs: the chooser is
// `ui-chevron-down` and "more commands" is `ui-dots`.

const LINE = {
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.6,
  strokeLinecap: "round",
  strokeLinejoin: "round",
} as const;

export const UI_GRAMMAR_GLYPHS: Record<string, ReactNode> = {
  // Ligatures: f and i as one letter, the hook taking the dot's place.
  "ui-ligature": (
    <path
      d="M17 8.4 C17 5.6 14.9 4.4 12.4 4.4 C9.7 4.4 8 6 8 9 V19 M4.8 10.6 H17 V19 M5 19 H11 M14 19 H20"
      {...LINE}
      strokeWidth={1.8}
    />
  ),
  // A frame: its edge, crossed through the interior (the placeholder
  // cross of a frame with no content).
  "ui-frame": (
    <>
      <rect x={4} y={4.5} width={16} height={15} rx={1} {...LINE} />
      <path d="M4 4.5 L20 19.5 M20 4.5 L4 19.5" {...LINE} strokeWidth={1.2} />
    </>
  ),
  // A shape: solid or edged — a filled square under an outlined circle.
  "ui-shape": (
    <>
      <rect x={3.5} y={9.5} width={10.5} height={10.5} rx={1.5} />
      <circle cx={15.5} cy={8.5} r={4.75} {...LINE} />
    </>
  ),
  // A content target: the frame thin, the content inside it drawn as an
  // inner outline.
  "ui-content": (
    <>
      <rect
        x={3.5}
        y={3.5}
        width={17}
        height={17}
        rx={1}
        {...LINE}
        strokeWidth={1.2}
      />
      <rect
        x={7.5}
        y={7.5}
        width={9}
        height={9}
        rx={0.75}
        {...LINE}
        strokeWidth={1.9}
      />
    </>
  ),
  // The caret: a text insertion point between two lines of type.
  "ui-caret": (
    <>
      <path
        d="M3.5 9 H9 M3.5 15 H8"
        {...LINE}
        strokeWidth={1.4}
        opacity={0.6}
      />
      <path d="M12.5 4.5 V19.5 M10 4.5 H15 M10 19.5 H15" {...LINE} />
      <path
        d="M16.5 9 H20.5 M17.5 15 H20.5"
        {...LINE}
        strokeWidth={1.4}
        opacity={0.6}
      />
    </>
  ),
  // A text selection: a highlighted run that ends in the caret.
  "ui-text-selection": (
    <>
      <rect x={3.5} y={8} width={12} height={8} rx={1} opacity={0.35} />
      <path d="M6 12 H13" {...LINE} strokeWidth={1.5} />
      <path d="M17.5 4.5 V19.5 M15.5 4.5 H19.5 M15.5 19.5 H19.5" {...LINE} />
    </>
  ),
  // Frame paint: the paint is on the frame's band, the inside is empty.
  "ui-paint-frame": (
    <path
      d="M3.5 4.5 a1 1 0 0 1 1 -1 H19.5 a1 1 0 0 1 1 1 V19.5 a1 1 0 0 1 -1 1 H4.5 a1 1 0 0 1 -1 -1 Z M8 8 V16 H16 V8 Z"
      fillRule="evenodd"
    />
  ),
  // Content paint: the frame is an outline, the paint is inside it.
  "ui-paint-content": (
    <>
      <rect x={3.5} y={3.5} width={17} height={17} rx={1} {...LINE} />
      <rect x={7.5} y={7.5} width={9} height={9} rx={0.75} />
    </>
  ),
  // Linked: two links of a chain, joined — the asset lives in a file.
  "ui-linked": (
    <>
      <path d="M10 8 H7.5 a4 4 0 0 0 0 8 H10" {...LINE} />
      <path d="M14 8 H16.5 a4 4 0 0 1 0 8 H14" {...LINE} />
      <path d="M8.5 12 H15.5" {...LINE} />
    </>
  ),
  // Embedded: the asset is a block inside the document's page.
  "ui-embedded": (
    <>
      <path d="M6 3.5 H14.5 L18.5 7.5 V20.5 H6 Z" {...LINE} />
      <rect x={8.75} y={11} width={7} height={6.5} rx={0.75} />
    </>
  ),
  // Overset: a text frame whose out port carries the plus — text that
  // does not fit.
  "ui-overset": (
    <>
      <path
        d="M12.5 17 H4.5 a1 1 0 0 1 -1 -1 V4.5 a1 1 0 0 1 1 -1 H16 a1 1 0 0 1 1 1 V12.5"
        {...LINE}
      />
      <path
        d="M6.5 7.5 H14 M6.5 10.5 H14 M6.5 13.5 H10.5"
        {...LINE}
        strokeWidth={1.3}
      />
      <rect x={14} y={14} width={6.5} height={6.5} rx={1} {...LINE} />
      <path
        d="M17.25 15.75 V18.75 M15.75 17.25 H18.75"
        {...LINE}
        strokeWidth={1.5}
      />
    </>
  ),
  // A missing link: the chain broken apart, the bar gone.
  "ui-link-missing": (
    <>
      <path d="M9 8 H7.5 a4 4 0 0 0 0 8 H9" {...LINE} />
      <path d="M15 8 H16.5 a4 4 0 0 1 0 8 H15" {...LINE} />
      <path d="M11 4.5 L12 6.5 M13 17.5 L14 19.5 M11.25 12 H12.75" {...LINE} />
    </>
  ),
  // A parent page: the page others follow — stacked over its instances,
  // its shared band solid.
  "ui-parent-page": (
    <>
      <path
        d="M8 4.5 a1 1 0 0 1 1 -1 H18.5 a1 1 0 0 1 1 1 V16.5 a1 1 0 0 1 -1 1 H17"
        {...LINE}
        strokeWidth={1.4}
      />
      <rect x={4.5} y={6.5} width={12} height={14} rx={1} {...LINE} />
      <rect x={6.5} y={8.5} width={8} height={3} rx={0.5} />
      <path d="M6.75 14.5 H14.25 M6.75 17.5 H12" {...LINE} strokeWidth={1.3} />
    </>
  ),
  // A page instance: one page, its band inherited (dashed) from the
  // parent, its own content solid.
  "ui-page-instance": (
    <>
      <rect x={6} y={3.5} width={12} height={17} rx={1} {...LINE} />
      <rect
        x={8}
        y={5.75}
        width={8}
        height={3}
        rx={0.5}
        {...LINE}
        strokeWidth={1.2}
        strokeDasharray="1.6 1.4"
      />
      <path
        d="M8.25 12.5 H15.75 M8.25 15.5 H13.5"
        {...LINE}
        strokeWidth={1.3}
      />
    </>
  ),
  // The tool family marker: a slot with the corner triangle that says
  // "more tools here". Used for a family and nothing else.
  "ui-family": (
    <>
      <rect x={3.5} y={3.5} width={17} height={17} rx={2} {...LINE} />
      <path d="M17.5 12.5 V17.5 H12.5 Z" />
    </>
  ),
  // The detail arrow ↗: opens more detail of what it sits on.
  "ui-detail": (
    <path
      d="M7.5 16.5 L16.5 7.5 M9.5 7.5 H16.5 V14.5"
      {...LINE}
      strokeWidth={1.7}
    />
  ),
  // ── The docks' footers: a new group, a duplicate, what a list shows ──
  // A folder with a plus in it: a new group.
  "ui-folder-add": (
    <>
      <path
        d="M3.5 6.5 a1 1 0 0 1 1 -1 H9.5 L11.5 7.5 H19.5 a1 1 0 0 1 1 1 V18 a1 1 0 0 1 -1 1 H4.5 a1 1 0 0 1 -1 -1 Z"
        {...LINE}
      />
      <path d="M12 10.5 V16 M9.25 13.25 H14.75" {...LINE} />
    </>
  ),
  // A copy with a plus on its front sheet: duplicate.
  "ui-duplicate": (
    <>
      <path
        d="M15.5 8.5 V5.5 a1 1 0 0 0 -1 -1 H5.5 a1 1 0 0 0 -1 1 V14.5 a1 1 0 0 0 1 1 H8.5"
        {...LINE}
      />
      <rect x={8.5} y={8.5} width={11.5} height={11.5} rx={1.5} {...LINE} />
      <path d="M14.25 11.75 V16.75 M11.75 14.25 H16.75" {...LINE} />
    </>
  ),
  // Three lines that shorten: what a list shows.
  // Text as an object's type: a "T" with its serifs, as light as the other
  // type glyphs (`tool-type` is the tool's, filled).
  "ui-text": (
    <path
      d="M4.5 8 V5 H19.5 V8 M12 5 V19 M8.8 19 H15.2"
      {...LINE}
      strokeWidth={1.7}
    />
  ),
  "ui-filter-lines": (
    <path
      d="M3.5 7 H20.5 M7 12 H17 M10.5 17 H13.5"
      {...LINE}
      strokeWidth={1.7}
    />
  ),
};
