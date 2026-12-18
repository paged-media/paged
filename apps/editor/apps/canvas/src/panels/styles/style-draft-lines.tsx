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

// The draft of a staged style change, line by line (the brief's 16.06,
// "Previous leading · 112 pt"): each drafted property with the value the
// definition has now and the one the draft gives it. The value now is read
// from the editor's object model, never from the draft.

import { useEffect, useState } from "react";

import {
  displayName,
  useObjectModel,
  type ShellPropertySchema,
} from "@paged-media/shell";
import { defineMessages, useStrings, type Strings } from "@paged-media/strings";

import { useSchemaRows, type SectionSpec } from "../options/schema-sections";

const M = defineMessages("app.styleDraftLines", {
  heading: "Drafted changes",
  line: "{property}: {before} → {after}",
  on: "On",
  off: "Off",
  none: "None",
});

/** A drafted value in the words of its schema row. */
export function draftValueText(
  value: unknown,
  row: ShellPropertySchema | null,
  strings: Strings,
): string {
  if (value === null || value === undefined) return strings.t(M.none);
  if (typeof value === "boolean") return strings.t(value ? M.on : M.off);
  if (typeof value === "number") {
    const n = Math.round(value * 100) / 100;
    const type = row?.type;
    if (type?.kind === "length") return `${n} pt`;
    if (type?.kind === "number") {
      if (type.unit === "pt") return `${n} pt`;
      if (type.unit === "percent") return `${n}%`;
      if (type.unit === "deg") return `${n}°`;
    }
    return String(n);
  }
  if (typeof value === "string") {
    if (row?.type.kind === "ref" || value.includes("/"))
      return displayName(value.slice(value.lastIndexOf("/") + 1));
    return value;
  }
  return JSON.stringify(value);
}

/** The words of a property path: its section's label, else the path. */
export function labelOfPath(
  sections: readonly SectionSpec[],
  path: string,
): string | undefined {
  for (const s of sections)
    for (const f of s.fields) if (f.path === path) return f.label;
  return undefined;
}

export function DraftLines({
  address,
  sections,
  draft,
}: {
  address: string;
  sections: readonly SectionSpec[];
  draft: readonly { path: string; value: unknown }[];
}) {
  const strings = useStrings();
  const model = useObjectModel();
  const rows = useSchemaRows(address);
  const paths = draft.map((c) => c.path).join(" ");
  const [before, setBefore] = useState<Record<string, unknown>>({});
  useEffect(() => {
    const objects = model?.objects;
    if (!objects || paths === "") return;
    let cancelled = false;
    void Promise.all(
      paths.split(" ").map(async (path) => {
        const read = await objects.get(address, path).catch(() => null);
        return [path, read?.kind === "value" ? read.value : null] as const;
      }),
    ).then((pairs) => {
      if (!cancelled) setBefore(Object.fromEntries(pairs));
    });
    return () => {
      cancelled = true;
    };
  }, [model, address, paths]);
  if (draft.length === 0) return null;
  const rowOf = (path: string) => rows.find((r) => r.path === path) ?? null;
  return (
    <ul
      className="flex flex-col gap-1 px-3.5 pb-2 text-[11.5px]"
      aria-label={strings.t(M.heading)}
      data-style-draft-lines=""
    >
      {draft.map((c) => (
        <li
          key={c.path}
          data-style-draft-line={c.path}
          className="pg-value"
          style={{ color: "var(--pg-fg)" }}
        >
          {strings.t(M.line, {
            property: labelOfPath(sections, c.path) ?? c.path,
            before:
              c.path in before
                ? draftValueText(before[c.path], rowOf(c.path), strings)
                : "…",
            after: draftValueText(c.value, rowOf(c.path), strings),
          })}
        </li>
      ))}
    </ul>
  );
}
