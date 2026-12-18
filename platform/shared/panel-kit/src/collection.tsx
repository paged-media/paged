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

// A linked collection: a field whose value is an entry of a document
// collection (a paragraph style, a swatch), chosen by IDENTITY (Direct
// Layout 11.06).
//
//   · The value is the entry's id, never its name: a renamed entry stays
//     the chosen one, and the label follows the rename.
//   · Two entries with one name (a "Feature title" in Headings and one in
//     Archive) read with their group path ("Feature title · Archive");
//     a name nobody else has reads alone. A use count shows when known.
//   · A long collection gets a filter (`CollectionFilter`) over names and
//     group paths. The current value never drops out of the choices while
//     the filter hides it: it is pinned first, apart from the matches.
//
// The choices are plain data (`collectionChoices`), so a field keeps its
// own native select (the editor's kit select, a module's) and only the
// filter is a component here.

import * as React from "react";
import {
  defineMessages,
  useStrings,
  type Params,
  type Strings,
} from "@paged-media/strings";

import { useFieldName } from "./labels";
import { color, font } from "./tokens";

const M = defineMessages("panelCollection", {
  find: "Find by name or group",
  current: "Current",
  mixed: "Mixed",
  uses: "{count, plural, one {# use} other {# uses}}",
  withGroup: "{name} · {group}",
  withUses: "{label} · {uses}",
});

/** One entry of a collection. */
export interface CollectionEntry {
  /** Its identity (an IDML `Self`): what a field stores. */
  id: string;
  name: string;
  /** Its group path, outermost first (`["Headings"]`). */
  group?: readonly string[];
  /** How many places use it, when known. */
  uses?: number;
}

/** One choice a field offers. */
export interface CollectionChoice {
  id: string;
  /** The words shown: the name, the group path where names collide, the
   *  use count when known. */
  label: string;
  /** The full group path and name, for a tooltip. */
  title: string;
}

export interface CollectionChoices {
  /** The current entry when the filter hides it, pinned first; else null. */
  pinned: CollectionChoice | null;
  /** The entries the filter keeps, in collection order. */
  choices: CollectionChoice[];
}

/** The group path an IDML `Self` encodes (`ParagraphStyle/Headings%3aFeature
 *  title` is in Headings); none for an entry at the top. */
export function groupPathOfSelf(selfId: string): string[] | undefined {
  const slash = selfId.indexOf("/");
  const parts = selfId.slice(slash + 1).split(/%3a/i);
  if (parts.length < 2) return undefined;
  return parts.slice(0, -1).map((p) => {
    try {
      return decodeURIComponent(p);
    } catch {
      return p;
    }
  });
}

/** The choices a field offers for `value` under `query`. */
export function collectionChoices(
  strings: Strings,
  entries: readonly CollectionEntry[],
  value: string | null,
  query = "",
): CollectionChoices {
  const t = (key: string, params?: Params) => strings.t(key, params);
  const count = new Map<string, number>();
  for (const e of entries) count.set(e.name, (count.get(e.name) ?? 0) + 1);
  const choice = (e: CollectionEntry): CollectionChoice => {
    const path = (e.group ?? []).join(" › ");
    const named =
      (count.get(e.name) ?? 0) > 1 && path !== ""
        ? t(M.withGroup, { name: e.name, group: path })
        : e.name;
    const label =
      e.uses === undefined
        ? named
        : t(M.withUses, { label: named, uses: t(M.uses, { count: e.uses }) });
    return {
      id: e.id,
      label,
      title: path === "" ? e.name : `${path} › ${e.name}`,
    };
  };
  const q = query.trim().toLocaleLowerCase();
  const kept =
    q === ""
      ? entries
      : entries.filter((e) =>
          [e.name, ...(e.group ?? [])].some((w) =>
            w.toLocaleLowerCase().includes(q),
          ),
        );
  const current = entries.find((e) => e.id === value);
  const pinned = current && !kept.includes(current) ? choice(current) : null;
  return { pinned, choices: kept.map(choice) };
}

/** The words of a collection field, for callers that draw their own
 *  select ("Current", "Mixed"). */
export function useCollectionWords(): {
  current: string;
  mixed: string;
  choices: (
    entries: readonly CollectionEntry[],
    value: string | null,
    query?: string,
  ) => CollectionChoices;
} {
  const strings = useStrings();
  return {
    current: strings.t(M.current),
    mixed: strings.t(M.mixed),
    choices: (entries, value, query) =>
      collectionChoices(strings, entries, value, query),
  };
}

/** The filter of a long collection field: a search box over names and
 *  group paths, named by the field's row and controlling its select.
 *  Escape clears it (and is not passed on while there is a query). */
export function CollectionFilter(props: {
  value: string;
  onChange: (query: string) => void;
  /** The id of the select it filters. */
  controls?: string;
  disabled?: boolean;
}): React.ReactElement {
  const strings = useStrings();
  const named = useFieldName();
  const label = strings.t(M.find);
  return (
    <input
      type="search"
      data-collection-filter=""
      value={props.value}
      disabled={props.disabled}
      placeholder={label}
      aria-label={label}
      aria-describedby={named["aria-labelledby"]}
      aria-controls={props.controls}
      onChange={(e) => props.onChange(e.target.value)}
      onKeyDown={(e) => {
        // An input method composing owns Escape: it cancels the
        // composition, not the query.
        if (e.nativeEvent.isComposing || e.keyCode === 229) return;
        if (e.key === "Escape" && props.value !== "") {
          e.preventDefault();
          e.stopPropagation();
          props.onChange("");
        }
      }}
      style={{
        width: "100%",
        boxSizing: "border-box",
        marginBottom: 4,
        height: 26,
        padding: "0 8px",
        font: `12px ${font.sans}`,
        color: color.fg,
        background: color.bg,
        border: `1px solid ${color.border}`,
        borderRadius: 6,
      }}
    />
  );
}
