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

// The selected text's local differences, listed (local-differences.tsx
// reads them).

import {
  Icon,
  clearPropertyMutation,
  mutateReported,
  pathWords,
  useCanvasClient,
} from "@paged-media/shell";
import { defineMessages, useStrings } from "@paged-media/strings";

import { sectionsIn } from "../options/section-strings";
import type { LocalDifference } from "./local-differences";
import { labelOfPath } from "./style-draft-lines";
import { STYLE_SECTIONS } from "./style-sections";

const M = defineMessages("app.localDifferences", {
  heading: "Only this selection",
  none: "No local differences: the selection follows its styles.",
  styleValue: "Style {value}",
  localValue: "Local {value}",
  noStyleValue: "Style default",
  reset: "Reset {property}",
  resetTitle: "Take this local value off; the style's value applies again",
  resetAction: "reset a local value",
  failed: "The local differences could not be read.",
});

/** `106 pt` from a fact's value and unit. */
export function factValueText(value: unknown, unit: string | null): string {
  if (typeof value === "number") {
    const n = Math.round(value * 100) / 100;
    return unit ? `${n} ${unit}` : String(n);
  }
  if (value && typeof value === "object" && "value" in value)
    return factValueText((value as { value: unknown }).value, unit);
  if (typeof value === "string") return value.slice(value.lastIndexOf("/") + 1);
  return JSON.stringify(value);
}

/** The block under the list: each local value beside the style's, with its
 *  reset. One difference is two lines, the heading with its reset and the two
 *  values; more are a line each. Where nothing differs only a tall dock says
 *  so. */
export function LocalDifferencesList({
  address,
  differences,
  error,
}: {
  address: string;
  differences: LocalDifference[] | null;
  error: string | null;
}) {
  const strings = useStrings();
  const client = useCanvasClient();
  const sections = sectionsIn(strings, STYLE_SECTIONS.paragraph);
  const rows = (differences ?? []).map((d) => {
    const property = labelOfPath(sections, d.path) ?? pathWords(d.path);
    return {
      ...d,
      property,
      resetWords: strings.t(M.reset, {
        property: strings.locale.startsWith("en")
          ? property.charAt(0).toLowerCase() + property.slice(1)
          : property,
      }),
    };
  });
  const reset = (path: string) => {
    const mutation = clearPropertyMutation([address], path);
    if (mutation)
      void mutateReported(client, mutation, {
        action: strings.t(M.resetAction),
      });
  };
  const title = <h3 className="pg-panel-heading">{strings.t(M.heading)}</h3>;
  const styleValue = (d: LocalDifference) => (
    <span data-style-value="">
      {d.inherited === undefined ? (
        strings.t(M.noStyleValue)
      ) : (
        <Named
          words={strings.t(M.styleValue, { value: MARK })}
          value={factValueText(d.inherited, d.unit)}
        />
      )}
    </span>
  );
  const localValue = (d: LocalDifference) => (
    <span data-local-value="">
      <Named
        words={strings.t(M.localValue, { value: MARK })}
        value={factValueText(d.value, d.unit)}
      />
    </span>
  );
  const only = rows.length === 1 ? rows[0]! : null;
  return (
    <section
      className={`pg-local ${rows.length > 0 || error ? "" : "pg-tall-only"}`}
      aria-label={strings.t(M.heading)}
      data-local-differences={
        error ? "failed" : differences ? String(differences.length) : "reading"
      }
    >
      {only ? (
        <div data-local-difference={only.path}>
          <div className="pg-local-head">
            {title}
            <button
              type="button"
              data-reset-local={only.path}
              title={strings.t(M.resetTitle)}
              className="pg-text-button pg-link-button"
              onClick={() => reset(only.path)}
            >
              {only.resetWords}
            </button>
          </div>
          <div className="pg-local-values">
            {styleValue(only)}
            {localValue(only)}
          </div>
        </div>
      ) : (
        <div className="pg-local-head">{title}</div>
      )}
      {error && (
        <div className="pg-panel-note" data-local-differences-failed="">
          {strings.t(M.failed)}
        </div>
      )}
      {differences?.length === 0 && (
        <div className="pg-panel-note">{strings.t(M.none)}</div>
      )}
      {!only &&
        rows.map((d) => (
          <div
            key={d.path}
            className="pg-local-row"
            data-local-difference={d.path}
          >
            <span className="pg-local-name" title={d.property}>
              {d.property}
            </span>
            {styleValue(d)}
            {localValue(d)}
            <button
              type="button"
              data-reset-local={d.path}
              aria-label={d.resetWords}
              title={`${d.resetWords}: ${strings.t(M.resetTitle)}`}
              className="pg-icon-button"
              onClick={() => reset(d.path)}
            >
              <Icon name="ui-reset" size={16} />
            </button>
          </div>
        ))}
    </section>
  );
}

/** Where a message's value stands. */
const MARK = "\u0000";

/** "Local 106 pt", its value marked. */
function Named({ words, value }: { words: string; value: string }) {
  const [before = "", after = ""] = words.split(MARK);
  return (
    <>
      {before}
      <b>{value}</b>
      {after}
    </>
  );
}
