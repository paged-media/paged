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

// The copy editor's bar (study 09.76; engine ADR 1399): a caret in a
// template field's text, in a session that fills the template, shows what
// the field allows beside the text bar. The field, its paragraph style as
// a readout (the template keeps the typography), the limit, how much of it
// is used, whether the text fits every place it goes to, and the next
// field. Where it does not fit, the remedy the author approved is the
// route offered; nothing here widens what the host granted, and the
// object bar's fields (a pinned Transform control too) stay refused by
// the engine for the locked frame.

import type { TemplateFieldSummary } from "@paged-media/client";
import {
  useCanvasClient,
  useContentSelection,
  useObjectProperty,
  type ControlContribution,
  type ControlGroupContribution,
} from "@paged-media/shell";
import { BAR_CONTEXT } from "@paged-media/shell/control-bar-ui";
import { defineMessages, t, useStrings } from "@paged-media/strings";

import { BarButton, BarReadout } from "./kit";
import { useDocumentRead } from "./reads";
import { barContribution, type BarContribution } from "./types";

const FIELD = [BAR_CONTEXT.field] as const;

export const CF = defineMessages("app.copyField", {
  group: "Field",
  field: "Field",
  style: "Style",
  styleTitle: "The template sets the type: the style is shown, not chosen",
  limit: "Limit",
  limitValue: "{count, plural, one {# character} other {# characters}}",
  noLimit: "No limit",
  used: "Used",
  usedOf: "{used} of {max}",
  fit: "Fit",
  fits: "Fits",
  tooLong: "Too long",
  takeLines: "{lines, plural, one {Use one line} other {Use # lines}}",
  takeLinesTitle: "The remedy the template approves: keeps the text whole",
  next: "Next",
  nextTitle: "Go to the next field: {field}",
  last: "Last field",
});

/** The field whose text holds the caret, and the place it is in. */
function useCaretField(): {
  row: TemplateFieldSummary;
  rows: readonly TemplateFieldSummary[];
} | null {
  const client = useCanvasClient();
  const { contentSelection } = useContentSelection();
  const story = contentSelection?.storyId ?? null;
  const rows = useDocumentRead("templateFields", () => client.templateFields());
  if (!story || !rows) return null;
  const row = rows.find(
    (r) =>
      r.storyId === story || (r.targets ?? []).some((x) => x.storyId === story),
  );
  return row ? { row, rows } : null;
}

const length = (row: TemplateFieldSummary) =>
  row.value?.kind === "text" ? [...row.value.text].length : 0;

function FieldName() {
  const at = useCaretField();
  return (
    <BarReadout testId="copy-field">
      {at ? (at.row.field.label ?? at.row.field.name) : "—"}
    </BarReadout>
  );
}

function FieldStyle() {
  const strings = useStrings();
  const style = useObjectProperty({
    path: "appliedParagraphStyle",
    scope: "content",
  });
  const s = style.state;
  const id = s.state === "value" && typeof s.value === "string" ? s.value : "";
  const name = id
    .replace(/^ParagraphStyle\//, "")
    .replace(/^\$ID\//, "")
    .replace(/^\[|\]$/g, "");
  return (
    <BarReadout testId="copy-style" title={strings.t(CF.styleTitle)}>
      {name || "—"}
    </BarReadout>
  );
}

function FieldLimit() {
  const strings = useStrings();
  const at = useCaretField();
  const max = at?.row.field.constraints?.maxLength ?? null;
  return (
    <BarReadout testId="copy-limit">
      {!at
        ? "—"
        : max === null
          ? strings.t(CF.noLimit)
          : strings.t(CF.limitValue, { count: max })}
    </BarReadout>
  );
}

function FieldUsed() {
  const strings = useStrings();
  const at = useCaretField();
  const max = at?.row.field.constraints?.maxLength ?? null;
  return (
    <BarReadout testId="copy-used">
      {!at
        ? "—"
        : max === null
          ? String(length(at.row))
          : strings.t(CF.usedOf, { used: length(at.row), max })}
    </BarReadout>
  );
}

function FieldFitControl() {
  const strings = useStrings();
  const client = useCanvasClient();
  const at = useCaretField();
  if (!at) return <BarReadout testId="copy-fit">—</BarReadout>;
  const { row } = at;
  const fits = typeof row.fits === "boolean" ? row.fits : !row.overset;
  if (fits)
    return (
      <BarReadout testId="copy-fit">
        <span data-copy-fit="fits">{strings.t(CF.fits)}</span>
      </BarReadout>
    );
  // The permitted route: the first approved remedy where it does not fit.
  const target = (row.targets ?? []).find((x) => !x.fits) ?? null;
  const remedy = row.field.constraints?.remedies?.[0] ?? null;
  if (!target || !remedy || target.remedy)
    return (
      <BarReadout testId="copy-fit">
        <span data-copy-fit="tooLong">{strings.t(CF.tooLong)}</span>
      </BarReadout>
    );
  return (
    <BarButton
      testId="copy-fit"
      title={strings.t(CF.takeLinesTitle)}
      onClick={() =>
        void client.mutate({
          op: "applyFieldRemedy",
          args: { field: row.field.name, frameId: target.itemId, remedy },
        })
      }
    >
      <span data-copy-fit="remedy">
        {strings.t(CF.takeLines, { lines: remedy.lines })}
      </span>
    </BarButton>
  );
}

function NextField() {
  const strings = useStrings();
  const at = useCaretField();
  const { setContentSelection } = useContentSelection();
  const text = (at?.rows ?? []).filter((r) => r.storyId);
  const here = at ? text.indexOf(at.row) : -1;
  const next = here >= 0 ? (text[here + 1] ?? null) : null;
  if (!next)
    return (
      <BarReadout testId="copy-next">
        {at ? strings.t(CF.last) : "—"}
      </BarReadout>
    );
  const name = next.field.label ?? next.field.name;
  return (
    <BarButton
      testId="copy-next"
      title={strings.t(CF.nextTitle, { field: name })}
      onClick={() =>
        setContentSelection({ storyId: next.storyId!, start: 0, end: 0 })
      }
    >
      {name}
    </BarButton>
  );
}

export function copyFieldContribution(): BarContribution {
  const { g, c } = barContribution();
  const groups: ControlGroupContribution[] = [
    // Ahead of the text bar's groups (10–80): the field is what the bar
    // is for here.
    g("copyField", t(CF.group), FIELD, 5, {
      priority: 95,
      collapse: "label",
    }),
  ];
  const controls: ControlContribution[] = [
    c("copyField", "copyField", t(CF.field), FIELD, {
      type: "readout",
      minWidth: 80,
      render: FieldName,
    }),
    c("copyStyle", "copyField", t(CF.style), FIELD, {
      type: "readout",
      minWidth: 96,
      render: FieldStyle,
    }),
    c("copyLimit", "copyField", t(CF.limit), FIELD, {
      type: "readout",
      minWidth: 88,
      render: FieldLimit,
    }),
    c("copyUsed", "copyField", t(CF.used), FIELD, {
      type: "readout",
      minWidth: 64,
      render: FieldUsed,
    }),
    c("copyFit", "copyField", t(CF.fit), FIELD, {
      minWidth: 64,
      render: FieldFitControl,
    }),
    c("copyNext", "copyField", t(CF.next), FIELD, {
      type: "action",
      minWidth: 64,
      render: NextField,
    }),
  ];
  return { groups, controls };
}
