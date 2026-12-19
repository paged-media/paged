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

// "Only this headline" (the brief's 16.05 and 16.02): the selected text's
// LOCAL differences from its styles, each beside the value the style would
// give it, with a reset that takes that one value off. The facts are the
// engine's provenance read (protocol 91, engine ADR 1389): a value set on
// the run or the paragraph is local, and what it shadows is the style's.
// A reset is `clearProperty` on the selected range for that one path, one
// write and one undo step: the style's value comes back, other local
// values (an inline emphasis) and the style's other uses stay as they are.

import { useEffect, useState } from "react";

import {
  Icon,
  clearPropertyMutation,
  mutateReported,
  pathWords,
  useCanvasClient,
  useContentSelection,
  useStoryRange,
} from "@paged-media/shell";
import {
  onDocumentChange,
  type PropertyFact,
  type ValueSource,
} from "@paged-media/client";
import { defineMessages, useStrings } from "@paged-media/strings";

import { storyRangeAddress } from "../../document/story-range";
import { sectionsIn } from "../options/section-strings";
import { labelOfPath } from "./style-draft-lines";
import { STYLE_SECTIONS } from "./style-options-panel";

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

/** A local fact: its path, its value and the value it shadows. */
export interface LocalDifference {
  path: string;
  value: unknown;
  unit: string | null;
  /** The style's (or the default's) value it shadows; undefined when
   *  nothing below sets it. */
  inherited: unknown;
  inheritedSource: ValueSource | null;
}

const isLocal = (s: ValueSource) =>
  s.kind === "character" || s.kind === "paragraph";

/** The local facts of a provenance answer, writable ones only (a reset
 *  needs the path that writes them). */
export function localDifferences(
  facts: readonly PropertyFact[],
  only?: (path: string) => boolean,
): LocalDifference[] {
  const out: LocalDifference[] = [];
  for (const f of facts) {
    if (!f.path || !isLocal(f.source)) continue;
    if (only && !only(f.path)) continue;
    const under = f.shadowed.find((s) => !isLocal(s.source));
    out.push({
      path: f.path,
      value: f.value,
      unit: f.unit,
      inherited: under?.value,
      inheritedSource: under?.source ?? null,
    });
  }
  return out;
}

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

/** The selection's local differences, read again on every change. */
export function useLocalDifferences(only?: (path: string) => boolean): {
  address: string | null;
  differences: LocalDifference[] | null;
  error: string | null;
} {
  const client = useCanvasClient();
  const { contentSelection } = useContentSelection();
  // The selection as a story range, in story characters; none in a cell.
  const address = storyRangeAddress(useStoryRange(contentSelection));
  const [tick, setTick] = useState(0);
  useEffect(
    () => onDocumentChange(client, () => setTick((n) => n + 1)),
    [client],
  );
  const [read, setRead] = useState<{
    address: string;
    facts: PropertyFact[] | null;
    error: string | null;
  } | null>(null);
  useEffect(() => {
    if (!address) return;
    let cancelled = false;
    void client
      .provenance({ items: [{ address, paths: [] }] })
      .then((report) => {
        if (cancelled) return;
        const item = report.items[0];
        setRead({
          address,
          facts: item?.found ? item.facts : [],
          error: item && !item.found ? item.error : null,
        });
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setRead({
          address,
          facts: null,
          error: err instanceof Error ? err.message : String(err),
        });
      });
    return () => {
      cancelled = true;
    };
  }, [client, address, tick]);
  if (!address || !read || read.address !== address)
    return { address, differences: null, error: null };
  return {
    address,
    differences: read.facts ? localDifferences(read.facts, only) : null,
    error: read.error,
  };
}

/** The block under the list: each local value beside the style's, with its
 *  reset. One difference is two lines, the heading with its reset and the two
 *  values; more are a line each. Where nothing differs only a tall dock says
 *  so. */
export function LocalDifferences({
  heading,
  read,
}: {
  /** Names what is selected ("Only this headline"); default "Only this
   *  selection". */
  heading?: string;
  /** The selection's differences (`useLocalDifferences`). */
  read: ReturnType<typeof useLocalDifferences>;
}) {
  const strings = useStrings();
  const client = useCanvasClient();
  const { address, differences, error } = read;
  if (!address) return null;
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
  const title = (
    <h3 className="pg-panel-heading">{heading ?? strings.t(M.heading)}</h3>
  );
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
      aria-label={heading ?? strings.t(M.heading)}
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
