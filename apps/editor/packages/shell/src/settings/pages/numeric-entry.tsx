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

// Settings ▸ Numeric entry (Direct Layout ST, the brief's 12.14): a
// practice field and what each key does to it, in the display unit and
// the language's decimal separator. The field is the editor's one numeric
// field: it writes numbers without grouping ("1,125 in" in German), steps
// from the stored measurement until the user types, and offers both
// readings of a pasted number that could be thousands. The sample is
// this page's alone: nothing is stored and no document changes.

import { useState } from "react";
import { defineMessages, useStrings } from "@paged-media/strings";
import {
  adaptiveDigits,
  decimalSeparator,
  formatNumber,
  NumericField,
  POINTS_PER_UNIT,
  unitDigits,
  useDocumentUnit,
  type LengthUnit,
} from "@paged-media/ui";

import { PageNote } from "../rows";
import { UNITS } from "./units-messages";
import { primaryKeyLabel } from "./shortcuts";

export const NUMERIC_ENTRY = defineMessages("settings.numericEntry", {
  displayUnit: "Display unit",
  tryValue: "Try a value",
  positionX: "Position X",
  interpreted: "Interpreted value",
  stepOnce: "Step once",
  fineStep: "Fine step · {key}",
  largeStep: "Large step · {key}",
  mixed: "Mixed selections",
  relative: "Relative edits",
  noteComma:
    "Here, a comma marks the decimal. Check an ambiguous pasted value before applying it.",
  notePoint:
    "Here, a point marks the decimal. Check an ambiguous pasted value before applying it.",
  reset: "Reset sample",
  step: "Try a step",
});

/** The sample's value: 9 pt, a position small enough to read in any unit. */
export const SAMPLE_PT = 9;
/** The field's step in its unit, as every length field has it. */
const STEP = 1;

export function NumericEntryPage() {
  const strings = useStrings();
  const t = strings.t;
  const unit = useDocumentUnit();
  const decimal = decimalSeparator(strings.locale);
  const [samplePt, setSample] = useState(SAMPLE_PT);
  const per = POINTS_PER_UNIT[unit];
  const digits = unitDigits(unit);
  /** A length in `in` as the field writes it. */
  const length = (pt: number, as: LengthUnit = unit) => {
    const shown = pt / POINTS_PER_UNIT[as];
    const places = adaptiveDigits(shown, unitDigits(as), STEP);
    return `${formatNumber(shown, places, decimal)} ${as}`;
  };
  const alt = primaryKeyLabel() === "⌘" ? "Option" : "Alt";
  const rows: readonly [string, string, string][] = [
    ["interpreted", t(NUMERIC_ENTRY.interpreted), length(samplePt, "pt")],
    ["step", t(NUMERIC_ENTRY.stepOnce), length(samplePt + STEP * per)],
    [
      "fine",
      t(NUMERIC_ENTRY.fineStep, { key: alt }),
      `${formatNumber(STEP / 10, digits, decimal)} ${unit}`,
    ],
    [
      "large",
      t(NUMERIC_ENTRY.largeStep, { key: "Shift" }),
      `${formatNumber(STEP * 10, digits, decimal)} ${unit}`,
    ],
    ["mixed", t(NUMERIC_ENTRY.mixed), t(NUMERIC_ENTRY.relative)],
  ];
  return (
    <div data-numeric-entry-page="">
      <div style={rowStyle} data-numeric-entry-row="unit">
        <span>{t(NUMERIC_ENTRY.displayUnit)}</span>
        <span data-numeric-entry-value="unit">{t(UNITS[unit])}</span>
      </div>
      <div style={{ ...rowStyle, alignItems: "flex-start" }}>
        <span>{t(NUMERIC_ENTRY.tryValue)}</span>
        <span data-numeric-practice="" style={{ width: 180 }}>
          <NumericField
            length
            label="X"
            aria-label={t(NUMERIC_ENTRY.positionX)}
            step={STEP}
            value={samplePt}
            onCommit={(pt) => setSample(pt)}
          />
        </span>
      </div>
      {rows.map(([id, label, value]) => (
        <div key={id} style={rowStyle} data-numeric-entry-row={id}>
          <span>{label}</span>
          <span data-numeric-entry-value={id} style={valueStyle}>
            {value}
          </span>
        </div>
      ))}
      <PageNote>
        <span data-numeric-entry-note="">
          {t(
            decimal === "," ? NUMERIC_ENTRY.noteComma : NUMERIC_ENTRY.notePoint,
          )}
        </span>
      </PageNote>
      <div style={{ display: "flex", gap: 8, marginTop: 12 }}>
        <button
          type="button"
          data-numeric-entry-step=""
          className="pg-outline-button"
          onClick={() => setSample(samplePt + STEP * per)}
        >
          {t(NUMERIC_ENTRY.step)}
        </button>
        <button
          type="button"
          data-numeric-entry-reset=""
          disabled={samplePt === SAMPLE_PT}
          className="pg-outline-button"
          onClick={() => setSample(SAMPLE_PT)}
        >
          {t(NUMERIC_ENTRY.reset)}
        </button>
      </div>
    </div>
  );
}

const rowStyle = {
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: 12,
  padding: "6px 0",
} as const;

const valueStyle = { fontVariantNumeric: "tabular-nums" } as const;
