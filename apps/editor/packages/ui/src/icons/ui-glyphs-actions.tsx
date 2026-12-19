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

// Design system — the common glyphs the Direct Layout catalogue names
// (docs/design/direct-layout/catalogue.json) that the kit did not have:
// arrows, edit actions, files and folders, people, type styles, data and
// the like. Part of the `ui-*` registry (ui-glyphs.tsx spreads it in);
// catalogue-icons.ts maps each catalogue name to its glyph. Authored in
// house to the kit's rules — 24×24, line style, currentColor, 1.5–1.9
// stroke, round caps and joins — never traced from another set.

const LINE = {
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.6,
  strokeLinecap: "round",
  strokeLinejoin: "round",
} as const;

const ARROW = { ...LINE, strokeWidth: 1.7 } as const;

export const UI_ACTION_GLYPHS: Record<string, ReactNode> = {
  // ── Arrows and direction ──
  "ui-arrow-up": <path d="M12 19 V5 M6.5 10.5 L12 5 L17.5 10.5" {...ARROW} />,
  "ui-arrow-down": (
    <path d="M12 5 V19 M6.5 13.5 L12 19 L17.5 13.5" {...ARROW} />
  ),
  "ui-arrow-left": <path d="M19 12 H5 M10.5 6.5 L5 12 L10.5 17.5" {...ARROW} />,
  "ui-arrow-right": (
    <path d="M5 12 H19 M13.5 6.5 L19 12 L13.5 17.5" {...ARROW} />
  ),
  // A width: both ways along the horizontal.
  "ui-arrows-h": (
    <path
      d="M4 12 H20 M7.5 8.5 L4 12 L7.5 15.5 M16.5 8.5 L20 12 L16.5 15.5"
      {...ARROW}
    />
  ),
  // A height: both ways along the vertical.
  "ui-arrows-v": (
    <path
      d="M12 4 V20 M8.5 7.5 L12 4 L15.5 7.5 M8.5 16.5 L12 20 L15.5 16.5"
      {...ARROW}
    />
  ),
  // Swap or substitute: two opposed arrows.
  "ui-swap": (
    <path
      d="M4 8.5 H18.5 M15 5 L18.5 8.5 L15 12 M20 15.5 H5.5 M9 12 L5.5 15.5 L9 19"
      {...ARROW}
    />
  ),
  // Sort: an arrow beside rows that grow.
  "ui-sort": (
    <>
      <path d="M7 19 V5 M4 8 L7 5 L10 8" {...ARROW} />
      <path d="M13 7 H15.5 M13 12 H18 M13 17 H20.5" {...LINE} />
    </>
  ),
  "ui-chevron-up": <path d="M6 15 L12 9 L18 15" {...LINE} strokeWidth={1.8} />,
  "ui-chevrons-up": (
    <path
      d="M6.5 12.5 L12 7 L17.5 12.5 M6.5 18 L12 12.5 L17.5 18"
      {...LINE}
      strokeWidth={1.8}
    />
  ),
  "ui-chevrons-right": (
    <path
      d="M6 6.5 L11.5 12 L6 17.5 M12.5 6.5 L18 12 L12.5 17.5"
      {...LINE}
      strokeWidth={1.8}
    />
  ),
  // Nested: a step under the one above it.
  "ui-nested": (
    <path d="M6 4.5 V11 a3 3 0 0 0 3 3 H19 M15 10 L19 14 L15 18" {...ARROW} />
  ),
  // Opens outside the editor: a box, an arrow leaving it.
  "ui-external": (
    <>
      <path d="M13.5 4.5 H19.5 V10.5 M19.5 4.5 L11 13" {...ARROW} />
      <path
        d="M17 14 V18.5 a1 1 0 0 1 -1 1 H5.5 a1 1 0 0 1 -1 -1 V8 a1 1 0 0 1 1 -1 H10"
        {...LINE}
      />
    </>
  ),
  "ui-download": (
    <>
      <path d="M12 4 V14.5 M8.5 11 L12 14.5 L15.5 11" {...ARROW} />
      <path
        d="M5 14.5 V19 a1 1 0 0 0 1 1 H18 a1 1 0 0 0 1 -1 V14.5"
        {...LINE}
      />
    </>
  ),
  // Move: four ways.
  "ui-move": (
    <path
      d="M12 3.5 V20.5 M3.5 12 H20.5 M9.5 6 L12 3.5 L14.5 6 M9.5 18 L12 20.5 L14.5 18 M6 9.5 L3.5 12 L6 14.5 M18 9.5 L20.5 12 L18 14.5"
      {...LINE}
    />
  ),
  // Shrink: two corners drawn in.
  "ui-shrink": (
    <path
      d="M4.5 4.5 L10 10 M10 5.5 V10 H5.5 M19.5 19.5 L14 14 M14 18.5 V14 H18.5"
      {...ARROW}
    />
  ),
  // Leave: a door, an arrow out of it.
  "ui-leave": (
    <>
      <path
        d="M10 4.5 H5.5 a1 1 0 0 0 -1 1 V18.5 a1 1 0 0 0 1 1 H10"
        {...LINE}
      />
      <path d="M9.5 12 H20 M16.5 8.5 L20 12 L16.5 15.5" {...ARROW} />
    </>
  ),

  // ── Edit actions ──
  "ui-undo": (
    <path
      d="M8.5 6 L4.5 10 L8.5 14 M4.5 10 H14.5 a4.75 4.75 0 0 1 0 9.5 H11"
      {...ARROW}
    />
  ),
  "ui-redo": (
    <path
      d="M15.5 6 L19.5 10 L15.5 14 M19.5 10 H9.5 a4.75 4.75 0 0 0 0 9.5 H13"
      {...ARROW}
    />
  ),
  // Refresh: two arcs chasing each other.
  "ui-refresh": (
    <path
      d="M5 12 a7 7 0 0 1 12.5 -4.3 L19.5 10 M19.5 5.5 V10 H15 M19 12 a7 7 0 0 1 -12.5 4.3 L4.5 14 M4.5 18.5 V14 H9"
      {...LINE}
    />
  ),
  // Repeat: a loop of two arrows.
  "ui-repeat": (
    <path
      d="M17 3.5 L20 6.5 L17 9.5 M4 11.5 V10 a3.5 3.5 0 0 1 3.5 -3.5 H20 M7 20.5 L4 17.5 L7 14.5 M20 12.5 V14 a3.5 3.5 0 0 1 -3.5 3.5 H4"
      {...LINE}
    />
  ),
  // Reset to the default: turn back.
  "ui-reset": (
    <path d="M4.5 12 A7.5 7.5 0 1 0 6.7 6.7 L4.5 9 M4.5 4.5 V9 H9" {...LINE} />
  ),
  "ui-copy": (
    <>
      <path
        d="M15.5 8.5 V5.5 a1 1 0 0 0 -1 -1 H5.5 a1 1 0 0 0 -1 1 V14.5 a1 1 0 0 0 1 1 H8.5"
        {...LINE}
      />
      <rect x={8.5} y={8.5} width={11} height={11} rx={1.5} {...LINE} />
    </>
  ),
  "ui-trash": (
    <path
      d="M4.5 6.5 H19.5 M9.5 6.5 V4.5 H14.5 V6.5 M6.5 6.5 L7.3 19.6 a1 1 0 0 0 1 0.9 H15.7 a1 1 0 0 0 1 -0.9 L17.5 6.5 M10.5 10.5 V16.5 M13.5 10.5 V16.5"
      {...LINE}
    />
  ),
  "ui-save": (
    <path
      d="M4.5 4.5 a1 1 0 0 1 1 -1 H15.5 L20.5 8.5 V19.5 a1 1 0 0 1 -1 1 H5.5 a1 1 0 0 1 -1 -1 Z M8 20.5 V14.5 H16 V20.5 M8 3.5 V7.5 H14"
      {...LINE}
    />
  ),
  // None: a circle struck through.
  "ui-none": (
    <>
      <circle cx={12} cy={12} r={8} {...LINE} />
      <path d="M6.4 17.6 L17.6 6.4" {...LINE} />
    </>
  ),
  "ui-zoom-out": (
    <>
      <circle cx={10.5} cy={10.5} r={6.5} {...LINE} strokeWidth={1.8} />
      <path d="M15.2 15.2 L20.5 20.5" {...LINE} strokeWidth={1.9} />
      <path d="M7.5 10.5 H13.5" {...LINE} strokeWidth={1.5} />
    </>
  ),
  // Flip across the vertical axis: the source solid, its mirror an edge.
  "ui-flip-h": (
    <>
      <path
        d="M12 3.5 V20.5"
        {...LINE}
        strokeWidth={1.2}
        strokeDasharray="2 2"
      />
      <path d="M9.5 6 L3.5 18 H9.5 Z" />
      <path d="M14.5 6 L20.5 18 H14.5 Z" {...LINE} />
    </>
  ),
  // Flip across the horizontal axis.
  "ui-flip-v": (
    <>
      <path
        d="M3.5 12 H20.5"
        {...LINE}
        strokeWidth={1.2}
        strokeDasharray="2 2"
      />
      <path d="M6 9.5 L18 3.5 V9.5 Z" />
      <path d="M6 14.5 L18 20.5 V14.5 Z" {...LINE} />
    </>
  ),
  // Bounds: the four corners of a box (a fit, an effective area).
  "ui-bounds": (
    <path
      d="M4 8.5 V5 a1 1 0 0 1 1 -1 H8.5 M15.5 4 H19 a1 1 0 0 1 1 1 V8.5 M20 15.5 V19 a1 1 0 0 1 -1 1 H15.5 M8.5 20 H5 a1 1 0 0 1 -1 -1 V15.5"
      {...LINE}
    />
  ),
  // Locate: cross hairs on a ring.
  "ui-locate": (
    <>
      <circle cx={12} cy={12} r={6.5} {...LINE} />
      <circle cx={12} cy={12} r={2} />
      <path
        d="M12 2.5 V5.5 M12 18.5 V21.5 M2.5 12 H5.5 M18.5 12 H21.5"
        {...LINE}
      />
    </>
  ),
  "ui-anchor": (
    <>
      <circle cx={12} cy={5.5} r={2} {...LINE} />
      <path
        d="M12 7.5 V20 M8.5 10.5 H15.5 M5 13 C5 17.5 8.5 20 12 20 C15.5 20 19 17.5 19 13"
        {...LINE}
      />
    </>
  ),
  "ui-magnet": (
    <>
      <path
        d="M6 4.5 V12 a6 6 0 0 0 12 0 V4.5 H14.5 V12 a2.5 2.5 0 0 1 -5 0 V4.5 Z"
        {...LINE}
      />
      <path d="M6 8 H9.5 M14.5 8 H18" {...LINE} />
    </>
  ),

  // ── Files, storage, places ──
  "ui-page-add": (
    <>
      <path d="M6 3.5 L15 3.5 L18.5 7 L18.5 20.5 L6 20.5 Z" {...LINE} />
      <path d="M12.25 10.5 V16.5 M9.25 13.5 H15.25" {...LINE} />
    </>
  ),
  "ui-folder": (
    <path
      d="M3.5 6.5 a1 1 0 0 1 1 -1 H9.5 L11.5 7.5 H19.5 a1 1 0 0 1 1 1 V18 a1 1 0 0 1 -1 1 H4.5 a1 1 0 0 1 -1 -1 Z"
      {...LINE}
    />
  ),
  "ui-folder-open": (
    <path
      d="M3.5 18.5 V6.5 a1 1 0 0 1 1 -1 H9.5 L11.5 7.5 H18.5 a1 1 0 0 1 1 1 V10.5 M3.5 18.5 L6.5 10.5 H21 L18 18.5 Z"
      {...LINE}
    />
  ),
  "ui-drive": (
    <>
      <rect x={3.5} y={13} width={17} height={6.5} rx={1.5} {...LINE} />
      <path
        d="M3.5 15 L6.5 6.2 a1 1 0 0 1 0.95 -0.7 H16.55 a1 1 0 0 1 0.95 0.7 L20.5 15"
        {...LINE}
      />
      <circle cx={16.5} cy={16.25} r={0.9} />
    </>
  ),
  "ui-cloud": (
    <path
      d="M7.5 18 H17 A3.5 3.5 0 0 0 17.6 11.05 A5.5 5.5 0 0 0 7 10.2 A4 4 0 0 0 7.5 18 Z"
      {...LINE}
    />
  ),
  "ui-image": (
    <>
      <rect x={3.5} y={4.5} width={17} height={15} rx={1.5} {...LINE} />
      <circle cx={9} cy={9.5} r={1.6} {...LINE} />
      <path d="M3.5 17 L9 12 L13 15.5 L15.5 13.5 L20.5 17.5" {...LINE} />
    </>
  ),
  "ui-camera": (
    <>
      <path d="M4 8 H7.5 L9 5.5 H15 L16.5 8 H20 V18.5 H4 Z" {...LINE} />
      <circle cx={12} cy={13} r={3.25} {...LINE} />
    </>
  ),
  "ui-phone": (
    <>
      <rect x={7} y={3} width={10} height={18} rx={2} {...LINE} />
      <path d="M11 18 H13" {...LINE} />
    </>
  ),
  "ui-globe": (
    <>
      <circle cx={12} cy={12} r={8} {...LINE} />
      <ellipse cx={12} cy={12} rx={3.5} ry={8} {...LINE} />
      <path d="M4 12 H20" {...LINE} />
    </>
  ),
  "ui-basket": (
    <path
      d="M5.5 8 H18.5 L17.5 20 H6.5 Z M9 10.5 V7 a3 3 0 0 1 6 0 V10.5"
      {...LINE}
    />
  ),
  "ui-tag": (
    <>
      <path
        d="M3.5 4.5 a1 1 0 0 1 1 -1 H11 L20.5 13 L13 20.5 L3.5 11 Z"
        {...LINE}
      />
      <circle cx={8} cy={8} r={1.3} />
    </>
  ),

  // ── Shell: docks, workspace, settings ──
  "ui-workspace": (
    <>
      <rect x={3.5} y={4} width={17} height={16} rx={1.5} {...LINE} />
      <path d="M3.5 9 H20.5 M9.5 9 V20" {...LINE} />
    </>
  ),
  "ui-dock-left": (
    <>
      <rect x={3.5} y={4.5} width={17} height={15} rx={1.5} {...LINE} />
      <path d="M9.5 4.5 V19.5 M5.75 8 H7.25 M5.75 11 H7.25" {...LINE} />
    </>
  ),
  "ui-dock-right": (
    <>
      <rect x={3.5} y={4.5} width={17} height={15} rx={1.5} {...LINE} />
      <path d="M14.5 4.5 V19.5 M16.75 8 H18.25 M16.75 11 H18.25" {...LINE} />
    </>
  ),
  // Settings: a gear around its hub.
  "ui-settings": (
    <>
      <path
        d="M10.2 5.8 L10.4 3.6 L13.6 3.6 L13.8 5.8 L15.1 6.4 L16.8 4.9 L19.1 7.2 L17.6 8.9 L18.2 10.2 L20.4 10.4 L20.4 13.6 L18.2 13.8 L17.6 15.1 L19.1 16.8 L16.8 19.1 L15.1 17.6 L13.8 18.2 L13.6 20.4 L10.4 20.4 L10.2 18.2 L8.9 17.6 L7.2 19.1 L4.9 16.8 L6.4 15.1 L5.8 13.8 L3.6 13.6 L3.6 10.4 L5.8 10.2 L6.4 8.9 L4.9 7.2 L7.2 4.9 L8.9 6.4 Z"
        {...LINE}
        strokeWidth={1.5}
      />
      <circle cx={12} cy={12} r={2.75} {...LINE} strokeWidth={1.5} />
    </>
  ),
  // Sliders: three tracks, each with its knob.
  "ui-sliders": (
    <path
      d="M4 7 H20 M4 12 H20 M4 17 H20 M9 5 V9 M15 10 V14 M7.5 15 V19"
      {...LINE}
    />
  ),
  "ui-keyboard": (
    <>
      <rect x={2.5} y={6} width={19} height={12} rx={1.5} {...LINE} />
      <circle cx={6} cy={9.75} r={0.85} />
      <circle cx={9} cy={9.75} r={0.85} />
      <circle cx={12} cy={9.75} r={0.85} />
      <circle cx={15} cy={9.75} r={0.85} />
      <circle cx={18} cy={9.75} r={0.85} />
      <path d="M7.5 14.5 H16.5" {...LINE} />
    </>
  ),
  "ui-key": (
    <>
      <circle cx={8} cy={15.5} r={3.5} {...LINE} />
      <path d="M10.5 13 L19 4.5 M16 7.5 L18 9.5 M14 9.5 L15.5 11" {...LINE} />
    </>
  ),
  "ui-shield": (
    <path
      d="M12 3.5 L19 6 V11.5 C19 15.8 16 19 12 20.5 C8 19 5 15.8 5 11.5 V6 Z"
      {...LINE}
    />
  ),
  "ui-grip": (
    <>
      <circle cx={9.5} cy={6} r={1.3} />
      <circle cx={14.5} cy={6} r={1.3} />
      <circle cx={9.5} cy={12} r={1.3} />
      <circle cx={14.5} cy={12} r={1.3} />
      <circle cx={9.5} cy={18} r={1.3} />
      <circle cx={14.5} cy={18} r={1.3} />
    </>
  ),

  // ── Status and help ──
  "ui-info": (
    <>
      <circle cx={12} cy={12} r={8} {...LINE} />
      <path d="M12 11 V16.5" {...LINE} strokeWidth={1.8} />
      <circle cx={12} cy={8} r={0.95} />
    </>
  ),
  "ui-help": (
    <>
      <circle cx={12} cy={12} r={8} {...LINE} />
      <path
        d="M9.6 9.6 a2.5 2.5 0 1 1 3.4 2.3 c-0.7 0.3 -1 0.8 -1 1.5 V14.2"
        {...LINE}
      />
      <circle cx={12} cy={17} r={0.95} />
    </>
  ),
  "ui-clock": (
    <>
      <circle cx={12} cy={12} r={8} {...LINE} />
      <path d="M12 7.5 V12 L15 14" {...LINE} />
    </>
  ),
  "ui-contrast": (
    <>
      <circle cx={12} cy={12} r={8} {...LINE} />
      <path d="M12 4 A8 8 0 0 1 12 20 Z" />
    </>
  ),
  // Ink: a drop.
  "ui-ink": (
    <path
      d="M12 3.5 C12 3.5 6 10 6 14 a6 6 0 0 0 12 0 C18 10 12 3.5 12 3.5 Z"
      {...LINE}
    />
  ),

  // ── People ──
  "ui-user": (
    <>
      <circle cx={12} cy={8.5} r={3.5} {...LINE} />
      <path
        d="M5 19.5 C5.5 15.8 8.4 14 12 14 C15.6 14 18.5 15.8 19 19.5"
        {...LINE}
      />
    </>
  ),
  "ui-users": (
    <>
      <circle cx={9.5} cy={9} r={3.2} {...LINE} />
      <path
        d="M3.5 19.5 C4 16.2 6.4 14.5 9.5 14.5 C12.6 14.5 15 16.2 15.5 19.5"
        {...LINE}
      />
      <path
        d="M14.5 5.9 a3.2 3.2 0 0 1 0 6.2 M17 14.8 C19 15.4 20.3 17 20.5 19.5"
        {...LINE}
      />
    </>
  ),

  // ── Type, structure and data ──
  "ui-bold": (
    <path
      d="M7 5 H12.5 a3.5 3.5 0 0 1 0 7 H7 Z M7 12 H13.5 a3.5 3.5 0 0 1 0 7 H7 Z"
      {...LINE}
      strokeWidth={1.9}
    />
  ),
  "ui-italic": <path d="M10 5 H17 M7 19 H14 M14 5 L10 19" {...LINE} />,
  "ui-heading": (
    <path d="M5 6 V18 M13 6 V18 M5 12 H13 M16.5 12.5 L18.5 11 V18" {...LINE} />
  ),
  "ui-quote": (
    <path
      d="M5 11 H9.5 V16 H5 Z M5 11 C5 8.5 6.5 7 8.5 6.5 M14 11 H18.5 V16 H14 Z M14 11 C14 8.5 15.5 7 17.5 6.5"
      {...LINE}
    />
  ),
  "ui-number": (
    <path d="M9.5 4 L8 20 M16 4 L14.5 20 M5 9 H19.5 M4.5 15 H19" {...LINE} />
  ),
  "ui-list": (
    <>
      <circle cx={5} cy={7} r={1} />
      <circle cx={5} cy={12} r={1} />
      <circle cx={5} cy={17} r={1} />
      <path d="M9 7 H20 M9 12 H20 M9 17 H20" {...LINE} />
    </>
  ),
  "ui-list-ordered": (
    <>
      <path d="M4.5 5.5 L6 4.75 V9.5" {...LINE} strokeWidth={1.4} />
      <path
        d="M4.5 15 C4.5 14 7 13.75 7 15.1 C7 16.2 4.5 17 4.5 19.25 H7"
        {...LINE}
        strokeWidth={1.4}
      />
      <path d="M10.5 7 H20 M10.5 17 H20" {...LINE} />
    </>
  ),
  "ui-table": (
    <>
      <rect x={3.5} y={4.5} width={17} height={15} rx={1.5} {...LINE} />
      <path
        d="M3.5 9.5 H20.5 M3.5 14.5 H20.5 M9.5 4.5 V19.5 M15 4.5 V19.5"
        {...LINE}
        strokeWidth={1.3}
      />
    </>
  ),
  "ui-braces": (
    <path
      d="M9 4.5 C7 4.5 7 5.5 7 7 V10 C7 11.2 6.2 12 5 12 C6.2 12 7 12.8 7 14 V17 C7 18.5 7 19.5 9 19.5 M15 4.5 C17 4.5 17 5.5 17 7 V10 C17 11.2 17.8 12 19 12 C17.8 12 17 12.8 17 14 V17 C17 18.5 17 19.5 15 19.5"
      {...LINE}
    />
  ),
  // A function: an italic f in a tile — a calculated value.
  "ui-function": (
    <>
      <rect x={3.5} y={3.5} width={17} height={17} rx={2.5} {...LINE} />
      <path
        d="M15 7.5 C13 7 12 8 11.7 10 L10.3 17 C10 18.6 9 19 7.8 18.5 M9 11.5 H14"
        {...LINE}
      />
    </>
  ),
  "ui-code": (
    <path
      d="M8.5 7.5 L4 12 L8.5 16.5 M15.5 7.5 L20 12 L15.5 16.5 M13.5 5.5 L10.5 18.5"
      {...LINE}
    />
  ),
  // Based on: a line that branches from its parent.
  "ui-based-on": (
    <>
      <circle cx={7} cy={6} r={2} {...LINE} />
      <circle cx={7} cy={18} r={2} {...LINE} />
      <circle cx={17} cy={8} r={2} {...LINE} />
      <path d="M7 8 V16 M17 10 C17 14 12 14 8.4 16.6" {...LINE} />
    </>
  ),
  // Compare: two versions side by side, a line apart.
  "ui-compare": (
    <>
      <rect x={3.5} y={5} width={7} height={14} rx={1} {...LINE} />
      <rect x={13.5} y={5} width={7} height={14} rx={1} {...LINE} />
      <path
        d="M5.75 9 H8.25 M5.75 12 H8.25 M5.75 15 H8.25 M15.75 9 H18.25 M15.75 12 H17 M15.75 15 H18.25"
        {...LINE}
        strokeWidth={1.3}
      />
    </>
  ),
};
