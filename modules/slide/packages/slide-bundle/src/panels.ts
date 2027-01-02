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

// ADR 323 (object-model design §4 "Panels") — SLIDE_PANEL_FIELDS as schema
// panels of PROPERTY ROWS: the host renders each row with its one
// schema-driven `PropertyField` over `host.objects` (widget from the
// slide / placeholder / deck schema row, one undo step per commit, "Bind to
// data…" on every field). The bundle declares fields, never widgets.
//
// Address forms:
//   · slide       — published by `panel-bindings.ts`: the slide the selected
//                   item sits on, else the one shown;
//   · placeholder — published likewise: the selected frame, else the one the
//                   caret is in, when it is a placeholder;
//   · deck        — the selector `plugin:media.paged.slide/deck` (one per
//                   document, doc-hosted).
//
// Direct Layout 28.03–28.06 (schema v1.3, editor ADR 1248): each panel is
// arranged for its task. Slide: the layout as named pictures, the hide
// explained, and the position read-only, with Move to position (a command,
// refused outside 1 to the slide count). Transition: Effect and Advance
// apart, the direction as arrows, durations in seconds to the millisecond,
// and an automatic advance that is off ("Never"), not 0 s. Placeholder:
// its role and source layout first, the text editor only for a placeholder
// that holds text, Crop and Replace image for a picture, the index in
// Details. Deck: a read-only overview (exact size, aspect ratio) of the
// entire presentation, the fonts one step from Fonts. The words beyond a
// value come from `panel-bindings.ts`.

import type {
  PanelSchema,
  PanelSchemaPropertyRow,
  PanelSchemaRow,
  PropertyFieldAddress,
} from "@paged-media/plugin-api";
import { commandRow, propertyRows, textRow } from "@paged-media/plugin-sdk";
import { t } from "@paged-media/strings";

import { transitionOptions } from "./effect-names.js";
import { MASTER_CMD } from "./masters-commands.js";
import { MASTERS, PANELS, PANEL_TEXT } from "./messages.js";
import {
  MOVE_SLIDE_TO_COMMAND,
  SHOW_FONTS_COMMAND,
  SLIDE_BIND,
} from "./panel-bindings.js";
import { SLIDE_PANEL_FIELDS, type PanelFieldList } from "./panel-fields.js";

const DECK = "plugin:media.paged.slide/deck";
const SLIDE = "plugin:media.paged.slide/slide";

export { MOVE_SLIDE_TO_COMMAND, SHOW_FONTS_COMMAND };
/** The host's picture commands, on the selected picture. */
const CROP_COMMAND = "paged.picture.crop";
const REPLACE_IMAGE_COMMAND = "paged.picture.replace";

/** Each panel's title, a message key. */
const TITLES: Record<string, string> = {
  "media.paged.slide.panel.slide": PANELS.slide,
  "media.paged.slide.panel.transition": PANELS.transition,
  "media.paged.slide.panel.notes": PANELS.notes,
  "media.paged.slide.panel.placeholder": PANELS.placeholder,
  "media.paged.slide.panel.deck": PANELS.deck,
};

/** The address a list's rows edit. */
export function addressFor(kind: string): PropertyFieldAddress {
  if (kind === DECK) return DECK;
  return { bind: kind === SLIDE ? SLIDE_BIND.slide : SLIDE_BIND.placeholder };
}

/** The list's property rows by path. */
function rowsOf(list: PanelFieldList): Map<string, PanelSchemaPropertyRow> {
  const rows = propertyRows(list.kind, list.fields, addressFor(list.kind));
  return new Map(rows.map((r) => [r.path, r]));
}

function row(
  rows: Map<string, PanelSchemaPropertyRow>,
  path: string,
  extra: Partial<PanelSchemaPropertyRow> = {},
): PanelSchemaPropertyRow {
  const r = rows.get(path);
  if (!r) throw new Error(`slide panels: no field ${path}`);
  return { ...r, ...extra };
}

const DIRECTIONS = [
  ["l", "←"],
  ["r", "→"],
  ["u", "↑"],
  ["d", "↓"],
] as const;

// Each panel says nothing without its target (a selected slide, a
// selected placeholder, an open deck): its sections are gated on it, as its
// property rows already are, so no heading, note or command row stands in
// an empty panel.
const ON_SLIDE = { bind: SLIDE_BIND.slide };
const ON_PLACEHOLDER = { bind: SLIDE_BIND.placeholder };
const IN_DECK = { bind: SLIDE_BIND.deck };

/** What to do when the panel has no target: a sentence instead of nothing. */
const missing = (id: string, bind: string, text: string) => ({
  id,
  visible: { bind },
  rows: [textRow(t(text))],
});
const noDeck = (text: string = PANEL_TEXT.openDeckSlides) =>
  missing("no-deck", SLIDE_BIND.noDeck, text);
const noSlide = () =>
  missing("no-slide", SLIDE_BIND.noSlide, PANEL_TEXT.selectSlide);

const position = (
  rows: Map<string, PanelSchemaPropertyRow>,
): PanelSchema["sections"][number] => ({
  id: "position",
  title: t(PANEL_TEXT.position),
  visible: ON_SLIDE,
  rows: [
    textRow({ bind: SLIDE_BIND.positionText }),
    row(rows, "index", { readOnly: true, label: t(PANEL_TEXT.position) }),
    commandRow({
      command: MOVE_SLIDE_TO_COMMAND,
      label: t(PANEL_TEXT.move),
      payloadBind: SLIDE_BIND.move,
      input: {
        label: t(PANEL_TEXT.moveTo),
        field: "position",
        min: 1,
        max: { bind: SLIDE_BIND.count },
        initial: { bind: SLIDE_BIND.position },
        rangeMessage: t(PANEL_TEXT.moveRange),
      },
    }),
  ],
});

/** The slide's settings. In an application of decks the thumbnails beside it
 *  have its number and Move to… themselves (slide ADR 730). */
function slidePanel(
  list: PanelFieldList,
  application: boolean,
): PanelSchema["sections"] {
  const rows = rowsOf(list);
  return [
    noDeck(),
    noSlide(),
    {
      id: "layout",
      ...(application ? {} : { title: t(PANEL_TEXT.layout) }),
      visible: ON_SLIDE,
      rows: [
        row(rows, "layout", {
          style: "thumbnails",
          choices: { bind: SLIDE_BIND.layouts },
        }),
        ...(application
          ? [
              commandRow({
                command: MASTER_CMD.resetSlide,
                label: t(MASTERS.resetSlide),
              }),
            ]
          : []),
      ],
    },
    {
      id: "visibility",
      title: t(PANEL_TEXT.visibility),
      visible: ON_SLIDE,
      rows: [
        row(rows, "hidden", { label: t(PANEL_TEXT.hideSlide) }),
        textRow(t(PANEL_TEXT.hiddenExplained)),
      ],
    },
    ...(application ? [] : [position(rows)]),
  ];
}

function transitionPanel(list: PanelFieldList): PanelSchema["sections"] {
  const rows = rowsOf(list);
  const seconds = { stored: "ms", shown: "s" } as const;
  return [
    noDeck(),
    noSlide(),
    {
      id: "effect",
      title: t(PANEL_TEXT.effect),
      visible: ON_SLIDE,
      rows: [
        row(rows, "transitionKind", {
          label: t(PANEL_TEXT.effect),
          options: transitionOptions(),
        }),
        row(rows, "transitionDirection", {
          style: "segments",
          options: DIRECTIONS.map(([value, label]) => ({ value, label })),
          label: t(PANEL_TEXT.direction),
        }),
        row(rows, "transitionSpeed", {
          label: t(PANEL_TEXT.speed),
          options: [
            { value: "slow", label: t(PANEL_TEXT.speedSlow) },
            { value: "med", label: t(PANEL_TEXT.speedMed) },
            { value: "fast", label: t(PANEL_TEXT.speedFast) },
          ],
        }),
        row(rows, "transitionDuration", {
          time: seconds,
          label: t(PANEL_TEXT.duration),
        }),
        textRow(t(PANEL_TEXT.speedApproximates)),
      ],
    },
    {
      id: "advance",
      title: t(PANEL_TEXT.advance),
      visible: ON_SLIDE,
      rows: [
        row(rows, "advanceOnClick", { label: t(PANEL_TEXT.onClick) }),
        row(rows, "advanceAfter", {
          time: seconds,
          label: t(PANEL_TEXT.after),
          never: {
            label: t(PANEL_TEXT.never),
            toggle: t(PANEL_TEXT.automatically),
            onValue: 0,
          },
        }),
      ],
    },
  ];
}

function placeholderPanel(list: PanelFieldList): PanelSchema["sections"] {
  const rows = rowsOf(list);
  const picture = { bind: SLIDE_BIND.placeholderPicture };
  return [
    noDeck(),
    missing(
      "no-placeholder",
      SLIDE_BIND.noPlaceholder,
      PANEL_TEXT.selectPlaceholder,
    ),
    {
      id: "placeholder",
      visible: ON_PLACEHOLDER,
      rows: [
        textRow(
          { bind: SLIDE_BIND.placeholderRole },
          {
            label: t(PANEL_TEXT.role),
          },
        ),
        textRow({ bind: SLIDE_BIND.placeholderLayout }),
        // Only a placeholder that holds text has text to edit.
        row(rows, "content", {
          label: t(PANEL_TEXT.text),
          visible: { bind: SLIDE_BIND.placeholderText },
        }),
        textRow(
          { bind: SLIDE_BIND.placeholderName },
          {
            label: t(PANEL_TEXT.picture),
            visible: picture,
          },
        ),
        commandRow(
          { command: CROP_COMMAND, label: t(PANEL_TEXT.crop) },
          { visible: picture },
        ),
        commandRow(
          { command: REPLACE_IMAGE_COMMAND, label: t(PANEL_TEXT.replaceImage) },
          { visible: picture },
        ),
      ],
    },
    {
      id: "details",
      title: t(PANEL_TEXT.details),
      visible: ON_PLACEHOLDER,
      collapsible: true,
      defaultOpen: false,
      rows: [
        row(rows, "type", {
          readOnly: true,
          label: t(PANEL_TEXT.placeholderType),
        }),
        row(rows, "index", { readOnly: true, label: t(PANEL_TEXT.index) }),
      ],
    },
  ];
}

function deckPanel(list: PanelFieldList): PanelSchema["sections"] {
  const rows = rowsOf(list);
  const readOnly = (label: string) => ({ readOnly: true, label: t(label) });
  return [
    noDeck(PANEL_TEXT.openDeck),
    {
      id: "overview",
      visible: IN_DECK,
      rows: [
        textRow({ bind: SLIDE_BIND.deckSize }, { label: t(PANEL_TEXT.size) }),
        textRow(
          { bind: SLIDE_BIND.deckRatio },
          {
            label: t(PANEL_TEXT.ratio),
          },
        ),
        row(rows, "name", readOnly(PANEL_TEXT.name)),
        row(rows, "slideWidth", readOnly(PANEL_TEXT.slideWidth)),
        row(rows, "slideHeight", readOnly(PANEL_TEXT.slideHeight)),
        row(rows, "slideCount", readOnly(PANEL_TEXT.slideCount)),
        row(rows, "fonts", readOnly(PANEL_TEXT.fontNames)),
        commandRow({ command: SHOW_FONTS_COMMAND, label: t(PANEL_TEXT.fonts) }),
      ],
    },
  ];
}

const ARRANGED: Record<
  string,
  (list: PanelFieldList, application: boolean) => PanelSchema["sections"]
> = {
  "media.paged.slide.panel.slide": slidePanel,
  "media.paged.slide.panel.transition": transitionPanel,
  "media.paged.slide.panel.placeholder": placeholderPanel,
  "media.paged.slide.panel.deck": deckPanel,
};

function panelOf(list: PanelFieldList, application: boolean): PanelSchema {
  const arranged = ARRANGED[list.panel];
  const sections: PanelSchema["sections"] = arranged
    ? arranged(list, application)
    : [
        noDeck(),
        noSlide(),
        {
          rows: propertyRows(list.kind, list.fields, addressFor(list.kind), {
            labels: { notes: t(PANEL_TEXT.notes) },
          }) as PanelSchemaRow[],
        },
      ];
  return {
    id: list.panel,
    title: t(TITLES[list.panel] ?? list.panel),
    icon: "panel-pages",
    defaultDock: "right",
    ...(list.panel === "media.paged.slide.panel.deck"
      ? {
          header: {
            visible: IN_DECK,
            title: { bind: SLIDE_BIND.deckName },
            detail: { bind: SLIDE_BIND.deckSize },
            scope: t(PANEL_TEXT.entirePresentation),
          },
        }
      : {}),
    sections,
  };
}

/** One schema panel per field list, in declaration order, titled in the
 *  editor's language when they are registered. */
export const slidePanels = (application = false): readonly PanelSchema[] =>
  SLIDE_PANEL_FIELDS.map((list) => panelOf(list, application));
