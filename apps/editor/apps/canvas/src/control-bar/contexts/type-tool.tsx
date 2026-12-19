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

// The Type tool's bar (Direct Layout 09.28, editor ADR 1255), in the
// context of the Type tool in hand:
//
//   Type       both gestures, said before the pointer lands: a click
//              places the caret, a drag draws a new frame.
//   New text   what a new text frame's text is set in: the paragraph
//              style, the font and the size. They are the document's text
//              defaults (engine ADR 1389), read from `documentMeta()` and
//              written by `setTextDefaults`, so each change is one undo
//              step and is saved with the document; the story a new frame
//              creates takes them, whatever inserted it.
//
// Both groups step aside while text is selected: the bar is then the
// selection's text bar.
//
// The brief's Leading and Columns are not here: the text defaults hold no
// leading and no column count (`TextDefaults`, `Mutation::SetTextDefaults`),
// and a bar control that wrote nothing would be a lie.

import type { FontSummary, TextDefaults } from "@paged-media/client";
import {
  useCanvasClient,
  useCollection,
  type ControlContribution,
  type ControlGroupContribution,
} from "@paged-media/shell";
import { BAR_CONTEXT, toolContext } from "@paged-media/shell/control-bar-ui";
import { defineMessages, t, useStrings } from "@paged-media/strings";

import { cleanStyleName, NumField, useStyleRows } from "../fields";
import { BarButton, BarChoice, BarReadout } from "./kit";
import { useDocumentRead } from "./reads";
import { barContribution, type BarContribution } from "./types";

export const TYPE_TOOL_ID = "paged.tool.type";

export const TT = defineMessages("app.typeTool", {
  type: "Type",
  click: "Click",
  clickPlacesCaret: "Place caret",
  clickTitle: "A click in a story places the caret there",
  drag: "Drag",
  dragNewFrame: "New frame",
  dragTitle: "A drag in blank space draws a new text frame",
  newText: "New text",
  style: "Style",
  styleTitle: "The paragraph style a new text frame's text takes",
  font: "Font",
  fontTitle: "The font a new text frame's text is set in",
  size: "Size",
  sizeTitle: "The size a new text frame's text is set in",
  fromStyles: "From the style",
  reset: "Reset",
  resetTitle: "New text frames take their styles' look again",
  textSelected: "The selected text has its own controls",
});

const TYPE_CONTEXTS = [toolContext(TYPE_TOOL_ID)] as const;

/** Available while no text is selected: then the text controls are the
 *  selection's. */
const noTextSelected = (s: { contexts: readonly string[] }) =>
  s.contexts.includes(BAR_CONTEXT.text) || s.contexts.includes(BAR_CONTEXT.cell)
    ? { available: false as const, reason: t(TT.textSelected) }
    : { available: true as const };

/** The text defaults as `setTextDefaults` takes them: every field, so the
 *  write keeps what it does not change. */
export function textDefaultsMutation(defaults: TextDefaults) {
  return {
    op: "setTextDefaults" as const,
    args: {
      paragraphStyle: defaults.paragraphStyle ?? null,
      characterStyle: defaults.characterStyle ?? null,
      fontFamily: defaults.fontFamily ?? null,
      fontStyle: defaults.fontStyle ?? null,
      pointSize: defaults.pointSize ?? null,
    },
  };
}

/** The document's text defaults, read again on every change, and a write
 *  that changes the fields it names and keeps the rest (one undo step). */
function useTextDefaults() {
  const client = useCanvasClient();
  const defaults = useDocumentRead("textDefaults", () =>
    client.documentMeta().then((m) => m.textDefaults ?? {}),
  );
  const write = (change: Partial<TextDefaults>) => {
    if (!defaults) return;
    void client
      .mutate(textDefaultsMutation({ ...defaults, ...change }))
      .catch(() => {});
  };
  return { defaults, write };
}

function TypeClick() {
  const strings = useStrings();
  return (
    <BarReadout testId="type-click" title={strings.t(TT.clickTitle)}>
      {strings.t(TT.clickPlacesCaret)}
    </BarReadout>
  );
}

function TypeDrag() {
  const strings = useStrings();
  return (
    <BarReadout testId="type-drag" title={strings.t(TT.dragTitle)}>
      {strings.t(TT.dragNewFrame)}
    </BarReadout>
  );
}

function DefaultStyle() {
  const strings = useStrings();
  const { defaults, write } = useTextDefaults();
  const rows = useStyleRows("paragraphStyles");
  return (
    <span title={strings.t(TT.styleTitle)} style={{ display: "inline-flex" }}>
      <BarChoice
        testId="type-default-style"
        label={strings.t(TT.style)}
        value={defaults?.paragraphStyle ?? null}
        placeholder={strings.t(TT.fromStyles)}
        options={rows.map((r) => [r.selfId, cleanStyleName(r.name)] as const)}
        disabled={!defaults}
        onChange={(paragraphStyle) => write({ paragraphStyle })}
      />
    </span>
  );
}

function DefaultFont() {
  const strings = useStrings();
  const { defaults, write } = useTextDefaults();
  const fonts = useCollection<FontSummary>("fonts") ?? [];
  const current = defaults?.fontFamily ?? null;
  const families = fonts.map((f) => f.family);
  // A family set before that the document no longer uses stays shown.
  if (current && !families.includes(current)) families.push(current);
  return (
    <span title={strings.t(TT.fontTitle)} style={{ display: "inline-flex" }}>
      <BarChoice
        testId="type-default-font"
        label={strings.t(TT.font)}
        value={current}
        placeholder={strings.t(TT.fromStyles)}
        options={families.map((f) => [f, f] as const)}
        disabled={!defaults}
        // A face belongs to its family: a new family takes its own regular.
        onChange={(fontFamily) => write({ fontFamily, fontStyle: undefined })}
      />
    </span>
  );
}

function DefaultSize() {
  const strings = useStrings();
  const { defaults, write } = useTextDefaults();
  return (
    <NumField
      bareLabel
      label={strings.t(TT.size)}
      title={strings.t(TT.sizeTitle)}
      value={defaults?.pointSize ?? null}
      placeholder={strings.t(TT.fromStyles)}
      unit="pt"
      min={0.1}
      max={1296}
      onCommit={defaults ? (pointSize) => write({ pointSize }) : null}
      testId="type-default-size"
    />
  );
}

/** Clear the defaults: new text takes its styles' look (one undo step). */
function ResetDefaults() {
  const strings = useStrings();
  const client = useCanvasClient();
  const { defaults } = useTextDefaults();
  const set =
    !!defaults && Object.values(defaults).some((v) => v != null && v !== "");
  return (
    <BarButton
      testId="type-defaults-reset"
      title={strings.t(TT.resetTitle)}
      disabled={!set}
      onClick={() =>
        void client.mutate(textDefaultsMutation({})).catch(() => {})
      }
    >
      {strings.t(TT.reset)}
    </BarButton>
  );
}

export function typeToolContribution(): BarContribution {
  const { g, c } = barContribution();
  const groups: ControlGroupContribution[] = [
    g("typeTool", t(TT.type), TYPE_CONTEXTS, 10, {
      priority: 70,
      collapse: "label",
    }),
    g("typeDefaults", t(TT.newText), TYPE_CONTEXTS, 20, {
      priority: 80,
      collapse: "label",
      detail: { panel: "paged.character" },
    }),
  ];
  const controls: ControlContribution[] = [
    c("typeClick", "typeTool", t(TT.click), TYPE_CONTEXTS, {
      type: "readout",
      minWidth: 72,
      availability: noTextSelected,
      render: TypeClick,
    }),
    c("typeDrag", "typeTool", t(TT.drag), TYPE_CONTEXTS, {
      type: "readout",
      minWidth: 72,
      availability: noTextSelected,
      render: TypeDrag,
    }),
    c("typeDefaultStyle", "typeDefaults", t(TT.style), TYPE_CONTEXTS, {
      type: "select",
      minWidth: 140,
      priority: 80,
      availability: noTextSelected,
      aliases: ["paragraph style", "default"],
      render: DefaultStyle,
    }),
    c("typeDefaultFont", "typeDefaults", t(TT.font), TYPE_CONTEXTS, {
      type: "select",
      minWidth: 140,
      priority: 75,
      availability: noTextSelected,
      aliases: ["font family", "typeface", "default"],
      render: DefaultFont,
    }),
    c("typeDefaultSize", "typeDefaults", t(TT.size), TYPE_CONTEXTS, {
      type: "number",
      unitPolicy: "points",
      minWidth: 64,
      priority: 75,
      availability: noTextSelected,
      aliases: ["point size", "default"],
      render: DefaultSize,
    }),
    c("typeDefaultsReset", "typeDefaults", t(TT.reset), TYPE_CONTEXTS, {
      type: "action",
      minWidth: 56,
      priority: 30,
      availability: noTextSelected,
      render: ResetDefaults,
    }),
  ];
  return { groups, controls };
}
