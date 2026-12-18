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

// A group's summary in its label form (editor ADR 1254; study 09.75): when
// a narrow bar shrinks a group to its label, the line under the label is
// what the group's fields hold, not their names ("112 / 106 pt"), and a
// local override stays readable there ("Local leading"). It opens the
// group in More, where the same fields keep their values and drafts.
// Property controls are read through the same door as their fields; a
// control with its own render and no property is named by its label.

import type { ControlContribution } from "@paged-media/plugin-api";
import { useStrings } from "@paged-media/strings";

import { useObjectField } from "../../catalog/object-field";
import { optionsFor } from "../../catalog/property-field-model";
import {
  usePropertyProvenance,
  withProvenance,
} from "../../catalog/property-provenance";
import { useOptionalContentSelection } from "../../state/content-selection-context";
import { isUnresolved } from "../../catalog/unresolved";
import { BAR_CONTEXT } from "./contexts";
import { CONTROL_BAR as M } from "./messages";

function numberOf(value: unknown): number | null {
  if (typeof value === "number") return value;
  if (
    value &&
    typeof value === "object" &&
    typeof (value as { value?: unknown }).value === "number"
  )
    return (value as { value: number }).value;
  return null;
}

/** One control's share of the summary. */
function ControlSummary({
  control,
  context,
  unit,
}: {
  control: ControlContribution;
  context: string;
  /** Write the unit (" pt"); not when the next value has the same one. */
  unit: boolean;
}) {
  const strings = useStrings();
  const path = control.property!;
  const scope =
    context === BAR_CONTEXT.text || context === BAR_CONTEXT.cell
      ? "content"
      : "element";
  const field = useObjectField({ path, scope });
  const provenance = usePropertyProvenance(path, {
    addresses: field.addresses,
    scope,
  });
  const contentSelection = useOptionalContentSelection()?.contentSelection;
  const textSelected = scope === "content" && !!contentSelection;
  const s = withProvenance(field.state, provenance);
  const value = "value" in s ? s.value : null;
  let text: string;
  if (isUnresolved(field, textSelected)) text = "…";
  else if (s.state === "mixed") text = strings.t(M.mixedShort);
  else if (field.row?.type.kind === "enum" && typeof value === "string")
    text =
      optionsFor(field.row.type).find((o) => o.value === value)?.label ?? value;
  else {
    const n =
      numberOf(value) ??
      (typeof field.row?.default === "number" ? field.row.default : null);
    text =
      n === null
        ? strings.t(M.auto)
        : `${Math.round(n * 100) / 100}${unit && control.unitPolicy === "points" ? " pt" : ""}`;
  }
  return (
    <span
      data-summary-control={control.id}
      data-summary-local={s.state === "local" ? "" : undefined}
    >
      {text}
      {s.state === "local" ? (
        <span data-summary-local-badge="" style={localStyle}>
          {strings.t(M.localName, { name: control.label })}
        </span>
      ) : null}
    </span>
  );
}

/** What a label-form group's fields hold, joined by " / ". */
export function BarGroupSummary({
  controls,
  contexts,
}: {
  controls: readonly ControlContribution[];
  contexts: readonly string[];
}) {
  return (
    <span data-bar-summary="">
      {controls.map((c, i) => {
        const context =
          contexts.find((x) => c.contexts.includes(x)) ?? contexts[0]!;
        return (
          <span key={c.id}>
            {i > 0 ? " / " : null}
            {c.property ? (
              <ControlSummary
                control={c}
                context={context}
                unit={controls[i + 1]?.unitPolicy !== c.unitPolicy}
              />
            ) : (
              c.label
            )}
          </span>
        );
      })}
    </span>
  );
}

const localStyle: React.CSSProperties = {
  marginLeft: 6,
  color: "var(--pg-primary)",
  fontSize: 10.5,
  fontWeight: 600,
};
